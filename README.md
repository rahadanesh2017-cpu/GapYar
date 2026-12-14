# گپ‌یار (GapYar) — نسخه ۲

سیستم چت RAG کاملاً لوکال و آفلاین برای پاسخگویی بر اساس اسناد پروژه‌ای که خودتان ارائه می‌دهید. هیچ اطلاعاتی به اینترنت ارسال نمی‌شود.

## ویژگی‌های نسخه ۲

- **چانک‌بندی هوشمند کد:** کدها بر اساس اعلان‌های زبان (function, class, import, #include و ...) چانک می‌شوند. هر چانک با پیشوند مسیر فایل و شماره خط علامت‌گذاری می‌شود.
- **رینک‌بندی مجدد (Reranking):** استفاده از bge-reranker-v2-m3 برای مرتب‌سازی دقیق‌تر نتایج جستجو.
- **تنظیمات RAG از طریق config.json:** اندازه چانک، overlap، آستانه مشابهی، تعداد نتایج و ... همه از فایل پیکربندی قابل تغییر هستند.
- **اعتبارسنجی پیکربندی:** عند اجرا، تنظیمات بررسی می‌شوند و در صورت خطا برنامه با پیام معقول متوقف می‌شود.
- **پشتیبانی از GPU:** CUDA (NVIDIA) و Vulkan (AMD/Intel) به صورت خودکار شناسایی می‌شوند.
- **رابط کاربری فارسی (RTL):** مدیریت پروژه‌ها، آپلود اسناد، چت پروژه-محور.
- **CI/CD:** ساخت خودکار-release در هر تگ جدید از طریق GitHub Actions.

## راه‌اندازی سریع

### روش ۱: GapYar.exe (توصیه می‌شود)
دو کلیک بر روی `C:\rag-v2\GapYar.exe` بزنید. سرور روی `http://127.0.0.1:18080` اجرا می‌شود.

### روش ۲: خط فرمان
```cmd
cd C:\rag-v2
start.bat
```

## پیکربندی (`config.json`)

| کلید | مقدار پیش‌فرض | توضیح |
|------|--------------|-------|
| `backend` | `auto` | auto / cpu / cuda / vulkan |
| `gpuLayers` | `99` | تعداد لایه مدل روی GPU |
| `chatModel` | `gemma-3-4b-persian-v0.i1-Q4_K_M.gguf` | مدل چت فارسی |
| `embedModel` | `nomic-embed-text-v1.5.Q5_K_M.gguf` | مدل 임بدینگ |
| `rerankModel` | `bge-reranker-v2-m3-q4_k_m.gguf` | مدل رینکر (اختیاری) |
| `rerankEnabled` | `true` | فعال/غیرفعال کردن رینک‌بندی مجدد |
| `temperature` | `0.3` | دقت پاسخ (کمتر = دقیق‌تر) |
| `contextSize` | `8192` | Fenster محتوای مدل |

### بخش RAG در config.json
```json
"rag": {
  "chunkTokens": 700,
  "chunkOverlapTokens": 100,
  "minScore": 0.3,
  "rerankMinScore": 0.25,
  "topK": 5,
  "rerankTopK": 10,
  "hybridSearch": true,
  "metadataEnabled": true
}
```

## فایل‌های همراه

```
C:\rag-v2\
  GapYar.exe              راه‌انداز گرافیکی
  config.json             پیکربندی
  start.bat / start.ps1   اسکریپت راه‌اندازی
  bin\node.exe            Node.js پرتابل
  bin-cpu\                llama.cpp (CPU)
  bin-cuda\               llama.cpp (NVIDIA CUDA)
  bin-vulkan\             llama.cpp (Vulkan)
  models\                 مدل‌های GGUF
    gemma-3-4b-persian-v0.i1-Q4_K_M.gguf   (چت فارسی، ۲.۵GB)
    nomic-embed-text-v1.5.Q5_K_M.gguf      (임بدینگ، ۱۰۰MB)
  server\                 بک‌اند Node.js
  public\                 واسط کاربری (RTL/فارسی)
  tessdata\               داده OCR (فارسی+انگلیسی)
  data\                   دیتابیس کاربر (ساخت خودکار)
```

## مدیریت پروژه‌ها

1. دکمه `+` کنار انتخابگر پروژه را بزنید و پروژه بسازید.
2. پروژه را از منوی سربرگ چت انتخاب کنید.
3. اسناد مربوطه را آپلود کنید (PDF, DOCX, TXT, کد و ...).
4. سوال بپرسید — مدل فقط در اسناد همان پروژه جستجو می‌کند.

## نوع فایل‌های پشتیبانی‌شده

- PDF, DOCX
- TXT, MD, Markdown
- کد: C, C++, Python, JavaScript, TypeScript, Java, C#, Go, Rust, PHP, SQL, Shell, PowerShell و ...
- HTML, XML, JSON, YAML, CSV
- عکس (با OCR فارسی/انگلیسی)

## نکات امنیتی

- همه چیز لوکال است؛ هیچ شبکه، هیچ API ابری، هیچ کلید دیپلوی.
- سرور فقط روی `127.0.0.1` گوش می‌دهد.
- رمزها با scrypt هش می‌شوند.
- کوکی نشست با `HttpOnly` و `SameSite=Lax`.

## لایسنس

این نرم‌افزار اختصاصی است. جزئیات در `LICENSE.txt` و `THIRD-PARTY-NOTICES.md`.

## نویسنده

Morteza Nemati — nemati2008@gmail.com
