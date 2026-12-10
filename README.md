<div align="center">
  <img src="assets/logo.png" alt="Pi for Antigravity logo" width="112" height="112">
  <h1>Pi for Antigravity (<code>pfa</code>)</h1>
  <p>Antigravity plugin, standard stdio MCP server (works with Claude Code, Cursor, and any MCP client), and CLI with an embedded, self-managed Pi SDK—no external <code>pi</code> CLI setup required.</p>
  <!-- badges:start -->
  <p>
    <a href="https://www.npmjs.com/package/pi-for-antigravity"><img src="https://img.shields.io/npm/v/pi-for-antigravity" alt="npm version" height="20"></a>
    <a href="https://github.com/shenjiecode/pi-for-antigravity/actions/workflows/test.yml"><img src="https://github.com/shenjiecode/pi-for-antigravity/actions/workflows/test.yml/badge.svg" alt="Tests" height="20"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue.svg" alt="License: MIT" height="20"></a>
  </p>
  <!-- badges:end -->
  <p><a href="README.md">English</a> · <a href="zh.md">简体中文</a></p>
</div>

Offload multi-turn repo scans, multi-file edits, and test loops to faster or cheaper Pi-supported models—trading a little latency to keep your main Antigravity model's context clean and save quota.

- **`execute` (`pfa exec`)** — delegate broad codebase search, multi-file edits/refactors, tests, and log analysis to the embedded Pi SDK.
- **`review` (`pfa review`)** — optional, fresh, read-only code review of working-tree changes against a Git baseline (default `HEAD`) plus untracked files.

The main agent keeps planning, coordination, native tools/Browser, and final judgment.

```text
Local Antigravity App/CLI   → Plugin (stdio MCP)  ─┐
Claude Code / Cursor / MCP  → Standard stdio MCP  ─┼─▶ Managed Pi SDK (pfa) → Your API Key Provider
Antigravity Web / Remote    → Skill + Rules + CLI ─┘
```

## Real-world example

Numbers from a single 46-file, 3,500+ line full-stack refactor (not a standardized benchmark; latency, cache hit rate, and cost depend on your repo and models):

| Metric | Main agent | `pi` MCP (5 `execute` + 1 `review`) | Offloaded to `pi` |
| --- | ---: | ---: | ---: |
| Inference turns | 25 | 150 | **85.7%** |
| Tool calls | 85 | 271 | **76.1%** |
| Total tokens (incl. cache read) | 2.72M | 7.53M | **73.5%** |
| Non-cached tokens (input + output) | 348K | 487K | **58.3%** |
| Output tokens (incl. thinking) | 36K | 104K | **74.4%** |

- **Cost & latency trade-off**: the 5 `execute` runs (`glm-5.3-flash`, ~95% cache hit) cost roughly **$0.25** total; individual calls took ~1.5–4 min (non-overlapping modules ran in parallel), and the full-repo `review` took ~4 min.
- **Independent review catch**: with 44/44 tests already green, the fresh read-only `review` (`glm-5.4`) still surfaced 1 real data-loss blocker plus multiple concurrency and state-consistency bugs.

## Requirements

- **Node.js >= 22.19**
- **Git** for Git-based reviews
- An **API key** for any Pi-supported provider (40+ built-in providers such as Z.AI, OpenRouter, OpenAI, Anthropic, Google Gemini, DeepSeek, Kimi, MiniMax, Qwen, or any custom OpenAI-compatible endpoint). **No separate `pi` CLI install is needed.**

## Quick Start (Local Antigravity App / CLI)

### 1. Install `pfa` and the Antigravity plugin

```bash
npm i -g pi-for-antigravity
pfa install
pfa setup
```

- `pfa install` installs a self-contained plugin bundle (`server.mjs`) pinned to your local Node executable into `~/.gemini/config/plugins/pi-for-antigravity/` (Windows: `%USERPROFILE%\.gemini\config\plugins\pi-for-antigravity\`).
- `pfa setup` runs a one-time interactive wizard to save your API key and choose default `executor` / `reviewer` models. Credentials live in `pfa`'s own isolated store (`~/.config/pi-for-antigravity/pi/auth.json`; Windows: `%APPDATA%\pi-for-antigravity\pi\auth.json`), completely independent of any external `~/.pi/agent` directory.
- **Shared once locally**: both the Antigravity MCP plugin and the terminal `pfa` CLI share the same managed store, surviving plugin updates and restarts. If your shell already exports a provider API key env var (for example `ZAI_CODING_CN_API_KEY` or `OPENAI_API_KEY`), `pfa` picks it up automatically without needing `pfa setup`.

Other local install options:
- **Zero global install**: `npx -y pi-for-antigravity install`
- **Official Antigravity CLI (`agy`)**: `agy plugin install https://github.com/shenjiecode/pi-for-antigravity`
- **Offline Release ZIP**: download `pi-for-antigravity-<version>.zip` from [Releases](https://github.com/shenjiecode/pi-for-antigravity/releases), extract, and run `node ./install.cjs`

Restart Antigravity App and check **Customizations → Installed**.

To **update locally** later (keeps your existing API keys and model config—no re-setup needed):
```bash
npm i -g pi-for-antigravity@latest
pfa install
```
Then restart Antigravity App.

## Antigravity Web / Remote Agents

Remote Agents run in fresh cloud Linux VMs (Node.js 22 preinstalled) where local stdio MCP plugins are not carried over. Because `pfa` embeds the Pi SDK and supports pure environment-variable auth, you can configure it once globally for all remote projects:

1. **Global Environment Variables (one-time)**: locally run `pfa env` and paste the `.env` output into Antigravity Web **Settings → Environment → Environment variables**:
   ```env
   ZAI_CODING_CN_API_KEY=your-api-key
   PFA_EXECUTOR_MODEL=zai-coding-cn/glm-5.3-flash
   PFA_EXECUTOR_THINKING=high
   PFA_REVIEWER_MODEL=zai-coding-cn/glm-5.4
   PFA_REVIEWER_THINKING=high
   ```
   *(For custom OpenAI-compatible relays, set `PFA_BASE_URL`, `PFA_API_KEY`, and `PFA_EXECUTOR_MODEL=custom/<model-id>`. If outbound network restrictions are enabled, allow your provider's API host—e.g. `open.bigmodel.cn` for `zai-coding-cn`—and `registry.npmjs.org`.)*
2. **Global Skill (one-time)**:
   - Under **Customizations → Skills & Rules → `+`**, upload `skills/pi-delegation/` (containing `SKILL.md`).
   - *(Note: Web's `+` uploader accepts Skill folders with `SKILL.md`; if you also want an always-on rule in a specific repo, copy [rules/pi-delegation.md](rules/pi-delegation.md) into `.agents/rules/pi-delegation.md`—it is dual-mode and safe alongside the local plugin.)*
3. **Optional per-project fast startup**: in **Project Settings → Environment → Setup script** (or `.agents/environment.json`), add:
   ```bash
   npm i -g pi-for-antigravity
   ```
   If omitted, the skill automatically falls back to `npx -y -p pi-for-antigravity pfa`.

## Using with Claude Code, Cursor, or Any MCP Client

Running `pfa` with no arguments starts a standard **stdio MCP server** (`execute` and optional `review`), with zero Antigravity-specific runtime dependencies. First configure credentials once via `pfa setup` (or export your provider API key env var such as `ZAI_CODING_CN_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`):

- **Claude Code**:
  ```bash
  # With global install (npm i -g pi-for-antigravity):
  claude mcp add pi -- pfa

  # Or without global install:
  claude mcp add pi -- npx -y pi-for-antigravity
  ```
- **Cursor / Windsurf / Codex / Any stdio MCP client** (`mcp.json` / `mcpServers`):
  ```json
  {
    "mcpServers": {
      "pi": {
        "command": "pfa"
      }
    }
  }
  ```
  *(Without a global install, set `"command": "npx"` and `"args": ["-y", "pi-for-antigravity"]`.)*
- **Reusing delegation rules & skills**: You can also reuse [skills/pi-delegation/SKILL.md](skills/pi-delegation/SKILL.md) (CLI fallback & agent skill) or copy [rules/pi-delegation.md](rules/pi-delegation.md) into `CLAUDE.md`, `.cursor/rules/`, or `.agents/rules/` so the main agent knows when to delegate and when to keep work local.

## CLI Commands (`pfa`)

| Command | Purpose |
| --- | --- |
| `pfa setup` | One-time interactive (or flag-driven) API key + role model setup |
| `pfa auth set\|list\|remove` | Manage API keys in `pfa`'s isolated store (supports `--key-stdin`, `--base-url`) |
| `pfa config show\|set` | Inspect or update `executor` / `reviewer` model, thinking level, and enabled state |
| `pfa models [provider] [--all]` | List authenticated models (or all built-in models with `--all`) |
| `pfa status [--json]` | Verify active config path, masked credentials, and resolved models |
| `pfa env` | Print pasteable `.env` lines for Antigravity Web **Settings → Environment** |
| `pfa install` | Install/update the bundled Antigravity plugin |
| `pfa exec` (alias `execute`) | Run delegated execution from CLI (JSON `stdout`, live `[pfa]` progress on `stderr`) |
| `pfa review` | Run independent read-only Git review from CLI |
| `pfa` | Start stdio MCP server (exposes only `execute` and optional `review`) |

## Configuration & Environment Overrides

Configuration is stored in `~/.config/pi-for-antigravity/config.json` (Windows: `%APPDATA%\pi-for-antigravity\config.json`), overridable via `--config`, `PFA_CONFIG`, or `PFA_HOME`.

```json
{
  "roles": {
    "executor": {
      "provider": "zai-coding-cn",
      "model": "glm-5.3-flash",
      "thinking": "high"
    },
    "reviewer": {
      "enabled": true,
      "provider": "zai-coding-cn",
      "model": "glm-5.4",
      "thinking": "high"
    }
  }
}
```

- **Environment variables always override file config** (ideal for remote VMs and CI):
  - API keys: any built-in Pi provider variable (`ZAI_CODING_CN_API_KEY`, `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `GEMINI_API_KEY`, `DEEPSEEK_API_KEY`, etc.) or `PFA_BASE_URL` + `PFA_API_KEY` (+ optional `PFA_PROVIDER`, `PFA_API`).
  - Role overrides: `PFA_EXECUTOR_MODEL` (`provider/model`), `PFA_EXECUTOR_THINKING`, `PFA_REVIEWER_MODEL`, `PFA_REVIEWER_THINKING`, `PFA_REVIEWER_ENABLED` (`true`/`false`).
- **Storage layout**:
  - Credentials & custom endpoints: `<configDir>/pi/auth.json` and `<configDir>/pi/models.json` (`0600`), completely isolated from external `~/.pi/agent`.
  - Runtime state (`sessions/` and `runs/`): `${PLUGIN_DATA}/state` in plugin mode, or platform state dir standalone (old runs >7d/50 and inactive sessions >30d/100 are pruned automatically).
- **OS system TLS certificates**: on Node >= 22.19 / 24, `pfa` automatically trusts OS root CAs (both via `--use-system-ca` in `pfa install` and runtime CA merging) so antivirus HTTPS scanners and corporate proxies work out of the box with full certificate validation (opt out via `--no-system-ca` or `PFA_NO_SYSTEM_CA=1`).
- New calls reload config and credentials; resumed executor sessions keep their saved model settings.

## Tools & Scope

| MCP Tool | Args | Behavior |
| --- | --- | --- |
| `execute` | `prompt`, absolute `cwd`, optional `session_id`, optional `read_only` | Full builtin tools (`read,bash,edit,write,grep,find,ls`) by default; `read_only: true` restricts a call to `read,grep,find,ls` (no edits/shell). Concurrent sessions share `cwd` (same session rejects overlap). |
| `review` | `prompt`, absolute `cwd`, optional `base_ref` | Fresh context; read-only tools (`read,grep,find,ls`); includes diff summary (lockfile churn omitted from the main diff file) and untracked files. |

- MCP keeps a minimal tool surface (`execute` + optional `review` only; configuration stays out of MCP).
- Sessions run completely isolated inside the embedded Pi SDK (`noExtensions`, `noSkills`, `noPromptTemplates`, `noThemes`) with direct real-time `notifications/progress` streaming and `stats` (`elapsed_ms`, `turns`, `tool_calls`, `usage`, `context_tokens`, `session_turns`). Long output truncates at 24,000 chars inline with full text saved at `output_path`.
- **Not supported in multi-agent swarm / team modes**: `pi-for-antigravity` is designed for **2-tier single-agent delegation** (main agent → `pfa` worker). Nesting `pfa` inside multi-agent swarm or cluster modes—such as Antigravity `/swarm`, Claude Code Agent Teams, or similar multi-worker orchestrators—is **not supported**: swarm workers already isolate context and parallelize work, and adding a 3rd delegation hop (`coordinator → worker → lighter pfa model`) degrades contract fidelity and increases rework. Use `pfa` in regular single-agent conversations, and let swarm/team workers execute directly.

## Development

```bash
npm ci
npm run check          # version sync, typecheck, architecture, docs, build, bundle, npm pack manifest
npm test               # offline test suite (real embedded Pi SDK + E2E scenarios against local mock SSE server)
npm run audit:production # fail on high/critical runtime dependency advisories
npm run validate:agy   # validate repo root and bundled plugin via agy CLI
npm run package:plugin # build portable ZIP + SHA-256
npm run test:live -- --config /abs/path/config.json  # calls real models
```

See [design](docs/design.md), [verification](docs/verification.md), [releasing](docs/releasing.md), and [contributing](CONTRIBUTING.md). Licensed under [MIT](LICENSE).
