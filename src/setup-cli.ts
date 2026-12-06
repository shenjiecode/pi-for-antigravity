import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";
import { parseArgs } from "node:util";
import {
  formatEnvExport,
  listConfiguredAuth,
  maskSecret,
  primaryProviderEnvVar,
  readAuthFile,
  readModelsFile,
  removeCustomProvider,
  removeStoredApiKey,
  setStoredApiKey,
  upsertCustomProvider,
} from "./auth.js";
import {
  DEFAULT_CONFIG,
  defaultConfigPath,
  expandPath,
  loadConfigOrDefault,
  parseModelSpec,
  prepareConfig,
  readRawConfig,
  saveConfig,
  thinkingSchema,
} from "./config.js";
import type { Config, RawConfig, RoleConfig, ThinkingLevel } from "./config.js";
import { ALL_THINKING_LEVELS, createManagedRuntime, getModelThinkingLevels, resolveRoleModel } from "./runtime.js";

const POPULAR_PROVIDERS = [
  "zai-coding-cn",
  "zai",
  "openrouter",
  "openai",
  "anthropic",
  "google",
  "deepseek",
  "kimi-coding",
  "minimax-cn",
  "qwen-token-plan-cn",
  "groq",
  "xai",
] as const;

const MAX_DISPLAY_MODELS = 20;
const MODEL_PROBE_TIMEOUT_MS = 5000;

export interface DiscoveredModel {
  id: string;
  name?: string;
  reasoning?: boolean;
  thinkingLevels?: ThinkingLevel[];
  source: "sdk" | "probed";
}

export interface ModelChoiceOptions {
  roleLabel: string;
  provider: string;
  models: readonly DiscoveredModel[];
  defaultModel?: string;
  allowCrossProvider?: boolean;
  log?: (line: string) => void;
}

export interface ThinkingChoiceOptions {
  roleLabel: string;
  modelLabel: string;
  levels: readonly ThinkingLevel[];
  known: boolean;
  defaultThinking?: ThinkingLevel;
  log?: (line: string) => void;
}

async function readStdinAll(): Promise<string> {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  return data.trim();
}

export function createTtyPrompter(io?: {
  input?: NodeJS.ReadableStream & { isTTY?: boolean };
  output?: NodeJS.WritableStream & { isTTY?: boolean; columns?: number; rows?: number };
}) {
  const input = io?.input ?? process.stdin;
  const targetOutput = io?.output ?? process.stdout;
  let muted = false;
  const output = new Writable({
    write(chunk, encoding, callback) {
      if (!muted) {
        targetOutput.write(chunk, encoding);
      }
      callback();
    },
  });
  Object.defineProperty(output, "isTTY", { get: () => targetOutput.isTTY });
  Object.defineProperty(output, "columns", { get: () => targetOutput.columns });
  Object.defineProperty(output, "rows", { get: () => targetOutput.rows });
  const rl = createInterface({
    input,
    output,
    terminal: Boolean(input.isTTY && targetOutput.isTTY),
  });
  return {
    ask: (question: string) => rl.question(question),
    askSecret: async (promptText: string): Promise<string> => {
      targetOutput.write(promptText);
      muted = true;
      try {
        return (await rl.question("")).trim();
      } finally {
        muted = false;
        targetOutput.write("\n");
      }
    },
    close: () => {
      muted = false;
      rl.close();
    },
  };
}

async function promptSecret(promptText: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return readStdinAll();
  }
  const prompter = createTtyPrompter();
  try {
    return await prompter.askSecret(promptText);
  } finally {
    prompter.close();
  }
}

export async function probeOpenAiModels(
  baseUrl: string,
  apiKey?: string,
  options: { timeoutMs?: number; fetchImpl?: typeof fetch } = {},
): Promise<DiscoveredModel[]> {
  const trimmed = baseUrl.trim().replace(/\/+$/, "");
  if (!trimmed) return [];
  const endpoint = trimmed.endsWith("/models") ? trimmed : `${trimmed}/models`;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey?.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
  const doFetch = options.fetchImpl ?? fetch;
  try {
    const response = await doFetch(endpoint, {
      method: "GET",
      headers,
      signal: AbortSignal.timeout(options.timeoutMs ?? MODEL_PROBE_TIMEOUT_MS),
    });
    if (!response.ok) return [];
    const payload = await response.json() as unknown;
    const rawList = Array.isArray(payload)
      ? payload
      : (payload && typeof payload === "object" && Array.isArray((payload as { data?: unknown }).data))
        ? (payload as { data: unknown[] }).data
        : (payload && typeof payload === "object" && Array.isArray((payload as { models?: unknown }).models))
          ? (payload as { models: unknown[] }).models
          : [];
    const seen = new Set<string>();
    const models: DiscoveredModel[] = [];
    for (const item of rawList) {
      let id = "";
      let name: string | undefined;
      if (typeof item === "string") {
        id = item.trim();
      } else if (item && typeof item === "object" && typeof (item as { id?: unknown }).id === "string") {
        id = ((item as { id: string }).id).trim();
        if (typeof (item as { name?: unknown }).name === "string" && (item as { name: string }).name.trim()) {
          name = (item as { name: string }).name.trim();
        }
      }
      if (!id || seen.has(id)) continue;
      seen.add(id);
      models.push({ id, ...(name ? { name } : {}), source: "probed" });
    }
    return models;
  } catch {
    return [];
  }
}

export async function discoverSetupModels(options: {
  config: Config;
  provider: string;
  apiKey?: string;
  customBaseUrl?: string;
  timeoutMs?: number;
}): Promise<DiscoveredModel[]> {
  const { config, provider, apiKey, customBaseUrl, timeoutMs = MODEL_PROBE_TIMEOUT_MS } = options;
  const seen = new Set<string>();
  const combined: DiscoveredModel[] = [];
  const add = (entry: DiscoveredModel) => {
    if (!entry.id || seen.has(entry.id)) return;
    seen.add(entry.id);
    combined.push(entry);
  };

  const storedModels = await readModelsFile(config.agentDir);
  const isStoredCustom = provider in storedModels.providers;

  if (customBaseUrl) {
    const probed = await probeOpenAiModels(customBaseUrl, apiKey, { timeoutMs });
    for (const model of probed) add(model);
  }

  const runtime = await createManagedRuntime(config);
  try {
    if (!customBaseUrl) {
      await runtime.refresh({
        allowNetwork: true,
        providers: [provider],
        force: true,
        signal: AbortSignal.timeout(timeoutMs),
      }).catch(() => undefined);
    }
    for (const model of runtime.getModels(provider)) {
      const thinkingLevels = !customBaseUrl && !isStoredCustom ? getModelThinkingLevels(model) : undefined;
      add({
        id: model.id,
        name: model.name,
        reasoning: model.reasoning,
        ...(thinkingLevels ? { thinkingLevels } : {}),
        source: "sdk",
      });
    }
  } finally {
    await runtime.settleCredentialWrites().catch(() => {});
  }

  if (combined.length === 0 && !customBaseUrl) {
    const storedBaseUrl = storedModels.providers[provider]?.baseUrl;
    if (storedBaseUrl) {
      const probed = await probeOpenAiModels(storedBaseUrl, apiKey, { timeoutMs });
      for (const model of probed) add(model);
    }
  }

  return combined;
}

export async function discoverModelThinkingLevels(options: {
  config: Config;
  provider: string;
  modelSpec: string;
  discoveredModels?: readonly DiscoveredModel[];
  isCustom?: boolean;
}): Promise<{ known: boolean; levels: ThinkingLevel[]; modelLabel: string }> {
  const { config, provider, modelSpec, discoveredModels = [], isCustom = false } = options;
  const parsed = parseModelSpec(modelSpec);
  const targetProvider = parsed.provider || provider;
  const targetModel = parsed.model;
  const modelLabel = `${targetProvider}/${targetModel}`;

  if (isCustom && targetProvider === provider) {
    return { known: false, levels: [...ALL_THINKING_LEVELS], modelLabel };
  }

  if (targetProvider === provider) {
    const found = discoveredModels.find(m => m.id === targetModel);
    if (found?.thinkingLevels && found.thinkingLevels.length > 0) {
      return { known: true, levels: [...found.thinkingLevels], modelLabel };
    }
  }

  const storedModels = await readModelsFile(config.agentDir);
  if (targetProvider in storedModels.providers) {
    return { known: false, levels: [...ALL_THINKING_LEVELS], modelLabel };
  }

  const runtime = await createManagedRuntime(config);
  try {
    const sdkModel = runtime.getModel(targetProvider, targetModel);
    if (sdkModel) {
      return { known: true, levels: getModelThinkingLevels(sdkModel), modelLabel };
    }
  } finally {
    await runtime.settleCredentialWrites().catch(() => {});
  }

  return { known: false, levels: [...ALL_THINKING_LEVELS], modelLabel };
}

function formatModelThinkingBadge(model: Pick<DiscoveredModel, "reasoning" | "thinkingLevels">): string {
  if (model.thinkingLevels) {
    const active = model.thinkingLevels.filter(level => level !== "off");
    return active.length > 0 ? ` [thinking: ${model.thinkingLevels.join("/")}]` : "";
  }
  return model.reasoning ? " [reasoning]" : "";
}

function buildDisplayList(
  models: readonly DiscoveredModel[],
  provider: string,
  defaultModel?: string,
): { displayed: DiscoveredModel[]; hiddenCount: number } {
  if (models.length <= MAX_DISPLAY_MODELS) {
    return { displayed: [...models], hiddenCount: 0 };
  }
  const normalizedDefault = defaultModel?.startsWith(`${provider}/`)
    ? defaultModel.slice(provider.length + 1)
    : defaultModel;
  const defaultIdx = normalizedDefault ? models.findIndex(m => m.id === normalizedDefault) : -1;
  const displayed = models.slice(0, MAX_DISPLAY_MODELS);
  if (defaultIdx >= MAX_DISPLAY_MODELS) {
    displayed[MAX_DISPLAY_MODELS - 1] = models[defaultIdx]!;
  }
  return { displayed, hiddenCount: models.length - displayed.length };
}

export async function promptModelChoice(
  ask: (question: string) => Promise<string>,
  options: ModelChoiceOptions,
): Promise<string> {
  const log = options.log ?? (line => console.log(line));
  const { roleLabel, provider, models, defaultModel, allowCrossProvider } = options;

  const askManual = async (required: boolean): Promise<string> => {
    const hint = allowCrossProvider ? " (model ID or provider/model)" : "";
    while (true) {
      const answer = (await ask(`Enter ${roleLabel} model ID${hint}${defaultModel ? ` [${defaultModel}]` : ""}: `)).trim();
      const resolved = answer || defaultModel || "";
      if (resolved || !required) return resolved;
      log(`${roleLabel} model ID is required.`);
    }
  };

  if (models.length === 0) {
    log(`\nNo models auto-detected for ${provider}; enter model ID manually.`);
    return askManual(true);
  }

  const { displayed, hiddenCount } = buildDisplayList(models, provider, defaultModel);
  const normalizedDefault = defaultModel?.startsWith(`${provider}/`)
    ? defaultModel.slice(provider.length + 1)
    : defaultModel;
  const defaultIdx = normalizedDefault ? displayed.findIndex(m => m.id === normalizedDefault) : -1;
  const hasCrossProviderDefault = !!(defaultModel && defaultModel.includes("/") && !defaultModel.startsWith(`${provider}/`));
  const defaultNumber = defaultIdx >= 0 ? defaultIdx + 1 : (hasCrossProviderDefault ? undefined : 1);
  const defaultPrompt = defaultNumber !== undefined ? String(defaultNumber) : defaultModel!;

  log(`\nAvailable models for ${provider} (${models.length} detected):`);
  displayed.forEach((m, idx) => {
    log(`  ${String(idx + 1).padStart(2, " ")}. ${m.id}${formatModelThinkingBadge(m)}`);
  });
  if (hiddenCount > 0) {
    log(`  ... (+${hiddenCount} more; enter 0 to type any model ID, or run "pfa models ${provider}")`);
  }
  log("   0. Enter model ID manually");

  const crossHint = allowCrossProvider ? " / another provider" : "";
  while (true) {
    const raw = (await ask(`Select ${roleLabel} model number (0 to enter manually${crossHint}) [${defaultPrompt}]: `)).trim();
    if (!raw) {
      if (defaultNumber !== undefined) return displayed[defaultNumber - 1]!.id;
      return defaultModel!;
    }
    if (raw === "0") {
      return askManual(true);
    }
    if (/^-?\d+$/.test(raw)) {
      const num = Number(raw);
      if (num >= 1 && num <= displayed.length) {
        return displayed[num - 1]!.id;
      }
      log(`Please enter a number between 0 and ${displayed.length}, or type a model ID directly.`);
      continue;
    }
    return raw;
  }
}

export async function promptThinkingChoice(
  ask: (question: string) => Promise<string>,
  options: ThinkingChoiceOptions,
): Promise<ThinkingLevel | undefined> {
  const log = options.log ?? (line => console.log(line));
  const { roleLabel, modelLabel, levels, known, defaultThinking } = options;
  const titleRole = roleLabel.charAt(0).toUpperCase() + roleLabel.slice(1);

  if (known && (levels.length === 0 || (levels.length === 1 && levels[0] === "off"))) {
    log(`${titleRole} thinking: not supported by ${modelLabel} (skipped).`);
    return undefined;
  }

  let defaultNumber = 0;
  if (defaultThinking && levels.includes(defaultThinking)) {
    defaultNumber = levels.indexOf(defaultThinking) + 1;
  } else if (known) {
    const preferred: ThinkingLevel[] = ["high", "medium", "low"];
    const matched = preferred.find(level => levels.includes(level)) ?? levels.at(-1);
    defaultNumber = matched ? levels.indexOf(matched) + 1 : 0;
  }

  log(known
    ? `\nSupported thinking levels for ${modelLabel}:`
    : `\nThinking levels for ${modelLabel} (not auto-detected; optional):`);
  levels.forEach((level, idx) => {
    log(`  ${String(idx + 1).padStart(2, " ")}. ${level}`);
  });
  log("   0. Skip (use model default)");

  while (true) {
    const raw = (await ask(`Select ${roleLabel} thinking number (0 to skip) [${defaultNumber}]: `)).trim().toLowerCase();
    if (!raw) {
      return defaultNumber === 0 ? undefined : levels[defaultNumber - 1];
    }
    if (raw === "0" || raw === "skip" || raw === "default" || raw === "none") {
      return undefined;
    }
    if (/^-?\d+$/.test(raw)) {
      const num = Number(raw);
      if (num >= 1 && num <= levels.length) {
        return levels[num - 1];
      }
      log(`Please enter a number between 0 and ${levels.length}.`);
      continue;
    }
    const parsed = thinkingSchema.safeParse(raw);
    if (parsed.success && levels.includes(parsed.data)) {
      return parsed.data;
    }
    log(parsed.success
      ? `"${parsed.data}" is not supported by ${modelLabel}. Supported: ${levels.join(", ")} (or 0 to skip).`
      : `Invalid thinking level. Choose 0–${levels.length} or one of: ${levels.join(", ")}.`);
  }
}

async function resolveConfigForWrite(explicit?: string): Promise<{ path: string; raw: RawConfig }> {
  const path = explicit ? expandPath(explicit) : await prepareConfig();
  let raw: RawConfig;
  try { raw = await readRawConfig(path); }
  catch { raw = structuredClone(DEFAULT_CONFIG); }
  return { path, raw };
}

function updateRole(
  current: RoleConfig,
  options: { modelSpec?: string; thinking?: string; prompt?: string },
): RoleConfig {
  const next: RoleConfig = { ...current };
  if (options.modelSpec !== undefined) {
    const trimmed = options.modelSpec.trim();
    if (!trimmed || trimmed === "auto" || trimmed === "default") {
      delete next.provider;
      delete next.model;
    } else {
      const parsed = parseModelSpec(trimmed);
      if (parsed.provider) next.provider = parsed.provider;
      else delete next.provider;
      next.model = parsed.model;
    }
  }
  if (options.thinking !== undefined) {
    const trimmed = options.thinking.trim();
    if (!trimmed || trimmed === "default") delete next.thinking;
    else next.thinking = thinkingSchema.parse(trimmed);
  }
  if (options.prompt !== undefined) {
    next.prompt = options.prompt;
  }
  return next;
}

export async function runAuthCommand(argv: string[]): Promise<void> {
  const sub = argv[0];
  if (!sub || sub === "--help" || sub === "-h") {
    console.log([
      "pfa auth set <provider> [--key <api-key> | --key-stdin] [--base-url <url>] [--api <api>] [--model <id>] [--config /path/config.json]",
      "pfa auth list [--config /path/config.json]",
      "pfa auth remove <provider> [--config /path/config.json]",
      "",
      "Manage API keys in pfa's isolated credential store (independent of any external pi CLI).",
    ].join("\n"));
    return;
  }
  if (sub === "list") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: { config: { type: "string" }, json: { type: "boolean" }, help: { type: "boolean", short: "h" } },
      strict: true, allowPositionals: false,
    });
    if (values.help) {
      console.log("pfa auth list [--config /path/config.json] [--json]");
      return;
    }
    const configPath = values.config ? expandPath(values.config) : defaultConfigPath();
    const config = await loadConfigOrDefault(configPath);
    const entries = await listConfiguredAuth(config.agentDir);
    if (values.json) {
      console.log(JSON.stringify({ agent_dir: config.agentDir, credentials: entries }, null, 2));
      return;
    }
    if (entries.length === 0) {
      console.log(`No API keys configured (store: ${config.agentDir}).`);
      console.log('Run "pfa setup" or "pfa auth set <provider>" to configure one.');
      return;
    }
    console.log(`Managed credential store: ${config.agentDir}`);
    for (const entry of entries) {
      const detail = [
        entry.source,
        ...(entry.envVar ? [entry.envVar] : []),
        ...(entry.baseUrl ? [entry.baseUrl] : []),
      ].join(", ");
      console.log(`  - ${entry.provider}: ${entry.masked} (${detail})`);
    }
    return;
  }

  if (sub === "set") {
    const { values, positionals } = parseArgs({
      args: argv.slice(1),
      options: {
        key: { type: "string" },
        "key-stdin": { type: "boolean" },
        "base-url": { type: "string" },
        api: { type: "string" },
        model: { type: "string" },
        config: { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true, allowPositionals: true,
    });
    if (values.help || positionals.length === 0) {
      console.log("pfa auth set <provider> [--key <api-key> | --key-stdin] [--base-url <url>] [--api <api>] [--model <id>] [--config /path/config.json]");
      if (positionals.length === 0 && !values.help) process.exitCode = 1;
      return;
    }
    const provider = positionals[0]!.trim();
    if (!provider) throw new Error("Provider ID must not be empty.");
    const configPath = values.config ? expandPath(values.config) : defaultConfigPath();
    const config = await loadConfigOrDefault(configPath);
    let apiKey = values.key?.trim();
    if (!apiKey) {
      apiKey = values["key-stdin"] || !process.stdin.isTTY
        ? await readStdinAll()
        : await promptSecret(`API key for ${provider}: `);
    }
    if (!apiKey) throw new Error("API key must not be empty.");
    await setStoredApiKey(config.agentDir, provider, apiKey);
    if (values["base-url"]) {
      await upsertCustomProvider(config.agentDir, {
        provider,
        baseUrl: values["base-url"],
        api: values.api,
        modelId: values.model,
      });
    }
    console.log(`Saved API key for "${provider}" (${maskSecret(apiKey)}) in ${config.agentDir}`);
    if (values["base-url"]) {
      console.log(`Saved custom endpoint for "${provider}": ${values["base-url"]}`);
    }
    return;
  }

  if (sub === "remove" || sub === "rm" || sub === "delete") {
    const { values, positionals } = parseArgs({
      args: argv.slice(1),
      options: { config: { type: "string" }, help: { type: "boolean", short: "h" } },
      strict: true, allowPositionals: true,
    });
    if (values.help || positionals.length === 0) {
      console.log("pfa auth remove <provider> [--config /path/config.json]");
      if (positionals.length === 0 && !values.help) process.exitCode = 1;
      return;
    }
    const provider = positionals[0]!.trim();
    const configPath = values.config ? expandPath(values.config) : defaultConfigPath();
    const config = await loadConfigOrDefault(configPath);
    const removedKey = await removeStoredApiKey(config.agentDir, provider);
    const removedModel = await removeCustomProvider(config.agentDir, provider);
    if (!removedKey && !removedModel) {
      console.log(`No stored credential found for "${provider}".`);
      return;
    }
    console.log(`Removed stored credential for "${provider}".`);
    return;
  }

  throw new Error(`Unknown auth subcommand: ${sub}. Use "set", "list", or "remove".`);
}

export async function runConfigCommand(argv: string[]): Promise<void> {
  const sub = argv[0] || "show";
  if (sub === "--help" || sub === "-h") {
    console.log([
      "pfa config show [--config /path/config.json]",
      "pfa config set [--executor <provider/model>] [--executor-thinking <level>] [--reviewer <provider/model>] [--reviewer-thinking <level>] [--reviewer-enabled <true|false>] [--config /path/config.json]",
    ].join("\n"));
    return;
  }
  if (sub === "show") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: { config: { type: "string" }, help: { type: "boolean", short: "h" } },
      strict: true, allowPositionals: false,
    });
    if (values.help) {
      console.log("pfa config show [--config /path/config.json]");
      return;
    }
    const configPath = values.config ? expandPath(values.config) : defaultConfigPath();
    const effective = await loadConfigOrDefault(configPath);
    console.log(JSON.stringify({ config_path: configPath, ...effective }, null, 2));
    return;
  }
  if (sub === "set") {
    const { values } = parseArgs({
      args: argv.slice(1),
      options: {
        config: { type: "string" },
        executor: { type: "string" },
        "executor-thinking": { type: "string" },
        reviewer: { type: "string" },
        "reviewer-thinking": { type: "string" },
        "reviewer-enabled": { type: "string" },
        help: { type: "boolean", short: "h" },
      },
      strict: true, allowPositionals: false,
    });
    if (values.help) {
      console.log("pfa config set [--executor <provider/model>] [--executor-thinking <level>] [--reviewer <provider/model>] [--reviewer-thinking <level>] [--reviewer-enabled <true|false>] [--config /path/config.json]");
      return;
    }
    const { path, raw } = await resolveConfigForWrite(values.config);
    raw.roles.executor = updateRole(raw.roles.executor, {
      modelSpec: values.executor,
      thinking: values["executor-thinking"],
    });
    const revEnabled = values["reviewer-enabled"]?.trim().toLowerCase();
    if (revEnabled === "false" || revEnabled === "0" || revEnabled === "no") {
      raw.roles.reviewer = { enabled: false };
    } else if (
      revEnabled === "true" || revEnabled === "1" || revEnabled === "yes" ||
      values.reviewer !== undefined || values["reviewer-thinking"] !== undefined
    ) {
      const base: RoleConfig = raw.roles.reviewer.enabled
        ? {
            provider: raw.roles.reviewer.provider,
            model: raw.roles.reviewer.model,
            thinking: raw.roles.reviewer.thinking,
            prompt: raw.roles.reviewer.prompt,
          }
        : { prompt: DEFAULT_CONFIG.roles.reviewer.enabled ? DEFAULT_CONFIG.roles.reviewer.prompt : "" };
      raw.roles.reviewer = {
        enabled: true,
        ...updateRole(base, {
          modelSpec: values.reviewer,
          thinking: values["reviewer-thinking"],
        }),
      };
    }
    await saveConfig(path, raw);
    console.log(`Updated config: ${path}`);
    return;
  }
  throw new Error(`Unknown config subcommand: ${sub}. Use "show" or "set".`);
}

export async function runModelsCommand(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    options: {
      config: { type: "string" },
      all: { type: "boolean" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    strict: true, allowPositionals: true,
  });
  if (values.help) {
    console.log("pfa models [provider] [--all] [--json] [--config /path/config.json]");
    return;
  }
  const configPath = values.config ? expandPath(values.config) : defaultConfigPath();
  const config = await loadConfigOrDefault(configPath);
  const runtime = await createManagedRuntime(config);
  try {
    const providerFilter = positionals[0]?.trim();
    const models = values.all || providerFilter
      ? runtime.getModels(providerFilter)
      : await runtime.getAvailable();
    if (values.json) {
      console.log(JSON.stringify(models.map(m => ({
        provider: m.provider,
        id: m.id,
        name: m.name,
        reasoning: m.reasoning,
        thinking_levels: getModelThinkingLevels(m),
      })), null, 2));
      return;
    }
    if (models.length === 0) {
      console.log(providerFilter
        ? `No models found for provider "${providerFilter}".`
        : 'No authenticated models available. Run "pfa setup" or pass "--all" to browse all built-in models.');
      return;
    }
    for (const model of models) {
      const badge = formatModelThinkingBadge({ reasoning: model.reasoning, thinkingLevels: getModelThinkingLevels(model) });
      console.log(`${model.provider}/${model.id}${badge}`);
    }
  } finally {
    await runtime.settleCredentialWrites().catch(() => {});
  }
}

export async function runStatusCommand(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      config: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
    },
    strict: true, allowPositionals: false,
  });
  if (values.help) {
    console.log("pfa status [--config /path/config.json] [--json]");
    return;
  }
  const configPath = values.config ? expandPath(values.config) : defaultConfigPath();
  const config = await loadConfigOrDefault(configPath);
  const credentials = await listConfiguredAuth(config.agentDir);
  const runtime = await createManagedRuntime(config);
  let executorStatus: { ok: boolean; model?: string; thinking?: string; error?: string };
  let reviewerStatus: { enabled: boolean; ok: boolean; model?: string; thinking?: string; error?: string };
  try {
    try {
      const m = await resolveRoleModel(runtime, config.roles.executor);
      executorStatus = { ok: true, model: `${m.provider}/${m.id}`, ...(config.roles.executor.thinking ? { thinking: config.roles.executor.thinking } : {}) };
    } catch (err) {
      executorStatus = { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
    if (!config.roles.reviewer.enabled) {
      reviewerStatus = { enabled: false, ok: true };
    } else {
      try {
        const m = await resolveRoleModel(runtime, config.roles.reviewer);
        reviewerStatus = { enabled: true, ok: true, model: `${m.provider}/${m.id}`, ...(config.roles.reviewer.thinking ? { thinking: config.roles.reviewer.thinking } : {}) };
      } catch (err) {
        reviewerStatus = { enabled: true, ok: false, error: err instanceof Error ? err.message : String(err) };
      }
    }
  } finally {
    await runtime.settleCredentialWrites().catch(() => {});
  }

  const report = {
    config_path: configPath,
    agent_dir: config.agentDir,
    state_dir: config.stateDir,
    credentials,
    executor: executorStatus,
    reviewer: reviewerStatus,
  };
  if (values.json) {
    console.log(JSON.stringify(report, null, 2));
    return;
  }
  console.log(`Config:      ${report.config_path}`);
  console.log(`Auth store:  ${report.agent_dir}`);
  console.log(`State dir:   ${report.state_dir}`);
  console.log(`Credentials: ${credentials.length === 0 ? "(none)" : credentials.map(c => `${c.provider} (${c.source})`).join(", ")}`);
  console.log(`Executor:    ${executorStatus.ok ? `${executorStatus.model}${executorStatus.thinking ? ` [thinking: ${executorStatus.thinking}]` : ""}` : `NOT READY — ${executorStatus.error}`}`);
  console.log(`Reviewer:    ${!reviewerStatus.enabled ? "disabled" : reviewerStatus.ok ? `${reviewerStatus.model}${reviewerStatus.thinking ? ` [thinking: ${reviewerStatus.thinking}]` : ""}` : `NOT READY — ${reviewerStatus.error}`}`);
  if (!executorStatus.ok || (reviewerStatus.enabled && !reviewerStatus.ok)) {
    process.exitCode = 1;
  }
}

export async function runEnvCommand(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: { config: { type: "string" }, help: { type: "boolean", short: "h" } },
    strict: true, allowPositionals: false,
  });
  if (values.help) {
    console.log([
      "pfa env [--config /path/config.json]",
      "",
      "Print .env lines for pasting into Antigravity Web Settings > Environment (global).",
    ].join("\n"));
    return;
  }
  const configPath = values.config ? expandPath(values.config) : defaultConfigPath();
  const config = await loadConfigOrDefault(configPath);
  const output = await formatEnvExport(config);
  if (!output.trim()) {
    console.error('No configured credentials or models to export. Run "pfa setup" first.');
    process.exitCode = 1;
    return;
  }
  process.stdout.write(output);
}

export async function runSetupCommand(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      config: { type: "string" },
      provider: { type: "string" },
      key: { type: "string" },
      "key-stdin": { type: "boolean" },
      "base-url": { type: "string" },
      api: { type: "string" },
      executor: { type: "string" },
      "executor-thinking": { type: "string" },
      reviewer: { type: "string" },
      "reviewer-thinking": { type: "string" },
      "reviewer-enabled": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
    strict: true, allowPositionals: false,
  });
  if (values.help) {
    console.log([
      "pfa setup [--config /path/config.json]",
      "pfa setup --provider <id> [--key <key> | --key-stdin] [--base-url <url>] [--executor <model>] [--executor-thinking <level>] [--reviewer <model>] [--reviewer-thinking <level>]",
      "",
      "Interactive (or flag-driven) one-time setup for pfa's managed Pi SDK.",
    ].join("\n"));
    return;
  }

  const { path, raw } = await resolveConfigForWrite(values.config);
  const effective = await loadConfigOrDefault(path);

  // Non-interactive mode when flags are supplied.
  if (values.provider) {
    const provider = values.provider.trim();
    let apiKey = values.key?.trim();
    if (!apiKey && (values["key-stdin"] || !process.stdin.isTTY)) {
      apiKey = await readStdinAll();
    }
    if (!apiKey) {
      apiKey = await promptSecret(`API key for ${provider}: `);
    }
    if (!apiKey) throw new Error("API key must not be empty.");
    await setStoredApiKey(effective.agentDir, provider, apiKey);
    const execModel = values.executor?.trim();
    const revModel = values.reviewer?.trim();
    if (values["base-url"]) {
      const firstModel = execModel?.includes("/") ? execModel.slice(execModel.indexOf("/") + 1) : execModel;
      await upsertCustomProvider(effective.agentDir, {
        provider,
        baseUrl: values["base-url"],
        api: values.api,
        modelId: firstModel,
      });
    }
    if (execModel) {
      const fullExec = execModel.includes("/") ? execModel : `${provider}/${execModel}`;
      raw.roles.executor = updateRole(raw.roles.executor, { modelSpec: fullExec, thinking: values["executor-thinking"] });
    } else if (values["executor-thinking"]) {
      raw.roles.executor = updateRole(raw.roles.executor, { thinking: values["executor-thinking"] });
    }
    const revEnabled = values["reviewer-enabled"]?.trim().toLowerCase();
    if (revEnabled === "false" || revEnabled === "0") {
      raw.roles.reviewer = { enabled: false };
    } else if (revModel || values["reviewer-thinking"] || revEnabled === "true") {
      const base: RoleConfig = raw.roles.reviewer.enabled
        ? { provider: raw.roles.reviewer.provider, model: raw.roles.reviewer.model, thinking: raw.roles.reviewer.thinking, prompt: raw.roles.reviewer.prompt }
        : { prompt: DEFAULT_CONFIG.roles.reviewer.enabled ? DEFAULT_CONFIG.roles.reviewer.prompt : "" };
      const fullRev = revModel ? (revModel.includes("/") ? revModel : `${provider}/${revModel}`) : undefined;
      raw.roles.reviewer = { enabled: true, ...updateRole(base, { modelSpec: fullRev, thinking: values["reviewer-thinking"] }) };
    }
    await saveConfig(path, raw);
    console.log(`Setup complete. Config: ${path} | Auth store: ${effective.agentDir}`);
    return;
  }

  if (!process.stdin.isTTY) {
    throw new Error('Interactive setup requires a TTY. Pass flags (e.g. "pfa setup --provider openai --key-stdin --executor gpt-4.1") or see "pfa setup --help".');
  }

  const prompter = createTtyPrompter();
  const ask = prompter.ask;
  try {
    console.log("Pi for Antigravity (pfa) — Managed SDK Setup\n");
    console.log("Popular built-in providers:");
    POPULAR_PROVIDERS.forEach((p, idx) => {
      const envName = primaryProviderEnvVar(p);
      console.log(`  ${String(idx + 1).padStart(2, " ")}. ${p}${envName ? ` (${envName})` : ""}`);
    });
    console.log(`  ${POPULAR_PROVIDERS.length + 1}. custom (OpenAI-compatible endpoint)\n`);

    const choice = (await ask("Select provider number or enter any built-in provider ID [1]: ")).trim() || "1";
    let provider: string;
    let isCustom = false;
    const numeric = Number(choice);
    if (Number.isInteger(numeric) && numeric >= 1 && numeric <= POPULAR_PROVIDERS.length) {
      provider = POPULAR_PROVIDERS[numeric - 1]!;
    } else if (numeric === POPULAR_PROVIDERS.length + 1 || choice.toLowerCase() === "custom") {
      isCustom = true;
      provider = (await ask("Custom provider ID [custom]: ")).trim() || "custom";
    } else {
      provider = choice;
    }

    let customBaseUrl: string | undefined;
    let customApi = "openai-completions";
    if (isCustom) {
      customBaseUrl = (await ask("Base URL (e.g. https://api.example.com/v1): ")).trim();
      if (!customBaseUrl) throw new Error("Base URL is required for custom providers.");
      customApi = (await ask("API protocol [openai-completions]: ")).trim() || "openai-completions";
    }

    const storedAuth = await readAuthFile(effective.agentDir);
    const hasExisting = provider in storedAuth;
    const apiKey = await prompter.askSecret(
      hasExisting
        ? `API key for ${provider} (input hidden; press Enter to keep existing): `
        : `API key for ${provider} (input hidden): `,
    );
    const existingKey = storedAuth[provider]?.key;
    const activeKey = apiKey || (typeof existingKey === "string" ? existingKey : undefined);
    if (apiKey) {
      console.log(`API key received (${maskSecret(apiKey)}).`);
      await setStoredApiKey(effective.agentDir, provider, apiKey);
    } else if (!hasExisting) {
      throw new Error("API key is required.");
    } else {
      console.log("Keeping existing API key.");
    }

    if (isCustom && customBaseUrl) {
      await upsertCustomProvider(effective.agentDir, { provider, baseUrl: customBaseUrl, api: customApi });
    }

    console.log(`\nProbing available models for ${provider}...`);
    const refreshedConfig = await loadConfigOrDefault(path);
    const providerModels = await discoverSetupModels({
      config: refreshedConfig,
      provider,
      apiKey: activeKey,
      customBaseUrl,
    });

    const defaultExec = raw.roles.executor.provider === provider && raw.roles.executor.model
      ? raw.roles.executor.model
      : providerModels[0]?.id;
    const execInput = await promptModelChoice(ask, {
      roleLabel: "executor",
      provider,
      models: providerModels,
      defaultModel: defaultExec,
    });
    if (!execInput) throw new Error("Executor model ID is required.");
    const execThinkingInfo = await discoverModelThinkingLevels({
      config: refreshedConfig,
      provider,
      modelSpec: execInput,
      discoveredModels: providerModels,
      isCustom,
    });
    const execThinking = await promptThinkingChoice(ask, {
      roleLabel: "executor",
      modelLabel: execThinkingInfo.modelLabel,
      levels: execThinkingInfo.levels,
      known: execThinkingInfo.known,
      defaultThinking: raw.roles.executor.thinking,
    });

    console.log("");
    const revEnabledInput = (await ask("Enable independent read-only reviewer? [Y/n]: ")).trim().toLowerCase();
    const reviewerEnabled = revEnabledInput !== "n" && revEnabledInput !== "no";

    raw.roles.executor = updateRole(raw.roles.executor, {
      modelSpec: execInput.includes("/") ? execInput : `${provider}/${execInput}`,
      thinking: execThinking ?? "",
    });

    if (!reviewerEnabled) {
      raw.roles.reviewer = { enabled: false };
    } else {
      const defaultRev = raw.roles.reviewer.enabled && raw.roles.reviewer.model
        ? (raw.roles.reviewer.provider && raw.roles.reviewer.provider !== provider
            ? `${raw.roles.reviewer.provider}/${raw.roles.reviewer.model}`
            : raw.roles.reviewer.model)
        : execInput;
      const revInput = await promptModelChoice(ask, {
        roleLabel: "reviewer",
        provider,
        models: providerModels,
        defaultModel: defaultRev,
        allowCrossProvider: true,
      });
      const revThinkingInfo = await discoverModelThinkingLevels({
        config: refreshedConfig,
        provider,
        modelSpec: revInput,
        discoveredModels: providerModels,
        isCustom,
      });
      const revThinkingDefault = (raw.roles.reviewer.enabled && raw.roles.reviewer.thinking) || execThinking;
      const revThinking = await promptThinkingChoice(ask, {
        roleLabel: "reviewer",
        modelLabel: revThinkingInfo.modelLabel,
        levels: revThinkingInfo.levels,
        known: revThinkingInfo.known,
        defaultThinking: revThinkingDefault,
      });
      const base: RoleConfig = raw.roles.reviewer.enabled
        ? { provider: raw.roles.reviewer.provider, model: raw.roles.reviewer.model, thinking: raw.roles.reviewer.thinking, prompt: raw.roles.reviewer.prompt }
        : { prompt: DEFAULT_CONFIG.roles.reviewer.enabled ? DEFAULT_CONFIG.roles.reviewer.prompt : "" };
      raw.roles.reviewer = {
        enabled: true,
        ...updateRole(base, {
          modelSpec: revInput.includes("/") ? revInput : `${provider}/${revInput}`,
          thinking: revThinking ?? "",
        }),
      };
    }

    if (isCustom && customBaseUrl) {
      await upsertCustomProvider(effective.agentDir, { provider, baseUrl: customBaseUrl, api: customApi, modelId: raw.roles.executor.model });
      if (raw.roles.reviewer.enabled && raw.roles.reviewer.provider === provider && raw.roles.reviewer.model) {
        await upsertCustomProvider(effective.agentDir, { provider, baseUrl: customBaseUrl, api: customApi, modelId: raw.roles.reviewer.model });
      }
    }

    await saveConfig(path, raw);
    console.log(`\nSaved config: ${path}`);
    console.log(`Managed auth: ${effective.agentDir}`);
    console.log('Tip: run "pfa status" to verify, or "pfa env" to export variables for Antigravity Web / Remote Agents.');
  } finally {
    prompter.close();
  }
}
