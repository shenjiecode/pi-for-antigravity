---
trigger: always_on
description: Delegate bulk repo work to pi execute; use pi review optionally for independent read-only diff checks.
---

# Pi delegation

- Keep planning, architecture, coordination, and final judgment yourself. Delegate heavy work to the `pi` MCP server's **execute** tool before doing bulk scanning yourself: broad codebase search, reading many files, multi-file edits/refactors, test runs, and large log analysis. Keep trivial single-file edits, Browser tasks, and work better suited to other subagents or MCPs local.
- Pass absolute **cwd**, a clear goal, constraints, and expected verification. For read-only codebase exploration feeding into your design or follow-up edits, **execute** works well—just state "do not modify files."
- Reuse **session_id** to continue an executor's context; omit it for a fresh task. Independent calls can run in parallel, but they share the same working directory—avoid overlapping edits or concurrent test runs. Note: pi runs locally without extensions or nested MCPs.
- **review** is optional, fresh, and read-only (compares the working tree against `base_ref`, default `HEAD`, plus untracked files). Use it for non-trivial or batched changes with original intent and focus areas (and explicit scope if unrelated edits exist); skip it for trivial edits. Assess findings yourself rather than running automatic fix/review loops.
- Ask **execute** to report exact commands run and observed outcomes when checks matter; never claim checks passed without reported or observed evidence. If a pi tool fails to start or is unavailable, report it and fall back instead of retrying blindly.
