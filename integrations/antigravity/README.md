# Pi for Antigravity — Plugin Package

<img src="assets/logo.png" alt="Pi for Antigravity logo" width="128" height="128">

[English](README.md) · [简体中文](zh.md)

Bridges Antigravity App / CLI to your local `pi` CLI with one stdio MCP server (`execute`, `review`) and one `always_on` delegation rule.

## Requirements

- **Node.js >= 22.19**
- Working, authenticated local **`pi`** CLI (plus Git / Git Bash on Windows for `pi` and Git reviews)

## Install or update

From the extracted `pi-agents-mcp/` directory, run:

```bash
node ./install.cjs
```

No `npm install` or `agy` CLI is needed. Default install location:

- Windows: `%USERPROFILE%\.gemini\config\plugins\pi-agents-mcp\`
- Linux/macOS: `~/.gemini/config/plugins/pi-agents-mcp/`

Restart Antigravity App and check **Customizations → Installed**. Optional flags: `--target /abs/plugin-dir`, `--config /abs/existing-config.json`. Re-run to update; personal config is preserved.

## Configure

On first MCP start, `${PLUGIN_DATA}/config.json` is created from `config.example.json` (with state in `${PLUGIN_DATA}/state/`). Edit it to select providers/models available in your local `pi`. Check MCP init instructions, stderr, or tool output's `config_path` for the exact path.

- Set `"reviewer": { "enabled": false }` and reconnect MCP to disable `review`.
- Both roles disable `pi` extensions and nested MCP (`--no-extensions --no-mcp`).
- Config precedence: `--config` → `PI_AGENTS_CONFIG` → `${PLUGIN_DATA}/config.json` → standalone user config.

## Manage & license

Disable or uninstall in **Customizations → Installed** or via `agy plugin disable|uninstall pi-agents-mcp`.

MIT license — see `LICENSE` and `THIRD_PARTY_NOTICES.txt`. Repository: https://github.com/shenjiecode/pi-for-antigravity
