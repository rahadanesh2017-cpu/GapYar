// Folder scanning for bulk document import. Pure filesystem helpers with no
// database or model dependencies, so they are safe to unit-test.
import fs from 'node:fs';
import path from 'node:path';
import { supportedExt } from './filetypes.js';

// Directories that never hold user documents and would otherwise flood the
// list with source files, caches, or VCS metadata.
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', '__pycache__', '.idea', '.vscode',
  '$RECYCLE.BIN', 'System Volume Information',
]);

/**
 * Walk `root` recursively and return supported document files.
 * @param {string} root absolute directory path
 * @param {{maxFiles?: number, maxDepth?: number, maxFileBytes?: number}} opts
 * @returns {{files: Array<{rel: string, name: string, ext: string, size: number, mtime: number}>, skipped: {unsupported: number, tooBig: number, unreadable: number}, truncated: boolean}}
 */
export function scanDocuments(root, opts = {}) {
  const maxFiles = Math.max(1, Number(opts.maxFiles) || 2000);
  const maxDepth = Number.isInteger(opts.maxDepth) ? Math.max(0, opts.maxDepth) : 8;
  const maxFileBytes = Math.max(0, Number(opts.maxFileBytes) || 0);
  const files = [];
  const skipped = { unsupported: 0, tooBig: 0, unreadable: 0 };
  let truncated = false;

  const walk = (dir, relDir, depth) => {
    if (files.length >= maxFiles) { truncated = true; return; }
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { skipped.unreadable++; return; }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'fa'));
    for (const entry of entries) {
      if (files.length >= maxFiles) { truncated = true; return; }
      const name = entry.name;
      if (name.startsWith('.')) continue;
      const full = path.join(dir, name);
      const rel = relDir ? relDir + '/' + name : name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(name) || depth >= maxDepth) continue;
        walk(full, rel, depth + 1);
        continue;
      }
      if (!entry.isFile()) continue; // skip symlinks, sockets, devices
      const ext = supportedExt(name);
      if (!ext) { skipped.unsupported++; continue; }
      let stat;
      try { stat = fs.statSync(full); } catch { skipped.unreadable++; continue; }
      if (maxFileBytes && stat.size > maxFileBytes) { skipped.tooBig++; continue; }
      files.push({ rel, name, ext, size: stat.size, mtime: stat.mtimeMs });
    }
  };

  walk(path.resolve(root), '', 0);
  files.sort((a, b) => a.rel.localeCompare(b.rel, 'fa'));
  return { files, skipped, truncated };
}

/**
 * Resolve a path relative to `root`, returning null if it escapes the folder
 * (e.g. `../secret`, an absolute path, or a Windows drive-relative path).
 */
export function safeResolveInside(root, rel) {
  const rootAbs = path.resolve(root);
  const target = path.resolve(rootAbs, String(rel || ''));
  const relative = path.relative(rootAbs, target);
  if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
  return target;
}

/** Map of supported extension -> true, for fast repeated checks. */
export function isSupportedFile(name) {
  return Boolean(supportedExt(name));
}
