#!/usr/bin/env node
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { prepareConfig } from "./config.js";
import { createServer } from "./server.js";

async function main() {
  const { values } = parseArgs({
    options: { config: { type: "string" }, help: { type: "boolean", short: "h" }, version: { type: "boolean" } },
    strict: true, allowPositionals: false,
  });
  if (values.help) {
    console.log("pi-agents-mcp [--config /path/config.json]\n\nLocal stdio MCP: execute + optional read-only review.\nConfig: --config, PI_AGENTS_CONFIG, PLUGIN_DATA/config.json, or the platform user config directory.\nRequires Node >=22.19 and a configured pi CLI.");
    return;
  }
  if (values.version) { console.log("0.2.0"); return; }
  const { server, runner } = await createServer(await prepareConfig(values.config));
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
