# Contributing

Read `README.md` and `docs/design.md` first.

## Product boundaries

- Small stdio MCP bridge (`execute`, `review`) to the user's existing local `pi` CLI — not a general agent platform, SDK wrapper, or workflow engine.
- Keep config minimal (runtime/storage paths + two role configs). Never install/update `pi`, manage provider auth/credentials, or bind to a specific main model/provider.
- Executor keeps full builtin tools (with optional per-call `read_only` mode); reviewer is independent and read-only (`read,grep,find,ls`). Both pass `--no-extensions --no-mcp --no-skills --no-prompt-templates --no-themes`.
- No mandatory review, auto-repair loops, task DB/polling API, file allowlists, or forced worktrees.
- Antigravity integration is one MCP server + one short `always_on` rule (no takeover agents or hooks).

## Engineering & verification

- Check current official `pi` docs before changing CLI flags.
- Never commit API keys, `pi` credentials, logs, or session files.
- Keep the repository root valid under `agy plugin validate --strict .` (do not add root `AGENTS.md`/`GEMINI.md` files that trigger loader warnings).
- `npm run check` and `npm test` are offline; `npm run validate:agy` needs `agy`; `npm run test:live` calls real models and spends quota (disclose before running).
- Prefer host `PLUGIN_DATA` for user config/state; keep `PLUGIN_ROOT` replaceable and release ZIPs portable (pin Node only in installed copies).
- On Windows, launch JS entries via Node or native executables with `shell: false` — never build shell command strings from task input.
- Keep `README.md` ↔ `zh.md` aligned and retain MIT and third-party license notices in builds.
