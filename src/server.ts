import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { loadConfig } from "./config.js";
import { Runner } from "./runner.js";
import type { TaskInput } from "./runner.js";

export async function createServer(configPath: string) {
  const config = await loadConfig(configPath);
  const runner = new Runner(configPath);
  const server = new McpServer({ name: "pi-agents-mcp", version: "0.2.0" }, {
    instructions: "Two configurable pi agents: execute does delegated work; review independently inspects one change or a batch, read-only. You retain planning, orchestration and acceptance decisions. Review is optional. Other native tools and subagents remain available. Calls may be concurrent; no review or repair loop is imposed. Config file: " + configPath,
  });
  const prompt = z.string().min(1).describe("Goal, relevant constraints, expected outcome, and any checks or review focus. Natural language is sufficient.");
  const cwd = z.string().min(1).describe("Absolute path of the target project, not the MCP installation directory.");
  const invoke = async (role: "executor" | "reviewer", input: TaskInput, signal: AbortSignal) => {
    try {
      const result = await runner.run(role, input, signal);
      return { content: [{ type: "text" as const, text: JSON.stringify(result, null, 2) }], structuredContent: result, isError: result.status !== "completed" };
    } catch (error) {
      return { isError: true, content: [{ type: "text" as const, text: error instanceof Error ? error.message : String(error) }] };
    }
  };
  server.registerTool("execute", {
    title: "Delegate execution to pi",
    description: "Prefer for work dominated by broad file search, bulk edits/refactors, coding, tests or long-log analysis. Runs a configurable pi agent with full execution tools and returns a concise result. You keep reasoning, planning and coordination. Small direct actions and other subagents remain your choice. Optional session_id continues an earlier executor context; omit for independent parallel work.",
    inputSchema: { prompt, cwd, session_id: z.string().uuid().optional().describe("An executor session returned by this server; omit to start fresh.") },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  }, (args, extra) => invoke("executor", args, extra.signal));
  if (config.roles.reviewer.enabled) {
    server.registerTool("review", {
      title: "Optional independent pi review",
      description: "Ask a fresh read-only pi agent to inspect one diff or a batch of related changes. Supply original intent and review focus; base_ref optionally selects a Git baseline against the current working tree. It can read related files, but cannot edit or run commands. Use when helpful; no mandatory review, automatic fixes or approval gate.",
      inputSchema: { prompt, cwd, base_ref: z.string().min(1).optional().describe("Git commit/ref baseline (default HEAD). Includes current tracked changes and untracked-file inventory.") },
      annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: false, openWorldHint: true },
    }, (args, extra) => invoke("reviewer", args, extra.signal));
  }
  return { server, runner };
}
