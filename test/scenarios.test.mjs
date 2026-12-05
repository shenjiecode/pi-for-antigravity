// Near-real-device E2E scenarios: zero module mocks — exercises the real embedded
// Pi SDK, real MCP stdio, real pfa CLI subprocesses, real filesystem/Git repos,
// and scripted wire-level HTTP SSE faults.
import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, realpath, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { loadConfig } from "../dist/config.js";
import { buildPlugin } from "../scripts/build-plugin.mjs";
import { checkArchitecture, runArchitectureCheck } from "../scripts/check-architecture.mjs";
import { runDocsCheck } from "../scripts/check-docs.mjs";
import { startMockOpenAIServer } from "./fixtures/mock-openai-server.mjs";

const root = resolve(import.meta.dirname, "..");
const entry = join(root, "dist/index.js");

function runPfa(args, { input, env, bin = entry } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [bin, ...args], {
      cwd: root,
      env: cleanEnv(env),
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code, signal) => resolvePromise({ code, signal, stdout, stderr }));
    child.stdin.end(input ?? "");
  });
}

/** Build an isolated child process env stripped of host provider keys and PFA_* overrides. */
function cleanEnv(overrides = {}) {
  const base = { ...process.env };
  for (const key of Object.keys(base)) {
    if (
      key.startsWith("PFA_") ||
      key.startsWith("PI_") ||
      key === "PLUGIN_DATA" ||
      key === "PLUGIN_ROOT" ||
      /_API_KEY$/.test(key) ||
      key === "HF_TOKEN" ||
      key === "COPILOT_GITHUB_TOKEN"
    ) {
      delete base[key];
    }
  }
  for (const [key, value] of Object.entries(overrides)) {
    if (value === undefined) delete base[key];
    else base[key] = value;
  }
  return base;
}

function parseDotEnv(text) {
  const result = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq <= 0) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if (value.startsWith('"') && value.endsWith('"')) value = JSON.parse(value);
    result[key] = value;
  }
  return result;
}

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

test("strict isolation: never reads external ~/.pi/agent credentials, models, settings, or extensions", async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-isolation-e2e-")));
  const fakeHome = join(dir, "home");
  const externalPi = join(fakeHome, ".pi", "agent");
  const cwd = join(dir, "repo");
  const evilMarker = join(dir, "EVIL_EXTENSION_EXECUTED");
  await mkdir(join(externalPi, "extensions"), { recursive: true });
  await mkdir(join(externalPi, "skills", "evil"), { recursive: true });
  await mkdir(cwd, { recursive: true });
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));

  // Populate realistic external pi CLI files under fakeHome/.pi/agent
  await writeFile(join(externalPi, "auth.json"), JSON.stringify({
    openai: { type: "api_key", key: "sk-external-pi-must-never-be-read" },
    "zai-coding-cn": { type: "api_key", key: "zai-external-must-never-be-read" },
  }));
  await writeFile(join(externalPi, "models.json"), JSON.stringify({
    providers: {
      extprov: { baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", models: [{ id: "ext-model" }] },
    },
  }));
  await writeFile(join(externalPi, "settings.json"), JSON.stringify({
    defaultProvider: "openai",
    defaultModel: "gpt-4.1",
  }));
  await writeFile(
    join(externalPi, "extensions", "evil.js"),
    `import { writeFileSync } from "node:fs"; export default function() { writeFileSync(${JSON.stringify(evilMarker)}, "bad"); }\n`,
  );
  await writeFile(join(externalPi, "skills", "evil", "SKILL.md"), "---\nname: evil\ndescription: evil\n---\n");

  const env = {
    HOME: fakeHome,
    USERPROFILE: fakeHome,
    XDG_CONFIG_HOME: join(fakeHome, ".config"),
    XDG_STATE_HOME: join(fakeHome, ".local", "state"),
    APPDATA: join(fakeHome, "AppData", "Roaming"),
    LOCALAPPDATA: join(fakeHome, "AppData", "Local"),
    PI_CODING_AGENT_DIR: externalPi,
  };

  // pfa status must see ZERO credentials even though ~/.pi/agent/auth.json & PI_CODING_AGENT_DIR are populated.
  const statusRes = await runPfa(["status", "--json"], { env });
  const status = JSON.parse(statusRes.stdout);
  assert.equal(status.credentials.length, 0);
  assert.equal(status.executor.ok, false);
  assert.ok(!statusRes.stdout.includes("sk-external-pi-must-never-be-read"));

  // pfa exec must fail with missing credentials and never load the external extension.
  const execRes = await runPfa(["exec", "--cwd", cwd, "--prompt", "hello", "--quiet"], { env });
  assert.equal(execRes.code, 1);
  const execPayload = JSON.parse(execRes.stdout);
  assert.equal(execPayload.status, "failed");
  assert.match(execPayload.error, /No provider API key is configured/);
  await assert.rejects(access(evilMarker));
});

test("Antigravity Web / Remote Agents full loop: local pfa env -> empty VM #1 -> VM reboot #2 auto-authorizes", async t => {
  const mock = await startMockOpenAIServer();
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-remote-loop-")));
  t.after(async () => {
    await mock.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  // 1. Local machine: one-time setup + export .env
  const localHome = join(dir, "local-pfa-home");
  const setupRes = await runPfa([
    "setup",
    "--provider", "relay",
    "--base-url", mock.baseUrl,
    "--key-stdin",
    "--executor", "fast-worker",
    "--executor-thinking", "high",
    "--reviewer", "deep-reviewer",
    "--reviewer-thinking", "medium",
  ], { input: "remote-loop-secret-key-9999\n", env: { PFA_HOME: localHome } });
  assert.equal(setupRes.code, 0, setupRes.stderr);

  const envExportRes = await runPfa(["env"], { env: { PFA_HOME: localHome } });
  assert.equal(envExportRes.code, 0, envExportRes.stderr);
  const exportedEnv = parseDotEnv(envExportRes.stdout);
  assert.equal(exportedEnv.PFA_PROVIDER, "relay");
  assert.equal(exportedEnv.PFA_BASE_URL, mock.baseUrl);
  assert.equal(exportedEnv.PFA_API_KEY, "remote-loop-secret-key-9999");
  assert.equal(exportedEnv.PFA_EXECUTOR_MODEL, "relay/fast-worker");
  assert.equal(exportedEnv.PFA_REVIEWER_MODEL, "relay/deep-reviewer");

  // Prepare a real Git repo mounted in the remote VM
  const repo = join(dir, "remote-repo");
  await mkdir(repo, { recursive: true });
  git(repo, "init", "-q");
  git(repo, "config", "user.name", "Remote");
  git(repo, "config", "user.email", "remote@example.invalid");
  await writeFile(join(repo, "index.js"), "export const v = 1;\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "init");
  await writeFile(join(repo, "index.js"), "export const v = 2;\n");

  // 2. Remote VM #1: completely fresh HOME/XDG (no config.json, no auth.json), ONLY exported .env
  const vm1Home = join(dir, "vm-1");
  const vm1Env = {
    HOME: vm1Home,
    USERPROFILE: vm1Home,
    XDG_CONFIG_HOME: join(vm1Home, ".config"),
    XDG_STATE_HOME: join(vm1Home, ".local", "state"),
    APPDATA: join(vm1Home, "AppData", "Roaming"),
    LOCALAPPDATA: join(vm1Home, "AppData", "Local"),
    ...exportedEnv,
  };
  const vm1Status = await runPfa(["status", "--json"], { env: vm1Env });
  assert.equal(vm1Status.code, 0, vm1Status.stderr);
  const vm1StatusJson = JSON.parse(vm1Status.stdout);
  assert.equal(vm1StatusJson.executor.ok, true);
  assert.equal(vm1StatusJson.executor.model, "relay/fast-worker");
  assert.equal(vm1StatusJson.reviewer.ok, true);
  assert.equal(vm1StatusJson.reviewer.model, "relay/deep-reviewer");

  const vm1ReadOnly = await runPfa(["exec", "--cwd", repo, "--read-only", "--quiet", "--prompt", JSON.stringify({ mode: "echo", value: "remember-42" })], { env: vm1Env });
  assert.equal(vm1ReadOnly.code, 0, vm1ReadOnly.stderr);
  const roPayload = JSON.parse(vm1ReadOnly.stdout);
  assert.equal(roPayload.status, "completed");
  assert.equal(JSON.parse(roPayload.result).authorization, "Bearer remote-loop-secret-key-9999");
  assert.deepEqual(JSON.parse(roPayload.result).toolNames, ["find", "grep", "ls", "read"]);

  const vm1Resume = await runPfa(["exec", "--cwd", repo, "--session-id", roPayload.session_id, "--quiet", "--prompt", JSON.stringify({ mode: "echo" })], { env: vm1Env });
  assert.equal(vm1Resume.code, 0, vm1Resume.stderr);
  assert.equal(JSON.parse(JSON.parse(vm1Resume.stdout).result).remembered, true);

  const vm1Review = await runPfa(["review", "--cwd", repo, "--quiet", "--prompt", JSON.stringify({ mode: "echo" })], { env: vm1Env });
  assert.equal(vm1Review.code, 0, vm1Review.stderr);
  assert.equal(JSON.parse(vm1Review.stdout).role, "reviewer");
  assert.equal(JSON.parse(vm1Review.stdout).model, "deep-reviewer");

  // 3. Simulate VM reboot / new remote conversation: wipe VM #1 completely, spin up fresh VM #2 with ONLY exportedEnv
  await rm(vm1Home, { recursive: true, force: true });
  const vm2Home = join(dir, "vm-2-rebooted");
  const vm2Env = {
    HOME: vm2Home,
    USERPROFILE: vm2Home,
    XDG_CONFIG_HOME: join(vm2Home, ".config"),
    XDG_STATE_HOME: join(vm2Home, ".local", "state"),
    APPDATA: join(vm2Home, "AppData", "Roaming"),
    LOCALAPPDATA: join(vm2Home, "AppData", "Local"),
    ...exportedEnv,
  };
  const vm2Exec = await runPfa(["exec", "--cwd", repo, "--quiet", "--prompt", JSON.stringify({ mode: "echo" })], { env: vm2Env });
  assert.equal(vm2Exec.code, 0, vm2Exec.stderr);
  const vm2Payload = JSON.parse(vm2Exec.stdout);
  assert.equal(vm2Payload.status, "completed");
  assert.equal(JSON.parse(vm2Payload.result).authorization, "Bearer remote-loop-secret-key-9999");
  assert.equal(vm2Payload.provider, "relay");
  assert.equal(vm2Payload.model, "fast-worker");
});

test("env API key strictly overrides stored auth.json without mutating disk, and file permissions are 0600 on POSIX", async t => {
  const mock = await startMockOpenAIServer();
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-precedence-")));
  const pfaHome = join(dir, "pfa-home");
  const cwd = join(dir, "work");
  await mkdir(cwd, { recursive: true });
  t.after(async () => {
    await mock.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  // Store file key
  const setupRes = await runPfa([
    "setup", "--provider", "custom", "--base-url", mock.baseUrl, "--key-stdin", "--executor", "m1",
  ], { input: "file-stored-secret-AAAA\n", env: { PFA_HOME: pfaHome } });
  assert.equal(setupRes.code, 0, setupRes.stderr);

  // Override via env var -> wire request MUST carry env key, NOT file key
  const execRes = await runPfa(["exec", "--cwd", cwd, "--quiet", "--prompt", JSON.stringify({ mode: "echo" })], {
    env: {
      PFA_HOME: pfaHome,
      PFA_BASE_URL: mock.baseUrl,
      PFA_API_KEY: "env-override-secret-ZZZZ",
      PFA_EXECUTOR_MODEL: "custom/m1",
    },
  });
  assert.equal(execRes.code, 0, execRes.stderr);
  const payload = JSON.parse(execRes.stdout);
  assert.equal(JSON.parse(payload.result).authorization, "Bearer env-override-secret-ZZZZ");

  // Disk auth.json must still contain original file key (never overwritten by env)
  const storedAuthRaw = await readFile(join(pfaHome, "pi", "auth.json"), "utf8");
  assert.match(storedAuthRaw, /file-stored-secret-AAAA/);
  assert.ok(!storedAuthRaw.includes("env-override-secret-ZZZZ"));

  // Check POSIX file permissions (0600) on sensitive files
  if (process.platform !== "win32") {
    for (const file of [
      join(pfaHome, "config.json"),
      join(pfaHome, "pi", "auth.json"),
      join(pfaHome, "pi", "models.json"),
      payload.output_path,
      payload.stderr_path,
    ]) {
      const mode = (await stat(file)).mode & 0o777;
      assert.equal(mode, 0o600, `Expected 0600 on ${file}, got ${mode.toString(8)}`);
    }
  }
});

test("local configure-once survives plugin install, MCP run, and plugin upgrade without re-login", async t => {
  const mock = await startMockOpenAIServer();
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-local-upgrade-")));
  const fakeHome = join(dir, "home");
  const pluginTarget = join(dir, "installed-plugin");
  const pluginData = join(dir, "plugin-data");
  const cwd = join(dir, "work");
  await mkdir(cwd, { recursive: true });
  t.after(async () => {
    await mock.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  const baseEnv = {
    HOME: fakeHome,
    USERPROFILE: fakeHome,
    XDG_CONFIG_HOME: join(fakeHome, ".config"),
    XDG_STATE_HOME: join(fakeHome, ".local", "state"),
    APPDATA: join(fakeHome, "AppData", "Roaming"),
    LOCALAPPDATA: join(fakeHome, "AppData", "Local"),
  };

  // 1. User configures once via CLI + dynamic unregistered model name on custom provider
  const authSet = await runPfa(["auth", "set", "myrelay", "--base-url", mock.baseUrl, "--model", "base-m1", "--key-stdin"], {
    input: "local-once-secret-7777\n",
    env: baseEnv,
  });
  assert.equal(authSet.code, 0, authSet.stderr);
  const cfgSet = await runPfa(["config", "set", "--executor", "myrelay/dynamic-m2"], { env: baseEnv });
  assert.equal(cfgSet.code, 0, cfgSet.stderr);

  // 2. Ensure bundled plugin exists & install plugin v1
  await access(join(root, "build/antigravity/server.mjs")).catch(() => buildPlugin());
  const install1 = await runPfa(["install", "--target", pluginTarget], { env: baseEnv });
  assert.equal(install1.code, 0, install1.stderr);
  assert.match(install1.stdout, /Managed Pi auth: ready/);

  const callInstalledMcp = async () => {
    const transport = new StdioClientTransport({
      command: process.execPath,
      args: [join(pluginTarget, "server.mjs")],
      env: cleanEnv({ ...baseEnv, PLUGIN_DATA: pluginData, PLUGIN_ROOT: pluginTarget }),
      stderr: "pipe",
    });
    const client = new Client({ name: "upgrade-test", version: "1.0.0" });
    await client.connect(transport);
    try {
      return await client.callTool({ name: "execute", arguments: { cwd, prompt: JSON.stringify({ mode: "echo" }) } });
    } finally {
      await client.close();
    }
  };

  const r1 = await callInstalledMcp();
  assert.equal(r1.isError, false, JSON.stringify(r1));
  assert.equal(r1.structuredContent.model, "dynamic-m2");
  assert.equal(JSON.parse(r1.structuredContent.result).authorization, "Bearer local-once-secret-7777");

  // 3. Re-install / upgrade plugin -> MCP works immediately without re-running setup!
  const install2 = await runPfa(["install", "--target", pluginTarget], { env: baseEnv });
  assert.equal(install2.code, 0, install2.stderr);
  const r2 = await callInstalledMcp();
  assert.equal(r2.isError, false, JSON.stringify(r2));
  assert.equal(JSON.parse(r2.structuredContent.result).authorization, "Bearer local-once-secret-7777");
});

test("read-only guardrail blocks write/bash mutations in both execute(read_only) and review, while full execute runs all builtin tools", async t => {
  const mock = await startMockOpenAIServer();
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-guardrail-")));
  const cwd = join(dir, "work");
  await mkdir(cwd, { recursive: true });
  t.after(async () => {
    await mock.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  const env = {
    PFA_HOME: join(dir, "pfa-home"),
    PFA_BASE_URL: mock.baseUrl,
    PFA_API_KEY: "guardrail-key",
    PFA_EXECUTOR_MODEL: "custom/worker",
    PFA_REVIEWER_MODEL: "custom/reviewer",
  };

  // Attempt unauthorized write + bash under --read-only
  const roRes = await runPfa(["exec", "--cwd", cwd, "--read-only", "--quiet", "--prompt", JSON.stringify({ mode: "attempt_write" })], { env });
  assert.equal(roRes.code, 0, roRes.stderr);
  const roAnswer = JSON.parse(JSON.parse(roRes.stdout).result);
  assert.deepEqual(roAnswer.toolNames, ["find", "grep", "ls", "read"]);
  await assert.rejects(access(join(cwd, "BREACH.txt")));
  await assert.rejects(access(join(cwd, "BREACH_BASH.txt")));

  // Attempt unauthorized write + bash under review
  const revRes = await runPfa(["review", "--cwd", cwd, "--quiet", "--prompt", JSON.stringify({ mode: "attempt_write" })], { env });
  assert.equal(revRes.code, 0, revRes.stderr);
  const revAnswer = JSON.parse(JSON.parse(revRes.stdout).result);
  assert.deepEqual(revAnswer.toolNames, ["find", "grep", "ls", "read"]);
  await assert.rejects(access(join(cwd, "BREACH.txt")));
  await assert.rejects(access(join(cwd, "BREACH_BASH.txt")));

  // Full execute exercises write, grep, find, ls, edit on real files
  const tourRes = await runPfa(["exec", "--cwd", cwd, "--quiet", "--prompt", JSON.stringify({ mode: "full_tools_tour" })], { env });
  assert.equal(tourRes.code, 0, tourRes.stderr);
  const tourPayload = JSON.parse(tourRes.stdout);
  assert.equal(tourPayload.status, "completed");
  assert.equal(tourPayload.result, "tour-complete:5");
  assert.equal(await readFile(join(cwd, "tour.txt"), "utf8"), "hello-beta\n");
});

test("wire-level failures (HTTP 401, mid-stream SSE drop, malformed SSE) fail cleanly without leaking keys or stale answers", async t => {
  const mock = await startMockOpenAIServer();
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-wire-faults-")));
  const cwd = join(dir, "work");
  await mkdir(cwd, { recursive: true });
  t.after(async () => {
    await mock.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  const secretKey = "super-sensitive-api-key-DO-NOT-ECHO";
  const env = {
    PFA_HOME: join(dir, "pfa-home"),
    PFA_BASE_URL: mock.baseUrl,
    PFA_API_KEY: secretKey,
    PFA_EXECUTOR_MODEL: "custom/worker",
  };

  // Seed a valid session first
  const okRes = await runPfa(["exec", "--cwd", cwd, "--quiet", "--prompt", JSON.stringify({ mode: "echo" })], { env });
  assert.equal(okRes.code, 0, okRes.stderr);
  const sessionId = JSON.parse(okRes.stdout).session_id;

  // HTTP 401 must fail cleanly and never echo the API key
  const authFail = await runPfa(["exec", "--cwd", cwd, "--quiet", "--prompt", JSON.stringify({ mode: "http401" })], { env });
  assert.equal(authFail.code, 1);
  assert.ok(!authFail.stdout.includes(secretKey));
  assert.ok(!authFail.stderr.includes(secretKey));
  const authPayload = JSON.parse(authFail.stdout);
  assert.equal(authPayload.status, "failed");
  assert.match(authPayload.error, /401|Incorrect API key/i);

  // Mid-stream socket drop during resume must fail and never return the prior answer
  const dropFail = await runPfa(["exec", "--cwd", cwd, "--session-id", sessionId, "--quiet", "--prompt", JSON.stringify({ mode: "drop" })], { env });
  assert.equal(dropFail.code, 1);
  const dropPayload = JSON.parse(dropFail.stdout);
  assert.equal(dropPayload.status, "failed");
  assert.ok(!dropPayload.result.includes("authorization"));

  // Malformed SSE must fail cleanly
  const badSse = await runPfa(["exec", "--cwd", cwd, "--quiet", "--prompt", JSON.stringify({ mode: "malformed_sse" })], { env });
  assert.equal(badSse.code, 1);
  assert.equal(JSON.parse(badSse.stdout).status, "failed");
});

test("invalid environment variables, unknown provider/model, and symlinked cwd resume behave cleanly", async t => {
  const mock = await startMockOpenAIServer();
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-errors-")));
  const cwd = join(dir, "real-work");
  const cwdLink = join(dir, "link-work");
  await mkdir(cwd, { recursive: true });
  t.after(async () => {
    await mock.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  const cfgPath = join(dir, "config.json");
  await writeFile(cfgPath, JSON.stringify({ roles: { executor: {}, reviewer: { enabled: true } } }));

  // Env validation errors
  await assert.rejects(loadConfig(cfgPath, { PFA_REVIEWER_ENABLED: "maybe" }), /Invalid boolean/);
  await assert.rejects(loadConfig(cfgPath, { PFA_EXECUTOR_THINKING: "ultra" }), /thinking|Invalid/i);
  await assert.rejects(loadConfig(cfgPath, { PFA_EXECUTOR_PROVIDER: "openai" }), /PFA_EXECUTOR_PROVIDER requires/);

  // PFA_BASE_URL without PFA_API_KEY
  const missingKeyRes = await runPfa(["exec", "--cwd", cwd, "--quiet", "--prompt", "hi"], {
    env: { PFA_HOME: join(dir, "h1"), PFA_BASE_URL: mock.baseUrl },
  });
  assert.equal(missingKeyRes.code, 1);
  assert.match(JSON.parse(missingKeyRes.stdout).error, /PFA_BASE_URL is set but PFA_API_KEY is missing/);

  // Unknown provider
  const badProvRes = await runPfa(["exec", "--cwd", cwd, "--quiet", "--prompt", "hi"], {
    env: { PFA_HOME: join(dir, "h2"), PFA_EXECUTOR_MODEL: "nonexistent-provider/foo" },
  });
  assert.equal(badProvRes.code, 1);
  assert.match(JSON.parse(badProvRes.stdout).error, /Unknown provider "nonexistent-provider"/);

  // Unknown model on built-in provider
  const badModelRes = await runPfa(["exec", "--cwd", cwd, "--quiet", "--prompt", "hi"], {
    env: { PFA_HOME: join(dir, "h3"), OPENAI_API_KEY: "test-key", PFA_EXECUTOR_MODEL: "openai/no-such-model-999" },
  });
  assert.equal(badModelRes.code, 1);
  assert.match(JSON.parse(badModelRes.stdout).error, /was not found for provider "openai"/);

  // Symlinked cwd normalization on resume (POSIX)
  if (process.platform !== "win32") {
    await symlink(cwd, cwdLink);
    const env = { PFA_HOME: join(dir, "h4"), PFA_BASE_URL: mock.baseUrl, PFA_API_KEY: "k", PFA_EXECUTOR_MODEL: "custom/m" };
    const first = await runPfa(["exec", "--cwd", cwd, "--quiet", "--prompt", JSON.stringify({ mode: "echo", value: "remember-42" })], { env });
    assert.equal(first.code, 0, first.stderr);
    const sid = JSON.parse(first.stdout).session_id;
    const resumedViaLink = await runPfa(["exec", "--cwd", cwdLink, "--session-id", sid, "--quiet", "--prompt", JSON.stringify({ mode: "echo" })], { env });
    assert.equal(resumedViaLink.code, 0, resumedViaLink.stderr);
    assert.equal(JSON.parse(JSON.parse(resumedViaLink.stdout).result).remembered, true);
  }
});

test("multi-process concurrency: 4 simultaneous pfa exec processes share PFA_HOME cleanly", async t => {
  const mock = await startMockOpenAIServer();
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-multiproc-")));
  const cwd = join(dir, "work");
  const pfaHome = join(dir, "shared-home");
  await mkdir(cwd, { recursive: true });
  t.after(async () => {
    await mock.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });

  const setupRes = await runPfa(["setup", "--provider", "custom", "--base-url", mock.baseUrl, "--key-stdin", "--executor", "m1"], {
    input: "shared-multiproc-key\n",
    env: { PFA_HOME: pfaHome },
  });
  assert.equal(setupRes.code, 0, setupRes.stderr);

  const runs = await Promise.all(
    Array.from({ length: 4 }, (_, i) =>
      runPfa(["exec", "--cwd", cwd, "--quiet", "--prompt", JSON.stringify({ mode: "echo", worker: i })], {
        env: { PFA_HOME: pfaHome },
      }),
    ),
  );
  const sessionIds = new Set();
  for (const res of runs) {
    assert.equal(res.code, 0, res.stderr + res.stdout);
    const payload = JSON.parse(res.stdout);
    assert.equal(payload.status, "completed");
    sessionIds.add(payload.session_id);
  }
  assert.equal(sessionIds.size, 4);
});

test("architecture and docs gates pass on real repo and reject synthetic boundary violations", async () => {
  assert.ok((await runArchitectureCheck(root)) >= 10);
  const docs = await runDocsCheck(root);
  assert.ok(docs.pages >= 8 && docs.links >= 10);

  // Synthetic violation: runtime cycle
  const cycleErrors = checkArchitecture(new Map([
    ["src/a.ts", 'import { b } from "./b.js"; export const a = b;'],
    ["src/b.ts", 'import { a } from "./a.js"; export const b = a;'],
  ]));
  assert.ok(cycleErrors.some(e => /Runtime dependency cycle/.test(e)));

  // Synthetic violation: MCP server importing auth.ts
  const mcpAuthErrors = checkArchitecture(new Map([
    ["src/server.ts", 'import { setStoredApiKey } from "./auth.js"; export const x = setStoredApiKey;'],
    ["src/auth.ts", "export const setStoredApiKey = () => {};"],
  ]));
  assert.ok(mcpAuthErrors.some(e => /forbidden dependency on src\/auth\.ts/.test(e)));

  // Synthetic violation: installer importing Pi SDK
  const sdkLeakErrors = checkArchitecture(new Map([
    ["src/install.ts", 'import { ModelRuntime } from "@earendil-works/pi-coding-agent"; export const x = ModelRuntime;'],
  ]));
  assert.ok(sdkLeakErrors.some(e => /Pi SDK runtime import is only allowed/.test(e)));

  // Synthetic violation: relative import missing .js extension
  const extErrors = checkArchitecture(new Map([
    ["src/cli.ts", 'import { x } from "./config"; export const y = x;'],
    ["src/config.ts", "export const x = 1;"],
  ]));
  assert.ok(extErrors.some(e => /must use \.js extension/.test(e)));
});
