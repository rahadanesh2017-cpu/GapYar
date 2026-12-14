import { randomUUID } from 'node:crypto';
import db from './db.js';
import { detectRemember, memoryPrompt } from './memoryproto.js';

export { detectRemember, memoryPrompt };

const MAX_PER_USER = 300;

export function addMemory({ userId, projectId = null, content, kind = 'fact', sourceConv = null }) {
  const text = String(content || '').trim().replace(/\s+/g, ' ');
  if (!text) throw new Error('متن حافظه خالی است');
  const clean = text.slice(0, 1000);
  const existing = db.prepare(
    'SELECT id FROM memories WHERE user_id = ? AND content = ? AND IFNULL(project_id, \'\') = ?'
  ).get(userId, clean, projectId || '');
  if (existing) return { id: existing.id, content: clean, duplicate: true };
  const id = randomUUID();
  db.prepare('INSERT INTO memories (id, user_id, project_id, content, kind, source_conv, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, userId, projectId || null, clean, kind === 'preference' ? 'preference' : 'fact', sourceConv || null, Date.now());
  pruneMemories(userId);
  return { id, content: clean, duplicate: false };
}

export function listMemories(userId, projectId = null, limit = 200) {
  if (projectId) {
    return db.prepare(
      'SELECT id, project_id, content, kind, source_conv, created_at FROM memories WHERE user_id = ? AND (project_id = ? OR project_id IS NULL) ORDER BY created_at DESC LIMIT ?'
    ).all(userId, projectId, limit);
  }
  return db.prepare(
    'SELECT id, project_id, content, kind, source_conv, created_at FROM memories WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
  ).all(userId, limit);
}

export function deleteMemory(userId, id) {
  const info = db.prepare('DELETE FROM memories WHERE id = ? AND user_id = ?').run(id, userId);
  return info.changes > 0;
}

export function clearMemories(userId, projectId = null) {
  if (projectId) {
    const info = db.prepare('DELETE FROM memories WHERE user_id = ? AND project_id = ?').run(userId, projectId);
    return info.changes;
  }
  const info = db.prepare('DELETE FROM memories WHERE user_id = ?').run(userId);
  return info.changes;
}

export function pruneMemories(userId, max = MAX_PER_USER) {
  const count = db.prepare('SELECT COUNT(*) AS n FROM memories WHERE user_id = ?').get(userId).n;
  if (count <= max) return 0;
  const extra = db.prepare(
    'SELECT id FROM memories WHERE user_id = ? ORDER BY created_at ASC LIMIT ?'
  ).all(userId, count - max);
  const del = db.prepare('DELETE FROM memories WHERE id = ?');
  for (const row of extra) del.run(row.id);
  return extra.length;
}

// Called for every chat turn: stores an explicit "remember ..." request.
export function captureFromMessage({ userId, projectId = null, conversationId = null, message }) {
  const hit = detectRemember(message);
  if (!hit) return null;
  try {
    return addMemory({ userId, projectId, content: hit.content, kind: hit.kind, sourceConv: conversationId });
  } catch (err) {
    console.error('memory capture:', err.message);
    return null;
  }
}
