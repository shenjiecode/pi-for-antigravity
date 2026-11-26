import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { buildPlugin } from "./build-plugin.mjs";
import { installPlugin, pluginDirectory } from "../dist/install.js";

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit", windowsHide: true });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + " failed (" + result.status + ")");
}
async function main() {
  const { values } = parseArgs({ options: { config: { type: "string" } }, strict: true });
  const temporary = await mkdtemp(join(tmpdir(), "pi-agents-agy-"));
  try {
    const { target, config } = await installPlugin(await buildPlugin(), join(temporary, "plugin"), {
      config: values.config, previous: pluginDirectory(),
    });
    run("agy", ["plugin", "validate", "--strict", target]);
    run("agy", ["plugin", "install", target]);
    run("agy", ["plugin", "list"]);
    console.log("\nInstalled MCP + delegation rule. Start a new agy conversation.");
    console.log("Config: " + (config || "host-provided PLUGIN_DATA/config.json (created/imported on first MCP start)"));
    console.log("No main model, native agent, permissions, or global rules were replaced.");
  } finally { await rm(temporary, { recursive: true, force: true }); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
