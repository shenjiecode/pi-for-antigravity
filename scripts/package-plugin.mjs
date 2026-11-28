import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHash } from "node:crypto";
import { zipSync } from "fflate";
import { buildPlugin, root } from "./build-plugin.mjs";

export async function packagePlugin(source, output) {
  const files = {};
  async function visit(directory, prefix) {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      const name = prefix + "/" + entry.name;
      if (entry.isDirectory()) await visit(path, name);
      else if (entry.isFile()) files[name] = new Uint8Array(await readFile(path));
      else throw new Error("Unexpected non-regular file in plugin bundle: " + path);
    }
  }
  await visit(source, "pi-for-antigravity");
  const bytes = zipSync(files, { level: 6 });
  await writeFile(output, bytes);
  const checksum = createHash("sha256").update(bytes).digest("hex");
  await writeFile(output + ".sha256", checksum + "  " + output.split(/[\\/]/).at(-1) + "\n");
  return output;
}
if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  console.log(await packagePlugin(await buildPlugin(), join(root, "build", "pi-for-antigravity-" + pkg.version + ".zip")));
}
