# GapYar Constitution

## Core Principles

### I. Local-First & Privacy
- داده‌ها و پردازش پیش‌فرض محلی هستند. هیچ مسیر ویژگی نباید بی‌اعلام دادهٔ کاربر را به بیرون بفرستد.
- اتصال شبکه فقط با انتخاب صریح کاربر فعال می‌شود (provider ابری/شبکه‌ای، دانلود مدل، بررسی آپدیت).
- سرور فقط روی `127.0.0.1` bind می‌شود مگر با override صریح (`GAPYAR_HOST`). کلیدهای API در حالت Windows با DPAPI و در Linux/Docker با AES-256-GCM ذخیره می‌شوند.

### II. Small, Testable, Reversible Changes
- هر تغییر قابل‌تحویل باید کوچک، قابل تست و قابل بازگشت باشد؛ یک commit برای یک واحد ارزش.
- قبل از commit: syntax check فایل‌های تغییرکرده + `node --test` (یا تست مرتبط) پاس شود.
- از refactor گستردهٔ همزمان با feature پرهیز شود مگر ضروری.

### III. Persian-First UX, Stable APIs
- UI و پیام‌های کاربر فارسی و راست‌به‌چپ باقی می‌ماند؛ متن‌های فارسی در patch/اسکریپت باید UTF-8 و بدون خراب‌کردن CRLF فایل‌های موجود اعمال شوند.
- APIهای موجود بدون migration path شکسته نمی‌شوند؛ تغییر schema دیتابیس باید سازگار با DBهای موجود باشد (`CREATE TABLE IF NOT EXISTS` / migration افزایشی).

### IV. Safety & Isolation
- هر کاربر فقط دادهٔ خودش را می‌بیند (`user_id` scope). مسیرهای admin فقط با نقش admin.
- عملیات خطرناک (restore، حذف، پاکسازی، فعال‌سازی ابزار) باید صریح و قابل ردگیری باشند.
- محدودیت‌های runtime (بدون اجرای کد غیرضروری، بدون kill فرایندهای unrelated، بدون دستکاری پروژه‌های مرجع بیرونی) رعایت می‌شود.

### V. Pragmatic Portability
- هدف اصلی Windows local app است؛ Docker/Linux پشتیبانی درجه‌دو است و نباید مسیر Windows را بشکند.
- باینری/مدل بزرگ داخل git نمی‌رود (`.gitignore` مرجع است). مسیر مدل‌ها قابل پیکربندی (`extraModelDirs`) باشد.

## Constraints

- Stack: Node.js (ESM) + vanilla HTML/CSS/JS + SQLite (`node:sqlite`) + llama.cpp binaries.
- No framework migration without a spec/decision. No new runtime dependency unless justified.
- Model/runtime binaries are platform-specific; features must degrade gracefully when unavailable (مثلاً نبود mmproj/whisper/binary).
- Release artifacts: installer (Inno Setup), portable zip/folder, Docker image.

## Development Workflow

- جریان پیش‌فرض: **نیاز → تغییر کوچک → تست → commit**.
- برای کارهای بزرگ/مبهم (همکاری چندکاربره واقعی، vision پایدار چندمدلی، redesign RAG): از Spec Kit استفاده کن:
  - `/speckit.specify` → `/speckit.plan` → `/speckit.tasks` → `/speckit.implement` (+ `/speckit.converge` برای بازبینی drift).
- برای باگ چندلایه: bugfix extension Spec Kit یا یک گزارش bug در `docs/` با علت/راه‌حل/Verification.
- قبل از release: تست‌ها پاس، `CHANGELOG.md` و نسخه به‌روز، smoke روی مسیرهای اصلی (chat، RAG، auth، settings).

## Governance

- این constitution مرجع تصمیم‌های فنی پروژه است؛ در تعارض، Local-First و Safety اولویت دارند.
- استثناء موقت باید در commit/یادداشت تصمیم ثبت شود.

**Version**: 1.0.0 | **Ratified**: 2026-04-10 | **Last Amended**: 2026-04-10
