import { access, link, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, posix, resolve, win32 } from "node:path";
import { z } from "zod";

const appName = "pi-for-antigravity";

export const thinkingSchema = z.enum(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
export type ThinkingLevel = z.infer<typeof thinkingSchema>;

const roleFields = z.object({
  provider: z.string().trim().min(1).optional(),
  model: z.string().trim().min(1).optional(),
  thinking: thinkingSchema.optional(),
  prompt: z.string().default(""),
});
const providerRequiresModel = { path: ["model"], message: "provider requires model" };
const roleSchema = roleFields.refine(v => !v.provider || !!v.model, providerRequiresModel);
const reviewerEnabledSchema = roleFields
  .extend({ enabled: z.literal(true).default(true) })
  .refine(v => !v.provider || !!v.model, providerRequiresModel);

export const configSchema = z.object({
  // Legacy v0.3.x field retained as optional/ignored so existing config files upgrade cleanly.
  pi: z.unknown().optional(),
  agentDir: z.string().min(1).optional(),
  stateDir: z.string().min(1).optional(),
  roles: z.object({
    executor: roleSchema,
    reviewer: z.union([
      z.object({ enabled: z.literal(false) }),
      reviewerEnabledSchema,
    ]).default({ enabled: false }),
  }),
});

export type RoleConfig = z.infer<typeof roleSchema>;
export type ReviewerConfig = z.infer<typeof configSchema>["roles"]["reviewer"];
export type RawConfig = z.infer<typeof configSchema>;
export interface Config {
  agentDir: string;
  stateDir: string;
  roles: {
    executor: RoleConfig;
    reviewer: ReviewerConfig;
  };
}

export const DEFAULT_CONFIG: RawConfig = {
  roles: {
    executor: {
      prompt: "Complete the delegated task and report changes, exact verification commands/results, and any remaining blockers concisely.",
    },
    reviewer: {
      enabled: true,
      prompt: "Review the changes against the stated intent. Separate Blockers from Nits with file/line evidence, and note any unverified areas.",
    },
  },
};

export function expandPath(value: string, base = process.cwd()): string {
  const expanded = value === "~" ? homedir() : /^~[\\/]/.test(value) ? join(homedir(), value.slice(2)) : value;
  return isAbsolute(expanded) ? expanded : resolve(base, expanded);
}

export function standalonePaths(platform = process.platform, env = process.env, home = homedir()) {
  const path = platform === "win32" ? win32 : posix;
  if (env.PFA_HOME?.trim()) {
    const root = expandPath(env.PFA_HOME.trim());
    return {
      configDir: root,
      config: path.join(root, "config.json"),
      agentDir: path.join(root, "pi"),
      state: path.join(root, "state"),
    };
  }
  if (platform === "win32") {
    const configDir = path.join(env.XDG_CONFIG_HOME || env.APPDATA || path.join(home, "AppData", "Roaming"), appName);
    return {
      configDir,
      config: path.join(configDir, "config.json"),
      agentDir: path.join(configDir, "pi"),
      state: path.join(env.XDG_STATE_HOME || env.LOCALAPPDATA || path.join(home, "AppData", "Local"), appName),
    };
  }
  const configDir = path.join(env.XDG_CONFIG_HOME || path.join(home, ".config"), appName);
  return {
    configDir,
    config: path.join(configDir, "config.json"),
    agentDir: path.join(configDir, "pi"),
    state: path.join(env.XDG_STATE_HOME || path.join(home, ".local", "state"), appName),
  };
}

export function defaultConfigPath(env: NodeJS.ProcessEnv = process.env): string {
  const explicitEnv = env.PFA_CONFIG?.trim() || env.PI_FOR_ANTIGRAVITY_CONFIG?.trim();
  if (explicitEnv) return expandPath(explicitEnv);
  if (env.PFA_HOME?.trim()) return standalonePaths(process.platform, env).config;
  if (env.PLUGIN_DATA?.trim()) {
    const pluginConfig = join(expandPath(env.PLUGIN_DATA.trim()), "config.json");
    if (existsSync(pluginConfig)) return pluginConfig;
  }
  return standalonePaths(process.platform, env).config;
}

export function parseModelSpec(spec: string, explicitProvider?: string): { provider?: string; model: string } {
  const trimmed = spec.trim();
  if (!trimmed) throw new Error("Model specification must not be empty");
  if (explicitProvider?.trim()) {
    return { provider: explicitProvider.trim(), model: trimmed };
  }
  const slash = trimmed.indexOf("/");
  if (slash > 0 && slash < trimmed.length - 1) {
    return { provider: trimmed.slice(0, slash).trim(), model: trimmed.slice(slash + 1).trim() };
  }
  return { model: trimmed };
}

function parseBoolEnv(value: string | undefined, name: string): boolean | undefined {
  if (value === undefined || !value.trim()) return undefined;
  const normalized = value.trim().toLowerCase();
  if (normalized === "true" || normalized === "1" || normalized === "yes") return true;
  if (normalized === "false" || normalized === "0" || normalized === "no") return false;
  throw new Error(`Invalid boolean for ${name}: ${value} (expected true/false)`);
}

function applyRoleEnv(
  base: RoleConfig,
  env: NodeJS.ProcessEnv,
  prefix: "PFA_EXECUTOR" | "PFA_REVIEWER",
): RoleConfig {
  const envProvider = env[`${prefix}_PROVIDER`]?.trim();
  const envModel = env[`${prefix}_MODEL`]?.trim();
  const envThinking = env[`${prefix}_THINKING`]?.trim();
  const next: RoleConfig = { ...base };
  if (envModel) {
    const parsed = parseModelSpec(envModel, envProvider);
    if (parsed.provider) {
      next.provider = parsed.provider;
    } else if (!envProvider) {
      // Switching model via env without a provider clears any stale provider from file config.
      delete next.provider;
    }
    next.model = parsed.model;
  } else if (envProvider) {
    next.provider = envProvider;
  }
  if (envThinking) {
    next.thinking = thinkingSchema.parse(envThinking);
  }
  if (next.provider && !next.model) {
    throw new Error(`${prefix}_PROVIDER requires ${prefix}_MODEL (or a model in config.json)`);
  }
  return next;
}

function applyEnvOverrides(parsed: RawConfig, env: NodeJS.ProcessEnv): RawConfig {
  const executor = applyRoleEnv(parsed.roles.executor, env, "PFA_EXECUTOR");
  const reviewerEnabledEnv = parseBoolEnv(env.PFA_REVIEWER_ENABLED, "PFA_REVIEWER_ENABLED");
  let reviewer: ReviewerConfig = parsed.roles.reviewer;
  if (reviewerEnabledEnv === false) {
    reviewer = { enabled: false };
  } else if (reviewerEnabledEnv === true || (reviewer.enabled && reviewerEnabledEnv === undefined)) {
    const baseReviewer: RoleConfig = reviewer.enabled
      ? { provider: reviewer.provider, model: reviewer.model, thinking: reviewer.thinking, prompt: reviewer.prompt }
      : { prompt: DEFAULT_CONFIG.roles.reviewer.enabled ? DEFAULT_CONFIG.roles.reviewer.prompt : "" };
    reviewer = { enabled: true, ...applyRoleEnv(baseReviewer, env, "PFA_REVIEWER") };
  }
  return {
    ...parsed,
    roles: { executor, reviewer },
  };
}

function resolveAgentDir(resolvedConfigPath: string, parsedAgentDir: string | undefined, env: NodeJS.ProcessEnv): string {
  const base = dirname(resolvedConfigPath);
  if (parsedAgentDir) return expandPath(parsedAgentDir, base);
  if (env.PFA_HOME?.trim()) return standalonePaths(process.platform, env).agentDir;
  const standalone = standalonePaths(process.platform, env);
  const pluginConfig = env.PLUGIN_DATA?.trim() ? resolve(join(expandPath(env.PLUGIN_DATA.trim()), "config.json")) : undefined;
  if (resolvedConfigPath === resolve(standalone.config)) return standalone.agentDir;
  const siblingPi = join(base, "pi");
  if (pluginConfig && resolvedConfigPath === pluginConfig) {
    if (existsSync(join(siblingPi, "auth.json")) || existsSync(join(siblingPi, "models.json"))) {
      return siblingPi;
    }
    // Existing plugin config without plugin-local auth shares the canonical user auth store.
    return standalone.agentDir;
  }
  return siblingPi;
}

function resolveStateDir(resolvedConfigPath: string, parsedStateDir: string | undefined, env: NodeJS.ProcessEnv): string {
  const base = dirname(resolvedConfigPath);
  if (parsedStateDir) return expandPath(parsedStateDir, base);
  if (env.PLUGIN_DATA?.trim()) return join(expandPath(env.PLUGIN_DATA.trim()), "state");
  return standalonePaths(process.platform, env).state;
}

export async function readRawConfig(path: string): Promise<RawConfig> {
  let raw: string;
  try { raw = await readFile(path, "utf8"); }
  catch { throw new Error("Cannot read config: " + path + '. Run "pfa setup" or create it from config.example.json.'); }
  return configSchema.parse(JSON.parse(raw.replace(/^\uFEFF/, "")));
}

export async function loadConfig(path: string, env: NodeJS.ProcessEnv = process.env): Promise<Config> {
  const parsed = applyEnvOverrides(await readRawConfig(path), env);
  const resolved = resolve(path);
  return {
    agentDir: resolveAgentDir(resolved, parsed.agentDir, env),
    stateDir: resolveStateDir(resolved, parsed.stateDir, env),
    roles: parsed.roles,
  };
}

export async function loadConfigOrDefault(path: string, env: NodeJS.ProcessEnv = process.env): Promise<Config> {
  const resolved = resolve(path);
  let parsed: RawConfig;
  if (await exists(resolved)) {
    parsed = await readRawConfig(resolved);
  } else {
    parsed = structuredClone(DEFAULT_CONFIG);
  }
  const merged = applyEnvOverrides(parsed, env);
  return {
    agentDir: resolveAgentDir(resolved, merged.agentDir, env),
    stateDir: resolveStateDir(resolved, merged.stateDir, env),
    roles: merged.roles,
  };
}

export async function saveConfig(path: string, config: RawConfig): Promise<void> {
  const validated = configSchema.parse(config);
  const clean: Record<string, unknown> = {
    ...(validated.agentDir ? { agentDir: validated.agentDir } : {}),
    ...(validated.stateDir ? { stateDir: validated.stateDir } : {}),
    roles: validated.roles,
  };
  const resolved = resolve(path);
  await mkdir(dirname(resolved), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(resolved), ".config-" + randomUUID() + ".tmp");
  try {
    await writeFile(temporary, JSON.stringify(clean, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    await rename(temporary, resolved);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function exists(path: string): Promise<boolean> {
  try { await access(path); return true; }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return false; throw error; }
}

async function findExampleConfig(env: NodeJS.ProcessEnv = process.env): Promise<string | undefined> {
  const candidates: string[] = [];
  if (env.PLUGIN_ROOT) candidates.push(join(env.PLUGIN_ROOT, "config.example.json"));
  if (process.argv[1]) {
    const entry = await realpath(process.argv[1]).catch(() => resolve(process.argv[1]!));
    candidates.push(resolve(dirname(entry), "config.example.json"), resolve(dirname(entry), "..", "config.example.json"));
  }
  for (const candidate of candidates) {
    if (await exists(candidate)) return candidate;
  }
}

export async function prepareConfig(explicit?: string, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const path = explicit ? expandPath(explicit) : defaultConfigPath(env);
  if (explicit || env.PFA_CONFIG?.trim() || env.PI_FOR_ANTIGRAVITY_CONFIG?.trim()) return path;
  if (await exists(path)) return path;
  const examplePath = await findExampleConfig(env);
  const example = examplePath
    ? configSchema.parse(JSON.parse((await readFile(examplePath, "utf8")).replace(/^\uFEFF/, "")))
    : DEFAULT_CONFIG;
  const value: Record<string, unknown> = {
    ...(example.agentDir ? { agentDir: example.agentDir } : {}),
    ...(example.stateDir ? { stateDir: example.stateDir } : {}),
    roles: example.roles,
  };
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = join(dirname(path), ".config-" + randomUUID() + ".tmp");
  try {
    await writeFile(temporary, JSON.stringify(value, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    try { await link(temporary, path); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === "EEXIST") return path; throw error; }
  } finally { await rm(temporary, { force: true }); }
  console.error("[pfa] Initialized config: " + path);
  return path;
}
