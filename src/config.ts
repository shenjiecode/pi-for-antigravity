import { access, link, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, posix, resolve, win32 } from "node:path";
import { z } from "zod";

export const thinkingSchema = z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const roleSchema = z.object({
  provider: z.string().trim().min(1),
  model: z.string().trim().min(1),
  thinking: thinkingSchema,
  prompt: z.string().default(""),
});
export const configSchema = z.object({
  pi: z.object({ command: z.string().min(1).default("pi"), agentDir: z.string().min(1).optional() }).default({ command: "pi" }),
  stateDir: z.string().min(1).optional(),
  roles: z.object({
    executor: roleSchema,
    reviewer: z.union([
      z.object({ enabled: z.literal(false) }),
      roleSchema.extend({ enabled: z.literal(true).default(true) }),
    ]).default({ enabled: false }),
  }),
});
export type RoleConfig = z.infer<typeof roleSchema>;
export type Config = z.infer<typeof configSchema> & { stateDir: string };

export function expandPath(value: string, base = process.cwd()): string {
  const expanded = value === "~" ? homedir() : /^~[\\/]/.test(value) ? join(homedir(), value.slice(2)) : value;
  return isAbsolute(expanded) ? expanded : resolve(base, expanded);
}
export function standalonePaths(platform = process.platform, env = process.env, home = homedir()) {
  const path = platform === "win32" ? win32 : posix;
  if (platform === "win32") {
    return {
      config: path.join(env.XDG_CONFIG_HOME || env.APPDATA || path.join(home, "AppData", "Roaming"), "pi-agents-mcp", "config.json"),
      state: path.join(env.XDG_STATE_HOME || env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "pi-agents-mcp"),
    };
  }
  return {
    config: path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), "pi-agents-mcp", "config.json"),
    state: path.join(env.XDG_STATE_HOME || path.join(home, ".local", "state"), "pi-agents-mcp"),
  };
}
export function defaultConfigPath(): string {
  if (process.env.PI_AGENTS_CONFIG) return expandPath(process.env.PI_AGENTS_CONFIG);
  if (process.env.PLUGIN_DATA) return join(expandPath(process.env.PLUGIN_DATA), "config.json");
  return standalonePaths().config;
}
export async function loadConfig(path: string): Promise<Config> {
  let raw: string;
  try { raw = await readFile(path, "utf8"); }
  catch { throw new Error("Cannot read config: " + path + ". Create it from config.example.json or examples/config.json."); }
  const parsed = configSchema.parse(JSON.parse(raw.replace(/^\uFEFF/, "")));
  const resolved = resolve(path);
  const base = dirname(resolved);
  if (parsed.pi.command.includes("/") || parsed.pi.command.includes("\\")) parsed.pi.command = expandPath(parsed.pi.command, base);
  if (parsed.pi.agentDir) parsed.pi.agentDir = expandPath(parsed.pi.agentDir, base);
  const pluginDefault = process.env.PLUGIN_DATA && resolved === resolve(join(expandPath(process.env.PLUGIN_DATA), "config.json"));
  const stateDir = parsed.stateDir ? expandPath(parsed.stateDir, base) : pluginDefault ? join(base, "state") : standalonePaths().state;
  return { ...parsed, stateDir };
}
async function exists(path: string): Promise<boolean> {
  try { await access(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}

export async function prepareConfig(explicit?: string): Promise<string> {
  const path = explicit ? expandPath(explicit) : defaultConfigPath();
  if (explicit || process.env.PI_AGENTS_CONFIG || !process.env.PLUGIN_DATA) return path;
  if (await exists(path)) return path;
  const root = process.env.PLUGIN_ROOT;
  if (!root) throw new Error("PLUGIN_ROOT is needed to initialize plugin config at " + path);
  const example = configSchema.parse(JSON.parse(await readFile(join(root, "config.example.json"), "utf8")));
  const value = { ...example, stateDir: "./state" };
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), ".config-" + randomUUID() + ".tmp");
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    try { await link(temporary, path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return path; throw error; }
  } finally { await rm(temporary, { force: true }); }
  console.error("[pi-agents-mcp] Initialized config: " + path);
  return path;
}
