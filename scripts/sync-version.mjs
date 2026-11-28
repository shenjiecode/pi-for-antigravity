import { readFile, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { checkVersion } from "./check-version.mjs";

const root = resolve(import.meta.dirname, "..");
const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
const version = pkg.version;

const pluginPath = join(root, "plugin.json");
const plugin = JSON.parse(await readFile(pluginPath, "utf8"));
plugin.version = version;
await writeFile(pluginPath, JSON.stringify(plugin, null, 2) + "\n");

const mcpPath = join(root, "mcp_config.json");
const mcp = JSON.parse(await readFile(mcpPath, "utf8"));
mcp.mcpServers.pi.args = mcp.mcpServers.pi.args.map(arg =>
  typeof arg === "string" && arg.startsWith("pi-for-antigravity@") ? `pi-for-antigravity@${version}` : arg
);
await writeFile(mcpPath, JSON.stringify(mcp, null, 2) + "\n");

await writeFile(join(root, "src/version.ts"), `export const VERSION = "${version}";\n`);
console.log("Synced version: " + await checkVersion(root));
