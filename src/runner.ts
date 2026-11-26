import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { randomUUID } from "node:crypto";
import { loadConfig } from "./config.js";
import { Processes } from "./process.js";
import { resolvePiLaunch } from "./pi-launch.js";
import { createSession, readPiSummary, restoreSession } from "./sessions.js";
import type { Role, Session } from "./sessions.js";
import { prepareReview } from "./review.js";

export interface TaskInput { prompt: string; cwd: string; session_id?: string; base_ref?: string }
const executorPrompt = "You are a delegated execution agent. Do the requested investigation or implementation with the available tools. Run appropriate checks when useful. Return a concise account of changes, checks actually performed, and unresolved issues. If blocked, explain what is needed rather than waiting for interactive input. Do not add a mandatory review or retry workflow.";
const reviewerPrompt = "You are an independent read-only reviewer. Read the supplied review materials and relevant source, callers, and tests. You have only read, grep, find, and ls. Do not try to edit files, execute commands, or launch another agent. Distinguish evidence-backed Blockers from Nits; report uncertainty and missing validation. Report a root cause once, separate observed test results from static predictions, and do not infer whether someone previously ran tests from the current code. Findings are advice for the caller, not an automatic approval gate.";

export function piArgs(session: Session, directory: string): string[] {
  const args = [
    "--print", "--mode", "text", "--no-extensions", "--no-mcp", "--session-dir", directory, "--session-id", session.id,
    "--provider", session.config.provider, "--model", session.config.model, "--thinking", session.config.thinking,
  ];
  if (session.role === "reviewer") {
    args.push("--no-skills", "--no-prompt-templates", "--no-themes", "--no-approve", "--tools", "read,grep,find,ls");
  } else {
    args.push("--approve", "--tools", "*");
  }
  args.push("--append-system-prompt",
    (session.role === "executor" ? executorPrompt : reviewerPrompt) + "\n\n" + session.config.prompt);
  return args;
}
export class Runner {
  readonly processes = new Processes();
  private readonly busy = new Set<string>();
  constructor(readonly configPath: string) {}
  async close() { await this.processes.close(); }
  async run(role: Role, input: TaskInput, signal?: AbortSignal): Promise<Record<string, unknown>> {
    signal?.throwIfAborted();
    const config = await loadConfig(this.configPath);
    if (!isAbsolute(input.cwd)) throw new Error("cwd must be an absolute path");
    const cwd = await realpath(input.cwd);
    if (!(await stat(cwd)).isDirectory()) throw new Error("cwd must be a directory");
    const roleConfig = config.roles[role];
    if ("enabled" in roleConfig && !roleConfig.enabled) throw new Error("Reviewer is disabled in config");
    if (!("provider" in roleConfig)) throw new Error("Role is not configured");
    const root = join(config.stateDir, "sessions");
    const session = role === "executor" && input.session_id
      ? await restoreSession(root, input.session_id, cwd)
      : await createSession(root, role, cwd, config, roleConfig);
    if (this.busy.has(session.id)) throw new Error("This session is already running. Use a new session for parallel work.");
    this.busy.add(session.id);
    try {
      const directory = join(root, session.id);
      const runDirectory = join(config.stateDir, "runs", randomUUID());
      await mkdir(runDirectory, { recursive: true, mode: 0o700 });
      const stdout = join(runDirectory, "stdout.txt");
      const stderr = join(runDirectory, "stderr.log");
      const outputPath = join(runDirectory, "result.txt");
      const before = await readPiSummary(directory);
      let prompt = input.prompt;
      if (role === "reviewer") {
        const material = await prepareReview(this.processes, cwd, runDirectory, input.base_ref, signal);
        prompt += "\n\nRead-only review materials (read these first): " + JSON.stringify(material);
      }
      const env: NodeJS.ProcessEnv = { ...process.env, PI_AGENTS_ROLE: role };
      // Do not inherit the calling pi conversation's identity.
      for (const key of ["PI_SESSION_FILE", "PI_SESSION_ID", "PI_MODEL", "PI_PROVIDER", "PI_REASONING_LEVEL"]) delete env[key];
      if (session.pi.agentDir) env.PI_CODING_AGENT_DIR = session.pi.agentDir;
      const invocation = await resolvePiLaunch(session.pi.command, env);
      const processResult = await this.processes.run(invocation.command, [...invocation.args, ...piArgs(session, directory)], {
        cwd, env, input: prompt + "\n", stdout, stderr, signal,
      });
      const summary = await readPiSummary(directory).catch(() => ({} as Awaited<ReturnType<typeof readPiSummary>>));
      const fresh = summary.last && summary.last.id !== before.last?.id ? summary.last : undefined;
      const text = fresh?.text ?? await readFile(stdout, "utf8");
      await writeFile(outputPath, text, { mode: 0o600 });
      const abnormal = fresh?.stopReason && fresh.stopReason !== "stop";
      const failed = processResult.code !== 0 || !!processResult.error || !!abnormal || !fresh || !text.trim();
      const status = processResult.cancelled ? "cancelled" : failed ? "failed" : "completed";
      const outputLimit = 24000;
      return {
        status, role, session_id: session.id, config_path: this.configPath,
        provider: summary.provider || session.config.provider,
        model: summary.model || session.config.model,
        thinking_requested: session.config.thinking,
        ...(summary.thinking ? { thinking_effective: summary.thinking } : {}),
        result: text.slice(0, outputLimit),
        ...(text.length > outputLimit ? { truncated: true, note: "Result shortened for context. Read output_path for the complete answer." } : {}),
        output_path: outputPath, stderr_path: stderr, ...(summary.file ? { session_path: summary.file } : {}),
        ...(status !== "completed" ? {
          error: processResult.error || fresh?.errorMessage || (abnormal ? "pi stopped with " + fresh?.stopReason : (!fresh || !text.trim()) && processResult.code === 0 ? "pi returned no new final assistant answer" : "pi exited with code " + processResult.code + (processResult.signal ? " (" + processResult.signal + ")" : "")),
          diagnostics: (await readFile(stderr, "utf8")).slice(-3000),
        } : {}),
      };
    } finally { this.busy.delete(session.id); }
  }
}
