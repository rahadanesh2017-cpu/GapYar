// Which file extensions the RAG pipeline can ingest. Kept free of I/O so both
// the server and the folder scanner (and their tests) can share one list.
import path from 'node:path';

export const TEXT_EXTS = new Set(['txt', 'md', 'markdown', 'csv', 'log', 'json', 'xml', 'yaml', 'yml', 'ini', 'cfg', 'conf', 'tex', 'rst', 'css']);
export const HTML_EXTS = new Set(['html', 'htm']);
export const CODE_EXTS = new Set(['py', 'c', 'h', 'cpp', 'hpp', 'cc', 'js', 'ts', 'jsx', 'tsx', 'java', 'cs', 'go', 'rs', 'php', 'rb', 'swift', 'kt', 'sh', 'bat', 'ps1', 'sql', 'r', 'm', 'pl', 'lua', 'asm', 's', 'cmake', 'mak', 'makefile', 'gradle', 'vb', 'dart', 'scala', 'ex', 'erl', 'hs']);
export const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'bmp', 'webp', 'tif', 'tiff']);

export function supportedExt(name) {
  const ext = path.extname(String(name || '')).slice(1).toLowerCase();
  if (ext === 'pdf' || ext === 'docx') return ext;
  if (TEXT_EXTS.has(ext) || HTML_EXTS.has(ext) || CODE_EXTS.has(ext) || IMAGE_EXTS.has(ext)) return ext;
  return null;
}
