# Releasing

## Branch & version workflow

- Develop on short-lived `feat/*`, `fix/*`, and `chore/*` branches; merge to `main` after [Tests](../.github/workflows/test.yml) passes.
- Bump versions with npm (automatically syncs `package.json`, `package-lock.json`, `plugin.json`, `mcp_config.json`, and `src/version.ts` via `scripts/sync-version.mjs`):

```bash
git checkout -b chore/release-v1.0.0
npm version 1.0.0 --no-git-tag-version   # or: patch / minor / major / prerelease --preid=rc
git commit -am "chore: release v1.0.0"
```

Open a PR to `main` and merge once CI passes. Never move a published tag or overwrite published assets.

## Automated release (`push` tag `v*`)

```bash
git checkout main && git pull
git tag v1.0.0 && git push origin v1.0.0
```

[.github/workflows/release.yml](../.github/workflows/release.yml) runs automatically:
1. Checks tag/version agreement (`scripts/check-version.mjs`) and `origin/main` ancestry.
2. Runs [test.yml](../.github/workflows/test.yml) on Linux and Windows (Node 22.19.0 & 24), including `npm run check` (version, typecheck, architecture, docs, build, bundle, npm pack manifest), `npm test` (real embedded Pi SDK + E2E scenarios), `npm run package:plugin`, and `npm run audit:production`.
3. Publishes `pi-for-antigravity` to npm via **OIDC Trusted Publishing** (`--provenance --access public`; `latest` for stable tags, `next` for prereleases).
4. Downloads the tested Ubuntu/Node 24 `pi-for-antigravity-<ver>.zip` + `.sha256`, verifies checksum, and publishes the GitHub Release (marked prerelease when tag contains `-`).

## One-time npm Trusted Publishing setup

After the initial package exists on npmjs.org, open `https://www.npmjs.com/package/pi-for-antigravity/access` → **Trusted Publisher** → **GitHub Actions**:

- **Organization or user**: `shenjiecode`
- **Repository**: `pi-for-antigravity`
- **Workflow filename**: `release.yml`
- **Environment**: *(leave blank)*

No `NPM_TOKEN` secret is required in GitHub Actions.
