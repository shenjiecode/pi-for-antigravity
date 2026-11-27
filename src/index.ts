#!/usr/bin/env node
import { realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { prepareConfig } from "./config.js";
import { installPlugin, reportInstallation } from "./install.js";
import { createServer } from "./server.js";
import { VERSION } from "./version.js";

async function runInstall(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: { target: { type: "string" }, config: { type: "string" }, help: { type: "boolean", short: "h" } },
    strict: true, allowPositionals: false,
  });
  if (values.help) {
    console.log("pi-for-antigravity install [--target /path/to/plugin] [--config /path/to/existing-config.json]\n\nInstalls the bundled Antigravity plugin with this machine's Node executable.");
    return;
  }
  const entry = await realpath(process.argv[1]!);
  const bundle = resolve(dirname(entry), "..", "build", "antigravity");
  const result = await installPlugin(bundle, values.target, { config: values.config });
  await reportInstallation(result);
}

async function main() {
  if (process.argv[2] === "install") {
    await runInstall(process.argv.slice(3));
    return;
  }
  const { values } = parseArgs({
    options: { config: { type: "string" }, help: { type: "boolean", short: "h" }, version: { type: "boolean" } },
    strict: true, allowPositionals: false,
  });
  if (values.help) {
    console.log("pi-for-antigravity [--config /path/config.json]\npi-for-antigravity install [--target /path/to/plugin] [--config /path/config.json]\n\nLocal stdio MCP: execute + optional read-only review.\nConfig precedence: --config, PI_FOR_ANTIGRAVITY_CONFIG, PLUGIN_DATA/config.json, platform user config.");
    return;
  }
  if (values.version) { console.log(VERSION); return; }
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
  server.server.onerror = error => console.error("[pi-for-antigravity]", error.message);
  await server.connect(transport);
}
main().catch(error => { console.error("[pi-for-antigravity]", error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
