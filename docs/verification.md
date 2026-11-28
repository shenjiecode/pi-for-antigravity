# Verification

[README](../README.md) · [中文说明](../zh.md)

## Commands

```bash
npm ci
npm run check
npm test               # offline fixtures, no model calls
npm run validate:agy   # requires agy CLI
npm run package:plugin
npm run test:live -- --config /abs/path/config.json  # calls real models (uses quota)
```

CI ([test.yml](../.github/workflows/test.yml)) runs offline tests, `node scripts/check-pi.mjs` against `pi 1.5.2` (no model calls), portable ZIP packaging, and `npm pack --dry-run` on Linux and Windows (Node 22.19.0 & 24).

## Recorded results (2026-11-28, `v0.2.8`)

Revision: `d8013d4` ([Release CI run](https://github.com/shenjiecode/pi-for-antigravity/actions/runs/46102740176)).

| Check | Result |
| --- | --- |
| Linux offline tests (Node 22.19 & 24) | 47 passed, 2 Windows-only skipped |
| Windows offline tests (Node 22.19 & 24) | 49 passed, 0 skipped |
| Real `pi 1.5.2` CLI startup (Linux & Windows) | `--version` and isolated `--no-extensions --no-mcp --no-skills --no-prompt-templates --no-themes --help` passed (no model calls) |
| Portable ZIP & `install.cjs` / `npx pi-for-antigravity install` | Passed (Linux & Windows CI) |
| `agy plugin validate --strict` (local root, bundled dir, and remote GitHub URL) | Passed (0 errors, 0 warnings) |
| Automated npm OIDC Trusted Publishing (`--provenance`) + GitHub Release | Passed (`pi-for-antigravity@0.2.8`) |
| Live `agy` multi-file sessions (Linux, `glm-5.3-flash` executor + `glm-5.4` reviewer) | Verified parallel read/edit `execute` calls and independent read-only `review` across both this repo and a Go/React full-stack repo |
| `npm audit` | 0 vulnerabilities |

## Unverified

- **Windows desktop App UI** and **Windows real-model calls** have not been tested manually.
- **macOS**, custom non-npm Windows wrappers, and third-party MCP clients' background/timeout behavior are unverified.
