# Releasing

## Branch & version workflow

- Develop on short-lived `feat/*`, `fix/*`, and `chore/*` branches; merge to `main` via PR after [Tests](../.github/workflows/test.yml) passes.
- Bump versions with npm (automatically syncs `package.json`, `package-lock.json`, `plugin.json`, `mcp_config.json`, and `src/version.ts` via `scripts/sync-version.mjs`):

```bash
git checkout -b chore/release-v0.3.0
npm version 0.3.0 --no-git-tag-version   # or: patch / minor / prerelease --preid=rc
git commit -am "chore: release v0.3.0"
```

Open a PR to `main` and merge once CI passes. Never move a published tag or overwrite published assets.

## Two-stage release pipeline

### Stage 1 — Candidate draft (`push` tag `v*`)

```bash
git checkout main && git pull
git tag v0.3.0 && git push origin v0.3.0
```

[.github/workflows/release.yml](../.github/workflows/release.yml) runs automatically:
1. Checks tag/version agreement (`scripts/check-version.mjs`) and `origin/main` ancestry.
2. Runs [test.yml](../.github/workflows/test.yml) on Linux and Windows (Node 22.19.0 & 24), including `pi 1.5.2` CLI startup, plugin ZIP packaging, and `npm pack --dry-run`.
3. Downloads the tested Ubuntu/Node 24 `pi-for-antigravity-<ver>.zip` + `.sha256`, verifies checksum, and creates a **Draft** GitHub Release (marked prerelease when tag contains `-`).

### Stage 2 — Publish to GitHub & npm (`release: [published]`)

1. Download the Draft ZIP and verify local installation (`node install.cjs` / `agy plugin validate --strict`).
2. Edit release notes and click **Publish release** on GitHub.
3. [.github/workflows/publish-npm.yml](../.github/workflows/publish-npm.yml) triggers automatically, runs checks/tests on that tag, and publishes `pi-for-antigravity` to npm (`latest` for stable tags, `next` for prereleases) with `--provenance --access public`.

## One-time npm publish setup

1. Make the GitHub repository public (MIT).
2. For the very first publish of `pi-for-antigravity`, either:
   - Run `npm publish --access public` once locally after `npm login`, then configure **Trusted Publisher (GitHub Actions OIDC)** on npmjs.org for `shenjiecode/pi-for-antigravity` (`publish-npm.yml`); **or**
   - Temporarily set an `NPM_TOKEN` granular access token in GitHub Actions secrets, then switch to OIDC Trusted Publishing and delete the secret.
