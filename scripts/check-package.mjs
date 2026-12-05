// Verify npm's actual published file list without creating a tarball, compatible with npm <=11 and npm 12.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export async function runPackageCheck(root = fileURLToPath(new URL("../", import.meta.url))) {
  const npmExec = process.env.npm_execpath;
  const cmd = npmExec ? process.execPath : (process.platform === "win32" ? "npm.cmd" : "npm");
  const args = npmExec
    ? [npmExec, "pack", "--dry-run", "--json", "--ignore-scripts"]
    : ["pack", "--dry-run", "--json", "--ignore-scripts"];
  const result = spawnSync(cmd, args, { cwd: root, encoding: "utf8", windowsHide: true });
  if (result.error) throw result.error;
  assert.equal(result.status, 0, result.stderr || "npm pack --dry-run failed");

  const manifest = JSON.parse(await readFile(path.join(root, "package.json"), "utf8"));
  const output = JSON.parse(result.stdout);
  // npm <=11 returns an array; npm 12 keys results by package name.
  const pack = Array.isArray(output)
    ? output.find(entry => entry.name === manifest.name)
    : output?.[manifest.name];
  assert(pack && Array.isArray(pack.files), `Missing npm pack file list for ${manifest.name}`);
  const files = new Set(pack.files.map(file => file.path));

  const srcFiles = (await readdir(path.join(root, "src"))).filter(name => name.endsWith(".ts"));
  const expectedDist = srcFiles.map(name => `dist/${name.replace(/\.ts$/, ".js")}`);

  const required = [
    "package.json",
    "LICENSE",
    "README.md",
    "zh.md",
    "config.example.json",
    "skills/pi-delegation/SKILL.md",
    "build/antigravity/plugin.json",
    "build/antigravity/mcp_config.json",
    "build/antigravity/config.example.json",
    "build/antigravity/server.mjs",
    "build/antigravity/install.cjs",
    "build/antigravity/photon_rs_bg.wasm",
    "build/antigravity/rules/pi-delegation.md",
    "build/antigravity/assets/logo.png",
    "build/antigravity/THIRD_PARTY_NOTICES.txt",
    ...expectedDist,
  ];
  for (const file of required) {
    assert(files.has(file), `Missing published file: ${file}`);
  }
  assert.equal(manifest.bin?.pfa, "dist/index.js", "package.json bin.pfa must point to dist/index.js");
  assert.equal(manifest.bin?.["pi-for-antigravity"], "dist/index.js", "package.json bin.pi-for-antigravity must point to dist/index.js");

  for (const file of files) {
    assert(!/^(?:test|scripts|node_modules|\.github)\//.test(file), `Unexpected published file: ${file}`);
    assert(!/(?:^|\/)(?:\.env(?:\.|$)|auth\.json|models\.json|config\.json)|\.(?:log|tgz|zip|sha256)$/.test(file), `Unexpected local/secret artifact: ${file}`);
    assert(!file.startsWith("build/antigravity/skills/"), `Bundled Antigravity plugin must not duplicate skills/: ${file}`);
  }
  return files.size;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const count = await runPackageCheck();
  console.log(`Package contents verified: ${count} files (dist, Antigravity bundle, fallback skill, zero leaked artifacts).`);
}
