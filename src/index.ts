#!/usr/bin/env node
import { realpath } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { prepareConfig } from "./config.js";
import { runCliTask } from "./cli.js";
import { installPlugin, reportInstallation } from "./install.js";
import { createServer } from "./server.js";
import {
  runAuthCommand,
  runConfigCommand,
  runEnvCommand,
  runModelsCommand,
  runSetupCommand,
  runStatusCommand,
} from "./setup-cli.js";
import { enableSystemCa } from "./tls.js";
import { VERSION } from "./version.js";

async function runInstall(argv: string[]) {
  const { values } = parseArgs({
    args: argv,
    options: {
      target: { type: "string" },
      config: { type: "string" },
      "no-system-ca": { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    strict: true, allowPositionals: false,
  });
  if (values.help) {
    console.log("pfa install [--target /path/to/plugin] [--config /path/to/existing-config.json] [--no-system-ca]\n\nInstalls the bundled Antigravity plugin with this machine's Node executable.");
    return;
  }
  const entry = await realpath(process.argv[1]!);
  const bundle = resolve(dirname(entry), "..", "build", "antigravity");
  const result = await installPlugin(bundle, values.target, {
    config: values.config,
    systemCa: !values["no-system-ca"],
  });
  await reportInstallation(result);
}

async function main() {
  enableSystemCa();
  const command = process.argv[2];
  const rest = process.argv.slice(3);
  switch (command) {
    case "install":
      await runInstall(rest);
      return;
    case "setup":
      await runSetupCommand(rest);
      return;
    case "auth":
      await runAuthCommand(rest);
      return;
    case "config":
      await runConfigCommand(rest);
      return;
    case "models":
      await runModelsCommand(rest);
      return;
    case "status":
      await runStatusCommand(rest);
      return;
    case "env":
      await runEnvCommand(rest);
      return;
    case "exec":
    case "execute":
      await runCliTask("executor", rest);
      return;
    case "review":
      await runCliTask("reviewer", rest);
      return;
    default:
      break;
  }

  const { values } = parseArgs({
    options: { config: { type: "string" }, help: { type: "boolean", short: "h" }, version: { type: "boolean" } },
    strict: true, allowPositionals: false,
  });
  if (values.help) {
    console.log([
      "pfa [--config /path/config.json]",
      "pfa setup [--provider <id>] [--key <key> | --key-stdin] [--executor <model>] [--reviewer <model>]",
      "pfa auth <set|list|remove> ...",
      "pfa config <show|set> ...",
      "pfa models [provider] [--all]",
      "pfa status [--json]",
      "pfa env",
      "pfa install [--target /path/to/plugin] [--config /path/config.json]",
      "pfa exec [--cwd /path] [--prompt \"...\"] [--session-id <uuid>] [--read-only] [--config /path/config.json] [--quiet]",
      "pfa review [--cwd /path] [--prompt \"...\"] [--base-ref HEAD] [--config /path/config.json] [--quiet]",
      "",
      "Managed Pi SDK for Antigravity (stdio MCP + CLI fallback). Alias: pi-for-antigravity.",
      "Config precedence: --config, PFA_CONFIG, PLUGIN_DATA/config.json (if present), user config (~/.config/pi-for-antigravity/config.json).",
    ].join("\n"));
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
  server.server.onerror = error => console.error("[pfa]", error.message);
  await server.connect(transport);
}
main().catch(error => { console.error("[pfa]", error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
