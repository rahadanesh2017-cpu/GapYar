// Pure long-term-memory helpers (no DB access, unit-testable).

const REMEMBER_PREFIXES = [
  /^\s*(?:لطفاً?\s*)?(?:یادت\s*باش(?:ه|د)|به\s*خاطر\s*بسپار)\s*[:،,]?\s*/i,
  /^\s*(?:please\s+)?remember\s*[:,-]?\s*/i,
  /^\s*(?:به\s*یاد\s*داشته\s*باش)\s*[:،,]?\s*/i,
];

const PREFERENCE_RE = /(?:دوست\s*دارم|ترجیح\s*می|همیشه|هرگز|دیگر|prefer|always|never|from now on|از\s*این\s*به\s*بعد)/i;

export function detectRemember(text) {
  const raw = String(text || '').trim();
  if (!raw || raw.length > 20000) return null;
  let matched = null;
  for (const re of REMEMBER_PREFIXES) {
    const m = re.exec(raw);
    if (m) { matched = m[0]; break; }
  }
  if (!matched) return null;
  const content = raw.slice(matched.length).trim().replace(/\s+/g, ' ');
  if (content.length < 3) return null;
  return { content: content.slice(0, 1000), kind: PREFERENCE_RE.test(content) ? 'preference' : 'fact' };
}

export function memoryPrompt(memories, limitChars = 1200) {
  const items = (memories || []).filter((m) => m && m.content);
  if (!items.length) return '';
  const lines = [];
  let used = 0;
  for (const m of items) {
    const line = `- ${String(m.content).replace(/\s+/g, ' ').trim()}`;
    if (used + line.length > limitChars && lines.length) break;
    lines.push(line);
    used += line.length;
  }
  if (!lines.length) return '';
  return [
    '',
    '# حافظهٔ بلندمدت',
    'این نکته‌ها را کاربر قبلاً به تو سپرده است؛ در پاسخ‌ها به آن‌ها پایبند باش:',
    ...lines,
  ].join('\n');
}
