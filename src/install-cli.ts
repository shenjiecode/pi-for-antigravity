import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { installPlugin, reportInstallation } from "./install.js";

async function main() {
  const { values } = parseArgs({ options: {
    target: { type: "string" }, config: { type: "string" }, help: { type: "boolean", short: "h" },
  }, strict: true, allowPositionals: false });
  if (values.help) {
    console.log("node install.cjs [--target /path/to/plugin] [--config /path/to/existing-config.json]\n\nInstalls the bundled MCP and rule for Antigravity App / CLI. No agy CLI or npm install is needed.\nDefault config: host-provided PLUGIN_DATA/config.json. Updates preserve existing personal config.");
    return;
  }
  const result = await installPlugin(dirname(resolve(process.argv[1]!)), values.target, { config: values.config });
  await reportInstallation(result);
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
