import { build } from "esbuild";
import { access, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
import { checkVersion } from "./check-version.mjs";

export const root = resolve(import.meta.dirname, "..");

async function copyIfExists(src, dst) {
  try {
    await access(src);
    await cp(src, dst);
  } catch {
    // Optional asset not present.
  }
}

export async function buildPlugin(output = join(root, "build", "antigravity")) {
  await checkVersion(root);
  await rm(output, { recursive: true, force: true });
  await mkdir(output, { recursive: true });
  for (const item of ["plugin.json", "assets", "rules", "config.example.json", "LICENSE"]) {
    await cp(join(root, item), join(output, item), { recursive: true });
  }
  for (const doc of ["README.md", "zh.md"]) {
    const raw = await readFile(join(root, doc), "utf8");
    const cleaned = raw.replace(/[ \t]*<!-- badges:start -->[\s\S]*?<!-- badges:end -->[ \t]*\r?\n?/g, "");
    await writeFile(join(output, doc), cleaned);
  }
  const mcp = JSON.parse(await readFile(join(root, "mcp_config.json"), "utf8"));
  mcp.mcpServers.pi.command = "node";
  mcp.mcpServers.pi.args = ["$" + "{PLUGIN_ROOT}/server.mjs"];
  delete mcp.mcpServers.pi.cwd;
  await writeFile(join(output, "mcp_config.json"), JSON.stringify(mcp, null, 2) + "\n");
  await build({
    entryPoints: [join(root, "src", "index.ts")],
    outfile: join(output, "server.mjs"),
    bundle: true,
    platform: "node",
    format: "esm",
    target: "node22",
    banner: {
      js: 'import { createRequire as __pfaCreateRequire } from "node:module"; const require = __pfaCreateRequire(import.meta.url);',
    },
    legalComments: "inline",
    logLevel: "warning",
  });
  await copyIfExists(
    join(root, "node_modules", "@silvia-odwyer", "photon-node", "photon_rs_bg.wasm"),
    join(output, "photon_rs_bg.wasm"),
  );
  await build({
    entryPoints: [join(root, "src", "install-cli.ts")],
    outfile: join(output, "install.cjs"),
    bundle: true,
    platform: "node",
    format: "cjs",
    target: "node22",
    legalComments: "inline",
    logLevel: "warning",
  });
  const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8"));
  const notices = [];
  for (const path of Object.keys(lock.packages || {}).filter(p => p.startsWith("node_modules/"))) {
    const pkg = lock.packages[path];
    if (pkg.dev || pkg.optional) continue;
    let found = false;
    for (const name of ["LICENSE", "LICENSE.md", "LICENSE.txt", "license", "license.md"]) {
      try { notices.push("=== " + path + " (" + pkg.version + ") ===\n" + await readFile(join(root, path, name), "utf8")); found = true; break; }
      catch { /* Try next standard license filename. */ }
    }
    if (!found && pkg.license) {
      notices.push("=== " + path + " (" + pkg.version + ") ===\nLicense: " + pkg.license);
    }
  }
  await writeFile(join(output, "THIRD_PARTY_NOTICES.txt"), notices.join("\n\n"));
  return output;
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  console.log(await buildPlugin());
}
