# Pi for Antigravity

<img src="integrations/antigravity/assets/logo.png" alt="Pi for Antigravity logo" width="128" height="128">

[English](README.md) · [简体中文](zh.md)

**Local pi execution and optional code review for Antigravity.**

The GitHub repository is `pi-for-antigravity`. Existing package/plugin IDs, MCP tool namespaces, configuration paths, and release asset names remain `pi-agents-mcp` for compatibility.

An unofficial Antigravity App / CLI plugin with two MCP tools:

- **`execute`** — delegate investigation, edits, refactoring, tests, and log analysis to pi.
- **`review`** — request an independent, read-only review of one change or several related changes.

Antigravity keeps planning, coordination, and final judgment. Its native tools, Browser capability, and other subagents remain available.

## Deliberately small scope

This project provides a small execution-and-review interface to **your existing local pi installation**. It is intentionally not a general-purpose agent platform or a configurable interface to every pi feature.

| This plugin handles | You, pi, or the host handle |
| --- | --- |
| Two MCP tools and a short delegation rule | Planning, task splitting, coordination, and acceptance |
| Launching the installed pi CLI and returning its result | Installing/updating pi and configuring its providers |
| Essential role settings: model, thinking, additional instructions, optional reviewer | Model accounts, login, API keys, subscriptions, and usage charges |
| Executor session continuation and fresh read-only reviews | Deciding when to review, retry, change strategy, or take over |
| Process errors, cancellation, and local output records | Host permissions, OS permissions, and project-specific policies |

**Intentional exclusions:**

- No bundled pi runtime, embedded pi SDK, or pi SDK API for callers. The plugin uses the MCP SDK for transport and launches pi as a separate CLI process.
- No model hosting, API gateway, provider authentication flow, credential store, subscription, quota, or model-access entitlement. Users supply their own working pi setup and pay their providers directly.
- No automatic pi installation or updates. The installer checks availability; it does not provision pi or model access.
- No general tool/plugin configuration surface. Both roles disable pi extensions and nested MCP; provider extensions are therefore unsupported.
- No mandatory review, automatic repair loop, task queue, workflow builder, budget controller, or approval gate. Review is advice, not an acceptance decision.
- No remote execution service or automatic WSL bridge. Work runs where the MCP process runs.

These are product boundaries, not a backlog of features awaiting implementation. Configuration stays limited to what is needed to select the local runtime and the two roles. More control belongs in pi or the host rather than another settings layer here.

### What “local” means

```text
Antigravity → local stdio MCP → installed pi CLI → your configured model provider
```

The host starts the MCP process; each task starts a `pi --print` subprocess. There is no HTTP listener and no separately managed pi daemon to connect to. “Local” describes where pi runs, **not** where model inference takes place: pi may send project context to your configured remote provider.

The executing pi agent produces its own final answer. No extra model is called to route or summarize it. Keeping bulk work in pi can reduce host-context noise; lower total token usage, cost, or latency is not guaranteed.

## Requirements

- Node.js **>=22.19**.
- A working pi installation **on the same machine as the MCP server**, with the intended models already authenticated/configured. Verify `pi --version` and a normal model request before using the plugin.
- Git for Git-based review materials. On Windows, Git for Windows also supplies the usual Git Bash environment used by pi.
- Antigravity App or CLI for the plugin integration. Other stdio MCP clients can use the core directly.

Tested pi version: **1.5.2**. See [verification](docs/verification.md) for platform limits. This is not an official Google or pi distribution.

## Install in Antigravity App

Download the release's `pi-agents-mcp-<version>.zip` from [Releases](https://github.com/shenjiecode/pi-for-antigravity/releases). The repository is currently private, so GitHub downloads require access. Extract it, enter its `pi-agents-mcp` directory, and run:

```powershell
node .\install.cjs
```

On Linux, use `node ./install.cjs`. **No agy CLI or `npm install` is required for the extracted package.**

The installer copies the plugin to:

```text
Windows: %USERPROFILE%\.gemini\config\plugins\pi-agents-mcp\
Linux:   ~/.gemini/config/plugins/pi-agents-mcp/
```

Open/restart the App and check **Customizations → Installed**. Enable it if previously disabled, and follow the host's permission prompts. The installer does not change your main model, global rules, or permissions.

Only the installed copy pins this machine's Node executable. The ZIP remains portable; the extracted folder is not required afterward. Reinstall if Node moves.

Optional installer flags:

- `--config /absolute/path/existing-config.json`: use an existing external config; the file must exist.
- `--target /absolute/path/plugin-directory`: override the plugin directory itself, not its parent.

### From source

```bash
gh repo clone shenjiecode/pi-for-antigravity
cd pi-for-antigravity
npm ci
npm run install:app
```

Alternatively, use `npm run install:agy` for the official agy CLI validation/install flow. Run `npm run package:plugin` to produce a portable ZIP and SHA-256 file without installing.

There is no published npm package or Marketplace listing yet. The source repository is not a ready-to-install plugin root; direct `agy plugin install <this GitHub URL>` is not supported by the current layout.

## Configure the two roles

The plugin uses host-provided directories:

```text
${PLUGIN_ROOT}/server.cjs     Replaceable program files
${PLUGIN_DATA}/config.json   Persistent personal configuration
${PLUGIN_DATA}/state/        New-install sessions and output records
```

`PLUGIN_DATA` is supplied by Antigravity; do not guess its physical location. App and CLI data directories may differ.

On first connection, missing plugin config is initialized from an existing standalone config or the bundled GLM example. **The example does not grant access to those models.** Edit it to match your local pi setup. Initialization itself makes no model request.

Find the actual config path in MCP initialization instructions, the `config_path` result field, or the initial setup stderr message. Do not put personal configuration in `PLUGIN_ROOT`, which is replaced on updates.

Minimal example using the same illustrative models:

```json
{
  "pi": { "command": "pi" },
  "stateDir": "./state",
  "roles": {
    "executor": {
      "provider": "zai-coding-cn",
      "model": "glm-5.3-flash",
      "thinking": "high"
    },
    "reviewer": {
      "enabled": true,
      "provider": "zai-coding-cn",
      "model": "glm-5.4",
      "thinking": "high"
    }
  }
}
```

- `pi.command`: local command, native executable, or JavaScript entry. `pi.agentDir` optionally selects an existing pi configuration directory.
- Each role specifies `provider`, `model`, and `thinking`; optional `prompt` adds instructions. This is model selection, not provider/account provisioning.
- To omit review, use `"reviewer": { "enabled": false }`, then reconnect MCP to refresh tool discovery. Enabling review never makes it mandatory.
- New calls reload configuration. Resumed executor sessions keep their saved role/runtime configuration; start a fresh session to change it.
- `stateDir` is optional. Relative paths are resolved from the config file's directory.
- pi or a provider may normalize thinking levels. Results distinguish the requested level from the observable pi level, not the provider's internal computation.
- Credentials stay in pi's existing configuration/authentication mechanisms or environment. The plugin does not copy them into a new credential store.

### Overrides and migration

Precedence: `--config` → `PI_AGENTS_CONFIG` → `${PLUGIN_DATA}/config.json` → standalone defaults. Explicit files are not automatically created or overwritten.

When upgrading from v0.1, missing plugin config can be copied from the old standalone location. The original file remains; relative paths are resolved against their original location, and the old state directory remains in use so existing session IDs keep working. Existing plugin config is never reset, including when it is invalid.

Without `PLUGIN_DATA`, standalone defaults are:

| Platform | Config | State |
| --- | --- | --- |
| Linux/macOS | `~/.config/pi-agents-mcp/config.json` | `~/.local/state/pi-agents-mcp/` |
| Windows | `%APPDATA%\pi-agents-mcp\config.json` | `%LOCALAPPDATA%\pi-agents-mcp\` |

`XDG_CONFIG_HOME`, `XDG_STATE_HOME`, and explicit `stateDir` overrides are supported. An explicit shared config can be used when multiple hosts should use the same settings.

### Windows pi discovery

The server checks PATH, then pi's agent `bin` directory (normally `%USERPROFILE%\.pi\agent\bin`), `%APPDATA%\npm`, and the Node directory.

Official managed installations use the adjacent stable `pi-launcher.js`. npm `pi.cmd` / `pi.bat` shims resolve through the installed package's `package.json` / `bin.pi`. Node launches the JavaScript entry without constructing a shell command string. Unknown wrappers fail clearly; set `pi.command` to the actual entry or native executable instead.

Use this machine's paths and credentials. It does not automatically use WSL or another computer. JSON Windows paths may use `/`, or doubled backslashes.

## Tools and boundaries

| Tool | Required | Optional | Behavior |
| --- | --- | --- | --- |
| `execute` | `prompt`, absolute `cwd` | `session_id` | Full builtin execution tools; new session unless explicitly resumed |
| `review` | `prompt`, absolute `cwd` | `base_ref` | Fresh independent context; only `read,grep,find,ls` |

`execute` can read/write files and run commands with the launching user's capabilities. It does not force worktrees, file allowlists, or a single-writer policy. Independent sessions may run concurrently; the same session cannot run twice simultaneously. The main agent coordinates overlapping edits.

`review` compares the working tree against `base_ref` (default `HEAD` where available), including tracked changes and an untracked-file inventory. One call can cover multiple related changes. The server prepares materials with fixed read-only Git commands; the reviewer cannot run arbitrary commands or tests. Non-Git/unborn repositories and invalid explicit baselines are handled explicitly. The worktree is not frozen.

Both roles disable extensions and nested MCP. Project context such as `AGENTS.md` remains readable. The executor can use normal project settings/skills; the reviewer skips executable project configuration and automatic skills. Read-only is a **tool boundary**, not an OS sandbox: pi still writes its own sessions and logs.

Results contain status, model/thinking information, session ID, final text, and local evidence paths. Long text is marked as truncated, with the full answer at `output_path`. **`completed` means the model run ended, not that the task passed acceptance.** No automatic fix/review loop follows.

## Delegation and host permissions

The plugin installs one MCP server and one [short `always_on` rule](integrations/antigravity/rules/pi-delegation.md), with no custom agents or hooks. Bulk work is a candidate for delegation; small tasks can stay with the main agent. Review can be skipped or batched. Native Browser, research, self, and other subagents remain available. Rules are guidance, not a guarantee of model behavior.

Antigravity namespaces the server as `pi-agents-mcp_pi`. The tools request eager loading and host-managed background execution. The plugin does not add polling APIs, and other MCP clients do not automatically inherit Antigravity's background/timeout behavior.

Follow host approval prompts. In headless agy, unapproved calls cannot prompt and may be denied. A session-only permission for review is:

```bash
agy --settings '{"permissions":{"allow":["mcp(pi-agents-mcp_pi/review)"]}}' \
  --print 'Use pi review to inspect the current project.'
```

Grant `execute` only with an understanding that it can run arbitrary commands. The installer never uses `--dangerously-skip-permissions`.

In the tested agy `1.5.18`, `agy mcp list` omitted plugin-bundled servers even though conversations could call them. Check `agy plugin list --json`, the conversation's `/mcp`, or an actual call instead of registering a duplicate.

## Update, disable, or remove

Run the new ZIP's `node install.cjs`, or update the checkout, run `npm ci`, and repeat your chosen installer. Personal configuration and explicit external config selections survive updates.

Use **Customizations → Installed** in the App, or:

```bash
agy plugin disable pi-agents-mcp
agy plugin enable pi-agents-mcp
agy plugin uninstall pi-agents-mcp
```

Our installer does not delete personal data. Host cleanup of `PLUGIN_DATA` on uninstall is outside this project's control; back it up if needed. Legacy standalone files are retained.

## Other MCP clients and development

For checkout-local experiments, use `config.local.json` and set `stateDir` to `./.runtime` or an absolute directory outside the repository. Local config, `.runtime/`, and root `state/` are ignored; arbitrary custom paths are not automatically protected. Do not commit credentials, sessions, or task logs.

```bash
npm ci
npm run build
node dist/index.js --config /absolute/path/config.json
```

Configure your client to start that command over stdio. The core is not tied to an Antigravity main model, but the bundled rules and host-specific settings target Antigravity.

```bash
npm run check
npm test                       # Offline; no real model calls
npm run validate:agy            # Requires agy CLI
npm run package:plugin
npm run test:live -- --config /absolute/path/config.json  # Uses provider quota
```

See [verification](docs/verification.md) for reproducible checks and dated platform evidence. **Windows desktop App UI and Windows real-model calls remain unverified**; the full v0.2 agy conversation retest was blocked by host-model quota (429).

Cancellation makes a best effort to stop pi and identifiable descendants; it cannot promise cleanup of processes that have detached into external services.

## License and project documents

[MIT](LICENSE). Third-party dependencies retain their own license notices. The repository remains private; choosing MIT does not itself publish it or grant model-provider access.

- [Design and deliberate trade-offs](docs/design.md)
- [Release preparation](docs/releasing.md)
- [Verification record](docs/verification.md)
- [Contributor instructions](AGENTS.md)
