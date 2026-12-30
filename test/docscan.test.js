import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scanDocuments, safeResolveInside } from '../server/docscan.js';
import { supportedExt } from '../server/filetypes.js';

function makeTree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'gapyar-scan-'));
  fs.mkdirSync(path.join(root, 'docs', 'nested'), { recursive: true });
  fs.mkdirSync(path.join(root, 'node_modules'), { recursive: true });
  fs.mkdirSync(path.join(root, '.hidden'), { recursive: true });
  fs.writeFileSync(path.join(root, 'readme.md'), 'hello');
  fs.writeFileSync(path.join(root, 'docs', 'report.pdf'), 'x'.repeat(10));
  fs.writeFileSync(path.join(root, 'docs', 'nested', 'notes.txt'), 'note');
  fs.writeFileSync(path.join(root, 'docs', 'image.png'), 'img');
  fs.writeFileSync(path.join(root, 'program.exe'), 'nope');
  fs.writeFileSync(path.join(root, 'archive.zip'), 'nope');
  fs.writeFileSync(path.join(root, 'node_modules', 'pkg.js'), 'nope');
  fs.writeFileSync(path.join(root, '.hidden', 'secret.txt'), 'nope');
  fs.writeFileSync(path.join(root, '.dotfile.txt'), 'nope');
  return root;
}

test('supportedExt recognises documents, text, code and images', () => {
  assert.equal(supportedExt('Report.PDF'), 'pdf');
  assert.equal(supportedExt('letter.docx'), 'docx');
  assert.equal(supportedExt('notes.md'), 'md');
  assert.equal(supportedExt('main.py'), 'py');
  assert.equal(supportedExt('scan.JPEG'), 'jpeg');
  assert.equal(supportedExt('data.xlsx'), null);
  assert.equal(supportedExt('program.exe'), null);
  assert.equal(supportedExt(''), null);
  assert.equal(supportedExt(null), null);
});

test('scanDocuments finds supported files recursively and skips the rest', () => {
  const root = makeTree();
  try {
    const out = scanDocuments(root);
    const rels = out.files.map((f) => f.rel).sort();
    assert.deepEqual(rels, ['docs/image.png', 'docs/nested/notes.txt', 'docs/report.pdf', 'readme.md']);
    const pdf = out.files.find((f) => f.rel === 'docs/report.pdf');
    assert.equal(pdf.name, 'report.pdf');
    assert.equal(pdf.ext, 'pdf');
    assert.equal(pdf.size, 10);
    assert.equal(typeof pdf.mtime, 'number');
    assert.ok(pdf.mtime > 0);
    assert.equal(out.skipped.unsupported, 2);
    assert.equal(out.skipped.tooBig, 0);
    assert.equal(out.truncated, false);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('scanDocuments filters by size, caps the list and honours depth', () => {
  const root = makeTree();
  try {
    const big = scanDocuments(root, { maxFileBytes: 3 });
    assert.deepEqual(big.files.map((f) => f.rel), ['docs/image.png']);
    assert.equal(big.skipped.tooBig, 3);

    const capped = scanDocuments(root, { maxFiles: 2 });
    assert.equal(capped.files.length, 2);
    assert.equal(capped.truncated, true);

    const shallow = scanDocuments(root, { maxDepth: 0 });
    assert.deepEqual(shallow.files.map((f) => f.rel), ['readme.md']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('scanDocuments returns empty on a missing directory', () => {
  const out = scanDocuments(path.join(os.tmpdir(), 'gapyar-does-not-exist-' + Date.now()));
  assert.deepEqual(out.files, []);
  assert.equal(out.skipped.unreadable, 1);
});

test('safeResolveInside keeps files inside the folder and rejects escapes', () => {
  const root = path.resolve(os.tmpdir(), 'gapyar-root');
  assert.equal(safeResolveInside(root, 'a.txt'), path.join(root, 'a.txt'));
  assert.equal(safeResolveInside(root, 'sub/a.txt'), path.join(root, 'sub', 'a.txt'));
  assert.equal(safeResolveInside(root, '../outside.txt'), null);
  assert.equal(safeResolveInside(root, 'sub/../../outside.txt'), null);
  assert.equal(safeResolveInside(root, path.resolve(os.tmpdir(), 'other.txt')), null);
  assert.equal(safeResolveInside(root, ''), null);
});
