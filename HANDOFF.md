# Handoff

## Last AI
- AI: DeepSeek V4.1 Flash 1214 Free
- App: OpenCode
- Date: 2026-12-30
- Session: 2026-12-30-2023
- Task: no-full-installer-upload
- Commit: this commit
- Branch: main

## Done
- Recorded the product decision that the full `GapYar-Setup-1.1.1.exe` plus `.bin` slices do **not** need to be uploaded to GitHub.
- Updated the `v1.1.1` GitHub release notes to state that this release distributes only the incremental update package; fresh installs should use the full `v1.1.0` release and then apply `GapYar-Update-1.1.1.exe`.
- Kept the complete local `1.1.1` installer build in `F:\installer\Output` for direct/local distribution; it was not deleted.

## Current Release State (v1.1.1)
- GitHub Release `v1.1.1` is published and non-prerelease:
  - URL: https://github.com/rahadanesh2017-cpu/GapYar/releases/tag/v1.1.1
  - Release ID: `504160914`
- The only GitHub release asset is the incremental update package `GapYar-Update-1.1.1.exe` (2,339,841 bytes, about 2.2 MB).
- Live verification of `server/updater.js` confirmed that the latest release and the `GapYar-Update-*.exe` asset are parsed correctly. A current `1.1.1` client reports `hasUpdate=false`; a `1.1.0` client should detect `1.1.1`.
- The full `1.1.1` installer exists locally in `F:\installer\Output`:
  - `GapYar-Setup-1.1.1.exe`
  - 18 `GapYar-Setup-1.1.1-*.bin` slices, about 6.39 GB total
- Uploading those full-installer files to GitHub is explicitly unnecessary and should not be retried unless the user changes this decision.
- Earlier upload testing measured about 0.14 MB/s; this is no longer relevant because the upload is not required.

## Next Step
- Optionally test the in-app update flow from a real installed `1.1.0` client and confirm download, installation, restart, and the About page showing `1.1.1`.
- No GitHub upload of the full `1.1.1` installer is pending.

## Notes
- Important files for the handoff protocol: `AGENTS.md`, `HANDOFF.md`.
- Important files for the update feature: `installer/build-update.mjs`, `server/updater.js`, `public/app.js`, `installer/GapYar.iss`, `CHANGELOG.md`.
- GitHub authentication used Git Credential Manager; no token was written to a file or commit.
- Earlier handoff commits:
  - `d218ce6`: initial `AGENTS.md` and `HANDOFF.md`
  - `60ce21f`: added the `App` field and `AI-App` trailer
  - `5876313`: published the `v1.1.1` update release
  - `44c3b76`: made `HANDOFF.md` English-only
- Commits before the handoff protocol do not contain `Assisted-by` trailers; git history was not rewritten.
- The temporary build directory `C:\rag-dist` was removed after the full installer build.
