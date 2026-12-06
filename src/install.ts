import { cp, mkdir, mkdtemp, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { listConfiguredAuth } from "./auth.js";
import { defaultConfigPath, expandPath, loadConfig, loadConfigOrDefault } from "./config.js";
import { supportsSystemCaFlag } from "./tls.js";

const pluginName = "pi-for-antigravity";
const LOCK_ERROR_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const RENAME_FALLBACK_CODES = new Set(["EPERM", "EACCES", "EBUSY", "EXDEV"]);
const RETRY_DELAYS_MS = [50, 100, 200, 400, 800];
const LEGACY_OBSOLETE_FILES = ["server.cjs"];

export interface InstallFsOps {
  rename?: typeof rename;
  cp?: typeof cp;
  rm?: typeof rm;
  sleep?: (ms: number) => Promise<void>;
}

function errorCode(error: unknown): string | undefined {
  return typeof error === "object" && error !== null && "code" in error
    ? String((error as { code?: unknown }).code)
    : undefined;
}

async function retryOnLock<T>(
  op: () => Promise<T>,
  sleep: (ms: number) => Promise<void>,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await op();
    } catch (error) {
      const code = errorCode(error);
      if (!code || !LOCK_ERROR_CODES.has(code) || attempt >= RETRY_DELAYS_MS.length) {
        throw error;
      }
      await sleep(RETRY_DELAYS_MS[attempt++]!);
    }
  }
}

function formatLockedInstallError(target: string, error: unknown): Error {
  const code = errorCode(error);
  const detail = error instanceof Error ? error.message : String(error);
  return new Error(
    `Could not install plugin into ${target} (${code || "locked"}: ${detail}). ` +
    `Another process (such as Antigravity App or antivirus real-time scanning) is holding a file lock. ` +
    `Close Antigravity App and any running pfa/node processes, then run "pfa install" again.`,
  );
}

export function pluginDirectory(): string { return join(homedir(), ".gemini", "config", "plugins", pluginName); }
async function installedConfig(directory: string): Promise<string | undefined> {
  try { await stat(directory); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return; throw error; }
  let manifest;
  try { manifest = JSON.parse(await readFile(join(directory, "plugin.json"), "utf8")); }
  catch { throw new Error("Refusing to replace an unrelated directory: " + directory); }
  if (manifest.name !== pluginName) throw new Error("Refusing to replace another plugin: " + directory);
  const mcp = JSON.parse(await readFile(join(directory, "mcp_config.json"), "utf8"));
  const args: string[] = mcp.mcpServers?.pi?.args || [];
  const at = args.indexOf("--config");
  return at >= 0 ? args[at + 1] : undefined;
}
export async function installPlugin(
  source: string,
  target = pluginDirectory(),
  options: { config?: string; previous?: string; systemCa?: boolean; fsOps?: InstallFsOps } = {},
) {
  source = await realpath(source);
  target = resolve(target);
  const manifest = JSON.parse(await readFile(join(source, "plugin.json"), "utf8"));
  if (manifest.name !== pluginName) throw new Error("Not a Pi for Antigravity plugin bundle: " + source);
  for (const file of ["server.mjs", "mcp_config.json", "config.example.json", "rules/pi-delegation.md"]) {
    if (!(await stat(join(source, file))).isFile()) throw new Error("Incomplete plugin bundle: " + file);
  }
  const previous = await installedConfig(target);
  const remembered = options.previous ? await installedConfig(options.previous) : previous;
  const config = options.config ? expandPath(options.config) : remembered;
  if (config) await loadConfig(config);
  const useSystemCa = options.systemCa !== false && supportsSystemCaFlag();
  const fsRename = options.fsOps?.rename ?? rename;
  const fsCp = options.fsOps?.cp ?? cp;
  const fsRm = options.fsOps?.rm ?? rm;
  const sleep = options.fsOps?.sleep ?? (ms => delay(ms));
  await mkdir(dirname(target), { recursive: true });
  const stage = await mkdtemp(join(dirname(target), ".pi-for-antigravity-install-"));
  const backup = target + ".backup-" + randomUUID();
  let moved = false;
  let inPlaceFallback = false;
  try {
    await cp(source, stage, { recursive: true });
    const mcpPath = join(stage, "mcp_config.json");
    const mcp = JSON.parse(await readFile(mcpPath, "utf8"));
    mcp.mcpServers.pi.command = process.execPath;
    mcp.mcpServers.pi.args = [
      ...(useSystemCa ? ["--use-system-ca"] : []),
      "$" + "{PLUGIN_ROOT}/server.mjs",
      ...(config ? ["--config", config] : []),
    ];
    await writeFile(mcpPath, JSON.stringify(mcp, null, 2) + "\n");
    try {
      await retryOnLock(() => fsRename(target, backup), sleep);
      moved = true;
    } catch (error) {
      const code = errorCode(error);
      if (code === "ENOENT") {
        // Fresh install: target does not exist yet.
      } else if (code && RENAME_FALLBACK_CODES.has(code)) {
        // On Windows, Antigravity or antivirus watching the plugins directory can reject
        // directory MoveFileEx with EPERM/EACCES/EBUSY even when in-place file copies succeed.
        inPlaceFallback = true;
      } else {
        throw error;
      }
    }
    if (!inPlaceFallback) {
      try {
        await retryOnLock(() => fsRename(stage, target), sleep);
      } catch (error) {
        const code = errorCode(error);
        if (code && RENAME_FALLBACK_CODES.has(code)) {
          inPlaceFallback = true;
        } else {
          if (moved) {
            await retryOnLock(() => fsRename(backup, target), sleep).catch(() => {});
          }
          throw error;
        }
      }
    }
    if (inPlaceFallback) {
      try {
        await mkdir(target, { recursive: true });
        await retryOnLock(() => fsCp(stage, target, { recursive: true, force: true }), sleep);
        for (const obsolete of LEGACY_OBSOLETE_FILES) {
          await fsRm(join(target, obsolete), { force: true }).catch(() => {});
        }
      } catch (error) {
        if (moved) {
          await fsRm(target, { recursive: true, force: true }).catch(() => {});
          await retryOnLock(() => fsRename(backup, target), sleep).catch(() => {});
        }
        const code = errorCode(error);
        if (code && LOCK_ERROR_CODES.has(code)) {
          throw formatLockedInstallError(target, error);
        }
        throw error;
      }
    }
    if (moved) {
      await fsRm(backup, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }).catch(error =>
        console.warn("Could not remove old backup " + backup + ": " + (error instanceof Error ? error.message : String(error))));
    }
  } finally {
    await fsRm(stage, { recursive: true, force: true, maxRetries: 6, retryDelay: 100 }).catch(error =>
      console.warn("Could not remove staging directory " + stage + ": " + (error instanceof Error ? error.message : String(error))));
  }
  return { target, config };
}
export async function reportInstallation(result: { target: string; config?: string }): Promise<void> {
  const effectiveConfigPath = result.config || defaultConfigPath();
  console.log("Installed: " + result.target);
  console.log("Config: " + effectiveConfigPath + (result.config ? "" : " (auto-created on first MCP start or pfa setup)"));
  try {
    const config = await loadConfigOrDefault(effectiveConfigPath);
    const creds = await listConfiguredAuth(config.agentDir);
    if (creds.length > 0) {
      console.log("Managed Pi auth: ready (" + creds.map(c => `${c.provider} via ${c.source}`).join(", ") + ")");
    } else {
      console.log('Managed Pi auth: not configured yet. Run "pfa setup" (or set a provider API key env var) before first use.');
    }
  } catch (error) {
    console.warn("Config check warning: " + (error instanceof Error ? error.message : String(error)));
  }
  console.log("Restart Antigravity App or start a new agy conversation to use the plugin.");
}
