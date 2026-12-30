# Changelog

## 1.1.2 (2026-12-30)

### Added
- Automatic pre-migration SQLite backup before additive schema changes. Snapshots are stored in `data/pre-migration-backups`, retain the five newest copies, and are excluded from full ZIP backups.
- SHA-256 sidecar generation for incremental update packages (`GapYar-Update-<version>.exe.sha256`).

### Changed
- The incremental `1.1.2` package is cumulative from `v1.1.0`, so both `1.1.0` and `1.1.1` installs can update directly.
- Release notes include checksum verification instructions.

### Tests
- Added migration-backup coverage; full suite: 72 tests passing.

## 1.1.1 (2026-12-30)

### Added
- Folder scanning for documents (`/api/documents/scan`) with asynchronous background jobs, live progress, cancel support and an `x of y` match count.
- Bulk document import from a scanned folder (`/api/documents/import`), with content-hash duplicate detection (SHA-256), optional replacement, and source relative path shown per document.
- Index queue controls: priority for single uploads/retries, cancel queued/running documents, retry all failed/cancelled documents, queue count badge on the Docs tab, and completion toast.
- Smart folder selection: extension/size/date filters, sorting, and "new/changed since last scan" selection; selected-size total with a confirmation above 1 GB; inline per-file errors with retry.
- Drag-and-drop folder upload via `webkitGetAsEntry`; create a project directly from a scanned folder ("همین پوشه را پروژه کن").
- Admin-only folder scanning by default, with a new `usersCanScanFolders` setting to allow regular users.
- Small incremental update package builder (`installer/build-update.mjs`) that packages only runtime files changed between two git refs using Inno Setup; About update check now prefers the `GapYar-Update-*.exe` release asset when present.

### Fixed
- Single-file upload now enforces the configured size limit and returns clearer size-limit errors.
- Opening a source file in the Sources tab scrolls to and highlights the quoted chunk/page (inline PDF viewer).

## 1.1.0 (2026-12-15)

### Added
- Hybrid RAG search (BM25 + vector) with `rag.hybridAlpha`.
- Clickable inline citations `[n]` with source preview.
- GitHub Releases update check (Settings → About).
- Inno Setup installer script (`installer/GapYar.iss`).
- Backup/restore as ZIP (`/api/backup`, `/api/restore`) with staged DB restore on startup.
- Model download manager for GGUF URLs (HuggingFace) with progress.
- PDF export for conversations (`/api/conversations/:id/export?format=pdf`).
- Tool calling (prompt-based, provider-agnostic): `calculate`, `current_datetime`, `list_documents`, `search_documents`.
- Long-term memory (`/api/memories`, auto-capture via “یادت باشه …” / `remember ...`).
- Query expansion (Persian/Arabic normalization, stopwords, synonym map) with `rag.queryExpansion`.
- User admin controls: disable/enable (kills sessions), admin password reset.
- Docker deployment (`deploy/`) and AES-256-GCM API-key encryption for Linux/Docker (DPAPI kept for Windows).
- `GAPYAR_HOST` / `GAPYAR_PORT` env overrides.
- `/api/health` public endpoint.
- Automated unit tests (`node --test`, 43 tests).

### Fixed
- UI freeze on load: a listener on the missing `export-pdf-btn` element crashed `init()` and disabled all menus/status polling; `bootstrap()` now always runs and the PDF export button was added to the header.
- Vision messages now use data URLs and work with Anthropic content blocks; remote providers are not blocked by missing local `mmproj`.
- Llama child `spawn` errors are handled (no uncaught crash when binaries are missing).

### Notes
- Local llama.cpp/whisper binaries in this repo are Windows builds; Docker mode expects an OpenAI-compatible provider (e.g. Ollama on host).
- True end-to-end local vision still requires a vision-capable model + matching `mmproj` file.
