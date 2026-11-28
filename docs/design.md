# Design

[README](../README.md) · [中文说明](../zh.md)

## 1. Architecture & boundaries

```text
Antigravity / stdio MCP client
  └─ pi-for-antigravity (Node.js stdio server)
       ├─ execute → pi --print --approve --tools '*' --no-extensions --no-mcp --no-skills --no-prompt-templates --no-themes
       └─ review  → git (read-only) + pi --print --no-approve --tools read,grep,find,ls ...
```

- **Local CLI boundary**: launches the user's installed `pi` CLI as a subprocess per call (`shell: false`, prompt via `stdin`). No embedded `pi` SDK, HTTP daemon, or credential store.
- **Minimal surface**: two tools (`execute`, `review`), one `always_on` delegation rule (`rules/pi-delegation.md`), and minimal optional per-role config (`provider`, `model`, `thinking`, `prompt`; omitting them uses the local `pi` default).
- **Main agent stays in charge**: no mandatory review, retry/repair loop, task queue, worktree isolation, or acceptance gate.

## 2. Tool contracts

### `execute`
- Inputs: `prompt`, absolute `cwd`, optional `session_id`, optional `read_only`.
- Runs with full builtin tools by default (disabling extensions, nested MCP, skills, prompt templates, and themes); passing `read_only: true` restricts that invocation to `--no-approve --tools read,grep,find,ls` with a read-only research system prompt. Starts fresh unless `session_id` is supplied.
- Resumed sessions must match `role === "executor"` and canonical `cwd`, and retain their saved model/runtime settings.
- Same-session overlap is rejected (`busy` guard). Different sessions may run concurrently and share `cwd`.

### `review`
- Inputs: `prompt`, absolute `cwd`, optional `base_ref` (default `HEAD`).
- Always fresh; disables skills, prompt templates, themes, and approvals, limiting tools to `read,grep,find,ls` (a tool boundary, not an OS sandbox).
- Server prepares `review.md` via fixed read-only Git commands (`status`, `ls-files --others`, `diff --stat`, `diff --name-only`, `diff`) scoped consistently to the repository root; common lockfiles remain in `Diff summary` and are listed as omitted from the tracked-file diff so the reviewer focuses on code changes while still able to `read` them if needed. Handles non-Git and unborn repos explicitly and rejects invalid explicit `base_ref`.

### Outputs & failure detection
- Returns `status`, `role`, `session_id`, `config_path`, inline `result` (max 24,000 chars), compact `stats` (`elapsed_ms`, `turns`, `tool_calls`, plus optional `usage`, `context_tokens`, `session_turns`), `output_path`, `stderr_path`, optional `read_only`/`provider`/`model`/`thinking_requested`/`thinking_effective`/`session_path`, and a config `hint` on failure.
- When an MCP client supplies `_meta.progressToken`, streams concise `notifications/progress` updates (start, model, tool calls, tool errors, finish) by tailing newly appended lines of the active `pi` session `.jsonl` without altering `pi --mode text` output or leaking thinking text.
- Compares the final assistant message ID in the session `.jsonl` before and after execution so a failed resume never returns a stale prior answer. Non-zero exit, abnormal `stopReason`, or empty output marks `status: "failed"`.

## 3. Process lifecycle & platform launch

- **Windows launch**: resolves `PATH`, `%USERPROFILE%\.pi\agent\bin`, `%APPDATA%\npm`, and Node's directory. Managed `pi-launcher.js` and npm `pi.cmd` shims resolve to their JS entry and run directly via `process.execPath` without `cmd.exe`. Unknown `.cmd`/`.bat` wrappers fail explicitly.
- **Environment isolation**: strips inherited `PI_SESSION_*` / `PI_MODEL` / `PI_PROVIDER` / `PI_REASONING_LEVEL` variables before spawning `pi`.
- **Cancellation**: MCP request abort or stdio close terminates the child and its discovered descendant processes (`taskkill /F /T` on Windows; `SIGTERM`, short liveness poll up to 1s, then `SIGKILL` on POSIX).

## 4. Distribution & storage

- **Config precedence**: `--config` → `PI_FOR_ANTIGRAVITY_CONFIG` → `${PLUGIN_DATA}/config.json` → standalone platform config (`~/.config/pi-for-antigravity/` or `%APPDATA%\pi-for-antigravity\`).
- **Bootstrap & retention**: when using the default config path (`${PLUGIN_DATA}/config.json` in plugin mode, or the platform standalone config path otherwise) and the file is missing, initializes it from `config.example.json` atomically without overwriting existing files (`stateDir: "./state"` in plugin mode; platform standalone state dir otherwise). Old runs (>7d or >50) and inactive sessions (>30d or >100) are pruned automatically after runs finish, excluding active runs/sessions.
- **Distribution channels**:
  - **Repository root** (`plugin.json`, `mcp_config.json`, `rules/`, `assets/`, `skills/`): directly installable via `agy plugin install https://github.com/shenjiecode/pi-for-antigravity` (runs `npx -y pi-for-antigravity@<version>`) or as an Agent Skill via `skills/pi-delegation/SKILL.md`.
  - **npm package (`pi-for-antigravity`)**: exposes `npx pi-for-antigravity` (stdio MCP), `npx pi-for-antigravity install` (installs the bundled `build/antigravity` copy with pinned `process.execPath`, intentionally omitting `skills/` to avoid duplicating `rules/pi-delegation.md`), and `npx pi-for-antigravity execute|review` (thin CLI fallback reusing `Runner` with JSON stdout and stderr progress).
  - **Release ZIP (`pi-for-antigravity-<version>.zip`)**: portable self-contained bundle (`server.cjs` + `install.cjs` + licenses) for offline / zero-npm installation.

## References

- [MCP stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)
- [Antigravity Plugins & Rules](https://antigravity.google/docs/build-plugins/)
- [pi CLI integration](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/cli-integration.md)
