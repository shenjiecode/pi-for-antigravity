# AGENTS.md

## Project status

The local stdio MCP and Antigravity App / CLI integration are implemented. Read `README.md` and `docs/design.md` first. Never present unverified platform or model behavior as tested.

## Product boundaries to preserve

- Provide a small execution/optional-review bridge to the user's existing local pi CLI, not a general agent platform or workflow engine.
- Keep configuration limited to essential runtime/storage paths and two-role settings. Do not expose every pi feature or build a second configuration layer.
- Do not embed/distribute/expose the pi SDK, install or update pi automatically, implement provider authentication, store model credentials, or provide model accounts, subscriptions, credits, or access rights. These remain the user's and pi's responsibility.
- The main agent decides task decomposition, concurrency, whether to review, repairs, and final delivery.
- Keep the executor's full builtin execution tools. Do not add file allowlists, forced worktrees, a global single-writer rule, or per-command approval.
- The reviewer has independent context and read-only tools. Do not grant arbitrary shell or writable extension access just to run tests. This is a tool boundary, not an OS sandbox.
- No automatic review, failure counters, error fingerprints, fixed repair rounds, or programmatic quality gates.
- Do not bind the project to a main model, provider, or GLM version. Model and thinking are role settings; examples do not grant model access.
- Keep exactly two business tools backed by the local pi CLI. Use host background-task support; do not add a task database or polling API.
- Both roles disable pi extensions and nested MCP. Do not automatically load messaging bridges or other extensions. Provider-extension-dependent models remain unsupported.
- Antigravity integration includes only MCP and a short rule. Do not change the main model, add takeover agents/hooks, or restrict native Browser and other subagents.
- Argument parsing, stdio handling, process exit, and cancellation are necessary plumbing, not a reason to add scheduling policies.

## Implementation and verification

- Read current official pi documentation and examples before changing CLI usage or resource loading. SDK/RPC integration would require an explicit scope decision, not a silent backend replacement.
- `pi-delegate-mcp` is a reference, not a fully audited or compatibility-tested dependency. Respect licenses and attribution before reusing code.
- Never commit API keys, pi credentials, personal logs, or session files.
- The main agent evaluates model output, test evidence, and review findings. A completed tool call does not mean code passed acceptance.
- `npm test` is offline. `npm run validate:agy` validates plugin structure. `npm run test:live` calls real models and spends quota; clearly disclose that before running it.
- `npm run install:app` / `node install.cjs` do not require agy CLI; `npm run install:agy` uses the official CLI. Preserve personal configuration and host permissions in both flows.
- Prefer host-injected `PLUGIN_DATA` in plugin mode; never guess its physical location. `PLUGIN_ROOT` contains replaceable code, not user configuration.
- Keep release ZIPs portable; pin Node only in the locally installed copy. On Windows, launch a local JavaScript entry or native executable without turning task text into a shell command string.
- Report Windows offline CI, real pi CLI startup without model calls, real model calls, and desktop App acceptance separately.

## Documentation and distribution

- English is the default documentation language. Keep root `zh.md` aligned with `README.md`, and keep the packaged English/Chinese readmes aligned under `integrations/antigravity/`.
- Describe deliberate exclusions as product boundaries, not a promised roadmap. Distinguish local execution from potentially remote model inference.
- Retain MIT and third-party license notices in builds. Choosing MIT does not authorize changing repository visibility, publishing npm, or replacing release assets.
- Do not rename repository/package/plugin identifiers without explicit approval; preserve configuration and session compatibility when a rename is authorized.
