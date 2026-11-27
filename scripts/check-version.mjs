import { readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

export async function checkVersion(root, tag) {
  const json = async path => JSON.parse(await readFile(join(root, path), "utf8"));
  const pkg = await json("package.json");
  const lock = await json("package-lock.json");
  const plugin = await json("integrations/antigravity/plugin.json");
  const server = await readFile(join(root, "src/server.ts"), "utf8");
  const version = pkg.version;
  if (!/^\d+\.\d+\.\d+(?:-(?:alpha|beta|rc)\.[1-9]\d*)?$/.test(version)) {
    throw new Error("Expected x.y.z or x.y.z-alpha/beta/rc.N version");
  }
  const versions = {
    "package-lock.json": lock.version,
    "package-lock.json root": lock.packages?.[""]?.version,
    "plugin.json": plugin.version,
    "MCP server": server.match(/new McpServer\(\{ name: "pi-agents-mcp", version: "([^"]+)"/)?.[1],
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
