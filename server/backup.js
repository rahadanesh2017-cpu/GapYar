import fs from 'node:fs';
import path from 'node:path';
import JSZip from 'jszip';
import { DATA_ROOT } from './paths.js';

const EXCLUDE_DIRS = new Set(['logs', 'restore-incoming', 'pre-migration-backups']);

// Create a ZIP of the data folder (excluding logs and pending restores).
export async function createBackup() {
  const zip = new JSZip();
  const root = DATA_ROOT;
  const walk = (dir, rel) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      const relPath = rel ? rel + '/' + entry.name : entry.name;
      if (entry.isDirectory()) {
        if (EXCLUDE_DIRS.has(entry.name)) continue;
        walk(full, relPath);
      } else if (entry.isFile()) {
        // Skip SQLite sidecar files; chat.db is the source of truth.
        if (/^chat\.db-(wal|shm)$/.test(entry.name)) continue;
        zip.file(relPath, fs.readFileSync(full));
      }
    }
  };
  walk(root, '');
  const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
  return buffer;
}

// Restore a backup ZIP. Non-database files are applied immediately; the
// database is staged in data/restore-incoming/chat.db and applied on the next
// server startup (see db.js).
export async function restoreBackup(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const names = Object.keys(zip.files).filter((n) => !zip.files[n].dir);

  const hasDb = names.some((n) => n === 'chat.db');
  const hasConfig = names.some((n) => n === 'config.json');
  if (!hasDb && !hasConfig) {
    throw new Error('این فایل یک نسخه پشتیبان معتبر گپ‌یار نیست');
  }

  const restored = [];
  const incomingDir = path.join(DATA_ROOT, 'restore-incoming');
  fs.mkdirSync(incomingDir, { recursive: true });

  for (const name of names) {
    const entry = zip.files[name];
    const content = await entry.async('nodebuffer');
    const dest = path.join(DATA_ROOT, name);
    const safe = path.resolve(dest);
    if (!safe.startsWith(path.resolve(DATA_ROOT))) continue;

    if (name === 'chat.db') {
      fs.writeFileSync(path.join(incomingDir, 'chat.db'), content);
      restored.push('chat.db (در راه‌اندازی بعدی)');
    } else {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, content);
      restored.push(name);
    }
  }
  return restored;
}
