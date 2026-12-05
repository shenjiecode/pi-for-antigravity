import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import {
  formatEnvExport,
  listConfiguredAuth,
  maskSecret,
  primaryProviderEnvVar,
  readAuthFile,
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
import type { RawConfig, RoleConfig, ThinkingLevel } from "./config.js";
import { createManagedRuntime, resolveRoleModel } from "./runtime.js";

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

async function readStdinAll(): Promise<string> {
  let data = "";
  process.stdin.setEncoding("utf8");
  for await (const chunk of process.stdin) data += chunk;
  return data.trim();
}

async function promptSecret(promptText: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stdout.isTTY) {
    return readStdinAll();
  }
  return new Promise((resolvePromise, reject) => {
    const stdin = process.stdin;
    const stdout = process.stdout;
    stdout.write(promptText);
    const wasRaw = stdin.isRaw;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    const cleanup = () => {
      stdin.off("data", onData);
      stdin.setRawMode(!!wasRaw);
      stdin.pause();
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\u0003") {
          cleanup();
          stdout.write("\n");
          reject(new Error("Setup cancelled."));
          return;
        }
        if (ch === "\r" || ch === "\n") {
          cleanup();
          stdout.write("\n");
          resolvePromise(value.trim());
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          if (value.length > 0) value = value.slice(0, -1);
          continue;
        }
        value += ch;
      }
    };
    stdin.on("data", onData);
  });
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
      console.log(JSON.stringify(models.map(m => ({ provider: m.provider, id: m.id, name: m.name, reasoning: m.reasoning })), null, 2));
      return;
    }
    if (models.length === 0) {
      console.log(providerFilter
        ? `No models found for provider "${providerFilter}".`
        : 'No authenticated models available. Run "pfa setup" or pass "--all" to browse all built-in models.');
      return;
    }
    for (const model of models) {
      console.log(`${model.provider}/${model.id}${model.reasoning ? " [reasoning]" : ""}`);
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

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    console.log("Pi for Antigravity (pfa) — Managed SDK Setup\n");
    console.log("Popular built-in providers:");
    POPULAR_PROVIDERS.forEach((p, idx) => {
      const envName = primaryProviderEnvVar(p);
      console.log(`  ${String(idx + 1).padStart(2, " ")}. ${p}${envName ? ` (${envName})` : ""}`);
    });
    console.log(`  ${POPULAR_PROVIDERS.length + 1}. custom (OpenAI-compatible endpoint)\n`);

    const choice = (await rl.question("Select provider number or enter any built-in provider ID [1]: ")).trim() || "1";
    let provider: string;
    let isCustom = false;
    const numeric = Number(choice);
    if (Number.isInteger(numeric) && numeric >= 1 && numeric <= POPULAR_PROVIDERS.length) {
      provider = POPULAR_PROVIDERS[numeric - 1]!;
    } else if (numeric === POPULAR_PROVIDERS.length + 1 || choice.toLowerCase() === "custom") {
      isCustom = true;
      provider = (await rl.question("Custom provider ID [custom]: ")).trim() || "custom";
    } else {
      provider = choice;
    }

    let customBaseUrl: string | undefined;
    let customApi = "openai-completions";
    if (isCustom) {
      customBaseUrl = (await rl.question("Base URL (e.g. https://api.example.com/v1): ")).trim();
      if (!customBaseUrl) throw new Error("Base URL is required for custom providers.");
      customApi = (await rl.question("API protocol [openai-completions]: ")).trim() || "openai-completions";
    }

    const storedAuth = await readAuthFile(effective.agentDir);
    const hasExisting = provider in storedAuth;
    rl.pause();
    const apiKey = await promptSecret(
      hasExisting
        ? `API key for ${provider} (press Enter to keep existing): `
        : `API key for ${provider}: `,
    );
    rl.resume();
    if (apiKey) {
      await setStoredApiKey(effective.agentDir, provider, apiKey);
    } else if (!hasExisting) {
      throw new Error("API key is required.");
    }

    if (isCustom && customBaseUrl) {
      await upsertCustomProvider(effective.agentDir, { provider, baseUrl: customBaseUrl, api: customApi });
    }

    const runtime = await createManagedRuntime(await loadConfigOrDefault(path));
    const providerModels = runtime.getModels(provider);
    await runtime.settleCredentialWrites().catch(() => {});

    if (providerModels.length > 0) {
      console.log(`\nSample models for ${provider}: ${providerModels.slice(0, 8).map(m => m.id).join(", ")}${providerModels.length > 8 ? ` (+${providerModels.length - 8} more)` : ""}`);
    }
    const defaultExec = raw.roles.executor.provider === provider && raw.roles.executor.model
      ? raw.roles.executor.model
      : providerModels[0]?.id ?? "";
    const execInput = (await rl.question(`Executor model ID${defaultExec ? ` [${defaultExec}]` : ""}: `)).trim() || defaultExec;
    if (!execInput) throw new Error("Executor model ID is required.");
    const execThinkingDefault = raw.roles.executor.thinking ?? "high";
    const execThinking = (await rl.question(`Executor thinking (off/minimal/low/medium/high/xhigh/max) [${execThinkingDefault}]: `)).trim() || execThinkingDefault;

    const revEnabledInput = (await rl.question("Enable independent read-only reviewer? [Y/n]: ")).trim().toLowerCase();
    const reviewerEnabled = revEnabledInput !== "n" && revEnabledInput !== "no";

    raw.roles.executor = updateRole(raw.roles.executor, {
      modelSpec: execInput.includes("/") ? execInput : `${provider}/${execInput}`,
      thinking: execThinking as ThinkingLevel,
    });

    if (!reviewerEnabled) {
      raw.roles.reviewer = { enabled: false };
    } else {
      const defaultRev = raw.roles.reviewer.enabled && raw.roles.reviewer.model
        ? (raw.roles.reviewer.provider ? `${raw.roles.reviewer.provider}/${raw.roles.reviewer.model}` : raw.roles.reviewer.model)
        : `${provider}/${execInput}`;
      const revInput = (await rl.question(`Reviewer model [${defaultRev}]: `)).trim() || defaultRev;
      const revThinkingDefault = (raw.roles.reviewer.enabled && raw.roles.reviewer.thinking) || execThinking;
      const revThinking = (await rl.question(`Reviewer thinking [${revThinkingDefault}]: `)).trim() || revThinkingDefault;
      const base: RoleConfig = raw.roles.reviewer.enabled
        ? { provider: raw.roles.reviewer.provider, model: raw.roles.reviewer.model, thinking: raw.roles.reviewer.thinking, prompt: raw.roles.reviewer.prompt }
        : { prompt: DEFAULT_CONFIG.roles.reviewer.enabled ? DEFAULT_CONFIG.roles.reviewer.prompt : "" };
      raw.roles.reviewer = {
        enabled: true,
        ...updateRole(base, {
          modelSpec: revInput.includes("/") ? revInput : `${provider}/${revInput}`,
          thinking: revThinking as ThinkingLevel,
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
    rl.close();
  }
}
