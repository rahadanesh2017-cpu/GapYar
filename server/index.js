import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import { spawn, execFile } from 'node:child_process';
import db from './db.js';
import { APP_ROOT, DATA_ROOT, UPLOADS_DIR, MODELS_DIR, INTERNAL_MODELS_DIR, PUBLIC_DIR } from './paths.js';
import { loadConfig, saveConfig, exportsDir, getActiveProvider, getProvider } from './config.js';
import {
  userCount, createUser, findUser, getUser, createSession, sessionUser,
  destroySession, cleanSessions, parseCookie, sessionCookie, loginAllowed,
  recordFailure, claimOrphanedData, verifyPassword, hashPassword,
} from './auth.js';
import { startLlama, shutdown, status, chatStream, switchChatModel, restartLlama, restartRerank, ensureChatModel, isChatModelLoaded, isThinkingModel, touchChatActivity } from './llama.js';
import { ingestDocument, search, supportedExt, invalidateVectorCache } from './rag.js';
import { scanDocuments, safeResolveInside } from './docscan.js';
import { listModels, resolveModelRef, validChatRef, validMmprojRef, invalidateModelIndex, mmprojForModel } from './models.js';
import { conversationToDocx } from './export.js';
import { conversationToPdf } from './pdfexport.js';
import { ToolCallFilter, parseToolCall, buildToolPrompt, createToolRunner, toolResultMessage } from './tools.js';
import { listMemories, addMemory, deleteMemory, clearMemories, captureFromMessage, memoryPrompt } from './memory.js';
import { startWhisper, shutdownWhisper, restartWhisper, whisperStatus, transcribe } from './whisper.js';
import { APP_INFO, CREDITS } from './appinfo.js';
import { validateConfig } from './config.js';
import { getApiKey, setApiKey, hasApiKey, deleteApiKey } from './secrets.js';

const cfg0 = loadConfig();
const { valid, errors, warnings } = validateConfig(cfg0);
if (!valid) {
  console.error('[CONFIG ERROR]');
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
for (const w of warnings) console.warn(`[CONFIG WARNING] ${w}`);

const PORT = cfg0.port;
const HOST = cfg0.host || '127.0.0.1';
let activeChats = 0;
let browseBusy = false;
const activeConversations = new Set();
const translationJobs = new Map();

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.ico': 'image/x-icon',
};

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let done = false;
    const fail = (err) => {
      if (done) return;
      done = true;
      // Drain so the client can receive our error response instead of a broken connection.
      req.resume();
      reject(err);
    };
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > limit) {
        const err = new Error('body too large');
        err.status = 413;
        err.limit = limit;
        err.size = size;
        fail(err);
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', (err) => fail(err));
  });
}

function readBodyToFile(req, limit, filePath) {
  return new Promise((resolve, reject) => {
    let size = 0;
    let done = false;
    const out = fs.createWriteStream(filePath);
    const cleanup = () => { try { out.destroy(); } catch {} fs.unlink(filePath, () => {}); };
    const fail = (err) => {
      if (done) return;
      done = true;
      cleanup();
      req.resume();
      reject(err);
    };
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > limit) {
        const err = new Error('body too large');
        err.status = 413;
        err.limit = limit;
        err.size = size;
        fail(err);
        return;
      }
      if (!out.write(c)) req.pause();
    });
    out.on('drain', () => { if (!done) req.resume(); });
    out.on('error', (err) => fail(err));
    req.on('end', () => {
      if (done) return;
      out.end(() => { if (!done) { done = true; resolve(size); } });
    });
    req.on('error', (err) => fail(err));
  });
}

const SYSTEM_BASE = 'شما یکرَبوت هوش مصنوعی محلی و آفلاین هستید که فقط بر اساس اسناد پروژه‌ای که کاربر ارائه داده است، پاسخ می‌دهید. هر اطلاعاتی از اینترنت دریافت نمی‌کنید. اگر پاسخ در اسناد ارائه شده یافت نشد، صراحتاً بگویید که در اسناد پروژه وجود ندارد. برای هر سوال، از اسناد مربوطه با شماره ارجاع [1]، [2] و غیره استفاده کنید و نام فایل منبع را مشخص کنید. پاسخ‌ها را به فارسی، شفاف و دقیق بنویسید. اگر سوال درباره کد است، شماره خط و مسیر فایل را ذکر کنید. فرمت Markdown پشتیبانی می‌شود؛ جداول با | | و فرمول‌های ریاضی با $...$ و ....';

function buildMessages(history, sources, agent, docContext = null, memories = []) {
  let system = SYSTEM_BASE;
  if (agent && agent.prompt) system += `\n\n# نقش و دستورالعمل ویژهٔ این گفتگو\n${agent.prompt}`;
  if (sources.length) {
    const context = sources.map((s, i) => `[${i + 1}] (${s.docName}):\n${s.content}`).join('\n\n');
    system += `\n\nبرای پاسخ به پرسش کاربر، از منابع زیر استفاده کن و هرجا از آن‌ها استفاده کردی با شمارهٔ منبع مثل [1] ارجاع بده. اگر پاسخ در منابع نبود، بگو که در اسناد موجود نیست و سپس از دانش خودت پاسخ بده.\n\n# منابع\n${context}`;
  }
  if (docContext) {
    system += `\n\n# سند پیوست\nمتن سند «${docContext.names.join('، ')}» در بخش «منابع» بالا قرار دارد و مستقیماً در اختیار توست؛ گفتنِ عبارت‌هایی مانند «به فایل دسترسی ندارم» یا «متن را ارسال نکرده‌اید» درست نیست.`;
    if (docContext.truncated) {
      system += `\nبخشی از سند (${docContext.includedChunks} از ${docContext.totalChunks} بخش) به دلیل محدودیت طول گفتگو ارائه نشده و با نشانهٔ «حذف شده» مشخص است. اگر کاربر ترجمه یا خلاصهٔ کامل می‌خواهد، در پایان یادآوری کن که برای ترجمهٔ کامل باید از دکمهٔ «ترجمه» کنار سند در تب اسناد استفاده کند.`;
    } else {
      system += `\nمتن کل سند ارائه شده است؛ برای خلاصه، ترجمه، تحلیل یا پرسش دربارهٔ محتوا از همین متن استفاده کن.`;
    }
    system += `\nاگر کاربر ترجمه یا «خلاصهٔ ترجمه‌شده» خواست و زبان مقصد را نگفته، به فارسی روان ترجمه کن و فقط خروجی نهایی را بده.`;
    system += `\nپاسخ را مستقیماً با محتوای واقعی سند آغاز کن؛ از سلام، معرفی خودت و پاسخ عمومی پرهیز کن.`;
  }
  if (memories && memories.length) system += memoryPrompt(memories);
  const msgs = [{ role: 'system', content: system }];
  let budget = docContext ? 1500 : 5000;
  const recent = [];
  for (let i = history.length - 1; i >= 0 && recent.length < 10; i--) {
    const m = history[i];
    budget -= m.content.length;
    if (budget < 0) break;
    recent.unshift(m);
  }
  for (let i = 0; i < recent.length; i++) {
    const m = recent[i];
    const isLastUser = i === recent.length - 1 && m.role === 'user';
    const images = isLastUser && m.images ? JSON.parse(m.images) : [];
    if (images.length) {
      const parts = [{ type: 'text', text: m.content }];
      for (const name of images) {
        try {
          const buf = fs.readFileSync(path.join(UPLOADS_DIR, name));
          const ext = path.extname(name).slice(1).toLowerCase();
          const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'webp' ? 'image/webp' : 'image/png';
          parts.push({ type: 'image_url', image_url: { url: 'data:' + mime + ';base64,' + buf.toString('base64') } });
        } catch {}
      }
      msgs.push({ role: 'user', content: parts });
    } else {
      msgs.push({ role: m.role, content: m.content });
    }
  }
  return msgs;
}

function ownedConv(id, userId) {
  return db.prepare('SELECT * FROM conversations WHERE id = ? AND user_id = ?').get(id, userId);
}


function canReadProject(projectId, userId) {
  const own = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(projectId, userId);
  if (own) return { project: own, access: 'owner' };
  const shared = db.prepare(
    'SELECT p.*, ps.role AS share_role FROM projects p JOIN project_shares ps ON ps.project_id = p.id WHERE p.id = ? AND ps.user_id = ?'
  ).get(projectId, userId);
  if (shared) return { project: shared, access: shared.share_role || 'viewer' };
  return null;
}

function attachedDocIds(convId) {
  return db.prepare('SELECT doc_id FROM conversation_documents WHERE conv_id = ?').all(convId).map((r) => r.doc_id);
}

// A document is readable by its owner, or by members of the project it belongs to.
function canReadDoc(doc, userId) {
  if (String(doc.user_id || '') === String(userId)) return true;
  return Boolean(doc.project_id && canReadProject(doc.project_id, userId));
}

function docHasPages(docId) {
  return Boolean(db.prepare('SELECT 1 AS x FROM chunks WHERE doc_id = ? AND page IS NOT NULL LIMIT 1').get(docId));
}

function docChunkPayload(doc, rows) {
  return {
    id: doc.id,
    name: doc.name,
    ext: doc.ext,
    total: db.prepare('SELECT COUNT(*) AS n FROM chunks WHERE doc_id = ?').get(doc.id).n,
    hasPage: docHasPages(doc.id),
    hasFile: doc.ext === 'pdf' && fs.existsSync(path.join(UPLOADS_DIR, `${doc.id}.pdf`)),
    chunks: rows.map((r) => ({ idx: r.idx, content: r.content, page: r.page ?? null })),
  };
}

const DOC_WIDE_RE = /(ترجمه|برگردان|خلاصه|چکیده|تحلیل|بررسی|این\s*(?:فایل|سند|مدرک)|متن\s*(?:فایل|سند)|محتوای\s*(?:فایل|سند)|کل\s*(?:فایل|سند)|از\s*(?:فایل|سند)|داخل\s*(?:فایل|سند)|\b(?:translate|translation|summari[sz]e|summary|analy[sz]e|this (?:file|document)|attached (?:file|document)|the (?:whole )?(?:file|document))\b)/i;
const FILE_REF_RE = /(?:(?:این|همین)\s*(?:فایل|سند|مدرک)|(?:متن|محتوای|کل|داخل|از)\s*(?:این\s*)?(?:فایل|سند|مدرک)|(?:فایل|سند|مدرک)\s*(?:پیوست|ضمیمه|را|رو)|\b(?:this|the|attached)\s+(?:file|document)|(?:file|document)\s+(?:attached|above)\b)/i;
const REFUSAL_RE = /(?:ارسال نکرده|به فایل.{0,20}دسترسی ندارم|دسترسی به (?:فایل|سند) ندارم|you (?:have not|haven't) (?:sent|provided)|(?:cannot|can't) access (?:the )?(?:file|document))/i;

function documentWideIntent(text) {
  const value = String(text || '');
  if (FILE_REF_RE.test(value)) return true;
  if (/(?:این|همین)\s*(?:کد|پیام|پاسخ|جمله|پاراگراف)/i.test(value)) return false;
  return DOC_WIDE_RE.test(value);
}

// Shape a source for the client and for storage: keep the document id and the
// chunk index so the UI can open the file at the exact part that was cited.
function publicSources(list) {
  return list.map((s, i) => ({
    n: i + 1,
    docName: s.docName,
    content: s.content,
    score: s.score,
    docId: s.docId ?? null,
    idx: s.idx ?? null,
    page: s.page ?? null,
  }));
}

function buildDocumentSources(docIds, budgetChars) {
  if (!docIds.length) return null;
  const marks = docIds.map(() => '?').join(',');
  const docs = db.prepare(`SELECT id, name FROM documents WHERE id IN (${marks}) AND status = 'ready' ORDER BY created_at`).all(...docIds);
  if (!docs.length) return null;
  const perDoc = Math.max(2500, Math.floor(budgetChars / docs.length));
  const sources = [];
  let totalChunks = 0;
  let includedChunks = 0;
  for (const doc of docs) {
    const rows = db.prepare('SELECT idx, content, page FROM chunks WHERE doc_id = ? ORDER BY idx').all(doc.id);
    if (!rows.length) continue;
    totalChunks += rows.length;
    let selected = rows;
    const totalLen = rows.reduce((sum, r) => sum + r.content.length, 0);
    if (totalLen > perDoc) {
      selected = null;
      for (let take = rows.length - 1; take >= 2; take--) {
        const picked = [];
        for (let i = 0; i < take; i++) {
          const j = Math.round((i * (rows.length - 1)) / (take - 1));
          if (!picked.length || picked[picked.length - 1].idx !== rows[j].idx) picked.push(rows[j]);
        }
        const len = picked.reduce((sum, r) => sum + r.content.length, 0);
        if (len <= perDoc) { selected = picked; break; }
      }
      if (!selected) {
        selected = [rows[0], rows[rows.length - 1]].filter((r, i, arr) => arr.findIndex((x) => x.idx === r.idx) === i);
      }
    }
    includedChunks += selected.length;
    let current = '';
    let prevIdx = null;
    let firstIdx = null;
    let firstPage = null;
    const flush = () => {
      if (current.trim()) sources.push({ docName: doc.name, content: current.trim(), score: 1, docId: doc.id, idx: firstIdx, page: firstPage });
      current = '';
      firstIdx = null;
      firstPage = null;
    };
    for (const row of selected) {
      if (prevIdx !== null && row.idx !== prevIdx + 1) {
        current += '\n\n[… بخش‌هایی از این سند به دلیل محدودیت طول حذف شده است …]\n\n';
      }
      const piece = row.content.trim();
      prevIdx = row.idx;
      if (!piece) continue;
      if (current && current.length + piece.length + 2 > 4200) flush();
      if (firstIdx === null) { firstIdx = row.idx; firstPage = row.page ?? null; }
      current += (current ? '\n\n' : '') + piece;
    }
    flush();
  }
  if (!sources.length) return null;
  return {
    sources,
    names: docs.map((d) => d.name),
    totalChunks,
    includedChunks,
    truncated: includedChunks < totalChunks,
  };
}

function messageImageNames(convId) {
  const names = [];
  for (const r of db.prepare('SELECT images FROM messages WHERE conv_id = ? AND images IS NOT NULL').all(convId)) {
    try { names.push(...JSON.parse(r.images)); } catch {}
  }
  return names;
}

function unlinkImages(names) {
  for (const n of names) {
    if (/^msg-[\w-]+\.(png|jpg|jpeg|webp)$/.test(n)) fs.promises.unlink(path.join(UPLOADS_DIR, n)).catch(() => {});
  }
}

function deleteConversation(id) {
  unlinkImages(messageImageNames(id));
  db.prepare('DELETE FROM conversations WHERE id = ?').run(id);
}

function validModelName(n) {
  return validChatRef(n);
}

function validMmprojName(n) {
  return validMmprojRef(n);
}

const PICK_PRELUDE = `[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
Add-Type @"
using System;
using System.Runtime.InteropServices;
public static class GapYarWindow {
  public delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumProc cb, IntPtr lp);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int n);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
  public static IntPtr FindDialog(uint pid, IntPtr skip) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      uint p;
      GetWindowThreadProcessId(h, out p);
      if (p == pid && h != skip && IsWindowVisible(h)) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
$owner = New-Object System.Windows.Forms.Form
$owner.Text = 'GapYar'
$owner.TopMost = $true
$owner.ShowInTaskbar = $false
$owner.FormBorderStyle = 'None'
$owner.Opacity = 0.01
$owner.Size = New-Object System.Drawing.Size(1, 1)
$owner.StartPosition = 'Manual'
$owner.Location = New-Object System.Drawing.Point(0, 0)
$owner.Show()
$owner.Activate()
$global:gapSkip = $owner.Handle
$global:gapPid = [uint32]$PID
$global:gapTimer = New-Object System.Windows.Forms.Timer
$global:gapTimer.Interval = 200
$global:gapTimer.Add_Tick({
  param($sender, $eventArgs)
  $h = [GapYarWindow]::FindDialog($global:gapPid, $global:gapSkip)
  if ($h -ne [IntPtr]::Zero) {
    [GapYarWindow]::SetWindowPos($h, [IntPtr](-1), 0, 0, 0, 0, 0x43) | Out-Null
    [GapYarWindow]::ShowWindow($h, 9) | Out-Null
    [GapYarWindow]::BringWindowToTop($h) | Out-Null
    [GapYarWindow]::SetForegroundWindow($h) | Out-Null
    $sender.Stop()
  }
})
`;

const PICK_FILE_SCRIPT = PICK_PRELUDE + `$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Title = 'انتخاب فایل مدل GGUF'
$d.Filter = 'مدل GGUF (*.gguf)|*.gguf'
$d.CheckFileExists = $true
$d.Multiselect = $false
$global:gapTimer.Start()
if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.FileName) }
$global:gapTimer.Stop()
$owner.Close()`;

function pickFolderScript(description) {
  const safe = String(description || 'انتخاب پوشه').replace(/'/g, "''");
  return PICK_PRELUDE + `$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = '${safe}'
$d.ShowNewFolderButton = $false
$global:gapTimer.Start()
if ($d.ShowDialog($owner) -eq [System.Windows.Forms.DialogResult]::OK) { [Console]::Out.Write($d.SelectedPath) }
$global:gapTimer.Stop()
$owner.Close()`;
}

function pickNativePath(kind, description) {
  const script = kind === 'folder' ? pickFolderScript(description) : PICK_FILE_SCRIPT;
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-STA', '-Command', script], {
      encoding: 'utf8', timeout: 240000, windowsHide: true, maxBuffer: 1024 * 1024,
    }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).slice(0, 300)));
      else resolve(String(stdout || '').trim());
    });
  });
}

// ---- document ingestion queue ----
// One document at a time so a bulk folder import does not flood the embedding
// server (and keeps progress reporting meaningful). User-triggered jobs
// (single upload / retry) jump ahead of queued bulk folder imports.
const ingestQueue = [];
let ingestRunning = false;
let ingestCurrent = null;

function enqueueIngest(docId, filePath, name, ext, opts = {}) {
  const job = {
    docId, filePath, name, ext,
    userId: opts.userId || null,
    priority: opts.priority === 'high' ? 'high' : 'bulk',
    cancelled: false,
  };
  if (job.priority === 'high') {
    const idx = ingestQueue.findIndex((j) => j.priority !== 'high');
    if (idx === -1) ingestQueue.push(job); else ingestQueue.splice(idx, 0, job);
  } else {
    ingestQueue.push(job);
  }
  runIngestQueue();
}

function markDocumentCancelled(docId) {
  db.prepare('DELETE FROM chunks WHERE doc_id = ?').run(docId);
  db.prepare("UPDATE documents SET status = 'cancelled', error = NULL, chunks = 0, progress = 0, stage = NULL WHERE id = ?").run(docId);
  invalidateVectorCache();
}

// Remove a document from the pending queue, or flag the running job to stop
// before its next embedding batch.
function stopIngestJob(docId) {
  const qi = ingestQueue.findIndex((j) => j.docId === docId);
  if (qi !== -1) { ingestQueue.splice(qi, 1); return 'queued'; }
  if (ingestCurrent && ingestCurrent.docId === docId) { ingestCurrent.cancelled = true; return 'running'; }
  return 'none';
}

async function runIngestQueue() {
  if (ingestRunning) return;
  ingestRunning = true;
  try {
    while (ingestQueue.length) {
      const job = ingestQueue.shift();
      ingestCurrent = job;
      if (job.cancelled) { ingestCurrent = null; continue; }
      const exists = db.prepare('SELECT 1 AS x FROM documents WHERE id = ?').get(job.docId);
      if (!exists) { ingestCurrent = null; continue; }
      try {
        db.prepare("UPDATE documents SET progress = 1, stage = 'آماده‌سازی' WHERE id = ? AND status = 'processing'").run(job.docId);
        await waitForEmbed(() => job.cancelled);
        const stillThere = db.prepare('SELECT 1 AS x FROM documents WHERE id = ?').get(job.docId);
        if (job.cancelled || !stillThere) {
          if (stillThere) markDocumentCancelled(job.docId);
        } else {
          await ingestDocument(job.docId, job.filePath, job.name, job.ext, { shouldCancel: () => job.cancelled });
        }
      } catch (err) {
        if (job.cancelled) markDocumentCancelled(job.docId);
        else {
          db.prepare("UPDATE documents SET status = 'error', error = ?, stage = NULL WHERE id = ?")
            .run(String(err.message || err).slice(0, 500), job.docId);
        }
      }
      ingestCurrent = null;
    }
  } finally {
    ingestRunning = false;
    ingestCurrent = null;
  }
}

// ---- folder scan jobs ----
// Scanning runs in the background so the client can poll live progress and
// cancel it; results are kept briefly for the follow-up poll.
const SCAN_MAX_FILES = 2000;
const scanJobs = new Map();

function pruneScanJobs() {
  const now = Date.now();
  for (const [id, job] of scanJobs) {
    const age = now - job.startedAt;
    if (job.status === 'running' ? age > 30 * 60 * 1000 : age > 15 * 60 * 1000) scanJobs.delete(id);
  }
}

function hashFile(fp) {
  return new Promise((resolve, reject) => {
    const h = createHash('sha256');
    const stream = fs.createReadStream(fp);
    stream.on('error', reject);
    stream.on('data', (chunk) => h.update(chunk));
    stream.on('end', () => resolve(h.digest('hex')));
  });
}

// Remove a document and everything that references it (chunks, project and
// conversation links, translation job, stored copy). Used by the delete route
// and when a duplicate replaces an older copy.
function deleteDocumentRecord(doc) {
  stopIngestJob(doc.id);
  const job = translationJobs.get(doc.id);
  if (job) {
    if (job.status === 'running') job.status = 'cancelled';
    if (job.file) fs.promises.unlink(job.file).catch(() => {});
  }
  translationJobs.delete(doc.id);
  db.prepare('DELETE FROM chunks WHERE doc_id = ?').run(doc.id);
  db.prepare('DELETE FROM conversation_documents WHERE doc_id = ?').run(doc.id);
  db.prepare('DELETE FROM project_documents WHERE doc_id = ?').run(doc.id);
  db.prepare('DELETE FROM documents WHERE id = ?').run(doc.id);
  fs.promises.unlink(path.join(UPLOADS_DIR, `${doc.id}.${doc.ext}`)).catch(() => {});
  invalidateVectorCache();
}

function isUnder(parent, child) {
  const rel = path.relative(parent, child);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function validAgentId(id) {
  return typeof id === 'string' && /^[\w-]{1,64}$/.test(id) && Boolean(db.prepare('SELECT id FROM agents WHERE id = ?').get(id));
}

const THINKING_LEVELS = ['off', 'low', 'medium', 'high'];
function validThinking(v) {
  return typeof v === 'string' && THINKING_LEVELS.includes(v);
}

function cleanAgentFields(b, partial) {
  const out = {};
  if (!partial || b.name !== undefined) {
    const name = String(b.name ?? '').trim();
    if (name.length < 1 || name.length > 60) return { error: 'نام دستیار نباید خالی یا بیش از ۶۰ نویسه باشد' };
    out.name = name;
  }
  if (!partial || b.emoji !== undefined) {
    const emoji = String(b.emoji ?? '✨').trim().slice(0, 8);
    out.emoji = emoji || '✨';
  }
  if (!partial || b.description !== undefined) {
    out.description = String(b.description ?? '').trim().slice(0, 200);
  }
  if (!partial || b.prompt !== undefined) {
    const prompt = String(b.prompt ?? '').trim();
    if (prompt.length < 1 || prompt.length > 8000) return { error: 'دستورالعمل نباید خالی یا بیش از حد مجاز باشد' };
    out.prompt = prompt;
  }
  if (!partial || b.temperature !== undefined) {
    if (b.temperature === null || b.temperature === '') out.temperature = null;
    else if (typeof b.temperature === 'number' && b.temperature >= 0 && b.temperature <= 2) out.temperature = b.temperature;
    else return { error: 'دما باید بین ۰ و ۲ یا خالی باشد' };
  }
  if (!partial || b.model !== undefined) {
    if (b.model === null || b.model === '') out.model = null;
    else if (validModelName(String(b.model))) out.model = String(b.model);
    else return { error: 'مدل پیش‌فرض دستیار معتبر نیست' };
  }
  if (!partial || b.mmproj !== undefined) {
    if (b.mmproj === null || b.mmproj === '') out.mmproj = '';
    else if (validMmprojName(String(b.mmproj))) out.mmproj = String(b.mmproj);
    else return { error: 'فایل mmproj دستیار معتبر نیست' };
  }
  return out;
}

const CURATED_MODELS = [
  { rank: 0, role: 'شروع سریع', note: 'بارگذاری سریع برای شروع · برای نگارش نهایی مدل بزرگ‌تر را انتخاب کنید', match: /^gemma-3-1b-it.*\.gguf$/i },
  { rank: 1, role: 'نویسندهٔ اصلی', note: 'بهترین کیفیت نگارش فارسی · GPU ۱۲GB یا CPU', match: /^Qwen3\.8-14B-Instruct-Turbo.*\.gguf$/i },
  { rank: 2, role: 'سریع و سبک', note: 'برای GPU ۸GB یا CPU · نگارش، خلاصه و تحلیل', match: /^Qwen3-8B-Q4_K_M\.gguf$/i },
  { rank: 3, role: 'ترجمهٔ تخصصی', note: 'ترجمهٔ متن و سند · سبک و سریع', match: /^Index-Translate-2B.*\.gguf$/i },
];

function curatedInfo(name) {
  return CURATED_MODELS.find((m) => m.match.test(name)) || null;
}

async function handleChat(req, res, body, user) {
  const { conversationId, message, useRag, images, editMessageId: editRaw, project_id: chatProjectId } = JSON.parse(body.toString('utf8'));
  if (!conversationId || typeof message !== 'string' || !message.trim()) {
    return json(res, 400, { error: 'درخواست نامعتبر است' });
  }
  const conv = ownedConv(conversationId, user.id);
  if (!conv) return json(res, 404, { error: 'گفتگو یافت نشد' });
  if (activeConversations.has(conversationId)) return json(res, 409, { error: 'تا پایان پاسخ فعلی صبر کنید' });

  let editMessageId = null;
  let editImages = [];
  if (editRaw !== undefined && editRaw !== null) {
    editMessageId = Number(editRaw);
    if (!Number.isInteger(editMessageId) || editMessageId <= 0) return json(res, 400, { error: 'پیام ویرایش نامعتبر است' });
    const target = db.prepare('SELECT id, role, images FROM messages WHERE id = ? AND conv_id = ?').get(editMessageId, conversationId);
    if (!target) return json(res, 404, { error: 'پیام ویرایش یافت نشد' });
    if (target.role !== 'user') return json(res, 400, { error: 'فقط پیام‌های ارسالی قابل ویرایش هستند' });
    try { editImages = target.images ? JSON.parse(target.images) : []; } catch {}
  }

  const active = status();
  const targetModel = active.chatModel || loadConfig().chatModel;
  const targetMmproj = active.mmproj || '';
  const thinking = conv.thinking || 'off';
  const agent = conv.agent_id ? db.prepare('SELECT prompt, temperature FROM agents WHERE id = ?').get(conv.agent_id) : null;
  const newImages = Array.isArray(images) ? images : [];
  const wantVision = editMessageId ? editImages.length > 0 : newImages.length > 0;
  const activeProviderIsLocal = (getActiveProvider().type || 'local') === 'local';
  if (wantVision && activeProviderIsLocal && !targetMmproj) {
    return json(res, 400, { error: 'این مدل محلی تصویر را پشتیبانی نمی‌کند. یک فایل mmproj متناسب انتخاب کنید یا از ارائه‌دهندهٔ ابری/شبکه‌ای با قابلیت بینایی استفاده کنید.' });
  }

  const needSwap = !isChatModelLoaded(targetModel, targetMmproj);
  if (needSwap && activeChats > 0) return json(res, 409, { error: 'تا پایان پاسخ فعلی صبر کنید' });

  activeConversations.add(conversationId);
  try {
    return await streamChat(res, {
      conversationId, message, useRag, images: editMessageId ? [] : newImages, editMessageId,
      conv, targetModel, targetMmproj, thinking, agent, wantVision, needSwap,
      chatProjectId,
    });
  } finally {
    activeConversations.delete(conversationId);
  }
}

async function streamChat(res, { conversationId, message, useRag, images, editMessageId = null, conv, targetModel, targetMmproj, thinking, agent, wantVision, needSwap, chatProjectId = null }) {
  const imageNames = [];
  if (Array.isArray(images) && images.length) {
    if (images.length > 3) return json(res, 400, { error: 'حداکثر ۳ تصویر در هر پیام' });
    for (const dataUrl of images) {
      const m = /^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
      if (!m) return json(res, 400, { error: 'فرمت تصویر نامعتبر است' });
      const buf = Buffer.from(m[2], 'base64');
      if (buf.length > 8 * 1024 * 1024) return json(res, 400, { error: 'حجم هر تصویر حداکثر ۸ مگابایت' });
      const name = `msg-${randomUUID()}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
      await fsp.writeFile(path.join(UPLOADS_DIR, name), buf);
      imageNames.push(name);
    }
  }

  activeChats++;
  touchChatActivity();
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });
  const abort = new AbortController();
  let clientGone = false;
  res.on('close', () => {
    if (!res.writableEnded) { clientGone = true; abort.abort(); }
  });
  const send = (event, data) => { if (!clientGone) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };

  try {
    send('model', { model: targetModel || loadConfig().chatModel, mmproj: targetMmproj, loading: needSwap });
    await ensureChatModel(targetModel, targetMmproj);
    if (clientGone) return;

    const now = Date.now();
    if (editMessageId) {
      send('user', { messageId: editMessageId });
      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, conversationId);
    } else {
      const savedUserMessage = db.prepare('INSERT INTO messages (conv_id, role, content, images, created_at) VALUES (?, ?, ?, ?, ?)')
        .run(conversationId, 'user', message, imageNames.length ? JSON.stringify(imageNames) : null, now);
      send('user', { messageId: Number(savedUserMessage.lastInsertRowid) });
      if (conv.title === 'گفتگوی جدید') {
        db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(message.trim().slice(0, 45), conversationId);
      }
      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(now, conversationId);
    }

    let sources = [];
    let docContext = null;
    const fileRef = FILE_REF_RE.test(message);
    let docWide = false;
    let docIds = attachedDocIds(conversationId);
    if (chatProjectId) {
      const access = canReadProject(chatProjectId, conv.user_id);
      if (access) {
        docIds = db.prepare('SELECT doc_id FROM project_documents WHERE project_id = ?').all(chatProjectId).map((r) => r.doc_id);
      }
    }
    if (docIds.length) {
      docWide = documentWideIntent(message);
      if (useRag && status().embedReady) {
        try { sources = await search(message, docIds); } catch (err) { console.error('search failed:', err.message); }
      }
      if (fileRef || (useRag && (docWide || !sources.length))) {
        const cfg = loadConfig();
        const ctxSize = Number(cfg.contextSize) || 8192;
        const outTokens = Number(cfg.maxTokens) || 2048;
        const budget = Math.max(4000, Math.min(30000, Math.floor((ctxSize - outTokens - 1500) * 2.3)));
        const fullDoc = buildDocumentSources(docIds, budget);
        if (fullDoc) {
          sources = fullDoc.sources;
          docContext = fullDoc;
        }
      }
    }
    if (fileRef && !docIds.length) {
      send('error', { error: 'هیچ سندی به این گفتگو پیوست نشده است. در تب «اسناد» کنار فایل تیک بزنید تا متن آن در اختیار مدل قرار گیرد.' });
      return;
    }
    if (fileRef && !sources.length) {
      send('error', { error: 'سند پیوست هنوز آماده نیست یا پردازش آن خطا داشته است. وضعیت آن را در تب «اسناد» ببینید و پس از «آماده» شدن دوباره بفرستید.' });
      return;
    }
    let history = db.prepare('SELECT role, content, images FROM messages WHERE conv_id = ? ORDER BY id').all(conversationId);
    if (docContext && (docWide || fileRef)) history = history.slice(-1);
    else if (docContext) history = history.filter((m) => !(m.role === 'assistant' && REFUSAL_RE.test(m.content)));
    const memProject = chatProjectId || conv.project_id || null;
    captureFromMessage({ userId: conv.user_id, projectId: memProject, conversationId, message });
    const memories = listMemories(conv.user_id, memProject, 40);
    const msgs = buildMessages(history, sources, agent, docContext, memories);
    send('sources', publicSources(sources));

    let full = '';
    let reasoning = '';
    let reasoningSeen = false;
    let usage = null;
    const genOpts = { signal: abort.signal, thinking };
    if (agent && agent.temperature != null) genOpts.temperature = agent.temperature;

    const cfgTools = loadConfig();
    const toolsOn = cfgTools.toolsEnabled !== false;
    const maxRounds = Math.max(0, Math.min(6, Number(cfgTools.toolMaxRounds ?? 2)));
    const runner = createToolRunner({ docIds, userId: conv.user_id });
    let convo = msgs;
    if (toolsOn) {
      convo = msgs.slice();
      convo[0] = { role: 'system', content: String(convo[0].content || '') + buildToolPrompt() };
    }

    for (let round = 0; ; round++) {
      const filter = new ToolCallFilter((t) => {
        full += t;
        send('token', { delta: t });
      });
      for await (const part of chatStream(convo, genOpts)) {
        if (part.type === 'usage') {
          const u = part.usage || {};
          usage = {
            prompt_tokens: Number(u.prompt_tokens || 0),
            completion_tokens: Number(u.completion_tokens || 0),
            total_tokens: Number(u.total_tokens || 0),
          };
          if (!usage.total_tokens) usage.total_tokens = usage.prompt_tokens + usage.completion_tokens;
          send('usage', { ...usage, context: loadConfig().contextSize });
          continue;
        }
        if (part.type === 'reasoning') {
          reasoningSeen = true;
          reasoning += part.text;
          send('thinking', { delta: part.text });
          continue;
        }
        filter.push(part.text);
      }
      filter.flush();
      const calls = (toolsOn ? filter.calls : []).map(parseToolCall).filter(Boolean);
      if (!calls.length || round >= maxRounds) break;
      const call = calls[0];
      send('tool', { name: call.name, arguments: call.arguments, round: round + 1 });
      const outcome = await runner.execute(call.name, call.arguments);
      send('tool_result', { name: call.name, ok: outcome.ok, round: round + 1 });
      convo = convo.concat([
        { role: 'assistant', content: filter.full },
        { role: 'user', content: toolResultMessage(call, outcome) },
      ]);
    }

    if (!full && reasoningSeen && !abort.signal.aborted) {
      send('error', { error: 'مدل فقط مرحلهٔ تفکر را تولید کرد و به پاسخ نهایی نرسید؛ سطح تفکر را کمتر کنید یا سقف توکن پاسخ را در تنظیمات افزایش دهید.' });
    }

    let messageId = null;
    if (full) {
      const result = db.prepare('INSERT INTO messages (conv_id, role, content, reasoning, sources, prompt_tokens, completion_tokens, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(conversationId, 'assistant', full, reasoning || null, sources.length ? JSON.stringify(publicSources(sources)) : null, usage ? usage.prompt_tokens : null, usage ? usage.completion_tokens : null, Date.now());
      messageId = Number(result.lastInsertRowid);
      db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(Date.now(), conversationId);
    }
    send('done', { messageId, usage });
  } catch (err) {
    send('error', { error: String(err.message || err) });
  } finally {
    activeChats--;
    if (!clientGone) res.end();
  }
}

function translationSystemPrompt(target) {
  return target === 'en'
    ? 'You are a precise technical translator. Translate the user text into fluent English. Preserve numbers, units, part numbers, names and technical terms. Output only the translation, without explanations.'
    : 'تو یک مترجم فنی دقیق هستی. متن کاربر را کامل و روان به فارسی ترجمه کن؛ اعداد، واحدها، شماره قطعات، نام‌ها و اصطلاحات فنی را حفظ کن. فقط ترجمه را برگردان و توضیح اضافه نده.';
}

async function translateChunk(text, target) {
  const maxTokens = Math.min(4096, Math.max(512, Math.ceil(text.length / 1.5)));
  const messages = [
    { role: 'system', content: translationSystemPrompt(target) },
    { role: 'user', content: text },
  ];
  let out = '';
  for await (const part of chatStream(messages, { temperature: 0.2, maxTokens, thinking: 'off' })) {
    if (part.type === 'token') out += part.text;
  }
  return out.trim();
}

async function runDocumentTranslation(doc, target, job) {
  activeChats++;
  try {
    touchChatActivity();
    const st = status();
    if (!st.chatReady) await ensureChatModel(st.chatModel, st.mmproj || '');
    const rows = db.prepare('SELECT idx, content FROM chunks WHERE doc_id = ? ORDER BY idx').all(doc.id);
    if (!rows.length) throw new Error('چانکی برای ترجمه یافت نشد');
    job.total = rows.length;
    const parts = [];
    for (let i = 0; i < rows.length; i++) {
      if (job.status !== 'running') break;
      const translated = await translateChunk(rows[i].content, target);
      if (!translated) throw new Error(`پاسخ خالی از مدل برای بخش ${i + 1}`);
      parts.push(translated);
      job.done = i + 1;
    }
    if (job.status !== 'running') return;
    const base = doc.name.replace(/\.[^.]+$/, '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'document';
    const file = path.join(exportsDir(), `${base}-translation-${new Date().toISOString().slice(0, 10)}.txt`);
    const header = target === 'en' ? `Translation of ${doc.name}` : `ترجمهٔ ${doc.name}`;
    await fsp.writeFile(file, '\uFEFF' + header + '\n\n' + parts.join('\n\n---\n\n'), 'utf8');
    job.file = file;
    job.status = 'done';
    job.finishedAt = Date.now();
  } catch (err) {
    job.status = 'error';
    job.error = String(err.message || err).slice(0, 500);
    console.error('translation failed:', job.error);
  } finally {
    activeChats--;
  }
}

function safeSettings(user) {
  const c = loadConfig();
  const st = status();
  const out = {
    backend: c.backend, gpuLayers: c.gpuLayers, temperature: c.temperature,
    backendActive: st.backend, backendDir: st.backendDir, gpuBuild: st.gpuBuild, gpuName: st.gpuName, gpuNote: st.gpuNote,
    maxTokens: c.maxTokens, contextSize: c.contextSize, chatIdleMinutes: c.chatIdleMinutes, threads: c.threads,
    chatPort: c.chatPort, embedPort: c.embedPort, rerankPort: c.rerankPort,
    rerankReady: st.rerankReady, rerankModel: c.rerankModel, rerankEnabled: c.rerankEnabled,
    toolsEnabled: c.toolsEnabled !== false, toolMaxRounds: Number(c.toolMaxRounds ?? 2),
    retentionDays: c.retentionDays, maxDocChunks: c.maxDocChunks,
    maxExtractChars: c.maxExtractChars, maxUploadMb: c.maxUploadMb ?? 200,
    usersCanScanFolders: c.usersCanScanFolders === true, exportDir: c.exportDir,
    chatModel: c.chatModel, mmproj: c.mmproj, embedModel: c.embedModel, extraModelDirs: c.extraModelDirs || [],
    whisperModel: c.whisperModel, whisperLang: c.whisperLang, whisperPort: c.whisperPort, whisperThreads: c.whisperThreads,
    dataRoot: DATA_ROOT, appRoot: APP_ROOT,
  };
  if (user.role === 'admin') { out.apiKey = c.apiKey; out.host = c.host; out.port = c.port; }
  return out;
}

const SETTING_RULES = {
  backend: (v) => ['auto', 'cpu', 'gpu', 'cuda', 'vulkan'].includes(v) ? v : null,
  toolsEnabled: (v) => typeof v === 'boolean' ? v : null,
  toolMaxRounds: (v) => Number.isInteger(v) && v >= 0 && v <= 6 ? v : null,
  gpuLayers: (v) => Number.isInteger(v) && v >= 0 && v <= 999 ? v : null,
  temperature: (v) => typeof v === 'number' && v >= 0 && v <= 2 ? v : null,
  maxTokens: (v) => Number.isInteger(v) && v >= 64 && v <= 32768 ? v : null,
  contextSize: (v) => Number.isInteger(v) && v >= 512 && v <= 131072 ? v : null,
  chatIdleMinutes: (v) => Number.isInteger(v) && v >= 0 && v <= 1440 ? v : null,
  threads: (v) => Number.isInteger(v) && v >= 1 && v <= 64 ? v : null,
  chatPort: (v) => Number.isInteger(v) && v >= 1024 && v <= 65535 ? v : null,
  embedPort: (v) => Number.isInteger(v) && v >= 1024 && v <= 65535 ? v : null,
  rerankPort: (v) => Number.isInteger(v) && v >= 1024 && v <= 65535 ? v : null,
  rerankEnabled: (v) => typeof v === 'boolean' ? v : null,
  retentionDays: (v) => Number.isInteger(v) && v >= 0 && v <= 3650 ? v : null,
  maxDocChunks: (v) => Number.isInteger(v) && v >= 10 && v <= 5000 ? v : null,
  maxExtractChars: (v) => Number.isInteger(v) && v >= 1000 && v <= 50000000 ? v : null,
  maxUploadMb: (v) => Number.isInteger(v) && v >= 10 && v <= 2000 ? v : null,
  usersCanScanFolders: (v) => typeof v === 'boolean' ? v : null,
  apiKey: (v) => typeof v === 'string' && v.length <= 200 ? v : null,
  exportDir: (v) => typeof v === 'string' && v.length > 0 && v.length <= 300 && !v.includes('..') ? v : null,
  host: (v) => typeof v === 'string' && /^[\w.:-]{1,100}$/.test(v) ? v : null,
  port: (v) => Number.isInteger(v) && v >= 1024 && v <= 65535 ? v : null,
  whisperModel: (v) => typeof v === 'string' && path.basename(v) === v && v.toLowerCase().endsWith('.bin') ? v : null,
  whisperLang: (v) => typeof v === 'string' && /^[a-z]{2,8}$/i.test(v) ? v : null,
  whisperPort: (v) => Number.isInteger(v) && v >= 1024 && v <= 65535 ? v : null,
  whisperThreads: (v) => Number.isInteger(v) && v >= 1 && v <= 64 ? v : null,
  extraModelDirs: (v) => Array.isArray(v) && v.length <= 10
    && v.every((d) => typeof d === 'string' && d.trim() && d.trim().length <= 300 && path.isAbsolute(d.trim()))
    ? [...new Set(v.map((d) => path.resolve(d.trim())))] : null,
};
const LLAMA_KEYS = ['backend', 'gpuLayers', 'contextSize', 'threads', 'apiKey', 'chatPort', 'embedPort'];
const RERANK_KEYS = ['rerankPort', 'rerankEnabled'];
const WHISPER_KEYS = ['whisperModel', 'whisperLang', 'whisperPort', 'whisperThreads'];

function dirSize(dir) {
  let total = 0;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return 0; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    try {
      if (e.isDirectory()) total += dirSize(full);
      else total += fs.statSync(full).size;
    } catch {}
  }
  return total;
}

function fileSize(p) {
  try { return fs.statSync(p).size; } catch { return 0; }
}

function runRetention() {
  const days = loadConfig().retentionDays;
  if (!days || days <= 0) return 0;
  const cutoff = Date.now() - days * 86400000;
  const old = db.prepare('SELECT id FROM conversations WHERE updated_at < ?').all(cutoff);
  for (const r of old) deleteConversation(r.id);
  return old.length;
}

function cleanupStorage() {
  const referenced = new Set();
  for (const r of db.prepare('SELECT images FROM messages WHERE images IS NOT NULL').all()) {
    try { for (const n of JSON.parse(r.images)) referenced.add(n); } catch {}
  }
  for (const d of db.prepare('SELECT id, ext FROM documents').all()) referenced.add(`${d.id}.${d.ext}`);
  let removed = 0;
  try {
    for (const f of fs.readdirSync(UPLOADS_DIR)) {
      if (referenced.has(f)) continue;
      try {
        const fp = path.join(UPLOADS_DIR, f);
        if (fs.statSync(fp).isFile()) { fs.unlinkSync(fp); removed++; }
      } catch {}
    }
  } catch {}
  cleanSessions();
  const pruned = runRetention();
  try { db.exec('VACUUM'); } catch (err) { console.error('vacuum:', err.message); }
  invalidateVectorCache();
  return { removedFiles: removed, prunedConversations: pruned };
}

function deleteUserCascade(id) {
  const convs = db.prepare('SELECT id FROM conversations WHERE user_id = ?').all(id);
  for (const c of convs) unlinkImages(messageImageNames(c.id));
  db.prepare('DELETE FROM conversations WHERE user_id = ?').run(id);
  for (const d of db.prepare('SELECT id FROM documents WHERE user_id = ?').all(id)) {
    const job = translationJobs.get(d.id);
    if (job && job.file) fs.promises.unlink(job.file).catch(() => {});
    translationJobs.delete(d.id);
  }
  db.prepare('DELETE FROM documents WHERE user_id = ?').run(id);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
  db.prepare('DELETE FROM users WHERE id = ?').run(id);
  invalidateVectorCache();
}

async function handleAuth(req, res, p) {
  if (p === '/api/auth/me' && req.method === 'GET') {
    const user = sessionUser(parseCookie(req));
    return json(res, 200, { user: user || null, needsSetup: userCount() === 0 });
  }
  if (p === '/api/auth/setup' && req.method === 'POST') {
    if (userCount() > 0) return json(res, 409, { error: 'راه‌اندازی قبلاً انجام شده است' });
    const { username, password } = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const u = String(username || '').trim();
    if (!/^[\w.@-]{3,40}$/.test(u)) return json(res, 400, { error: 'نام کاربری باید ۳ تا ۴۰ نویسهٔ معتبر باشد' });
    if (typeof password !== 'string' || password.length < 6) return json(res, 400, { error: 'گذرواژه باید حداقل ۶ نویسه باشد' });
    const id = createUser(u, password, 'admin');
    claimOrphanedData(id);
    const token = createSession(id);
    res.setHeader('Set-Cookie', sessionCookie(token));
    return json(res, 201, { user: getUser(id) });
  }
  if (p === '/api/auth/login' && req.method === 'POST') {
    const { username, password } = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const key = `${req.socket.remoteAddress}:${String(username || '').toLowerCase()}`;
    if (!loginAllowed(key)) return json(res, 429, { error: 'تلاش‌های ناموفق زیاد؛ یک دقیقه صبر کنید' });
    const user = findUser(String(username || '').trim());
    if (!user || !verifyPassword(String(password || ''), user.pass_hash)) {
      recordFailure(key);
      return json(res, 401, { error: 'نام کاربری یا گذرواژه نادرست است' });
    }
    if (user.disabled) return json(res, 403, { error: 'این حساب توسط مدیر غیرفعال شده است' });
    const token = createSession(user.id);
    res.setHeader('Set-Cookie', sessionCookie(token));
    return json(res, 200, { user: getUser(user.id) });
  }
  if (p === '/api/auth/logout' && req.method === 'POST') {
    destroySession(parseCookie(req));
    res.setHeader('Set-Cookie', sessionCookie('', true));
    return json(res, 200, { ok: true });
  }
  return json(res, 404, { error: 'not found' });
}

// Files the browser needs that do not live in public/: pdf.js — taken from the
// pdf-parse dependency so viewer and ingestion always run the same build — and
// the shared docsplit helpers, which the viewer imports so a citation is found
// with exactly the code that located it during ingestion.
const VENDOR_FILES = {
  // pdf.js comes from the pdf-parse dependency; the version must match its
  // default (`version: 'v1.10.100'` in lib/pdf-parse.js) or browser text items
  // would not line up with the text extracted during ingestion.
  '/vendor/pdfjs/pdf.js': path.join(APP_ROOT, 'server', 'node_modules', 'pdf-parse', 'lib', 'pdf.js', 'v1.10.100', 'build', 'pdf.js'),
  '/vendor/pdfjs/pdf.worker.js': path.join(APP_ROOT, 'server', 'node_modules', 'pdf-parse', 'lib', 'pdf.js', 'v1.10.100', 'build', 'pdf.worker.js'),
  '/vendor/shared/docsplit.js': path.join(APP_ROOT, 'server', 'docsplit.js'),
};

async function serveStatic(res, p) {
  const filePath = path.normalize(path.join(PUBLIC_DIR, p === '/' ? 'index.html' : p));
  const rel = path.relative(PUBLIC_DIR, filePath);
  if (rel.startsWith('..') || path.isAbsolute(rel)) { res.writeHead(403); return res.end(); }
  try {
    const data = await fsp.readFile(filePath);
    res.writeHead(200, { 'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream' });
    res.end(data);
  } catch {
    res.writeHead(404); res.end('not found');
  }
}

function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  try { return new URL(origin).host === req.headers.host; } catch { return false; }
}

async function route(req, res) {
  const url = new URL(req.url, `http://${currentHost}:${currentPort}`);
  const p = url.pathname;

  if (req.method !== 'GET' && req.method !== 'HEAD' && p.startsWith('/api/') && !sameOrigin(req)) {
    return json(res, 403, { error: 'درخواست از مبدأ نامعتبر رد شد' });
  }

  if (p === '/api/health' && req.method === 'GET') {
    const st = status();
    return json(res, 200, { ok: true, version: APP_INFO.version, provider: st.provider, chatReady: st.chatReady, embedReady: st.embedReady, rerankReady: st.rerankReady });
  }
  if (p.startsWith('/api/auth/')) return handleAuth(req, res, p);

  if (p === '/api/updates/check' && req.method === 'GET') {
    const { checkForUpdates } = await import('./updater.js');
    return json(res, 200, await checkForUpdates());
  }

  if (p === '/api/about' && req.method === 'GET') {
    return json(res, 200, {
      ...APP_INFO,
      credits: CREDITS,
      node: process.versions.node,
      platform: `${process.platform} ${process.arch}`,
    });
  }

  // Client-side helpers are served straight from the server tree so the browser
  // and the ingestion pipeline share one implementation (see server/docsplit.js).
  const vendorFile = VENDOR_FILES[p];
  if (vendorFile && req.method === 'GET') {
    try {
      const data = await fsp.readFile(vendorFile);
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'public, max-age=86400' });
      return res.end(data);
    } catch {
      res.writeHead(404); return res.end('not found');
    }
  }

  if (req.method === 'GET' && !p.startsWith('/api/') && !p.startsWith('/uploads/')) {
    return serveStatic(res, p);
  }

  const user = sessionUser(parseCookie(req));
  if (!user) return json(res, 401, { error: 'وارد نشده‌اید', needsSetup: userCount() === 0 });
  const isAdmin = user.role === 'admin';
  const adminOnly = () => { if (!isAdmin) { json(res, 403, { error: 'این عملیات مخصوص مدیر است' }); return false; } return true; };
  const canScanFolders = () => isAdmin || loadConfig().usersCanScanFolders === true;
  const scanFoldersOnly = () => {
    if (canScanFolders()) return true;
    json(res, 403, { error: 'اسکن پوشه فقط برای مدیر فعال است' });
    return false;
  };

  const uploadMatch = p.match(/^\/uploads\/(msg-[\w-]+\.(?:png|jpg|jpeg|webp))$/);
  if (uploadMatch && req.method === 'GET') {
    try {
      const data = await fsp.readFile(path.join(UPLOADS_DIR, uploadMatch[1]));
      const ext = path.extname(uploadMatch[1]).slice(1);
      res.writeHead(200, { 'Content-Type': `image/${ext === 'jpg' ? 'jpeg' : ext}` });
      res.end(data);
    } catch { res.writeHead(404); res.end(); }
    return;
  }

  if (p === '/api/status' && req.method === 'GET') {
    const docs = db.prepare("SELECT COUNT(*) AS n FROM documents WHERE status = 'ready' AND user_id = ?").get(user.id).n;
    return json(res, 200, { ...status(), ...whisperStatus(), documents: docs, contextSize: loadConfig().contextSize, user });
  }

  if (p === '/api/conversations' && req.method === 'GET') {
    const rows = db.prepare(`
      SELECT c.id, c.title, c.created_at, c.updated_at, c.model, c.mmproj, c.agent_id, c.thinking,
        (SELECT content FROM messages m WHERE m.conv_id = c.id ORDER BY m.id DESC LIMIT 1) AS preview
      FROM conversations c WHERE c.user_id = ? 
        AND (? IS NULL OR c.project_id = ?) ORDER BY c.updated_at DESC
    `).all(user.id, url.searchParams.get('project_id') || null, url.searchParams.get('project_id') || null);
    return json(res, 200, rows);
  }
  if (p === '/api/conversations' && req.method === 'POST') {
    const id = randomUUID();
    const now = Date.now();
    let b = {};
    const raw = (await readBody(req, 65536)).toString('utf8');
    if (raw.trim()) { try { b = JSON.parse(raw); } catch { return json(res, 400, { error: 'درخواست نامعتبر است' }); } }
    let model = null, mmprojOverride, agentId = null;
    const projectId = b.project_id || null;
    if (projectId) {
      const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(projectId, user.id);
      if (!proj) return json(res, 400, { error: 'پروژه برای این کاربر یافت نشد' });
    }
    if (b.agentId) {
      if (!validAgentId(String(b.agentId))) return json(res, 400, { error: 'دستیار انتخاب‌شده معتبر نیست' });
      agentId = String(b.agentId);
      const ag = db.prepare('SELECT model, mmproj FROM agents WHERE id = ?').get(agentId);
      if (ag && ag.model) { model = ag.model; if (ag.mmproj) mmprojOverride = ag.mmproj; }
    }
    if (b.model) {
      if (!validModelName(String(b.model))) return json(res, 400, { error: 'فایل مدل نامعتبر است' });
      model = String(b.model);
      mmprojOverride = undefined;
    }
    if (b.mmproj) { if (!validMmprojName(String(b.mmproj))) return json(res, 400, { error: 'فایل mmproj نامعتبر است' }); mmprojOverride = String(b.mmproj); }
    if (!model) model = loadConfig().chatModel || null;
    let mmproj;
    if (mmprojOverride !== undefined) mmproj = mmprojOverride;
    else {
      mmproj = mmprojForModel(model);
      if (!mmproj && !b.agentId && !b.model) mmproj = loadConfig().mmproj || '';
    }
    const thinking = b.thinking === undefined ? 'off' : b.thinking;
    db.prepare('INSERT INTO conversations (id, title, created_at, updated_at, user_id, model, mmproj, agent_id, thinking, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, 'گفتگوی جدید', now, now, user.id, model, mmproj, agentId, thinking, projectId);
    return json(res, 201, { id, title: 'گفتگوی جدید', model, mmproj, agent_id: agentId, thinking, project_id: projectId });
  }

  const convDocsMatch = p.match(/^\/api\/conversations\/([\w-]+)\/documents$/);
  if (convDocsMatch) {
    const id = convDocsMatch[1];
    if (!ownedConv(id, user.id)) return json(res, 404, { error: 'گفتگو یافت نشد' });
    if (req.method === 'GET') return json(res, 200, { attached: attachedDocIds(id) });
    if (req.method === 'POST') {
      const { docId, attached } = JSON.parse((await readBody(req, 65536)).toString('utf8'));
      const doc = db.prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?').get(String(docId), user.id);
      if (!doc) return json(res, 404, { error: 'سند یافت نشد' });
      if (attached) db.prepare('INSERT OR IGNORE INTO conversation_documents (conv_id, doc_id) VALUES (?, ?)').run(id, docId);
      else db.prepare('DELETE FROM conversation_documents WHERE conv_id = ? AND doc_id = ?').run(id, docId);
      return json(res, 200, { attached: attachedDocIds(id) });
    }
  }

  const exportMatch = p.match(/^\/api\/conversations\/([\w-]+)\/export$/);
  if (exportMatch && req.method === 'GET') {
    const id = exportMatch[1];
    const conv = ownedConv(id, user.id);
    if (!conv) return json(res, 404, { error: 'گفتگو یافت نشد' });
    const bookMode = url.searchParams.get('mode') === 'book';
    const allMessages = db.prepare('SELECT role, content, sources FROM messages WHERE conv_id = ? ORDER BY id').all(id);
    const messages = bookMode ? allMessages.filter((m) => m.role === 'assistant') : allMessages;
    const docs = db.prepare(`
      SELECT d.name FROM documents d
      JOIN conversation_documents cd ON cd.doc_id = d.id
      WHERE cd.conv_id = ? AND d.user_id = ?
      ORDER BY d.created_at
    `).all(id, user.id);
    const asPdf = url.searchParams.get('format') === 'pdf';
    const buffer = asPdf ? await conversationToPdf(conv.title, messages) : await conversationToDocx(conv.title, messages, docs);
    const safeTitle = conv.title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'conversation';
    const ext = asPdf ? 'pdf' : 'docx';
    const mime = asPdf ? 'application/pdf' : 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const fileName = `${safeTitle}${bookMode ? '-book' : ''}-${new Date().toISOString().slice(0, 10)}.${ext}`;
    try { await fsp.writeFile(path.join(exportsDir(), fileName), buffer); } catch (err) { console.error('export save:', err.message); }
    res.writeHead(200, {
      'Content-Type': mime,
      'Content-Disposition': `attachment; filename="export.${ext}"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
    return;
  }

  const convMatch = p.match(/^\/api\/conversations\/([\w-]+)$/);
  if (convMatch) {
    const id = convMatch[1];
    if (!ownedConv(id, user.id)) return json(res, 404, { error: 'گفتگو یافت نشد' });
    if (req.method === 'PATCH') {
      const b = JSON.parse((await readBody(req, 65536)).toString('utf8'));
      if (b.title !== undefined) {
        db.prepare('UPDATE conversations SET title = ? WHERE id = ?').run(String(b.title).slice(0, 80), id);
      }
      if (b.model !== undefined) {
        const m = b.model ? String(b.model) : null;
        if (m && !validModelName(m)) return json(res, 400, { error: 'فایل مدل نامعتبر است' });
        db.prepare('UPDATE conversations SET model = ? WHERE id = ?').run(m, id);
        if (b.mmproj === undefined) {
          db.prepare('UPDATE conversations SET mmproj = ? WHERE id = ?').run(m ? mmprojForModel(m) : '', id);
        }
      }
      if (b.mmproj !== undefined) {
        const mp = b.mmproj ? String(b.mmproj) : '';
        if (mp && !validMmprojName(mp)) return json(res, 400, { error: 'فایل mmproj نامعتبر است' });
        db.prepare('UPDATE conversations SET mmproj = ? WHERE id = ?').run(mp, id);
      }
      if (b.agentId !== undefined) {
        const agId = b.agentId ? String(b.agentId) : null;
        if (agId && !validAgentId(agId)) return json(res, 400, { error: 'دستیار انتخاب‌شده معتبر نیست' });
        db.prepare('UPDATE conversations SET agent_id = ? WHERE id = ?').run(agId, id);
        if (agId && b.model === undefined && b.mmproj === undefined) {
          const ag = db.prepare('SELECT model, mmproj FROM agents WHERE id = ?').get(agId);
          if (ag && ag.model) {
            const mmproj = ag.mmproj || mmprojForModel(ag.model);
            db.prepare('UPDATE conversations SET model = ?, mmproj = ? WHERE id = ?').run(ag.model, mmproj, id);
          }
        }
      }
      if (b.thinking !== undefined) {
        if (!validThinking(b.thinking)) return json(res, 400, { error: 'سطح تفکر نامعتبر است' });
        db.prepare('UPDATE conversations SET thinking = ? WHERE id = ?').run(b.thinking, id);
      }
      const updated = db.prepare('SELECT model, mmproj, agent_id, thinking FROM conversations WHERE id = ?').get(id);
      return json(res, 200, { ok: true, ...updated });
    }
    if (req.method === 'DELETE') {
      if (activeConversations.has(id)) return json(res, 409, { error: 'تا پایان پاسخ فعلی صبر کنید' });
      deleteConversation(id);
      return json(res, 200, { ok: true });
    }
  }

  const messageMatch = p.match(/^\/api\/conversations\/([\w-]+)\/messages\/(\d+)$/);
  if (messageMatch && (req.method === 'PATCH' || req.method === 'DELETE')) {
    const [, convId, messageId] = messageMatch;
    if (!ownedConv(convId, user.id)) return json(res, 404, { error: 'گفتگو یافت نشد' });
    if (activeConversations.has(convId)) return json(res, 409, { error: 'تا پایان پاسخ فعلی صبر کنید' });
    const message = db.prepare('SELECT role, images FROM messages WHERE id = ? AND conv_id = ?').get(messageId, convId);
    if (!message) return json(res, 404, { error: 'پیام یافت نشد' });
    if (req.method === 'PATCH') {
      if (message.role !== 'user') return json(res, 400, { error: 'فقط پیام‌های ارسالی قابل ویرایش هستند' });
      let body;
      try { body = JSON.parse((await readBody(req, 32 * 1024 * 1024)).toString('utf8')); }
      catch { return json(res, 400, { error: 'درخواست نامعتبر است' }); }
      if (typeof body?.content !== 'string' || !body.content.trim()) return json(res, 400, { error: 'متن پیام نباید خالی باشد' });
      if (activeConversations.has(convId)) return json(res, 409, { error: 'تا پایان پاسخ فعلی صبر کنید' });
      const result = db.prepare("UPDATE messages SET content = ? WHERE id = ? AND conv_id = ? AND role = 'user'").run(body.content.trim(), messageId, convId);
      if (!result.changes) return json(res, 404, { error: 'پیام یافت نشد' });
      if (body.truncateAfter === true) {
        const later = db.prepare('SELECT images FROM messages WHERE conv_id = ? AND id > ?').all(convId, Number(messageId));
        for (const row of later) {
          if (row.images) { try { unlinkImages(JSON.parse(row.images)); } catch {} }
        }
        db.prepare('DELETE FROM messages WHERE conv_id = ? AND id > ?').run(convId, Number(messageId));
      }
    } else {
      db.prepare('DELETE FROM messages WHERE id = ? AND conv_id = ?').run(messageId, convId);
      if (message.images) { try { unlinkImages(JSON.parse(message.images)); } catch {} }
    }
    db.prepare('UPDATE conversations SET updated_at = ? WHERE id = ?').run(Date.now(), convId);
    return json(res, 200, { ok: true });
  }

  const msgsMatch = p.match(/^\/api\/conversations\/([\w-]+)\/messages$/);
  if (msgsMatch && req.method === 'GET') {
    if (!ownedConv(msgsMatch[1], user.id)) return json(res, 404, { error: 'گفتگو یافت نشد' });
    const rows = db.prepare('SELECT id, role, content, reasoning, sources, images, prompt_tokens, completion_tokens, created_at FROM messages WHERE conv_id = ? ORDER BY id').all(msgsMatch[1]);
    return json(res, 200, rows.map((r) => ({
      ...r,
      sources: r.sources ? JSON.parse(r.sources) : null,
      images: r.images ? JSON.parse(r.images) : null,
    })));
  }

  if (p === '/api/chat' && req.method === 'POST') {
    return handleChat(req, res, await readBody(req, 32 * 1024 * 1024), user);
  }

  if (p === '/api/transcribe' && req.method === 'POST') {
    const body = await readBody(req, 25 * 1024 * 1024);
    if (!body.length) return json(res, 400, { error: 'صدایی دریافت نشد' });
    try {
      const text = await transcribe(body);
      return json(res, 200, { text });
    } catch (err) {
      return json(res, 503, { error: String(err.message || err) });
    }
  }

  if (p === '/api/agents' && req.method === 'GET') {
    const rows = db.prepare('SELECT id, name, emoji, description, prompt, temperature, model, mmproj, builtin, created_at, updated_at FROM agents ORDER BY builtin DESC, created_at').all();
    return json(res, 200, rows);
  }
  if (p === '/api/agents' && req.method === 'POST') {
    if (!adminOnly()) return;
    const b = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const fields = cleanAgentFields(b, false);
    if (fields.error) return json(res, 400, { error: fields.error });
    const id = randomUUID();
    const now = Date.now();
    db.prepare('INSERT INTO agents (id, name, emoji, description, prompt, temperature, model, mmproj, builtin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)')
      .run(id, fields.name, fields.emoji, fields.description, fields.prompt, fields.temperature, fields.model || null, fields.mmproj || '', now, now);
    return json(res, 201, { agent: db.prepare('SELECT * FROM agents WHERE id = ?').get(id) });
  }
  const agentMatch = p.match(/^\/api\/agents\/([\w-]+)$/);
  if (agentMatch) {
    const id = agentMatch[1];
    const existing = db.prepare('SELECT * FROM agents WHERE id = ?').get(id);
    if (!existing) return json(res, 404, { error: 'دستیار یافت نشد' });
    if (req.method === 'PATCH') {
      if (!adminOnly()) return;
      const b = JSON.parse((await readBody(req, 65536)).toString('utf8'));
      const fields = cleanAgentFields(b, true);
      if (fields.error) return json(res, 400, { error: fields.error });
      const merged = { ...existing, ...fields, updated_at: Date.now() };
      db.prepare('UPDATE agents SET name = ?, emoji = ?, description = ?, prompt = ?, temperature = ?, model = ?, mmproj = ?, updated_at = ? WHERE id = ?')
        .run(merged.name, merged.emoji, merged.description, merged.prompt, merged.temperature, merged.model || null, merged.mmproj || '', merged.updated_at, id);
      return json(res, 200, { agent: db.prepare('SELECT * FROM agents WHERE id = ?').get(id) });
    }
    if (req.method === 'DELETE') {
      if (!adminOnly()) return;
      db.prepare('UPDATE conversations SET agent_id = NULL WHERE agent_id = ?').run(id);
      db.prepare('DELETE FROM agents WHERE id = ?').run(id);
      return json(res, 200, { ok: true });
    }
  }

  if (p === '/api/models' && req.method === 'GET') {
    const cfg = loadConfig();
    const files = listModels().map((f) => {
      const curated = curatedInfo(f.name);
      return {
        name: f.name, ref: f.ref, source: f.source, size: f.size,
        mmproj: f.mmproj, thinking: isThinkingModel(f.name),
        pairedMmproj: f.pairedMmproj || '', mmprojMode: f.mmprojMode || '',
        curatedRank: curated ? curated.rank : -1,
        curatedRole: curated ? curated.role : '',
        curatedNote: curated ? curated.note : '',
      };
    });
    const st = status();
    return json(res, 200, { files, active: cfg.chatModel, activeMmproj: cfg.mmproj, backend: cfg.backend, activeBackend: st.backend, gpuBuild: st.gpuBuild, gpuNote: st.gpuNote, busy: activeChats > 0, isAdmin });
  }
  if (p === '/api/models/browse' && req.method === 'POST') {
    if (!adminOnly()) return;
    const b = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const kind = b.kind === 'folder' ? 'folder' : b.kind === 'file' ? 'file' : null;
    if (!kind) return json(res, 400, { error: 'نوع انتخاب نامعتبر است' });
    if (browseBusy) return json(res, 429, { error: 'یک پنجرهٔ انتخاب دیگر باز است' });
    browseBusy = true;
    try {
      const selected = await pickNativePath(kind);
      return json(res, 200, { path: selected });
    } catch (err) {
      return json(res, 500, { error: 'باز کردن پنجرهٔ انتخاب ناموفق بود: ' + String(err.message || err).slice(0, 200) });
    } finally {
      browseBusy = false;
    }
  }
  if (p === '/api/models/add' && req.method === 'POST') {
    if (!adminOnly()) return;
    const b = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const input = String(b.path || '').trim();
    if (!input || input.length > 400 || !path.isAbsolute(input)) {
      return json(res, 400, { error: 'یک مسیر مطلق معتبر وارد کنید' });
    }
    let stat;
    try { stat = fs.statSync(input); } catch { return json(res, 400, { error: 'این مسیر پیدا نشد' }); }
    const resolved = path.resolve(input);
    let dir, file = null;
    if (stat.isDirectory()) dir = resolved;
    else if (stat.isFile()) {
      if (!resolved.toLowerCase().endsWith('.gguf')) return json(res, 400, { error: 'فایل باید .gguf باشد' });
      if (/mmproj/i.test(path.basename(resolved))) return json(res, 400, { error: 'این فایل mmproj است؛ آن را به‌عنوان پروجکشن مدل انتخاب کنید' });
      dir = path.dirname(resolved);
      file = resolved;
    } else return json(res, 400, { error: 'مسیر باید فایل یا پوشه باشد' });
    let realDir;
    try { realDir = fs.realpathSync(dir); } catch { return json(res, 400, { error: 'دسترسی به این پوشه ممکن نیست' }); }
    const cfg = loadConfig();
    const dirs = (cfg.extraModelDirs || []).slice();
    const covered = [MODELS_DIR, ...dirs].some((d) => {
      try { return isUnder(fs.realpathSync(d), realDir); } catch { return false; }
    });
    if (!covered) {
      if (dirs.length >= 10) return json(res, 400, { error: 'حداکثر ۱۰ پوشهٔ مدل خارجی مجاز است' });
      saveConfig({ extraModelDirs: [...dirs, dir] });
      invalidateModelIndex();
    }
    const models = listModels().filter((f) => !f.mmproj);
    const realFile = file ? fs.realpathSync(file) : null;
    const added = file
      ? models.find((f) => { try { return fs.realpathSync(f.path) === realFile; } catch { return false; } })
      : models.find((f) => { try { return isUnder(realDir, fs.realpathSync(f.path)); } catch { return false; } });
    if (!added) {
      if (!covered) { saveConfig({ extraModelDirs: dirs }); invalidateModelIndex(); }
      return json(res, 400, { error: 'در این مسیر مدل GGUF معتبری پیدا نشد' });
    }
    return json(res, 201, { ok: true, ref: added.ref, name: added.name, dir });
  }
  if (p === '/api/models/select' && req.method === 'POST') {
    if (!adminOnly()) return;
    const { model, mmproj } = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    if (typeof model !== 'string' || !validModelName(model)) {
      return json(res, 400, { error: 'فایل مدل نامعتبر است' });
    }
    if (path.basename(model) === loadConfig().embedModel) return json(res, 400, { error: 'این فایل مدل امبدینگ است و برای چت مناسب نیست' });
    if (activeChats > 0) return json(res, 409, { error: 'تا پایان پاسخ فعلی صبر کنید' });
    const key = path.basename(model);
    const mapping = { ...(loadConfig().modelMmproj || {}) };
    for (const k of Object.keys(mapping)) if (k.toLowerCase() === key.toLowerCase()) delete mapping[k];
    if (mmproj === '__auto__' || mmproj == null) {
      // auto: find a projection next to the model (or none)
    } else if (mmproj === '__none__' || mmproj === '') {
      mapping[key] = '__none__';
    } else if (typeof mmproj === 'string' && validMmprojName(mmproj)) {
      mapping[key] = mmproj;
    } else {
      return json(res, 400, { error: 'فایل mmproj نامعتبر است' });
    }
    saveConfig({ modelMmproj: mapping });
    invalidateModelIndex();
    const effectiveMmproj = mmprojForModel(model);
    await switchChatModel(model, effectiveMmproj);
    return json(res, 200, { ok: true, mmproj: effectiveMmproj });
  }
  const modelDelMatch = p.match(/^\/api\/models\/(.+)$/);
  if (modelDelMatch && req.method === 'DELETE' && modelDelMatch[1] !== 'select' && modelDelMatch[1] !== 'add') {
    if (!adminOnly()) return;
    const name = path.basename(decodeURIComponent(modelDelMatch[1]));
    const target = path.join(MODELS_DIR, name);
    if (!fs.existsSync(target)) return json(res, 404, { error: 'یافت نشد' });
    const cfg = loadConfig();
    const realTarget = fs.realpathSync(target);
    const activePaths = [resolveModelRef(cfg.chatModel), resolveModelRef(cfg.mmproj)].filter(Boolean);
    if (activePaths.includes(realTarget)) return json(res, 409, { error: 'مدل فعال قابل حذف نیست' });
    await fsp.unlink(target);
    invalidateModelIndex();
    return json(res, 200, { ok: true });
  }

  if (p === '/api/models/download' && req.method === 'POST') {
    if (!adminOnly()) return;
    const { startModelDownload } = await import('./modeldownloader.js');
    const b = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    try {
      const id = startModelDownload(b.url, b.name);
      return json(res, 201, { id });
    } catch (err) {
      return json(res, 400, { error: String(err.message || err) });
    }
  }
  if (p === '/api/models/downloads' && req.method === 'GET') {
    if (!adminOnly()) return;
    const { downloadStatus } = await import('./modeldownloader.js');
    return json(res, 200, downloadStatus());
  }

  if (p === '/api/memories' && req.method === 'GET') {
    const projectId = url.searchParams.get('project_id') || null;
    return json(res, 200, listMemories(user.id, projectId));
  }
  if (p === '/api/memories' && req.method === 'POST') {
    const b = JSON.parse((await readBody(req, 16384)).toString('utf8'));
    try {
      const m = addMemory({ userId: user.id, projectId: b.project_id || null, content: b.content, kind: b.kind });
      return json(res, 201, m);
    } catch (err) {
      return json(res, 400, { error: String(err.message || err) });
    }
  }
  if (p === '/api/memories' && req.method === 'DELETE') {
    const projectId = url.searchParams.get('project_id') || null;
    return json(res, 200, { removed: clearMemories(user.id, projectId) });
  }
  const memoryMatch = p.match(/^\/api\/memories\/([\w-]+)$/);
  if (memoryMatch && req.method === 'DELETE') {
    const ok = deleteMemory(user.id, memoryMatch[1]);
    return ok ? json(res, 200, { ok: true }) : json(res, 404, { error: 'حافظه یافت نشد' });
  }

  if (p === '/api/documents' && req.method === 'GET') {
    const projectId = url.searchParams.get('project_id') || null;
    let rows;
    if (projectId) {
      rows = db.prepare(
        'SELECT d.id, d.name, d.ext, d.size, d.chunks, d.status, d.error, d.progress, d.stage, d.source_path, d.created_at, d.project_id ' +
        'FROM documents d WHERE d.user_id = ? AND d.project_id = ? ORDER BY d.created_at DESC'
      ).all(user.id, projectId);
    } else {
      rows = db.prepare('SELECT id, name, ext, size, chunks, status, error, progress, stage, source_path, created_at, project_id FROM documents WHERE user_id = ? ORDER BY created_at DESC').all(user.id);
    }
    return json(res, 200, rows.map((d) => {
      const job = translationJobs.get(d.id);
      return {
        ...d,
        translation: job ? {
          status: job.status, done: job.done, total: job.total, target: job.target,
          error: job.error || null, download: Boolean(job.file && job.status === 'done'),
        } : null,
      };
    }));
  }
  if (p === '/api/documents/queue-status' && req.method === 'GET') {
    const row = db.prepare("SELECT COUNT(*) AS n FROM documents WHERE user_id = ? AND status = 'processing'").get(user.id);
    const running = ingestCurrent && (!ingestCurrent.userId || ingestCurrent.userId === user.id) ? 1 : 0;
    return json(res, 200, { processing: row ? row.n : 0, running });
  }
  if (p === '/api/documents' && req.method === 'POST') {
    const name = url.searchParams.get('name') || 'file';
    const ext = supportedExt(name);
    if (!ext) return json(res, 415, { error: 'این نوع فایل پشتیبانی نمی‌شود' });
    const maxUploadMb = Math.max(10, Number(loadConfig().maxUploadMb) || 200);
    const limit = maxUploadMb * 1024 * 1024;
    const id = randomUUID();
    const filePath = path.join(UPLOADS_DIR, `${id}.${ext}`);
    let size = 0;
    try {
      size = await readBodyToFile(req, limit, filePath);
    } catch (err) {
      if (err && (err.status === 413 || err.message === 'body too large')) {
        return json(res, 413, { error: `حجم فایل بیش از حد مجاز است (حداکثر ${maxUploadMb} مگابایت).` });
      }
      throw err;
    }
    if (!size) {
      try { await fsp.unlink(filePath); } catch {}
      return json(res, 400, { error: 'فایل خالی است' });
    }
    const hash = await hashFile(filePath);
    const dup = db.prepare("SELECT id, name FROM documents WHERE user_id = ? AND hash = ? ORDER BY created_at DESC").get(user.id, hash);
    if (dup) {
      try { await fsp.unlink(filePath); } catch {}
      return json(res, 409, {
        error: `این فایل قبلاً در کتابخانهٔ اسناد شما وجود دارد: «${dup.name}»`,
        duplicate: true, existingId: dup.id,
      });
    }
    const projectId = url.searchParams.get('project_id') || null;
    const sourcePath = String(url.searchParams.get('source_path') || '')
      .replace(/\\/g, '/').split('/').filter((seg) => seg && seg !== '.' && seg !== '..').join('/').slice(0, 300) || null;
    db.prepare('INSERT INTO documents (id, name, ext, size, created_at, user_id, project_id, hash, source_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(id, name, ext, size, Date.now(), user.id, projectId, hash, sourcePath);
    if (projectId) {
      const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(projectId, user.id);
      if (proj) {
        db.prepare('INSERT OR IGNORE INTO project_documents (project_id, doc_id) VALUES (?, ?)').run(projectId, id);
      }
    }
    json(res, 201, { id, status: 'processing', project_id: projectId, source_path: sourcePath });
    enqueueIngest(id, filePath, name, ext, { userId: user.id, priority: 'high' });
    return;
  }
  if (p === '/api/documents/browse-folder' && req.method === 'POST') {
    // Showing a native dialog on the server machine and reading arbitrary paths
    // is a local-machine capability; restricted to admins unless enabled.
    if (!scanFoldersOnly()) return;
    if (browseBusy) return json(res, 429, { error: 'یک پنجرهٔ انتخاب دیگر باز است' });
    browseBusy = true;
    try {
      const selected = await pickNativePath('folder', 'انتخاب پوشهٔ اسناد');
      return json(res, 200, { path: selected });
    } catch (err) {
      return json(res, 500, { error: 'باز کردن پنجرهٔ انتخاب ناموفق بود: ' + String(err.message || err).slice(0, 200) });
    } finally {
      browseBusy = false;
    }
  }
  if (p === '/api/documents/scan' && req.method === 'POST') {
    // Reading arbitrary paths on the server machine is restricted to admins;
    // regular users can still drag a folder onto the upload area.
    if (!scanFoldersOnly()) return;
    let b = {};
    const raw = (await readBody(req, 65536)).toString('utf8');
    if (raw.trim()) { try { b = JSON.parse(raw); } catch { return json(res, 400, { error: 'درخواست نامعتبر است' }); } }
    const input = String(b.path || '').trim();
    if (!input || input.length > 1000 || !path.isAbsolute(input)) {
      return json(res, 400, { error: 'یک مسیر مطلق پوشه وارد کنید یا از دکمهٔ انتخاب پوشه استفاده کنید' });
    }
    const resolved = path.resolve(input);
    let stat;
    try { stat = fs.statSync(resolved); } catch { return json(res, 400, { error: 'این مسیر پیدا نشد' }); }
    if (!stat.isDirectory()) return json(res, 400, { error: 'مسیر انتخاب‌شده یک پوشه نیست' });
    const maxUploadMb = Math.max(10, Number(loadConfig().maxUploadMb) || 200);
    pruneScanJobs();
    const jobId = randomUUID();
    const job = {
      id: jobId, userId: user.id, path: resolved, maxUploadMb,
      status: 'running', startedAt: Date.now(), finishedAt: 0,
      dirs: 0, matched: 0, kept: 0,
      files: [], skipped: { unsupported: 0, tooBig: 0, unreadable: 0 },
      truncated: false, error: null, cancelRequested: false,
    };
    scanJobs.set(jobId, job);
    (async () => {
      try {
        const out = await scanDocuments(resolved, {
          maxFiles: SCAN_MAX_FILES,
          maxDepth: 10,
          maxFileBytes: maxUploadMb * 1024 * 1024,
          onProgress: (prog) => { job.dirs = prog.dirs; job.matched = prog.matched; job.kept = prog.kept; },
          shouldStop: () => job.cancelRequested,
        });
        job.dirs = out.dirs; job.matched = out.matched; job.skipped = out.skipped; job.truncated = out.truncated;
        if (out.cancelled) { job.status = 'cancelled'; job.finishedAt = Date.now(); return; }
        // Mark files that already exist in the library (same name and size);
        // exact content duplicates are resolved by SHA-256 at import time.
        const existing = new Map();
        for (const d of db.prepare("SELECT id, name, size FROM documents WHERE user_id = ? AND status IN ('ready', 'processing')").all(user.id)) {
          existing.set(d.name.toLowerCase() + '\u0000' + d.size, { id: d.id, name: d.name });
        }
        job.files = out.files.map((f) => ({ ...f, existing: existing.get(f.name.toLowerCase() + '\u0000' + f.size) || null }));
        job.kept = job.files.length;
        job.status = 'done';
        job.finishedAt = Date.now();
      } catch (err) {
        job.error = String(err.message || err).slice(0, 300);
        job.status = 'error';
        job.finishedAt = Date.now();
      }
    })();
    return json(res, 202, { jobId, path: resolved, maxUploadMb });
  }
  const scanJobMatch = p.match(/^\/api\/documents\/scan\/([\w-]+)$/);
  if (scanJobMatch && req.method === 'GET') {
    const job = scanJobs.get(scanJobMatch[1]);
    if (!job || (job.userId !== user.id && !isAdmin)) return json(res, 404, { error: 'عملیات اسکن یافت نشد یا منقضی شده است' });
    if (job.status === 'running') {
      return json(res, 200, { status: 'running', path: job.path, dirs: job.dirs, matched: job.matched, kept: job.kept, maxUploadMb: job.maxUploadMb });
    }
    if (job.status === 'error') return json(res, 200, { status: 'error', error: job.error || 'خطای نامشخص', path: job.path });
    if (job.status === 'cancelled') {
      return json(res, 200, { status: 'cancelled', path: job.path, dirs: job.dirs, matched: job.matched, kept: job.kept });
    }
    return json(res, 200, {
      status: 'done', path: job.path, maxUploadMb: job.maxUploadMb, files: job.files,
      skipped: job.skipped, truncated: job.truncated, matched: job.matched, dirs: job.dirs,
    });
  }
  const scanCancelMatch = p.match(/^\/api\/documents\/scan\/([\w-]+)\/cancel$/);
  if (scanCancelMatch && req.method === 'POST') {
    const job = scanJobs.get(scanCancelMatch[1]);
    if (!job || (job.userId !== user.id && !isAdmin)) return json(res, 404, { error: 'عملیات اسکن یافت نشد یا منقضی شده است' });
    if (job.status === 'running') { job.cancelRequested = true; return json(res, 202, { ok: true, cancelling: true }); }
    return json(res, 200, { ok: true, status: job.status });
  }
  if (p === '/api/documents/import' && req.method === 'POST') {
    if (!scanFoldersOnly()) return;
    let b = {};
    const raw = (await readBody(req, 1024 * 1024)).toString('utf8');
    if (raw.trim()) { try { b = JSON.parse(raw); } catch { return json(res, 400, { error: 'درخواست نامعتبر است' }); } }
    const dirInput = String(b.dir || '').trim();
    if (!dirInput || dirInput.length > 1000 || !path.isAbsolute(dirInput)) {
      return json(res, 400, { error: 'مسیر پوشه نامعتبر است' });
    }
    const root = path.resolve(dirInput);
    let dirStat, realRoot;
    try { dirStat = fs.statSync(root); } catch { return json(res, 400, { error: 'پوشه پیدا نشد' }); }
    if (!dirStat.isDirectory()) return json(res, 400, { error: 'مسیر انتخاب‌شده یک پوشه نیست' });
    try { realRoot = fs.realpathSync(root); } catch { realRoot = root; }
    const list = Array.isArray(b.files)
      ? [...new Set(b.files.filter((x) => typeof x === 'string' && x.length > 0 && x.length <= 1000))]
      : [];
    if (!list.length) return json(res, 400, { error: 'هیچ فایلی برای ایندکس انتخاب نشده است' });
    if (list.length > 2000) return json(res, 400, { error: 'حداکثر ۲۰۰۰ فایل در هر بار قابل ایندکس است' });
    const replace = Boolean(b.replace);
    const maxUploadMb = Math.max(10, Number(loadConfig().maxUploadMb) || 200);
    const maxBytes = maxUploadMb * 1024 * 1024;
    let projectId = b.project_id ? String(b.project_id) : null;
    if (projectId) {
      const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(projectId, user.id);
      if (!proj) projectId = null;
    }
    let convId = b.conversation_id ? String(b.conversation_id) : null;
    if (convId && !ownedConv(convId, user.id)) convId = null;
    const attach = Boolean(b.attach) && Boolean(convId);
    const imported = [];
    const failed = [];
    let replacedCount = 0;
    const findDuplicates = db.prepare('SELECT id, name, ext, project_id FROM documents WHERE user_id = ? AND hash = ? ORDER BY created_at DESC');
    const convLinksOfDoc = db.prepare('SELECT cd.conv_id FROM conversation_documents cd JOIN conversations c ON c.id = cd.conv_id WHERE cd.doc_id = ? AND c.user_id = ?');
    const projLinksOfDoc = db.prepare('SELECT pd.project_id FROM project_documents pd JOIN projects p ON p.id = pd.project_id WHERE pd.doc_id = ? AND p.user_id = ?');
    for (const rel of list) {
      const target = safeResolveInside(root, rel);
      if (!target) { failed.push({ rel, error: 'مسیر نامعتبر است' }); continue; }
      let real, st;
      try {
        real = fs.realpathSync(target);
        st = fs.statSync(real);
      } catch { failed.push({ rel, error: 'فایل پیدا نشد' }); continue; }
      if (!isUnder(realRoot, real)) { failed.push({ rel, error: 'مسیر خارج از پوشه است' }); continue; }
      if (!st.isFile()) { failed.push({ rel, error: 'فایل معتبر نیست' }); continue; }
      const name = path.basename(target);
      const ext = supportedExt(name);
      if (!ext) { failed.push({ rel, error: 'این نوع فایل پشتیبانی نمی‌شود' }); continue; }
      if (st.size > maxBytes) { failed.push({ rel, error: `حجم فایل بیش از ${maxUploadMb} مگابایت است` }); continue; }
      if (!st.size) { failed.push({ rel, error: 'فایل خالی است' }); continue; }
      let hash;
      try { hash = await hashFile(real); } catch { failed.push({ rel, error: 'خواندن فایل ناموفق بود' }); continue; }
      const dups = findDuplicates.all(user.id, hash);
      if (dups.length && !replace) {
        failed.push({ rel, error: `قبلاً اضافه شده است: «${dups[0].name}»`, duplicate: true, existingId: dups[0].id });
        continue;
      }
      // When replacing, carry over conversation attachments and project links
      // of the old copy so the new document keeps working in those places.
      const carryConvs = new Set();
      const carryProjs = new Set();
      for (const dup of dups) {
        for (const r of convLinksOfDoc.all(dup.id, user.id)) carryConvs.add(r.conv_id);
        for (const r of projLinksOfDoc.all(dup.id, user.id)) carryProjs.add(r.project_id);
        if (!projectId && dup.project_id) {
          const owned = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(dup.project_id, user.id);
          if (owned) projectId = owned.id;
        }
      }
      for (const dup of dups) deleteDocumentRecord(dup);
      const id = randomUUID();
      const filePath = path.join(UPLOADS_DIR, `${id}.${ext}`);
      try {
        await fsp.copyFile(real, filePath);
        db.prepare('INSERT INTO documents (id, name, ext, size, created_at, user_id, project_id, hash, source_path) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
          .run(id, name, ext, st.size, Date.now(), user.id, projectId, hash, rel.slice(0, 300));
      } catch {
        await fsp.unlink(filePath).catch(() => {});
        failed.push({ rel, error: 'کپی فایل ناموفق بود' });
        continue;
      }
      if (projectId) {
        db.prepare('INSERT OR IGNORE INTO project_documents (project_id, doc_id) VALUES (?, ?)').run(projectId, id);
      }
      for (const pid of carryProjs) {
        const owned = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(pid, user.id);
        if (owned) db.prepare('INSERT OR IGNORE INTO project_documents (project_id, doc_id) VALUES (?, ?)').run(pid, id);
      }
      for (const cid of carryConvs) {
        db.prepare('INSERT OR IGNORE INTO conversation_documents (conv_id, doc_id) VALUES (?, ?)').run(cid, id);
      }
      if (attach) {
        db.prepare('INSERT OR IGNORE INTO conversation_documents (conv_id, doc_id) VALUES (?, ?)').run(convId, id);
      }
      if (dups.length) replacedCount++;
      imported.push({ id, name, ext, size: st.size, rel, replaced: dups.length > 0, replacedName: dups[0]?.name || null });
      enqueueIngest(id, filePath, name, ext, { userId: user.id, priority: 'bulk' });
    }
    return json(res, 201, {
      imported,
      failed,
      replacedCount,
      attached: convId ? attachedDocIds(convId) : null,
    });
  }
  if (p === '/api/documents/retry-failed' && req.method === 'POST') {
    const rows = db.prepare("SELECT id, name, ext FROM documents WHERE user_id = ? AND status IN ('error', 'cancelled') ORDER BY created_at ASC").all(user.id);
    let started = 0;
    let skipped = 0;
    const ids = [];
    for (const doc of rows) {
      const filePath = path.join(UPLOADS_DIR, `${doc.id}.${doc.ext}`);
      if (!fs.existsSync(filePath)) { skipped++; continue; }
      db.prepare('DELETE FROM chunks WHERE doc_id = ?').run(doc.id);
      db.prepare("UPDATE documents SET status = 'processing', error = NULL, chunks = 0, progress = 0, stage = NULL WHERE id = ?").run(doc.id);
      enqueueIngest(doc.id, filePath, doc.name, doc.ext, { userId: user.id, priority: 'high' });
      started++;
      ids.push(doc.id);
    }
    if (started) invalidateVectorCache();
    return json(res, 200, { started, skipped, ids });
  }
  const docRetryMatch = p.match(/^\/api\/documents\/([\w-]+)\/retry$/);
  if (docRetryMatch && req.method === 'POST') {
    const doc = db.prepare('SELECT id, name, ext, status FROM documents WHERE id = ? AND user_id = ?').get(docRetryMatch[1], user.id);
    if (!doc) return json(res, 404, { error: 'سند یافت نشد' });
    if (doc.status !== 'error' && doc.status !== 'cancelled') {
      return json(res, 409, { error: 'فقط سندهای خطادار یا لغوشده قابل تلاش دوباره هستند' });
    }
    const filePath = path.join(UPLOADS_DIR, `${doc.id}.${doc.ext}`);
    if (!fs.existsSync(filePath)) return json(res, 409, { error: 'فایل اصلی این سند حفظ نشده است؛ آن را دوباره آپلود کنید' });
    db.prepare('DELETE FROM chunks WHERE doc_id = ?').run(doc.id);
    db.prepare("UPDATE documents SET status = 'processing', error = NULL, chunks = 0, progress = 0, stage = NULL WHERE id = ?").run(doc.id);
    invalidateVectorCache();
    json(res, 202, { ok: true, status: 'processing' });
    enqueueIngest(doc.id, filePath, doc.name, doc.ext, { userId: user.id, priority: 'high' });
    return;
  }
  const docCancelMatch = p.match(/^\/api\/documents\/([\w-]+)\/cancel$/);
  if (docCancelMatch && req.method === 'POST') {
    const doc = db.prepare('SELECT id, name, ext, status FROM documents WHERE id = ? AND user_id = ?').get(docCancelMatch[1], user.id);
    if (!doc) return json(res, 404, { error: 'سند یافت نشد' });
    if (doc.status !== 'processing') return json(res, 409, { error: 'این سند در حال پردازش نیست' });
    const queuedIndex = ingestQueue.findIndex((j) => j.docId === doc.id && (!j.userId || j.userId === user.id));
    if (queuedIndex !== -1) {
      ingestQueue.splice(queuedIndex, 1);
      markDocumentCancelled(doc.id);
      return json(res, 200, { ok: true, state: 'queued' });
    }
    if (ingestCurrent && ingestCurrent.docId === doc.id && (!ingestCurrent.userId || ingestCurrent.userId === user.id)) {
      ingestCurrent.cancelled = true;
      try { db.prepare("UPDATE documents SET stage = 'در حال لغو…' WHERE id = ? AND status = 'processing'").run(doc.id); } catch {}
      return json(res, 202, { ok: true, state: 'cancelling' });
    }
    markDocumentCancelled(doc.id);
    return json(res, 200, { ok: true, state: 'cancelled' });
  }
  const docTranslateMatch = p.match(/^\/api\/documents\/([\w-]+)\/translate$/);
  if (docTranslateMatch && req.method === 'POST') {
    const doc = db.prepare('SELECT id, name, ext, status FROM documents WHERE id = ? AND user_id = ?').get(docTranslateMatch[1], user.id);
    if (!doc) return json(res, 404, { error: 'سند یافت نشد' });
    if (doc.status !== 'ready') return json(res, 409, { error: 'سند هنوز آماده نیست یا در پردازش خطا داشته است' });
    const existing = translationJobs.get(doc.id);
    if (existing && existing.status === 'running') return json(res, 409, { error: 'ترجمهٔ این سند در حال انجام است' });
    const st = status();
    if (!st.chatReady && !st.chatUnloaded) return json(res, 503, { error: 'مدل چت هنوز آماده نیست' });
    if (activeChats > 0) return json(res, 409, { error: 'تا پایان پاسخ فعلی صبر کنید' });
    const raw = (await readBody(req, 65536)).toString('utf8');
    let body = {};
    if (raw.trim()) { try { body = JSON.parse(raw); } catch {} }
    const target = body.target === 'en' ? 'en' : 'fa';
    const job = { status: 'running', done: 0, total: 0, target, startedAt: Date.now() };
    translationJobs.set(doc.id, job);
    runDocumentTranslation(doc, target, job).catch((err) => {
      job.status = 'error';
      job.error = String(err.message || err).slice(0, 500);
    });
    return json(res, 202, { ok: true, translation: { status: 'running', done: 0, total: 0, target } });
  }
  const docTrMatch = p.match(/^\/api\/documents\/([\w-]+)\/translation$/);
  if (docTrMatch && req.method === 'GET') {
    const doc = db.prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?').get(docTrMatch[1], user.id);
    if (!doc) return json(res, 404, { error: 'سند یافت نشد' });
    const job = translationJobs.get(doc.id);
    if (!job) return json(res, 404, { error: 'ترجمه‌ای برای این سند وجود ندارد' });
    return json(res, 200, {
      status: job.status, done: job.done, total: job.total, target: job.target,
      error: job.error || null, download: Boolean(job.file && job.status === 'done'),
    });
  }
  const docTrDownloadMatch = p.match(/^\/api\/documents\/([\w-]+)\/translation\/download$/);
  if (docTrDownloadMatch && req.method === 'GET') {
    const doc = db.prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?').get(docTrDownloadMatch[1], user.id);
    if (!doc) return json(res, 404, { error: 'سند یافت نشد' });
    const job = translationJobs.get(doc.id);
    if (!job || job.status !== 'done' || !job.file || !fs.existsSync(job.file)) {
      return json(res, 404, { error: 'فایل ترجمه آماده نیست' });
    }
    const data = await fsp.readFile(job.file);
    const fileName = path.basename(job.file);
    res.writeHead(200, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Content-Disposition': `attachment; filename="translation.txt"; filename*=UTF-8''${encodeURIComponent(fileName)}`,
      'Content-Length': data.length,
    });
    res.end(data);
    return;
  }
  // ---- document viewer: open a file from a citation and jump to the cited part ----
  const docChunksMatch = p.match(/^\/api\/documents\/([\w-]+)\/chunks$/);
  if (docChunksMatch && req.method === 'GET') {
    const doc = db.prepare('SELECT id, user_id, project_id, name, ext FROM documents WHERE id = ?').get(docChunksMatch[1]);
    if (!doc || !canReadDoc(doc, user.id)) return json(res, 404, { error: 'سند یافت نشد' });
    const rows = db.prepare('SELECT idx, content, page FROM chunks WHERE doc_id = ? ORDER BY idx').all(doc.id);
    return json(res, 200, docChunkPayload(doc, rows));
  }

  const docChunkMatch = p.match(/^\/api\/documents\/([\w-]+)\/chunk$/);
  if (docChunkMatch && req.method === 'GET') {
    const doc = db.prepare('SELECT id, user_id, project_id, name, ext FROM documents WHERE id = ?').get(docChunkMatch[1]);
    if (!doc || !canReadDoc(doc, user.id)) return json(res, 404, { error: 'سند یافت نشد' });
    const total = db.prepare('SELECT COUNT(*) AS n FROM chunks WHERE doc_id = ?').get(doc.id).n;
    const target = Math.max(0, Math.min(Math.max(0, total - 1), Number(url.searchParams.get('idx')) || 0));
    const around = Math.max(1, Math.min(60, Number(url.searchParams.get('around')) || 15));
    const from = Math.max(0, target - around);
    const to = Math.min(Math.max(0, total - 1), target + around);
    const rows = db.prepare('SELECT idx, content, page FROM chunks WHERE doc_id = ? AND idx >= ? AND idx <= ? ORDER BY idx').all(doc.id, from, to);
    return json(res, 200, { ...docChunkPayload(doc, rows), target, from, to });
  }

  const docFileMatch = p.match(/^\/api\/documents\/([\w-]+)\/file$/);
  if (docFileMatch && req.method === 'GET') {
    const doc = db.prepare('SELECT id, user_id, project_id, name, ext FROM documents WHERE id = ?').get(docFileMatch[1]);
    if (!doc || !canReadDoc(doc, user.id)) return json(res, 404, { error: 'سند یافت نشد' });
    if (doc.ext !== 'pdf') return json(res, 415, { error: 'پیش‌نمایش فایل اصلی فقط برای PDF موجود است' });
    let data;
    try {
      data = await fsp.readFile(path.join(UPLOADS_DIR, `${doc.id}.pdf`));
    } catch {
      return json(res, 404, { error: 'فایل اصلی این سند در دسترس نیست' });
    }
    res.writeHead(200, {
      'Content-Type': 'application/pdf',
      'Content-Length': data.length,
      'Content-Disposition': `inline; filename*=UTF-8''${encodeURIComponent(doc.name)}`,
      'Cache-Control': 'private, max-age=300',
    });
    return res.end(data);
  }

  const docMatch = p.match(/^\/api\/documents\/([\w-]+)$/);
  if (docMatch && req.method === 'DELETE') {
    const doc = db.prepare('SELECT id, ext FROM documents WHERE id = ? AND user_id = ?').get(docMatch[1], user.id);
    if (!doc) return json(res, 404, { error: 'سند یافت نشد' });
    deleteDocumentRecord(doc);
    return json(res, 200, { ok: true });
  }

  // ---------------- Projects ----------------
  if (p === '/api/projects' && req.method === 'GET') {
    const owned = db.prepare(
      'SELECT p.id, p.name, p.description, p.created_at, p.updated_at, ' +
      '(SELECT COUNT(*) FROM project_documents pd WHERE pd.project_id = p.id) AS doc_count, ' +
      "'owner' AS access " +
      'FROM projects p WHERE p.user_id = ? ORDER BY p.updated_at DESC'
    ).all(user.id);
    const shared = db.prepare(
      'SELECT p.id, p.name, p.description, p.created_at, p.updated_at, ' +
      '(SELECT COUNT(*) FROM project_documents pd WHERE pd.project_id = p.id) AS doc_count, ' +
      "ps.role AS access, u.username AS owner_name " +
      'FROM project_shares ps JOIN projects p ON p.id = ps.project_id JOIN users u ON u.id = p.user_id ' +
      'WHERE ps.user_id = ? ORDER BY p.updated_at DESC'
    ).all(user.id);
    return json(res, 200, [...owned, ...shared]);
  }
  if (p === '/api/projects' && req.method === 'POST') {
    const body = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const name = String(body.name || '').trim();
    if (!name) return json(res, 400, { error: 'نام پروژه الزامی است' });
    const description = String(body.description || '').trim();
    const id = randomUUID();
    const now = Date.now();
    db.prepare(
      'INSERT INTO projects (id, name, description, user_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(id, name, description, user.id, now, now);
    return json(res, 201, { id, name, description, doc_count: 0, created_at: now, updated_at: now });
  }
  const projectMatch = p.match(/^\/api\/projects\/([\w-]+)$/);
  if (projectMatch && req.method === 'GET') {
    const proj = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(projectMatch[1], user.id);
    if (!proj) return json(res, 404, { error: 'پروژه یافت نشد' });
    return json(res, 200, proj);
  }
  if (projectMatch && req.method === 'PATCH') {
    const proj = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(projectMatch[1], user.id);
    if (!proj) return json(res, 404, { error: 'پروژه یافت نشد' });
    const body = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const name = String(body.name || proj.name).trim();
    const description = body.description !== undefined ? String(body.description) : proj.description;
    db.prepare('UPDATE projects SET name = ?, description = ?, updated_at = ? WHERE id = ?')
      .run(name, description, Date.now(), projectMatch[1]);
    return json(res, 200, { ok: true });
  }
  if (projectMatch && req.method === 'DELETE') {
    const proj = db.prepare('SELECT * FROM projects WHERE id = ? AND user_id = ?').get(projectMatch[1], user.id);
    if (!proj) return json(res, 404, { error: 'پروژه یافت نشد' });
    db.prepare('DELETE FROM project_documents WHERE project_id = ?').run(projectMatch[1]);
    db.prepare('DELETE FROM projects WHERE id = ?').run(projectMatch[1]);
    return json(res, 200, { ok: true });
  }
  if (p.match(/^\/api\/projects\/([\w-]+)\/documents$/) && req.method === 'GET') {
    const pid = p.match(/^\/api\/projects\/([\w-]+)\/documents$/)[1];
    const access = canReadProject(pid, user.id);
    if (!access) return json(res, 404, { error: 'پروژه یافت نشد' });
    const rows = db.prepare(
      'SELECT d.id, d.name, d.ext, d.size, d.chunks, d.status, d.error, d.progress, d.stage, d.source_path, d.created_at ' +
      'FROM documents d JOIN project_documents pd ON pd.doc_id = d.id ' +
      'WHERE pd.project_id = ? ORDER BY d.created_at DESC'
    ).all(pid);
    return json(res, 200, rows);
  }
  if (p.match(/^\/api\/projects\/([\w-]+)\/documents$/) && req.method === 'POST') {
    const pid = p.match(/^\/api\/projects\/([\w-]+)\/documents$/)[1];
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(pid, user.id);
    if (!proj) return json(res, 404, { error: 'پروژه یافت نشد' });
    const body = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const docId = body.doc_id;
    if (!docId) return json(res, 400, { error: 'doc_id الزامی است' });
    const doc = db.prepare('SELECT id FROM documents WHERE id = ? AND user_id = ?').get(docId, user.id);
    if (!doc) return json(res, 404, { error: 'سند یافت نشد' });
    db.prepare('INSERT OR IGNORE INTO project_documents (project_id, doc_id) VALUES (?, ?)').run(pid, docId);
    return json(res, 200, { ok: true });
  }
  const shareListMatch = p.match(/^\/api\/projects\/([\w-]+)\/shares$/);
  if (shareListMatch && req.method === 'GET') {
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(shareListMatch[1], user.id);
    if (!proj) return json(res, 404, { error: '????? ???? ???' });
    const rows = db.prepare('SELECT ps.user_id, ps.role, ps.created_at, u.username FROM project_shares ps JOIN users u ON u.id = ps.user_id WHERE ps.project_id = ? ORDER BY ps.created_at DESC').all(shareListMatch[1]);
    return json(res, 200, rows);
  }
  if (shareListMatch && req.method === 'POST') {
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(shareListMatch[1], user.id);
    if (!proj) return json(res, 404, { error: '????? ???? ???' });
    const body = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const uname = String(body.username || '').trim();
    const target = findUser(uname);
    if (!target) return json(res, 404, { error: '????? ???? ???' });
    if (target.id === user.id) return json(res, 400, { error: '????? ???? ??? ?? ?? ??? ????????? ?????? ???' });
    db.prepare('INSERT OR REPLACE INTO project_shares (project_id, user_id, role, created_at) VALUES (?, ?, ?, ?)').run(shareListMatch[1], target.id, 'viewer', Date.now());
    return json(res, 200, { ok: true });
  }
  const shareDeleteMatch = p.match(/^\/api\/projects\/([\w-]+)\/shares\/([\w-]+)$/);
  if (shareDeleteMatch && req.method === 'DELETE') {
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(shareDeleteMatch[1], user.id);
    if (!proj) return json(res, 404, { error: '????? ???? ???' });
    db.prepare('DELETE FROM project_shares WHERE project_id = ? AND user_id = ?').run(shareDeleteMatch[1], shareDeleteMatch[2]);
    return json(res, 200, { ok: true });
  }

  const projDocMatch = p.match(/^\/api\/projects\/([\w-]+)\/documents\/([\w-]+)$/);
  if (projDocMatch && req.method === 'DELETE') {
    const pid = projDocMatch[1];
    const docId = projDocMatch[2];
    const proj = db.prepare('SELECT id FROM projects WHERE id = ? AND user_id = ?').get(pid, user.id);
    if (!proj) return json(res, 404, { error: 'پروژه یافت نشد' });
    db.prepare('DELETE FROM project_documents WHERE project_id = ? AND doc_id = ?').run(pid, docId);
    return json(res, 200, { ok: true });
  }

  // ---------------- Providers ----------------
  if (p === '/api/providers' && req.method === 'GET') {
    const cfg = loadConfig();
    const list = (Array.isArray(cfg.providers) ? cfg.providers : []).map((pr) => ({
      ...pr,
      hasApiKey: hasApiKey(pr.id),
    }));
    return json(res, 200, { active: cfg.activeProvider || 'local', providers: list });
  }
  if (p === '/api/providers' && req.method === 'POST') {
    if (!adminOnly()) return;
    const b = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const name = String(b.name || '').trim();
    const type = b.type === 'anthropic' ? 'anthropic' : 'openai';
    const baseUrl = String(b.baseUrl || '').trim();
    const chatModel = String(b.chatModel || '').trim();
    if (!name) return json(res, 400, { error: 'نام ارائه‌دهنده الزامی است' });
    if (!chatModel) return json(res, 400, { error: 'نام مدل چت الزامی است' });
    if (!/^https?:\/\/.+/.test(baseUrl)) return json(res, 400, { error: 'آدرس پایه معتبر نیست' });
    const id = randomUUID().slice(0, 8);
    const provider = {
      id, name, type, baseUrl, chatModel,
      embedModel: String(b.embedModel || '').trim(),
      rerankModel: String(b.rerankModel || '').trim(),
    };
    const cfg = loadConfig();
    const list = Array.isArray(cfg.providers) ? cfg.providers : [];
    list.push(provider);
    saveConfig({ providers: list });
    return json(res, 201, { provider: { ...provider, hasApiKey: false } });
  }
  const providerMatch = p.match(/^\/api\/providers\/([\w-]+)$/);
  if (providerMatch && req.method === 'PATCH') {
    if (!adminOnly()) return;
    const existing = getProvider(providerMatch[1]);
    if (!existing) return json(res, 404, { error: 'ارائه‌دهنده یافت نشد' });
    const b = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const merged = { ...existing };
    if (b.name !== undefined) merged.name = String(b.name).trim();
    if (b.type !== undefined) merged.type = b.type === 'anthropic' ? 'anthropic' : 'openai';
    if (b.baseUrl !== undefined) merged.baseUrl = String(b.baseUrl).trim();
    if (b.chatModel !== undefined) merged.chatModel = String(b.chatModel).trim();
    if (b.embedModel !== undefined) merged.embedModel = String(b.embedModel).trim();
    if (b.rerankModel !== undefined) merged.rerankModel = String(b.rerankModel).trim();
    if (!merged.name || !merged.chatModel) return json(res, 400, { error: 'نام و مدل چت الزامی است' });
    const cfg = loadConfig();
    const list = (Array.isArray(cfg.providers) ? cfg.providers : []).map((pr) => pr.id === merged.id ? merged : pr);
    saveConfig({ providers: list });
    return json(res, 200, { provider: { ...merged, hasApiKey: hasApiKey(merged.id) } });
  }
  if (providerMatch && req.method === 'DELETE') {
    if (!adminOnly()) return;
    const existing = getProvider(providerMatch[1]);
    if (!existing) return json(res, 404, { error: 'ارائه‌دهنده یافت نشد' });
    deleteApiKey(existing.id);
    const cfg = loadConfig();
    const list = (Array.isArray(cfg.providers) ? cfg.providers : []).filter((pr) => pr.id !== existing.id);
    const active = cfg.activeProvider === existing.id ? 'local' : cfg.activeProvider;
    saveConfig({ providers: list, activeProvider: active });
    return json(res, 200, { ok: true });
  }
  const providerSelectMatch = p.match(/^\/api\/providers\/([\w-]+)\/select$/);
  if (providerSelectMatch && req.method === 'POST') {
    if (!adminOnly()) return;
    const pid = providerSelectMatch[1];
    if (pid !== 'local' && !getProvider(pid)) return json(res, 404, { error: 'ارائه‌دهنده یافت نشد' });
    saveConfig({ activeProvider: pid });
    restartLlama();
    return json(res, 200, { ok: true, active: pid });
  }
  const providerKeyMatch = p.match(/^\/api\/providers\/([\w-]+)\/key$/);
  if (providerKeyMatch && req.method === 'POST') {
    if (!adminOnly()) return;
    const existing = getProvider(providerKeyMatch[1]);
    if (!existing) return json(res, 404, { error: 'ارائه‌دهنده یافت نشد' });
    const b = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const key = String(b.apiKey || '');
    if (key) setApiKey(existing.id, key);
    else deleteApiKey(existing.id);
    return json(res, 200, { ok: true, hasApiKey: Boolean(key) });
  }

  if (p === '/api/settings' && req.method === 'GET') {
    return json(res, 200, safeSettings(user));
  }
  if (p === '/api/settings' && req.method === 'POST') {
    if (!adminOnly()) return;
    const patch = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const clean = {};
    for (const [k, v] of Object.entries(patch)) {
      if (!SETTING_RULES[k]) continue;
      const validated = SETTING_RULES[k](v);
      if (validated === null) return json(res, 400, { error: `مقدار نامعتبر برای ${k}` });
      clean[k] = validated;
    }
    const before = loadConfig();
    const newHost = ('host' in clean) ? clean.host : before.host;
    const newPort = ('port' in clean) ? clean.port : before.port;
    const bindChanged = newHost !== before.host || newPort !== before.port;
    saveConfig(clean);
    if ('extraModelDirs' in clean) invalidateModelIndex();
    const needsRestart = LLAMA_KEYS.some((k) => k in clean && clean[k] !== before[k]);
    if (needsRestart && activeChats === 0) restartLlama();
    else if (RERANK_KEYS.some((k) => k in clean && clean[k] !== before[k])) restartRerank();
    const whisperChanged = WHISPER_KEYS.some((k) => k in clean && clean[k] !== before[k]);
    if (whisperChanged) restartWhisper();
    if (bindChanged && activeChats === 0) {
      const portChanged = newPort !== before.port;
      if (portChanged) {
        const free = await testBind(newHost, newPort);
        if (!free) {
          saveConfig({ host: before.host, port: before.port });
          return json(res, 409, { error: 'آدرس یا پورت جدید قابل استفاده نیست (احتمالاً اشغال است). مقدار قبلی حفظ شد.' });
        }
      }
      json(res, 200, { ok: true, settings: safeSettings(user), restarted: needsRestart, rebind: { host: newHost, port: newPort } });
      setTimeout(() => { rebindServer(newHost, newPort).catch((err) => console.error('rebind:', err.message)); }, 400);
      return;
    }
    return json(res, 200, { ok: true, settings: safeSettings(user), restarted: needsRestart, bindPending: bindChanged });
  }

  if (p === '/api/users' && req.method === 'GET') {
    if (!adminOnly()) return;
    const rows = db.prepare(`
      SELECT u.id, u.username, u.role, u.created_at,
        (SELECT COUNT(*) FROM conversations c WHERE c.user_id = u.id) AS conversations,
        (SELECT COUNT(*) FROM documents d WHERE d.user_id = u.id) AS documents,
        u.disabled
      FROM users u ORDER BY u.created_at
    `).all();
    return json(res, 200, rows);
  }
  if (p === '/api/users' && req.method === 'POST') {
    if (!adminOnly()) return;
    const { username, password, role } = JSON.parse((await readBody(req, 65536)).toString('utf8'));
    const u = String(username || '').trim();
    if (!/^[\w.@-]{3,40}$/.test(u)) return json(res, 400, { error: 'نام کاربری باید ۳ تا ۴۰ نویسهٔ معتبر باشد' });
    if (typeof password !== 'string' || password.length < 6) return json(res, 400, { error: 'گذرواژه باید حداقل ۶ نویسه باشد' });
    if (findUser(u)) return json(res, 409, { error: 'این نام کاربری وجود دارد' });
    const id = createUser(u, password, role === 'admin' ? 'admin' : 'user');
    return json(res, 201, { user: getUser(id) });
  }
  const userMatch = p.match(/^\/api\/users\/([\w-]+)$/);
  if (userMatch) {
    const id = userMatch[1];
    const target = getUser(id);
    if (!target) return json(res, 404, { error: 'کاربر یافت نشد' });
    if (req.method === 'DELETE') {
      if (!adminOnly()) return;
      if (id === user.id) return json(res, 400, { error: 'حذف حساب خودتان ممکن نیست' });
      deleteUserCascade(id);
      return json(res, 200, { ok: true });
    }
    if (req.method === 'PATCH') {
      const body = JSON.parse((await readBody(req, 65536)).toString('utf8'));
      const isSelf = id === user.id;
      if (!isSelf && !isAdmin) return json(res, 403, { error: 'اجازهٔ ویرایش این کاربر را ندارید' });
      if (body.password !== undefined) {
        if (typeof body.password !== 'string' || body.password.length < 6) return json(res, 400, { error: 'گذرواژه باید حداقل ۶ نویسه باشد' });
        if (isSelf) {
          const full = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(id);
          if (!verifyPassword(String(body.currentPassword || ''), full.pass_hash)) return json(res, 400, { error: 'گذرواژهٔ فعلی نادرست است' });
        }
        db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(hashPassword(body.password), id);
      }
      if (body.role !== undefined && isAdmin && !isSelf) {
        db.prepare('UPDATE users SET role = ? WHERE id = ?').run(body.role === 'admin' ? 'admin' : 'user', id);
      }
      if (body.disabled !== undefined && isAdmin && !isSelf) {
        const disabled = body.disabled ? 1 : 0;
        db.prepare('UPDATE users SET disabled = ? WHERE id = ?').run(disabled, id);
        if (disabled) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
      }
      return json(res, 200, { user: getUser(id) });
    }
  }

  if (p === '/api/storage' && req.method === 'GET') {
    const dbSize = fileSize(path.join(DATA_ROOT, 'chat.db')) + fileSize(path.join(DATA_ROOT, 'chat.db-wal'));
    const out = {
      db: dbSize,
      uploads: dirSize(UPLOADS_DIR),
      models: dirSize(MODELS_DIR),
      internalModels: dirSize(INTERNAL_MODELS_DIR),
      exports: dirSize(exportsDir()),
      dataRoot: DATA_ROOT,
    };
    out.total = out.db + out.uploads + out.exports;
    if (isAdmin) {
      out.perUser = db.prepare(`
        SELECT u.username,
          (SELECT COUNT(*) FROM conversations c WHERE c.user_id = u.id) AS conversations,
          (SELECT COUNT(*) FROM documents d WHERE d.user_id = u.id) AS documents,
          (SELECT COALESCE(SUM(size),0) FROM documents d WHERE d.user_id = u.id) AS docBytes
        FROM users u ORDER BY u.created_at
      `).all();
    }
    return json(res, 200, out);
  }
  if (p === '/api/storage/cleanup' && req.method === 'POST') {
    if (!adminOnly()) return;
    const result = cleanupStorage();
    return json(res, 200, { ok: true, ...result });
  }

  if (p === '/api/backup' && req.method === 'GET') {
    if (!adminOnly()) return;
    const { createBackup } = await import('./backup.js');
    const buffer = await createBackup();
    const date = new Date().toISOString().slice(0, 10);
    res.writeHead(200, {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="gapyar-backup-${date}.zip"`,
      'Content-Length': buffer.length,
    });
    res.end(buffer);
    return;
  }

  if (p === '/api/restore' && req.method === 'POST') {
    if (!adminOnly()) return;
    const { restoreBackup } = await import('./backup.js');
    const body = await readBody(req, 512 * 1024 * 1024);
    if (!body.length) return json(res, 400, { error: 'فایل خالی است' });
    try {
      const restored = await restoreBackup(body);
      return json(res, 200, { ok: true, restored, needsRestart: restored.some((r) => String(r).includes('راه‌اندازی بعدی')) });
    } catch (err) {
      return json(res, 400, { error: String(err.message || err) });
    }
  }

  if (p === '/api/shutdown' && req.method === 'POST') {
    if (!adminOnly()) return;
    json(res, 200, { ok: true });
    shutdown();
    shutdownWhisper();
    setTimeout(() => process.exit(0), 400);
    return;
  }

  json(res, 404, { error: 'not found' });
}

async function waitForEmbed(shouldCancel) {
  const deadline = Date.now() + 240000;
  while (!status().embedReady) {
    if (typeof shouldCancel === 'function' && shouldCancel()) {
      throw Object.assign(new Error('cancelled'), { cancelled: true });
    }
    if (Date.now() > deadline) throw new Error('embedding model not ready');
    await new Promise((r) => setTimeout(r, 500));
  }
}

const server = http.createServer((req, res) => {
  route(req, res).catch((err) => {
    console.error(err);
    if (!res.headersSent) {
      if (err && (err.status === 413 || err.code === 'BODY_TOO_LARGE' || err.message === 'body too large')) {
        const limitMb = err.limit ? Math.round(err.limit / (1024 * 1024)) : null;
        const msg = limitMb
          ? `حجم فایل بیش از حد مجاز است (حداکثر ${limitMb} مگابایت).`
          : 'حجم فایل بیش از حد مجاز است.';
        json(res, 413, { error: msg });
      } else {
        json(res, 500, { error: String(err.message || err) });
      }
    } else res.end();
  });
});

let currentHost = HOST;
let currentPort = PORT;

function testBind(host, port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    let done = false;
    const finish = (ok) => { if (done) return; done = true; try { probe.close(); } catch {} resolve(ok); };
    probe.once('error', () => finish(false));
    probe.once('listening', () => finish(true));
    probe.listen(port, host);
  });
}

function bind(host, port) {
  return new Promise((resolve, reject) => {
    const onErr = (err) => { server.removeListener('listening', onOk); reject(err); };
    const onOk = () => { server.removeListener('error', onErr); resolve(); };
    server.once('error', onErr);
    server.once('listening', onOk);
    server.listen(port, host);
  });
}

async function rebindServer(newHost, newPort) {
  if (newHost === currentHost && newPort === currentPort) return;
  const oldHost = currentHost, oldPort = currentPort;
  await new Promise((resolve) => {
    let done = false;
    const finish = () => { if (!done) { done = true; resolve(); } };
    server.close(finish);
    try { server.closeAllConnections(); } catch {}
    setTimeout(finish, 1500);
  });
  try {
    await bind(newHost, newPort);
    currentHost = newHost; currentPort = newPort;
    console.log(`گپ‌یار rebound to http://${newHost}:${newPort}`);
  } catch (err) {
    console.error(`rebind to ${newHost}:${newPort} failed (${err.message}); reverting to ${oldHost}:${oldPort}`);
    try { await bind(oldHost, oldPort); currentHost = oldHost; currentPort = oldPort; saveConfig({ host: oldHost, port: oldPort }); } catch (e) { console.error('revert failed:', e.message); }
    throw err;
  }
}

function startup() {
  db.prepare("UPDATE documents SET status = 'error', error = 'پردازش ناتمام ماند؛ سند را دوباره آپلود کنید', stage = NULL WHERE status = 'processing'").run();
  cleanSessions();
  runRetention();
  setInterval(runRetention, 86400000).unref();
  console.log(`گپ‌یار running at http://${currentHost}:${currentPort} (data: ${DATA_ROOT})`);
  if (!process.env.GAPYAR_TEST_NO_MODELS) {
    startLlama();
    startWhisper();
  }
  if (process.env.GAPYAR_NO_BROWSER) {
    console.log('[startup] browser launch suppressed by launcher');
  } else {
    spawn('cmd', ['/c', 'start', '', `http://${currentHost}:${currentPort}`], { stdio: 'ignore', detached: true }).unref();
  }
}

bind(HOST, PORT).then(startup).catch((err) => {
  console.error(`server bind failed: ${err.message}`);
  shutdown(); shutdownWhisper();
  process.exit(1);
});

process.on('SIGINT', () => { shutdown(); shutdownWhisper(); process.exit(0); });
process.on('SIGTERM', () => { shutdown(); shutdownWhisper(); process.exit(0); });
process.on('exit', () => { shutdown(); shutdownWhisper(); });

