import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { loadConfig } from "./config.js";
import { Runner } from "./runner.js";
import type { TaskInput } from "./runner.js";
import { VERSION } from "./version.js";

export async function createServer(configPath: string) {
  const config = await loadConfig(configPath);
  const runner = new Runner(configPath);
  const server = new McpServer({ name: "pi-for-antigravity", version: VERSION }, {
    instructions: "Delegates execution (execute) and optional read-only diff review (review) to the embedded managed Pi SDK. Config file: " + configPath,
  });
  const prompt = z.string().min(1).describe("Goal, relevant constraints, expected outcome, and verification or review focus.");
  const cwd = z.string().min(1).describe("Absolute path of the target project.");
  const invoke = async (
    role: "executor" | "reviewer",
    input: TaskInput,
    extra: {
      signal: AbortSignal;
      _meta?: { progressToken?: string | number };
      sendNotification: (notification: { method: "notifications/progress"; params: { progressToken: string | number; progress: number; message: string } }) => Promise<void>;
    },
  ) => {
    const progressToken = extra._meta?.progressToken;
    let step = 0;
    let progressChain = Promise.resolve();
    const onProgress = progressToken !== undefined
      ? (message: string) => {
          if (extra.signal.aborted) return;
          const progress = ++step;
          progressChain = progressChain
            .then(() => extra.sendNotification({ method: "notifications/progress", params: { progressToken, progress, message } }))
            .catch(() => {});
        }
      : undefined;
    const flushProgress = async () => {
      await progressChain;
      if (progressToken !== undefined && step > 0) {
        // Keep the final progress notification in its own stdio write/read turn so
        // MCP clients do not delete the progress handler before handling it.
        await new Promise(resolve => setTimeout(resolve, 15));
      }
    };
    try {
      const result = await runner.run(role, input, extra.signal, onProgress);
      await flushProgress();
      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: result.status !== "completed" };
    } catch (error) {
      await flushProgress();
      return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] };
    }
  };
  server.registerTool("execute", {
    title: "Delegate execution to pi",
    description: "Run the embedded Pi executor with full builtin tools (files, search, shell) for broad codebase search, multi-file edits/refactors, tests, or log analysis; optionally pass read_only to restrict the run to read/grep/find/ls exploration. Concurrent calls share cwd; runs without extensions or nested MCP. Pass session_id to continue an earlier session.",
    inputSchema: {
      prompt,
      cwd,
      session_id: z.string().uuid().optional().describe("Earlier executor session_id to resume; omit to start fresh."),
      read_only: z.boolean().optional().describe("Restrict this call to read-only tools (read, grep, find, ls; no edits or shell). Use for pure codebase exploration; omit when shell commands or edits are needed."),
    },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, (args, extra) => invoke("executor", args, extra));
  if (config.roles.reviewer.enabled) {
    server.registerTool("review", {
      title: "Optional independent pi review",
      description: "Run a fresh, read-only Pi reviewer (read, grep, find, ls only) on current working-tree changes against base_ref (default HEAD) plus untracked files. Include original intent, focus areas, and scope if unrelated edits exist.",
      inputSchema: { prompt, cwd, base_ref: z.string().min(1).optional().describe("Git commit/ref baseline (default HEAD). Compares current working tree and lists untracked files.") },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    }, (args, extra) => invoke("reviewer", args, extra));
  }
  return { server, runner };
}
