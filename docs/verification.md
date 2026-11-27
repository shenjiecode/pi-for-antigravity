# Verification

[English overview](../README.md) · [中文说明](../zh.md)

Offline tests, real CLI startup, model-backed calls, and desktop UI acceptance are different checks. Results below are dated evidence, not guarantees for every platform, model, or later revision.

## Reproduce the checks

```bash
npm ci
npm run check
npm test                # Offline fixtures; no model calls
npm run validate:agy     # Requires agy CLI
npm run package:plugin
```

CI runs on Linux and Windows. It additionally installs pi `1.5.2` under `build/pi-runtime` and runs `node scripts/check-pi.mjs` to check real CLI startup without credentials or model calls. See [.github/workflows/test.yml](../.github/workflows/test.yml).

For an explicit model-backed smoke test:

```bash
npm run test:live -- --config /absolute/path/config.json
```

**This spends provider quota.** It creates a temporary Git project, exercises execution and continuation, introduces a defect, and checks reviewer findings and target-file preservation. Sessions and temporary evidence remain local; do not commit them.

## Recorded v0.2 results

Date: **2026-11-26**. Implementation revision: `56b376f`; [CI run](https://github.com/shenjiecode/pi-for-antigravity/actions/runs/45839904073).

| Check | Recorded result |
| --- | --- |
| TypeScript and local Linux offline tests | Passed; 36 tests passed, 2 Windows-only tests skipped |
| GitHub Linux offline tests | 36 passed, 2 Windows-only tests skipped |
| GitHub Windows offline tests | 38 passed, 0 skipped; model behavior simulated by fixtures |
| Real pi `1.5.2` startup on both runners | `--version` and extension/MCP-disabled `--help` passed; no model calls |
| Portable packaging on both runners | ZIP created; installer worked without agy/npm on PATH; no machine-specific paths in templates |
| Official plugin validation | Passed; one MCP server and one rule, no agents/hooks |
| Linux App-directory and CLI installation/update | Passed; enabled registration and personal configuration preserved |
| Host configuration migration | Original standalone config SHA-256 and model choices unchanged; old state directory retained |
| Linux model-backed MCP calls | GLM-5.3-Flash executed tests and resumed; GLM-5.4 identified an intentional subtraction defect without modifying target files |
| Genuine v0.1 session after migration | Resumed and recalled a conversation-only marker; no session recreation or move |
| Dependency audit at that revision | `npm audit` reported 0 vulnerabilities; packaging used dev dependency `fflate@0.8.3` |

Offline coverage includes MCP discovery/calls, role boundaries, continuation, pinned settings, independent concurrency, same-session conflicts, failure/empty/stale output, truncation, cancellation/disconnect cleanup, Git/non-Git review materials, Windows launchers/Unicode paths, and installation/configuration preservation. On Windows, the real npm-installed pi entry was launched through `node.exe` and `dist/bundle/cli.js`.

## Historical host integration evidence

v0.1 was tested on **2026-11-26**, with Linux, Node.js `24.14.1`, pi `1.5.2`, and agy `1.5.18`. Its 16 offline tests and plugin validation passed.

- Model-backed execution and continuation used `zai-coding-cn/glm-5.3-flash`, `high`. The smoke harness independently reran the generated assertions.
- Independent review used `zai-coding-cn/glm-5.4`, `high`. Session records declared only `read,grep,find,ls`; no shell/write calls occurred and target files stayed unchanged.
- A fresh agy conversation recognized optional/batched review, retained host planning/final judgment and other subagents, and allowed small direct edits. This is one observation, not a guarantee of future model choices.
- An unapproved headless review was denied by the host. With session-only `mcp(pi-agents-mcp_pi/review)` permission, agy ran a background review, received findings, and continued its answer. No broad permission bypass or permanent permission change was used.

These are historical results, not v0.2 host-model retests.

## Unverified or blocked

- **The full v0.2 agy conversation retest was blocked** by `RESOURCE_EXHAUSTED` / HTTP 429 from host-model quota. Plugin startup and migration succeeded, but the main-model answer did not complete. No model/permission change was made to bypass the limit.
- **Windows real-model calls and desktop App UI acceptance are unverified**, including enablement, authorization, and background presentation. Offline Windows CI and real CLI startup do not establish either.
- macOS, arbitrary custom Windows wrappers, every MCP client's timeout/background behavior, and all agy TUI cancellation/concurrency/recovery paths remain unverified.
- No long-term cost, speed, or defect-rate comparison is claimed. Review smoke tests do not establish universal review accuracy.
- Descendant cleanup does not guarantee cleanup of processes that detach into unrelated external services.
- Provider-extension-based models are unsupported by design because both roles disable extensions.
