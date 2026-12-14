import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tokenize, buildBM25Index, bm25Score } from '../server/textutil.js';

test('tokenize splits on punctuation and lowercases', () => {
  assert.deepEqual(tokenize('Hello, World! پایتون'), ['hello', 'world', 'پایتون']);
  assert.deepEqual(tokenize('  spaced   out  '), ['spaced', 'out']);
  assert.deepEqual(tokenize(''), []);
});

test('tokenize keeps underscores and numbers', () => {
  assert.deepEqual(tokenize('STM32_F103 3.3v'), ['stm32_f103', '3', '3v']);
});

test('buildBM25Index computes document frequency and term frequency', () => {
  const docs = [
    { id: 1, content: 'cat sat on mat' },
    { id: 2, content: 'dog sat on log' },
  ];
  const bm = buildBM25Index(docs);
  assert.equal(bm.docLen.length, 2);
  assert.equal(bm.df.get('sat'), 2); // "sat" in both docs
  assert.equal(bm.df.get('cat'), 1); // "cat" in one doc
  assert.equal(bm.df.get('on'), 2);
});

test('bm25Score ranks the doc containing the query term higher', () => {
  const docs = [
    { id: 1, content: 'the cat and the dog' },
    { id: 2, content: 'the cat and the cat' },
  ];
  const bm = buildBM25Index(docs);
  const scores = bm25Score(tokenize('cat'), bm, docs.length);
  // doc 2 has "cat" twice, so it should score higher than doc 1
  assert.ok(scores[1] > scores[0], `expected doc2 (${scores[1]}) > doc1 (${scores[0]})`);
});

test('bm25Score returns 0 for a term not in any document', () => {
  const docs = [{ id: 1, content: 'alpha beta' }];
  const bm = buildBM25Index(docs);
  const scores = bm25Score(tokenize('zzz'), bm, docs.length);
  assert.equal(scores[0], 0);
});

test('bm25Score handles Persian tokens', () => {
  const docs = [
    { id: 1, content: 'پایتون یک زبان برنامه نویسی است' },
    { id: 2, content: 'جاوا یک زبان دیگر است' },
  ];
  const bm = buildBM25Index(docs);
  const scores = bm25Score(tokenize('پایتون'), bm, docs.length);
  assert.ok(scores[0] > 0);
  assert.equal(scores[1], 0);
});
