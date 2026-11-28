import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { checkVersion } from "../scripts/check-version.mjs";

const root = resolve(import.meta.dirname, "..");
async function fixture(t, version = "0.2.0") {
  const dir = await mkdtemp(join(tmpdir(), "pi-release-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await mkdir(join(dir, "src"));
  await writeFile(join(dir, "package.json"), JSON.stringify({ version }));
  await writeFile(join(dir, "package-lock.json"), JSON.stringify({ version, packages: { "": { version } } }));
  await writeFile(join(dir, "plugin.json"), JSON.stringify({ version }));
  await writeFile(join(dir, "mcp_config.json"), JSON.stringify({ mcpServers: { pi: { command: "npx", args: ["-y", `pi-for-antigravity@${version}`] } } }));
  await writeFile(join(dir, "src/version.ts"), `export const VERSION = "${version}";\n`);
  return dir;
}
test("repository release versions agree", async () => {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  assert.equal(await checkVersion(root, `v${pkg.version}`), pkg.version);
});
test("release check accepts prereleases and rejects wrong tags", async t => {
  const dir = await fixture(t, "0.2.0-rc.1");
  assert.equal(await checkVersion(dir, "v0.2.0-rc.1"), "0.2.0-rc.1");
  await assert.rejects(checkVersion(dir, "v0.2.0"), /Tag must be/);
});
for (const file of ["package-lock.json", "plugin.json", "mcp_config.json", "src/version.ts"]) {
  test(`release check rejects version drift in ${file}`, async t => {
    const dir = await fixture(t);
    await writeFile(join(dir, file), (await readFile(join(dir, file), "utf8")).replaceAll("0.2.0", "0.1.0"));
    await assert.rejects(checkVersion(dir), /expected 0.2.0/);
  });
}
test("release check rejects invalid version strings", async t => {
  const dir = await fixture(t, "latest");
  await assert.rejects(checkVersion(dir), /Expected x.y.z/);
});
