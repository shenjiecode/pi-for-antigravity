import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { installPlugin, reportInstallation } from "./install.js";

async function main() {
  const { values } = parseArgs({ options: {
    target: { type: "string" }, config: { type: "string" }, help: { type: "boolean", short: "h" },
  }, strict: true, allowPositionals: false });
  if (values.help) {
    console.log("node install.cjs [--target /path/to/plugin] [--config /path/to/existing-config.json]\n\nInstalls the plugin for Antigravity App / CLI.");
    return;
  }
  const result = await installPlugin(dirname(resolve(process.argv[1]!)), values.target, { config: values.config });
  await reportInstallation(result);
}
main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = 1; });
