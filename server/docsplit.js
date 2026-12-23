// Pure helpers that locate a chunk inside the original PDF.
// No I/O and no dependencies, so they are safe to unit-test in isolation.

/** Marker pdf-parse appends to every page when our `pagerender` is used. */
export const PAGE_MARK = '[[PAGE]]';

/** Drop the markers themselves — they are not part of the content. */
export function normalizePdfText(text) {
  return String(text == null ? '' : text).split(PAGE_MARK).join('');
}

/**
 * Character offset (in the normalized text) where each page begins.
 * Markers contribute no characters, so offsets are simply the running length
 * of the normalized parts. Trailing empty parts (after the last marker) are
 * dropped because no chunk can point at them.
 */
export function pdfPageMap(marked) {
  const parts = String(marked == null ? '' : marked).split(PAGE_MARK);
  while (parts.length > 1 && !parts[parts.length - 1].trim()) parts.pop();
  const map = [];
  let acc = '';
  for (const part of parts) {
    map.push(acc.length);
    acc += normalizePdfText(part);
  }
  return map;
}

/** 1-based page number for a character offset (binary search). */
export function pageAt(map, pos) {
  if (!map || !map.length) return null;
  const p = Number(pos);
  if (!Number.isFinite(p) || p < 0) return 1;
  let lo = 0;
  let hi = map.length - 1;
  let ans = 0;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (map[mid] <= p) { ans = mid; lo = mid + 1; } else { hi = mid - 1; }
  }
  return ans + 1;
}

/**
 * Collapse every whitespace run to a single space and keep, for each resulting
 * character, its index in the source. Chunk text and source text only differ in
 * whitespace (paragraph and sentence re-joins), so after collapsing they match
 * exactly and the map turns a match position back into a source position.
 */
export function collapseForSearch(text) {
  const out = [];
  const map = [];
  let pendingSpace = false;
  let started = false;
  for (let i = 0; i < String(text == null ? '' : text).length; i++) {
    const ch = text[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      if (started) pendingSpace = true;
      continue;
    }
    if (pendingSpace) { out.push(' '); map.push(i); pendingSpace = false; }
    out.push(ch);
    map.push(i);
    started = true;
  }
  return { full: out.join(''), map };
}

/**
 * Rebuild one page's text from pdf.js text items with the very rule the
 * ingestion renderer uses (a newline only when the baseline moves), and record
 * where every item starts and ends inside that string.
 *
 * The browser viewer runs this on the same pdf.js build, so a chunk stored at
 * ingestion matches the page text character for character.
 */
export function joinPageItems(items) {
  let lastY;
  let text = '';
  const bounds = [];
  for (const item of items || []) {
    const str = String(item.str == null ? '' : item.str);
    const y = item.transform ? item.transform[5] : undefined;
    if (!(lastY == y || !lastY)) text += '\n';
    bounds.push([text.length, text.length + str.length]);
    text += str;
    lastY = y;
  }
  return { text, bounds };
}

/**
 * Where `target` sits inside `pageText`, ignoring whitespace runs — chunk text
 * and page text only differ in whitespace. When the whole chunk is not on the
 * page (it can run past the page break) the longest prefix that is still here
 * is used instead, so the visible part of the citation gets highlighted.
 */
export function findTextRange(pageText, target) {
  const page = collapseForSearch(pageText);
  const needle = collapseForSearch(target);
  if (!page.full || !needle.full) return null;
  const at = (pos, len) => ({ start: page.map[pos], end: page.map[pos + len - 1] + 1 });
  const whole = page.full.indexOf(needle.full);
  if (whole >= 0) return at(whole, needle.full.length);
  // "Does this prefix fit?" is monotone in the prefix length, so binary search
  // for the longest one that is still on the page — but never shorter than a
  // couple of words, otherwise a coincidental fragment would be highlighted.
  let found = null;
  let lo = 12;
  let hi = needle.full.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const probe = needle.full.slice(0, mid).trim();
    const pos = probe.length >= 12 ? page.full.indexOf(probe) : -1;
    if (pos >= 0) { found = at(pos, probe.length); lo = mid + 1; } else { hi = mid - 1; }
  }
  return found;
}

/**
 * Text items a source range touches, with fractional edges so a range that
 * starts or ends mid-item only highlights the part that was cited.
 */
export function rangeToItemRuns(range, bounds) {
  if (!range || !bounds) return [];
  const runs = [];
  for (let i = 0; i < bounds.length; i++) {
    const [begin, end] = bounds[i];
    if (end > range.start && begin < range.end) {
      const len = end - begin;
      runs.push({
        item: i,
        from: len ? Math.max(0, (range.start - begin) / len) : 0,
        to: len ? Math.min(1, (range.end - begin) / len) : 1,
      });
    }
  }
  return runs;
}

/**
 * Four page-space corners of the cited part of one text item.
 *
 * pdf.js hands out the text matrix `[a b c d e f]` (a/d carry the font size)
 * and an advance width already expressed in page units, so the run travels
 * along `(a, b)` while the em box rises along `(c, d)`. The box reaches a bit
 * below the baseline for descenders and up to the cap height for accents.
 */
export function itemCorners(item, run) {
  const t = (item && item.transform) || [1, 0, 0, 1, 0, 0];
  const width = Number(item && item.width) || 0;
  const from = run && Number.isFinite(run.from) ? run.from : 0;
  const to = run && Number.isFinite(run.to) ? run.to : 1;
  const len = Math.hypot(t[0], t[1]) || 1;
  const dx = t[0] / len;
  const dy = t[1] / len;
  const start = width * from;
  const span = width * (to - from);
  const sx = t[4] + dx * start;
  const sy = t[5] + dy * start;
  const ex = sx + dx * span;
  const ey = sy + dy * span;
  const ux = t[2];
  const uy = t[3];
  const below = 0.25;
  const above = 0.85;
  return [
    [sx - ux * below, sy - uy * below],
    [ex - ux * below, ey - uy * below],
    [sx + ux * above, sy + uy * above],
    [ex + ux * above, ey + uy * above],
  ];
}

/**
 * Build fn(chunkIndex) -> 1-based page number (or null when unknown).
 * Chunks are located in order because consecutive chunks overlap, so the search
 * never has to restart from the beginning; a chunk that cannot be found keeps
 * the previous chunk's location instead of jumping backwards.
 */
export function pageLocator(text, chunks, pageMap) {
  if (!pageMap || !pageMap.length) return null;
  const { full, map } = collapseForSearch(text);
  if (!full) return null;
  const positions = [];
  let from = 0;
  for (const chunk of chunks) {
    const probe = String(chunk).replace(/\s+/g, ' ').trim().slice(0, 64);
    let pos = probe ? full.indexOf(probe, from) : -1;
    if (pos < 0 && probe.length > 20) pos = full.indexOf(probe.slice(0, 20), from);
    if (pos < 0) {
      positions.push(positions.length ? positions[positions.length - 1] : -1);
      continue;
    }
    from = pos;
    positions.push(map[pos]);
  }
  return (i) => {
    const pos = positions[i];
    return pos == null || pos < 0 ? null : pageAt(pageMap, pos);
  };
}
