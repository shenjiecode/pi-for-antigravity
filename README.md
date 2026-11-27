# Pi for Antigravity

<img src="integrations/antigravity/assets/logo.png" alt="Pi for Antigravity logo" width="128" height="128">

[English](README.md) · [简体中文](zh.md)

Unofficial Antigravity App / CLI plugin bridging Antigravity to your **existing local `pi` CLI** over stdio MCP.

- **`execute`** — delegate broad codebase search, multi-file edits/refactors, tests, and log analysis to `pi`.
- **`review`** — optional, fresh, read-only code review of working-tree changes against a Git baseline (default `HEAD`) plus untracked files.

The main agent keeps planning, coordination, native tools/Browser, and final judgment.

```text
Antigravity → local stdio MCP → local pi CLI → your configured model provider
```

## Requirements

- **Node.js >= 22.19**
- A working, authenticated local **`pi`** CLI (tested with `pi 1.5.2`). Verify `pi --version` and a normal prompt before installing.
- **Git** for Git-based reviews (on Windows, Git for Windows also provides Git Bash for `pi`).

## Install

### Antigravity App (ZIP)

Download `pi-agents-mcp-<version>.zip` from [Releases](https://github.com/shenjiecode/pi-for-antigravity/releases), extract it, enter `pi-agents-mcp/`, and run:

```bash
node ./install.cjs
```

No `agy` CLI or `npm install` is needed. Default install directory:

- Windows: `%USERPROFILE%\.gemini\config\plugins\pi-agents-mcp\`
- Linux/macOS: `~/.gemini/config/plugins/pi-agents-mcp/`

Restart Antigravity App and enable the plugin under **Customizations → Installed** if needed.

Optional flags: `--config /abs/path/config.json` (must exist), `--target /abs/path/plugin-dir`.

### From source

```bash
gh repo clone shenjiecode/pi-for-antigravity
cd pi-for-antigravity
npm ci
npm run install:app    # App plugin directory
# or: npm run install:agy  # validate & install via agy CLI
```

Update by re-running the installer; your personal config and custom `--config` selection are preserved. Disable or uninstall via **Customizations → Installed** or `agy plugin disable|uninstall pi-agents-mcp`.

## Configuration

In plugin mode, configuration and state live in the host-provided `PLUGIN_DATA` directory:

- `${PLUGIN_DATA}/config.json` — initialized from `config.example.json` on first MCP start (edit to pick models configured in your `pi`).
- `${PLUGIN_DATA}/state/` — session metadata and per-run logs (`runs/` grows over time; prune old run folders as needed).

Find the active config path in MCP initialization instructions, startup stderr, or the `config_path` tool result field.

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

- `pi.command`: command name, native executable, or `.js`/`.mjs`/`.cjs` entry. `pi.agentDir` optionally overrides `PI_CODING_AGENT_DIR`.
- `roles.<name>`: `provider`, `model`, `thinking`, and optional `prompt`. Set `"reviewer": { "enabled": false }` and reconnect MCP to hide `review`.
- New calls reload config; resumed executor sessions keep their saved settings.
- Config precedence: `--config` → `PI_AGENTS_CONFIG` → `${PLUGIN_DATA}/config.json` → standalone default (`~/.config/pi-agents-mcp/config.json` on Linux/macOS; `%APPDATA%\pi-agents-mcp\config.json` on Windows; XDG overrides supported). Relative paths resolve from the config file's directory.
- **Windows `pi` lookup**: checks `PATH`, `%USERPROFILE%\.pi\agent\bin`, `%APPDATA%\npm`, and Node's directory. Managed `pi-launcher.js` and npm `pi.cmd` shims launch their JS entry directly under Node without `cmd.exe`.

## Tools & scope

| Tool | Args | Behavior |
| --- | --- | --- |
| `execute` | `prompt`, absolute `cwd`, optional `session_id` | Full builtin tools; concurrent sessions share `cwd` (same session rejects overlap). |
| `review` | `prompt`, absolute `cwd`, optional `base_ref` | Fresh context; read-only tools (`read,grep,find,ls`); includes diff summary and untracked files. |

- Both roles run `pi --print --no-extensions --no-mcp` (provider-extension-only models are unsupported).
- Long results truncate at 24,000 chars inline; full text is saved at `output_path`.
- Antigravity registers the server as `pi-agents-mcp_pi` with eager loading and host background execution. In headless `agy`, allow tools explicitly via `--settings '{"permissions":{"allow":["mcp(pi-agents-mcp_pi/review)"]}}'`.
- Scope limits: no bundled `pi`/SDK, no credential/account management, no workflow/retry loops, and no remote/WSL bridge.

## Standalone MCP & development

Run `npm run build && node dist/index.js --config /abs/path/config.json` over stdio for other MCP clients.

```bash
npm run check          # version sync + TypeScript check
npm test               # offline test suite
npm run validate:agy   # validate plugin via agy CLI
npm run package:plugin # build portable ZIP + SHA-256
npm run test:live -- --config /abs/path/config.json  # calls real models
```

Package/plugin IDs remain `pi-agents-mcp` for compatibility. See [design](docs/design.md), [verification](docs/verification.md), and [releasing](docs/releasing.md). Licensed under [MIT](LICENSE).
