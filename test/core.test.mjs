import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm, access, realpath, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { Runner } from "../dist/runner.js";
import { loadConfig } from "../dist/config.js";
import { prepareReview } from "../dist/review.js";
import { Processes } from "../dist/process.js";
import { pruneDirectories, readPiSummary } from "../dist/sessions.js";

const root = resolve(import.meta.dirname, "..");
async function setup(t) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pi-agents-test-")));
  const cwd = join(dir, "work");
  await mkdir(cwd);
  const path = join(dir, "config.json");
  const config = {
    pi: { command: join(root, "test/fixtures/fake-pi.mjs") },
    stateDir: join(dir, "state"),
    roles: {
      executor: { provider: "fake", model: "worker", thinking: "low", prompt: "executor" },
      reviewer: { enabled: true, provider: "fake", model: "reviewer", thinking: "medium", prompt: "reviewer" },
    },
  };
  await writeFile(path, JSON.stringify(config));
  const runner = new Runner(path);
  t.after(async () => { await runner.close(); await rm(dir, { recursive: true, force: true }); });
  return { dir, cwd, path, config, runner };
}
const task = (mode, extra = {}) => JSON.stringify({ mode, ...extra });
function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}
async function waitFor(path) {
  for (let i = 0; i < 100; i++) { try { return await readFile(path, "utf8"); } catch {} await delay(20); }
  throw new Error("Timed out waiting for " + path);
}
function alive(pid) {
  if (process.platform === "win32") { try { process.kill(pid, 0); return true; } catch { return false; } }
  const state = spawnSync("ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" }).stdout.trim();
  return !!state && !state.startsWith("Z");
}

test("executor delegates safely through stdin and returns final text only", async t => {
  const { cwd, runner } = await setup(t);
  const prompt = task("echo", { value: "$(touch SHOULD_NOT_EXIST)\nUnicode \u2028 intact" });
  const result = await runner.run("executor", { cwd, prompt });
  assert.equal(result.status, "completed");
  const answer = JSON.parse(result.result);
  assert.equal(answer.cwd, cwd);
  assert.ok(answer.args.includes("--approve"));
  for (const flag of ["--no-extensions", "--no-mcp", "--no-skills", "--no-prompt-templates", "--no-themes"]) {
    assert.ok(answer.args.includes(flag), flag);
  }
  assert.equal(answer.args[answer.args.indexOf("--tools") + 1], "*");
  assert.equal(answer.input.trim(), prompt);
  assert.equal(answer.inheritedSession, null);
  assert.ok(!result.result.includes("DO_NOT_LEAK_THINKING"));
  await assert.rejects(access(join(cwd, "SHOULD_NOT_EXIST")));
});
test("execute resumes its own cwd and pinned model; new calls reload config", async t => {
  const { cwd, runner, path, config, dir } = await setup(t);
  const first = await runner.run("executor", { cwd, prompt: task("echo", { value: "remember-42" }) });
  config.roles.executor.model = "new-worker";
  await writeFile(path, JSON.stringify(config));
  const next = await runner.run("executor", { cwd, prompt: task("echo"), session_id: first.session_id });
  assert.equal(next.session_id, first.session_id);
  assert.equal(next.model, "worker");
  assert.equal(JSON.parse(next.result).remembered, true);
  assert.equal((await runner.run("executor", { cwd, prompt: task("echo") })).model, "new-worker");
  await assert.rejects(runner.run("executor", { cwd: dir, prompt: task("echo"), session_id: first.session_id }), /different cwd/);
  await assert.rejects(runner.run("executor", { cwd, prompt: task("echo"), session_id: "../escape" }), /Invalid/);
});
test("review is fresh, read-only, and reports pi thinking normalization", async t => {
  const { cwd, runner } = await setup(t);
  const first = await runner.run("reviewer", { cwd, prompt: task("echo") });
  const second = await runner.run("reviewer", { cwd, prompt: task("echo") });
  assert.notEqual(first.session_id, second.session_id);
  assert.equal(first.thinking_requested, "medium");
  assert.equal(first.thinking_effective, "high");
  const args = JSON.parse(first.result).args;
  for (const flag of ["--no-extensions", "--no-mcp", "--no-approve"]) assert.ok(args.includes(flag));
  assert.equal(args[args.indexOf("--tools") + 1], "read,grep,find,ls");
  await assert.rejects(runner.run("executor", { cwd, prompt: task("echo"), session_id: first.session_id }), /Only executor/);
});
test("different sessions run concurrently, same session cannot overlap", async t => {
  const { cwd, runner } = await setup(t);
  const results = await Promise.all([
    runner.run("executor", { cwd, prompt: task("peer", { marker: "a", peer: "b" }) }),
    runner.run("executor", { cwd, prompt: task("peer", { marker: "b", peer: "a" }) }),
  ]);
  assert.ok(results.every(r => r.status === "completed"));
  const slow = runner.run("executor", { cwd, prompt: task("delay"), session_id: results[0].session_id });
  await delay(50);
  await assert.rejects(runner.run("executor", { cwd, prompt: task("echo"), session_id: results[0].session_id }), /already running/);
  await slow;
});
test("failure, truncation and empty output are not reported as success", async t => {
  const { cwd, runner } = await setup(t);
  for (const mode of ["fail", "length", "empty", "chatter"]) {
    const result = await runner.run("executor", { cwd, prompt: task(mode) });
    assert.equal(result.status, "failed", mode);
  }
  const long = await runner.run("executor", { cwd, prompt: task("long") });
  assert.equal(long.truncated, true);
  assert.equal((await readFile(long.output_path, "utf8")).length, 50000);
});
test("failed execution returns a hint pointing at the config path", async t => {
  const { cwd, runner, path } = await setup(t);
  const result = await runner.run("executor", { cwd, prompt: task("fail") });
  assert.equal(result.status, "failed");
  assert.equal(result.config_path, path);
  assert.equal(result.hint, "Check pi/model settings in " + path);
});
test("config omitting provider/model/thinking runs on the local pi default", async t => {
  const { dir, cwd, config } = await setup(t);
  const path = join(dir, "minimal-config.json");
  config.stateDir = join(dir, "state-default");
  config.roles = { executor: { prompt: "executor" }, reviewer: {} };
  await writeFile(path, JSON.stringify(config));
  assert.equal((await loadConfig(path)).roles.reviewer.enabled, true);
  const runner = new Runner(path);
  t.after(() => runner.close());
  const result = await runner.run("executor", { cwd, prompt: task("echo") });
  assert.equal(result.status, "completed");
  assert.ok(!("hint" in result));
  const args = JSON.parse(result.result).args;
  for (const flag of ["--provider", "--model", "--thinking"]) assert.ok(!args.includes(flag), flag);
  assert.equal(result.provider, "default-provider");
  assert.equal(result.model, "default-model");
  assert.equal(result.thinking_effective, "default");
  assert.ok(!("thinking_requested" in result));
  await runner.close();
});
test("config rejects provider without model", async t => {
  const { dir, config } = await setup(t);
  const path = join(dir, "provider-only.json");
  config.roles.executor = { provider: "fake" };
  await writeFile(path, JSON.stringify(config));
  await assert.rejects(loadConfig(path), /provider requires model/);
});
test("failed resume never returns the previous successful answer", async t => {
  const { cwd, runner } = await setup(t);
  const first = await runner.run("executor", { cwd, prompt: task("echo") });
  const next = await runner.run("executor", { cwd, prompt: task("empty"), session_id: first.session_id });
  assert.equal(next.status, "failed");
  assert.equal(next.result, "");
});
test("cancellation cleans up a detached tool child", async t => {
  const { cwd, runner } = await setup(t);
  const controller = new AbortController();
  const pending = runner.run("executor", { cwd, prompt: task("hang") }, controller.signal);
  const pids = JSON.parse(await waitFor(join(cwd, "pids.json")));
  await delay(80);
  controller.abort();
  const cancelled = await pending;
  assert.equal(cancelled.status, "cancelled");
  assert.ok(!("hint" in cancelled));
  assert.equal(alive(pids.parent), false);
  assert.equal(alive(pids.child), false);
});
test("config validation, relative paths and optional reviewer", async t => {
  const { config, path, dir } = await setup(t);
  config.roles.reviewer = { enabled: false };
  config.pi.command = "./fake-pi";
  config.stateDir = "./state";
  await writeFile(path, JSON.stringify(config));
  const actual = await loadConfig(path);
  assert.equal(actual.pi.command, join(dir, "fake-pi"));
  assert.equal(actual.roles.reviewer.enabled, false);
  config.roles.executor.thinking = "typo";
  await writeFile(path, JSON.stringify(config));
  await assert.rejects(loadConfig(path), /thinking/);
});
test("missing pi executable is returned as an error without crashing", async t => {
  const { config, path, runner, cwd, dir } = await setup(t);
  config.pi.command = join(dir, "does-not-exist");
  await writeFile(path, JSON.stringify(config));
  const result = await runner.run("executor", { cwd, prompt: task("echo") });
  assert.equal(result.status, "failed");
  assert.match(result.error, /ENOENT/);
});
test("diff preparation includes staged, unstaged, untracked, renames, diffstat and subdir consistency", async t => {
  const { cwd, dir } = await setup(t);
  git(cwd, "init", "-q");
  git(cwd, "config", "user.name", "Test"); git(cwd, "config", "user.email", "test@example.invalid");
  await writeFile(join(cwd, "tracked.txt"), "old\n");
  await writeFile(join(cwd, "oldname.txt"), "move me\n");
  git(cwd, "add", "."); git(cwd, "commit", "-qm", "initial");
  await writeFile(join(cwd, "tracked.txt"), "staged\n");
  git(cwd, "add", "tracked.txt");
  git(cwd, "mv", "oldname.txt", "renamed.txt");
  await writeFile(join(cwd, "tracked.txt"), "unstaged\n");
  await writeFile(join(cwd, "new file.txt"), "new\n");
  const sub = join(cwd, "packages", "web");
  await mkdir(sub, { recursive: true });
  const proc = new Processes();
  t.after(() => proc.close());
  const out = join(dir, "review");
  await mkdir(out);
  const material = await prepareReview(proc, sub, out);
  const text = await readFile(material, "utf8");
  assert.ok(text.includes("new file.txt"));
  assert.ok(text.includes("oldname.txt -> renamed.txt"));
  assert.ok(text.includes("## Diff summary"));
  const diffPath = JSON.parse(text.match(/Tracked-file diff: ("[^"]+")/)[1]);
  const diff = await readFile(diffPath, "utf8");
  assert.ok(diff.includes("-old"));
  assert.ok(diff.includes("+unstaged"));
  await assert.rejects(prepareReview(proc, cwd, out, "--output=bad"), /Invalid base_ref/);
});
test("unborn and non-Git directories produce honest review materials", async t => {
  const { cwd, dir } = await setup(t);
  const proc = new Processes();
  t.after(() => proc.close());
  const out = join(dir, "review"); await mkdir(out);
  assert.match(await readFile(await prepareReview(proc, cwd, out), "utf8"), /No Git diff/);
  await assert.rejects(prepareReview(proc, cwd, out, "HEAD"), /outside a Git/);
  git(cwd, "init", "-q");
  await writeFile(join(cwd, "new.txt"), "new"); git(cwd, "add", ".");
  assert.match(await readFile(await prepareReview(proc, cwd, out), "utf8"), /HEAD is unavailable/);
});
test("readPiSummary ignores a corrupted JSONL line", async t => {
  const { dir } = await setup(t);
  const sessDir = join(dir, "sess");
  await mkdir(sessDir);
  await writeFile(join(sessDir, "a.jsonl"), [
    JSON.stringify({ type: "model_change", provider: "fake", modelId: "m1" }),
    "{corrupted json line",
    JSON.stringify({ type: "message", id: "msg-1", message: { role: "assistant", content: [{ type: "text", text: "ok" }], stopReason: "stop" } }),
  ].join("\n") + "\n");
  const summary = await readPiSummary(sessDir);
  assert.equal(summary.model, "m1");
  assert.equal(summary.last?.text, "ok");
});
test("pruneDirectories removes old/excess entries while sparing active and recently updated ones", async t => {
  const { dir } = await setup(t);
  const root = join(dir, "prune");
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const make = async (name, dirAgeDays, fileAgeDays) => {
    const p = join(root, name);
    await mkdir(p, { recursive: true });
    const f = join(p, "data.txt");
    await writeFile(f, name);
    const ft = new Date(now - (fileAgeDays ?? dirAgeDays) * day);
    const dt = new Date(now - dirAgeDays * day);
    await utimes(f, ft, ft);
    await utimes(p, dt, dt);
  };
  await make("fresh-1", 1);
  await make("fresh-2", 2);
  await make("fresh-3", 3);
  await make("resumed", 20, 0.5);
  await make("stale", 15);
  await make("active-old", 20);
  await pruneDirectories(root, { maxAgeMs: 7 * day, maxCount: 2, exclude: new Set(["active-old"]), now });
  assert.deepEqual((await readdir(root)).sort(), ["active-old", "fresh-1", "resumed"]);
  // Independently verify maxAgeMs pruning even when within maxCount.
  await make("only-old", 10);
  await pruneDirectories(root, { maxAgeMs: 7 * day, maxCount: 10, exclude: new Set(["active-old"]), now });
  assert.deepEqual((await readdir(root)).sort(), ["active-old", "fresh-1", "resumed"]);
});
