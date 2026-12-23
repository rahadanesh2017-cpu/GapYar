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
