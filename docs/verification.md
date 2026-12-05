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

## Recorded results (2026-12-05, `v1.0.0`)

Major release migrating to an embedded, self-managed `@earendil-works/pi-coding-agent@1.8.0` SDK, adding the short `pfa` CLI, isolated API-key store, Antigravity Web / Remote Agents support, and comprehensive static/E2E gates.

| Check | Result |
| --- | --- |
| `npm run check` (version, typecheck, architecture, docs, build, bundle, npm pack manifest) | Passed (15 source files verified, 33 npm tarball files verified, 0 errors) |
| Linux offline tests (`npm test`, Node 22.23) | **63 passed, 0 failed, 0 skipped** (real embedded Pi SDK + local mock OpenAI SSE server, incl. `~/.pi/agent` isolation, Remote VM reboot auto-auth loop, env-over-file precedence, POSIX `0600` perms, read-only guardrails, wire faults, 4-process concurrency, plugin upgrade zero-relogin) |
| Portable ZIP (`npm run package:plugin`) & ESM `server.mjs` standalone bundle | Passed (`pi-for-antigravity-1.0.0.zip` + `.sha256`) |
| `npm run audit:production` (`--audit-level=high`) | Passed (0 high/critical vulnerabilities) |

## Historical release baseline (2026-11-28, `v0.2.8`)

Revision: `d8013d4` ([Release CI run](https://github.com/shenjiecode/pi-for-antigravity/actions/runs/46102740176)).

| Check | Result |
| --- | --- |
| Linux / Windows offline tests (Node 22.19 & 24) | 47/49 passed |
| `agy plugin validate --strict` (local root, bundled dir, and remote GitHub URL) | Passed (0 errors, 0 warnings) |
| Live `agy` multi-file sessions (Linux, `glm-5.3-flash` executor + `glm-5.4` reviewer) | Verified parallel read/edit `execute` calls and independent read-only `review` |

## Unverified offline

- **Real third-party cloud provider APIs** (Z.AI, OpenRouter, OpenAI, Anthropic, etc.): verified on demand via `npm run test:live`.
- **`agy plugin validate --strict`** and **Windows desktop App UI**: require local Antigravity installation.
