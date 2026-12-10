---
trigger: always_on
description: Delegate bulk repo work to pi execute / pfa exec; use review optionally for independent read-only diff checks.
---

# Pi delegation

Own planning, architecture, key design decisions, and final judgment. Treat `pi` (**execute** / `pfa exec`) as a faster, often lighter-weight execution worker—not an autonomous architect.

Only delegate when working inside a code repository or project workspace. For non-code chats or conversations without a project directory, answer directly without invoking `pi` or `pfa`.

## How to invoke
- **Prefer MCP tools** (`execute` and `review`) whenever the `pi-for-antigravity` MCP server is available.
- **CLI fallback (e.g., Antigravity Web / Remote Agents or environments without MCP)**: load the `pi-delegation` skill and run `pfa exec` / `pfa review` (falling back to `npx -y -p pi-for-antigravity pfa` if `pfa` is not preinstalled).

## When to delegate
- Offload multi-turn repo work (~3+ tool turns: broad search, unfamiliar files, multi-file edits/refactors, test/debug loops, large logs) to **execute** before scanning yourself, or hand off once a quick check expands.
- Keep quick 1–2 turn reads/edits on known files, Browser tasks, and work better suited to other subagents or MCPs local.
- **Skip inside multi-agent swarm / team modes** (e.g., Antigravity `/swarm`, Claude Code Agent Teams, or similar multi-worker cluster modes): do not nest `pi` / `pfa` inside swarm workers unless the user explicitly asks.

## How to scope & stay in control
- For complex refactors or new harnesses, settle boundaries, interfaces, and key invariants (e.g., storage, concurrency, failure semantics) yourself first—use `execute` with `read_only: true` (`--read-only`) for pure code exploration (ask for key paths, symbols, and boundaries), or default `execute` stating "do not modify files" when baseline commands are needed.
- Scope each **execute** call to one cohesive, verifiable milestone—neither one giant dump bundling unrelated goals/an entire subsystem, nor fragmented micro-edits.
- Between milestones, start spot-checks from core contracts and high-risk state/storage code, reading deeper whenever anything looks off.
- Reuse `session_id` for tight follow-ups on overlapping files; start a fresh session across distinct phases or when `stats.context_tokens` / `stats.session_turns` grows large.
- Only parallelize independent work (no overlapping edits, concurrent test runs, or reading files another active call is modifying); when parallel calls span interacting modules, state shared contracts explicitly (e.g., exact routes, types, invariants).

## Review (optional)
- Use **review** by risk rather than line count: trigger it for large change batches or small high-risk changes (auth/session, concurrency, state/lifecycle, storage/security); skip it for low-risk edits.
- Assess findings yourself instead of running automatic fix/review loops.

## Evidence & fallback
- Require **execute** to report exact commands and observed outcomes; never claim checks passed without evidence.
- If `pi` / `pfa` fails to start, lacks an API key, or is unavailable, report it clearly and fall back to doing the work locally rather than retrying blindly.
