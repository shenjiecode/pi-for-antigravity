# Design

[README](../README.md) · [中文说明](../zh.md)

## 1. Architecture & boundaries

```text
Antigravity Local Plugin (stdio MCP) ──┐
                                       ├─▶ pfa (Node.js runtime)
Antigravity Web / Remote (Skill + CLI) ┘     ├─ Embedded @earendil-works/pi-coding-agent SDK
                                             │   ├─ execute → tools: read,bash,edit,write,grep,find,ls (or read-only subset)
                                             │   └─ review  → git (read-only) + tools: read,grep,find,ls
                                             └─ Isolated managed store (~/.config/pi-for-antigravity/pi/) + env overrides
```

- **Embedded managed SDK boundary**: embeds `@earendil-works/pi-coding-agent` directly in-process via `ModelRuntime`, `createAgentSession`, `SessionManager`, and `DefaultResourceLoader` (`noExtensions`, `noSkills`, `noPromptTemplates`, `noThemes`). No external `pi` CLI installation is required, and external `~/.pi/agent` files are never read.
- **Minimal MCP surface**: only two tools (`execute`, optional `review`)—configuration and authentication live exclusively in the `pfa` CLI and environment variables so the main agent's tool schema stays minimal.
- **Main agent stays in charge**: no mandatory review, retry/repair loop, task queue, worktree isolation, or acceptance gate.
- **2-tier delegation scope (no swarm/cluster nesting)**: intended for single-agent → `pfa` worker delegation; nesting inside multi-agent swarm/team orchestrators (Antigravity `/swarm`, Claude Code Agent Teams, etc.) is explicitly out of scope and unsupported, as 3-tier delegation introduces context loss and rework without adding meaningful isolation beyond the swarm itself.

## 2. Tool contracts

### `execute` (`pfa exec`)
- Inputs: `prompt`, absolute `cwd`, optional `session_id`, optional `read_only`.
- Runs with full builtin tools (`read,bash,edit,write,grep,find,ls`) by default; passing `read_only: true` restricts that invocation to `read,grep,find,ls` with a read-only research system prompt. Starts fresh unless `session_id` is supplied.
- Resumed sessions must match `role === "executor"` and canonical `cwd`, and retain their saved model/runtime settings.
- Same-session overlap is rejected (`busy` guard). Different sessions may run concurrently and share `cwd`.

### `review` (`pfa review`)
- Inputs: `prompt`, absolute `cwd`, optional `base_ref` (default `HEAD`).
- Always fresh; limits tools to `read,grep,find,ls` (a tool boundary, not an OS sandbox).
- Server prepares `review.md` via fixed read-only Git commands (`status`, `ls-files --others`, `diff --stat`, `diff --name-only`, `diff`) scoped consistently to the repository root; common lockfiles remain in `Diff summary` and are listed as omitted from the tracked-file diff so the reviewer focuses on code changes while still able to `read` them if needed. Handles non-Git and unborn repos explicitly and rejects invalid explicit `base_ref`.

### Outputs, progress & cancellation
- Returns `status`, `role`, `session_id`, `config_path`, inline `result` (max 24,000 chars), compact `stats` (`elapsed_ms`, `turns`, `tool_calls`, plus optional `usage`, `context_tokens`, `session_turns`), `output_path`, `stderr_path`, optional `read_only`/`provider`/`model`/`thinking_requested`/`thinking_effective`/`session_path`, and a `hint` on failure.
- Subscribes directly to `session.subscribe(event)` (`tool_execution_start`, `tool_execution_end`, `entry_appended`) to stream concise `notifications/progress` updates (and `[pfa]` stderr lines in CLI mode) in real time without leaking thinking text.
- Compares the final assistant message ID in the persisted session `.jsonl` before and after execution so a failed resume never returns a stale prior answer.
- MCP request abort, stdio close, or SIGINT/SIGTERM triggers `session.abort()` (which kills the active bash process tree via Pi SDK's `killProcessTree`) and disposes active sessions cleanly.

## 3. Managed credentials, isolation & Remote Agents

- **Isolation**: `ModelRuntime.create({ authPath, modelsPath, refreshOnCreate: false })` always points to `pfa`'s own managed `pi/` directory and `SettingsManager.inMemory(...)`, never reading `~/.pi/agent`.
- **Single local source of truth**: `pfa setup` / `pfa auth` and the Antigravity MCP plugin share `~/.config/pi-for-antigravity/` (`%APPDATA%\pi-for-antigravity\` on Windows) by default, so users configure once locally without re-logging in across plugin updates, restarts, or CLI/MCP switches. Runtime `state/` (`sessions/`, `runs/`) lives in `${PLUGIN_DATA}/state` in plugin mode. Existing legacy `${PLUGIN_DATA}/config.json` files continue to load seamlessly and ignore obsolete `pi` CLI fields.
- **Environment precedence (Remote Agents / Web)**:
  - API keys in environment variables (`ZAI_CODING_CN_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, etc., or custom `PFA_BASE_URL` + `PFA_API_KEY`) always override stored `auth.json` via `setRuntimeApiKey`.
  - Role overrides (`PFA_EXECUTOR_MODEL`, `PFA_EXECUTOR_THINKING`, `PFA_REVIEWER_MODEL`, `PFA_REVIEWER_THINKING`, `PFA_REVIEWER_ENABLED`) override `config.json`.
  - `pfa env` exports pasteable `.env` lines for Antigravity Web global **Settings → Environment**.

## 4. Distribution & storage

- **Config precedence**: `--config` → `PFA_CONFIG` / `PI_FOR_ANTIGRAVITY_CONFIG` → `PFA_HOME/config.json` → existing `${PLUGIN_DATA}/config.json` → standalone user config (`~/.config/pi-for-antigravity/config.json` or `%APPDATA%\pi-for-antigravity\config.json`).
- **Retention**: old runs (>7d or >50) and inactive sessions (>30d or >100) are pruned automatically after runs finish, excluding active runs/sessions.
- **Distribution channels**:
  - **Repository root** (`plugin.json`, `mcp_config.json`, `rules/`, `assets/`, `skills/`): directly installable as an Antigravity plugin via `agy plugin install https://github.com/shenjiecode/pi-for-antigravity`; `rules/pi-delegation.md` and `skills/pi-delegation/` also serve Antigravity Web / Remote Agents.
  - **npm package (`pi-for-antigravity`)**: exposes both short `pfa` and `pi-for-antigravity` binaries (`setup`, `auth`, `config`, `models`, `status`, `env`, `install`, `exec`/`execute`, `review`, and bare stdio MCP).
  - **Release ZIP (`pi-for-antigravity-<version>.zip`)**: portable self-contained ESM bundle (`server.mjs` + `photon_rs_bg.wasm` + `install.cjs` + licenses) for offline / zero-npm installation.

## References

- [MCP stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)
- [Antigravity Plugins & Rules](https://antigravity.google/docs/build-plugins/)
- [Antigravity Remote Agents](https://antigravity.google/docs/remote-agents/)
- [Pi SDK](https://docs.pi.dev/latest/sdk)
