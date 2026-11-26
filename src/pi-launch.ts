import { access, readFile, realpath, stat } from "node:fs/promises";
import { constants } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, extname, join, resolve } from "node:path";

export interface Invocation { command: string; args: string[] }
const packageName = "@earendil-works/pi-coding-agent";
async function isFile(path: string): Promise<boolean> {
  try { return (await stat(path)).isFile(); } catch { return false; }
}
function envValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return Object.entries(env).find(([key]) => key.toLowerCase() === name.toLowerCase())?.[1];
}

// Resolve npm's Windows shim through its adjacent package metadata, not by
// executing/parsing a command string. Paths with spaces stay single argv items.
async function windowsPiEntry(shim: string): Promise<string> {
  if (/^pi\.(cmd|bat)$/i.test(basename(shim))) {
    // pi.dev managed installs publish this stable launcher beside pi.cmd.
    // It selects the active installed release itself; do not pin a version.
    const managed = join(dirname(shim), "pi-launcher.js");
    if (await isFile(managed)) return managed;
    for (const directory of [
      join(dirname(shim), "node_modules", packageName),
      join(dirname(shim), "..", packageName),
    ]) {
      try {
        const pkg = JSON.parse(await readFile(join(directory, "package.json"), "utf8"));
        const bin = typeof pkg.bin === "string" ? pkg.bin : pkg.bin?.pi;
        if (pkg.name !== packageName || typeof bin !== "string") continue;
        const entry = resolve(directory, bin);
        if (/\.(?:mjs|cjs|js)$/i.test(entry) && await isFile(entry)) return entry;
      } catch { /* Try the other standard npm layout. */ }
    }
  }
  throw new Error("Cannot resolve the installed pi JavaScript entry from " + shim +
    ". Set pi.command to the installed pi dist/cli.js (or a native executable). Shell wrappers are not executed.");
}

export async function resolvePiLaunch(command: string, env: NodeJS.ProcessEnv = process.env): Promise<Invocation> {
  let file = command;
  if (!/[\\/]/.test(command)) {
    const extensions = process.platform === "win32" && !extname(command) ? [".exe", ".com", ".cmd", ".bat"] : [""];
    const directories = (envValue(env, "PATH") || "").split(delimiter).filter(Boolean).map(d => d.replace(/^"|"$/g, ""));
    if (process.platform === "win32" && /^pi(?:\.cmd)?$/i.test(command)) {
      const agentDir = envValue(env, "PI_CODING_AGENT_DIR") || join(envValue(env, "USERPROFILE") || homedir(), ".pi", "agent");
      directories.push(join(agentDir, "bin"));
      const appData = envValue(env, "APPDATA");
      if (appData) directories.push(join(appData, "npm"));
      directories.push(dirname(process.execPath));
    }
    outer: for (const directory of directories) {
      for (const suffix of extensions) {
        const candidate = join(directory, command + suffix);
        try {
          await access(candidate, process.platform === "win32" ? constants.F_OK : constants.X_OK);
          if (!await isFile(candidate)) continue;
          file = candidate;
          break outer;
        } catch { /* Continue through PATH. */ }
      }
    }
  }
  // Symlinked POSIX npm bins and explicit .js entries also work without relying
  // on shebang support. Missing commands are left to spawn's normal ENOENT.
  if (/[\\/]/.test(file)) file = await realpath(file).catch(() => file);
  if (/\.(cmd|bat)$/i.test(file)) file = await windowsPiEntry(file);
  return /\.(mjs|cjs|js)$/i.test(file)
    ? { command: process.execPath, args: [file] }
    : { command: file, args: [] };
}
