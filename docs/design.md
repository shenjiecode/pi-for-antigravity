# Design

[README](../README.md) · [中文说明](../zh.md)

## 1. Architecture & boundaries

```text
Antigravity / stdio MCP client
  └─ pi-agents-mcp (Node.js stdio server)
       ├─ execute → pi --print --approve --tools '*' --no-extensions --no-mcp
       └─ review  → git (read-only) + pi --print --no-approve --tools read,grep,find,ls ...
```

- **Local CLI boundary**: launches the user's installed `pi` CLI as a subprocess per call (`shell: false`, prompt via `stdin`). No embedded `pi` SDK, HTTP daemon, or credential store.
- **Minimal surface**: two tools (`execute`, `review`), one `always_on` delegation rule, and minimal role config (`provider`, `model`, `thinking`, optional `prompt`).
- **Main agent stays in charge**: no mandatory review, retry/repair loop, task queue, worktree isolation, or acceptance gate.

## 2. Tool contracts

### `execute`
- Inputs: `prompt`, absolute `cwd`, optional `session_id`.
- Runs with full builtin tools and project settings/skills; starts fresh unless `session_id` is supplied.
- Resumed sessions must match `role === "executor"` and canonical `cwd`, and retain their saved model/runtime settings.
- Same-session overlap is rejected (`busy` guard). Different sessions may run concurrently and share `cwd`.

### `review`
- Inputs: `prompt`, absolute `cwd`, optional `base_ref` (default `HEAD`).
- Always fresh; disables skills, prompt templates, themes, and approvals, limiting tools to `read,grep,find,ls` (a tool boundary, not an OS sandbox).
- Server prepares `review.md` via fixed read-only Git commands (`status`, `ls-files --others`, `diff --stat`, `diff`) scoped consistently to the repository root; handles non-Git and unborn repos explicitly and rejects invalid explicit `base_ref`.

### Outputs & failure detection
- Returns `status`, `role`, `session_id`, `config_path`, `provider`, `model`, `thinking_requested`, optional `thinking_effective`, inline `result` (max 24,000 chars), `output_path`, `stderr_path`, and `session_path`.
- Compares the final assistant message ID in the session `.jsonl` before and after execution so a failed resume never returns a stale prior answer. Non-zero exit, abnormal `stopReason`, or empty output marks `status: "failed"`.

## 3. Process lifecycle & platform launch

- **Windows launch**: resolves `PATH`, `%USERPROFILE%\.pi\agent\bin`, `%APPDATA%\npm`, and Node's directory. Managed `pi-launcher.js` and npm `pi.cmd` shims resolve to their JS entry and run directly via `process.execPath` without `cmd.exe`. Unknown `.cmd`/`.bat` wrappers fail explicitly.
- **Environment isolation**: strips inherited `PI_SESSION_*` / `PI_MODEL` / `PI_PROVIDER` / `PI_REASONING_LEVEL` variables before spawning `pi`.
- **Cancellation**: MCP request abort or stdio close terminates the child and its discovered descendant processes (`taskkill /F /T` on Windows; `SIGTERM`, short liveness poll up to 1s, then `SIGKILL` on POSIX).

## 4. Storage & Antigravity integration

- **Config precedence**: `--config` → `PI_AGENTS_CONFIG` → `${PLUGIN_DATA}/config.json` → standalone platform config (`~/.config/pi-agents-mcp/` or `%APPDATA%\pi-agents-mcp\`).
- **Plugin bootstrap**: when `PLUGIN_DATA` is set and default config is missing, initializes `${PLUGIN_DATA}/config.json` from `${PLUGIN_ROOT}/config.example.json` atomically without overwriting existing files. Omitting `stateDir` inside `${PLUGIN_DATA}/config.json` defaults to `${PLUGIN_DATA}/state`.
- **Antigravity plugin**: `mcp_config.json` registers `pi` (`eager: true`, `background: "always"`, `timeoutSeconds: -1`). Release ZIPs stay portable (`command: "node"`); `install.cjs` pins `process.execPath` only in the installed copy and swaps directories atomically.

## References

- [MCP stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)
- [Antigravity Plugins & Rules](https://antigravity.google/docs/build-plugins/)
- [pi CLI integration](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/cli-integration.md)
