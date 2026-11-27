# Releasing

## Versions

Keep these aligned (verified by `npm run check:version`):
- `package.json`
- `package-lock.json` (root + `packages[""]`)
- `integrations/antigravity/plugin.json`
- `src/version.ts`

Use `vX.Y.Z` for stable releases and `vX.Y.Z-rc.N` / `alpha.N` / `beta.N` for prereleases. Never move a published tag or overwrite published release assets.

## Checklist

1. Run `npm ci && npm run check && npm test && npm run package:plugin` (and `npm run validate:agy` if `agy` is installed).
2. Confirm Linux/Windows CI passes on `main` (includes offline tests and `pi 1.5.2` CLI startup check).
3. Test installing the packaged ZIP via `node install.cjs` and verify `LICENSE`, `THIRD_PARTY_NOTICES.txt`, and SHA-256.
4. Update [verification.md](verification.md) with actual test results and unverified platforms.

## Draft release workflow

Pushing a `v*` tag on a commit in `origin/main` triggers [.github/workflows/release.yml](../.github/workflows/release.yml):
1. Validates tag/version agreement and `main` ancestry.
2. Runs [.github/workflows/test.yml](../.github/workflows/test.yml) across Linux and Windows.
3. Downloads the tested Ubuntu/Node 24 ZIP + `.sha256`, verifies checksum, and creates a **draft** GitHub Release (marked prerelease when tag contains `-`).

Review the draft, edit release notes, verify the downloaded ZIP, and publish manually.
