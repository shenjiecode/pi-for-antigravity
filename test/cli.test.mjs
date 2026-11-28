import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { buildPlugin } from "../scripts/build-plugin.mjs";
import { loadConfig, prepareConfig } from "../dist/config.js";

const root = resolve(import.meta.dirname, "..");
const entry = join(root, "dist/index.js");

function runCli(args, { input, env } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [entry, ...args], {
      cwd: root,
      env: { ...process.env, PI_SESSION_ID: "parent-must-not-leak", ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });
    child.on("error", reject);
    child.on("close", (code, signal) => resolvePromise({ code, signal, stdout, stderr }));
    if (input !== undefined) child.stdin.end(input);
    else child.stdin.end();
  });
}

async function createFixture(t, { reviewer = true } = {}) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pi-agents-cli-test-")));
  const cwd = join(dir, "work");
  await mkdir(cwd);
  const config = join(dir, "config.json");
  await writeFile(config, JSON.stringify({
    pi: { command: join(root, "test/fixtures/fake-pi.mjs") },
    stateDir: join(dir, "state"),
    roles: {
      executor: { provider: "fake", model: "worker", thinking: "low" },
      reviewer: reviewer
        ? { enabled: true, provider: "fake", model: "reviewer", thinking: "high" }
        : { enabled: false },
    },
  }));
  t.after(async () => { await rm(dir, { recursive: true, force: true }); });
  return { dir, cwd, config };
}

test("CLI execute reads stdin prompt, streams progress to stderr, resumes, and supports --quiet", async t => {
  const { cwd, config } = await createFixture(t);

  const first = await runCli(["execute", "--cwd", cwd, "--config", config], {
    input: JSON.stringify({ mode: "steps" }) + "\n",
  });
  assert.equal(first.code, 0, first.stderr);
  const firstResult = JSON.parse(first.stdout);
  assert.equal(firstResult.status, "completed");
  assert.equal(firstResult.role, "executor");
  assert.match(first.stderr, /\[pi\] Started executor \(fake\/worker, thinking: low\)/);
  assert.match(first.stderr, /\[pi\] read src\/app\.ts:10/);
  assert.match(first.stderr, /\[pi\] edit src\/app\.ts/);
  assert.match(first.stderr, /\[pi\] bash: npm test/);
  assert.match(first.stderr, /\[pi\] Finished: completed \(3 tool calls, /);
  assert.equal(first.stderr.includes("DO_NOT_LEAK_THINKING"), false);

  const resumed = await runCli([
    "execute",
    "--cwd", cwd,
    "--config", config,
    "--session-id", firstResult.session_id,
    "--prompt", JSON.stringify({ mode: "echo" }),
    "--quiet",
  ]);
  assert.equal(resumed.code, 0, resumed.stderr);
  assert.equal(resumed.stderr, "");
  const resumedResult = JSON.parse(resumed.stdout);
  assert.equal(resumedResult.status, "completed");
  assert.equal(resumedResult.session_id, firstResult.session_id);
  assert.equal(JSON.parse(resumedResult.result).inheritedSession, null);
});

test("CLI execute --read-only restricts tools, resumes restore full tools, and help documents the flag", async t => {
  const { cwd, config } = await createFixture(t);

  const first = await runCli(["execute", "--cwd", cwd, "--config", config, "--read-only", "--prompt", JSON.stringify({ mode: "echo" })]);
  assert.equal(first.code, 0, first.stderr);
  const payload = JSON.parse(first.stdout);
  assert.equal(payload.status, "completed");
  assert.equal(payload.read_only, true);
  assert.match(first.stderr, /\[pi\] Started executor \(read-only, fake\/worker, thinking: low\)/);
  const args = JSON.parse(payload.result).args;
  assert.ok(args.includes("--no-approve"));
  assert.ok(!args.includes("--approve"));
  assert.equal(args[args.indexOf("--tools") + 1], "read,grep,find,ls");

  const resumed = await runCli([
    "execute", "--cwd", cwd, "--config", config,
    "--session-id", payload.session_id, "--prompt", JSON.stringify({ mode: "echo" }),
  ]);
  assert.equal(resumed.code, 0, resumed.stderr);
  const resumedPayload = JSON.parse(resumed.stdout);
  assert.ok(!("read_only" in resumedPayload));
  const resumedArgs = JSON.parse(resumedPayload.result).args;
  assert.ok(resumedArgs.includes("--approve"));
  assert.equal(resumedArgs[resumedArgs.indexOf("--tools") + 1], "*");

  const help = await runCli(["execute", "--help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /--read-only/);
  const topHelp = await runCli(["--help"]);
  assert.equal(topHelp.code, 0);
  assert.match(topHelp.stdout, /\[--read-only\]/);
});

test("CLI review runs fresh read-only reviewer and returns JSON", async t => {
  const { cwd, config } = await createFixture(t);
  const res = await runCli(["review", "--cwd", cwd, "--config", config, "--prompt", JSON.stringify({ mode: "echo" })]);
  assert.equal(res.code, 0, res.stderr);
  const payload = JSON.parse(res.stdout);
  assert.equal(payload.status, "completed");
  assert.equal(payload.role, "reviewer");
  assert.match(res.stderr, /\[pi\] Started reviewer/);
  assert.match(res.stderr, /\[pi\] Preparing read-only git review materials\.\.\./);
});

test("CLI validates prompt, session-id, and disabled reviewer", async t => {
  const { cwd, config } = await createFixture(t, { reviewer: false });

  const empty = await runCli(["execute", "--cwd", cwd, "--config", config], { input: "   \n" });
  assert.equal(empty.code, 1);
  assert.match(empty.stderr, /Prompt must not be empty/);

  const badUuid = await runCli(["execute", "--cwd", cwd, "--config", config, "--session-id", "not-a-uuid", "--prompt", "hi"]);
  assert.equal(badUuid.code, 1);
  assert.match(badUuid.stderr, /Invalid --session-id/);

  const disabled = await runCli(["review", "--cwd", cwd, "--config", config, "--prompt", "check"]);
  assert.equal(disabled.code, 1);
  assert.match(disabled.stderr, /Reviewer is disabled/);
});

test("standalone mode auto-bootstraps default config on a fresh machine", async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pi-agents-cli-fresh-")));
  const xdgConfig = join(dir, "xdg-config");
  const xdgState = join(dir, "xdg-state");
  const saved = {
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    XDG_STATE_HOME: process.env.XDG_STATE_HOME,
    PLUGIN_DATA: process.env.PLUGIN_DATA,
    PLUGIN_ROOT: process.env.PLUGIN_ROOT,
    PI_FOR_ANTIGRAVITY_CONFIG: process.env.PI_FOR_ANTIGRAVITY_CONFIG,
  };
  process.env.XDG_CONFIG_HOME = xdgConfig;
  process.env.XDG_STATE_HOME = xdgState;
  delete process.env.PLUGIN_DATA;
  delete process.env.PLUGIN_ROOT;
  delete process.env.PI_FOR_ANTIGRAVITY_CONFIG;
  t.after(async () => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await rm(dir, { recursive: true, force: true });
  });

  const configPath = await prepareConfig();
  assert.equal(configPath, join(xdgConfig, "pi-for-antigravity", "config.json"));
  const created = JSON.parse(await readFile(configPath, "utf8"));
  assert.equal(created.pi.command, "pi");
  assert.equal(created.stateDir, undefined);
  assert.equal(created.roles.reviewer.enabled, true);
  const loaded = await loadConfig(configPath);
  assert.equal(loaded.stateDir, join(xdgState, "pi-for-antigravity"));
});

test("fallback Agent Skill has valid frontmatter and is excluded from bundled Antigravity plugin", async () => {
  const skillPath = join(root, "skills/pi-delegation/SKILL.md");
  const skill = await readFile(skillPath, "utf8");
  assert.match(skill, /^---\r?\nname: pi-delegation\r?\ndescription:/);
  assert.match(skill, /pi-for-antigravity execute/);
  assert.match(skill, /pi-for-antigravity review/);
  assert.match(skill, /--session-id/);
  assert.match(skill, /--base-ref/);

  const output = await buildPlugin();
  await assert.rejects(access(join(output, "skills")));
});
