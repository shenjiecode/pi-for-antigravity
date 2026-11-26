import { parseArgs } from "node:util";
import { buildPlugin } from "./build-plugin.mjs";
import { installPlugin, reportInstallation } from "../dist/install.js";

const { values } = parseArgs({ options: { target: { type: "string" }, config: { type: "string" } }, strict: true });
try {
  await reportInstallation(await installPlugin(await buildPlugin(), values.target, { config: values.config }));
} catch (error) { console.error(error.message); process.exitCode = 1; }
