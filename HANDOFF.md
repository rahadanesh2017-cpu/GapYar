# Handoff

## Last AI
- AI: DeepSeek V4.1 Flash 1214 Free
- App: OpenCode
- Date: 2026-12-30
- Session: 2026-12-30-2038
- Task: checksum-and-db-backup
- Commit: this commit
- Branch: main

## Done
- Added an automatic pre-migration SQLite backup in `server/db.js`:
  - Runs only for an existing database that is missing one of the additive migration columns.
  - Uses `VACUUM INTO` for a consistent snapshot including committed WAL data.
  - Stores snapshots in `data/pre-migration-backups/pre-migration-<timestamp>-<pid>.db`.
  - Keeps the five newest snapshots and logs the created path.
  - Backup failure is logged but does not block startup.
- Excluded `pre-migration-backups` from the full ZIP backup in `server/backup.js` to avoid nested backup growth.
- Added `test/db-migration-backup.test.js` covering snapshot creation, schema migration, data preservation, old-schema backup contents, and no duplicate snapshot on a second startup.
- Updated `installer/build-update.mjs` to write a SHA-256 sidecar (`<package>.sha256`) after building an update package.
- Generated and uploaded `GapYar-Update-1.1.1.exe.sha256` to GitHub release `v1.1.1`; the release notes now include the PowerShell hash-verification command.
- Full test suite passes: 72/72 tests.

## Current Release State (v1.1.1)
- GitHub Release `v1.1.1` is published and non-prerelease:
  - URL: https://github.com/rahadanesh2017-cpu/GapYar/releases/tag/v1.1.1
  - Release ID: `504160914`
- GitHub release assets:
  - `GapYar-Update-1.1.1.exe` (2,339,841 bytes)
  - `GapYar-Update-1.1.1.exe.sha256` (90 bytes)
- SHA-256 of the published update package:
  - `ca0d92b9ce471f29dc58a23188991ab7040cfe9ba02857abeb507d5dc87a9bc2`
- The full `1.1.1` installer exists locally in `F:\installer\Output` (`GapYar-Setup-1.1.1.exe` plus 18 `.bin` slices, about 6.39 GB total). Uploading it to GitHub is explicitly unnecessary.
- The release notes direct fresh installs to full `v1.1.0` followed by the `1.1.1` update package.

## Next Step
- The database-backup and checksum-sidecar changes are post-`v1.1.1` work on `main`. If they should reach installed users, release `v1.1.2`: bump versions, update `CHANGELOG.md`, build a cumulative update package from `v1.1.0` to the new tag, publish the release with its `.sha256`, and update `HANDOFF.md`.
- Optionally test the real in-app update flow from an installed `1.1.0` client to `1.1.1`.

## Notes
- Changed files in this task: `server/db.js`, `server/backup.js`, `installer/build-update.mjs`, `test/db-migration-backup.test.js`, `HANDOFF.md`.
- Important release/update files: `installer/build-update.mjs`, `server/updater.js`, `public/app.js`, `installer/GapYar.iss`, `CHANGELOG.md`.
- GitHub authentication used Git Credential Manager; no token was written to a file or commit.
- Earlier handoff commits:
  - `d218ce6`: initial `AGENTS.md` and `HANDOFF.md`
  - `60ce21f`: added the `App` field and `AI-App` trailer
  - `5876313`: published the `v1.1.1` update release
  - `44c3b76`: made `HANDOFF.md` English-only
  - `34eeeaa`: recorded the decision not to upload the full installer
- Commits before the handoff protocol do not contain `Assisted-by` trailers; git history was not rewritten.
- The temporary build directory `C:\rag-dist` was removed after the full installer build.
