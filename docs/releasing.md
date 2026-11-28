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

## Automated release (`push` tag `v*`)

```bash
git checkout main && git pull
git tag v0.3.0 && git push origin v0.3.0
```

[.github/workflows/release.yml](../.github/workflows/release.yml) runs automatically:
1. Checks tag/version agreement (`scripts/check-version.mjs`) and `origin/main` ancestry.
2. Runs [test.yml](../.github/workflows/test.yml) on Linux and Windows (Node 22.19.0 & 24), including `pi 1.5.2` CLI startup, plugin ZIP packaging, and `npm pack --dry-run`.
3. Publishes `pi-for-antigravity` to npm via **OIDC Trusted Publishing** (`--provenance --access public`; `latest` for stable tags, `next` for prereleases).
4. Downloads the tested Ubuntu/Node 24 `pi-for-antigravity-<ver>.zip` + `.sha256`, verifies checksum, and publishes the GitHub Release (marked prerelease when tag contains `-`).

## One-time npm Trusted Publishing setup

After the initial package exists on npmjs.org, open `https://www.npmjs.com/package/pi-for-antigravity/access` → **Trusted Publisher** → **GitHub Actions**:

- **Organization or user**: `shenjiecode`
- **Repository**: `pi-for-antigravity`
- **Workflow filename**: `release.yml`
- **Environment**: *(leave blank)*

No `NPM_TOKEN` secret is required in GitHub Actions.
