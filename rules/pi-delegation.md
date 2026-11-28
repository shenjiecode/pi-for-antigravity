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
- For complex refactors or new harnesses, settle boundaries, interfaces, and invariants yourself first (use a read-only **execute** scan stating "do not modify files" if needed).
- Scope each **execute** call to one cohesive, verifiable milestone—neither one giant dump bundling unrelated goals/an entire subsystem, nor fragmented micro-edits.
- Between milestones, spot-check key changes before launching the next chunk; reuse `session_id` to continue context, and avoid overlapping edits or concurrent test runs when running parallel calls.

## Review (optional)
- Use **review** by risk rather than line count: trigger it for large change batches or small high-risk changes (auth/session, concurrency, state/lifecycle, storage/security); skip it for low-risk edits.
- Assess findings yourself instead of running automatic fix/review loops.

## Evidence & fallback
- Require **execute** to report exact commands and observed outcomes; never claim checks passed without evidence.
- If a `pi` tool fails to start or is unavailable, report it and fall back rather than retrying blindly.
