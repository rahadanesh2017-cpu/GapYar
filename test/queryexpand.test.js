import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeFa, contentTerms, expandTerms, queryVariants } from '../server/queryexpand.js';

test('normalizeFa unifies Arabic/Persian glyphs and strips diacritics', () => {
  assert.equal(normalizeFa('كتابِ عربي'), 'کتاب عربی');
  assert.equal(normalizeFa('می‌روم'), 'می روم');
  assert.equal(normalizeFa('  چند   فاصله  '), 'چند فاصله');
});

test('contentTerms drops stopwords and punctuation', () => {
  assert.deepEqual(contentTerms('ماشین در حال حرکت است'), ['ماشین', 'حال', 'حرکت']);
  assert.deepEqual(contentTerms('the quick brown fox'), ['quick', 'brown', 'fox']);
  assert.deepEqual(contentTerms(''), []);
});

test('expandTerms adds synonyms without duplicates', () => {
  const { base, extra } = expandTerms('ماشین');
  assert.deepEqual(base, ['ماشین']);
  assert.ok(extra.includes('خودرو'));
  assert.ok(extra.includes('car'));
  assert.equal(new Set(extra).size, extra.length);
});

test('expandTerms respects maxExtra', () => {
  const { extra } = expandTerms('برنامه نرم‌افزار کد', 2);
  assert.equal(extra.length, 2);
});

test('queryVariants returns one variant when no synonym exists', () => {
  assert.deepEqual(queryVariants('زامبی'), ['زامبی']);
});

test('queryVariants returns an expanded second variant', () => {
  const v = queryVariants('ماشین');
  assert.equal(v.length, 2);
  assert.ok(v[0].includes('ماشین'));
  assert.ok(v[1].includes('خودرو'));
});

test('queryVariants keeps empty input usable', () => {
  assert.deepEqual(queryVariants(''), ['']);
});
