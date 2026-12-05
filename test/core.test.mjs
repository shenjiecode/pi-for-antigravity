import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, readdir, writeFile, rm, access, realpath, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { Runner } from "../dist/runner.js";
import { loadConfig } from "../dist/config.js";
import { setStoredApiKey, upsertCustomProvider } from "../dist/auth.js";
import { prepareReview } from "../dist/review.js";
import { Processes } from "../dist/process.js";
import { pruneDirectories, readPiSummary } from "../dist/sessions.js";
import { startMockOpenAIServer } from "./fixtures/mock-openai-server.mjs";

async function setup(t) {
  const mock = await startMockOpenAIServer();
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-core-test-")));
  const cwd = join(dir, "work");
  await mkdir(join(cwd, "src"), { recursive: true });
  await writeFile(join(cwd, "src", "app.ts"), Array.from({ length: 12 }, (_, i) => i === 9 ? "const x = oldValue;" : `// line ${i + 1}`).join("\n") + "\n");
  const agentDir = join(dir, "pi");
  const path = join(dir, "config.json");
  await setStoredApiKey(agentDir, "mock", "stored-secret-key");
  await upsertCustomProvider(agentDir, { provider: "mock", baseUrl: mock.baseUrl, modelId: "worker" });
  await upsertCustomProvider(agentDir, { provider: "mock", baseUrl: mock.baseUrl, modelId: "reviewer" });
  const config = {
    agentDir,
    stateDir: join(dir, "state"),
    roles: {
      executor: { provider: "mock", model: "worker", thinking: "low", prompt: "executor" },
      reviewer: { enabled: true, provider: "mock", model: "reviewer", thinking: "medium", prompt: "reviewer" },
    },
  };
  await writeFile(path, JSON.stringify(config));
  const runner = new Runner(path);
  t.after(async () => {
    await runner.close();
    await mock.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  return { dir, cwd, agentDir, path, config, runner, mock };
}

const task = (mode, extra = {}) => JSON.stringify({ mode, ...extra });

function git(cwd, ...args) {
  const r = spawnSync("git", args, { cwd, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout.trim();
}

async function waitFor(path) {
  for (let i = 0; i < 150; i++) { try { return await readFile(path, "utf8"); } catch {} await delay(20); }
  throw new Error("Timed out waiting for " + path);
}

function alive(pid) {
  if (process.platform === "win32") { try { process.kill(pid, 0); return true; } catch { return false; } }
  const state = spawnSync("ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" }).stdout.trim();
  return !!state && !state.startsWith("Z");
}

test("executor delegates via embedded Pi SDK without shell injection or thinking leak", async t => {
  const { cwd, runner } = await setup(t);
  const prompt = task("echo", { value: "$(touch SHOULD_NOT_EXIST)\nUnicode \u2028 intact" });
  const result = await runner.run("executor", { cwd, prompt });
  assert.equal(result.status, "completed");
  const answer = JSON.parse(result.result);
  assert.equal(answer.model, "worker");
  assert.equal(answer.authorization, "Bearer stored-secret-key");
  assert.deepEqual(answer.toolNames, ["bash", "edit", "find", "grep", "ls", "read", "write"]);
  assert.equal(answer.input.trim(), prompt);
  assert.ok(!result.result.includes("DO_NOT_LEAK_THINKING"));
  await assert.rejects(access(join(cwd, "SHOULD_NOT_EXIST")));
});

test("execute resumes its own cwd and pinned model; new calls reload config", async t => {
  const { cwd, runner, path, config, dir, agentDir, mock } = await setup(t);
  const first = await runner.run("executor", { cwd, prompt: task("echo", { value: "remember-42" }) });
  assert.equal(first.status, "completed");
  await upsertCustomProvider(agentDir, { provider: "mock", baseUrl: mock.baseUrl, modelId: "new-worker" });
  config.roles.executor.model = "new-worker";
  await writeFile(path, JSON.stringify(config));
  const next = await runner.run("executor", { cwd, prompt: task("echo"), session_id: first.session_id });
  assert.equal(next.status, "completed");
  assert.equal(next.session_id, first.session_id);
  assert.equal(next.model, "worker");
  assert.equal(JSON.parse(next.result).remembered, true);
  assert.equal((await runner.run("executor", { cwd, prompt: task("echo") })).model, "new-worker");
  await assert.rejects(runner.run("executor", { cwd: dir, prompt: task("echo"), session_id: first.session_id }), /different cwd/);
  await assert.rejects(runner.run("executor", { cwd, prompt: task("echo"), session_id: "../escape" }), /Invalid/);
});

test("review is fresh, read-only, and cannot be resumed as executor", async t => {
  const { cwd, runner } = await setup(t);
  const first = await runner.run("reviewer", { cwd, prompt: task("echo") });
  const second = await runner.run("reviewer", { cwd, prompt: task("echo") });
  assert.equal(first.status, "completed");
  assert.equal(second.status, "completed");
  assert.notEqual(first.session_id, second.session_id);
  assert.equal(first.thinking_requested, "medium");
  assert.equal(first.thinking_effective, "medium");
  const answer = JSON.parse(first.result);
  assert.deepEqual(answer.toolNames, ["find", "grep", "ls", "read"]);
  await assert.rejects(runner.run("executor", { cwd, prompt: task("echo"), session_id: first.session_id }), /Only executor/);
});

test("different sessions run concurrently, same session cannot overlap", async t => {
  const { cwd, runner } = await setup(t);
  const results = await Promise.all([
    runner.run("executor", { cwd, prompt: task("peer", { cwd, marker: "a", peer: "b" }) }),
    runner.run("executor", { cwd, prompt: task("peer", { cwd, marker: "b", peer: "a" }) }),
  ]);
  assert.ok(results.every(r => r.status === "completed"));
  const slow = runner.run("executor", { cwd, prompt: task("delay", { ms: 350 }), session_id: results[0].session_id });
  await delay(50);
  await assert.rejects(runner.run("executor", { cwd, prompt: task("echo"), session_id: results[0].session_id }), /already running/);
  await slow;
});

test("failure, truncation and empty output are not reported as success", async t => {
  const { cwd, runner } = await setup(t);
  for (const mode of ["fail", "length", "empty"]) {
    const result = await runner.run("executor", { cwd, prompt: task(mode) });
    assert.equal(result.status, "failed", mode);
  }
  const long = await runner.run("executor", { cwd, prompt: task("long") });
  assert.equal(long.status, "completed");
  assert.equal(long.truncated, true);
  assert.equal((await readFile(long.output_path, "utf8")).length, 50000);
});

test("failed execution returns a hint pointing at pfa setup/status and config path", async t => {
  const { cwd, runner, path } = await setup(t);
  const result = await runner.run("executor", { cwd, prompt: task("fail") });
  assert.equal(result.status, "failed");
  assert.equal(result.config_path, path);
  assert.match(result.hint, /pfa status/);
  assert.ok(result.hint.includes(path));
});

test("config omitting provider/model/thinking picks first available authenticated model", async t => {
  const { dir, cwd, agentDir } = await setup(t);
  const path = join(dir, "minimal-config.json");
  await writeFile(path, JSON.stringify({
    agentDir,
    stateDir: join(dir, "state-default"),
    roles: { executor: { prompt: "executor" }, reviewer: {} },
  }));
  assert.equal((await loadConfig(path)).roles.reviewer.enabled, true);
  const runner = new Runner(path);
  t.after(() => runner.close());
  const result = await runner.run("executor", { cwd, prompt: task("echo") });
  assert.equal(result.status, "completed");
  assert.ok(!("hint" in result));
  assert.equal(result.provider, "mock");
  assert.ok(result.model);
  assert.ok(!("thinking_requested" in result));
});

test("missing credentials fail clearly without reading external ~/.pi/agent", async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-isolated-")));
  const cwd = join(dir, "work");
  await mkdir(cwd);
  const path = join(dir, "config.json");
  await writeFile(path, JSON.stringify({
    agentDir: join(dir, "empty-pi"),
    stateDir: join(dir, "state"),
    roles: { executor: { provider: "openai", model: "gpt-4.1" }, reviewer: { enabled: false } },
  }));
  const prevKey = process.env.OPENAI_API_KEY;
  delete process.env.OPENAI_API_KEY;
  const runner = new Runner(path);
  t.after(async () => {
    if (prevKey !== undefined) process.env.OPENAI_API_KEY = prevKey;
    await runner.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  const result = await runner.run("executor", { cwd, prompt: "hello" });
  assert.equal(result.status, "failed");
  assert.match(result.error, /No API key configured for provider "openai"/);
  assert.match(result.error, /OPENAI_API_KEY/);
});

test("config rejects provider without model and ignores legacy pi field", async t => {
  const { dir, config } = await setup(t);
  const legacyPath = join(dir, "legacy.json");
  await writeFile(legacyPath, JSON.stringify({ ...config, pi: { command: "pi" } }));
  const loaded = await loadConfig(legacyPath);
  assert.equal(loaded.roles.executor.model, "worker");

  const providerOnly = join(dir, "provider-only.json");
  await writeFile(providerOnly, JSON.stringify({
    ...config,
    roles: { ...config.roles, executor: { provider: "mock" } },
  }));
  await assert.rejects(loadConfig(providerOnly), /provider requires model/);
});

test("failed resume never returns the previous successful answer", async t => {
  const { cwd, runner } = await setup(t);
  const first = await runner.run("executor", { cwd, prompt: task("echo") });
  assert.equal(first.status, "completed");
  const next = await runner.run("executor", { cwd, prompt: task("empty"), session_id: first.session_id });
  assert.equal(next.status, "failed");
  assert.equal(next.result, "");
});

test("cancellation aborts an in-flight bash tool child process", async t => {
  const { cwd, runner } = await setup(t);
  const pidsPath = join(cwd, "pids.json");
  const hangScript = join(cwd, "hang.mjs");
  await writeFile(hangScript, `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(pidsPath)}, JSON.stringify({ pid: process.pid }));\nsetInterval(() => {}, 1000);\n`);
  const bashCommand = `${JSON.stringify(process.execPath)} hang.mjs`;
  const controller = new AbortController();
  const pending = runner.run("executor", { cwd, prompt: task("hang", { bash: bashCommand }) }, controller.signal);
  const { pid } = JSON.parse(await waitFor(pidsPath));
  await delay(60);
  controller.abort();
  const cancelled = await pending;
  assert.equal(cancelled.status, "cancelled");
  assert.ok(!("hint" in cancelled));
  for (let i = 0; i < 40 && alive(pid); i++) await delay(50);
  assert.equal(alive(pid), false);
});

test("env overrides apply PFA_EXECUTOR_MODEL, PFA_REVIEWER_ENABLED, and PFA_BASE_URL", async t => {
  const { dir, path, mock } = await setup(t);
  const env = {
    PFA_BASE_URL: mock.baseUrl,
    PFA_API_KEY: "env-override-key",
    PFA_EXECUTOR_MODEL: "custom/env-worker",
    PFA_EXECUTOR_THINKING: "high",
    PFA_REVIEWER_ENABLED: "false",
  };
  const cfg = await loadConfig(path, env);
  assert.equal(cfg.roles.executor.provider, "custom");
  assert.equal(cfg.roles.executor.model, "env-worker");
  assert.equal(cfg.roles.executor.thinking, "high");
  assert.equal(cfg.roles.reviewer.enabled, false);
  assert.ok(dir);
});

test("runner reports per-run stats and executes real multi-turn tools without double-counting resumed turns", async t => {
  const { cwd, runner } = await setup(t);
  const fresh = await runner.run("executor", { cwd, prompt: task("echo") });
  assert.equal(fresh.status, "completed");
  assert.equal(fresh.stats.turns, 1);
  assert.equal(fresh.stats.tool_calls, 0);
  assert.ok(Number.isFinite(fresh.stats.elapsed_ms) && fresh.stats.elapsed_ms >= 0);
  assert.ok(!("session_turns" in fresh.stats));

  const progressEvents = [];
  const steps = await runner.run("executor", { cwd, prompt: task("steps") }, undefined, msg => progressEvents.push(msg));
  assert.equal(steps.status, "completed");
  assert.equal(steps.result, "Steps completed cleanly.");
  assert.equal(steps.stats.turns, 3);
  assert.equal(steps.stats.tool_calls, 3);
  assert.equal(steps.stats.usage.input, 600);
  assert.equal(steps.stats.usage.output, 120);
  assert.equal(steps.stats.usage.total, 720);
  assert.equal(steps.stats.context_tokens, 300);
  assert.ok(!("session_turns" in steps.stats));
  assert.match(await readFile(join(cwd, "src", "app.ts"), "utf8"), /newValue/);
  assert.ok(progressEvents.includes("read src/app.ts:10"));
  assert.ok(progressEvents.includes("edit src/app.ts"));
  assert.ok(progressEvents.some(m => m.startsWith("bash: echo '1 test failed'")));
  assert.ok(progressEvents.some(m => m.startsWith("Tool error (bash):")));
  assert.equal(progressEvents.some(m => m.includes("DO_NOT_LEAK_THINKING")), false);

  const resumed = await runner.run("executor", {
    cwd,
    session_id: steps.session_id,
    prompt: task("echo", { usage: { prompt_tokens: 5, completion_tokens: 1, total_tokens: 6 } }),
  });
  assert.equal(resumed.status, "completed");
  assert.equal(resumed.stats.turns, 1);
  assert.equal(resumed.stats.tool_calls, 0);
  assert.equal(resumed.stats.usage.total, 6);
  assert.equal(resumed.stats.context_tokens, 5);
  assert.equal(resumed.stats.session_turns, 4);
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

test("readPiSummary ignores a corrupted JSONL line and tracks per-run usage accurately", async t => {
  const { dir } = await setup(t);
  const sessDir = join(dir, "stats-sess");
  await mkdir(sessDir);
  const assistant = (id, usage, toolCalls = 0) => JSON.stringify({
    type: "message", id,
    message: {
      role: "assistant",
      content: [
        ...Array.from({ length: toolCalls }, (_, i) => ({ type: "toolCall", id: `call-${id}-${i}`, name: "read", arguments: {} })),
        { type: "text", text: "t-" + id },
      ],
      ...(usage ? { usage } : {}),
      stopReason: "stop",
    },
  });
  const file = join(sessDir, "s.jsonl");
  await writeFile(file, [
    JSON.stringify({ type: "model_change", provider: "mock", modelId: "m1" }),
    "{corrupted json line",
    assistant("a1", { input: 10, output: 2, cacheRead: 1, cacheWrite: 0, totalTokens: 13 }, 1),
    assistant("a2", {}, 2),
    assistant("a3", { input: -5, output: "x" }, 1),
    assistant("a4", { input: 4, output: 1, cacheRead: 2, cacheWrite: 3 }),
  ].join("\n") + "\n");
  const all = await readPiSummary(sessDir);
  assert.equal(all.model, "m1");
  assert.equal(all.sessionTurns, 4);
  assert.equal(all.runTurns, 4);
  assert.equal(all.runToolCalls, 4);
  assert.deepEqual(all.runUsage, { input: 14, output: 3, cache_read: 3, cache_write: 3, total: 23 });
  assert.equal(all.contextTokens, 9);

  const afterA2 = await readPiSummary(sessDir, { afterId: "a2", afterFile: file });
  assert.equal(afterA2.runTurns, 2);
  assert.equal(afterA2.runToolCalls, 1);
  assert.deepEqual(afterA2.runUsage, { input: 4, output: 1, cache_read: 2, cache_write: 3, total: 10 });
});

test("review diff excludes lockfile churn while keeping source hunks and summary entries", async t => {
  const { dir } = await setup(t);
  const repo = join(dir, "repo");
  await mkdir(join(repo, "packages", "web"), { recursive: true });
  git(repo, "init", "-q");
  git(repo, "config", "user.name", "Test"); git(repo, "config", "user.email", "test@example.invalid");
  await writeFile(join(repo, "app.ts"), "export {};\n");
  await writeFile(join(repo, "package-lock.json"), "{\n  \"lockfileVersion\": 3\n}\n");
  git(repo, "add", "."); git(repo, "commit", "-qm", "initial");
  await writeFile(join(repo, "app.ts"), "export const answer = 42;\n");
  await writeFile(join(repo, "package-lock.json"), "{\n  \"lockfileVersion\": 9\n}\n");
  const proc = new Processes();
  t.after(() => proc.close());
  const out = join(dir, "review");
  await mkdir(out);
  const material = await prepareReview(proc, repo, out);
  const text = await readFile(material, "utf8");
  assert.ok(text.includes("## Omitted lockfiles"));
  assert.ok(text.includes("package-lock.json"));
  const diffPath = JSON.parse(text.match(/Tracked-file diff: ("[^"]+")/)[1]);
  const diff = await readFile(diffPath, "utf8");
  assert.ok(diff.includes("+export const answer = 42;"));
  assert.ok(!diff.includes("lockfileVersion"));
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
});
