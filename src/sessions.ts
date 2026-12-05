import { createReadStream } from "node:fs";
import { mkdir, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { RoleConfig } from "./config.js";

export type Role = "executor" | "reviewer";
export interface Session {
  id: string;
  role: Role;
  cwd: string;
  config: RoleConfig;
}

export async function createSession(root: string, role: Role, cwd: string, roleConfig: RoleConfig): Promise<Session> {
  const session: Session = { id: randomUUID(), role, cwd, config: roleConfig };
  await mkdir(join(root, session.id), { recursive: true, mode: 0o700 });
  await writeFile(join(root, session.id, "session.json"), JSON.stringify(session, null, 2) + "\n", { mode: 0o600 });
  return session;
}

export async function restoreSession(root: string, id: string, cwd: string): Promise<Session> {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) throw new Error("Invalid session_id");
  let session: Session;
  try { session = JSON.parse(await readFile(join(root, id, "session.json"), "utf8")) as Session; }
  catch { throw new Error("Unknown session_id: " + id); }
  if (session.role !== "executor") throw new Error("Only executor sessions can be resumed");
  if (session.cwd !== cwd) throw new Error("Session belongs to a different cwd: " + session.cwd);
  return session;
}

export interface UsageTotals { input: number; output: number; cache_read: number; cache_write: number; total: number }
export interface PiSummary {
  file?: string; provider?: string; model?: string; thinking?: string;
  last?: { id: string; text: string; stopReason?: string; errorMessage?: string };
  sessionTurns: number; runTurns: number; runToolCalls: number; runUsage?: UsageTotals; contextTokens?: number;
}
export interface ReadSummaryOptions { afterId?: string; afterFile?: string }
const USAGE_FIELDS = ["input", "output", "cacheRead", "cacheWrite", "totalTokens"] as const;
function isFiniteNonNeg(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function num(usage: Record<string, unknown>, field: string): number {
  const value = usage[field];
  return isFiniteNonNeg(value) ? value : 0;
}
function hasTokenUsage(usage: unknown): usage is Record<string, unknown> {
  return !!usage && typeof usage === "object"
    && USAGE_FIELDS.some(field => isFiniteNonNeg((usage as Record<string, unknown>)[field]));
}

export async function findLatestSessionFile(directory: string): Promise<string | undefined> {
  const files = (await readdir(directory).catch(() => [])).filter(f => f.endsWith(".jsonl")).sort();
  const filename = files.at(-1);
  return filename ? join(directory, filename) : undefined;
}

export async function readPiSummary(directory: string, options?: ReadSummaryOptions): Promise<PiSummary> {
  const file = await findLatestSessionFile(directory);
  if (!file) return { sessionTurns: 0, runTurns: 0, runToolCalls: 0 };
  const summary: PiSummary = { file, sessionTurns: 0, runTurns: 0, runToolCalls: 0 };
  let inCurrentRun = !(options?.afterId && (!options.afterFile || summary.file === options.afterFile));
  let runUsage: UsageTotals | undefined;
  const input = createReadStream(summary.file!, { encoding: "utf8" });
  let pending = "";
  function consume(line: string) {
    if (!line.trim()) return;
    let entry;
    try { entry = JSON.parse(line); } catch { return; }
    if (entry.type === "model_change") { summary.provider = entry.provider; summary.model = entry.modelId; }
    if (entry.type === "thinking_level_change") summary.thinking = entry.thinkingLevel;
    if (entry.type === "message" && entry.message?.role === "assistant") {
      const message = entry.message;
      summary.sessionTurns += 1;
      summary.provider = message.provider || summary.provider;
      summary.model = message.model || summary.model;
      summary.thinking = message.thinkingLevel || summary.thinking;
      summary.last = {
        id: entry.id,
        text: Array.isArray(message.content) ? message.content.filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("\n") : "",
        stopReason: message.stopReason, errorMessage: message.errorMessage,
      };
      if (hasTokenUsage(message.usage)) {
        const usage = message.usage;
        const turnContext = num(usage, "input") + num(usage, "cacheRead") + num(usage, "cacheWrite");
        const turnTotal = isFiniteNonNeg(usage.totalTokens)
          ? usage.totalTokens
          : turnContext + num(usage, "output");
        if (turnContext > 0) summary.contextTokens = turnContext;
        if (inCurrentRun && turnTotal > 0) {
          runUsage ??= { input: 0, output: 0, cache_read: 0, cache_write: 0, total: 0 };
          runUsage.input += num(usage, "input");
          runUsage.output += num(usage, "output");
          runUsage.cache_read += num(usage, "cacheRead");
          runUsage.cache_write += num(usage, "cacheWrite");
          runUsage.total += turnTotal;
        }
      }
      if (inCurrentRun) {
        summary.runTurns += 1;
        if (Array.isArray(message.content)) {
          for (const block of message.content) if (block?.type === "toolCall") summary.runToolCalls += 1;
        }
      }
      if (options?.afterId && entry.id === options.afterId) inCurrentRun = true;
    }
  }
  for await (const chunk of input) {
    pending += chunk;
    let index;
    while ((index = pending.indexOf("\n")) >= 0) { consume(pending.slice(0, index)); pending = pending.slice(index + 1); }
  }
  if (pending.trim()) consume(pending);
  if (runUsage) summary.runUsage = runUsage;
  return summary;
}

async function latestMtime(directory: string): Promise<number> {
  let latest = (await stat(directory)).mtimeMs;
  for (const name of await readdir(directory).catch(() => [])) {
    const info = await stat(join(directory, name)).catch(() => undefined);
    if (info && info.mtimeMs > latest) latest = info.mtimeMs;
  }
  return latest;
}
export async function pruneDirectories(
  root: string,
  { maxAgeMs, maxCount, exclude = new Set<string>(), now = Date.now() }: { maxAgeMs: number; maxCount: number; exclude?: ReadonlySet<string>; now?: number },
): Promise<void> {
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch { return; }
  const items: { name: string; mtime: number }[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || exclude.has(entry.name)) continue;
    const mtime = await latestMtime(join(root, entry.name)).catch(() => undefined);
    if (mtime !== undefined) items.push({ name: entry.name, mtime });
  }
  items.sort((a, b) => b.mtime - a.mtime);
  const cutoff = now - maxAgeMs;
  for (let i = 0; i < items.length; i++) {
    const item = items[i]!;
    if (i >= maxCount || item.mtime < cutoff) {
      await rm(join(root, item.name), { recursive: true, force: true }).catch(() => {});
    }
  }
}
export async function pruneState(
  stateDir: string,
  options: { activeSessions?: ReadonlySet<string>; activeRuns?: ReadonlySet<string>; now?: number } = {},
): Promise<void> {
  const day = 24 * 60 * 60 * 1000;
  await Promise.all([
    pruneDirectories(join(stateDir, "runs"), { maxAgeMs: 7 * day, maxCount: 50, exclude: options.activeRuns, now: options.now }),
    pruneDirectories(join(stateDir, "sessions"), { maxAgeMs: 30 * day, maxCount: 100, exclude: options.activeSessions, now: options.now }),
  ]);
}
