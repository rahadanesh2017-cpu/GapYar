import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PAGE_MARK, normalizePdfText, pdfPageMap, pageAt, collapseForSearch, pageLocator,
} from '../server/docsplit.js';

test('normalizePdfText strips the markers and nothing else', () => {
  const marked = `\n\nPage one${PAGE_MARK}\n\nPage two${PAGE_MARK}`;
  assert.equal(normalizePdfText(marked), '\n\nPage one\n\nPage two');
  assert.equal(normalizePdfText('plain text'), 'plain text');
  assert.equal(normalizePdfText(null), '');
});

test('pdfPageMap points at the start of every page', () => {
  const marked = `\n\nPage one text${PAGE_MARK}\n\nPage two text${PAGE_MARK}\n\nPage three${PAGE_MARK}`;
  const map = pdfPageMap(marked);
  assert.deepEqual(map, [0, 15, 30]);
  assert.equal(normalizePdfText(marked).length, 42);
});

test('pdfPageMap drops the empty part left after the last marker', () => {
  assert.deepEqual(pdfPageMap(`a${PAGE_MARK}`), [0]);
  assert.deepEqual(pdfPageMap(`a${PAGE_MARK}   `), [0]);
  assert.deepEqual(pdfPageMap('no markers at all'), [0]);
});

test('pageAt maps offsets to 1-based pages', () => {
  const map = [0, 15, 30];
  assert.equal(pageAt(map, 0), 1);
  assert.equal(pageAt(map, 14), 1);
  assert.equal(pageAt(map, 15), 2);
  assert.equal(pageAt(map, 29), 2);
  assert.equal(pageAt(map, 30), 3);
  assert.equal(pageAt(map, 999), 3);
});

test('pageAt tolerates missing and single-entry maps', () => {
  assert.equal(pageAt(null, 5), null);
  assert.equal(pageAt([], 5), null);
  assert.equal(pageAt([0], 5), 1);
  assert.equal(pageAt([0], -1), 1);
});

test('collapseForSearch keeps a source index for every character', () => {
  const src = '  a \n b\t c  ';
  const { full, map } = collapseForSearch(src);
  assert.equal(full, 'a b c');
  assert.equal(map.length, full.length);
  assert.deepEqual(map, [2, 6, 6, 9, 9]);
  for (let i = 0; i < full.length; i++) assert.ok(map[i] >= 0 && map[i] < src.length);
  assert.ok(map.every((v, i, a) => i === 0 || v >= a[i - 1]));
  for (let i = 0; i < full.length; i++) {
    if (full[i] !== ' ') assert.equal(src[map[i]], full[i]);
  }
});

function twoPageFixture() {
  const marked = `\n\n${'Alpha '.repeat(20)}${PAGE_MARK}\n\n${'Beta '.repeat(20)}${PAGE_MARK}`;
  const text = normalizePdfText(marked);
  return { text, pageMap: pdfPageMap(marked) };
}

test('pageLocator reports the page each chunk came from', () => {
  const { text, pageMap } = twoPageFixture();
  const chunks = [text.slice(0, 40), text.slice(130, 180)];
  const at = pageLocator(text, chunks, pageMap);
  assert.equal(at(0), 1);
  assert.equal(at(1), 2);
});

test('pageLocator keeps the previous page when a chunk cannot be found', () => {
  const { text, pageMap } = twoPageFixture();
  const at = pageLocator(text, ['nothing like this exists', text.slice(130, 180)], pageMap);
  assert.equal(at(0), null);
  assert.equal(at(1), 2);
});

test('pageLocator is disabled without page information', () => {
  assert.equal(pageLocator('abc', ['abc'], null), null);
  assert.equal(pageLocator('abc', ['abc'], []), null);
  assert.equal(pageLocator('', ['abc'], [0]), null);
});
