// Tool calling for GapYar chat.
//
// The protocol is prompt based on purpose: local llama.cpp models (and most
// small models) do not support native OpenAI function calling, so the model is
// asked to emit a fenced <tool_call> JSON block. This keeps one code path for
// every provider (local, OpenAI-compatible, Anthropic).

import db from './db.js';
import { search } from './rag.js';

import { TOOL_OPEN as OPEN, TOOL_CLOSE as CLOSE, ToolCallFilter, parseToolCall, safeCalc } from './toolproto.js';

export { ToolCallFilter, parseToolCall, safeCalc };

const MAX_RESULT_CHARS = 4000;

export function toolDefinitions() {
  return [
    {
      name: 'list_documents',
      description: 'فهرست اسناد متصل به این گفتگو را برمی‌گرداند.',
      parameters: {},
    },
    {
      name: 'search_documents',
      description: 'جستجوی معنایی در اسناد متصل به گفتگو و برگرداندن قطعه‌های مرتبط.',
      parameters: { query: 'متن جستجو' },
    },
    {
      name: 'current_datetime',
      description: 'تاریخ و ساعت جاری سیستم را برمی‌گرداند.',
      parameters: {},
    },
    {
      name: 'calculate',
      description: 'محاسبه یک عبارت ریاضی ساده (جمع، تفریق، ضرب، تقسیم، توان، پرانتز).',
      parameters: { expression: 'مثلاً (۱۲+۳)*۴' },
    },
  ];
}

export function buildToolPrompt() {
  const names = toolDefinitions().map((d) => d.name + '(' + Object.keys(d.parameters).join(',') + ')').join('، ');
  return [
    '',
    '# ابزار',
    'اگر برای پاسخ به ابزار نیاز داری، فقط یک بلوک بنویس و همان‌جا توقف کن:',
    `${OPEN}{"name":"calculate","arguments":{"expression":"2+2"}}${CLOSE}`,
    'ابزارها: ' + names + '.',
    'محاسبهٔ ریاضی را خودت انجام نده؛ همیشه calculate را صدا بزن. برای دیدن محتوای اسناد search_documents را صدا بزن.',
    'پس از «نتیجهٔ ابزار» پاسخ نهایی و کامل را بنویس و بلوک tool_call را تکرار نکن.',
  ].join('\n');
}
// ---- execution --------------------------------------------------------------

function truncate(s, n = MAX_RESULT_CHARS) {
  const t = String(s == null ? '' : s);
  return t.length > n ? t.slice(0, n) + '\n… (بریده شد)' : t;
}

export function createToolRunner({ docIds = [], userId = null } = {}) {
  const available = () => {
    const names = new Set(['current_datetime', 'calculate']);
    if (docIds.length) names.add('list_documents');
    if (docIds.length) names.add('search_documents');
    return names;
  };

  async function execute(name, args = {}) {
    const allowed = available();
    if (!allowed.has(name)) {
      return { ok: false, result: `ابزار «${name}» در این گفتگو در دسترس نیست.` };
    }
    try {
      if (name === 'list_documents') {
        const rows = db.prepare(
          'SELECT name, ext, size, chunks FROM documents WHERE id = ?'
        );
        const items = [];
        for (const id of docIds) {
          const d = rows.get(id);
          if (d) items.push(`- ${d.name} (${d.ext || '?'}, ${d.chunks || 0} قطعه)`);
        }
        return { ok: true, result: items.length ? items.join('\n') : 'سندی متصل نیست.' };
      }
      if (name === 'search_documents') {
        const query = String(args.query || args.q || args.text || '').trim();
        if (!query) return { ok: false, result: 'پرس‌وجو خالی است.' };
        const hits = await search(query, docIds, 6);
        if (!hits.length) return { ok: true, result: 'نتیجه‌ای یافت نشد.' };
        const body = hits
          .map((h, i) => `[${i + 1}] (${h.docName}) نمره ${Number(h.score || 0).toFixed(3)}\n${h.content}`)
          .join('\n\n');
        return { ok: true, result: truncate(body) };
      }
      if (name === 'current_datetime') {
        const now = new Date();
        return {
          ok: true,
          result: `ISO: ${now.toISOString()}\nمحلی: ${now.toLocaleString('fa-IR')}\nمنطقهٔ زمانی: ${Intl.DateTimeFormat().resolvedOptions().timeZone}`,
        };
      }
      if (name === 'calculate') {
        const expr = args.expression || args.expr || args.value || '';
        return { ok: true, result: `${expr} = ${safeCalc(expr)}` };
      }
      return { ok: false, result: 'ابزار ناشناخته.' };
    } catch (err) {
      return { ok: false, result: String(err.message || err).slice(0, 300) };
    }
  }

  return { available, execute };
}

export function toolResultMessage(call, outcome) {
  return [
    `<tool_result name="${call.name}">`,
    outcome.ok ? outcome.result : `خطا: ${outcome.result}`,
    '</tool_result>',
    'حالا پاسخ نهایی را بر اساس این نتیجه برای کاربر بنویس. اگر نتیجه کافی نبود، می‌توانی یک ابزار دیگر را صدا بزنی.',
  ].join('\n');
}
