# Pi for Antigravity — Antigravity App / CLI

<img src="assets/logo.png" alt="Pi for Antigravity logo" width="128" height="128">

[English](README.md) · [简体中文](zh.md)

An unofficial plugin connecting Antigravity to your existing local pi CLI. It installs one stdio MCP server and one short always-on rule, with two tools:

- `execute`: investigation, edits, refactoring, tests, and log analysis.
- `review`: optional, independent read-only review of one or several related changes.

The main agent keeps reasoning, planning, coordination, and final judgment. Native Browser and other subagents remain available. No custom agent, hook, or mandatory workflow is installed.

## Deliberate scope

This is a small execution/review bridge, not a general-purpose agent platform. Configuration covers essential runtime paths and the two roles' model, thinking, and additional instructions; it does not expose every pi feature.

- Uses the **installed pi CLI**. Does not bundle pi, embed/expose the pi SDK, or install/update pi for you.
- Provides no model login, API keys, credential store, subscriptions, quota, or model-access authorization. Configure and authenticate pi yourself; provider charges remain yours.
- No mandatory review, automatic repair, workflow engine, task queue, budget controller, or acceptance gate.
- Both roles disable pi extensions and nested MCP. Provider-extension-dependent models are unsupported.
- No HTTP daemon, remote execution service, or automatic WSL bridge. Each call launches local pi; model inference may still use your remote provider.

The executor has full builtin tools and can modify files/run commands. The reviewer has only `read,grep,find,ls`; this is a tool boundary, not an OS sandbox. pi still saves its own logs/sessions. `completed` means the model run ended, not that code passed acceptance.

## Install the ZIP without agy CLI

Requirements: Node.js **>=22.19** and working, authenticated pi on this machine. Check `pi --version` and a normal model request first. Windows users should have the Git/Git Bash environment required by pi, normally supplied by Git for Windows.

Extract the ZIP, open a terminal in its `pi-agents-mcp` folder, then run:

```bash
node install.cjs
```

No `npm install` or agy CLI is required. Default destinations:

- Windows: `%USERPROFILE%\.gemini\config\plugins\pi-agents-mcp\`
- Linux/macOS: `~/.gemini/config/plugins/pi-agents-mcp/`

Open/restart Antigravity App and check **Customizations → Installed**. Enable the plugin if previously disabled, then follow host MCP permission prompts. The installer does not change your main model or global rules/permissions.

Only the installed copy pins this machine's Node executable; the ZIP remains portable. Reinstall if Node moves. The extracted folder is not needed at runtime.

Optional flags: `--target /absolute/plugin-directory` and `--config /absolute/path/existing-config.json`. The target is the plugin directory itself; explicit config files must exist.

## Configuration and updates

The host supplies `PLUGIN_ROOT` (replaceable code) and `PLUGIN_DATA` (persistent data). On first MCP connection, missing config is initialized; tasks subsequently create state:

```text
${PLUGIN_DATA}/config.json
${PLUGIN_DATA}/state/
```

The bundled GLM example **does not grant model access**. Edit provider, model, thinking, and optional role prompts to match your pi setup. Use `"reviewer": { "enabled": false }` to omit review, then reconnect MCP. Enabling review never makes it automatic. Resumed executors retain their saved role/runtime settings; start a new session to change them.

MCP initialization instructions, initial setup stderr, and the result's `config_path` show the actual path. Do not guess the host's data directory or store personal settings in `PLUGIN_ROOT`. App and CLI locations may differ. Credentials remain with pi.

An existing v0.1 standalone config is copied once if plugin config is missing. The original is retained, and its old state directory remains in use so session IDs continue working. Existing plugin configs are never replaced. Re-run the installer to update; explicit custom config selections survive updates.

Precedence: `--config` → `PI_AGENTS_CONFIG` → host `PLUGIN_DATA` → standalone defaults. Standalone config is `~/.config/pi-agents-mcp/config.json` (XDG supported), or `%APPDATA%\pi-agents-mcp\config.json` on Windows.

## Windows pi launch

Lookup checks PATH, then pi's agent `bin`, `%APPDATA%\npm`, and the Node directory. Official managed installs use adjacent `pi-launcher.js`; npm shims resolve the installed package's JavaScript bin. Both run with Node, without constructing a shell command string.

For unusual installs, set `pi.command` to the actual JavaScript entry or native executable. It does not automatically use WSL or another computer.

## From source, management, and evidence

From the source checkout:

```bash
npm ci
npm run install:app
```

Or use `npm run install:agy` for official CLI validation/installation. The source repository is not currently a ready-to-install GitHub plugin root. No npm package or Marketplace entry is published.

Disable/uninstall in the App's Installed panel, or with `agy plugin disable pi-agents-mcp` / `agy plugin uninstall pi-agents-mcp`. This installer does not delete personal config/sessions. Back up host-managed data before uninstalling if needed; host cleanup policies are outside this project's control.

The recorded v0.2 Windows CI passed 38 offline tests; Linux passed 36 with 2 Windows-only skips. Both launched real pi `1.5.2` without model calls. Linux model-backed execution/review passed. Windows real-model calls and desktop App acceptance remain unverified; the full v0.2 agy conversation retest was quota-blocked (429).

See the [repository README](https://github.com/shenjiecode/pi-for-antigravity/blob/main/README.md) and [verification record](https://github.com/shenjiecode/pi-for-antigravity/blob/main/docs/verification.md). Repository access is currently private.

## License

MIT. See the packaged `LICENSE`; dependency licenses are in `THIRD_PARTY_NOTICES.txt`. This does not grant access to model services or make this an official Google/pi distribution.

Official references:

- https://antigravity.google/docs/build-plugins/#plugin-path-variables
- https://antigravity.google/docs/plugins/
