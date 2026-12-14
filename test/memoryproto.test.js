import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectRemember, memoryPrompt } from '../server/memoryproto.js';

test('detectRemember recognises Persian and English prefixes', () => {
  assert.deepEqual(detectRemember('یادت باشه من در اصفهان زندگی می‌کنم'), {
    content: 'من در اصفهان زندگی می‌کنم', kind: 'fact',
  });
  assert.deepEqual(detectRemember('به خاطر بسپار: همیشه پاسخ کوتاه بده'), {
    content: 'همیشه پاسخ کوتاه بده', kind: 'preference',
  });
  assert.deepEqual(detectRemember('please remember that I use Windows 11'), {
    content: 'that I use Windows 11', kind: 'fact',
  });
});

test('detectRemember ignores ordinary messages and empty content', () => {
  assert.equal(detectRemember('سلام، حال شما چطور است؟'), null);
  assert.equal(detectRemember('یادت باشه'), null);
  assert.equal(detectRemember(''), null);
});

test('detectRemember caps huge content', () => {
  const long = 'یادت باشه ' + 'x'.repeat(5000);
  const hit = detectRemember(long);
  assert.equal(hit.content.length, 1000);
});

test('memoryPrompt renders a section and respects the character budget', () => {
  assert.equal(memoryPrompt([]), '');
  const text = memoryPrompt([{ content: 'کاربر در اصفهان است' }, { content: 'پاسخ کوتاه ترجیح می‌دهد' }]);
  assert.ok(text.includes('# حافظهٔ بلندمدت'));
  assert.ok(text.includes('- کاربر در اصفهان است'));
  const big = Array.from({ length: 50 }, (_, i) => ({ content: 'memo-' + i + '-' + 'y'.repeat(100) }));
  const limited = memoryPrompt(big, 300);
  assert.ok(limited.length < 600);
});

test('memoryPrompt skips empty entries', () => {
  assert.equal(memoryPrompt([{ content: '' }, null]), '');
});
