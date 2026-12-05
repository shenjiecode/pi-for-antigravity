import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { setStoredApiKey, upsertCustomProvider } from "../dist/auth.js";
import { buildPlugin } from "../scripts/build-plugin.mjs";
import { startMockOpenAIServer } from "./fixtures/mock-openai-server.mjs";

const root = resolve(import.meta.dirname, "..");

async function setup(t, { reviewer = true, bundle, envOnly = false } = {}) {
  const mock = await startMockOpenAIServer();
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pfa-mcp-test-")));
  const cwd = join(dir, "work");
  await mkdir(join(cwd, "src"), { recursive: true });
  await writeFile(join(cwd, "src", "app.ts"), Array.from({ length: 12 }, (_, i) => i === 9 ? "const x = oldValue;" : `// line ${i + 1}`).join("\n") + "\n");
  const config = join(dir, "config.json");
  const agentDir = join(dir, "pi");
  const extraEnv = {};
  if (envOnly) {
    await writeFile(config, JSON.stringify({
      agentDir,
      stateDir: join(dir, "state"),
      roles: { executor: {}, reviewer: reviewer ? { enabled: true } : { enabled: false } },
    }));
    Object.assign(extraEnv, {
      PFA_BASE_URL: mock.baseUrl,
      PFA_API_KEY: "env-mcp-key",
      PFA_EXECUTOR_MODEL: "custom/worker",
      PFA_EXECUTOR_THINKING: "low",
      ...(reviewer ? { PFA_REVIEWER_MODEL: "custom/reviewer", PFA_REVIEWER_THINKING: "high" } : { PFA_REVIEWER_ENABLED: "false" }),
    });
  } else {
    await setStoredApiKey(agentDir, "mock", "mcp-secret-key");
    await upsertCustomProvider(agentDir, { provider: "mock", baseUrl: mock.baseUrl, modelId: "worker" });
    await upsertCustomProvider(agentDir, { provider: "mock", baseUrl: mock.baseUrl, modelId: "reviewer" });
    await writeFile(config, JSON.stringify({
      agentDir,
      stateDir: join(dir, "state"),
      roles: {
        executor: { provider: "mock", model: "worker", thinking: "low" },
        reviewer: reviewer ? { enabled: true, provider: "mock", model: "reviewer", thinking: "high" } : { enabled: false },
      },
    }));
  }

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [bundle || join(root, "dist/index.js"), "--config", config],
    stderr: "pipe",
    env: { ...process.env, ...extraEnv },
  });
  let logs = "";
  transport.stderr?.on("data", data => { logs += data; });
  const client = new Client({ name: "pfa-offline-test", version: "1.0.0" });
  await client.connect(transport);
  t.after(async () => {
    await client.close();
    await mock.close();
    await rm(dir, { recursive: true, force: true, maxRetries: 3 });
  });
  return { client, cwd, dir, transport, mock, logs: () => logs };
}

const input = (cwd, mode = "echo", extra = {}) => ({ name: "execute", arguments: { cwd, prompt: JSON.stringify({ mode, ...extra }) } });

async function waitFor(path) {
  for (let i = 0; i < 150; i++) { try { return await readFile(path, "utf8"); } catch {} await delay(20); }
  throw new Error("Timeout: " + path);
}

async function waitDead(pid) {
  for (let i = 0; i < 150; i++) {
    if (process.platform === "win32") { try { process.kill(pid, 0); } catch { return; } }
    else {
      const state = spawnSync("ps", ["-p", String(pid), "-o", "stat="], { encoding: "utf8" }).stdout.trim();
      if (!state || state.startsWith("Z")) return;
    }
    await delay(20);
  }
  assert.fail("Process still alive: " + pid);
}

test("stdio handshake exposes only execute and review (no config tools) and runs embedded SDK", async t => {
  const { client, cwd, logs } = await setup(t);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name), ["execute", "review"]);
  assert.equal(tools[1].annotations.readOnlyHint, true);
  const response = await client.callTool(input(cwd));
  assert.equal(response.isError, false, JSON.stringify(response));
  const result = response.structuredContent;
  assert.equal(result.status, "completed");
  assert.equal(JSON.parse(result.result).authorization, "Bearer mcp-secret-key");
  const review = await client.callTool({ name: "review", arguments: { cwd, prompt: '{"mode":"echo"}' } });
  assert.equal(review.isError, false);
  assert.notEqual(result.session_id, review.structuredContent.session_id);
  assert.equal(logs(), "");
});

test("MCP works in pure env-only mode without stored auth.json", async t => {
  const { client, cwd } = await setup(t, { envOnly: true });
  const response = await client.callTool(input(cwd));
  assert.equal(response.isError, false, JSON.stringify(response));
  const answer = JSON.parse(response.structuredContent.result);
  assert.equal(answer.authorization, "Bearer env-mcp-key");
  assert.equal(answer.model, "worker");
});

test("disabled reviewer is not exposed and invalid calls return errors", async t => {
  const { client, cwd } = await setup(t, { reviewer: false });
  assert.deepEqual((await client.listTools()).tools.map(t => t.name), ["execute"]);
  assert.equal((await client.callTool({ name: "review", arguments: { cwd, prompt: "test" } })).isError, true);
  assert.equal((await client.callTool({ name: "execute", arguments: { cwd: "relative", prompt: "test" } })).isError, true);
});

test("execute read_only restricts tools, advertises read-only progress, and resumes restore full tools", async t => {
  const { client, cwd } = await setup(t);
  const listed = (await client.listTools()).tools.find(tool => tool.name === "execute");
  assert.match(listed.description, /read_only/);
  assert.match(listed.inputSchema.properties.read_only.description, /read, grep, find, ls/);
  const events = [];
  const first = await client.callTool(
    { name: "execute", arguments: { cwd, prompt: JSON.stringify({ mode: "echo" }), read_only: true } },
    undefined,
    { onprogress: event => events.push(event) },
  );
  assert.equal(first.isError, false);
  const result = first.structuredContent;
  assert.equal(result.read_only, true);
  assert.match(events[0].message, /^Started executor \(read-only, mock\/worker, thinking: low\)$/);
  assert.deepEqual(JSON.parse(result.result).toolNames, ["find", "grep", "ls", "read"]);

  const resumed = await client.callTool({ name: "execute", arguments: { cwd, prompt: JSON.stringify({ mode: "echo" }), session_id: result.session_id } });
  assert.equal(resumed.isError, false);
  const resumedResult = resumed.structuredContent;
  assert.ok(!("read_only" in resumedResult));
  assert.deepEqual(JSON.parse(resumedResult.result).toolNames, ["bash", "edit", "find", "grep", "ls", "read", "write"]);
});

test("MCP request cancellation terminates active bash child process", async t => {
  const { client, cwd } = await setup(t);
  const pidsPath = join(cwd, "pids.json");
  await writeFile(join(cwd, "hang.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(pidsPath)}, JSON.stringify({ pid: process.pid }));\nsetInterval(() => {}, 1000);\n`);
  const bashCommand = `${JSON.stringify(process.execPath)} hang.mjs`;
  const controller = new AbortController();
  const pending = client.callTool(input(cwd, "hang", { bash: bashCommand }), undefined, { signal: controller.signal, timeout: 10000 }).catch(e => e);
  const { pid } = JSON.parse(await waitFor(pidsPath));
  controller.abort();
  await pending;
  await waitDead(pid);
});

test("closing MCP stdio cleans up an active run", async t => {
  const { client, cwd } = await setup(t);
  const pidsPath = join(cwd, "pids.json");
  await writeFile(join(cwd, "hang.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(pidsPath)}, JSON.stringify({ pid: process.pid }));\nsetInterval(() => {}, 1000);\n`);
  const bashCommand = `${JSON.stringify(process.execPath)} hang.mjs`;
  const pending = client.callTool(input(cwd, "hang", { bash: bashCommand })).catch(e => e);
  const { pid } = JSON.parse(await waitFor(pidsPath));
  await client.close();
  await pending;
  await waitDead(pid);
});

test("streams MCP progress notifications in real time without replaying prior resumed steps", async t => {
  const { client, cwd } = await setup(t);
  const firstEvents = [];
  const first = await client.callTool(input(cwd, "steps"), undefined, { onprogress: event => firstEvents.push(event) });
  assert.equal(first.isError, false);
  const messages = firstEvents.map(event => event.message);
  assert.ok(firstEvents.every((event, index) => event.progress === index + 1 && event.total === undefined));
  assert.match(messages[0], /^Started executor \(mock\/worker, thinking: low\)$/);
  assert.ok(messages.includes("read src/app.ts:10"));
  assert.ok(messages.includes("edit src/app.ts"));
  assert.ok(messages.some(msg => msg.startsWith("bash: echo '1 test failed'")));
  assert.ok(messages.some(msg => msg.startsWith("Tool error (bash):")));
  assert.match(messages.at(-1), /^Finished: completed \(3 tool calls, /);
  assert.equal(messages.some(msg => msg.includes("DO_NOT_LEAK_THINKING")), false);

  const resumedEvents = [];
  const resumed = await client.callTool(
    { name: "execute", arguments: { cwd, prompt: JSON.stringify({ mode: "echo" }), session_id: first.structuredContent.session_id } },
    undefined,
    { onprogress: event => resumedEvents.push(event) },
  );
  assert.equal(resumed.isError, false);
  const resumedMessages = resumedEvents.map(event => event.message);
  assert.match(resumedMessages[0], /^Started executor \(resumed, mock\/worker, thinking: low\)$/);
  assert.equal(resumedMessages.includes("read src/app.ts:10"), false);
  assert.match(resumedMessages.at(-1), /^Finished: completed \(0 tool calls, /);
});

test("standalone ESM plugin bundle server.mjs runs without its source checkout", async t => {
  const dir = await mkdtemp(join(tmpdir(), "pfa-bundle-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = await buildPlugin(join(dir, "bundle"));
  const plugin = JSON.parse(await readFile(join(output, "plugin.json"), "utf8"));
  const mcp = JSON.parse(await readFile(join(output, "mcp_config.json"), "utf8"));
  assert.equal(plugin.name, "pi-for-antigravity");
  assert.equal(mcp.mcpServers.pi.args[0], "$" + "{PLUGIN_ROOT}/server.mjs");
  assert.equal(mcp.mcpServers.pi.tools.execute.background, "always");
  const rule = await readFile(join(output, "rules/pi-delegation.md"), "utf8");
  assert.match(rule, /trigger: always_on/);
  assert.match(rule, /other subagents|other agents/);
  assert.match(rule, /optional/i);
  const standalone = join(dir, "server.mjs");
  await writeFile(standalone, await readFile(join(output, "server.mjs")));
  const { client, cwd } = await setup(t, { bundle: standalone });
  assert.equal((await client.callTool(input(cwd))).isError, false);
});
