import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { buildPlugin } from "../scripts/build-plugin.mjs";

const root = resolve(import.meta.dirname, "..");
async function setup(t, { reviewer = true, bundle } = {}) {
  const dir = await realpath(await mkdtemp(join(tmpdir(), "pi-agents-mcp-test-")));
  const cwd = join(dir, "work"); await mkdir(cwd);
  const config = join(dir, "config.json");
  await writeFile(config, JSON.stringify({
    pi: { command: join(root, "test/fixtures/fake-pi.mjs") }, stateDir: join(dir, "state"),
    roles: { executor: { provider: "fake", model: "worker", thinking: "low" },
      reviewer: reviewer ? { enabled: true, provider: "fake", model: "reviewer", thinking: "high" } : { enabled: false } },
  }));
  const transport = new StdioClientTransport({
    command: process.execPath, args: [bundle || join(root, "dist/index.js"), "--config", config],
    stderr: "pipe", env: { ...process.env, PI_SESSION_ID: "parent-must-not-leak" },
  });
  let logs = ""; transport.stderr?.on("data", data => { logs += data; });
  const client = new Client({ name: "pi-agents-offline-test", version: "1.0.0" });
  await client.connect(transport);
  t.after(async () => { await client.close(); await rm(dir, { recursive: true, force: true }); });
  return { client, cwd, dir, transport, logs: () => logs };
}
const input = (cwd, mode = "echo") => ({ name: "execute", arguments: { cwd, prompt: JSON.stringify({ mode }) } });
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
test("stdio handshake, tool discovery, execution and review", async t => {
  const { client, cwd, logs } = await setup(t);
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name), ["execute", "review"]);
  assert.equal(tools[1].annotations.readOnlyHint, true);
  const response = await client.callTool(input(cwd));
  assert.equal(response.isError, false);
  const result = response.structuredContent;
  assert.equal(result.status, "completed");
  assert.equal(JSON.parse(result.result).inheritedSession, null);
  const review = await client.callTool({ name: "review", arguments: { cwd, prompt: '{"mode":"echo"}' } });
  assert.equal(review.isError, false);
  assert.notEqual(result.session_id, review.structuredContent.session_id);
  assert.equal(logs(), "");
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
  assert.match(events[0].message, /^Started executor \(read-only, fake\/worker, thinking: low\)$/);
  const args = JSON.parse(result.result).args;
  assert.ok(args.includes("--no-approve"));
  assert.ok(!args.includes("--approve"));
  assert.equal(args[args.indexOf("--tools") + 1], "read,grep,find,ls");

  const resumed = await client.callTool({ name: "execute", arguments: { cwd, prompt: JSON.stringify({ mode: "echo" }), session_id: result.session_id } });
  assert.equal(resumed.isError, false);
  const resumedResult = resumed.structuredContent;
  assert.ok(!("read_only" in resumedResult));
  const resumedArgs = JSON.parse(resumedResult.result).args;
  assert.ok(resumedArgs.includes("--approve"));
  assert.equal(resumedArgs[resumedArgs.indexOf("--tools") + 1], "*");
});
test("MCP request cancellation terminates execution and its child", async t => {
  const { client, cwd } = await setup(t);
  const controller = new AbortController();
  const pending = client.callTool(input(cwd, "hang"), undefined, { signal: controller.signal, timeout: 10000 }).catch(e => e);
  const pids = JSON.parse(await waitFor(join(cwd, "pids.json")));
  controller.abort();
  await pending;
  await waitDead(pids.parent); await waitDead(pids.child);
});
test("closing MCP stdio cleans up an active run", async t => {
  const { client, cwd } = await setup(t);
  const pending = client.callTool(input(cwd, "hang")).catch(e => e);
  const pids = JSON.parse(await waitFor(join(cwd, "pids.json")));
  await client.close();
  await pending;
  await waitDead(pids.parent); await waitDead(pids.child);
});
test("streams MCP progress notifications without replaying prior resumed steps", async t => {
  const { client, cwd } = await setup(t);
  const firstEvents = [];
  const first = await client.callTool(input(cwd, "steps"), undefined, { onprogress: event => firstEvents.push(event) });
  assert.equal(first.isError, false);
  const messages = firstEvents.map(event => event.message);
  assert.ok(firstEvents.every((event, index) => event.progress === index + 1 && event.total === undefined));
  assert.match(messages[0], /^Started executor \(fake\/worker, thinking: low\)$/);
  assert.ok(messages.includes("read src/app.ts:10"));
  assert.ok(messages.includes("edit src/app.ts"));
  assert.ok(messages.includes("bash: npm test"));
  assert.ok(messages.some(msg => msg.startsWith("Tool error (bash): 1 test failed AssertionError")));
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
  assert.match(resumedMessages[0], /^Started executor \(resumed, fake\/worker, thinking: low\)$/);
  assert.equal(resumedMessages.includes("read src/app.ts:10"), false);
  assert.match(resumedMessages.at(-1), /^Finished: completed \(0 tool calls, /);
});
test("standalone plugin bundle runs without its source checkout", async t => {
  const output = await buildPlugin();
  const plugin = JSON.parse(await readFile(join(output, "plugin.json"), "utf8"));
  const mcp = JSON.parse(await readFile(join(output, "mcp_config.json"), "utf8"));
  assert.equal(plugin.name, "pi-for-antigravity");
  assert.equal(mcp.mcpServers.pi.args[0], "$" + "{PLUGIN_ROOT}/server.cjs");
  assert.equal(mcp.mcpServers.pi.tools.execute.background, "always");
  const rule = await readFile(join(output, "rules/pi-delegation.md"), "utf8");
  assert.match(rule, /trigger: always_on/);
  assert.match(rule, /other subagents|other agents/);
  assert.match(rule, /optional/i);
  const dir = await mkdtemp(join(tmpdir(), "pi-agents-bundle-"));
  const standalone = join(dir, "server.cjs");
  await writeFile(standalone, await readFile(join(output, "server.cjs")));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const { client, cwd } = await setup(t, { bundle: standalone });
  assert.equal((await client.callTool(input(cwd))).isError, false);
});
