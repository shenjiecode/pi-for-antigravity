#!/usr/bin/env node
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { defaultConfigPath, expandPath } from "./config.js";
import { createServer } from "./server.js";

async function main() {
  const { values } = parseArgs({
    options: { config: { type: "string" }, help: { type: "boolean", short: "h" }, version: { type: "boolean" } },
    strict: true, allowPositionals: false,
  });
  if (values.help) {
    console.log("pi-agents-mcp [--config /path/config.json]\n\nLocal stdio MCP: execute + optional read-only review.\nConfig: --config, PI_AGENTS_CONFIG, or ~/.config/pi-agents-mcp/config.json (XDG_CONFIG_HOME supported).\nRequires Node >=22.19 and a configured pi CLI.");
    return;
  }
  if (values.version) { console.log("0.1.0"); return; }
  const { server, runner } = await createServer(values.config ? expandPath(values.config) : defaultConfigPath());
  const transport = new StdioServerTransport();
  let closing: Promise<void> | undefined;
  const close = () => closing ??= (async () => {
    await runner.close();
    await server.close();
  })();
  process.stdin.once("end", () => { void close(); });
  process.once("SIGINT", () => { void close(); });
  process.once("SIGTERM", () => { void close(); });
  server.server.onclose = () => { void runner.close(); };
  server.server.onerror = error => console.error("[pi-agents-mcp]", error.message);
  await server.connect(transport);
}
main().catch(error => { console.error("[pi-agents-mcp]", error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
