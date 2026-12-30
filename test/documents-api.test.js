import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'server', 'index.js');

let tmpRoot;
let dataDir;
let scanRoot;
let base;
let child;
let logs = '';
let adminCookie;
let userCookie;
let uploadedDocId;

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const port = srv.address().port;
      srv.close(() => resolve(port));
    });
  });
}

function cookieFrom(res) {
  const list = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie') || ''];
  const first = list.find((c) => c && c.includes('=')) || '';
  return first.split(';')[0];
}

async function req(p, opts = {}) {
  const headers = { ...(opts.headers || {}) };
  if (opts.cookie) headers.Cookie = opts.cookie;
  let body = opts.body;
  if (body !== undefined && typeof body !== 'string' && !Buffer.isBuffer(body)) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(body);
  }
  const res = await fetch(base + p, { method: opts.method || 'GET', headers, body });
  const text = await res.text();
  let data;
  try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data, cookie: cookieFrom(res) };
}

async function waitFor(fn, timeoutMs = 8000, intervalMs = 100) {
  const deadline = Date.now() + timeoutMs;
  let last;
  while (Date.now() < deadline) {
    last = await fn();
    if (last) return last;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  throw new Error('timed out waiting; last=' + JSON.stringify(last));
}

async function scanAndWait(dirPath, cookie) {
  const start = await req('/api/documents/scan', { method: 'POST', cookie, body: { path: dirPath } });
  assert.equal(start.status, 202, JSON.stringify(start.data));
  assert.ok(start.data.jobId);
  const done = await waitFor(async () => {
    const r = await req('/api/documents/scan/' + start.data.jobId, { cookie });
    return r.status === 200 && r.data.status !== 'running' ? r.data : null;
  });
  return done;
}

before(async () => {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'gapyar-api-'));
  dataDir = path.join(tmpRoot, 'data');
  scanRoot = path.join(tmpRoot, 'docs');
  fs.mkdirSync(path.join(scanRoot, 'sub'), { recursive: true });
  fs.mkdirSync(path.join(scanRoot, 'node_modules'), { recursive: true });
  fs.mkdirSync(path.join(scanRoot, '.hidden'), { recursive: true });
  fs.writeFileSync(path.join(scanRoot, 'a.txt'), 'hello world from api test');
  fs.writeFileSync(path.join(scanRoot, 'sub', 'b.md'), '# Notes\nhello from markdown');
  fs.writeFileSync(path.join(scanRoot, 'empty.txt'), '');
  fs.writeFileSync(path.join(scanRoot, 'skip.exe'), 'binary');
  fs.writeFileSync(path.join(scanRoot, 'node_modules', 'x.js'), 'ignored');
  fs.writeFileSync(path.join(scanRoot, '.hidden', 'secret.txt'), 'ignored');
  fs.writeFileSync(path.join(tmpRoot, 'outside.txt'), 'must stay outside');

  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  child = spawn(process.execPath, [SERVER], {
    cwd: ROOT,
    env: {
      ...process.env,
      GAPYAR_DATA_DIR: dataDir,
      GAPYAR_HOST: '127.0.0.1',
      GAPYAR_PORT: String(port),
      GAPYAR_NO_BROWSER: '1',
      GAPYAR_TEST_NO_MODELS: '1',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stdout.on('data', (d) => { logs += d.toString(); });
  child.stderr.on('data', (d) => { logs += d.toString(); });

  await waitFor(async () => {
    if (child.exitCode !== null) throw new Error('server exited early: ' + logs);
    try {
      const r = await req('/api/auth/me');
      return r.status === 200;
    } catch { return false; }
  }, 15000, 150);

  const setup = await req('/api/auth/setup', {
    method: 'POST', body: { username: 'admin', password: 'admin-pass-1' },
  });
  assert.equal(setup.status, 201, JSON.stringify(setup.data));
  adminCookie = setup.cookie;
  assert.ok(adminCookie);
});

after(async () => {
  try {
    if (adminCookie) await req('/api/shutdown', { method: 'POST', cookie: adminCookie });
  } catch {}
  if (child && child.exitCode === null) {
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try { child.kill(); } catch {}
        resolve();
      }, 2500);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
    });
  }
  if (child && child.exitCode === null) {
    try { child.kill('SIGKILL'); } catch {}
  }
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch {}
});

test('scan and import are admin-only by default and can be enabled for users', async () => {
  const rel = await req('/api/documents/scan', { method: 'POST', cookie: adminCookie, body: { path: 'relative/path' } });
  assert.equal(rel.status, 400);

  const missing = await req('/api/documents/scan', { method: 'POST', cookie: adminCookie, body: { path: path.join(tmpRoot, 'nope') } });
  assert.equal(missing.status, 400);

  const created = await req('/api/users', {
    method: 'POST', cookie: adminCookie, body: { username: 'user1', password: 'user1-pass-1' },
  });
  assert.equal(created.status, 201, JSON.stringify(created.data));
  const login = await req('/api/auth/login', { method: 'POST', body: { username: 'user1', password: 'user1-pass-1' } });
  assert.equal(login.status, 200);
  userCookie = login.cookie;

  const deniedScan = await req('/api/documents/scan', { method: 'POST', cookie: userCookie, body: { path: scanRoot } });
  assert.equal(deniedScan.status, 403);
  assert.match(deniedScan.data.error, /اسکن پوشه فقط برای مدیر فعال است/);
  const deniedImport = await req('/api/documents/import', {
    method: 'POST', cookie: userCookie, body: { dir: scanRoot, files: ['a.txt'] },
  });
  assert.equal(deniedImport.status, 403);
  const deniedBrowse = await req('/api/documents/browse-folder', { method: 'POST', cookie: userCookie });
  assert.equal(deniedBrowse.status, 403);

  const settings = await req('/api/settings', { method: 'GET', cookie: userCookie });
  assert.equal(settings.status, 200);
  assert.equal(settings.data.usersCanScanFolders, false);

  const saved = await req('/api/settings', {
    method: 'POST', cookie: adminCookie, body: { usersCanScanFolders: true },
  });
  assert.equal(saved.status, 200, JSON.stringify(saved.data));
  assert.equal(saved.data.settings.usersCanScanFolders, true);

  const allowedScan = await req('/api/documents/scan', { method: 'POST', cookie: userCookie, body: { path: scanRoot } });
  assert.equal(allowedScan.status, 202, JSON.stringify(allowedScan.data));
  const finished = await waitFor(async () => {
    const r = await req('/api/documents/scan/' + allowedScan.data.jobId, { cookie: userCookie });
    return r.status === 200 && r.data.status !== 'running' ? r.data : null;
  });
  assert.equal(finished.status, 'done');

  // Turn the option back off so the rest of the tests run as the default admin-only setup.
  const off = await req('/api/settings', { method: 'POST', cookie: adminCookie, body: { usersCanScanFolders: false } });
  assert.equal(off.data.settings.usersCanScanFolders, false);
});

test('folder scan runs asynchronously and reports the found files', async () => {
  const out = await scanAndWait(scanRoot, adminCookie);
  assert.equal(out.status, 'done');
  assert.deepEqual(out.files.map((f) => f.rel), ['a.txt', 'empty.txt', 'sub/b.md']);
  assert.equal(out.skipped.unsupported, 1);
  assert.equal(out.truncated, false);
  assert.equal(out.matched, 3);
  for (const f of out.files) assert.equal(f.existing, null);

  const unknown = await req('/api/documents/scan/does-not-exist', { cookie: adminCookie });
  assert.equal(unknown.status, 404);
  const cancelUnknown = await req('/api/documents/scan/does-not-exist/cancel', { method: 'POST', cookie: adminCookie });
  assert.equal(cancelUnknown.status, 404);
});

test('import validates files, blocks path escapes and empty files, and reports progress', async () => {
  const empty = await req('/api/documents/import', { method: 'POST', cookie: adminCookie, body: { dir: scanRoot, files: [] } });
  assert.equal(empty.status, 400);
  const badDir = await req('/api/documents/import', { method: 'POST', cookie: adminCookie, body: { dir: 'docs', files: ['a.txt'] } });
  assert.equal(badDir.status, 400);

  const r = await req('/api/documents/import', {
    method: 'POST', cookie: adminCookie,
    body: {
      dir: scanRoot,
      files: ['a.txt', 'sub/b.md', 'empty.txt', 'skip.exe', '../outside.txt', 'missing.txt'],
    },
  });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual(r.data.imported.map((d) => d.rel).sort(), ['a.txt', 'sub/b.md']);
  assert.equal(r.data.failed.length, 4);
  const byRel = Object.fromEntries(r.data.failed.map((f) => [f.rel, f]));
  assert.match(byRel['empty.txt'].error, /فایل خالی/);
  assert.match(byRel['skip.exe'].error, /پشتیبانی/);
  assert.match(byRel['../outside.txt'].error, /نامعتبر/);
  assert.match(byRel.missing?.error || byRel['missing.txt'].error, /پیدا نشد/);

  const list = await req('/api/documents', { cookie: adminCookie });
  assert.equal(list.status, 200);
  assert.equal(list.data.length, 2);
  const a = list.data.find((d) => d.name === 'a.txt');
  const b = list.data.find((d) => d.name === 'b.md');
  assert.equal(a.source_path, 'a.txt');
  assert.equal(b.source_path, 'sub/b.md');
  assert.equal(a.status, 'processing');
  assert.equal(typeof a.progress, 'number');
  assert.ok('stage' in a);
  // The first queued job starts immediately and shows the preparation stage;
  // the model is not running in tests, so it stays in that stage.
  const running = list.data.find((d) => d.status === 'processing' && d.stage === 'آماده‌سازی');
  assert.ok(running, 'one document should be in the آماده‌سازی stage: ' + JSON.stringify(list.data.map((d) => [d.name, d.status, d.stage])));

  const queue = await req('/api/documents/queue-status', { cookie: adminCookie });
  assert.equal(queue.status, 200);
  assert.equal(queue.data.processing, 2);
});

test('scan marks already-added files and import rejects or replaces exact duplicates', async () => {
  const out = await scanAndWait(scanRoot, adminCookie);
  assert.equal(out.files.find((f) => f.rel === 'a.txt').existing?.name, 'a.txt');
  assert.equal(out.files.find((f) => f.rel === 'empty.txt').existing, null);

  const dupe = await req('/api/documents/import', {
    method: 'POST', cookie: adminCookie, body: { dir: scanRoot, files: ['a.txt'] },
  });
  assert.equal(dupe.status, 201, JSON.stringify(dupe.data));
  assert.equal(dupe.data.imported.length, 0);
  assert.equal(dupe.data.failed.length, 1);
  assert.equal(dupe.data.failed[0].duplicate, true);
  assert.match(dupe.data.failed[0].error, /قبلاً اضافه شده/);

  const before = await req('/api/documents', { cookie: adminCookie });
  const oldId = before.data.find((d) => d.name === 'a.txt').id;

  const replaced = await req('/api/documents/import', {
    method: 'POST', cookie: adminCookie, body: { dir: scanRoot, files: ['a.txt'], replace: true },
  });
  assert.equal(replaced.status, 201, JSON.stringify(replaced.data));
  assert.equal(replaced.data.imported.length, 1);
  assert.equal(replaced.data.imported[0].replaced, true);
  assert.equal(replaced.data.replacedCount, 1);
  const newId = replaced.data.imported[0].id;
  assert.notEqual(newId, oldId);

  const after = await req('/api/documents', { cookie: adminCookie });
  assert.ok(!after.data.some((d) => d.id === oldId), 'old duplicate copy should be gone');
  assert.equal(after.data.filter((d) => d.name === 'a.txt').length, 1);
  assert.ok(after.data.some((d) => d.id === newId));

  // Uploading the same content through the single-file endpoint is rejected too.
  const dupUpload = await req('/api/documents?name=copy.txt', {
    method: 'POST', cookie: adminCookie, body: 'hello world from api test',
  });
  assert.equal(dupUpload.status, 409);
  assert.equal(dupUpload.data.duplicate, true);

  const upload = await req('/api/documents?name=uniq.txt', {
    method: 'POST', cookie: adminCookie, body: 'unique upload content ' + Date.now(),
  });
  assert.equal(upload.status, 201, JSON.stringify(upload.data));
  uploadedDocId = upload.data.id;
  assert.equal(upload.data.source_path, null);
});

test('queued or running documents can be cancelled, retried and deleted', async () => {
  const list = await req('/api/documents', { cookie: adminCookie });
  const processing = list.data.filter((d) => d.status === 'processing');
  assert.ok(processing.length >= 1);
  const target = processing[0];

  const cancel = await req('/api/documents/' + target.id + '/cancel', { method: 'POST', cookie: adminCookie });
  assert.ok(cancel.status === 200 || cancel.status === 202, JSON.stringify(cancel.data));
  assert.ok(cancel.data.state === 'cancelling' || cancel.data.state === 'queued' || cancel.data.state === 'cancelled');

  const cancelled = await waitFor(async () => {
    const r = await req('/api/documents', { cookie: adminCookie });
    const row = r.data.find((d) => d.id === target.id);
    return row && row.status === 'cancelled' ? row : null;
  }, 5000, 150);
  assert.equal(cancelled.chunks, 0);
  assert.equal(cancelled.progress, 0);
  assert.equal(cancelled.stage, null);

  const cancelAgain = await req('/api/documents/' + target.id + '/cancel', { method: 'POST', cookie: adminCookie });
  assert.equal(cancelAgain.status, 409);

  const retry = await req('/api/documents/' + target.id + '/retry', { method: 'POST', cookie: adminCookie });
  assert.equal(retry.status, 202, JSON.stringify(retry.data));

  const cancelledRow = await waitFor(async () => {
    const r = await req('/api/documents/' + target.id + '/cancel', { method: 'POST', cookie: adminCookie });
    return r.status === 202 || r.status === 200 ? r : null;
  });
  assert.ok(cancelledRow);

  const retryFailed = await req('/api/documents/retry-failed', { method: 'POST', cookie: adminCookie });
  assert.equal(retryFailed.status, 200, JSON.stringify(retryFailed.data));
  assert.ok(retryFailed.data.started >= 1);
  assert.ok(Array.isArray(retryFailed.data.ids));

  // Deleting a document removes it from the library.
  const del = await req('/api/documents/' + uploadedDocId, { method: 'DELETE', cookie: adminCookie });
  assert.equal(del.status, 200);
  const afterDel = await req('/api/documents', { cookie: adminCookie });
  assert.ok(!afterDel.data.some((d) => d.id === uploadedDocId));

  // Cancel whatever is still queued to leave a clean queue for shutdown.
  for (const d of afterDel.data.filter((x) => x.status === 'processing')) {
    await req('/api/documents/' + d.id + '/cancel', { method: 'POST', cookie: adminCookie });
  }
});
