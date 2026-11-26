# Pi Agents

This plugin bundles a local pi MCP server and one short always-on delegation rule.

- **execute** handles execution-heavy work using your configured pi model.
- **review** optionally inspects one or several changes with a fresh, read-only context.
- The main agent keeps reasoning, planning, orchestration and final judgment.
- Native Browser, research, self and other subagents remain available.
- No custom agent, hooks, mandatory review, retry counter or task queue is installed.

## Requirements

Node.js >=22.19, a configured pi CLI (tested with 1.5.2), and Antigravity CLI.
Model credentials remain in pi's configuration; this plugin does not store API keys.

From the source checkout, run:

    npm ci
    npm run install:agy

The installer builds a standalone server, creates the model config only if missing,
validates the plugin, and installs it using the official agy CLI.

By default, edit ~/.config/pi-agents-mcp/config.json to choose providers, models,
thinking levels and role prompts. XDG_CONFIG_HOME and --config are supported.
New calls read configuration changes; reconnect to refresh whether review is exposed.

The plugin directory is replaceable on update. Keep personal settings in the external
config file, not inside the installed plugin directory.

Disable or remove with:

    agy plugin disable pi-agents-mcp
    agy plugin uninstall pi-agents-mcp

Disabling the plugin removes both its MCP capability and its delegation rule from
new sessions. Personal config and pi run records remain outside the plugin.

Bundled MCP tools request eager loading and background execution in agy. There is
no HTTP listener or separately managed service. Standard MCP clients can also
run the standalone server without the Antigravity plugin.

See the repository README and docs/design.md for detailed configuration and limits.
