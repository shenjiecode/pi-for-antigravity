# Design and deliberate trade-offs

[English overview](../README.md) · [中文说明](../zh.md)

This document describes the implemented v0.2 architecture and the intended product boundary. It is not a roadmap for exposing every pi feature. See [verification](verification.md) for evidence and limitations.

## 1. Product boundary

Provide two small services to Antigravity: delegated execution and optional independent review. The main agent retains reasoning, architecture, planning, task decomposition, concurrency decisions, and acceptance. Other stdio MCP clients may use the core; the bundled integration targets Antigravity App / CLI.

The plugin connects to the user's **existing local pi installation** by starting CLI subprocesses. It does not attach to an already-running pi daemon. Users install/update pi, configure providers, authenticate, and obtain their own model access. The plugin supplies no API keys, subscription, credits, model authorization, or hosted inference.

We deliberately do not embed, distribute, or expose the pi SDK, maintain a provider registry, or implement provider authentication. The MCP TypeScript SDK handles the transport; pi itself remains an external runtime. This separates installation/account ownership from task delegation and avoids maintaining a second pi runtime inside the plugin.

Configuration is limited to runtime paths, storage, the two roles' provider/model/thinking/additional prompt, and whether review is exposed. It is not a configurable wrapper for every tool, extension, resource, or agent behavior. Greater control belongs in pi or the host, not in another configuration platform here.

### Non-goals

- Workflow engines, mandatory execution/test/review pipelines, automatic repair, retry counters, error fingerprints, automatic risk routing, budget approvals, or model escalation.
- Forced worktrees, snapshots, file allowlists, file locks, or a global single-writer rule.
- Automatic acceptance, merge, or commit decisions. An executor may still use Git when explicitly tasked to do so.
- Remote execution, multi-tenancy, HTTP hosting, task databases, dashboards, or cost-accounting platforms.
- Replacing native Browser, research, self, or other subagents.
- Embedding the pi SDK, exposing a general RPC client, live steering, interactive dialogs, or multiple execution backends.
- Automatically installing/updating pi, provisioning providers, or importing model credentials into a new store.

These exclusions are deliberate scope decisions, not promises of future support. Correct error reporting, cancellation, output handling, and platform launch behavior remain necessary plumbing.

## 2. Process architecture

```text
Antigravity main agent / other MCP client
    │ stdio: execute / review
    ▼
Local MCP process (Node.js + TypeScript)
    ├─ Load role configuration
    ├─ Launch installed pi CLI using argv + stdin
    ├─ Collect final answer and small metadata
    └─ Handle errors, cancellation, and process cleanup
         ├─ executor: full builtin execution tools
         └─ reviewer: independent, read-only tool selection
```

The client owns the MCP process. There is no listening port or separately managed service. MCP stdout contains protocol messages only; diagnostics go to stderr. Child stdout/stderr are captured rather than forwarded into the protocol stream.

Each task runs `pi --print`. Prompt text goes through stdin, not a shell command string. Independent calls can execute concurrently. The worker produces its own final answer; no extra routing or summarization model is called.

Print mode does not accept mid-run steering. The caller can cancel and re-delegate, or resume an executor after a completed run. We accept this limitation rather than embedding an SDK/RPC runtime.

Local execution does not imply local inference. pi may send project context to the user's configured remote provider. Reduced host-context noise is a goal; lower total tokens, cost, or latency is not guaranteed.

## 3. Roles and tool contracts

### Host/main agent

Decides what to delegate, how to split tasks, what can run concurrently, whether/when to review, how to assess findings, and when to retry or take over. No particular main model is required. The plugin does not install a relay agent just to forward MCP calls.

### `execute`

Required: natural-language `prompt`, absolute project `cwd`.
Optional: `session_id` previously returned by this server.

- Investigates, edits, refactors, runs tests, and analyzes logs with full builtin tools.
- Has the launching user's capabilities, not elevated privileges; host and OS restrictions still apply.
- Starts fresh unless explicitly resumed. Never uses global `--continue` to guess a session.
- Resumes only an executor session with the same canonical working directory and saved role/runtime configuration.
- Rejects simultaneous calls to the same session. This protects session integrity, not the project from parallel writers.
- Allows independent sessions in the same project; the main agent coordinates overlapping changes.
- Reports actual work, checks, uncertainty, and blockers rather than waiting for interactive input.

### `review`

Required: natural-language `prompt`, absolute project `cwd`.
Optional: `base_ref`, defaulting to `HEAD` where available.

- Always starts a fresh context and never inherits executor conversation history.
- Reads original intent, review materials, relevant code, callers, and tests.
- Can inspect one change or several related changes against a common baseline.
- Returns evidence-based findings and uncertainty. Findings are advisory; no automatic acceptance or repair follows.
- Cannot run arbitrary commands, tests, edits, or another agent.

The wrapper prepares material with fixed read-only Git commands: the baseline versus the current working tree, tracked changes, and an untracked-file inventory. New files are read as needed. Deletions, renames, and binary notices remain visible; unavailable content is not presented as reviewed.

Non-Git projects can be inspected as files. Unborn repositories explicitly lack HEAD. Invalid explicit baselines fail instead of silently falling back. No snapshot or freeze is imposed, so concurrent edits can change files after the diff is prepared; the main agent decides whether to pause work or request another review.

### Results

Results include status, role, provider/model, requested and observable pi thinking level, session ID, final text, `config_path`, and local output/evidence paths. They do not enforce a response schema on the model itself.

`completed` means the model run ended, not that the requested change passed acceptance. Provider/process failures, abnormal stops, missing fresh answers, and shortened output are reported explicitly. A failed resume must not return an earlier successful answer as if it were new.

Bulk scans, tool transcripts, and internal thinking are not automatically returned. Inline final text is limited to 24,000 characters; longer results are marked and saved completely at `output_path`.

## 4. Fixed resource boundaries

Both roles use `--no-extensions --no-mcp`. No automatic tool extensions, messaging bridges, or nested MCP are loaded. Models that require provider extensions are outside the supported scope; built-in providers and pi's `models.json` remain usable.

The executor uses `--approve --tools '*'` for normal project settings/skills and the full builtin tool selection. It is not restricted by a wrapper file allowlist or forced sandbox.

The reviewer uses only `read,grep,find,ls` and disables automatic skills, prompt templates, themes, and executable project configuration. Removing only `write/edit` would be insufficient: extensions or other tools must not restore write/shell access.

Project context such as `AGENTS.md` remains readable. Reviewer read-only behavior is a tool boundary, not an OS security sandbox. pi itself still persists sessions/logs; this is not a defense against a malicious pi runtime. Validation that requires a shell is reported to the main agent rather than granted automatically.

## 5. Configuration, storage, and migration

Precedence:

1. Explicit `--config`.
2. `PI_AGENTS_CONFIG`.
3. Host-provided `${PLUGIN_DATA}/config.json`.
4. Standalone user configuration.

`pi.command` selects the installed command, native executable, or JavaScript entry. Optional `pi.agentDir` selects an existing pi configuration directory. Optional `stateDir` sets local records. Relative paths resolve from the configuration file's directory.

Enabled roles explicitly select provider, model, and thinking, with an optional additional prompt. `reviewer.enabled: false` omits the tool; reconnect after changing exposure. Enabled never means mandatory. New calls reload settings; resumed executors retain their saved configuration.

The bundled GLM configuration is an editable example, not a model dependency or authorization grant. pi handles model availability, credentials, and thinking normalization. The observed local GLM-5.4 setup maps requested `medium` to `high`; a selectable client-side label cannot establish a new server-side effort tier. No cost or token budget is enforced here.

### Plugin mode

- `PLUGIN_ROOT` contains replaceable code. User configuration must not live there.
- The host supplies `PLUGIN_DATA`; its internal path is never guessed.
- Missing default plugin configuration is initialized from the old standalone config, or from the packaged example. Initialization makes no model request.
- Explicit config paths must already exist. Existing plugin config is never overwritten, even if invalid.
- First-start creation publishes a complete file without overwriting another startup's config. This is configuration integrity, not a task lock.
- Fresh installs use `${PLUGIN_DATA}/state/` when tasks run.
- Migration retains the original config, resolves original relative paths, and preserves the old state directory so existing session IDs still work. Historical records are not automatically moved.
- App and CLI may provide different data directories. Users can explicitly choose a shared external configuration.

### Standalone mode

Linux/macOS default to `~/.config/pi-agents-mcp/config.json` and `~/.local/state/pi-agents-mcp/`. Windows defaults to `%APPDATA%\pi-agents-mcp\config.json` and `%LOCALAPPDATA%\pi-agents-mcp\`. XDG overrides and explicit paths remain supported.

Sessions reuse pi's persistence with small wrapper metadata, outside the target project. They are not a conversation/task database or a policy system.

## 6. Windows launch and process lifecycle

The MCP invokes pi on the machine where it runs; it does not automatically enter WSL or connect to a development machine.

For Windows, lookup checks PATH and then pi's agent `bin`, `%APPDATA%\npm`, and the Node directory. Official managed installs use the adjacent `pi-launcher.js`, leaving active release selection to pi. npm shims resolve via the installed package's `package.json` / `bin.pi`.

JavaScript entries run under Node with argument arrays. Native executables run directly. Unknown shell wrappers fail with an actionable error instead of being interpreted as arbitrary command strings. Paths containing spaces, Unicode, or shell metacharacters remain arguments. Git/Git Bash setup remains pi's responsibility.

Cancellation and MCP disconnect stop owned runs and attempt to clean up identifiable descendants, including detached process groups covered by tests. There is no guarantee of cleaning up processes that have deliberately become unrelated external services. The wrapper does not silently switch models or retry failed coding tasks; pi's own network retry behavior is separate.

## 7. Antigravity integration and distribution

One MCP server and one short `always_on` rule are installed. No custom agent, skill, or hook is added. The rule recommends delegating execution-heavy work, keeps small direct actions available, and makes review optional and batchable. It leaves native Browser and other subagents intact. Guidance cannot guarantee future model choices.

The server key is `pi`; Antigravity exposes `pi-agents-mcp_pi`. `eager: true` makes the two tools visible, and `background: "always"` uses host task handling. `timeoutSeconds: -1` avoids host-default timeouts for long work. These are host options, not a task-budget policy or portable MCP guarantee. Other clients can wait for the same normal long-running calls.

- `npm run build:plugin` creates a standalone server, installer, example config, English/Chinese readmes, and license notices.
- `npm run package:plugin` creates a ZIP and SHA-256. Templates remain portable.
- `node install.cjs` / `npm run install:app` install without agy CLI.
- `npm run install:agy` validates and installs through the official CLI using a temporary personalized copy.
- Only the local installed copy pins Node. Updates preserve personal settings and explicit external config selections; v0.1's default pin migrates to host storage.
- App management uses Customizations → Installed; CLI management uses `/plugin` or `agy plugin` commands.
- Installation never changes the main model, global rules, native agents, or permission policy. Headless calls require host authorization; do not bypass this with broad permission flags.
- The installer does not delete personal data. Host cleanup of `PLUGIN_DATA` on uninstall is not controlled by this project; users may back it up.

The repository is `pi-for-antigravity`, displayed as **Pi for Antigravity**. Package/plugin IDs, MCP namespaces, configuration/state directories, and existing release asset names retain `pi-agents-mcp` for compatibility. The repository is private, uses MIT, and has no published npm package or Marketplace entry. License selection does not change visibility or grant provider access. GitHub source installation is not supported until a runnable plugin root is distributed.

## 8. Evidence and references

[Verification](verification.md) separates offline tests, real pi startup, real model calls, and desktop UI acceptance. In particular, Windows CI is not a Windows App UI test. The v0.1 agy background Review passed; the v0.2 host connected and migrated configuration, but its model response was blocked by quota (429). Standard MCP real-model tests and old-session continuation passed on Linux.

[pi-delegate-mcp](https://github.com/howznguyen/pi-delegate-mcp) was examined as a reference, not forked or added as a dependency. The inspected version used pi SDK `^0.84.3`; it was not fully audited or run. This project deliberately keeps the local CLI boundary instead of adopting its runtime/task-management approach. Any future reuse would require retaining the applicable license and attribution.

Official references used for the implementation:

- [MCP stdio](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/stdio)
- [Antigravity MCP](https://antigravity.google/docs/mcp?app=cli), [Build plugins](https://antigravity.google/docs/build-plugins/), [Rules](https://antigravity.google/docs/rules/), [Plugins](https://antigravity.google/docs/plugins/), [Customization discovery](https://antigravity.google/docs/customization-discovery/), [Subagents](https://antigravity.google/docs/subagents/)
- [pi CLI integration](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/cli-integration.md), [CLI options](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/cli.md), [Windows](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/windows.md), [Windows installer](https://pi.dev/install.ps1)
- [Node Windows command launching](https://nodejs.org/api/child_process.html#spawning-bat-and-cmd-files-on-windows)
- [GLM model/effort documentation](https://docs.bigmodel.cn/cn/coding-plan/latest-model)

Recheck actual CLI behavior when versions change. Prior SDK/RPC research does not imply an SDK/RPC backend is included or planned.
