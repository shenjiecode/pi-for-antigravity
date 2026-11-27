# Release preparation

## Branches and versions

Use `main` plus short-lived `feat/*`, `fix/*`, and `chore/*` branches. Merge through a PR after the Tests workflow passes. No permanent `develop` or release branch is needed while only one release line is maintained. Configure repository rules to require CI and disallow force pushes to `main`; this document does not configure GitHub rules.

Release tags identify commits already merged into `main`. Use `vX.Y.Z` for stable releases and `vX.Y.Z-rc.N` (or `alpha.N` / `beta.N`) for prereleases. Never move a published tag or replace published assets; fixes get a new version.

Update these versions together:

- `package.json`
- Both root version fields in `package-lock.json`
- `integrations/antigravity/plugin.json`
- MCP server version in `src/server.ts`

`npm run check:version` checks agreement; `npm run check:version -- v0.2.0` also checks a proposed tag. Version changes are deliberate: this preparation does not itself bump the version or create a tag.

## Candidate checklist

1. Review the complete diff, including pre-existing local changes. Do not commit personal configuration, credentials, logs, or sessions.
2. Run `npm ci`, `npm run check`, `npm test`, `npm run validate:agy` (requires agy), and `npm run package:plugin`.
3. Confirm the final commit's Linux/Windows CI passes on Node 22.19.0 and 24. CI includes real pi CLI startup, but no model calls. Adding matrix entries is not evidence that those runners have passed.
4. Inspect the ZIP's contents, portable launcher configuration, MIT license, third-party notices, and SHA-256. Install the extracted candidate ZIP, not only the source checkout.
5. Separately record real-model execution/continuation/review and desktop App acceptance (enablement, authorization, background results, updates preserving personal config). Real-model checks spend quota and are manual, not automatic CI steps.
6. Update `docs/verification.md` with commit, environment, actual results, and limitations. Keep root English/Chinese and packaged English/Chinese readmes aligned. Unverified platforms must be stated explicitly; a prerelease is appropriate while host acceptance is incomplete.

## Draft workflow and publication

After explicit maintainer approval, create and push the version tag on the accepted `main` commit. Pushing a `v*` tag starts `.github/workflows/release.yml`:

1. Check that the tag matches all version fields and that its commit is an ancestor of `origin/main`.
2. Run the reusable Tests workflow against that tagged commit on Linux/Windows and both supported test Node versions.
3. Download the tested Ubuntu/Node 24 artifact; do not rebuild it for publication. The ZIP is portable, so only one ZIP and its SHA-256 are attached.
4. Verify SHA-256 and create a **draft** GitHub Release. Prerelease tags also set the prerelease flag. Only this job gets `contents: write`; no provider credentials are needed.

The workflow never publishes the draft automatically and never overwrites an existing release. A rerun after successful draft creation will fail at creation rather than replace assets. Inspect the existing draft instead.

Before manually publishing, download its exact ZIP, complete candidate acceptance, replace/review generated notes with meaningful changes and known limits, and verify version/checksum. If the candidate fails, leave it unpublished and prepare a new candidate version/tag rather than silently replacing assets.

Repository visibility, npm publication, Marketplace distribution, and branch/tag protection settings are separate explicit maintainer decisions. MIT licensing does not make a private repository public. Keep `package.json` private and existing package/plugin identifiers unchanged.
