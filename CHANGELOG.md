# Changelog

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
