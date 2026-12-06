import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, readdir, rm, access, realpath, rename } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { standalonePaths, defaultConfigPath, prepareConfig, loadConfig } from "../dist/config.js";
import { setStoredApiKey, upsertCustomProvider } from "../dist/auth.js";
import { installPlugin } from "../dist/install.js";
import { enableSystemCa, formatFailureHint, isTlsCertificateError, supportsSystemCaFlag } from "../dist/tls.js";
import { buildPlugin } from "../scripts/build-plugin.mjs";
import { packagePlugin } from "../scripts/package-plugin.mjs";
import { startMockOpenAIServer } from "./fixtures/mock-openai-server.mjs";

const root = resolve(import.meta.dirname, "..");
const example = {
  roles: { executor: { provider: "mock", model: "worker", thinking: "low" }, reviewer: { enabled: false } },
};
let bundle, bundleParent;
before(async () => {
  bundleParent = await realpath(await mkdtemp(join(tmpdir(), "pfa-bundle-tests-")));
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
    PFA_CONFIG: undefined,
    PFA_HOME: undefined,
    PI_FOR_ANTIGRAVITY_CONFIG: undefined,
    PLUGIN_DATA: data,
    PLUGIN_ROOT: plugin,
    XDG_CONFIG_HOME: join(dir, "xdg-config"),
    XDG_STATE_HOME: join(dir, "xdg-state"),
    APPDATA: join(dir, "roaming"),
    LOCALAPPDATA: join(dir, "local"),
  });
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return { dir, plugin, data };
}

test("standalone paths follow Windows AppData, XDG overrides, or PFA_HOME", () => {
  const p = standalonePaths("win32", { APPDATA: "C:\\Users\\Test User\\Roaming", LOCALAPPDATA: "C:\\Users\\Test User\\Local" }, "C:\\Users\\Test User");
  assert.equal(p.config, "C:\\Users\\Test User\\Roaming\\pi-for-antigravity\\config.json");
  assert.equal(p.agentDir, "C:\\Users\\Test User\\Roaming\\pi-for-antigravity\\pi");
  assert.equal(p.state, "C:\\Users\\Test User\\Local\\pi-for-antigravity");
  assert.equal(standalonePaths("linux", { XDG_CONFIG_HOME: "/custom" }, "/home/test").config, "/custom/pi-for-antigravity/config.json");
  const custom = standalonePaths("linux", { PFA_HOME: "/opt/pfa-home" }, "/home/test");
  assert.equal(custom.config, "/opt/pfa-home/config.json");
  assert.equal(custom.agentDir, "/opt/pfa-home/pi");
  assert.equal(custom.state, "/opt/pfa-home/state");
});

test("plugin shares canonical user config/auth with CLI while storing runtime state in PLUGIN_DATA", async t => {
  const { data, plugin } = await fixture(t);
  const path = await prepareConfig();
  assert.equal(path, standalonePaths().config);
  const loaded = await loadConfig(path);
  assert.equal(loaded.agentDir, standalonePaths().agentDir);
  assert.equal(loaded.stateDir, join(data, "state"));
  assert.deepEqual(await readdir(plugin), ["config.example.json"]);
});

test("existing legacy PLUGIN_DATA/config.json is still honored and shares canonical auth store", async t => {
  const { data } = await fixture(t);
  await mkdir(data, { recursive: true });
  const path = join(data, "config.json");
  await writeFile(path, JSON.stringify({ ...example, pi: { command: "pi" } }));
  assert.equal(defaultConfigPath(), path);
  const loaded = await loadConfig(path);
  assert.equal(loaded.stateDir, join(data, "state"));
  assert.equal(loaded.agentDir, standalonePaths().agentDir);
});

test("explicit config and env override default config without creating files", async t => {
  const { dir, data } = await fixture(t);
  const explicit = join(dir, "explicit.json"), env = join(dir, "env.json");
  process.env.PFA_CONFIG = env;
  assert.equal(defaultConfigPath(), env);
  assert.equal(await prepareConfig(explicit), explicit);
  assert.equal(await prepareConfig(), env);
  await assert.rejects(access(data));
  await assert.rejects(loadConfig(explicit), /Cannot read config/);
});

test("existing config is never overwritten, even when invalid", async t => {
  const { dir } = await fixture(t);
  const path = standalonePaths().config;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, "broken but user-owned");
  assert.equal(await prepareConfig(), path);
  await assert.rejects(loadConfig(path));
  assert.equal(await readFile(path, "utf8"), "broken but user-owned");
  assert.ok(dir);
});

test("concurrent startups publish one complete config without leftovers", async t => {
  await fixture(t);
  const files = await Promise.all(Array.from({ length: 5 }, () => prepareConfig()));
  assert.equal(new Set(files).size, 1);
  assert.equal((await loadConfig(files[0])).roles.executor.model, "worker");
  assert.deepEqual(await readdir(dirname(files[0])), ["config.json"]);
});

test("Windows-style UTF-8 BOM config is readable", async t => {
  const { dir } = await fixture(t);
  const path = join(dir, "bom.json");
  await writeFile(path, "\uFEFF" + JSON.stringify(example));
  assert.equal((await loadConfig(path)).roles.executor.model, "worker");
});

test("App installer uses local Node, preserves external data and leaves release portable", async t => {
  const { dir } = await fixture(t);
  const configPath = await prepareConfig();
  const before = await readFile(configPath, "utf8");
  const target = join(dir, "installed plugin");
  await installPlugin(bundle, target);
  const mcp = JSON.parse(await readFile(join(target, "mcp_config.json"), "utf8"));
  assert.equal(mcp.mcpServers.pi.command, process.execPath);
  const expectedArgs = [...(supportsSystemCaFlag() ? ["--use-system-ca"] : []), "$" + "{PLUGIN_ROOT}/server.mjs"];
  assert.deepEqual(mcp.mcpServers.pi.args, expectedArgs);
  await installPlugin(bundle, target);
  assert.equal(await readFile(configPath, "utf8"), before);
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

test("installer refuses to overwrite an unrelated directory", async t => {
  const { dir } = await fixture(t);
  const target = join(dir, "unrelated");
  await mkdir(target);
  await writeFile(join(target, "keep.txt"), "keep");
  await assert.rejects(installPlugin(bundle, target), /unrelated directory/);
  assert.equal(await readFile(join(target, "keep.txt"), "utf8"), "keep");
});

test("installer retries transient EPERM on rename and falls back to copy when Windows locks rename", async t => {
  const { dir } = await fixture(t);
  const makeErr = code => Object.assign(new Error(`${code}: operation not permitted`), { code });

  // 1) Transient EPERM on stage -> target rename succeeds on retry
  const targetRetry = join(dir, "retry-install");
  let renameAttempts = 0;
  let sleeps = 0;
  await installPlugin(bundle, targetRetry, {
    fsOps: {
      sleep: async () => { sleeps += 1; },
      rename: async (from, to) => {
        if (to === targetRetry && renameAttempts < 2) {
          renameAttempts += 1;
          throw makeErr("EPERM");
        }
        return rename(from, to);
      },
    },
  });
  assert.equal(renameAttempts, 2);
  assert.equal(sleeps, 2);
  await access(join(targetRetry, "server.mjs"));

  // 2) Persistent EPERM on fresh install stage -> target rename falls back to copy
  const targetFallback = join(dir, "fallback-install");
  await installPlugin(bundle, targetFallback, {
    fsOps: {
      sleep: async () => {},
      rename: async (from, to) => {
        if (to === targetFallback) throw makeErr("EPERM");
        return rename(from, to);
      },
    },
  });
  await access(join(targetFallback, "server.mjs"));
  const fallbackMcp = JSON.parse(await readFile(join(targetFallback, "mcp_config.json"), "utf8"));
  assert.equal(fallbackMcp.mcpServers.pi.command, process.execPath);
  assert.deepEqual(fallbackMcp.mcpServers.pi.args, [
    ...(supportsSystemCaFlag() ? ["--use-system-ca"] : []),
    "$" + "{PLUGIN_ROOT}/server.mjs",
  ]);

  // 3) Persistent EPERM on target -> backup during upgrade copies in place, removes stale server.cjs, preserves --config
  const configPath = join(dir, "custom.json");
  await writeFile(configPath, JSON.stringify(example));
  const targetUpgrade = join(dir, "upgrade-install");
  await installPlugin(bundle, targetUpgrade, { config: configPath });
  await writeFile(join(targetUpgrade, "server.cjs"), "// legacy v0.3.x entry\n");
  await installPlugin(bundle, targetUpgrade, {
    fsOps: {
      sleep: async () => {},
      rename: async () => { throw makeErr("EBUSY"); },
    },
  });
  await access(join(targetUpgrade, "server.mjs"));
  await assert.rejects(access(join(targetUpgrade, "server.cjs")));
  const upgradeMcp = JSON.parse(await readFile(join(targetUpgrade, "mcp_config.json"), "utf8"));
  assert.deepEqual(upgradeMcp.mcpServers.pi.args.slice(-2), ["--config", configPath]);

  // 4) Persistent EPERM on both rename and copy restores backup and reports actionable Antigravity close hint
  const targetLocked = join(dir, "locked-install");
  await installPlugin(bundle, targetLocked);
  await writeFile(join(targetLocked, "sentinel.txt"), "keep-backup");
  await assert.rejects(
    installPlugin(bundle, targetLocked, {
      fsOps: {
        sleep: async () => {},
        rename: async (from, to) => {
          if (to === targetLocked && !String(from).includes(".backup-")) throw makeErr("EPERM");
          return rename(from, to);
        },
        cp: async () => { throw makeErr("EPERM"); },
      },
    }),
    /Close Antigravity App.*pfa install/s,
  );
  assert.equal(await readFile(join(targetLocked, "sentinel.txt"), "utf8"), "keep-backup");
});

test("bundled App installer works without agy or npm on PATH", async t => {
  const { dir } = await fixture(t);
  const target = join(dir, "app-only");
  const result = spawnSync(process.execPath, [join(bundle, "install.cjs"), "--target", target], {
    encoding: "utf8", env: { ...process.env, PATH: "", Path: "" }, windowsHide: true,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Installed:/);
  await access(join(target, "server.mjs"));
});

test("CLI install subcommand installs bundled plugin with pinned Node", async t => {
  const { dir } = await fixture(t);
  await access(join(root, "build/antigravity/server.mjs")).catch(() => buildPlugin());
  const target = join(dir, "cli-installed");
  const result = spawnSync(process.execPath, [join(root, "dist/index.js"), "install", "--target", target], {
    encoding: "utf8", windowsHide: true,
  });
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.match(result.stdout, /Installed:/);
  const mcp = JSON.parse(await readFile(join(target, "mcp_config.json"), "utf8"));
  assert.equal(mcp.mcpServers.pi.command, process.execPath);
  await access(join(target, "server.mjs"));
});

test("portable ZIP has checksums, ESM server.mjs, and no machine-local config paths", async t => {
  const { dir } = await fixture(t);
  const zip = await packagePlugin(bundle, join(dir, "plugin.zip"));
  const bytes = await readFile(zip), files = unzipSync(bytes);
  const decoder = new TextDecoder();
  const expectedFiles = [
    "LICENSE", "README.md", "THIRD_PARTY_NOTICES.txt", "assets/logo.png",
    "config.example.json", "install.cjs", "mcp_config.json", "photon_rs_bg.wasm",
    "plugin.json", "rules/pi-delegation.md", "server.mjs", "zh.md",
  ].map(name => "pi-for-antigravity/" + name).sort();
  assert.deepEqual(Object.keys(files).sort(), expectedFiles);
  const notices = decoder.decode(files["pi-for-antigravity/THIRD_PARTY_NOTICES.txt"]);
  assert.match(notices, /@modelcontextprotocol\/sdk/);
  assert.match(notices, /@earendil-works\/pi-coding-agent/);
  assert.match(notices, /zod/);
  assert.equal(decoder.decode(files["pi-for-antigravity/LICENSE"]), await readFile(join(root, "LICENSE"), "utf8"));
  assert.doesNotMatch(decoder.decode(files["pi-for-antigravity/README.md"]), /img\.shields\.io|badge\.svg/);
  assert.doesNotMatch(decoder.decode(files["pi-for-antigravity/zh.md"]), /img\.shields\.io|badge\.svg/);
  assert.equal(JSON.parse(decoder.decode(files["pi-for-antigravity/plugin.json"])).license, "MIT");
  assert.equal(files["pi-for-antigravity/config.json"], undefined);
  const mcp = JSON.parse(decoder.decode(files["pi-for-antigravity/mcp_config.json"]));
  assert.equal(mcp.mcpServers.pi.command, "node");
  assert.deepEqual(mcp.mcpServers.pi.args, ["$" + "{PLUGIN_ROOT}/server.mjs"]);
  assert.match(await readFile(zip + ".sha256", "utf8"), new RegExp("^" + createHash("sha256").update(bytes).digest("hex")));
});

test("plugin stdio shares managed auth configured once locally without re-login", async t => {
  const { dir, data } = await fixture(t);
  const mock = await startMockOpenAIServer();
  t.after(() => mock.close());
  // Simulate user running `pfa setup` once in terminal (writes to canonical standalone agentDir)
  const userAgentDir = standalonePaths().agentDir;
  await setStoredApiKey(userAgentDir, "mock", "shared-once-key");
  await upsertCustomProvider(userAgentDir, { provider: "mock", baseUrl: mock.baseUrl, modelId: "worker" });
  const cwd = join(dir, "work"); await mkdir(cwd);
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(bundle, "server.mjs")],
    env: { ...process.env },
    stderr: "pipe",
  });
  const client = new Client({ name: "plugin-shared-auth-test", version: "1" });
  let stderr = ""; transport.stderr?.on("data", chunk => { stderr += chunk; });
  t.after(() => client.close());
  await client.connect(transport);
  assert.match(client.getInstructions(), /Config file:/);
  const response = await client.callTool({ name: "execute", arguments: { cwd, prompt: '{"mode":"echo"}' } });
  assert.equal(response.isError, false, JSON.stringify(response));
  assert.equal(response.structuredContent.config_path, standalonePaths().config);
  assert.ok(response.structuredContent.session_path.startsWith(join(data, "state", "sessions")));
  assert.equal(JSON.parse(response.structuredContent.result).authorization, "Bearer shared-once-key");
  assert.match(stderr, /Initialized config:/);
  await client.close();
});

test("TLS system CA support: installer opt-out (--no-system-ca), runtime CA merge, and actionable TLS hints", async t => {
  const { dir } = await fixture(t);

  // 1) --no-system-ca omits --use-system-ca from installed mcp_config.json
  const targetNoCa = join(dir, "no-ca-plugin");
  const cliRes = spawnSync(process.execPath, [join(root, "dist/index.js"), "install", "--target", targetNoCa, "--no-system-ca"], {
    encoding: "utf8", windowsHide: true,
  });
  assert.equal(cliRes.status, 0, cliRes.stdout + cliRes.stderr);
  const noCaMcp = JSON.parse(await readFile(join(targetNoCa, "mcp_config.json"), "utf8"));
  assert.deepEqual(noCaMcp.mcpServers.pi.args, ["$" + "{PLUGIN_ROOT}/server.mjs"]);

  // 2) enableSystemCa merges default + system CAs, respects PFA_NO_SYSTEM_CA=1, and handles store errors gracefully
  let appliedCerts = null;
  const fakeTls = {
    getCACertificates: type => (type === "system" ? ["SYS-CA-1"] : ["BUNDLED-CA-1"]),
    setDefaultCACertificates: certs => { appliedCerts = certs; },
  };
  assert.equal(enableSystemCa({ PFA_NO_SYSTEM_CA: "1" }, fakeTls), false);
  assert.equal(appliedCerts, null);
  assert.equal(enableSystemCa({}, fakeTls), true);
  assert.deepEqual(appliedCerts, ["BUNDLED-CA-1", "SYS-CA-1"]);
  assert.equal(enableSystemCa({}, {
    getCACertificates: () => { throw new Error("os store unavailable"); },
    setDefaultCACertificates: () => {},
  }), false);

  // 3) TLS certificate errors produce dedicated proxy/AV CA hint instead of generic config hint
  assert.equal(isTlsCertificateError("Connection error.: self-signed certificate in certificate chain (SELF_SIGNED_CERT_IN_CHAIN)"), true);
  assert.equal(isTlsCertificateError("UNABLE_TO_VERIFY_LEAF_SIGNATURE"), true);
  assert.equal(isTlsCertificateError("Incorrect API key provided"), false);
  const tlsHint = formatFailureHint("Connection error.: SELF_SIGNED_CERT_IN_CHAIN", "/tmp/config.json");
  assert.match(tlsHint, /--use-system-ca/);
  assert.match(tlsHint, /NODE_EXTRA_CA_CERTS/);
  const genericHint = formatFailureHint("Incorrect API key provided", "/tmp/config.json");
  assert.match(genericHint, /pfa status/);
});
