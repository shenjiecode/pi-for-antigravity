// Explicit opt-in: this test makes real model calls and consumes provider quota.
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { defaultConfigPath, expandPath } from "../dist/config.js";

const { values } = parseArgs({ options: { config: { type: "string" }, entry: { type: "string" } } });
const config = values.config ? expandPath(values.config) : defaultConfigPath();
const cwd = await mkdtemp(join(tmpdir(), "pi-for-antigravity-live-"));
function git(...args) { const r = spawnSync("git", args, { cwd, encoding: "utf8" }); assert.equal(r.status, 0, r.stderr); }
git("init", "-q"); git("config", "user.name", "Smoke Test"); git("config", "user.email", "smoke@example.invalid");
await writeFile(join(cwd, "README.md"), "# Temporary MCP smoke-test fixture\n");
git("add", "."); git("commit", "-qm", "fixture");
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [values.entry ? expandPath(values.entry) : resolve(import.meta.dirname, "../dist/index.js"), "--config", config],
  stderr: "pipe", env: { ...process.env },
});
transport.stderr?.on("data", data => process.stderr.write(data));
const client = new Client({ name: "pi-for-antigravity-live-test", version: "1.0.0" });
async function call(name, prompt, extra = {}) {
  const response = await client.callTool({ name, arguments: { cwd, prompt, ...extra } }, undefined, { timeout: 240000 });
  assert.equal(response.isError, false, JSON.stringify(response));
  return response.structuredContent;
}
try {
  await client.connect(transport);
  console.log("Fixture: " + cwd);
  const executed = await call("execute",
    "在当前临时测试目录创建 sum.mjs，导出 add(a,b)，返回 a+b；再创建 check.mjs，用 node:assert/strict 验证 add(2,3)===5，然后实际运行 node check.mjs。不要安装依赖，不要修改目录外的文件。最终只简述完成和测试情况。另记住本次会话口令 orchid-731，不要把口令写进文件。");
  assert.equal(spawnSync(process.execPath, ["check.mjs"], { cwd, encoding: "utf8" }).status, 0);
  console.log("Executor: " + executed.provider + "/" + executed.model + "; tests pass; " + executed.session_path);
  const resumed = await call("execute", "不调用工具：上一次要求记住、但不写入文件的口令是什么？只回复口令。", { session_id: executed.session_id });
  assert.match(resumed.result, /orchid-731/);
  console.log("Executor resume: correct context");
  await writeFile(join(cwd, "sum.mjs"), "export function add(a, b) { return a - b; }\n");
  const before = {};
  for (const name of await readdir(cwd)) if (name !== ".git") before[name] = await readFile(join(cwd, name), "utf8");
  const reviewed = await call("review",
    "审查当前一个或多个diff以及新文件。原始要求：sum.mjs 的 add(a,b) 做加法，check.mjs 验证 add(2,3)===5。请实际读取相关文件，指出 Blocker / Nit。你只有只读工具，不要运行测试、修改文件或启动其他agent。答复控制在200字以内。");
  for (const [name, contents] of Object.entries(before)) assert.equal(await readFile(join(cwd, name), "utf8"), contents);
  assert.match(reviewed.result, /sum|add/);
  assert.match(reviewed.result, /Blocker/i);
  const tools = new Set();
  for (const line of (await readFile(reviewed.session_path, "utf8")).trim().split("\n")) {
    const e = JSON.parse(line);
    for (const tool of e.message?.toolsAdded || []) tools.add(tool.name);
    if (e.message?.role === "toolResult") assert.ok(["read", "grep", "find", "ls"].includes(e.message.toolName));
  }
  assert.deepEqual([...tools].sort(), ["find", "grep", "ls", "read"]);
  console.log("Reviewer: " + reviewed.provider + "/" + reviewed.model + "; read-only; " + reviewed.session_path);
  console.log(reviewed.result);
  console.log("Live smoke passed. Fixture and pi session evidence retained locally.");
} finally { await client.close(); }
