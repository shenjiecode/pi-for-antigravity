import { resolve } from "node:path";
import { parseArgs } from "node:util";
import { prepareConfig } from "./config.js";
import { Runner } from "./runner.js";
import type { Role } from "./sessions.js";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function usage(role: Role): string {
  if (role === "executor") {
    return [
      "pi-for-antigravity execute [--cwd /path/to/repo] [--prompt \"...\"] [--session-id <uuid>] [--read-only] [--config /path/config.json] [--quiet]",
      "",
      "Run a delegated local pi executor and print structured JSON to stdout (progress to stderr).",
      "--read-only restricts the run to read, grep, find, and ls (no edits or shell).",
      "If --prompt is omitted, reads the prompt from stdin.",
    ].join("\n");
  }
  return [
    "pi-for-antigravity review [--cwd /path/to/repo] [--prompt \"...\"] [--base-ref HEAD] [--config /path/config.json] [--quiet]",
    "",
    "Run an independent read-only pi review and print structured JSON to stdout (progress to stderr).",
    "If --prompt is omitted, reads the prompt from stdin.",
  ].join("\n");
}

async function readStdin(): Promise<string> {
  if (process.stdin.isTTY) {
    throw new Error("Missing --prompt (pass --prompt or pipe the prompt via stdin).");
  }
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) {
    data += chunk;
  }
  return data;
}

interface ParsedTaskArgs {
  cwd?: string; prompt?: string; config?: string; quiet?: boolean; help?: boolean;
  sessionId?: string; baseRef?: string; readOnly?: boolean;
}
function parseCliArgs(role: Role, argv: string[]): ParsedTaskArgs {
  const common = {
    cwd: { type: "string" as const },
    prompt: { type: "string" as const, short: "p" },
    config: { type: "string" as const },
    quiet: { type: "boolean" as const, short: "q" },
    help: { type: "boolean" as const, short: "h" },
  };
  if (role === "executor") {
    const { values } = parseArgs({
      args: argv,
      options: { ...common, "session-id": { type: "string" }, "read-only": { type: "boolean" } },
      strict: true,
      allowPositionals: false,
    });
    return { ...values, sessionId: values["session-id"], baseRef: undefined, readOnly: values["read-only"] === true };
  }
  const { values } = parseArgs({
    args: argv,
    options: { ...common, "base-ref": { type: "string" } },
    strict: true,
    allowPositionals: false,
  });
  return { ...values, sessionId: undefined, baseRef: values["base-ref"], readOnly: false };
}

export async function runCliTask(role: Role, argv: string[]): Promise<void> {
  const values = parseCliArgs(role, argv);

  if (values.help) {
    console.log(usage(role));
    return;
  }

  const rawPrompt = values.prompt !== undefined ? values.prompt : await readStdin();
  const prompt = rawPrompt.trim();
  if (!prompt) {
    throw new Error("Prompt must not be empty.");
  }

  const { sessionId, baseRef, readOnly } = values;
  if (sessionId !== undefined && !UUID_RE.test(sessionId)) {
    throw new Error("Invalid --session-id: expected a UUID.");
  }
  if (baseRef !== undefined && !baseRef.trim()) {
    throw new Error("Invalid --base-ref: must not be empty.");
  }

  const cwd = resolve(values.cwd ?? process.cwd());
  const configPath = await prepareConfig(values.config);
  const runner = new Runner(configPath);
  const controller = new AbortController();
  const onSignal = () => {
    controller.abort();
    void runner.close();
  };
  process.once("SIGINT", onSignal);
  process.once("SIGTERM", onSignal);

  const onProgress = values.quiet
    ? undefined
    : (message: string) => {
        process.stderr.write(`[pi] ${message}\n`);
      };

  try {
    const result = await runner.run(
      role,
      {
        prompt,
        cwd,
        ...(sessionId ? { session_id: sessionId } : {}),
        ...(baseRef ? { base_ref: baseRef } : {}),
        ...(readOnly ? { read_only: true } : {}),
      },
      controller.signal,
      onProgress,
    );
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
    if (result.status !== "completed") {
      process.exitCode = 1;
    }
  } finally {
    process.off("SIGINT", onSignal);
    process.off("SIGTERM", onSignal);
    await runner.close();
  }
}
