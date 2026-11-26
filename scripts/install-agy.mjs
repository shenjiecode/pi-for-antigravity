import { readFile, writeFile, mkdir, access } from "node:fs/promises";
import { constants } from "node:fs";
import { dirname, join, delimiter } from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { buildPlugin, root } from "./build-plugin.mjs";
import { defaultConfigPath, expandPath, loadConfig } from "../dist/config.js";

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit" });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(command + " failed (" + result.status + ")");
}
async function findPi() {
  for (const dir of (process.env.PATH || "").split(delimiter)) {
    const file = join(dir, process.platform === "win32" ? "pi.cmd" : "pi");
    try { await access(file, constants.X_OK); return file; } catch {}
  }
  return "pi";
}
async function main() {
  const { values } = parseArgs({ options: { config: { type: "string" } }, strict: true });
  const configPath = values.config ? expandPath(values.config) : defaultConfigPath();
  await mkdir(dirname(configPath), { recursive: true, mode: 0o700 });
  const example = JSON.parse(await readFile(join(root, "examples", "config.json"), "utf8"));
  example.pi.command = await findPi();
  try {
    await writeFile(configPath, JSON.stringify(example, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    console.log("Created model config: " + configPath + " (GLM example; edit to choose your models).");
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    console.log("Keeping existing model config: " + configPath);
  }
  const config = await loadConfig(configPath);
  run(config.pi.command, ["--version"]);
  const output = await buildPlugin();
  const mcpPath = join(output, "mcp_config.json");
  const mcp = JSON.parse(await readFile(mcpPath, "utf8"));
  // Pin only this local install's Node path; the source template stays portable.
  mcp.mcpServers.pi.command = process.execPath;
  mcp.mcpServers.pi.args.push("--config", configPath);
  await writeFile(mcpPath, JSON.stringify(mcp, null, 2) + "\n");
  run("agy", ["plugin", "validate", "--strict", output]);
  run("agy", ["plugin", "install", output]);
  run("agy", ["plugin", "list"]);
  console.log("\nInstalled MCP + delegation rule together. Start a new agy conversation to load them.\nModels: " + configPath + "\nNo main model, native agent, permissions, or global rules were replaced.");
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
