import fs from 'node:fs/promises';
import path from 'node:path';
import db from './db.js';
import { APP_ROOT, TESSDATA_DIR } from './paths.js';
import { loadConfig } from './config.js';
import { embed, rerank } from './llama.js';
import { tokenize, buildBM25Index, bm25Score } from './textutil.js';
import { queryVariants } from './queryexpand.js';
import { PAGE_MARK, normalizePdfText, pdfPageMap, pageLocator } from './docsplit.js';

export { tokenize, buildBM25Index, bm25Score };

import { TEXT_EXTS, HTML_EXTS, CODE_EXTS, IMAGE_EXTS, supportedExt } from './filetypes.js';
export { supportedExt };

function extractHtmlText(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(nav|header|footer|aside|form|noscript)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|blockquote|pre)>/gi, '\n')
    .replace(/<td[\s\S]*?>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n').replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function extractText(filePath, ext) {
  const cfg = loadConfig();
  let text;
  if (ext === 'pdf') {
    const { default: pdf } = await import('pdf-parse/lib/pdf-parse.js');
    const buf = await fs.readFile(filePath);
    const data = await pdf(new Uint8Array(buf));
    text = data.text;
  } else if (ext === 'docx') {
    const { default: mammoth } = await import('mammoth');
    const result = await mammoth.extractRawText({ path: filePath });
    text = result.value;
  } else if (IMAGE_EXTS.has(ext)) {
    text = await ocr(filePath);
  } else if (HTML_EXTS.has(ext)) {
    text = extractHtmlText(await fs.readFile(filePath, 'utf8'));
  } else {
    text = await fs.readFile(filePath, 'utf8');
  }
  if (text.length > cfg.maxExtractChars) text = text.slice(0, cfg.maxExtractChars);
  return text;
}

// pdf-parse concatenates the pages itself, so ask it to append a marker after
// every page. The marker is stripped again before chunking, which keeps the
// extracted text byte-identical to what we produced before.
function markedPageRender(pageData) {
  const renderOptions = { normalizeWhitespace: false, disableCombineTextItems: false };
  return pageData.getTextContent(renderOptions).then((textContent) => {
    let lastY;
    let text = '';
    for (const item of textContent.items) {
      if (lastY == item.transform[5] || !lastY) text += item.str;
      else text += '\n' + item.str;
      lastY = item.transform[5];
    }
    return text + PAGE_MARK;
  });
}

/** Extract a PDF together with the character offset where each page starts. */
async function extractPdfPages(filePath) {
  const { default: pdf } = await import('pdf-parse/lib/pdf-parse.js');
  const buf = await fs.readFile(filePath);
  const data = await pdf(new Uint8Array(buf), { pagerender: markedPageRender });
  const marked = String(data.text || '');
  return { text: normalizePdfText(marked), pageMap: pdfPageMap(marked) };
}


let ocrWorker = null;
async function ocr(filePath) {
  if (!ocrWorker) {
    const { createWorker } = await import('tesseract.js');
    ocrWorker = await createWorker(['fas', 'eng'], 1, {
      langPath: TESSDATA_DIR,
      corePath: path.join(APP_ROOT, 'server', 'node_modules', 'tesseract.js-core'),
      gzip: false,
      cacheMethod: 'none',
      errorHandler: (err) => console.error('ocr worker:', err),
    });
  }
  const { data } = await ocrWorker.recognize(filePath);
  return data.text;
}

// Language-specific declaration patterns for semantic code chunking
const CODE_DECL_RE = {
  c: /^\s*(#\s*include|#\s*define|#\s*ifn?def|#\s*if|#\s*else|#\s*endif|#\s*pragma|int|void|char|float|double|unsigned|signed|struct|union|enum|typedef|static|extern|const|volatile|inline|__attribute__)\b/,
  cpp: /^\s*(#\s*include|#\s*define|#\s*ifn?def|#\s*if|#\s*else|#\s*endif|#\s*pragma|int|void|char|float|double|unsigned|signed|struct|union|enum|typedef|class|template|namespace|public|protected|private|static|extern|const|volatile|inline|virtual|friend|operator|typename|typename|auto)\b/,
  py: /^\s*(def |class |import |from |async def |@\w+|#\s*|\"\'\')/,
  js: /^\s*(function |const |let |var |class |import |export |async function |@\w+|\/\*\*|\/\/|=>)/,
  ts: /^\s*(function |const |let |var |class |interface |type |import |export |enum |namespace |async function |@\w+|\/\*\*|\/\/|=>)/,
  java: /^\s*(public|private|protected|static|class |interface |enum |import |package |void|int|String|boolean|@\w+|\/\*\*|\/\/)/,
  cs: /^\s*(public|private|protected|internal|static|class |interface |struct |enum |namespace |using |void|int|string|bool|@\w+|\/\*\*|\/\/)/,
  go: /^\s*(package |import |func |type |var |const |@\w+|\/\*\*|\/\/)/,
  rs: /^\s*(fn |struct |enum |trait |impl |pub |use |mod |const |static|@\w+|\/\/|\/\*\*)/,
  sh: /^\s*(#\!\/|function |#\s*|#\![^ ]|alias |export |readonly|local|@\w+)/,
  ps1: /^\s*(function |param\(|#\s*|#Requires|#region|#endregion|filter |workflow |class |@\w+)/,
  sql: /^\s*(CREATE|ALTER|DROP|INSERT|UPDATE|DELETE|SELECT|BEGIN|COMMIT|ROLLBACK|DECLARE|SET|USE|#\s*|--)/,
};

function guessLang(ext) {
  const map = {
    c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cc: 'cpp', cxx: 'cpp',
    py: 'py', js: 'js', mjs: 'js', cjs: 'js', ts: 'ts', tsx: 'tsx',
    jsx: 'jsx', java: 'java', cs: 'cs', go: 'go', rs: 'rs',
    sh: 'sh', bash: 'sh', zsh: 'sh', ps1: 'ps1', sql: 'sql',
    lua: 'lua', rb: 'rb', php: 'php', swift: 'swift', kt: 'kt',
  };
  return map[ext] || null;
}

function findDeclLine(lines, startIdx, lang) {
  const re = CODE_DECL_RE[lang];
  if (!re) return startIdx;
  for (let i = startIdx; i < Math.min(lines.length, startIdx + 60); i++) {
    if (re.test(lines[i])) return i;
  }
  return startIdx;
}

export function chunkText(text, isCode, sourcePath = '', langExt = '') {
  text = text.replace(/\r\n?/g, '\n').replace(/[ \t]+\n/g, '\n').trim();
  if (!text) return [];
  const maxChunks = loadConfig().maxDocChunks;
  const lang = guessLang(langExt);
  let chunks;
  const header = sourcePath ? `// ${sourcePath}\n` : '';

  if (isCode && lang) {
    const lines = text.split('\n');
    chunks = [];
    let i = 0;
    while (i < lines.length) {
      // Start at a declaration boundary when possible
      const start = i > 0 ? findDeclLine(lines, i, lang) : i;
      let end = Math.min(start + 50, lines.length);
      // Extend to next declaration or end of block
      if (end < lines.length) {
        const nextDecl = findDeclLine(lines, end, lang);
        if (nextDecl > end && nextDecl < end + 30) end = nextDecl;
      }
      const slice = lines.slice(start, end).join('\n').trim();
      if (slice) {
        const startLine = start + 1;
        const endLine = end;
        chunks.push(`${header}${slice}\n// ${sourcePath}:${startLine}-${endLine}`);
      }
      i = end;
      if (i >= lines.length) break;
    }
  } else if (isCode) {
    // Generic code chunking without language detection
    const lines = text.split('\n');
    const size = 45, overlap = 8;
    chunks = [];
    for (let i = 0; i < lines.length; i += size - overlap) {
      const slice = lines.slice(i, i + size).join('\n').trim();
      if (slice) chunks.push(`${header}${slice}\n// ${sourcePath}:${i + 1}-${Math.min(i + size, lines.length)}`);
      if (i + size >= lines.length) break;
    }
  } else {
    // Prose chunking
    const paragraphs = text.split(/\n{2,}/);
    chunks = [];
    let current = '';
    const target = 1000, overlap = 150;
    const pushCurrent = () => {
      if (current.trim()) chunks.push(current.trim());
      current = current.length > overlap ? current.slice(-overlap) : '';
    };
    for (const para of paragraphs) {
      if ((current + '\n\n' + para).length > target && current.length > 200) {
        pushCurrent();
      }
      if (para.length > target * 1.5) {
        const sentences = para.split(/(?<=[.!?۔؟])\s+/);
        for (const s of sentences) {
          if ((current + ' ' + s).length > target && current.length > 200) pushCurrent();
          current += (current ? ' ' : '') + s;
        }
      } else {
        current += (current ? '\n\n' : '') + para;
      }
    }
    if (current.trim()) chunks.push(current.trim());
  }
  const MAX = 2000, STEP = 1800;
  const capped = [];
  for (const chunk of chunks) {
    if (chunk.length <= MAX) capped.push(chunk);
    else for (let i = 0; i < chunk.length; i += STEP) capped.push(chunk.slice(i, i + MAX));
  }
  return capped.slice(0, maxChunks);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function embedWithRetry(batch) {
  let lastError = null;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      return await embed(batch);
    } catch (err) {
      lastError = err;
      if (attempt < 3) await sleep(1200 * (attempt + 1));
    }
  }
  throw lastError;
}

let vectorCache = null;
export function invalidateVectorCache() { vectorCache = null; }

function loadVectors() {
  if (vectorCache) return vectorCache;
  const rows = db.prepare(`
    SELECT c.id, c.doc_id, c.idx, c.content, c.page, c.embedding, d.name AS doc_name
    FROM chunks c JOIN documents d ON d.id = c.doc_id
    WHERE d.status = 'ready' AND c.embedding IS NOT NULL
  `).all();
  vectorCache = rows.map((r) => {
    const vec = new Float32Array(r.embedding.buffer, r.embedding.byteOffset, r.embedding.length / 4);
    let norm = 0;
    for (let i = 0; i < vec.length; i++) norm += vec[i] * vec[i];
    norm = Math.sqrt(norm) || 1;
    const normalized = new Float32Array(vec.length);
    for (let i = 0; i < vec.length; i++) normalized[i] = vec[i] / norm;
    return { id: r.id, docId: r.doc_id, docName: r.doc_name, idx: r.idx, page: r.page ?? null, content: r.content, vec: normalized };
  });
  return vectorCache;
}

export async function search(query, docIds = null, k = null, minScore = null) {
  const cfg = loadConfig();
  const ragCfg = cfg.rag || {};
  k = k ?? ragCfg.topK ?? 5;
  minScore = minScore ?? ragCfg.minScore ?? 0.3;
  const rerankEnabled = cfg.rerankEnabled !== false && ragCfg.metadataEnabled !== false;
  const rerankTopK = ragCfg.rerankTopK ?? 10;
  const rerankMinScore = ragCfg.rerankMinScore ?? 0.25;

  let vectors = loadVectors();
  if (docIds) {
    const allowed = new Set(docIds);
    vectors = vectors.filter((v) => allowed.has(v.docId));
  }
  if (!vectors.length) return [];
  const variants = (ragCfg.queryExpansion === false ? [query] : queryVariants(query))
    .map((v) => String(v).slice(0, 2000))
    .filter(Boolean);
  if (!variants.length) return [];
  const qvecs = (await embed(variants.length ? variants : [query.slice(0, 2000)])).map((vec) => {
    let n = 0;
    for (let i = 0; i < vec.length; i++) n += vec[i] * vec[i];
    n = Math.sqrt(n) || 1;
    return Float32Array.from(vec, (v) => v / n);
  });
  const scored = vectors.map((v) => {
    let best = -Infinity;
    for (const q of qvecs) {
      let dot = 0;
      for (let i = 0; i < q.length; i++) dot += q[i] * v.vec[i];
      if (dot > best) best = dot;
    }
    return { ...v, vec: undefined, score: best };
  });
  scored.sort((a, b) => b.score - a.score);

  // Hybrid search: combine vector cosine with BM25 keyword scores.
  if (ragCfg.hybridSearch !== false) {
    const alpha = ragCfg.hybridAlpha ?? 0.6;
    const queryTokens = tokenize(variants.join(' '));
    const bm = buildBM25Index(scored.map((s) => ({ id: s.id, content: s.content })));
    const bmScores = bm25Score(queryTokens, bm, scored.length);
    let minVec = Infinity, maxVec = -Infinity, maxBm = 0;
    for (let i = 0; i < scored.length; i++) {
      minVec = Math.min(minVec, scored[i].score);
      maxVec = Math.max(maxVec, scored[i].score);
      if (bmScores[i] > maxBm) maxBm = bmScores[i];
    }
    for (let i = 0; i < scored.length; i++) {
      const vNorm = maxVec > minVec ? (scored[i].score - minVec) / (maxVec - minVec) : 0.5;
      const bNorm = maxBm > 0 ? bmScores[i] / maxBm : 0;
      scored[i].score = alpha * vNorm + (1 - alpha) * bNorm;
    }
    scored.sort((a, b) => b.score - a.score);
  }

  const candidates = scored.slice(0, Math.max(k * 3, rerankTopK)).filter((s) => s.score >= rerankMinScore);
  if (candidates.length && rerankEnabled) {
    const ranked = await rerank(query.slice(0, 2000), candidates.map((s) => s.content));
    if (ranked) {
      const raw = new Map(ranked.map((r) => [r.index, r.score]));
      const out = candidates.map((s, i) => ({
        ...s,
        score: 1 / (1 + Math.exp(-(raw.has(i) ? raw.get(i) : -12))),
      }));
      out.sort((a, b) => b.score - a.score);
      return out.filter((s) => s.score >= rerankMinScore).slice(0, k);
    }
  }
  return scored.slice(0, k).filter((s) => s.score >= minScore);
}

export async function ingestDocument(docId, filePath, name, ext, opts = {}) {
  const shouldCancel = typeof opts.shouldCancel === 'function' ? opts.shouldCancel : () => false;
  const cancelledError = () => Object.assign(new Error('cancelled'), { cancelled: true });
  const setStage = (progress, stage) => {
    try {
      db.prepare('UPDATE documents SET progress = ?, stage = ? WHERE id = ?')
        .run(Math.max(0, Math.min(100, Math.round(progress))), stage, docId);
    } catch {}
  };
  try {
    const cfg = loadConfig();
    if (shouldCancel()) throw cancelledError();
    setStage(2, 'استخراج متن');
    let text;
    let pageMap = null;
    if (ext === 'pdf') {
      const out = await extractPdfPages(filePath);
      text = out.text;
      pageMap = out.pageMap;
      if (text.length > cfg.maxExtractChars) text = text.slice(0, cfg.maxExtractChars);
    } else {
      text = await extractText(filePath, ext);
    }
    if (shouldCancel()) throw cancelledError();
    setStage(8, 'بخش‌بندی متن');
    const chunks = chunkText(text, CODE_EXTS.has(ext), name, ext);
    if (!chunks.length) throw new Error('متن قابل استخراجی یافت نشد');
    const pageOf = pageMap ? pageLocator(text, chunks, pageMap) : null;
    const insert = db.prepare('INSERT INTO chunks (doc_id, idx, content, embedding, page) VALUES (?, ?, ?, ?, ?)');
    for (let i = 0; i < chunks.length; i += 8) {
      if (shouldCancel()) throw cancelledError();
      const batch = chunks.slice(i, i + 8);
      const vectors = await embedWithRetry(batch);
      // Cancellation may have been requested while the embedding server was
      // busy; stop before writing any more chunks so nothing half-built stays.
      if (shouldCancel()) throw cancelledError();
      for (let j = 0; j < batch.length; j++) {
        const idx = i + j;
        insert.run(docId, idx, batch[j], Buffer.from(Float32Array.from(vectors[j]).buffer), pageOf ? pageOf(idx) : null);
      }
      const done = i + batch.length;
      const progress = 10 + (done / chunks.length) * 90;
      db.prepare('UPDATE documents SET chunks = ?, progress = ?, stage = ? WHERE id = ?')
        .run(done, Math.min(99, Math.round(progress)), `ایندکس بخش ${done} از ${chunks.length}`, docId);
    }
    if (shouldCancel()) throw cancelledError();
    db.prepare("UPDATE documents SET status = 'ready', error = NULL, chunks = ?, progress = 100, stage = NULL WHERE id = ?").run(chunks.length, docId);
    invalidateVectorCache();
    // The original PDF is kept so the UI can open it at the cited page;
    // every other format is only needed for extraction.
    if (ext !== 'pdf') fs.unlink(filePath).catch(() => {});
  } catch (err) {
    if (err && err.cancelled) {
      // A cancelled document keeps its source file so the user can retry it.
      try { db.prepare('DELETE FROM chunks WHERE doc_id = ?').run(docId); } catch {}
      db.prepare("UPDATE documents SET status = 'cancelled', error = NULL, chunks = 0, progress = 0, stage = NULL WHERE id = ?").run(docId);
      invalidateVectorCache();
      return;
    }
    db.prepare("UPDATE documents SET status = 'error', error = ?, stage = NULL WHERE id = ?").run(String(err.message || err).slice(0, 500), docId);
  }
}