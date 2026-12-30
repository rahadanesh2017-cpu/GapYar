# Handoff

## Last AI
- AI: DeepSeek V4.1 Flash 1214 Free
- App: OpenCode
- Date: 2026-12-30
- Session: 2026-12-30-2041
- Task: release-v1.1.2
- Commit: this commit
- Branch: main

## Done
- Bumped the application version from `1.1.1` to `1.1.2` in `server/package.json`, `server/package-lock.json`, and `installer/GapYar.iss`.
- Added the `1.1.2` changelog entry covering pre-migration database backups and update-package checksum sidecars.
- Re-ran the full test suite after the version bump: 72/72 tests pass.
- The `1.1.2` update package and GitHub release still need to be built and published; see Next Step.

## Next Step
- Commit the version bump, then run `installer/build-update.mjs --from v1.1.0 --to HEAD --version 1.1.2` to build the cumulative update package and `.sha256` sidecar.
- Publish GitHub release `v1.1.2`, upload `GapYar-Update-1.1.2.exe` and `GapYar-Update-1.1.2.exe.sha256`, verify the release asset through `server/updater.js`, then update this file with the final release ID, checksum and commit hash.

## Current Release State (v1.1.1)
- GitHub Release `v1.1.1` is published and non-prerelease:
  - URL: https://github.com/rahadanesh2017-cpu/GapYar/releases/tag/v1.1.1
  - Release ID: `504160914`
- GitHub release assets:
  - `GapYar-Update-1.1.1.exe` (2,339,841 bytes)
  - `GapYar-Update-1.1.1.exe.sha256` (90 bytes)
- SHA-256 of the `1.1.1` update package:
  - `ca0d92b9ce471f29dc58a23188991ab7040cfe9ba02857abeb507d5dc87a9bc2`
- The full `1.1.1` installer exists locally in `F:\installer\Output`; uploading it to GitHub is explicitly unnecessary.

## Unreleased main changes entering v1.1.2
- `server/db.js`: automatic pre-migration SQLite snapshot via `VACUUM INTO` for existing databases needing additive columns; snapshots in `data/pre-migration-backups`, retention of five.
- `server/backup.js`: excludes `pre-migration-backups` from full ZIP backups.
- `installer/build-update.mjs`: writes `<package>.sha256` after building an update package.
- `test/db-migration-backup.test.js`: migration-backup coverage.

## Notes
- Important release/update files: `installer/build-update.mjs`, `server/updater.js`, `public/app.js`, `installer/GapYar.iss`, `CHANGELOG.md`.
- GitHub authentication uses Git Credential Manager; no token is written to a file or commit.
- Earlier handoff commits:
  - `d218ce6`: initial `AGENTS.md` and `HANDOFF.md`
  - `60ce21f`: added the `App` field and `AI-App` trailer
  - `5876313`: published the `v1.1.1` update release
  - `44c3b76`: made `HANDOFF.md` English-only
  - `34eeeaa`: recorded the decision not to upload the full installer
  - `f702a45`: added database backup and checksum-sidecar support
- Commits before the handoff protocol do not contain `Assisted-by` trailers; git history was not rewritten.
