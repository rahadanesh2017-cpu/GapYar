// Folder scanning for bulk document import. Pure filesystem helpers with no
// database or model dependencies, so they are safe to unit-test.
import fsp from 'node:fs/promises';
import path from 'node:path';
import { supportedExt } from './filetypes.js';

// Directories that never hold user documents and would otherwise flood the
// list with source files, caches, or VCS metadata.
const SKIP_DIRS = new Set([
  'node_modules', '.git', '.svn', '.hg', '__pycache__', '.idea', '.vscode',
  '$RECYCLE.BIN', 'System Volume Information',
]);

/**
 * Walk `root` asynchronously so a huge folder (or a slow network drive) never
 * blocks the server. Collects up to `maxFiles` supported document files while
 * still counting every match, and can be cancelled through `shouldStop`.
 *
 * @param {string} root absolute directory path
 * @param {{
 *   maxFiles?: number, maxDepth?: number, maxFileBytes?: number,
 *   onProgress?: (p: {dirs: number, matched: number, kept: number}) => void,
 *   shouldStop?: () => boolean,
 * }} opts
 * @returns {Promise<{
 *   files: Array<{rel: string, name: string, ext: string, size: number, mtime: number}>,
 *   skipped: {unsupported: number, tooBig: number, unreadable: number},
 *   truncated: boolean, matched: number, dirs: number, cancelled: boolean
 * }>}
 */
export async function scanDocuments(root, opts = {}) {
  const maxFiles = Math.max(1, Number(opts.maxFiles) || 2000);
  const maxDepth = Number.isInteger(opts.maxDepth) ? Math.max(0, opts.maxDepth) : 8;
  const maxFileBytes = Math.max(0, Number(opts.maxFileBytes) || 0);
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : null;
  const shouldStop = typeof opts.shouldStop === 'function' ? opts.shouldStop : () => false;

  const files = [];
  const skipped = { unsupported: 0, tooBig: 0, unreadable: 0 };
  let matched = 0;
  let dirs = 0;
  let truncated = false;
  let cancelled = false;

  const queue = [{ dir: path.resolve(root), rel: '', depth: 0 }];
  while (queue.length) {
    if (shouldStop()) { cancelled = true; break; }
    const { dir, rel: relDir, depth } = queue.shift();
    dirs++;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      skipped.unreadable++;
      onProgress?.({ dirs, matched, kept: files.length });
      continue;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name, 'fa'));
    for (const entry of entries) {
      if (shouldStop()) { cancelled = true; break; }
      const name = entry.name;
      if (name.startsWith('.')) continue;
      const full = path.join(dir, name);
      const rel = relDir ? relDir + '/' + name : name;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(name) || depth >= maxDepth) continue;
        queue.push({ dir: full, rel, depth: depth + 1 });
        continue;
      }
      if (!entry.isFile()) continue; // skip symlinks, sockets, devices
      const ext = supportedExt(name);
      if (!ext) { skipped.unsupported++; continue; }
      let stat;
      try { stat = await fsp.stat(full); } catch { skipped.unreadable++; continue; }
      if (maxFileBytes && stat.size > maxFileBytes) { skipped.tooBig++; continue; }
      matched++;
      if (files.length < maxFiles) files.push({ rel, name, ext, size: stat.size, mtime: stat.mtimeMs });
      else truncated = true;
    }
    onProgress?.({ dirs, matched, kept: files.length });
    // Yield to the event loop periodically so chat requests stay responsive.
    if (dirs % 20 === 0) await new Promise((resolve) => setImmediate(resolve));
    if (cancelled) break;
  }

  files.sort((a, b) => a.rel.localeCompare(b.rel, 'fa'));
  return { files, skipped, truncated, matched, dirs, cancelled };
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
