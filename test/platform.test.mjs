import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, cp, readdir, rm, access, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { standalonePaths, defaultConfigPath, prepareConfig, loadConfig } from "../dist/config.js";
import { resolvePiLaunch } from "../dist/pi-launch.js";
import { installPlugin } from "../dist/install.js";
import { buildPlugin } from "../scripts/build-plugin.mjs";
import { packagePlugin } from "../scripts/package-plugin.mjs";

const root = resolve(import.meta.dirname, "..");
const example = {
  pi: { command: join(root, "test/fixtures/fake-pi.mjs") },
  roles: { executor: { provider: "fake", model: "worker", thinking: "low" }, reviewer: { enabled: false } },
};
let bundle, bundleParent;
before(async () => {
  bundleParent = await realpath(await mkdtemp(join(tmpdir(), "pi-agents-bundle-tests-")));
  bundle = await buildPlugin(join(bundleParent, "bundle"));
});
after(() => rm(bundleParent, { recursive: true, force: true }));
function environment(t, changes) {
  const previous = Object.fromEntries(Object.keys(changes).map(key => [key, process.env[key]]));
  for (const [key, value] of Object.entries(changes)) value === undefined ? delete process.env[key] : process.env[key] = value;
  t.after(() => { for (const [key, value] of Object.entries(previous)) value === undefined ? delete process.env[key] : process.env[key] = value; });
}
async function fixture(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pi agents 空格 & ")));
  const plugin = join(dir, "plugin");
  const data = join(dir, "persistent data");
  await mkdir(plugin);
  await writeFile(join(plugin, "config.example.json"), JSON.stringify(example));
  environment(t, {
    PI_AGENTS_CONFIG: undefined, PLUGIN_DATA: data, PLUGIN_ROOT: plugin,
    XDG_CONFIG_HOME: join(dir, "xdg-config"), XDG_STATE_HOME: join(dir, "xdg-state"),
    APPDATA: join(dir, "roaming"), LOCALAPPDATA: join(dir, "local"),
  });
  t.after(() => rm(dir, { recursive: true, force: true }));
  return { dir, plugin, data };
}
async function npmShim(dir, local = false) {
  const prefix = join(dir, local ? "node_modules" : "npm prefix");
  const shim = join(prefix, local ? ".bin" : "", "pi.cmd");
  const pkg = join(prefix, local ? "" : "node_modules", "@earendil-works", "pi-coding-agent");
  await mkdir(dirname(shim), { recursive: true });
  await mkdir(join(pkg, "dist"), { recursive: true });
  await writeFile(shim, "@echo off\r\nexit /b 99\r\n", { mode: 0o755 });
  await writeFile(join(pkg, "package.json"), JSON.stringify({ name: "@earendil-works/pi-coding-agent", bin: { pi: "dist/cli.js" }, type: "module" }));
  const entry = join(pkg, "dist", "cli.js");
  await cp(join(root, "test/fixtures/fake-pi.mjs"), entry);
  return { shim, entry };
}
test("standalone paths follow Windows AppData or explicit XDG overrides", () => {
  const p = standalonePaths("win32", { APPDATA: "C:\\Users\\Test User\\Roaming", LOCALAPPDATA: "C:\\Users\\Test User\\Local" }, "C:\\Users\\Test User");
  assert.equal(p.config, "C:\\Users\\Test User\\Roaming\\pi-agents-mcp\\config.json");
  assert.equal(p.state, "C:\\Users\\Test User\\Local\\pi-agents-mcp");
  assert.equal(p.legacy.config, "C:\\Users\\Test User\\.config\\pi-agents-mcp\\config.json");
  assert.equal(standalonePaths("linux", { XDG_CONFIG_HOME: "/custom" }, "/home/test").config, "/custom/pi-agents-mcp/config.json");
});
test("plugin bootstrap uses host data and keeps code directory unchanged", async t => {
  const { data, plugin } = await fixture(t);
  const path = await prepareConfig();
  assert.equal(path, join(data, "config.json"));
  assert.equal((await loadConfig(path)).stateDir, join(data, "state"));
  assert.deepEqual(await readdir(plugin), ["config.example.json"]);
});
test("explicit config and env override plugin data without creating files", async t => {
  const { dir, data } = await fixture(t);
  const explicit = join(dir, "explicit.json"), env = join(dir, "env.json");
  process.env.PI_AGENTS_CONFIG = env;
  assert.equal(defaultConfigPath(), env);
  assert.equal(await prepareConfig(explicit), explicit);
  assert.equal(await prepareConfig(), env);
  await assert.rejects(access(data));
  await assert.rejects(loadConfig(explicit), /Cannot read config/);
});
test("migration preserves old config bytes, relative paths and original session storage", async t => {
  const { dir, data } = await fixture(t);
  const old = standalonePaths().config;
  await mkdir(dirname(old), { recursive: true });
  const value = { ...example, pi: { command: "./bin/pi.cmd", agentDir: "./agent" } };
  const original = JSON.stringify(value, null, 2);
  await writeFile(old, original);
  const oldState = standalonePaths().legacy.state;
  await mkdir(join(oldState, "sessions"), { recursive: true });
  await writeFile(join(oldState, "sessions", "retained.txt"), "old session");
  const migrated = await loadConfig(await prepareConfig());
  assert.equal(migrated.stateDir, oldState);
  assert.equal(migrated.pi.command, join(dirname(old), "bin", "pi.cmd"));
  assert.equal(migrated.pi.agentDir, join(dirname(old), "agent"));
  assert.equal(await readFile(old, "utf8"), original);
  assert.equal(await readFile(join(oldState, "sessions", "retained.txt"), "utf8"), "old session");
  assert.equal(await prepareConfig(), join(data, "config.json"));
  assert.ok(dir);
});
test("existing plugin config is never overwritten, even when invalid", async t => {
  const { data } = await fixture(t);
  await mkdir(data);
  const path = join(data, "config.json");
  await writeFile(path, "broken but user-owned");
  assert.equal(await prepareConfig(), path);
  await assert.rejects(loadConfig(path));
  assert.equal(await readFile(path, "utf8"), "broken but user-owned");
});
test("invalid legacy config fails visibly instead of choosing new models", async t => {
  await fixture(t);
  const old = standalonePaths().config;
  await mkdir(dirname(old), { recursive: true });
  await writeFile(old, "{broken");
  await assert.rejects(prepareConfig());
});
test("concurrent plugin startups publish one complete config without leftovers", async t => {
  const { data } = await fixture(t);
  const files = await Promise.all(Array.from({ length: 5 }, () => prepareConfig()));
  assert.equal(new Set(files).size, 1);
  assert.equal((await loadConfig(files[0])).roles.executor.model, "worker");
  assert.deepEqual(await readdir(data), ["config.json"]);
});
test("Windows-style UTF-8 BOM config is readable", async t => {
  const { dir } = await fixture(t);
  const path = join(dir, "bom.json");
  await writeFile(path, "\uFEFF" + JSON.stringify(example));
  assert.equal((await loadConfig(path)).roles.executor.model, "worker");
});
test("global npm pi.cmd launches its JavaScript entry without cmd.exe", async t => {
  const { dir } = await fixture(t);
  const { shim, entry } = await npmShim(dir);
  const launch = await resolvePiLaunch(shim);
  assert.deepEqual(launch, { command: process.execPath, args: [entry] });
  const result = spawnSync(launch.command, [...launch.args, "--version"], { encoding: "utf8", windowsHide: true });
  assert.equal(result.status, 0);
  assert.match(result.stdout, /fake/);
});
test("official managed pi.cmd uses its adjacent stable JavaScript launcher", async t => {
  const { dir } = await fixture(t);
  const bin = join(dir, "agent", "bin"); await mkdir(bin, { recursive: true });
  const shim = join(bin, "pi.cmd"), entry = join(bin, "pi-launcher.js");
  await writeFile(shim, "@echo off\r\nexit /b 99\r\n");
  await writeFile(entry, "console.log(\"managed pi fixture\")");
  const launch = await resolvePiLaunch(shim);
  assert.deepEqual(launch, { command: process.execPath, args: [entry] });
  assert.equal(spawnSync(launch.command, [...launch.args, "--version"], { encoding: "utf8" }).stdout.trim(), "managed pi fixture");
});
test("native Windows GUI lookup discovers a managed pi installation without PATH", { skip: process.platform !== "win32" }, async t => {
  const { dir } = await fixture(t);
  const agent = join(dir, "managed agent"), bin = join(agent, "bin"); await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "pi.cmd"), "exit /b 99");
  await writeFile(join(bin, "pi-launcher.js"), "console.log(\"managed fixture\")");
  assert.deepEqual(await resolvePiLaunch("pi", { PATH: "", PI_CODING_AGENT_DIR: agent }), { command: process.execPath, args: [join(bin, "pi-launcher.js")] });
});
test("project-local npm .bin shim resolves through the installed package bin field", async t => {
  const { dir } = await fixture(t);
  const { shim, entry } = await npmShim(dir, true);
  assert.deepEqual(await resolvePiLaunch(shim), { command: process.execPath, args: [entry] });
});
test("explicit JS entries require no executable bit and unknown shell wrappers fail clearly", async t => {
  const { dir } = await fixture(t);
  const entry = join(dir, "pi entry.mjs");
  await writeFile(entry, "console.log('pi entry')", { mode: 0o600 });
  assert.deepEqual(await resolvePiLaunch(entry), { command: process.execPath, args: [entry] });
  const wrapper = join(dir, "other.cmd");
  await writeFile(wrapper, "exit /b 0");
  await assert.rejects(resolvePiLaunch(wrapper), /Shell wrappers are not executed/);
});
test("native Windows GUI lookup falls back to APPDATA npm when PATH has no pi", { skip: process.platform !== "win32" }, async t => {
  const { dir } = await fixture(t);
  const { shim, entry } = await npmShim(dir);
  const appData = join(dir, "appdata");
  await mkdir(appData);
  await cp(dirname(shim), join(appData, "npm"), { recursive: true });
  const launch = await resolvePiLaunch("pi", { Path: "", APPDATA: appData });
  assert.equal(launch.command, process.execPath);
  assert.equal(launch.args[0], join(appData, "npm", "node_modules", "@earendil-works", "pi-coding-agent", "dist", "cli.js"));
  assert.ok(entry);
});
test("App installer uses local Node, preserves external data and leaves release portable", async t => {
  const { dir, data } = await fixture(t);
  await prepareConfig();
  const before = await readFile(join(data, "config.json"), "utf8");
  const target = join(dir, "installed plugin");
  await installPlugin(bundle, target);
  const mcp = JSON.parse(await readFile(join(target, "mcp_config.json"), "utf8"));
  assert.equal(mcp.mcpServers.pi.command, process.execPath);
  assert.deepEqual(mcp.mcpServers.pi.args, ["$" + "{PLUGIN_ROOT}/server.cjs"]);
  await installPlugin(bundle, target);
  assert.equal(await readFile(join(data, "config.json"), "utf8"), before);
  assert.equal(JSON.parse(await readFile(join(bundle, "mcp_config.json"), "utf8")).mcpServers.pi.command, "node");
});
test("custom config selection survives plugin updates", async t => {
  const { dir } = await fixture(t);
  const config = join(dir, "chosen.json");
  await writeFile(config, JSON.stringify(example));
  const target = join(dir, "installed");
  await installPlugin(bundle, target, { config });
  await installPlugin(bundle, target);
  const args = JSON.parse(await readFile(join(target, "mcp_config.json"), "utf8")).mcpServers.pi.args;
  assert.deepEqual(args.slice(-2), ["--config", config]);
});
test("v0.1 default config pin is removed on update but original file remains", async t => {
  const { dir } = await fixture(t);
  const old = standalonePaths().config;
  await mkdir(dirname(old), { recursive: true });
  await writeFile(old, JSON.stringify(example));
  const target = join(dir, "installed");
  await installPlugin(bundle, target, { config: old });
  const manifest = JSON.parse(await readFile(join(target, "plugin.json"), "utf8"));
  manifest.version = "0.1.0";
  await writeFile(join(target, "plugin.json"), JSON.stringify(manifest));
  await installPlugin(bundle, target);
  const args = JSON.parse(await readFile(join(target, "mcp_config.json"), "utf8")).mcpServers.pi.args;
  assert.equal(args.includes("--config"), false);
  await access(old);
});
test("an explicit v0.2 standalone-default config selection survives updates", async t => {
  const { dir } = await fixture(t);
  const config = standalonePaths().config;
  await mkdir(dirname(config), { recursive: true });
  await writeFile(config, JSON.stringify(example));
  const target = join(dir, "installed");
  await installPlugin(bundle, target, { config });
  await installPlugin(bundle, target);
  const args = JSON.parse(await readFile(join(target, "mcp_config.json"), "utf8")).mcpServers.pi.args;
  assert.deepEqual(args.slice(-2), ["--config", config]);
});
test("installer refuses to overwrite an unrelated directory", async t => {
  const { dir } = await fixture(t);
  const target = join(dir, "unrelated");
  await mkdir(target);
  await writeFile(join(target, "keep.txt"), "keep");
  await assert.rejects(installPlugin(bundle, target), /unrelated directory/);
  assert.equal(await readFile(join(target, "keep.txt"), "utf8"), "keep");
});
test("bundled App installer works without agy or npm on PATH", async t => {
  const { dir } = await fixture(t);
  const target = join(dir, "app-only");
  const result = spawnSync(process.execPath, [join(bundle, "install.cjs"), "--target", target], {
    encoding: "utf8", env: { ...process.env, PATH: "", Path: "" }, windowsHide: true,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Installed:/);
  await access(join(target, "server.cjs"));
});
test("portable ZIP has checksums and no machine-local config paths", async t => {
  const { dir } = await fixture(t);
  const zip = await packagePlugin(bundle, join(dir, "plugin.zip"));
  const bytes = await readFile(zip), files = unzipSync(bytes);
  const decoder = new TextDecoder();
  // An exact distribution inventory catches accidental personal files and logs.
  assert.deepEqual(Object.keys(files).sort(), [
    "LICENSE", "README.md", "THIRD_PARTY_NOTICES.txt", "assets/logo.png",
    "config.example.json", "install.cjs", "mcp_config.json", "plugin.json",
    "rules/pi-delegation.md", "server.cjs", "zh.md",
  ].map(name => "pi-agents-mcp/" + name).sort());
  const notices = decoder.decode(files["pi-agents-mcp/THIRD_PARTY_NOTICES.txt"]);
  assert.match(notices, /@modelcontextprotocol\/sdk/);
  assert.match(notices, /zod/);
  assert.ok(files["pi-agents-mcp/install.cjs"]);
  assert.ok(files["pi-agents-mcp/server.cjs"]);
  assert.ok(files["pi-agents-mcp/config.example.json"]);
  assert.equal(decoder.decode(files["pi-agents-mcp/LICENSE"]), await readFile(join(root, "LICENSE"), "utf8"));
  assert.equal(JSON.parse(decoder.decode(files["pi-agents-mcp/plugin.json"])).license, "MIT");
  assert.equal(files["pi-agents-mcp/config.json"], undefined);
  const mcp = JSON.parse(decoder.decode(files["pi-agents-mcp/mcp_config.json"]));
  assert.equal(mcp.mcpServers.pi.command, "node");
  assert.deepEqual(mcp.mcpServers.pi.args, ["$" + "{PLUGIN_ROOT}/server.cjs"]);
  assert.match(await readFile(zip + ".sha256", "utf8"), new RegExp("^" + createHash("sha256").update(bytes).digest("hex")));
});
test("plugin stdio bootstraps in host data and executes through an npm shim", async t => {
  const { dir, data, plugin } = await fixture(t);
  const { shim } = await npmShim(dir);
  await writeFile(join(plugin, "config.example.json"), JSON.stringify({ ...example, pi: { command: shim } }));
  const cwd = join(dir, "work"); await mkdir(cwd);
  const transport = new StdioClientTransport({ command: process.execPath, args: [join(bundle, "server.cjs")], env: { ...process.env }, stderr: "pipe" });
  const client = new Client({ name: "plugin-data-test", version: "1" });
  let stderr = ""; transport.stderr?.on("data", chunk => { stderr += chunk; });
  t.after(() => client.close());
  await client.connect(transport);
  assert.match(client.getInstructions(), /Config file:/);
  const response = await client.callTool({ name: "execute", arguments: { cwd, prompt: '{"mode":"echo"}' } });
  assert.equal(response.isError, false, JSON.stringify(response));
  assert.equal(response.structuredContent.config_path, join(data, "config.json"));
  assert.ok(response.structuredContent.session_path.startsWith(join(data, "state", "sessions")));
  const answer = JSON.parse(response.structuredContent.result);
  assert.ok(answer.args.includes("--no-extensions"));
  assert.ok(answer.args.includes("--no-mcp"));
  assert.match(stderr, /Config:/);
  await client.close();
});
