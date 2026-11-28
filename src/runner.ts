import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { loadConfig } from "./config.js";
import type { RoleConfig } from "./config.js";
import { Processes } from "./process.js";
import { resolvePiLaunch } from "./pi-launch.js";
import { createSession, pruneState, readPiSummary, restoreSession } from "./sessions.js";
import type { Role, Session } from "./sessions.js";
import { prepareReview } from "./review.js";
import { SessionProgressTracker } from "./progress.js";
import type { ProgressSink } from "./progress.js";

export interface TaskInput { prompt: string; cwd: string; session_id?: string; base_ref?: string; read_only?: boolean }
const executorPrompt = "You are a delegated execution agent. Complete the requested investigation or implementation using the available tools, batching independent read/search calls in parallel when possible, and run relevant checks when appropriate. Report changes made, exact commands run with observed results, and any remaining issues or blockers rather than waiting for interactive input.";
const readOnlyPrompt = "You are a delegated read-only research agent. Use only the read, grep, find, and ls tools—no edits and no shell. Batch independent lookups in parallel when possible. Report concrete file paths, symbol names, and key line numbers, plus the boundaries and contracts relevant to the task.";
const reviewerPrompt = "You are an independent read-only code reviewer. Read the supplied review materials along with relevant source, callers, and tests. You only have read, grep, find, and ls—do not attempt edits or commands. Batch independent read/grep calls in parallel when possible. Triage risk-first: prioritize correctness, concurrency, state/storage, and cross-module contract regressions, and do not spend turns on lockfiles, generated files, or low-impact styling unless explicitly requested. Report evidence-backed findings (distinguishing Blockers from Nits), root causes, and any unverified areas.";

export function piArgs(session: Session, directory: string, readOnly = false): string[] {
  const args = [
    "--print", "--mode", "text",
    "--no-extensions", "--no-mcp", "--no-skills", "--no-prompt-templates", "--no-themes",
    "--session-dir", directory, "--session-id", session.id,
  ];
  if (session.config.provider) args.push("--provider", session.config.provider);
  if (session.config.model) args.push("--model", session.config.model);
  if (session.config.thinking) args.push("--thinking", session.config.thinking);
  if (session.role === "reviewer") {
    args.push("--no-approve", "--tools", "read,grep,find,ls");
  } else if (readOnly) {
    args.push("--no-approve", "--tools", "read,grep,find,ls");
  } else {
    args.push("--approve", "--tools", "*");
  }
  const systemPrompt = [session.role === "reviewer" ? reviewerPrompt : readOnly ? readOnlyPrompt : executorPrompt, session.config.prompt.trim()].filter(Boolean).join("\n\n");
  args.push("--append-system-prompt", systemPrompt);
  return args;
}
export class Runner {
  readonly processes = new Processes();
  private readonly busy = new Set<string>();
  private readonly activeRuns = new Set<string>();
  constructor(readonly configPath: string) {}
  async close() { await this.processes.close(); }
  async run(role: Role, input: TaskInput, signal?: AbortSignal, onProgress?: ProgressSink): Promise<Record<string, unknown>> {
    signal?.throwIfAborted();
    const config = await loadConfig(this.configPath);
    if (!isAbsolute(input.cwd)) throw new Error("cwd must be an absolute path");
    const cwd = await realpath(input.cwd);
    if (!(await stat(cwd)).isDirectory()) throw new Error("cwd must be a directory");
    let roleConfig: RoleConfig;
    if (role === "reviewer") {
      if (!config.roles.reviewer.enabled) throw new Error("Reviewer is disabled in config");
      roleConfig = config.roles.reviewer;
    } else {
      roleConfig = config.roles.executor;
    }
    const root = join(config.stateDir, "sessions");
    const session = role === "executor" && input.session_id
      ? await restoreSession(root, input.session_id, cwd)
      : await createSession(root, role, cwd, config, roleConfig);
    if (this.busy.has(session.id)) throw new Error("This session is already running. Omit session_id for parallel work.");
    const runId = randomUUID();
    this.busy.add(session.id);
    this.activeRuns.add(runId);
    const emitProgress = (message: string) => {
      if (!onProgress) return;
      try { void Promise.resolve(onProgress(message)).catch(() => {}); } catch {}
    };
    let tracker: SessionProgressTracker | undefined;
    try {
      const directory = join(root, session.id);
      const runDirectory = join(config.stateDir, "runs", runId);
      await mkdir(runDirectory, { recursive: true, mode: 0o700 });
      const stdout = join(runDirectory, "stdout.txt");
      const stderr = join(runDirectory, "stderr.log");
      const outputPath = join(runDirectory, "result.txt");
      const before = await readPiSummary(directory);
      const initialModel = session.config.provider && session.config.model
        ? `${session.config.provider}/${session.config.model}`
        : session.config.model || undefined;
      const startDetails = [
        ...(role === "executor" && input.session_id ? ["resumed"] : []),
        ...(role === "executor" && !!input.read_only ? ["read-only"] : []),
        ...(initialModel ? [initialModel] : []),
        ...(session.config.thinking ? [`thinking: ${session.config.thinking}`] : []),
      ];
      emitProgress(`Started ${role}${startDetails.length ? ` (${startDetails.join(", ")})` : ""}`);
      let prompt = input.prompt;
      if (role === "reviewer") {
        emitProgress("Preparing read-only git review materials...");
        const material = await prepareReview(this.processes, cwd, runDirectory, input.base_ref, signal);
        prompt += "\n\nRead-only review materials (read these first): " + JSON.stringify(material);
      }
      const env: NodeJS.ProcessEnv = { ...process.env, PI_AGENTS_ROLE: role };
      for (const key of ["PI_SESSION_FILE", "PI_SESSION_ID", "PI_MODEL", "PI_PROVIDER", "PI_REASONING_LEVEL"]) delete env[key];
      if (session.pi.agentDir) env.PI_CODING_AGENT_DIR = session.pi.agentDir;
      const invocation = await resolvePiLaunch(session.pi.command, env);
      if (onProgress) {
        tracker = new SessionProgressTracker({ directory, cwd, emit: onProgress, initialModel });
        await tracker.prepare();
        tracker.start();
      }
      const startedAt = Date.now();
      let processResult;
      try {
        processResult = await this.processes.run(invocation.command, [...invocation.args, ...piArgs(session, directory, role === "executor" && !!input.read_only)], {
          cwd, env, input: prompt + "\n", stdout, stderr, signal,
        });
      } finally {
        await tracker?.stop();
      }
      const summary = await readPiSummary(directory, { afterId: before.last?.id, afterFile: before.file }).catch(() => ({ sessionTurns: 0, runTurns: 0, runToolCalls: 0 }) as Awaited<ReturnType<typeof readPiSummary>>);
      const fresh = summary.last && summary.last.id !== before.last?.id ? summary.last : undefined;
      const text = fresh?.text ?? await readFile(stdout, "utf8");
      await writeFile(outputPath, text, { mode: 0o600 });
      const abnormal = fresh?.stopReason && fresh.stopReason !== "stop";
      const failed = processResult.code !== 0 || !!processResult.error || !!abnormal || !fresh || !text.trim();
      const status = processResult.cancelled ? "cancelled" : failed ? "failed" : "completed";
      const elapsedMs = Date.now() - startedAt;
      const toolCalls = Math.max(summary?.runToolCalls ?? 0, tracker?.toolCalls ?? 0);
      if (tracker) {
        const elapsed = elapsedMs < 10_000 ? `${(elapsedMs / 1000).toFixed(1)}s` : `${Math.round(elapsedMs / 1000)}s`;
        emitProgress(`Finished: ${status} (${toolCalls} tool ${toolCalls === 1 ? "call" : "calls"}, ${elapsed})`);
      }
      const stats: Record<string, unknown> = {
        elapsed_ms: elapsedMs,
        turns: summary?.runTurns ?? 0,
        tool_calls: toolCalls,
        ...(summary?.runUsage ? { usage: summary.runUsage } : {}),
        ...(summary?.contextTokens !== undefined ? { context_tokens: summary.contextTokens } : {}),
        ...(summary && summary.sessionTurns > summary.runTurns ? { session_turns: summary.sessionTurns } : {}),
      };
      const outputLimit = 24000;
      const provider = summary.provider || session.config.provider;
      const model = summary.model || session.config.model;
      return {
        status, role, session_id: session.id, config_path: this.configPath,
        ...(provider ? { provider } : {}),
        ...(model ? { model } : {}),
        ...(session.config.thinking ? { thinking_requested: session.config.thinking } : {}),
        ...(summary.thinking ? { thinking_effective: summary.thinking } : {}),
        result: text.slice(0, outputLimit),
        ...(text.length > outputLimit ? { truncated: true, note: "Result shortened for context. Read output_path for the complete answer." } : {}),
        stats,
        ...(role === "executor" && !!input.read_only ? { read_only: true } : {}),
        output_path: outputPath, stderr_path: stderr, ...(summary.file ? { session_path: summary.file } : {}),
        ...(status !== "completed" ? {
          error: processResult.error || fresh?.errorMessage || (abnormal ? "pi stopped with " + fresh?.stopReason : (!fresh || !text.trim()) && processResult.code === 0 ? "pi returned no new final assistant answer" : "pi exited with code " + processResult.code + (processResult.signal ? " (" + processResult.signal + ")" : "")),
          diagnostics: (await readFile(stderr, "utf8")).slice(-3000),
          ...(status === "failed" ? { hint: "Check pi/model settings in " + this.configPath } : {}),
        } : {}),
      };
    } finally {
      this.busy.delete(session.id);
      this.activeRuns.delete(runId);
      await pruneState(config.stateDir, {
        activeSessions: new Set([...this.busy, session.id]),
        activeRuns: new Set([...this.activeRuns, runId]),
      }).catch(() => {});
    }
  }
}
