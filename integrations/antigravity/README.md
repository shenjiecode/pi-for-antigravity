# Pi Agents — Antigravity App / CLI

This plugin installs one local stdio MCP server and one short always-on rule.
The main agent keeps reasoning, planning, orchestration and final judgment.
Native Browser and other subagents remain available. Review is optional and can
cover one change or a batch. No custom agent, hooks or mandatory workflow is installed.

## Install the ZIP without agy CLI

Requirements: Node.js >=22.19 and a working, configured pi on this machine.
On Windows, Git for Windows supplies Git and the usual Git Bash environment.

Extract the ZIP, open a terminal in its `pi-agents-mcp` folder, then run:

    node install.cjs

No `npm install` or agy CLI is required. The installer copies the plugin to:

- Windows: `%USERPROFILE%\.gemini\config\plugins\pi-agents-mcp\`
- Linux/macOS: `~/.gemini/config/plugins/pi-agents-mcp/`

Open/restart Antigravity App and check Customizations > Installed. Enable the
plugin if previously disabled and follow the host's MCP permission prompts.
The installed copy pins this machine's Node executable; the distributed ZIP
keeps portable paths. Reinstall after moving Node. The source/extracted folder
is not needed at runtime.

Optional flags: `--target /absolute/plugin-directory` and
`--config /absolute/path/existing-config.json`. Explicit config files must exist.

## Configuration and updates

The host supplies `PLUGIN_ROOT` (replaceable code) and `PLUGIN_DATA` (persistent
writable data). Config is initialized on first MCP start; state is stored when tasks run:

    ${PLUGIN_DATA}/config.json
    ${PLUGIN_DATA}/state/

The model example uses GLM; edit provider, model, thinking and role prompts for
your own pi installation. Credentials remain with pi, not this plugin.
MCP initialization instructions, initial setup stderr and the `config_path`
result field tell you the actual config path. Do not guess the host's internal
data location. App and CLI data directories may differ.

An existing v0.1 standalone config is copied once if plugin config is missing.
The original file is retained and its old state directory remains in use, so
existing session IDs continue to work. Existing plugin configs are never
replaced. Re-run the installer to update; explicit custom config selections
survive updates.

`--config` and `PI_AGENTS_CONFIG` override the host directory. Without a plugin
host, the standalone defaults are `~/.config/pi-agents-mcp/config.json` (XDG
supported) or `%APPDATA%\pi-agents-mcp\config.json` on Windows.

## Local Windows pi

The server checks PATH, then pi's agent `bin` directory, `%APPDATA%\npm`, and
the Node directory. Official managed installations use their adjacent stable
`pi-launcher.js`; npm shims use the installed package's JavaScript bin. Both run
with Node, without executing a shell command string.
For unusual installations, set `pi.command` to the actual JavaScript entry or
native executable. It does not automatically use WSL or a remote Linux machine.

Both roles disable pi extensions and nested MCP. Execution retains all builtin
tools; review has only read, grep, find and ls. Provider extensions are unsupported.

## From source

    npm ci
    npm run install:app

Or use the agy CLI validator/installer:

    npm run install:agy

Stop or uninstall through the App's Installed panel or `agy plugin disable` /
`agy plugin uninstall pi-agents-mcp`. This installer never deletes personal
config or sessions. Back up host-managed data before uninstalling; host cleanup
policies are outside this project's control.

Offline Windows CI does not constitute a Windows desktop App acceptance test.
See the repository's docs/verification.md for the exact tested scope.

Official references:
- https://antigravity.google/docs/build-plugins/#plugin-path-variables
- https://antigravity.google/docs/plugins/
