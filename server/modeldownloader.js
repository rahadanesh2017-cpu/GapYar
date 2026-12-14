import fs from 'node:fs';
import path from 'node:path';
import { MODELS_DIR } from './paths.js';

const downloads = new Map(); // id -> { url, name, received, total, status, error, startedAt }

let seq = 0;

function nextId() {
  return 'dl-' + (++seq);
}

export function downloadStatus() {
  return [...downloads.values()].map((d) => ({ ...d }));
}

export function startModelDownload(url, name) {
  const target = String(url || '').trim();
  const fileName = String(name || '').trim().replace(/[\\/:*?"<>|]/g, '_');
  if (!/^https?:\/\//.test(target)) throw new Error('آدرس باید http/https باشد');
  if (!fileName) throw new Error('نام فایل الزامی است');
  if (!fileName.toLowerCase().endsWith('.gguf')) throw new Error('فایل باید .gguf باشد');

  const id = nextId();
  const dest = path.join(MODELS_DIR, fileName);
  downloads.set(id, { id, url: target, name: fileName, received: 0, total: 0, status: 'downloading', error: null, startedAt: Date.now() });

  // Run the download in the background (no top-level await needed).
  runDownload(id, target, dest, fileName).catch(() => {});

  return id;
}

async function runDownload(id, url, dest, fileName) {
  const rec = downloads.get(id);
  try {
    const res = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(0) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const total = Number(res.headers.get('content-length') || 0);
    rec.total = total;
    const stream = res.body.getReader();
    const out = fs.createWriteStream(dest);
    let received = 0;
    while (true) {
      const { done, value } = await stream.read();
      if (done) break;
      await new Promise((resolve, reject) => out.write(value, (e) => (e ? reject(e) : resolve())));
      received += value.length;
      rec.received = received;
    }
    await new Promise((resolve, reject) => out.end((e) => (e ? reject(e) : resolve())));
    rec.status = 'done';
    rec.received = received;
  } catch (err) {
    rec.status = 'error';
    rec.error = String(err.message || err);
    try { fs.unlinkSync(dest); } catch {}
  }
}

// Clean up finished downloads older than 10 minutes.
export function pruneDownloads() {
  const now = Date.now();
  for (const [id, d] of downloads) {
    if ((d.status === 'done' || d.status === 'error') && now - d.startedAt > 600000) downloads.delete(id);
  }
}
