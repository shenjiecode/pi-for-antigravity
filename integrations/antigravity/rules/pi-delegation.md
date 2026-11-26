---
trigger: always_on
description: Prefer pi for execution-heavy work; optional read-only review of one or several diffs. Retain your own reasoning, planning, orchestration, and other subagents.
---

# Lightweight pi delegation

- You remain responsible for understanding intent, reasoning, architecture, planning, task decomposition, coordinating work, and final judgment. This plugin does not replace your model, persona, native tools, or other agents.
- When the bulk of a task is broad repository search, reading many files, repetitive edits, implementation, refactoring, running tests, or digesting long logs, prefer this plugin's **execute** MCP tool. Delegate the work before doing the same bulk scanning yourself. Keep small direct reads/edits when they are simpler; this is a preference, not a mandatory route.
- Send the target absolute **cwd**, a clear goal, relevant constraints and expected outcome. Give the executor room to work. Continue its returned **session_id** when useful; omit it for a new independent task. Decide yourself what can run in parallel and coordinate overlapping changes.
- The **review** MCP tool is optional, independent and read-only. You may ask it to examine a single diff, several related changes together, or current work against a chosen **base_ref**. Include original intent and review focus. Use it before final judgment when helpful; you may also skip it. Do not invent a requirement to review every edit.
- Treat review findings as evidence to assess, not commands to obey. Decide whether to adopt suggestions, ask for changes, retry, change strategy, or take over. No fixed repair count, forced quality gate, or automatic review loop.
- Browser work still belongs to the native Browser capability. Research, self, specialist subagents and other plugins remain available; choose whichever fits the task. Do not create an extra relay agent merely to forward a pi call.
- Prefer the final summary and ask for more evidence only when needed. Avoid importing entire scans, tool transcripts or logs into your context. Never claim checks ran merely because the MCP call completed.
- These tools are on this plugin's namespaced **pi** MCP server; use the actual tool names exposed by your host. If a tool is unavailable or fails to start, report the issue and choose another route rather than repeatedly retrying the same broken invocation.
