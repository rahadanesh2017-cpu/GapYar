# Handoff

## Last AI
- AI: DeepSeek V4.1 Flash 1214 Free
- App: OpenCode
- Date: 2026-12-30
- Session: 2026-12-30-2013
- Task: release-v1.1.1
- Commit: this commit
- Branch: main

## Done
- ایجاد GitHub Release رسمی و غیرپیش‌انتشار با تگ `v1.1.1` روی `main`:
  - https://github.com/rahadanesh2017-cpu/GapYar/releases/tag/v1.1.1
  - Release ID: `504160914`
- آپلود و تأیید بستهٔ آپدیت افزایشی `GapYar-Update-1.1.1.exe` (۲٬۳۳۹٬۸۴۱ بایت) در همان Release.
- تأیید زندهٔ `server/updater.js`: آخرین Release خوانده می‌شود و asset با نام `GapYar-Update-1.1.1.exe` در فیلد `update` برمی‌گردد. برای کاربر فعلی نسخهٔ ۱٫۱٫۱ `hasUpdate=false` است؛ برای کاربر نسخهٔ ۱٫۱٫۰ نسخهٔ جدید تشخیص داده می‌شود.
- تلاش برای آپلود نصب‌کنندهٔ کامل ۱٫۱٫۱: سرعت آپلود حدود ۰٫۱۴ مگابایت بر ثانیه اندازه‌گیری شد و فقط قطعهٔ `GapYar-Setup-1.1.1-1.bin` پس از حدود ۲۷۸۹ ثانیه کامل شد. آپلود همهٔ ۱۸ قطعهٔ `.bin` (حدود ۶٫۴ گیگابایت) با این سرعت عملی نیست.
- حذف assetهای ناقص/کامل نصب‌کنندهٔ کامل از Release (`GapYar-Setup-1.1.1.exe` و `GapYar-Setup-1.1.1-1.bin`) تا کاربر با فایل‌های `.bin` گم‌شده مواجه نشود.
- به‌روزرسانی متن Release: کاربران ۱٫۱٫۰ فقط بستهٔ آپدیت را می‌گیرند؛ برای نصب تازه فعلاً مسیر «نصب کامل ۱٫۱٫۰ از Release قبلی + اجرای آپدیت ۱٫۱٫۱» توضیح داده شده است.
- نصب‌کنندهٔ کامل ۱٫۱٫۱ و بستهٔ آپدیت به‌صورت محلی در `F:\installer\Output` باقی مانده‌اند.

## Next Step
- اگر آپلود نصب‌کنندهٔ کامل ۱٫۱٫۱ روی GitHub لازم است، فایل‌های `GapYar-Setup-1.1.1.exe` و هر ۱۸ فایل `GapYar-Setup-1.1.1-*.bin` از یک اتصال سریع‌تر یا با ابزار/میزبان مناسب آپلود شوند و سپس بخش «نصب تازه» در متن Release دوباره به فایل‌های کامل ۱٫۱٫۱ اشاره کند.
- در صورت امکان، یک کلاینت نصب‌شدهٔ ۱٫۱٫۰ بررسی بروزرسانی درون‌برنامه‌ای را به‌صورت واقعی تست کند و دانلود/نصب بستهٔ آپدیت را تأیید کند.

## Notes
- فایل‌های مهم این تسک: `HANDOFF.md`، متن Release در GitHub، `server/updater.js`، `installer/build-update.mjs`
- احراز هویت GitHub از طریق Git Credential Manager انجام شد؛ توکن در فایل یا کامیت ذخیره نشد.
- کامیت‌های قبلی پروتکل Handoff: `d218ce6` (افزودن AGENTS/HANDOFF) و `60ce21f` (افزودن فیلد App و trailer `AI-App`).
- خروجی‌های ساخت محلی در `F:\installer\Output`: `GapYar-Update-1.1.1.exe` و مجموعهٔ کامل `GapYar-Setup-1.1.1.exe` + ۱۸ `.bin`.
- پوشهٔ موقت `C:\rag-dist` پس از ساخت نصب‌کننده پاک‌سازی شده است.
