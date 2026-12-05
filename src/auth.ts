import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join } from "node:path";
import type { Config } from "./config.js";

/** Primary API-key environment variable for each built-in Pi SDK provider. */
export const PROVIDER_ENV_VARS: Readonly<Record<string, readonly string[]>> = {
  "ant-ling": ["ANT_LING_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  azure: ["AZURE_OPENAI_API_KEY"],
  baseten: ["BASETEN_API_KEY"],
  cerebras: ["CEREBRAS_API_KEY"],
  "cloudflare-ai-gateway": ["CLOUDFLARE_API_KEY"],
  "cloudflare-workers-ai": ["CLOUDFLARE_API_KEY"],
  deepseek: ["DEEPSEEK_API_KEY"],
  fireworks: ["FIREWORKS_API_KEY"],
  "github-copilot": ["COPILOT_GITHUB_TOKEN"],
  google: ["GEMINI_API_KEY"],
  "google-vertex": ["GOOGLE_CLOUD_API_KEY"],
  groq: ["GROQ_API_KEY"],
  huggingface: ["HF_TOKEN"],
  "kimi-coding": ["KIMI_API_KEY"],
  meta: ["META_API_KEY"],
  minimax: ["MINIMAX_API_KEY"],
  "minimax-cn": ["MINIMAX_CN_API_KEY"],
  mistral: ["MISTRAL_API_KEY"],
  moonshotai: ["MOONSHOT_API_KEY"],
  "moonshotai-cn": ["MOONSHOT_API_KEY"],
  nvidia: ["NVIDIA_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  opencode: ["OPENCODE_API_KEY"],
  "opencode-go": ["OPENCODE_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
  "qwen-token-plan": ["QWEN_TOKEN_PLAN_TEAM_API_KEY", "QWEN_TOKEN_PLAN_API_KEY"],
  "qwen-token-plan-cn": ["QWEN_TOKEN_PLAN_TEAM_CN_API_KEY", "QWEN_TOKEN_PLAN_CN_API_KEY"],
  "qwen-token-plan-individual": ["QWEN_TOKEN_PLAN_INDIVIDUAL_API_KEY", "QWEN_TOKEN_PLAN_API_KEY"],
  "qwen-token-plan-individual-cn": ["QWEN_TOKEN_PLAN_INDIVIDUAL_CN_API_KEY", "QWEN_TOKEN_PLAN_CN_API_KEY"],
  radius: ["RADIUS_API_KEY"],
  together: ["TOGETHER_API_KEY"],
  typesafe: ["TYPESAFE_API_KEY"],
  "vercel-ai-gateway": ["AI_GATEWAY_API_KEY"],
  xai: ["XAI_API_KEY"],
  xiaomi: ["XIAOMI_API_KEY"],
  "xiaomi-token-plan-ams": ["XIAOMI_TOKEN_PLAN_AMS_API_KEY"],
  "xiaomi-token-plan-cn": ["XIAOMI_TOKEN_PLAN_CN_API_KEY"],
  "xiaomi-token-plan-sgp": ["XIAOMI_TOKEN_PLAN_SGP_API_KEY"],
  zai: ["ZAI_API_KEY"],
  "zai-coding-cn": ["ZAI_CODING_CN_API_KEY"],
};

export interface StoredApiKeyCredential {
  type: "api_key";
  key: string;
}

export type StoredAuthMap = Record<string, StoredApiKeyCredential | Record<string, unknown>>;

export interface CustomModelEntry {
  id: string;
  name?: string;
  reasoning?: boolean;
  input?: ("text" | "image")[];
  cost?: { input: number; output: number; cacheRead: number; cacheWrite: number };
  contextWindow?: number;
  maxTokens?: number;
}

export interface CustomProviderEntry {
  name?: string;
  baseUrl: string;
  api: string;
  apiKey?: string;
  models: CustomModelEntry[];
}

export interface StoredModelsFile {
  providers: Record<string, CustomProviderEntry>;
}

export interface EnvCustomProvider {
  provider: string;
  baseUrl: string;
  apiKey: string;
  api: string;
}

export function authFilePath(agentDir: string): string {
  return join(agentDir, "auth.json");
}

export function modelsFilePath(agentDir: string): string {
  return join(agentDir, "models.json");
}

export function primaryProviderEnvVar(provider: string): string | undefined {
  return PROVIDER_ENV_VARS[provider]?.[0];
}

export function resolveEnvApiKey(provider: string, env: NodeJS.ProcessEnv = process.env): { envVar: string; key: string } | undefined {
  const candidates = PROVIDER_ENV_VARS[provider] ?? [];
  for (const name of candidates) {
    const value = env[name]?.trim();
    if (value) return { envVar: name, key: value };
  }
  return undefined;
}

export function parseCustomProviderEnv(env: NodeJS.ProcessEnv = process.env): EnvCustomProvider | undefined {
  const baseUrl = env.PFA_BASE_URL?.trim();
  const apiKey = env.PFA_API_KEY?.trim();
  if (!baseUrl) return undefined;
  if (!apiKey) {
    throw new Error("PFA_BASE_URL is set but PFA_API_KEY is missing.");
  }
  return {
    provider: env.PFA_PROVIDER?.trim() || "custom",
    baseUrl,
    apiKey,
    api: env.PFA_API?.trim() || "openai-completions",
  };
}

export function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (trimmed.length <= 8) return "****";
  return `${trimmed.slice(0, 4)}...${trimmed.slice(-4)}`;
}

async function atomicWriteJson(filePath: string, data: unknown): Promise<void> {
  await mkdir(dirname(filePath), { recursive: true, mode: 0o700 });
  const temp = join(dirname(filePath), `.tmp-${randomUUID()}.json`);
  try {
    await writeFile(temp, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
    await rename(temp, filePath);
  } finally {
    await rm(temp, { force: true });
  }
}

export async function readAuthFile(agentDir: string): Promise<StoredAuthMap> {
  try {
    const raw = await readFile(authFilePath(agentDir), "utf8");
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return parsed as StoredAuthMap;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return {};
    throw error;
  }
}

export async function setStoredApiKey(agentDir: string, provider: string, apiKey: string): Promise<void> {
  const id = provider.trim();
  const key = apiKey.trim();
  if (!id) throw new Error("Provider ID must not be empty");
  if (!key) throw new Error("API key must not be empty");
  const current = await readAuthFile(agentDir);
  current[id] = { type: "api_key", key };
  await atomicWriteJson(authFilePath(agentDir), current);
}

export async function removeStoredApiKey(agentDir: string, provider: string): Promise<boolean> {
  const id = provider.trim();
  const current = await readAuthFile(agentDir);
  if (!(id in current)) return false;
  delete current[id];
  await atomicWriteJson(authFilePath(agentDir), current);
  return true;
}

export async function readModelsFile(agentDir: string): Promise<StoredModelsFile> {
  try {
    const raw = await readFile(modelsFilePath(agentDir), "utf8");
    const parsed = JSON.parse(raw.replace(/^\uFEFF/, "")) as { providers?: Record<string, CustomProviderEntry> };
    return { providers: parsed?.providers && typeof parsed.providers === "object" ? parsed.providers : {} };
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return { providers: {} };
    throw error;
  }
}

export interface NormalizedCustomModelEntry {
  id: string;
  name: string;
  reasoning: boolean;
  input: ("text" | "image")[];
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
  contextWindow: number;
  maxTokens: number;
}

export function normalizeCustomModelEntry(entry: CustomModelEntry): NormalizedCustomModelEntry {
  return {
    id: entry.id,
    name: entry.name || entry.id,
    reasoning: entry.reasoning ?? true,
    input: entry.input && entry.input.length > 0 ? entry.input : ["text"],
    cost: entry.cost ?? { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: entry.contextWindow ?? 128000,
    maxTokens: entry.maxTokens ?? 16384,
  };
}

export function createCustomModelEntry(id: string): NormalizedCustomModelEntry {
  return normalizeCustomModelEntry({ id });
}

export async function upsertCustomProvider(
  agentDir: string,
  options: { provider: string; baseUrl: string; api?: string; modelId?: string },
): Promise<void> {
  const id = options.provider.trim();
  const baseUrl = options.baseUrl.trim();
  if (!id) throw new Error("Provider ID must not be empty");
  if (!baseUrl) throw new Error("Base URL must not be empty");
  const current = await readModelsFile(agentDir);
  const existing = current.providers[id];
  const models = existing?.models ? [...existing.models] : [];
  const modelId = options.modelId?.trim();
  if (modelId && !models.some(m => m.id === modelId)) {
    models.push(createCustomModelEntry(modelId));
  }
  current.providers[id] = {
    name: existing?.name || id,
    baseUrl,
    api: options.api?.trim() || existing?.api || "openai-completions",
    models,
  };
  await atomicWriteJson(modelsFilePath(agentDir), current);
}

export async function removeCustomProvider(agentDir: string, provider: string): Promise<boolean> {
  const id = provider.trim();
  const current = await readModelsFile(agentDir);
  if (!(id in current.providers)) return false;
  delete current.providers[id];
  await atomicWriteJson(modelsFilePath(agentDir), current);
  return true;
}

export interface AuthEntrySummary {
  provider: string;
  source: "env" | "file" | "env+file";
  envVar?: string;
  masked: string;
  baseUrl?: string;
}

export async function listConfiguredAuth(agentDir: string, env: NodeJS.ProcessEnv = process.env): Promise<AuthEntrySummary[]> {
  const stored = await readAuthFile(agentDir);
  const models = await readModelsFile(agentDir);
  const customEnv = env.PFA_BASE_URL?.trim() && env.PFA_API_KEY?.trim() ? parseCustomProviderEnv(env) : undefined;
  const providers = new Set<string>([
    ...Object.keys(stored),
    ...Object.keys(PROVIDER_ENV_VARS),
    ...(customEnv ? [customEnv.provider] : []),
  ]);
  const results: AuthEntrySummary[] = [];
  for (const provider of [...providers].sort()) {
    const storedEntry = stored[provider];
    const storedKey = storedEntry && typeof storedEntry === "object" && "type" in storedEntry && storedEntry.type === "api_key" && typeof storedEntry.key === "string"
      ? storedEntry.key
      : undefined;
    const envHit = customEnv && customEnv.provider === provider
      ? { envVar: "PFA_API_KEY", key: customEnv.apiKey }
      : resolveEnvApiKey(provider, env);
    if (!storedKey && !envHit) continue;
    const baseUrl = customEnv?.provider === provider ? customEnv.baseUrl : models.providers[provider]?.baseUrl;
    results.push({
      provider,
      source: envHit && storedKey ? "env+file" : envHit ? "env" : "file",
      ...(envHit ? { envVar: envHit.envVar } : {}),
      masked: maskSecret((envHit?.key ?? storedKey)!),
      ...(baseUrl ? { baseUrl } : {}),
    });
  }
  return results;
}

function formatEnvValue(value: string): string {
  if (/^[A-Za-z0-9_./:@+-]+$/.test(value)) return value;
  return JSON.stringify(value);
}

export async function formatEnvExport(config: Config, env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const stored = await readAuthFile(config.agentDir);
  const models = await readModelsFile(config.agentDir);
  const lines: string[] = [];
  const emittedVars = new Set<string>();
  const addLine = (key: string, value: string) => {
    if (emittedVars.has(key)) return;
    emittedVars.add(key);
    lines.push(`${key}=${formatEnvValue(value)}`);
  };

  const referencedProviders = new Set<string>();
  if (config.roles.executor.provider) referencedProviders.add(config.roles.executor.provider);
  if (config.roles.reviewer.enabled && config.roles.reviewer.provider) referencedProviders.add(config.roles.reviewer.provider);

  const customEnv = env.PFA_BASE_URL?.trim() && env.PFA_API_KEY?.trim() ? parseCustomProviderEnv(env) : undefined;
  const exportProviders = referencedProviders.size > 0
    ? [...referencedProviders]
    : [...new Set([
        ...Object.keys(stored),
        ...(customEnv ? [customEnv.provider] : []),
        ...Object.keys(PROVIDER_ENV_VARS).filter(p => !!resolveEnvApiKey(p, env)),
      ])];

  for (const provider of exportProviders.sort()) {
    const storedEntry = stored[provider];
    const storedKey = storedEntry && typeof storedEntry === "object" && "type" in storedEntry && storedEntry.type === "api_key" && typeof storedEntry.key === "string"
      ? storedEntry.key
      : undefined;
    const builtInVar = primaryProviderEnvVar(provider);
    if (builtInVar) {
      const envHit = resolveEnvApiKey(provider, env);
      const key = envHit?.key ?? storedKey;
      if (key) addLine(envHit?.envVar ?? builtInVar, key);
      continue;
    }
    const customModel = models.providers[provider];
    const baseUrl = customEnv?.provider === provider ? customEnv.baseUrl : customModel?.baseUrl;
    const api = customEnv?.provider === provider ? customEnv.api : customModel?.api;
    const key = customEnv?.provider === provider ? customEnv.apiKey : storedKey;
    if (baseUrl && key) {
      if (provider !== "custom") addLine("PFA_PROVIDER", provider);
      addLine("PFA_BASE_URL", baseUrl);
      if (api && api !== "openai-completions") addLine("PFA_API", api);
      addLine("PFA_API_KEY", key);
    }
  }

  const exec = config.roles.executor;
  if (exec.model) {
    addLine("PFA_EXECUTOR_MODEL", exec.provider ? `${exec.provider}/${exec.model}` : exec.model);
  }
  if (exec.thinking) addLine("PFA_EXECUTOR_THINKING", exec.thinking);

  const rev = config.roles.reviewer;
  if (!rev.enabled) {
    addLine("PFA_REVIEWER_ENABLED", "false");
  } else {
    if (rev.model) {
      addLine("PFA_REVIEWER_MODEL", rev.provider ? `${rev.provider}/${rev.model}` : rev.model);
    }
    if (rev.thinking) addLine("PFA_REVIEWER_THINKING", rev.thinking);
  }

  return lines.join("\n") + (lines.length ? "\n" : "");
}
