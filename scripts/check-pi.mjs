// No model credentials or model calls. Exercise a real installed pi CLI.
import assert from "node:assert/strict";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { resolvePiLaunch } from "../dist/pi-launch.js";

const command = process.argv[2] || join(resolve(import.meta.dirname, ".."), "build", "pi-runtime", "node_modules", ".bin", process.platform === "win32" ? "pi.cmd" : "pi");
const launch = await resolvePiLaunch(command);
for (const args of [
  ["--version"],
  ["--no-extensions", "--no-mcp", "--no-approve", "--no-skills", "--no-prompt-templates", "--no-themes", "--help"],
]) {
  const result = spawnSync(launch.command, [...launch.args, ...args], {
    encoding: "utf8", timeout: 30000, windowsHide: true, env: { ...process.env, PI_OFFLINE: "1" },
  });
  assert.equal(result.status, 0, result.error?.message || result.stderr);
  if (args[0] === "--version") {
    assert.match(result.stdout, /1\.5\.2/);
    console.log("Real pi version: " + result.stdout.trim());
  } else assert.match(result.stdout, /--session-dir/);
}
console.log("Resolved invocation: " + JSON.stringify(launch));
console.log("Real installed pi CLI smoke passed; no model was called.");
