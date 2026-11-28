import { access, link, mkdir, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, posix, resolve, win32 } from "node:path";
import { z } from "zod";

const appName = "pi-for-antigravity";

export const thinkingSchema = z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const roleFields = z.object({
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
  thinking: thinkingSchema.optional(),
  prompt: z.string().default(""),
});
const providerRequiresModel = { path: ["model"], message: "provider requires model (pi --provider requires --model)" };
const roleSchema = roleFields.refine(v => !v.provider || !!v.model, providerRequiresModel);
export const configSchema = z.object({
  pi: z.object({ command: z.string().min(1).default("pi"), agentDir: z.string().min(1).optional() }).default({ command: "pi" }),
  stateDir: z.string().min(1).optional(),
  roles: z.object({
    executor: roleSchema,
    reviewer: z.union([
      z.object({ enabled: z.literal(false) }),
      roleFields.extend({ enabled: z.literal(true).default(true) }).refine(v => !v.provider || !!v.model, providerRequiresModel),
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
      config: path.join(env.XDG_CONFIG_HOME || env.APPDATA || path.join(home, "AppData", "Roaming"), appName, "config.json"),
      state: path.join(env.XDG_STATE_HOME || env.LOCALAPPDATA || path.join(home, "AppData", "Local"), appName),
    };
  }
  return {
    config: path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), appName, "config.json"),
    state: path.join(env.XDG_STATE_HOME || path.join(home, ".local", "state"), appName),
  };
}
export function defaultConfigPath(): string {
  if (process.env.PI_FOR_ANTIGRAVITY_CONFIG) return expandPath(process.env.PI_FOR_ANTIGRAVITY_CONFIG);
  if (process.env.PLUGIN_DATA) return join(expandPath(process.env.PLUGIN_DATA), "config.json");
  return standalonePaths().config;
}
export async function loadConfig(path: string): Promise<Config> {
  let raw: string;
  try { raw = await readFile(path, "utf8"); }
  catch { throw new Error("Cannot read config: " + path + ". Create it from config.example.json."); }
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
async function findExampleConfig(): Promise<string | undefined> {
  const candidates: string[] = [];
  if (process.env.PLUGIN_ROOT) candidates.push(join(process.env.PLUGIN_ROOT, "config.example.json"));
  if (process.argv[1]) {
    const entry = await realpath(process.argv[1]).catch(() => resolve(process.argv[1]!));
    candidates.push(resolve(dirname(entry), "config.example.json"), resolve(dirname(entry), "..", "config.example.json"));
  }
  for (const candidate of candidates) {
    if (await exists(candidate)) return candidate;
  }
}

export async function prepareConfig(explicit?: string): Promise<string> {
  const path = explicit ? expandPath(explicit) : defaultConfigPath();
  if (explicit || process.env.PI_FOR_ANTIGRAVITY_CONFIG) return path;
  if (await exists(path)) return path;
  const examplePath = await findExampleConfig();
  if (!examplePath) throw new Error("Cannot find config.example.json to initialize config at " + path);
  const example = configSchema.parse(JSON.parse(await readFile(examplePath, "utf8")));
  const value = process.env.PLUGIN_DATA ? { ...example, stateDir: "./state" } : example;
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), ".config-" + randomUUID() + ".tmp");
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    try { await link(temporary, path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return path; throw error; }
  } finally { await rm(temporary, { force: true }); }
  console.error("[pi-for-antigravity] Initialized config: " + path);
  return path;
}
