---
trigger: always_on
description: Delegate bulk repo work to pi execute; use pi review optionally for independent read-only diff checks.
---

# Pi delegation

Own planning, architecture, key design decisions, and final judgment. Treat `pi` **execute** as a faster, often lighter-weight execution worker—not an autonomous architect.

## When to delegate
- Offload multi-turn repo work (~3+ tool turns: broad search, unfamiliar files, multi-file edits/refactors, test/debug loops, large logs) to **execute** before scanning yourself, or hand off once a quick check expands.
- Keep quick 1–2 turn reads/edits on known files, Browser tasks, and work better suited to other subagents or MCPs local.

## How to scope & stay in control
- For complex refactors or new harnesses, settle boundaries, interfaces, and key invariants (e.g., storage, concurrency, failure semantics) yourself first—use `execute` with `read_only: true` for pure code exploration (ask for key paths, symbols, and boundaries), or default `execute` stating "do not modify files" when baseline commands are needed.
- Scope each **execute** call to one cohesive, verifiable milestone—neither one giant dump bundling unrelated goals/an entire subsystem, nor fragmented micro-edits.
- Between milestones, start spot-checks from core contracts and high-risk state/storage code, reading deeper whenever anything looks off.
- Reuse `session_id` for tight follow-ups on overlapping files; start a fresh session across distinct phases or when `stats.context_tokens` / `stats.session_turns` grows large.
- Only parallelize independent work (no overlapping edits, concurrent test runs, or reading files another active call is modifying); when parallel calls span interacting modules, state shared contracts explicitly (e.g., exact routes, types, invariants).

## Review (optional)
- Use **review** by risk rather than line count: trigger it for large change batches or small high-risk changes (auth/session, concurrency, state/lifecycle, storage/security); skip it for low-risk edits.
- Assess findings yourself instead of running automatic fix/review loops.

## Evidence & fallback
- Require **execute** to report exact commands and observed outcomes; never claim checks passed without evidence.
- If a `pi` tool fails to start or is unavailable, report it and fall back rather than retrying blindly.
