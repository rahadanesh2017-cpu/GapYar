# قواعد دستیار کدنویسی و ثبت ردپای AI

این پروژه از پروتکل Handoff برای ثبت ردپای دستیارهای کدنویسی در گیت استفاده می‌کند. هر دستیار AI که روی این ریپو کار می‌کند باید قواعد زیر را رعایت کند.

## شروع هر تسک

1. فایل `HANDOFF.md` را در ریشهٔ ریپو بخوان؛ اگر وجود نداشت، آن را بساز.
2. خروجی این دستور را بررسی کن:

```bash
git log -5 --format="%h %s%n%b"
```

3. اگر `HANDOFF.md` نبود یا قدیمی بود، آخرین کامیت دارای trailer `Assisted-by:` را پیدا کن:

```bash
git log --grep="Assisted-by:" -5 --format="%h %s%n%b"
```

4. نام AI و برنامهٔ میزبان را از کاربر نپرس و نام مدل یا برنامهٔ دیگری را حدس نزن؛ همیشه نام دقیق مدل خودت و نام برنامه‌ای که در آن اجرا می‌شوی (مثلاً OpenCode) را ثبت کن.

## هنگام انجام کار

- تغییرات را فقط در محدودهٔ تسک انجام بده.
- قبل از کامیت، `git status` و `git diff` را بررسی کن و فایل‌های حساس یا دارای secret را کامیت نکن.
- اگر برنچ جدید لازم است، نام آن را به شکل زیر بگذار:

```text
ai/<ai-name>/<task-id>
```

## پایان هر تسک

فایل `HANDOFF.md` را با این ساختار به‌روز کن. `HANDOFF.md` یک فایل فنی تحویل است و باید **فقط به زبان انگلیسی** نوشته شود (حتی اگر گفتگو یا پیام کامیت به زبان دیگری باشد):

```markdown
# Handoff

## Last AI
- AI: <exact model name>
- App: <host app name, e.g. OpenCode>
- Date: <YYYY-MM-DD>
- Session: <YYYY-MM-DD-HHMM>
- Task: <task-id>
- Commit: <short-hash or "this commit">
- Branch: <branch-name>

## Done
- <summary of completed work>

## Next Step
- <specific next step>

## Notes
- <important changed files, risks, decisions>
```

`HANDOFF.md` را همراه تغییرات کد در همان کامیت قرار بده و پیام کامیت را دقیقاً با این trailerها بفرست:

```text
<type>: <summary>

<body>

Assisted-by: <نام دقیق مدل>
AI-App: <نام برنامهٔ میزبان، مثل OpenCode>
AI-Session: <YYYY-MM-DD-HHMM>
Task: <task-id>
```

## بعد از کامیت

- وجود trailer را تأیید کن:

```bash
git log -1 --format="%h %s%n%b"
```

- در پاسخ نهایی این موارد را خلاصه بده:
  - نام AI (مدل)
  - نام برنامه (App)
  - Commit hash
  - Branch
  - قدم بعدی از `HANDOFF.md`

## اگر امکان کامیت یا دسترسی گیت نبود

- تغییرات `HANDOFF.md` را کامل چاپ کن.
- پیام کامیت آماده را دقیقاً چاپ کن.
- صریح بگو که کامیت انجام نشده است.

## ممنوعیت‌ها

- نام AI یا برنامهٔ میزبان دیگری را به‌جای خودت ثبت نکن.
- تاریخچهٔ گیت را بازنویسی نکن.
- کامیت بدون trailer `Assisted-by:` نساز.
- `HANDOFF.md` را بدون به‌روزرسانی رها نکن.

هدف: هر بار که یک AI روی پروژه کار می‌کند، از روی `git log` و `HANDOFF.md` بتوان بدون ابهام فهمید آخرین کار را کدام AI، در چه تاریخ و با چه commit hash انجام داده و قدم بعدی چیست.
