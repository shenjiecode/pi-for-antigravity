---
name: pi-delegation
description: >-
  ALWAYS consult this skill before starting multi-turn codebase searches (~3+ tool turns),
  unfamiliar repo exploration, multi-file edits/refactors, test/debug loops, or optional
  read-only Git reviews inside any code repository—especially in Antigravity Web / Remote
  Agents or when MCP tools are unavailable. Offloads bulk repo work via pfa
  (pi-for-antigravity's embedded Pi SDK). Skip if pi-for-antigravity MCP tools
  (execute/review) are already available, or for non-code chats and quick 1-2 turn edits.
---

# Pi Delegation (MCP & `pfa` CLI Fallback)

Keep planning, architecture, key design decisions, and final judgment in the main agent. Treat `pfa` (`execute` / `pfa exec`) as a faster, often lighter-weight execution worker—not an autonomous architect.

`pi-for-antigravity` embeds its own managed Pi SDK—**no external `pi` CLI installation is required**.

## 1. When to Delegate

- **Delegate (`execute` / `pfa exec`)**: multi-turn repo work (~3+ tool turns)—broad codebase scans, unfamiliar areas, multi-file edits/refactors, test/debug loops, or large log analysis.
- **Keep local / skip**: quick 1–2 turn reads/edits on known files, browser tasks, non-code conversations, work better suited to native tools or other specialized subagents/MCPs, and **multi-agent swarm / team modes** (e.g., Antigravity `/swarm`, Claude Code Agent Teams, or similar multi-worker cluster orchestrators—do not nest `pfa` inside swarm workers unless explicitly requested).
- **Review (`review` / `pfa review`, optional)**: trigger by **risk** rather than line count—large change batches or small high-risk changes (auth/session, concurrency, state/lifecycle, storage/security). Skip for low-risk edits. Always assess findings yourself rather than running automatic fix/review loops.

## 2. How to Scope & Stay in Control

- For complex refactors or new harnesses, settle boundaries, interfaces, and key invariants (e.g., storage, concurrency, failure semantics) yourself first—use `read_only: true` (`--read-only` in CLI) for pure code exploration (ask for key paths, symbols, and boundaries), or default `execute` stating `"do not modify files"` when baseline commands are needed.
- Scope each `execute` call to **one cohesive, verifiable milestone**—neither one giant dump bundling an entire subsystem nor fragmented micro-edits.
- Start milestone spot-checks from core contracts and high-risk state/storage code, reading deeper whenever anything looks off.
- Reuse `session_id` for tight follow-ups on overlapping files; start fresh across distinct phases or when `stats.context_tokens` / `stats.session_turns` grows large.
- Only parallelize independent work (no overlapping edits, concurrent test runs, or reading files another active call is modifying); when parallel calls span interacting modules, state shared contracts explicitly (e.g., exact routes, types, invariants).
- Require `execute` to report **exact commands run and observed outcomes**; never claim checks passed without evidence.

## 3. How to Invoke

### Preferred: Native MCP Tools (Local Antigravity Plugin)

If the current agent already exposes the `pi-for-antigravity` MCP tools (`execute` and `review`), call them directly—this provides native background execution and live progress updates.

### Fallback: `pfa` CLI Mode (Antigravity Web / Remote Agents / Other Agents)

When MCP tools are not configured (such as in Antigravity Web / Remote Agents), run `pfa` directly via your shell tool. It embeds the exact same managed Pi SDK, session store, and read-only Git review bundler as the MCP server.

- **Command resolution**: prefer `pfa` if installed globally (for example via project Setup script `npm i -g pi-for-antigravity`). If `command -v pfa` is missing, fall back to `npx -y -p pi-for-antigravity pfa` (if your shell's working directory is an unbuilt checkout of `pi-for-antigravity` itself, run `npx` from another directory such as `$HOME` so npm does not resolve the unbuilt local package—`--cwd` already targets the repo).
- **Authentication**:
  - **Antigravity Web / Remote Agents**: reads API keys and model overrides directly from environment variables configured once in **Settings → Environment** (for example `ZAI_CODING_CN_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, or `PFA_BASE_URL` + `PFA_API_KEY`, plus `PFA_EXECUTOR_MODEL` / `PFA_REVIEWER_MODEL`). Never ask the user to paste raw API keys into chat.
  - **Local machine**: reads API keys from `pfa`'s managed store (`pfa setup`) or environment variables.

#### Delegated execution (`pfa exec`)

Pipe the prompt via heredoc (`<<'EOF'`) to avoid shell-escaping issues:

```bash
pfa exec --cwd /abs/path/to/repo --read-only <<'EOF'
Map the architecture, key file paths, exported interfaces, and state boundaries.
EOF
```

Omit `--read-only` for implementation, multi-file edits, or baseline test commands:

```bash
pfa exec --cwd /abs/path/to/repo <<'EOF'
Goal: ...
Constraints: ...
Expected outcome & verification: report exact commands run and observed results.
EOF
```

Resume an earlier executor session using the `session_id` returned in the JSON output:

```bash
pfa exec --cwd /abs/path/to/repo --session-id <uuid> <<'EOF'
Continue with milestone 2: ...
EOF
```

#### Optional independent read-only review (`pfa review`)

```bash
pfa review --cwd /abs/path/to/repo --base-ref HEAD <<'EOF'
Original intent: ...
Focus areas: regressions, invariants, edge cases.
EOF
```

#### CLI behavior & outputs

- **`stdout`**: structured JSON with `status` (`completed` | `failed` | `cancelled`), `session_id`, `config_path`, `result` (up to 24,000 chars inline), `stats` (`elapsed_ms`, `turns`, `tool_calls`, plus optional `usage`, `context_tokens`, `session_turns`), `output_path` (full text), and `stderr_path`.
- **`stderr`**: live `[pfa] ...` progress lines (pass `--quiet` to suppress).
- **Exit code**: `0` on `completed`, non-zero on failure/cancellation.
- **Diagnostics & fallback**: run `pfa status` to check active credentials and resolved models. If `pfa` fails to start or lacks credentials, report the error clearly (never ask for API keys in chat; remind the user to configure **Settings → Environment** on Web or run `pfa setup` locally) and fall back to doing the work locally rather than retrying blindly.

## 4. Setup Summary

- **Local Antigravity App / CLI**: `npm i -g pi-for-antigravity && pfa install && pfa setup` (or `npx -y pi-for-antigravity install`).
- **Antigravity Web / Remote Agents**:
  1. Export once locally with `pfa env` and paste into global **Settings → Environment**.
  2. Upload `skills/pi-delegation/` under **Customizations → Skills & Rules → `+`** (if you also want an always-on rule in a specific repo, copy `rules/pi-delegation.md` into that repo's `.agents/rules/pi-delegation.md`).
  3. Optionally add `npm i -g pi-for-antigravity` to each remote project's **Setup script** for instant startup without `npx` downloads.
