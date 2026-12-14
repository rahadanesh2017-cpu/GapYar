// Query expansion for retrieval (no LLM call, fully deterministic).
//
// Goals: normalise Persian/Arabic glyph variants, drop stopwords and add a
// small hand curated synonym table so that a query like «ماشین چیست» also
// matches documents that talk about «خودرو».

const STOPWORDS = new Set([
  // Persian
  'و', 'در', 'به', 'از', 'که', 'این', 'آن', 'را', 'با', 'برای', 'است', 'هست', 'بود',
  'می', 'نمی', 'شود', 'شد', 'شده', 'کرد', 'کند', 'های', 'هایی', 'یک', 'دو', 'تا',
  'بر', 'هم', 'یا', 'اگر', 'چون', 'چه', 'چی', 'کدام', 'چگونه', 'چرا', 'کجا', 'کی',
  'من', 'تو', 'او', 'ما', 'شما', 'آنها', 'خود', 'نیز', 'فقط', 'بسیار', 'همه',
  // English
  'the', 'a', 'an', 'of', 'to', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'was',
  'were', 'be', 'been', 'with', 'by', 'at', 'as', 'that', 'this', 'these', 'those',
  'it', 'its', 'from', 'what', 'which', 'who', 'how', 'why', 'when', 'where', 'do',
  'does', 'did', 'can', 'could', 'should', 'would', 'will', 'i', 'you', 'we', 'they',
]);

// Bidirectional synonym groups. Every member expands to the other members.
const SYNONYM_GROUPS = [
  ['ماشین', 'خودرو', 'اتومبیل', 'car', 'vehicle'],
  ['کامپیوتر', 'رایانه', 'computer', 'pc'],
  ['برنامه', 'نرم‌افزار', 'اپلیکیشن', 'software', 'application', 'app'],
  ['کد', 'سورس', 'source', 'code'],
  ['خطا', 'ارور', 'error', 'bug', 'باگ'],
  ['سند', 'مدرک', 'document', 'doc'],
  ['فایل', 'پرونده', 'file'],
  ['تصویر', 'عکس', 'image', 'picture', 'photo'],
  ['پردازنده', 'سی‌پی‌یو', 'cpu', 'processor'],
  ['حافظه', 'رم', 'memory', 'ram'],
  ['ذخیره', 'اندوخته', 'storage', 'disk', 'دیسک'],
  ['شبکه', 'نتورک', 'network'],
  ['امنیت', 'security', 'secure'],
  ['سرعت', 'speed', 'performance', 'کارایی'],
  ['ساخت', 'ایجاد', 'create', 'build', 'make'],
  ['حذف', 'پاک', 'delete', 'remove'],
  ['جستجو', 'search', 'query', 'پرس‌وجو'],
  ['مدار', 'برد', 'circuit', 'board'],
  ['ولتاژ', 'voltage', 'ولت'],
  ['جریان', 'current', 'آمپر'],
  ['دما', 'دما', 'حرارت', 'temperature', 'heat'],
];

const SYNONYMS = new Map();
for (const group of SYNONYM_GROUPS) {
  for (const term of group) {
    const key = term.toLowerCase();
    if (!SYNONYMS.has(key)) SYNONYMS.set(key, new Set());
    for (const other of group) if (other !== term) SYNONYMS.get(key).add(other);
  }
}

const DIACRITICS = /[\u064B-\u0652\u0670\u0640]/g;

export function normalizeFa(text) {
  return String(text || '')
    .replace(DIACRITICS, '')
    .replace(/\u064A/g, '\u06CC')   // Arabic yeh -> Persian yeh
    .replace(/\u0643/g, '\u06A9')   // Arabic kaf -> Persian kaf
    .replace(/\u06C0/g, '\u0647')   // heh with yeh above
    .replace(/[\u200C\u200F\u200E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

export function contentTerms(text) {
  return normalizeFa(text)
    .split(' ')
    .map((t) => t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

export function expandTerms(text, maxExtra = 8) {
  const base = contentTerms(text);
  const seen = new Set(base);
  const extra = [];
  for (const term of base) {
    const list = SYNONYMS.get(term);
    if (!list) continue;
    for (const syn of list) {
      if (seen.has(syn)) continue;
      seen.add(syn);
      extra.push(syn);
      if (extra.length >= maxExtra) return { base, extra };
    }
  }
  return { base, extra };
}

// Returns one or two query strings: the normalised original and (when useful)
// an expanded variant that includes synonyms.
export function queryVariants(query, maxExtra = 8) {
  const normalized = normalizeFa(query);
  if (!normalized) return [String(query || '')];
  const { extra } = expandTerms(normalized, maxExtra);
  if (!extra.length) return [normalized];
  return [normalized, (normalized + ' ' + extra.join(' ')).trim()];
}
