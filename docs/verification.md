# Verification

[README](../README.md) · [中文说明](../zh.md)

## Commands

```bash
npm ci
npm run check          # version sync + typecheck + architecture + docs + build + bundle + npm pack manifest
npm test               # full offline suite (embedded Pi SDK + local mock SSE server + E2E scenarios)
npm run audit:production
npm run validate:agy   # requires agy CLI
npm run package:plugin # portable ZIP + SHA-256
npm run test:live -- --config /abs/path/config.json  # calls real models (uses quota)
```

CI ([test.yml](../.github/workflows/test.yml)) runs `npm run check`, `npm test`, portable ZIP packaging, and production dependency audit on Linux and Windows (Node 22.19.0 & 24).

## Historical release baseline (2026-11-28, `v0.2.8`)

Revision: `d8013d4` ([Release CI run](https://github.com/shenjiecode/pi-for-antigravity/actions/runs/46102740176)).

| Check | Result |
| --- | --- |
| Linux offline tests (Node 22.19 & 24) | 47 passed, 2 Windows-only skipped |
| Windows offline tests (Node 22.19 & 24) | 49 passed, 0 skipped |
| Portable ZIP & `install.cjs` / `npx pi-for-antigravity install` | Passed (Linux & Windows CI) |
| `agy plugin validate --strict` (local root, bundled dir, and remote GitHub URL) | Passed (0 errors, 0 warnings) |
| Automated npm OIDC Trusted Publishing (`--provenance`) + GitHub Release | Passed (`pi-for-antigravity@0.2.8`) |
| Live `agy` multi-file sessions (Linux, `glm-5.3-flash` executor + `glm-5.4` reviewer) | Verified parallel read/edit `execute` calls and independent read-only `review` across both this repo and a Go/React full-stack repo |
| `npm audit` | 0 vulnerabilities |

## Unverified offline

- **Real third-party cloud provider APIs** (Z.AI, OpenRouter, OpenAI, Anthropic, etc.): verified on demand via `npm run test:live`.
- **`agy plugin validate --strict`** and **Windows desktop App UI**: require local Antigravity installation.
