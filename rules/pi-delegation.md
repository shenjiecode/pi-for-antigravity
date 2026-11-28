---
trigger: always_on
description: Delegate bulk repo work to pi execute; use pi review optionally for independent read-only diff checks.
---

# Pi delegation

- Keep planning, architecture, coordination, and final judgment yourself. The goal is to offload multi-turn tool loops and bulky file/log context onto the `pi` MCP server's **execute** tool—trading some latency to save main-agent turns and context. Delegate before scanning yourself (or hand off mid-task if a quick local check grows into multi-file tracing, edits, or test loops) whenever a task would take ~3+ tool turns: broad codebase search, reading unfamiliar files, multi-file edits/refactors, test/debug loops, or large log analysis. Keep quick 1–2 turn reads/edits on known files, Browser tasks, and work better suited to other subagents or MCPs local.
- Pass absolute **cwd**, a clear goal, constraints, and expected verification. For read-only codebase exploration feeding into your design or follow-up edits, **execute** works well—just state "do not modify files."
- Reuse **session_id** to continue an executor's context; omit it for a fresh task. Independent calls can run in parallel, but they share the same working directory—avoid overlapping edits or concurrent test runs. Note: pi runs locally without extensions or nested MCPs.
- **review** is optional, fresh, and read-only (compares the working tree against `base_ref`, default `HEAD`, plus untracked files). Judge by risk rather than line count: use it for large change batches or small high-risk changes (e.g., auth/session, concurrency, state/lifecycle, storage/security) with original intent and focus areas (and explicit scope if unrelated edits exist); skip it for low-risk edits. Assess findings yourself rather than running automatic fix/review loops.
- Ask **execute** to report exact commands run and observed outcomes when checks matter; never claim checks passed without reported or observed evidence. If a pi tool fails to start or is unavailable, report it and fall back instead of retrying blindly.
