# Handoff

## Last AI
- AI: DeepSeek V4.1 Flash 1214 Free
- Date: 2026-12-30
- Session: 2026-12-30-1919
- Task: ai-handoff
- Commit: this commit
- Branch: main

## Done
- اعمال پروتکل Handoff در ریپوی GapYar با افزودن `AGENTS.md` و `HANDOFF.md`
- جمع‌بندی وضعیت نسخهٔ 1.1.1 (کامیت `e35d6a7`):
  - اسکن ناهمگام پوشه، تشخیص تکراری با هش SHA-256 و جایگزینی، صف ایندکس با لغو و تلاش دوباره، فیلتر/مرتب‌سازی/انتخاب هوشمند فایل‌ها، ساخت پروژه از پوشه، رهاکردن پوشه و محدودیت مدیر برای اسکن
  - اسکریپت ساخت بستهٔ آپدیت افزایشی `installer/build-update.mjs`
  - شناسایی asset از نوع `GapYar-Update-*.exe` در `server/updater.js` و نمایش گزینهٔ دانلود بستهٔ آپدیت در صفحهٔ «درباره»
  - ارتقای نسخه به 1.1.1 در `server/package.json`، `server/package-lock.json`، `installer/GapYar.iss` و `CHANGELOG.md`
  - تست‌ها: ۷۰ از ۷۰ موفق
- ساخت خروجی‌ها در `F:\installer\Output`:
  - `GapYar-Update-1.1.1.exe` حدود ۲٫۲ مگابایت (۱۵ فایل تغییرکرده از `v1.1.0` تا HEAD)
  - `GapYar-Setup-1.1.1.exe` به همراه ۱۸ فایل `.bin` (مجموعاً حدود ۶٫۳۹ گیگابایت)

## Next Step
- ایجاد GitHub Release با تگ `v1.1.1` و ضمیمه‌کردن `GapYar-Update-1.1.1.exe` (و در صورت نیاز فایل‌های نصب‌کنندهٔ کامل) تا بررسی بروزرسانی داخل برنامه بستهٔ آپدیت را پیدا و پیشنهاد کند.

## Notes
- فایل‌های مهم: `AGENTS.md`، `HANDOFF.md`، `installer/build-update.mjs`، `server/updater.js`، `public/app.js`، `installer/GapYar.iss`، `CHANGELOG.md`
- کامیت‌های قبلی تا `e35d6a7` پیش از اعمال این پروتکل ساخته شده‌اند و trailer `Assisted-by` ندارند؛ تاریخچهٔ گیت بازنویسی نشد.
- خروجی‌های ساخت (نصب‌کننده‌ها) در `F:\installer\Output` هستند و در مخزن گیت نگهداری نمی‌شوند.
- پوشهٔ موقت `C:\rag-dist` پس از ساخت پاک‌سازی شده است.
