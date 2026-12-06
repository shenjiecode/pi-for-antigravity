import test from "node:test";
import assert from "node:assert/strict";
import { access, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { setStoredApiKey, upsertCustomProvider } from "../dist/auth.js";
import { buildPlugin } from "../scripts/build-plugin.mjs";
import { loadConfig, loadConfigOrDefault, prepareConfig } from "../dist/config.js";
import {
  createTtyPrompter,
  discoverModelThinkingLevels,
  discoverSetupModels,
  probeOpenAiModels,
  promptModelChoice,
  promptThinkingChoice,
} from "../dist/setup-cli.js";
import { startMockOpenAIServer } from "./fixtures/mock-openai-server.mjs";

const root = resolve(import.meta.dirname, "..");
const entry = join(root, "dist/index.js");

function runCli(args, { input, env } = {}) {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [entry, ...args], {
      cwd: root,
      env: { ...process.env, ...env },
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
  const mock = await startMockOpenAIServer();
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-cli-test-")));
  const cwd = join(dir, "work");
  await mkdir(join(cwd, "src"), { recursive: true });
  await writeFile(join(cwd, "src", "app.ts"), Array.from({ length: 12 }, (_, i) => i === 9 ? "const x = oldValue;" : `// line ${i + 1}`).join("\n") + "\n");
  const agentDir = join(dir, "pi");
  const config = join(dir, "config.json");
  await setStoredApiKey(agentDir, "mock", "cli-secret-key");
  await upsertCustomProvider(agentDir, { provider: "mock", baseUrl: mock.baseUrl, modelId: "worker" });
  await upsertCustomProvider(agentDir, { provider: "mock", baseUrl: mock.baseUrl, modelId: "reviewer" });
  await writeFile(config, JSON.stringify({
    agentDir,
    stateDir: join(dir, "state"),
    roles: {
      executor: { provider: "mock", model: "worker", thinking: "low" },
      reviewer: reviewer
        ? { enabled: true, provider: "mock", model: "reviewer", thinking: "high" }
        : { enabled: false },
    },
  }));
  t.after(async () => {
    await mock.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  return { dir, cwd, agentDir, config, mock };
}

test("pfa exec reads stdin prompt, streams progress to stderr, resumes, and supports --quiet", async t => {
  const { cwd, config } = await createFixture(t);

  const first = await runCli(["exec", "--cwd", cwd, "--config", config], {
    input: JSON.stringify({ mode: "steps" }) + "\n",
  });
  assert.equal(first.code, 0, first.stderr);
  const firstResult = JSON.parse(first.stdout);
  assert.equal(firstResult.status, "completed");
  assert.equal(firstResult.role, "executor");
  assert.match(first.stderr, /\[pfa\] Started executor \(mock\/worker, thinking: low\)/);
  assert.match(first.stderr, /\[pfa\] read src\/app\.ts:10/);
  assert.match(first.stderr, /\[pfa\] edit src\/app\.ts/);
  assert.match(first.stderr, /\[pfa\] bash: echo '1 test failed'/);
  assert.match(first.stderr, /\[pfa\] Finished: completed \(3 tool calls, /);
  assert.equal(first.stderr.includes("DO_NOT_LEAK_THINKING"), false);

  // Verify legacy `execute` alias still works alongside short `exec`.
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
});

test("pfa exec --read-only restricts tools, resumes restore full tools, and help documents short pfa commands", async t => {
  const { cwd, config } = await createFixture(t);

  const first = await runCli(["exec", "--cwd", cwd, "--config", config, "--read-only", "--prompt", JSON.stringify({ mode: "echo" })]);
  assert.equal(first.code, 0, first.stderr);
  const payload = JSON.parse(first.stdout);
  assert.equal(payload.status, "completed");
  assert.equal(payload.read_only, true);
  assert.match(first.stderr, /\[pfa\] Started executor \(read-only, mock\/worker, thinking: low\)/);
  assert.deepEqual(JSON.parse(payload.result).toolNames, ["find", "grep", "ls", "read"]);

  const resumed = await runCli([
    "exec", "--cwd", cwd, "--config", config,
    "--session-id", payload.session_id, "--prompt", JSON.stringify({ mode: "echo" }),
  ]);
  assert.equal(resumed.code, 0, resumed.stderr);
  const resumedPayload = JSON.parse(resumed.stdout);
  assert.ok(!("read_only" in resumedPayload));
  assert.deepEqual(JSON.parse(resumedPayload.result).toolNames, ["bash", "edit", "find", "grep", "ls", "read", "write"]);

  const help = await runCli(["exec", "--help"]);
  assert.equal(help.code, 0);
  assert.match(help.stdout, /pfa exec/);
  assert.match(help.stdout, /--read-only/);
  const topHelp = await runCli(["--help"]);
  assert.equal(topHelp.code, 0);
  assert.match(topHelp.stdout, /pfa setup/);
  assert.match(topHelp.stdout, /pfa env/);
});

test("pfa review runs fresh read-only reviewer and returns JSON", async t => {
  const { cwd, config } = await createFixture(t);
  const res = await runCli(["review", "--cwd", cwd, "--config", config, "--prompt", JSON.stringify({ mode: "echo" })]);
  assert.equal(res.code, 0, res.stderr);
  const payload = JSON.parse(res.stdout);
  assert.equal(payload.status, "completed");
  assert.equal(payload.role, "reviewer");
  assert.match(res.stderr, /\[pfa\] Started reviewer/);
  assert.match(res.stderr, /\[pfa\] Preparing read-only git review materials\.\.\./);
});

test("pfa auth, config, setup, status, models, and env commands work end-to-end", async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-setup-cli-test-")));
  const pfaHome = join(dir, "home");
  t.after(() => rm(dir, { recursive: true, force: true }));
  const env = {
    PFA_HOME: pfaHome,
    PFA_CONFIG: undefined,
    PI_FOR_ANTIGRAVITY_CONFIG: undefined,
    PLUGIN_DATA: undefined,
    ZAI_CODING_CN_API_KEY: "",
    OPENAI_API_KEY: "",
  };

  // Status fails before setup
  const beforeStatus = await runCli(["status"], { env });
  assert.equal(beforeStatus.code, 1);
  assert.match(beforeStatus.stdout, /NOT READY/);

  // Non-interactive setup with stdin key
  const setupRes = await runCli([
    "setup",
    "--provider", "zai-coding-cn",
    "--key-stdin",
    "--executor", "glm-5.3-flash",
    "--executor-thinking", "high",
    "--reviewer", "glm-5.4",
    "--reviewer-thinking", "high",
  ], { input: "zai-test-secret-123456\n", env });
  assert.equal(setupRes.code, 0, setupRes.stderr);

  // Auth list masks key
  const authList = await runCli(["auth", "list"], { env });
  assert.equal(authList.code, 0, authList.stderr);
  assert.match(authList.stdout, /zai-coding-cn: zai-\.\.\.3456 \(file\)/);
  assert.ok(!authList.stdout.includes("zai-test-secret-123456"));

  // Status succeeds after setup
  const afterStatus = await runCli(["status", "--json"], { env });
  assert.equal(afterStatus.code, 0, afterStatus.stderr);
  const statusJson = JSON.parse(afterStatus.stdout);
  assert.equal(statusJson.executor.ok, true);
  assert.equal(statusJson.executor.model, "zai-coding-cn/glm-5.3-flash");
  assert.equal(statusJson.reviewer.ok, true);
  assert.equal(statusJson.reviewer.model, "zai-coding-cn/glm-5.4");

  // Env export outputs pasteable .env block for Antigravity Web
  const envOut = await runCli(["env"], { env });
  assert.equal(envOut.code, 0, envOut.stderr);
  assert.match(envOut.stdout, /ZAI_CODING_CN_API_KEY=zai-test-secret-123456/);
  assert.match(envOut.stdout, /PFA_EXECUTOR_MODEL=zai-coding-cn\/glm-5\.3-flash/);
  assert.match(envOut.stdout, /PFA_EXECUTOR_THINKING=high/);
  assert.match(envOut.stdout, /PFA_REVIEWER_MODEL=zai-coding-cn\/glm-5\.4/);

  // Models lists authenticated models
  const modelsRes = await runCli(["models", "zai-coding-cn"], { env });
  assert.equal(modelsRes.code, 0, modelsRes.stderr);
  assert.match(modelsRes.stdout, /zai-coding-cn\/glm-5\.3-flash/);

  // Config set updates reviewer enabled=false
  const cfgSet = await runCli(["config", "set", "--reviewer-enabled", "false"], { env });
  assert.equal(cfgSet.code, 0, cfgSet.stderr);
  const cfgShow = await runCli(["config", "show"], { env });
  assert.equal(JSON.parse(cfgShow.stdout).roles.reviewer.enabled, false);

  // Auth remove cleans up stored key
  const rmRes = await runCli(["auth", "remove", "zai-coding-cn"], { env });
  assert.equal(rmRes.code, 0, rmRes.stderr);
  const afterRmStatus = await runCli(["status"], { env });
  assert.equal(afterRmStatus.code, 1);
});

test("CLI validates prompt, session-id, and disabled reviewer", async t => {
  const { cwd, config } = await createFixture(t, { reviewer: false });

  const empty = await runCli(["exec", "--cwd", cwd, "--config", config], { input: "   \n" });
  assert.equal(empty.code, 1);
  assert.match(empty.stderr, /Prompt must not be empty/);

  const badUuid = await runCli(["exec", "--cwd", cwd, "--config", config, "--session-id", "not-a-uuid", "--prompt", "hi"]);
  assert.equal(badUuid.code, 1);
  assert.match(badUuid.stderr, /Invalid --session-id/);

  const disabled = await runCli(["review", "--cwd", cwd, "--config", config, "--prompt", "check"]);
  assert.equal(disabled.code, 1);
  assert.match(disabled.stderr, /Reviewer is disabled/);
});

test("standalone mode auto-bootstraps default config on a fresh machine", async t => {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-cli-fresh-")));
  const xdgConfig = join(dir, "xdg-config");
  const xdgState = join(dir, "xdg-state");
  const saved = {
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    XDG_STATE_HOME: process.env.XDG_STATE_HOME,
    PLUGIN_DATA: process.env.PLUGIN_DATA,
    PLUGIN_ROOT: process.env.PLUGIN_ROOT,
    PFA_CONFIG: process.env.PFA_CONFIG,
    PFA_HOME: process.env.PFA_HOME,
    PI_FOR_ANTIGRAVITY_CONFIG: process.env.PI_FOR_ANTIGRAVITY_CONFIG,
  };
  process.env.XDG_CONFIG_HOME = xdgConfig;
  process.env.XDG_STATE_HOME = xdgState;
  delete process.env.PLUGIN_DATA;
  delete process.env.PLUGIN_ROOT;
  delete process.env.PFA_CONFIG;
  delete process.env.PFA_HOME;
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
  assert.equal(created.stateDir, undefined);
  assert.equal(created.roles.reviewer.enabled, true);
  const loaded = await loadConfig(configPath);
  assert.equal(loaded.stateDir, join(xdgState, "pi-for-antigravity"));
  assert.equal(loaded.agentDir, join(xdgConfig, "pi-for-antigravity", "pi"));
});

test("fallback Agent Skill documents pfa commands and is excluded from bundled Antigravity plugin", async t => {
  const skillPath = join(root, "skills/pi-delegation/SKILL.md");
  const skill = await readFile(skillPath, "utf8");
  assert.match(skill, /^---\r?\nname: pi-delegation\r?\ndescription:/);
  assert.match(skill, /pfa exec/);
  assert.match(skill, /pfa review/);
  assert.match(skill, /--session-id/);
  assert.match(skill, /--base-ref/);

  const dir = await mkdtemp(join(tmpdir(), "pfa-cli-bundle-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = await buildPlugin(join(dir, "bundle"));
  await assert.rejects(access(join(output, "skills")));
});

test("setup probes custom OpenAI /models and built-in SDK models gracefully", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pfa-probe-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const mock = await startMockOpenAIServer({ models: ["glm-fast", "glm-pro", "glm-fast"] });
  t.after(() => mock.close());

  const probed = await probeOpenAiModels(mock.baseUrl, "sk-probe-123");
  assert.deepEqual(probed.map(m => m.id), ["glm-fast", "glm-pro"]);
  assert.equal(mock.requests.at(-1)?.authorization, "Bearer sk-probe-123");

  const failingMock = await startMockOpenAIServer({ modelsStatus: 404 });
  t.after(() => failingMock.close());
  assert.deepEqual(await probeOpenAiModels(failingMock.baseUrl, "sk-probe-123"), []);

  const config = await loadConfigOrDefault(join(dir, "config.json"), { ...process.env, PFA_HOME: dir });
  const customDiscovered = await discoverSetupModels({
    config,
    provider: "myrelay",
    apiKey: "sk-probe-123",
    customBaseUrl: mock.baseUrl,
  });
  assert.deepEqual(customDiscovered.map(m => m.id), ["glm-fast", "glm-pro"]);

  const builtinDiscovered = await discoverSetupModels({
    config,
    provider: "zai-coding-cn",
    timeoutMs: 1500,
  });
  assert.ok(builtinDiscovered.some(m => m.id === "glm-5.3-flash"), JSON.stringify(builtinDiscovered));
  assert.ok(builtinDiscovered.some(m => m.id === "glm-5.4"), JSON.stringify(builtinDiscovered));
});

test("interactive model picker supports numbered choice, default Enter, 0 manual entry, retries, and large lists", async () => {
  const models = [
    { id: "glm-5.3", reasoning: true, source: "sdk" },
    { id: "glm-5.3-flash", reasoning: true, source: "sdk" },
    { id: "glm-5.4", reasoning: true, source: "sdk" },
  ];
  const makeAsker = answers => {
    const queue = [...answers];
    const prompts = [];
    return {
      prompts,
      ask: async q => {
        prompts.push(q);
        return queue.shift() ?? "";
      },
    };
  };

  // 1) Pick by number (out-of-range retries cleanly, then accepts 2)
  const logs1 = [];
  const a1 = makeAsker(["99", "2"]);
  const picked1 = await promptModelChoice(a1.ask, {
    roleLabel: "executor",
    provider: "zai-coding-cn",
    models,
    defaultModel: "glm-5.3",
    log: line => logs1.push(line),
  });
  assert.equal(picked1, "glm-5.3-flash");
  assert.ok(logs1.some(l => l.includes("0. Enter model ID manually")));
  assert.ok(logs1.some(l => l.includes("between 0 and 3")));

  // 2) Press Enter selects the default number's model
  const a2 = makeAsker([""]);
  const picked2 = await promptModelChoice(a2.ask, {
    roleLabel: "reviewer",
    provider: "zai-coding-cn",
    models,
    defaultModel: "glm-5.4",
    allowCrossProvider: true,
    log: () => {},
  });
  assert.equal(picked2, "glm-5.4");
  assert.match(a2.prompts[0], /\[3\]/);

  // 3) Choose 0 to enter manual / cross-provider model ID
  const a3 = makeAsker(["0", "openai/gpt-4.1"]);
  const picked3 = await promptModelChoice(a3.ask, {
    roleLabel: "reviewer",
    provider: "zai-coding-cn",
    models,
    defaultModel: "glm-5.3-flash",
    allowCrossProvider: true,
    log: () => {},
  });
  assert.equal(picked3, "openai/gpt-4.1");
  assert.equal(a3.prompts.length, 2);

  // 4) Direct model ID entry still works without typing 0 first
  const a4 = makeAsker(["custom-model-v2"]);
  const picked4 = await promptModelChoice(a4.ask, {
    roleLabel: "executor",
    provider: "zai-coding-cn",
    models,
    log: () => {},
  });
  assert.equal(picked4, "custom-model-v2");

  // 5) Empty discovered list falls straight back to manual input
  const a5 = makeAsker(["my-relay-model"]);
  const picked5 = await promptModelChoice(a5.ask, {
    roleLabel: "executor",
    provider: "custom",
    models: [],
    log: () => {},
  });
  assert.equal(picked5, "my-relay-model");

  // 6) Large catalog (> 20 models) pins default model into displayed list and notes remaining count
  const manyModels = Array.from({ length: 25 }, (_, i) => ({ id: `model-${i + 1}`, source: "sdk" }));
  const logs6 = [];
  const a6 = makeAsker([""]);
  const picked6 = await promptModelChoice(a6.ask, {
    roleLabel: "executor",
    provider: "openrouter",
    models: manyModels,
    defaultModel: "model-24",
    log: line => logs6.push(line),
  });
  assert.equal(picked6, "model-24");
  assert.ok(logs6.some(l => l.includes("+5 more")));
});

test("setup detects per-model supported thinking levels and makes thinking optional/selectable", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pfa-thinking-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const config = await loadConfigOrDefault(join(dir, "config.json"), { ...process.env, PFA_HOME: dir });

  // Built-in zai-coding-cn/glm-5.3-flash only supports low/high/max
  const zaiInfo = await discoverModelThinkingLevels({ config, provider: "zai-coding-cn", modelSpec: "glm-5.3-flash" });
  assert.equal(zaiInfo.known, true);
  assert.deepEqual(zaiInfo.levels, ["low", "high", "max"]);

  // Cross-provider non-reasoning model (openai/gpt-4.1) reports ["off"]
  const gpt41Info = await discoverModelThinkingLevels({ config, provider: "zai-coding-cn", modelSpec: "openai/gpt-4.1" });
  assert.equal(gpt41Info.known, true);
  assert.deepEqual(gpt41Info.levels, ["off"]);

  // Custom provider returns known=false with full optional list
  const customInfo = await discoverModelThinkingLevels({
    config,
    provider: "myrelay",
    modelSpec: "my-model",
    isCustom: true,
  });
  assert.equal(customInfo.known, false);
  assert.equal(customInfo.levels.length, 7);

  const makeAsker = answers => {
    const queue = [...answers];
    const prompts = [];
    return {
      prompts,
      ask: async q => {
        prompts.push(q);
        return queue.shift() ?? "";
      },
    };
  };

  // 1) Non-reasoning known model auto-skips without asking
  const logsSkip = [];
  const askSkip = makeAsker([]);
  const resSkip = await promptThinkingChoice(askSkip.ask, {
    roleLabel: "executor",
    modelLabel: "openai/gpt-4.1",
    levels: ["off"],
    known: true,
    defaultThinking: "high",
    log: line => logsSkip.push(line),
  });
  assert.equal(resSkip, undefined);
  assert.equal(askSkip.prompts.length, 0);
  assert.ok(logsSkip.some(l => l.includes("not supported")));

  // 2) Known reasoning model rejects unsupported level ("medium") and out-of-range ("9"), then accepts number 3 ("max")
  const logsZai = [];
  const askZai = makeAsker(["medium", "9", "3"]);
  const resZai = await promptThinkingChoice(askZai.ask, {
    roleLabel: "reviewer",
    modelLabel: "zai-coding-cn/glm-5.4",
    levels: ["low", "high", "max"],
    known: true,
    log: line => logsZai.push(line),
  });
  assert.equal(resZai, "max");
  assert.match(askZai.prompts[0], /\[2\]/); // defaults to "high"
  assert.ok(logsZai.some(l => l.includes('"medium" is not supported')));

  // 3) Choosing 0 skips thinking (returns undefined)
  const askZero = makeAsker(["0"]);
  const resZero = await promptThinkingChoice(askZero.ask, {
    roleLabel: "executor",
    modelLabel: "zai-coding-cn/glm-5.3-flash",
    levels: ["low", "high", "max"],
    known: true,
    defaultThinking: "high",
    log: () => {},
  });
  assert.equal(resZero, undefined);

  // 4) Custom/unverified endpoint defaults to 0 (skip) on Enter when no prior thinking is set
  const askCustom = makeAsker([""]);
  const resCustom = await promptThinkingChoice(askCustom.ask, {
    roleLabel: "executor",
    modelLabel: "custom/my-model",
    levels: customInfo.levels,
    known: false,
    log: () => {},
  });
  assert.equal(resCustom, undefined);
  assert.match(askCustom.prompts[0], /\[0\]/);
});

test("TTY prompter hides secret input without breaking subsequent interactive prompts", async () => {
  const input = new PassThrough();
  const output = new PassThrough();
  input.isTTY = true;
  output.isTTY = true;
  output.columns = 120;
  output.rows = 40;
  let captured = "";
  output.on("data", chunk => { captured += chunk.toString("utf8"); });

  const prompter = createTtyPrompter({ input, output });
  try {
    const p1 = prompter.ask("Provider [1]: ");
    input.write("1\r");
    assert.equal(await p1, "1");

    const secret = "sk-top-secret-key-987654";
    const p2 = prompter.askSecret("API key (input hidden): ");
    input.write(secret + "\r");
    assert.equal(await p2, secret);
    assert.equal(captured.includes(secret), false, "Secret must never be echoed to output");

    const p3 = prompter.ask("Executor model [1]: ");
    input.write("2\r");
    assert.equal(await p3, "2");

    const p4 = prompter.ask("Thinking [2]: ");
    input.write("3\r");
    assert.equal(await p4, "3");
    assert.match(captured, /Executor model \[1\]: .*2/);
  } finally {
    prompter.close();
  }
});
