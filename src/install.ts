import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { expandPath, loadConfig } from "./config.js";
import { resolvePiLaunch } from "./pi-launch.js";

const pluginName = "pi-for-antigravity";
export function pluginDirectory(): string { return join(homedir(), ".gemini", "config", "plugins", pluginName); }
async function installedConfig(directory: string): Promise<string | undefined> {
  try { await stat(directory); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  let manifest;
  try { manifest = JSON.parse(await readFile(join(directory, "plugin.json"), "utf8")); }
  catch { throw new Error("Refusing to replace an unrelated directory: " + directory); }
  if (manifest.name !== pluginName) throw new Error("Refusing to replace another plugin: " + directory);
  const mcp = JSON.parse(await readFile(join(directory, "mcp_config.json"), "utf8"));
  const args: string[] = mcp.mcpServers?.pi?.args || [];
  const at = args.indexOf("--config");
  return at >= 0 ? args[at + 1] : undefined;
}
export async function installPlugin(source: string, target = pluginDirectory(), options: { config?: string; previous?: string } = {}) {
  source = await realpath(source);
  target = resolve(target);
  const manifest = JSON.parse(await readFile(join(source, "plugin.json"), "utf8"));
  if (manifest.name !== pluginName) throw new Error("Not a Pi for Antigravity plugin bundle: " + source);
  for (const file of ["server.cjs", "mcp_config.json", "config.example.json", "rules/pi-delegation.md"]) {
    if (!(await stat(join(source, file))).isFile()) throw new Error("Incomplete plugin bundle: " + file);
  }
  const previous = await installedConfig(target);
  const remembered = options.previous ? await installedConfig(options.previous) : previous;
  const config = options.config ? expandPath(options.config) : remembered;
  if (config) await loadConfig(config);
  await mkdir(dirname(target), { recursive: true });
  const stage = await mkdtemp(join(dirname(target), ".pi-for-antigravity-install-"));
  const backup = target + ".backup-" + randomUUID();
  let moved = false;
  try {
    await cp(source, stage, { recursive: true });
    const mcpPath = join(stage, "mcp_config.json");
    const mcp = JSON.parse(await readFile(mcpPath, "utf8"));
    mcp.mcpServers.pi.command = process.execPath;
    mcp.mcpServers.pi.args = ["$" + "{PLUGIN_ROOT}/server.cjs", ...(config ? ["--config", config] : [])];
    await writeFile(mcpPath, JSON.stringify(mcp, null, 2) + "\n");
    try { await rename(target, backup); moved = true; }
    catch (error) { if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error; }
    try { await rename(stage, target); }
    catch (error) { if (moved) await rename(backup, target); throw error; }
    if (moved) {
      await rm(backup, { recursive: true, force: true }).catch(error =>
        console.warn("Could not remove old backup " + backup + ": " + (error instanceof Error ? error.message : String(error))));
    }
  } finally { await rm(stage, { recursive: true, force: true }); }
  return { target, config };
}
export async function reportInstallation(result: { target: string; config?: string }): Promise<void> {
  console.log("Installed: " + result.target);
  console.log("Config: " + (result.config || "PLUGIN_DATA/config.json (auto-created on first MCP start; uses your default pi model unless overridden)"));
  if (!result.config) console.log("Tip: edit config.json to customize per-role provider/model/thinking, or pass --config /abs/path/config.json.");
  let command = "pi";
  if (result.config) command = (await loadConfig(result.config)).pi.command;
  try {
    const invocation = await resolvePiLaunch(command);
    const probe = spawnSync(invocation.command, [...invocation.args, "--version"], { encoding: "utf8", timeout: 15000, windowsHide: true });
    if (probe.error || probe.status !== 0) throw probe.error || new Error(probe.stderr || "pi --version failed");
    console.log("Local pi: " + probe.stdout.trim());
  } catch (error) {
    console.warn("Local pi check failed: " + (error instanceof Error ? error.message : String(error)));
    console.warn("Ensure pi is installed and configured, or set pi.command in config.json.");
  }
  console.log("Restart Antigravity App or start a new agy conversation to use the plugin.");
}
