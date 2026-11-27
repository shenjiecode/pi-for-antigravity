# Verification record

[English overview](../README.md) · [中文说明](../zh.md)

These are recorded checks, not guarantees for every machine, model, or later revision. Offline fixtures, real pi startup, model-backed calls, and desktop App acceptance are reported separately.

## v0.2: plugin data, Windows, and App installation

Date: **2026-11-26**.

### Completed checks

- Local Linux: TypeScript check passed; **36 offline tests passed, 2 Windows-only tests skipped**.
- Native GitHub Windows runner: **38 tests passed, 0 skipped**. Coverage included npm/official managed entry resolution, missing PATH entries, cancellation/descendant cleanup, MCP stdio, Unicode/space-containing paths, and installation/updates.
- GitHub Linux runner: **36 passed, 2 Windows-only tests skipped**.
- Both platforms produced standalone ZIPs. The installer copied the plugin without agy/npm on PATH. Release templates contained no development-machine Node/config absolute paths.
- Final implementation CI: [45839904073](https://github.com/shenjiecode/pi-for-antigravity/actions/runs/45839904073), code revision `56b376f`.
- Both runners also installed real `@earendil-works/pi-coding-agent@1.5.2` and used this project's entry resolver to run `--version` and extension/MCP-disabled `--help`. On Windows, `node.exe` launched the package's `dist/bundle/cli.js`. **No model credentials or model calls were involved in this check.**
- Official `agy plugin validate --strict` passed: one MCP server, one rule, no agents/hooks.
- Local `npm run install:app` upgraded to 0.2.0, followed by a repeat update through `npm run install:agy`. `agy plugin list --json` recognized the enabled plugin; personal configuration was not overwritten.
- On first connection, agy created migrated configuration in its actual `PLUGIN_DATA`. The original `~/.config/pi-agents-mcp/config.json` SHA-256 remained unchanged, as did the executor/reviewer model choices. Migrated config explicitly retained the old state directory.
- Model-backed calls through a standard MCP client passed after upgrading: GLM-5.3-Flash wrote files, ran Node assertions, and resumed its session. GLM-5.4 identified an intentionally introduced subtraction bug without modifying target files.
- Migrated configuration resumed a genuine v0.1 session and recalled a marker previously stored only in conversation. The session was neither recreated nor moved.
- `npm audit` reported **0 vulnerabilities**. ZIP tooling used dev dependency `fflate@0.8.3`; that packaging tool was not added to the MCP runtime.

### Limits and blocked checks

- The v0.2 agy conversation hit `RESOURCE_EXHAUSTED` / HTTP 429 because the host model's third-party quota was exhausted. Plugin connection and config migration occurred, but the main-model answer did not complete. **This was not a successful full v0.2 agy model end-to-end test.** No main-model or permission change was made to bypass the limit.
- The 38 Windows tests ran on a real Windows OS but simulated model behavior with fixtures. Real pi CLI startup was checked separately; **Windows real-model calls were not tested**.
- **Windows Antigravity App UI acceptance remains unperformed**, including enablement, authorization, and background presentation.
- macOS, arbitrary custom Windows shell wrappers, and all third-party MCP clients have not been verified.

## v0.1 historical verification

The following results are historical, not checks rerun for v0.2.

Date: **2026-11-26**. Environment: Linux, Node.js `24.14.1`, pi `1.5.2`, agy `1.5.18`.

### 1. Offline tests

```bash
npm run check
npm test
```

TypeScript passed; **16 tests passed**, without real model calls.

Coverage:

- stdio MCP handshake, discovery, and calls.
- Executor full builtin tools; extensions and nested MCP disabled for both roles.
- Reviewer read-only arguments and independent context.
- Executor continuation, pinned model configuration, and working-directory matching.
- Concurrent independent sessions and rejection of overlapping calls to one session.
- Startup failures, nonzero exits, output truncation, empty answers, and startup-only logs without a fresh model answer.
- Failed continuation did not reuse a previous successful answer.
- Cancellation and MCP disconnect cleanup, including descendants with detached process groups.
- Staged, unstaged, and untracked review materials; non-Git and unborn repositories; invalid baselines.
- Disabled reviewer omitted from tool discovery.
- Standalone `server.cjs` worked outside the source checkout.

### 2. Plugin build, installation, and updates

```bash
npm run validate:agy
npm run install:agy
agy plugin list --json
```

Official strict validation recognized:

- One MCP server: `pi`.
- One rule: `pi-delegation.md`.
- Zero agents, hooks, or skills.

The missing logo produced only an informational note, not a validation warning/error.

The plugin was installed and enabled at `~/.gemini/config/plugins/pi-agents-mcp/`. Repeat installation replaced the plugin copy successfully; personal model config had the same SHA-256 before and after installation. Main-model settings, existing global rules, and global permissions were not modified.

### 3. Real-model smoke test

This command consumes model-provider quota:

```bash
npm run test:live -- --entry ~/.gemini/config/plugins/pi-agents-mcp/server.cjs
```

Models:

- Executor: `zai-coding-cn/glm-5.3-flash`, `high`.
- Reviewer: `zai-coding-cn/glm-5.4`, `high`.

Observed results:

1. The executor created an addition module and Node assertion script in a temporary Git repository, then ran validation. The smoke harness independently reran the assertions successfully.
2. The resumed executor recalled a marker from the preceding conversation that had not been written into project files.
3. The harness deliberately changed addition to subtraction; the reviewer read the files and identified that defect.
4. Target-file contents were identical before and after review.
5. pi session records showed only `read`, `grep`, `find`, and `ls` declared for the reviewer, with no write or shell tool calls.

This demonstrates the call path and read-only tool selection, not universal review accuracy. The main agent still assesses findings. A defect in current code does not establish whether its author ran tests earlier.

### 4. agy delegation-rule check

A fresh headless agy conversation with the plugin enabled was asked only to explain task division, not edit files.

It recognized:

- Server: `pi-agents-mcp_pi`.
- Tools: `mcp_pi-agents-mcp_pi_execute`, `mcp_pi-agents-mcp_pi_review`.

Its response retained architectural judgment, planning, concurrency coordination, and final acceptance; delegated a 60-file migration and long-log analysis; described review as optional and batchable through a common `base_ref`; retained Browser, research, and self capabilities; and allowed direct small edits.

This was one observed behavior check, not a guarantee of every future model decision. The plugin did not remove native tools or subagents.

### 5. agy background Review end to end

First, default headless permissions were checked: agy denied the unapproved MCP call and reported that it could not display an approval prompt. This was a host authorization decision, not an MCP connection failure.

A second run used only this session-scoped permission:

```json
{
  "permissions": {
    "allow": ["mcp(pi-agents-mcp_pi/review)"]
  }
}
```

Observed results:

- agy called the plugin's `review` tool.
- agy reported the main agent idle while waiting for one background task.
- MCP returned `completed` and concrete GLM-5.4 findings.
- After completion, the main model resumed its response and explained the subtraction defect and its effect on assertions.

No `--dangerously-skip-permissions` flag or permanent permission change was used.

Locally, `agy mcp list` showed no independently configured servers even though the plugin's MCP loaded in conversations. For this version, use `agy plugin list --json`, the conversation's `/mcp`, and actual calls rather than registering the same server again.

### 6. v0.1 coverage gaps

At the time of this historical run, Windows and macOS were untested. v0.2's Windows evidence is listed separately above.

Still not established by these records:

- Provider-extension-based models: extensions are intentionally disabled and these models are unsupported.
- Every agy TUI cancellation, concurrency, or long-offline recovery scenario.
- Every MCP client's background-task and timeout behavior.
- Long-term cost, speed, or defect-rate comparisons on large projects.
- Cleanup of processes that deliberately detached into external services.

Source, example configuration, and test scripts are tracked. Actual sessions, temporary fixtures, personal configuration, and permission-test logs remain local and are not committed.
