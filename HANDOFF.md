# Handoff

## Last AI
- AI: DeepSeek V4.1 Flash 1214 Free
- App: OpenCode
- Date: 2026-12-30
- Session: 2026-12-30-2046
- Task: release-v1.1.2
- Commit: this commit
- Branch: main

## Done
- Released version `1.1.2`:
  - Version bumped in `server/package.json`, `server/package-lock.json`, and `installer/GapYar.iss`.
  - `CHANGELOG.md` updated.
  - Release code commit: `dfa3fb7` (`chore: release v1.1.2`).
  - Full test suite before release: 72/72 passing.
- Built the cumulative incremental update package from `v1.1.0` to `dfa3fb7`:
  - Local file: `F:\installer\Output\GapYar-Update-1.1.2.exe`
  - Size: 2,341,476 bytes (about 2.23 MB)
  - SHA-256: `a99a90f96d1dcb1e547dd9c4a4206907ffcf80e71eefe3af08952579cb1d65e6`
  - Sidecar: `GapYar-Update-1.1.2.exe.sha256`
  - Packaged 16 runtime files; `node_modules` was not included because dependencies did not change.
- Published GitHub release `v1.1.2` as latest/non-prerelease:
  - URL: https://github.com/rahadanesh2017-cpu/GapYar/releases/tag/v1.1.2
  - Release ID: `504259255`
  - Assets uploaded: `GapYar-Update-1.1.2.exe` and `GapYar-Update-1.1.2.exe.sha256`.
- Verified the release:
  - `server/updater.js` reads `v1.1.2` and returns the update asset.
  - Downloaded the published `.exe` from GitHub and its SHA-256 matched the local build.

## Next Step
- Optionally test the real in-app update flow from installed `1.1.0` and `1.1.1` clients to `1.1.2`, including restart, About version, document list, and the new pre-migration backup file.
- No code or GitHub upload task is pending. Do not upload the full `1.1.1`/`1.1.2` installer slices unless the user explicitly changes that decision.

## Release Distribution Policy
- GitHub releases `v1.1.1` and `v1.1.2` distribute only small incremental update packages plus SHA-256 sidecars.
- Fresh installs should use full `v1.1.0` from https://github.com/rahadanesh2017-cpu/GapYar/releases/tag/v1.1.0, then apply the latest cumulative update.
- Full local installers remain in `F:\installer\Output` for direct/local distribution.

## Important Implementation State
- `server/db.js` creates a pre-migration SQLite snapshot via `VACUUM INTO` only when an existing database needs additive columns. Snapshots are stored in `data/pre-migration-backups`; the five newest are retained.
- `server/backup.js` excludes `pre-migration-backups` from full ZIP backups.
- `installer/build-update.mjs` builds a cumulative update from a base ref and writes a `.sha256` sidecar. For future releases, choose the base ref deliberately: use the oldest supported install version for a cumulative patch, or implement chained updates.
- `server/updater.js` selects release assets matching `GapYar-Update-<version>.exe`.

## Notes
- GitHub authentication used Git Credential Manager; no token was written to a file or commit.
- Earlier handoff commits:
  - `d218ce6`: initial `AGENTS.md` and `HANDOFF.md`
  - `60ce21f`: added the `App` field and `AI-App` trailer
  - `5876313`: published the `v1.1.1` update release
  - `44c3b76`: made `HANDOFF.md` English-only
  - `34eeeaa`: recorded the decision not to upload the full installer
  - `f702a45`: added database backup and checksum-sidecar support
  - `dfa3fb7`: version/changelog commit for `v1.1.2`
- Commits before the handoff protocol do not contain `Assisted-by` trailers; git history was not rewritten.
- The temporary build directory `C:\rag-dist` was removed after earlier full-installer builds.
