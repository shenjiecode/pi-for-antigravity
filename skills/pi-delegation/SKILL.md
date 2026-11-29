---
name: pi-delegation
description: >-
  Delegate multi-turn codebase search, multi-file edits, test loops, and optional
  read-only Git reviews to your local pi CLI via pi-for-antigravity. Use when the
  pi-for-antigravity MCP plugin is not installed (CLI fallback) or when delegating
  to pi from other coding agents such as Claude Code, Cursor, or Codex.
---

# Pi Delegation (MCP & CLI Fallback)

Keep planning, architecture, key design decisions, and final judgment in the main agent. Treat local `pi` (`execute`) as a faster, often lighter-weight execution worker—not an autonomous architect.

## 1. When to Delegate

- **Delegate (`execute`)**: multi-turn repo work (~3+ tool turns)—broad codebase scans, unfamiliar areas, multi-file edits/refactors, test/debug loops, or large log analysis.
- **Keep local**: quick 1–2 turn reads/edits on known files, browser tasks, and work better suited to native tools or other specialized subagents/MCPs.
- **Review (`review`, optional)**: trigger by **risk** rather than line count—large change batches or small high-risk changes (auth/session, concurrency, state/lifecycle, storage/security). Skip for low-risk edits. Always assess findings yourself rather than running automatic fix/review loops.

## 2. How to Scope & Stay in Control

- For complex refactors or new harnesses, settle boundaries, interfaces, and key invariants (e.g., storage, concurrency, failure semantics) yourself first—use `read_only: true` (`--read-only` in CLI) for pure code exploration (ask for key paths, symbols, and boundaries), or default `execute` stating `"do not modify files"` when baseline commands are needed.
- Scope each `execute` call to **one cohesive, verifiable milestone**—neither one giant dump bundling an entire subsystem nor fragmented micro-edits.
- Start milestone spot-checks from core contracts and high-risk state/storage code, reading deeper whenever anything looks off.
- Reuse `session_id` for tight follow-ups on overlapping files; start fresh across distinct phases or when `stats.context_tokens` / `stats.session_turns` grows large.
- Only parallelize independent work (no overlapping edits, concurrent test runs, or reading files another active call is modifying); when parallel calls span interacting modules, state shared contracts explicitly (e.g., exact routes, types, invariants).
- Require `execute` to report **exact commands run and observed outcomes**; never claim checks passed without evidence.

## 3. How to Invoke

### Preferred: Native MCP Tools (if available)

If the current agent already exposes the `pi-for-antigravity` MCP tools (`execute` and `review`), call them directly—this provides native background execution and live progress updates.

### Fallback: CLI Mode (no MCP setup required)

When MCP tools are not configured, run `pi-for-antigravity` directly via your shell tool. It reuses the exact same runner, config, session store, and read-only Git review bundler as the MCP server.

**Prerequisites**: `node >= 22.19` and a working, authenticated local `pi` CLI (`pi --version`). Use `pi-for-antigravity` if installed globally, otherwise `npx -y pi-for-antigravity`.

#### Delegated execution (`execute`)

Pipe the prompt via heredoc (`<<'EOF'`) to avoid shell-escaping issues:

```bash
npx -y pi-for-antigravity execute --cwd /abs/path/to/repo --read-only <<'EOF'
Map the architecture, key file paths, exported interfaces, and state boundaries.
EOF
```

Omit `--read-only` for implementation, multi-file edits, or baseline test commands:

```bash
npx -y pi-for-antigravity execute --cwd /abs/path/to/repo <<'EOF'
Goal: ...
Constraints: ...
Expected outcome & verification: report exact commands run and observed results.
EOF
```

Resume an earlier executor session using the `session_id` returned in the JSON output:

```bash
npx -y pi-for-antigravity execute --cwd /abs/path/to/repo --session-id <uuid> <<'EOF'
Continue with milestone 2: ...
EOF
```

#### Optional independent read-only review (`review`)

```bash
npx -y pi-for-antigravity review --cwd /abs/path/to/repo --base-ref HEAD <<'EOF'
Original intent: ...
Focus areas: regressions, invariants, edge cases.
EOF
```

#### CLI behavior & outputs

- **`stdout`**: structured JSON with `status` (`completed` | `failed` | `cancelled`), `session_id`, `config_path`, `result` (up to 24,000 chars inline), `stats` (`elapsed_ms`, `turns`, `tool_calls`, plus optional `usage`, `context_tokens`, `session_turns`), `output_path` (full text), and `stderr_path`.
- **`stderr`**: live `[pi] ...` progress lines (pass `--quiet` to suppress).
- **Exit code**: `0` on `completed`, non-zero on failure/cancellation.
- **Configuration**: pass `--config /abs/path/config.json` or rely on the default standalone config (`~/.config/pi-for-antigravity/config.json` on Linux/macOS, `%APPDATA%\pi-for-antigravity\config.json` on Windows; auto-uses your local `pi` default model if omitted).
- **Fallback on error**: if `pi` or `pi-for-antigravity` fails to start or is unavailable, report the error and fall back to doing the work locally rather than retrying blindly.

## 4. Optional Upgrade to Native Plugin / MCP

- **Antigravity App & CLI**: `npx -y pi-for-antigravity install` (installs the plugin with `always_on` rule, bundled MCP server, and live `/tasks` progress).
- **Other stdio MCP clients** (Claude Code, Cursor, Codex, etc.): configure stdio command `npx -y pi-for-antigravity` (optionally with `--config /abs/path/config.json`).
