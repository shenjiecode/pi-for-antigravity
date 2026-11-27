import { readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

export async function checkVersion(root, tag) {
  const json = async path => JSON.parse(await readFile(join(root, path), "utf8"));
  const pkg = await json("package.json");
  const lock = await json("package-lock.json");
  const plugin = await json("plugin.json");
  const mcp = await json("mcp_config.json");
  const source = await readFile(join(root, "src/version.ts"), "utf8");
  const version = pkg.version;
  if (!/^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.[1-9]\d*)?$/.test(version)) {
    throw new Error("Expected x.y.z or x.y.z-alpha/beta/rc.N version");
  }
  const npxSpec = mcp.mcpServers?.pi?.args?.find(arg => typeof arg === "string" && arg.startsWith("pi-for-antigravity@"));
  const versions = {
    "package-lock.json": lock.version,
    "package-lock.json root": lock.packages?.[""]?.version,
    "plugin.json": plugin.version,
    "mcp_config.json": npxSpec?.slice("pi-for-antigravity@".length),
    "src/version.ts": source.match(/VERSION = "([^"]+)"/)?.[1],
  };
  for (const [name, actual] of Object.entries(versions)) {
    if (actual !== version) throw new Error(`${name}: expected ${version}, got ${actual}`);
  }
  if (tag !== undefined && tag !== `v${version}`) throw new Error(`Tag must be v${version}, got ${tag}`);
  return version;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  console.log("Version checked: " + await checkVersion(resolve(import.meta.dirname, ".."), process.argv[2]));
}
