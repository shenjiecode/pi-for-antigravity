// Guard source module boundaries, Pi SDK isolation, and runtime acyclicity.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const PI_SDK_RE = /^@(?:mariozechner|earendil-works)\/pi-/;
const ALLOWED_PI_RUNTIME_IMPORTERS = new Set(["src/runtime.ts"]);
const ALLOWED_PI_TYPE_IMPORTERS = new Set(["src/runtime.ts", "src/progress.ts"]);

// Explicit module boundary rules:
// - MCP server must never import auth/setup modules (configuration stays out of MCP).
// - Installer modules must stay lightweight and never pull in Pi SDK, runner, or MCP server.
const FORBIDDEN_EDGES = new Map([
  ["src/server.ts", new Set(["src/auth.ts", "src/setup-cli.ts", "src/install.ts"])],
  ["src/install.ts", new Set(["src/runtime.ts", "src/runner.ts", "src/server.ts", "src/setup-cli.ts"])],
  ["src/install-cli.ts", new Set(["src/runtime.ts", "src/runner.ts", "src/server.ts", "src/setup-cli.ts"])],
  ["src/config.ts", new Set(["src/runtime.ts", "src/runner.ts", "src/server.ts", "src/auth.ts"])],
  ["src/auth.ts", new Set(["src/runtime.ts", "src/runner.ts", "src/server.ts"])],
]);

/** Strip JS/TS comments while preserving quoted strings so regex matching never sees commented imports. */
function stripComments(source) {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "'" || ch === '"' || ch === "`") {
      const quote = ch;
      out += ch;
      i += 1;
      while (i < n) {
        const c = source[i];
        out += c;
        i += 1;
        if (c === "\\" && i < n) {
          out += source[i];
          i += 1;
          continue;
        }
        if (c === quote) break;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      i += 2;
      while (i < n && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) i += 1;
      i += 2;
      out += " ";
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

function isAllTypeBindings(clause) {
  const trimmed = clause.trim();
  if (/^type\b/.test(trimmed)) return true;
  const named = trimmed.match(/^\{([\s\S]*)\}$/);
  if (!named) return false;
  const items = named[1].split(",").map(s => s.trim()).filter(Boolean);
  return items.length > 0 && items.every(item => /^type\s+/.test(item));
}

function extractSpecifiers(content) {
  const cleaned = stripComments(content);
  const specifiers = [];
  // Static `import ... from "..."` and `export ... from "..."`
  const staticRe = /(?:^|[\n;])\s*(import|export)\s+([\s\S]*?)\s+from\s+["']([^"']+)["']/g;
  for (const match of cleaned.matchAll(staticRe)) {
    specifiers.push({ name: match[3], typeOnly: isAllTypeBindings(match[2]) });
  }
  // Side-effect `import "..."`
  const sideEffectRe = /(?:^|[\n;])\s*import\s+["']([^"']+)["']/g;
  for (const match of cleaned.matchAll(sideEffectRe)) {
    specifiers.push({ name: match[1], typeOnly: false });
  }
  // Dynamic `import("...")`
  const dynamicRe = /\bimport\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const match of cleaned.matchAll(dynamicRe)) {
    specifiers.push({ name: match[1], typeOnly: false });
  }
  return specifiers;
}

export function checkArchitecture(sources) {
  const errors = [];
  const graph = new Map();

  for (const [file, content] of sources) {
    const edges = [];
    graph.set(file, edges);

    for (const { name, typeOnly } of extractSpecifiers(content)) {
      if (PI_SDK_RE.test(name)) {
        if (typeOnly) {
          if (!ALLOWED_PI_TYPE_IMPORTERS.has(file)) {
            errors.push(`${file}: Pi SDK type import is only allowed in ${[...ALLOWED_PI_TYPE_IMPORTERS].join(", ")}: ${name}`);
          }
        } else if (!ALLOWED_PI_RUNTIME_IMPORTERS.has(file)) {
          errors.push(`${file}: Pi SDK runtime import is only allowed in ${[...ALLOWED_PI_RUNTIME_IMPORTERS].join(", ")}: ${name}`);
        }
      }
      if (name.startsWith(".")) {
        if (!name.endsWith(".js")) {
          errors.push(`${file}: relative imports must use .js extension: ${name}`);
        }
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), name)).replace(/\.js$/, ".ts");
        if (!sources.has(target)) {
          errors.push(`${file}: missing or out-of-source relative import: ${name}`);
        } else {
          if (FORBIDDEN_EDGES.get(file)?.has(target)) {
            errors.push(`${file}: forbidden dependency on ${target}`);
          }
          if (!typeOnly) edges.push(target);
        }
      }
    }
  }

  const visited = new Set();
  const active = new Set();
  function visit(file, trail) {
    if (active.has(file)) {
      errors.push(`Runtime dependency cycle: ${[...trail, file].join(" -> ")}`);
      return;
    }
    if (visited.has(file)) return;
    visited.add(file);
    active.add(file);
    for (const target of graph.get(file) ?? []) visit(target, [...trail, file]);
    active.delete(file);
  }
  for (const file of graph.keys()) visit(file, []);
  return errors;
}

export async function runArchitectureCheck(root = fileURLToPath(new URL("../", import.meta.url))) {
  const sources = new Map();
  async function collect(directory) {
    for (const entry of await readdir(path.join(root, directory), { withFileTypes: true })) {
      const name = `${directory}/${entry.name}`;
      if (entry.isDirectory()) await collect(name);
      else if (name.endsWith(".ts")) sources.set(name, await readFile(path.join(root, name), "utf8"));
    }
  }
  await collect("src");
  const errors = checkArchitecture(sources);
  if (errors.length) throw new Error(errors.join("\n"));
  return sources.size;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const count = await runArchitectureCheck();
  console.log(`Architecture verified: ${count} source files, strict SDK/MCP/installer boundaries, no runtime cycles.`);
}
