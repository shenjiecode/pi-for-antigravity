# Contributing

Read [README.md](README.md) and [docs/design.md](docs/design.md) first.

## Product boundaries

- Minimal stdio MCP surface (`execute`, optional `review`) backed by an embedded, self-managed `@earendil-works/pi-coding-agent` SDK (`pfa`). Configuration and API-key management belong strictly in the `pfa` CLI and environment variables—never expose auth/config tools in MCP.
- Complete isolation from any external `pi` CLI installation or `~/.pi/agent` directory. Credentials and custom endpoints live exclusively in `pfa`'s managed store or explicit environment variables (`env` always overrides file config).
- Executor keeps full builtin tools (`read,bash,edit,write,grep,find,ls`) with optional per-call `read_only` mode; reviewer is independent and read-only (`read,grep,find,ls`). Both run with extensions, external skills, prompt templates, and themes disabled.
- No mandatory review, auto-repair loops, task DB/polling API, file allowlists, or forced worktrees.
- Antigravity integration is one MCP server + one concise `always_on` rule (`rules/pi-delegation.md`) for local plugins, plus a fallback skill (`skills/pi-delegation/SKILL.md`) for Antigravity Web / Remote Agents and other coding agents.

## Engineering & verification

- Never commit API keys, managed `auth.json` / `models.json`, logs, or session files.
- Keep module boundaries clean (`scripts/check-architecture.mjs`): only `src/runtime.ts` (and type-only `src/progress.ts`) may import `@earendil-works/pi-coding-agent`; `src/server.ts` must not import auth/setup modules; installer modules must stay lightweight.
- Keep the repository root valid under `agy plugin validate --strict .` (do not add root `AGENTS.md`/`GEMINI.md` files that trigger loader warnings).
- `npm run check` and `npm test` are 100% offline (running the real embedded Pi SDK against a local mock OpenAI SSE server); `npm run validate:agy` needs `agy`; `npm run test:live` calls real models and spends quota (disclose before running).
- Keep `PLUGIN_ROOT` replaceable and release ZIPs portable (pin Node only in installed copies).
- Keep `README.md` ↔ `zh.md` aligned and retain MIT and third-party license notices in builds.
