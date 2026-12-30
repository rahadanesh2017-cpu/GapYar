import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gapyar-db-backup-'));
process.env.GAPYAR_DATA_DIR = tmp;
const dbPath = path.join(tmp, 'chat.db');

// Build a small pre-migration schema that is missing the newer columns.
const oldDb = new DatabaseSync(dbPath);
oldDb.exec(`
PRAGMA foreign_keys = OFF;
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  created_at INTEGER NOT NULL
);
CREATE TABLE conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE documents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  ext TEXT NOT NULL,
  size INTEGER NOT NULL,
  chunks INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'processing',
  error TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conv_id TEXT NOT NULL,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id TEXT NOT NULL,
  idx INTEGER NOT NULL,
  content TEXT NOT NULL,
  embedding BLOB
);
INSERT INTO users (id, username, pass_hash, role, created_at)
VALUES ('u1', 'admin', 'hash', 'admin', 1000);
INSERT INTO documents (id, name, ext, size, chunks, status, created_at)
VALUES ('d1', 'old.txt', 'txt', 12, 0, 'ready', 1000);
`);
oldDb.close();

const dbModule = await import('../server/db.js');
const db = dbModule.default;

after(() => {
  try { db.close(); } catch {}
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch {}
});

test('creates a pre-migration snapshot, migrates the schema and keeps data', () => {
  const backupDir = path.join(tmp, 'pre-migration-backups');
  const backups = fs.readdirSync(backupDir).filter((name) => name.endsWith('.db'));
  assert.equal(backups.length, 1);

  const columns = db.prepare('PRAGMA table_info(documents)').all().map((c) => c.name);
  for (const column of ['user_id', 'project_id', 'progress', 'stage', 'hash', 'source_path']) {
    assert.ok(columns.includes(column), `documents.${column} should exist after migration`);
  }

  const row = db.prepare('SELECT name, status FROM documents WHERE id = ?').get('d1');
  assert.equal(row.name, 'old.txt');
  assert.equal(row.status, 'ready');

  const backupPath = path.join(backupDir, backups[0]);
  const backup = new DatabaseSync(backupPath, { readOnly: true });
  try {
    const oldColumns = backup.prepare('PRAGMA table_info(documents)').all().map((c) => c.name);
    assert.ok(!oldColumns.includes('hash'), 'backup should contain the old schema');
    assert.ok(!oldColumns.includes('source_path'), 'backup should contain the old schema');
    const oldRow = backup.prepare('SELECT name FROM documents WHERE id = ?').get('d1');
    assert.equal(oldRow.name, 'old.txt');
  } finally {
    backup.close();
  }
});

test('a second startup on the migrated database does not add another snapshot', () => {
  const backupDir = path.join(tmp, 'pre-migration-backups');
  const before = fs.readdirSync(backupDir).filter((name) => name.endsWith('.db')).length;
  assert.equal(before, 1);

  execFileSync(process.execPath, ['--input-type=module', '-e', "import('./server/db.js').then(() => process.exit(0))"], {
    cwd: ROOT,
    env: { ...process.env, GAPYAR_DATA_DIR: tmp },
    timeout: 30000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const after = fs.readdirSync(backupDir).filter((name) => name.endsWith('.db')).length;
  assert.equal(after, before);
});
