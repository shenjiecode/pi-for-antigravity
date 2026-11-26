import { createReadStream } from "node:fs";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Config, RoleConfig } from "./config.js";

export type Role = "executor" | "reviewer";
export interface Session {
  id: string; role: Role; cwd: string; pi: Config["pi"]; config: RoleConfig;
}
export async function createSession(root: string, role: Role, cwd: string, config: Config, roleConfig: RoleConfig): Promise<Session> {
  const session: Session = { id: randomUUID(), role, cwd, pi: config.pi, config: roleConfig };
  await mkdir(join(root, session.id), { recursive: true, mode: 0o700 });
  await writeFile(join(root, session.id, "session.json"), JSON.stringify(session, null, 2) + "\n", { mode: 0o600 });
  return session;
}
export async function restoreSession(root: string, id: string, cwd: string): Promise<Session> {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id)) throw new Error("Invalid session_id");
  let session: Session;
  try { session = JSON.parse(await readFile(join(root, id, "session.json"), "utf8")) as Session; }
  catch { throw new Error("Unknown session_id: " + id); }
  if (session.id !== id || session.role !== "executor") throw new Error("Only executor sessions can be resumed");
  if (session.cwd !== cwd) throw new Error("Session belongs to a different cwd: " + session.cwd);
  return session;
}

export interface PiSummary {
  file?: string; provider?: string; model?: string; thinking?: string;
  last?: { id: string; text: string; stopReason?: string; errorMessage?: string };
}
export async function readPiSummary(directory: string): Promise<PiSummary> {
  const files = (await readdir(directory)).filter(f => f.endsWith(".jsonl")).sort();
  const filename = files.at(-1);
  if (!filename) return {};
  const summary: PiSummary = { file: join(directory, filename) };
  const input = createReadStream(summary.file!, { encoding: "utf8" });
  let pending = "";
  function consume(line: string) {
    if (!line.trim()) return;
    const entry = JSON.parse(line);
    if (entry.type === "model_change") { summary.provider = entry.provider; summary.model = entry.modelId; }
    if (entry.type === "thinking_level_change") summary.thinking = entry.thinkingLevel;
    if (entry.type === "message" && entry.message?.role === "assistant") {
      const message = entry.message;
      summary.provider = message.provider || summary.provider;
      summary.model = message.model || summary.model;
      summary.thinking = message.thinkingLevel || summary.thinking;
      summary.last = {
        id: entry.id,
        text: Array.isArray(message.content) ? message.content.filter((b: { type: string }) => b.type === "text").map((b: { text: string }) => b.text).join("\n") : "",
        stopReason: message.stopReason, errorMessage: message.errorMessage,
      };
    }
  }
  for await (const chunk of input) {
    pending += chunk;
    let index;
    while ((index = pending.indexOf("\n")) >= 0) { consume(pending.slice(0, index)); pending = pending.slice(index + 1); }
  }
  if (pending.trim()) {
    // Abrupt termination can leave a partial final record. Complete records
    // are still useful, but no content from an earlier run becomes a result.
    try { consume(pending); } catch { /* Partial final line. */ }
  }
  return summary;
}
