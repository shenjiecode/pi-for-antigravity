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

CI ([test.yml](../.github/workflows/test.yml)) runs offline tests, `node scripts/check-pi.mjs` against `pi 1.5.2` (no model calls), and packaging on Linux and Windows (Node 22.19.0 & 24).

## Recorded results (2026-11-26)

Revision: `56b376f` ([CI run](https://github.com/shenjiecode/pi-for-antigravity/actions/runs/45839904073)).

| Check | Result |
| --- | --- |
| Linux offline tests | Passed (Windows-only lookup tests skipped) |
| Windows offline tests | Passed (0 skipped) |
| Real `pi 1.5.2` CLI startup (Linux & Windows) | `--version` and `--no-extensions --no-mcp ... --help` passed (no model calls) |
| Portable ZIP & `install.cjs` (no `agy`/`npm` on PATH) | Passed |
| `agy plugin validate --strict` & Linux install/update | Passed |
| Linux live model smoke (`test:live`) | GLM-5.3-Flash executed/resumed; GLM-5.4 flagged defect read-only |
| `npm audit` | 0 vulnerabilities |

Historical v0.1 host test (`agy 1.5.18`, Linux): unapproved headless review denied by host; session-scoped `mcp(pi-agents-mcp_pi/review)` permission completed background review cleanly.

## Unverified

- **Windows desktop App UI** and **Windows real-model calls** have not been tested.
- **Full v0.2 `agy` conversation retest** was blocked by host-model quota (HTTP 429) after plugin startup succeeded.
- **macOS**, custom non-npm Windows wrappers, and third-party MCP clients' background/timeout behavior are unverified.
