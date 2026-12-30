# Handoff

## Last AI
- AI: DeepSeek V4.1 Flash 1214 Free
- App: OpenCode
- Date: 2026-12-30
- Session: 2026-12-30-1921
- Task: handoff-app-name
- Commit: this commit
- Branch: main

## Done
- افزودن ثبت نام برنامهٔ میزبان (App) به پروتکل Handoff در `AGENTS.md` و `HANDOFF.md`
- افزودن trailer `AI-App` به قواعد پیام کامیت و فیلد `App` به بخش Last AI و خلاصهٔ نهایی
- ثبت `App: OpenCode` برای این نشست

## Next Step
- ادامهٔ کارها با ثبت هم‌زمان نام مدل (`Assisted-by`) و نام برنامهٔ میزبان (`AI-App`) در همهٔ کامیت‌های جدید
- ایجاد GitHub Release با تگ `v1.1.1` و ضمیمه‌کردن `GapYar-Update-1.1.1.exe` (و در صورت نیاز فایل‌های نصب‌کنندهٔ کامل) تا بررسی بروزرسانی داخل برنامه بستهٔ آپدیت را پیدا و پیشنهاد کند.

## Notes
- فایل‌های مهم: `AGENTS.md`، `HANDOFF.md`، `installer/build-update.mjs`، `server/updater.js`، `public/app.js`، `installer/GapYar.iss`، `CHANGELOG.md`
- کامیت `d218ce6` (اعمال اولیهٔ Handoff) فیلد `App` و trailer `AI-App` را نداشت؛ از این کامیت به بعد هر دو ثبت می‌شوند.
- کامیت‌های قدیمی‌تر تا `e35d6a7` پیش از اعمال این پروتکل ساخته شده‌اند و trailer `Assisted-by` ندارند؛ تاریخچهٔ گیت بازنویسی نشد.
- خروجی‌های ساخت (نصب‌کننده‌ها) در `F:\installer\Output` هستند و در مخزن گیت نگهداری نمی‌شوند.
- پوشهٔ موقت `C:\rag-dist` پس از ساخت پاک‌سازی شده است.
