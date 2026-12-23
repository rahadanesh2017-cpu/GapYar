import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  PAGE_MARK, normalizePdfText, pdfPageMap, pageAt, collapseForSearch, pageLocator,
  joinPageItems, findTextRange, rangeToItemRuns, itemCorners,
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

function item(str, x = 0, y = 0) {
  return { str, transform: [10, 0, 0, 10, x, y], width: str.length * 6 };
}

test('joinPageItems breaks lines only when the baseline moves', () => {
  const { text, bounds } = joinPageItems([item('Hello ', 0, 100), item('world', 40, 100), item('next', 0, 90)]);
  assert.equal(text, 'Hello world\nnext');
  assert.deepEqual(bounds, [[0, 6], [6, 11], [12, 16]]);
  assert.equal(text.slice(bounds[1][0], bounds[1][1]), 'world');
  // Tolerates a missing transform and non-string input.
  assert.equal(joinPageItems([{ str: 'a' }, { str: 42 }]).text, 'a42');
  assert.equal(joinPageItems(null).text, '');
});

test('findTextRange finds the whole chunk ignoring whitespace runs', () => {
  const page = 'Line one   with\tspaces\nand a second line.';
  const range = findTextRange(page, 'Line one with   spaces\nand a second\nline.');
  assert.ok(range);
  assert.equal(page.slice(range.start, range.end), 'Line one   with\tspaces\nand a second line.');
});

test('findTextRange falls back to the longest prefix that is on the page', () => {
  const page = 'The quick brown fox jumps over the lazy dog';
  // Chunk runs past the page break: only its beginning is here.
  const range = findTextRange(page, 'The quick brown fox jumps over the lazy dog and keeps running');
  assert.ok(range);
  assert.equal(page.slice(range.start, range.end), 'The quick brown fox jumps over the lazy dog');
  // Short matches still work, and impossible ones return null.
  assert.equal(findTextRange(page, 'nope'), null);
  assert.equal(findTextRange('', 'x'), null);
  assert.equal(findTextRange(page, ''), null);
});

test('rangeToItemRuns highlights only the cited part of each item', () => {
  // Three items on one baseline: 0-6, 6-16, 16-22 in the joined text.
  const { text, bounds } = joinPageItems([
    item('abcdef', 0, 0), item('ghijklmnop', 0, 0), item('qrstuv', 0, 0),
  ]);
  assert.equal(text, 'abcdefghijklmnopqrstuv');
  const range = findTextRange(text, 'defghijklmnopq');
  assert.ok(range);
  assert.deepEqual([range.start, range.end], [3, 17]);
  const runs = rangeToItemRuns(range, bounds);
  assert.deepEqual(runs.map((r) => r.item), [0, 1, 2]);
  // First item: only its tail is cited; middle item: cited whole; last: head only.
  assert.ok(runs[0].from > 0 && runs[0].to === 1);
  assert.equal(runs[1].from, 0);
  assert.equal(runs[1].to, 1);
  assert.equal(runs[2].from, 0);
  assert.ok(runs[2].to > 0 && runs[2].to < 1);
  assert.deepEqual(rangeToItemRuns(null, bounds), []);
  assert.deepEqual(rangeToItemRuns({ start: 0, end: 1 }, null), []);
});

test('itemCorners puts the box around the cited slice of the item', () => {
  const it = item('abcdefgh', 100, 200); // 10x font, 48 page-unit advance
  const full = itemCorners(it, { from: 0, to: 1 });
  const [bl, br, tl, tr] = full;
  // Runs along the baseline (x), rises along the em box (y).
  assert.deepEqual(bl, [100 - 0, 200 - 2.5]);
  assert.deepEqual(br, [100 + 48, 200 - 2.5]);
  assert.deepEqual(tl, [100, 200 + 8.5]);
  assert.deepEqual(tr, [100 + 48, 200 + 8.5]);
  // Half an item: the box starts halfway through and stops at the end.
  const half = itemCorners(it, { from: 0.5, to: 1 });
  assert.equal(half[0][0], 124);
  assert.equal(half[1][0], 148);
  // Defaults: no run or bad fractions still give a full-item box.
  assert.deepEqual(itemCorners(it, null), full);
  assert.deepEqual(itemCorners(it, { from: NaN, to: NaN }), full);
  // A rotated/translated item still travels along its own axes: the run goes
  // down the page along (a, b) and the em box leans left along (c, d).
  const tilted = { str: 'ab', transform: [0, 10, -10, 0, 50, 60], width: 20 };
  const corners = itemCorners(tilted, { from: 0, to: 1 });
  assert.deepEqual(corners[0], [50 - -10 * 0.25, 60]);
  assert.deepEqual(corners[1], [50 - -10 * 0.25, 80]);
  assert.deepEqual(corners[2], [50 + -10 * 0.85, 60]);
  assert.deepEqual(corners[3], [50 + -10 * 0.85, 80]);
});
