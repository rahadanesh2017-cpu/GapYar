// Pure text utilities for hybrid search (no side effects, unit-testable).

export function tokenize(text) {
  return String(text || '').toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0);
}

export function buildBM25Index(docs) {
  // docs: array of {id, content}
  const index = new Map(); // term -> [{i, tf}]
  const df = new Map();    // term -> document frequency
  const docLen = [];
  for (let i = 0; i < docs.length; i++) {
    const tokens = tokenize(docs[i].content);
    docLen.push(tokens.length);
    const tf = new Map();
    for (const t of tokens) tf.set(t, (tf.get(t) || 0) + 1);
    for (const [term, count] of tf) {
      if (!index.has(term)) index.set(term, []);
      index.get(term).push({ i, tf: count });
      df.set(term, (df.get(term) || 0) + 1);
    }
  }
  return { index, df, docLen };
}

export function bm25Score(queryTokens, bm, N, k1 = 1.5, b = 0.75) {
  const avgLen = bm.docLen.reduce((a, x) => a + x, 0) / Math.max(1, bm.docLen.length);
  const scores = new Float64Array(N);
  for (const term of queryTokens) {
    const postings = bm.index.get(term);
    if (!postings) continue;
    const dft = bm.df.get(term);
    const idf = Math.log(1 + (N - dft + 0.5) / (dft + 0.5));
    for (const { i, tf } of postings) {
      const len = bm.docLen[i];
      scores[i] += idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * (len / avgLen)));
    }
  }
  return scores;
}
