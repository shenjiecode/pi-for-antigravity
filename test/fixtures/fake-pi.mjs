#!/usr/bin/env node
import { readFile, writeFile, mkdir, appendFile, rename } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";

const args = process.argv.slice(2);
if (args.includes("--version")) { console.log("1.5.2-fake"); process.exit(0); }
const value = key => { const at = args.indexOf(key); return at >= 0 ? args[at + 1] : undefined; };
const provider = value("--provider") ?? "default-provider";
const model = value("--model") ?? "default-model";
const thinking = value("--thinking") ?? "default";
let input = "";
for await (const chunk of process.stdin) input += chunk;
const task = JSON.parse(input.split("\n")[0]);
const directory = value("--session-dir");
const id = value("--session-id");
await mkdir(directory, { recursive: true });
const file = join(directory, "fake_" + id + ".jsonl");
let previous = "";
try { previous = await readFile(file, "utf8"); } catch {}
const entry = value => appendFile(file, JSON.stringify(value) + "\n");
if (!previous) await entry({ type: "session", version: 3, id, cwd: process.cwd() });
await entry({ type: "model_change", provider, modelId: model });
await entry({ type: "thinking_level_change", thinkingLevel: thinking === "medium" ? "high" : thinking });
await entry({ type: "message", id: randomUUID(), message: { role: "user", content: input } });
if (task.mode === "hang") {
  const child = spawn(process.execPath, ["-e", "process.on('SIGTERM',()=>{});setInterval(()=>{},1000)"], { detached: true, stdio: "ignore", windowsHide: true });
  process.on("SIGTERM", () => {});
  // Readers use file existence as readiness; publish only complete JSON.
  const pids = join(process.cwd(), "pids.json");
  await writeFile(pids + ".tmp", JSON.stringify({ parent: process.pid, child: child.pid }));
  await rename(pids + ".tmp", pids);
  setInterval(() => {}, 1000);
  await new Promise(() => {});
}
if (task.mode === "peer") {
  await writeFile(join(process.cwd(), task.marker), "ready");
  const until = Date.now() + 3000;
  while (true) {
    try { await readFile(join(process.cwd(), task.peer)); break; } catch {}
    if (Date.now() > until) { console.error("Peer did not run concurrently"); process.exit(2); }
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
if (task.mode === "delay") await new Promise(resolve => setTimeout(resolve, 500));
const stepsUsage = [
  { input: 100, output: 20, cacheRead: 10, cacheWrite: 5, totalTokens: 135 },
  { input: 200, output: 40, cacheRead: 20, cacheWrite: 10, totalTokens: 270 },
  { input: 300, output: 60, cacheRead: 30, cacheWrite: 15, totalTokens: 405 },
];
if (task.mode === "steps") {
  const stepPath = join(process.cwd(), "src/app.ts");
  await entry({ type: "message", id: randomUUID(), message: { role: "assistant", provider, model, usage: stepsUsage[0], content: [{ type: "thinking", thinking: "DO_NOT_LEAK_THINKING" }, { type: "toolCall", id: "c1", name: "read", arguments: { path: stepPath, offset: 10 } }], stopReason: "toolUse" } });
  await new Promise(resolve => setTimeout(resolve, 60));
  await entry({ type: "message", id: randomUUID(), message: { role: "toolResult", toolCallId: "c1", toolName: "read", content: [{ type: "text", text: "ok" }], isError: false } });
  await entry({ type: "message", id: randomUUID(), message: { role: "assistant", provider, model, usage: stepsUsage[1], content: [{ type: "toolCall", id: "c2", name: "edit", arguments: { path: stepPath } }, { type: "toolCall", id: "c3", name: "bash", arguments: { command: "npm test\necho done" } }], stopReason: "toolUse" } });
  await new Promise(resolve => setTimeout(resolve, 60));
  await entry({ type: "message", id: randomUUID(), message: { role: "toolResult", toolCallId: "c3", toolName: "bash", content: [{ type: "text", text: "1 test failed\nAssertionError" }], isError: true } });
}
if (task.mode === "empty") process.exit(0);
if (task.mode === "chatter") { console.log("startup log, not an assistant answer"); process.exit(0); }
let text = task.mode === "long" ? "x".repeat(50000) : JSON.stringify({
  cwd: process.cwd(), args, input, inheritedSession: process.env.PI_SESSION_ID || null,
  previous, remembered: previous.includes("remember-42"),
});
if (task.mode === "fail") { console.error("intentional failure"); text = "partial answer"; }
const stopReason = task.mode === "fail" ? "error" : task.mode === "length" ? "length" : "stop";
const finalUsage = task.usage ?? (task.mode === "steps" ? stepsUsage[2] : undefined);
await entry({ type: "message", id: randomUUID(), message: { role: "assistant", provider, model, ...(finalUsage ? { usage: finalUsage } : {}), content: [{ type: "thinking", thinking: "DO_NOT_LEAK_THINKING" }, { type: "text", text }], stopReason } });
process.stdout.write(text + "\n");
process.exitCode = task.mode === "fail" ? 1 : 0;
