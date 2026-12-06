import {
  createAgentSession,
  DefaultResourceLoader,
  ModelRuntime,
  SessionManager,
  SettingsManager,
} from "@earendil-works/pi-coding-agent";
import {
  authFilePath,
  createCustomModelEntry,
  modelsFilePath,
  normalizeCustomModelEntry,
  parseCustomProviderEnv,
  primaryProviderEnvVar,
  PROVIDER_ENV_VARS,
  readModelsFile,
  resolveEnvApiKey,
} from "./auth.js";
import type { Config, RoleConfig, ThinkingLevel } from "./config.js";
import { createSessionProgressTracker } from "./progress.js";
import type { ProgressSink } from "./progress.js";
import { findLatestSessionFile } from "./sessions.js";
import type { Role, Session } from "./sessions.js";

export const FULL_TOOL_NAMES = ["read", "bash", "edit", "write", "grep", "find", "ls"];
export const READ_ONLY_TOOL_NAMES = ["read", "grep", "find", "ls"];
export const ALL_THINKING_LEVELS: readonly ThinkingLevel[] = ["off", "minimal", "low", "medium", "high", "xhigh", "max"];

export function getModelThinkingLevels(
  model: { reasoning?: boolean; thinkingLevelMap?: Readonly<Record<string, unknown>> } | undefined,
): ThinkingLevel[] {
  if (!model) return [...ALL_THINKING_LEVELS];
  if (!model.reasoning) return ["off"];
  const levels = ALL_THINKING_LEVELS.filter(level => {
    const mapped = model.thinkingLevelMap?.[level];
    if (mapped === null) return false;
    if (level === "xhigh" || level === "max") return mapped !== undefined;
    return true;
  });
  return levels.length > 0 ? levels : ["off"];
}

export interface ModelRef {
  provider?: string;
  model?: string;
}

function collectExtraModelIds(
  providerId: string,
  config: Config,
  extraRefs: readonly ModelRef[] = [],
): string[] {
  const ids = new Set<string>();
  const maybeAdd = (ref: ModelRef) => {
    if (ref.model && (!ref.provider || ref.provider === providerId)) {
      ids.add(ref.model);
    }
  };
  maybeAdd(config.roles.executor);
  if (config.roles.reviewer.enabled) maybeAdd(config.roles.reviewer);
  for (const ref of extraRefs) maybeAdd(ref);
  return [...ids];
}

export async function createManagedRuntime(
  config: Config,
  env: NodeJS.ProcessEnv = process.env,
  extraRefs: readonly ModelRef[] = [],
): Promise<ModelRuntime> {
  const authPath = authFilePath(config.agentDir);
  const modelsPath = modelsFilePath(config.agentDir);
  const runtime = await ModelRuntime.create({
    authPath,
    modelsPath,
    refreshOnCreate: false,
  });

  // Allow referencing arbitrary model IDs on stored custom OpenAI-compatible providers.
  const storedModels = await readModelsFile(config.agentDir);
  for (const [providerId, entry] of Object.entries(storedModels.providers)) {
    const referenced = collectExtraModelIds(providerId, config, extraRefs);
    const missing = referenced.filter(id => !entry.models.some(m => m.id === id));
    if (missing.length > 0) {
      runtime.registerProvider(providerId, {
        name: entry.name || providerId,
        baseUrl: entry.baseUrl,
        api: entry.api || "openai-completions",
        models: [...entry.models.map(normalizeCustomModelEntry), ...missing.map(createCustomModelEntry)],
      });
    }
  }

  // Register env-only custom OpenAI-compatible provider (PFA_BASE_URL + PFA_API_KEY) for zero-file remote usage.
  const customEnv = parseCustomProviderEnv(env);
  if (customEnv) {
    const existing = (storedModels.providers[customEnv.provider]?.models ?? []).map(normalizeCustomModelEntry);
    const referenced = collectExtraModelIds(customEnv.provider, config, extraRefs);
    const modelMap = new Map(existing.map(m => [m.id, m]));
    for (const id of referenced) {
      if (!modelMap.has(id)) modelMap.set(id, createCustomModelEntry(id));
    }
    if (modelMap.size === 0) {
      modelMap.set("default", createCustomModelEntry("default"));
    }
    runtime.registerProvider(customEnv.provider, {
      name: customEnv.provider,
      baseUrl: customEnv.baseUrl,
      api: customEnv.api,
      apiKey: customEnv.apiKey,
      models: [...modelMap.values()],
    });
    await runtime.setRuntimeApiKey(customEnv.provider, customEnv.apiKey);
  }

  // Ensure environment API keys ALWAYS take precedence over stored auth.json.
  for (const providerId of Object.keys(PROVIDER_ENV_VARS)) {
    const hit = resolveEnvApiKey(providerId, env);
    if (hit) {
      await runtime.setRuntimeApiKey(providerId, hit.key);
    }
  }

  await runtime.refresh({ allowNetwork: false });
  return runtime;
}

function formatMissingAuthError(provider?: string): Error {
  if (provider) {
    const envVar = primaryProviderEnvVar(provider);
    const envHint = envVar
      ? `or set ${envVar} in your environment`
      : "or set PFA_BASE_URL + PFA_API_KEY in your environment";
    return new Error(
      `No API key configured for provider "${provider}". Run "pfa setup" (or "pfa auth set ${provider}") locally, ${envHint}.`,
    );
  }
  return new Error(
    'No provider API key is configured. Run "pfa setup" locally, or set a provider API key environment variable (e.g. OPENAI_API_KEY, ANTHROPIC_API_KEY, OPENROUTER_API_KEY, ZAI_CODING_CN_API_KEY, or PFA_BASE_URL + PFA_API_KEY).',
  );
}

export async function resolveRoleModel(
  runtime: ModelRuntime,
  roleConfig: Pick<RoleConfig, "provider" | "model">,
) {
  if (roleConfig.provider && roleConfig.model) {
    const model = runtime.getModel(roleConfig.provider, roleConfig.model);
    if (!model) {
      const providerExists = !!runtime.getProvider(roleConfig.provider);
      throw new Error(
        providerExists
          ? `Model "${roleConfig.model}" was not found for provider "${roleConfig.provider}". Run "pfa models ${roleConfig.provider}" to inspect available models.`
          : `Unknown provider "${roleConfig.provider}". Run "pfa models --all" or configure a custom provider with "pfa auth set ${roleConfig.provider} --base-url <url>".`,
      );
    }
    const auth = await runtime.getAuth(model);
    if (!auth) throw formatMissingAuthError(roleConfig.provider);
    return model;
  }

  const available = await runtime.getAvailable();
  if (roleConfig.model) {
    const matched = available.find(m => m.id === roleConfig.model);
    if (matched) return matched;
    const anyMatch = runtime.getModels().find(m => m.id === roleConfig.model);
    if (anyMatch) throw formatMissingAuthError(anyMatch.provider);
    throw new Error(`Model "${roleConfig.model}" was not found in any configured provider. Specify provider/model or run "pfa models".`);
  }

  if (available.length > 0) return available[0]!;
  throw formatMissingAuthError();
}

export interface SdkTurnRequest {
  role: Role;
  session: Session;
  sessionDir: string;
  cwd: string;
  prompt: string;
  systemPrompt: string;
  readOnly: boolean;
  config: Config;
  signal?: AbortSignal;
  onProgress?: ProgressSink;
  env?: NodeJS.ProcessEnv;
}

export interface SdkTurnResult {
  cancelled: boolean;
  error?: string;
  toolCalls: number;
  sessionFile?: string;
  provider?: string;
  model?: string;
  thinking?: string;
  fallbackText: string;
}

export async function executePiSdkTurn(request: SdkTurnRequest): Promise<SdkTurnResult> {
  const env = request.env ?? process.env;
  const runtime = await createManagedRuntime(request.config, env, [request.session.config]);
  try {
    const model = await resolveRoleModel(runtime, request.session.config);
    const settingsManager = SettingsManager.inMemory({
      ...(request.session.config.thinking ? { defaultThinkingLevel: request.session.config.thinking } : {}),
    });
    const resourceLoader = new DefaultResourceLoader({
      cwd: request.cwd,
      agentDir: request.config.agentDir,
      settingsManager,
      noExtensions: true,
      noSkills: true,
      noPromptTemplates: true,
      noThemes: true,
      appendSystemPrompt: [request.systemPrompt],
    });
    await resourceLoader.reload();

    const existingFile = await findLatestSessionFile(request.sessionDir);
    const sessionManager = existingFile
      ? SessionManager.open(existingFile, request.sessionDir, request.cwd)
      : SessionManager.create(request.cwd, request.sessionDir, { id: request.session.id });

    const tools = request.role === "reviewer" || request.readOnly ? READ_ONLY_TOOL_NAMES : FULL_TOOL_NAMES;
    const { session } = await createAgentSession({
      cwd: request.cwd,
      agentDir: request.config.agentDir,
      modelRuntime: runtime,
      model,
      ...(request.session.config.thinking ? { thinkingLevel: request.session.config.thinking } : {}),
      tools,
      resourceLoader,
      sessionManager,
      settingsManager,
    });

    const initialModel = `${model.provider}/${model.id}`;
    const tracker = createSessionProgressTracker({
      cwd: request.cwd,
      emit: request.onProgress,
      initialModel,
    });
    const unsubscribe = session.subscribe(event => tracker.handleEvent(event));

    let aborted = false;
    const onAbort = () => {
      aborted = true;
      void session.abort().catch(() => {});
    };
    if (request.signal?.aborted) {
      onAbort();
    } else {
      request.signal?.addEventListener("abort", onAbort, { once: true });
    }

    let error: string | undefined;
    let sessionFile: string | undefined;
    let activeProvider = model.provider;
    let activeModelId = model.id;
    let thinking: string | undefined;
    let fallbackText = "";
    try {
      if (!aborted) {
        await session.prompt(request.prompt, { expandPromptTemplates: false });
      }
    } catch (err) {
      if (!aborted && !request.signal?.aborted) {
        error = err instanceof Error ? err.message : String(err);
      }
    } finally {
      request.signal?.removeEventListener("abort", onAbort);
      unsubscribe();
      sessionFile = session.sessionFile;
      if (session.model) {
        activeProvider = session.model.provider;
        activeModelId = session.model.id;
      }
      thinking = session.thinkingLevel;
      fallbackText = session.getLastAssistantText() ?? "";
      session.dispose();
    }
    return {
      cancelled: aborted || !!request.signal?.aborted,
      ...(error ? { error } : {}),
      toolCalls: tracker.toolCalls,
      sessionFile,
      provider: activeProvider,
      model: activeModelId,
      thinking,
      fallbackText,
    };
  } finally {
    await runtime.settleCredentialWrites().catch(() => {});
  }
}
