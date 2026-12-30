const $ = (s) => document.querySelector(s);

const state = {
  user: null,
  isAdmin: false,
  conversations: [],
  activeId: null,
  messages: [],
  editingMessageId: null,
  streaming: false,
  abort: null,
  docs: [],
  projects: [],
  activeProjectId: null,
  attachedDocs: new Set(),
  docBatch: null,
  queueCount: 0,
  folderScan: {
    path: '', files: [], selected: new Set(), filter: '',
    ext: '', size: '', date: '', sort: 'rel',
    results: {}, flags: {}, jobId: null, scanning: false,
  },
  status: { chatReady: false, chatUnloaded: false, embedReady: false, vision: false },
  docsPoll: null,
  pendingImages: [],
  models: null,
  selectedModel: null,
  settings: null,
  agents: [],
  pendingAgent: '',
  pendingThinking: 'off',
  showThinking: localStorage.getItem('gapyar-show-thinking') !== '0',
  voiceOut: false,
  recording: false,
  about: null,
  modelBusy: false,
  lastUsage: null,
};

const ICON_CHAT = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2C6.48 2 2 6.02 2 11c0 2.5 1.16 4.76 3.05 6.36L4 22l4.9-2.45c.98.26 2.02.45 3.1.45 5.52 0 10-4.02 10-9S17.52 2 12 2z"/></svg>';
const ICON_EDIT = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04a1 1 0 0 0 0-1.41l-2.34-2.34a1 1 0 0 0-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z"/></svg>';
const ICON_TRASH = '<svg viewBox="0 0 24 24"><path fill="currentColor" d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z"/></svg>';

function escapeHtml(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function prettyModel(name) {
  if (!name) return '';
  const base = String(name).split(/[\\/]/).pop().replace(/\.gguf$/i, '');
  const quant = /^(UD|GGUF|Q\d.*|IQ\d.*|F16|F32|BF16|FP16|FP32|MXFP4.*|NVFP4.*)$/i;
  const kept = base.split('-').filter((p) => p && !quant.test(p));
  while (kept.length > 1 && /^\d{4,6}$/.test(kept[kept.length - 1])) kept.pop();
  return kept.join('-') || base;
}

function modelKey(ref) {
  return String(ref || '').split(/[\\/]/).pop().toLowerCase();
}

function sameModel(a, b) {
  return Boolean(a) && Boolean(b) && (a === b || modelKey(a) === modelKey(b));
}

function sourceLabel(f) {
  if (!f || !f.source || f.source === 'models') return '';
  return String(f.source).split(/[\\/]/).filter(Boolean).pop() || 'خارجی';
}

let toastTimer = null;
function toast(msg) {
  const el = $('#toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
}

function renderMath(tex, display) {
  if (window.katex) {
    try { return window.katex.renderToString(tex, { displayMode: display, throwOnError: false, output: 'html' }); }
    catch {}
  }
  return '<code class="math-fallback">' + escapeHtml(tex) + '</code>';
}

function makeTableHtml(rows) {
  if (!rows.length) return '';
  const head = rows[0];
  let h = '<div class="table-wrap"><table><thead><tr>';
  for (const c of head) h += '<th>' + c + '</th>';
  h += '</tr></thead><tbody>';
  for (const r of rows.slice(1)) {
    h += '<tr>';
    for (let ci = 0; ci < head.length; ci++) h += '<td>' + (r[ci] || '') + '</td>';
    h += '</tr>';
  }
  return h + '</tbody></table></div>';
}

function renderMarkdown(src) {
  const stash = [];
  const put = (html) => { stash.push(html); return '\u0000' + (stash.length - 1) + '\u0000'; };
  src = src.replace(/```[\w-]*\n?([\s\S]*?)(?:```|$)/g, (m, code) => put('<pre><code>' + escapeHtml(code.replace(/\n$/, '')) + '</code></pre>'));
  src = src.replace(/\$\$([\s\S]+?)\$\$/g, (m, tex) => put(renderMath(tex.trim(), true)));
  src = src.replace(/`([^`\n]+)`/g, (m, code) => put('<code>' + escapeHtml(code) + '</code>'));
  src = src.replace(/\$([^$\n]+?)\$/g, (m, tex) => put(renderMath(tex.trim(), false)));

  let html = escapeHtml(src);
  html = html.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  html = html.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em>$2</em>');
  html = html.replace(/\[([^\]]+)\]\((https?:[^)\s]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');

  const lines = html.split('\n');
  const out = [];
  let para = [];
  const flush = () => { if (para.length) { out.push('<p>' + para.join('<br>') + '</p>'); para = []; } };
  const parseRow = (l) => l.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trim();
    if (!t) { flush(); i++; continue; }
    if (t.includes('|') && i + 1 < lines.length && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      flush();
      const rows = [parseRow(lines[i])];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes('|')) { rows.push(parseRow(lines[i])); i++; }
      out.push(makeTableHtml(rows));
      continue;
    }
    const h = t.match(/^(#{1,4})\s+(.*)$/);
    if (h) { flush(); out.push('<h3>' + h[2] + '</h3>'); i++; continue; }
    if (/^\u0000\d+\u0000$/.test(t)) { flush(); out.push(t); i++; continue; }
    if (/^[-*]\s+/.test(t)) {
      flush();
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) { items.push('<li>' + lines[i].trim().replace(/^[-*]\s+/, '') + '</li>'); i++; }
      out.push('<ul>' + items.join('') + '</ul>');
      continue;
    }
    if (/^\d+[.)]\s+/.test(t)) {
      flush();
      const items = [];
      while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) { items.push('<li>' + lines[i].trim().replace(/^\d+[.)]\s+/, '') + '</li>'); i++; }
      out.push('<ol>' + items.join('') + '</ol>');
      continue;
    }
    para.push(t);
    i++;
  }
  flush();
  html = out.join('\n');
  return html.replace(/\u0000(\d+)\u0000/g, (m, n) => stash[Number(n)]);
}

function faDate(ts) {
  return new Date(ts).toLocaleDateString('fa-IR', { month: 'short', day: 'numeric' }) +
    ' ' + new Date(ts).toLocaleTimeString('fa-IR', { hour: '2-digit', minute: '2-digit' });
}

function faNum(n) {
  return Number(n || 0).toLocaleString('fa-IR');
}

function renderTokenMeter(usage) {
  const context = Number(state.status.contextSize || (usage && usage.context) || 0);
  const prompt = Number((usage && usage.prompt_tokens) || 0);
  const completion = Number((usage && usage.completion_tokens) || 0);
  const total = Number((usage && usage.total_tokens) || (prompt + completion));
  const hasUsage = Boolean(usage && (prompt || completion || total));
  const pct = context ? Math.min(100, Math.round((total / context) * 100)) : 0;
  const remain = context ? Math.max(0, context - total) : 0;
  const ring = $('#token-ring-fill');
  if (ring) {
    ring.style.strokeDashoffset = String(100 - pct);
    ring.classList.toggle('warn', pct >= 70 && pct < 90);
    ring.classList.toggle('danger', pct >= 90);
  }
  const count = $('#token-pop-count');
  if (count) count.textContent = context ? `${faNum(total)} / ${faNum(context)} (${faNum(pct)}٪)` : '—';
  const input = $('#token-pop-input');
  if (input) input.textContent = faNum(prompt);
  const output = $('#token-pop-output');
  if (output) output.textContent = faNum(completion);
  const remainEl = $('#token-pop-remain');
  if (remainEl) remainEl.textContent = context ? faNum(remain) : '—';
  const pctEl = $('#token-pop-pct');
  if (pctEl) pctEl.textContent = faNum(pct) + '٪';
  const modelEl = $('#token-pop-model');
  if (modelEl) modelEl.textContent = currentModelName() ? prettyModel(currentModelName()) : '—';
  const note = $('#token-pop-note');
  if (note) note.textContent = hasUsage ? 'بر اساس مصرف آخرین پاسخ این گفتگو' : 'هنوز مصرفی برای این گفتگو ثبت نشده است';
  const btn = $('#token-ring');
  if (btn) {
    btn.title = context ? `مصرف پنجرهٔ زمینه: ${faNum(pct)}٪` : 'مصرف پنجرهٔ زمینه';
    btn.setAttribute('aria-label', btn.title);
  }
}

function restoreTokenMeter() {
  const last = [...state.messages].reverse().find((m) => m.role === 'assistant'
    && (m.prompt_tokens != null || m.completion_tokens != null));
  state.lastUsage = last ? {
    prompt_tokens: Number(last.prompt_tokens || 0),
    completion_tokens: Number(last.completion_tokens || 0),
    total_tokens: Number(last.prompt_tokens || 0) + Number(last.completion_tokens || 0),
    context: state.status.contextSize,
  } : null;
  renderTokenMeter(state.lastUsage);
}

async function api(path, opts = {}) {
  const res = await fetch(path, opts);
  if (res.status === 401) {
    let data = {}; try { data = await res.json(); } catch {}
    if (state.user) { state.user = null; showAuth(false); }
    throw new Error(data.error || 'وارد نشده‌اید');
  }
  if (!res.ok) {
    let msg = res.statusText;
    try { msg = (await res.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return res.json();

}
/* ---------- projects ---------- */
async function loadProjects() {
  try {
    state.projects = await api('/api/projects');
  } catch (e) { console.error('loadProjects:', e.message); state.projects = []; }
}
// Project selector rendering
function renderProjects() {
  const sel = $('#project-select');
  sel.innerHTML = '<option value="">بدون پروژه</option>';
  for (const p of state.projects) {
    const o = document.createElement('option');
    o.value = p.id;
    o.textContent = p.name;
    if (p.id === state.activeProjectId) o.selected = true;
    sel.appendChild(o);
  }
}

async function selectProject() {
  const sel = $('#project-select');
  state.activeProjectId = sel.value || null;
  if (state.activeId) {
    await api('/api/conversations/' + state.activeId, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ project_id: state.activeProjectId }),
    });
  }
  loadDocs(state.activeProjectId);
  renderConvList();
}

async function promptNewProject() {
  const name = prompt('نام پروژه جدید:');
  if (!name || !name.trim()) return;
  const desc = prompt('توضیحات پروژه (اختیاری):') || '';
  try {
    const p = await createProject(name.trim(), desc.trim());
    await loadProjects();
    renderProjects();
    state.activeProjectId = p.id;
    $('#project-select').value = p.id;
    toast('پروژه ساخته شد');
  } catch (e) { toast('خطا در ساخت پروژه: ' + e.message); }
}

// Wire up project UI events
document.addEventListener('DOMContentLoaded', () => {
  $('#project-select')?.addEventListener('change', selectProject);
  $('#new-project')?.addEventListener('click', promptNewProject);
});

async function createProject(name, description) {
  return await api('/api/projects', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description }),
  });
}

async function updateProject(id, name, description) {
  return await api('/api/projects/' + id, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, description }),
  });
}

async function deleteProject(id) {
  return await api('/api/projects/' + id, { method: 'DELETE' });
}

async function loadProjectDocuments(projectId) {
  return await api('/api/projects/' + projectId + '/documents');
}

async function attachDocToProject(projectId, docId) {
  return await api('/api/projects/' + projectId + '/documents', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ doc_id: docId }),
  });
}

async function detachDocFromProject(projectId, docId) {
  return await api('/api/projects/' + projectId + '/documents/' + docId, {
    method: 'DELETE',
  });
}


/* ---------- auth ---------- */

function showAuth(setup) {
  $('#auth-overlay').hidden = false;
  $('#login-form').hidden = setup;
  $('#setup-form').hidden = !setup;
  $('#login-error').textContent = '';
  $('#setup-error').textContent = '';
  setTimeout(() => (setup ? $('#setup-username') : $('#login-username')).focus(), 60);
}

function enterApp(user) {
  state.user = user;
  state.isAdmin = user.role === 'admin';
  document.body.classList.toggle('is-admin', state.isAdmin);
  $('#auth-overlay').hidden = true;
  $('#user-btn-name').textContent = user.username;
  $('#user-menu-name').textContent = user.username + (state.isAdmin ? ' (مدیر)' : '');
  if (innerWidth < 1100) $('#app').classList.add('docs-closed');
  loadConversations().then(async () => {
    await loadModels();
    await loadAgents();
    if (state.conversations.length) openConversation(state.conversations[0].id);
    else { renderMessages(); renderConvModelBar(); }
  });
  loadDocs();
  api('/api/settings').then((s) => { state.settings = s; updateScanFolderVisibility(); }).catch(() => {});
  pollStatus();
  loadProjects().then(renderProjects);
  applyTheme(localStorage.getItem('gapyar-theme') ||
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
}

async function bootstrap() {
  applyTheme(localStorage.getItem('gapyar-theme') ||
    (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
  let me;
  try { me = await api('/api/auth/me'); }
  catch { showAuth(false); return; }
  if (me.needsSetup) showAuth(true);
  else if (me.user) enterApp(me.user);
  else showAuth(false);
}

async function logout() {
  try { await api('/api/auth/logout', { method: 'POST' }); } catch {}
  location.reload();
}

/* ---------- conversations ---------- */

async function loadConversations() {
  state.conversations = await api('/api/conversations');
  renderConvList();
}

function renderConvList() {
  const q = $('#conv-search').value.trim();
  const list = $('#conv-list');
  list.innerHTML = '';
  for (const c of state.conversations) {
    if (q && !c.title.includes(q) && !(c.preview || '').includes(q)) continue;
    const el = document.createElement('div');
    el.className = 'conv-item' + (c.id === state.activeId ? ' active' : '');
    el.innerHTML =
      '<div class="title"></div>' +
      '<div class="preview"></div>' +
      '<div class="date">' + faDate(c.updated_at) + '</div>' +
      '<div class="conv-actions">' +
        '<button class="rename" title="تغییر نام">' + ICON_EDIT + '</button>' +
        '<button class="del" title="حذف">' + ICON_TRASH + '</button>' +
      '</div>';
    const proj = state.projects.find((p) => p.id === c.project_id);
    el.querySelector('.title').textContent = c.title + (proj ? ' [' + proj.name + ']' : '');
    el.querySelector('.preview').textContent = (c.preview || '').slice(0, 70);
    el.addEventListener('click', () => openConversation(c.id));
    el.querySelector('.rename').addEventListener('click', async (e) => {
      e.stopPropagation();
      const title = prompt('نام جدید گفتگو:', c.title);
      if (title && title.trim()) {
        await api('/api/conversations/' + c.id, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title: title.trim() }),
        });
        await loadConversations();
        if (c.id === state.activeId) $('#chat-title').textContent = title.trim();
      }
    });
    el.querySelector('.del').addEventListener('click', async (e) => {
      e.stopPropagation();
      if (c.id === state.activeId && state.streaming) { toast('تا پایان پاسخ فعلی صبر کنید'); return; }
      if (!confirm('این گفتگو برای همیشه حذف شود؟')) return;
      try {
        await api('/api/conversations/' + c.id, { method: 'DELETE' });
      } catch (err) { toast(err.message); return; }
      if (c.id === state.activeId) { state.activeId = null; state.messages = []; state.attachedDocs = new Set(); renderMessages(); renderDocs(); }
      await loadConversations();
    });
    list.appendChild(el);
  }
}

async function newConversation() {
  if (state.activeId && state.messages.length === 0) { $('#input').focus(); return; }
  const c = await api('/api/conversations', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ agentId: state.pendingAgent || undefined, thinking: state.pendingThinking || undefined, project_id: state.activeProjectId || undefined }),
  });
  state.activeId = c.id;
  state.pendingAgent = ''; state.pendingThinking = 'off';
  state.messages = [];
  state.attachedDocs = new Set();
  $('#chat-title').textContent = c.title;
  renderMessages();
  renderDocs();
  await loadConversations();
  renderConvModelBar();
  $('#input').focus();
}

async function openConversation(id) {
  state.activeId = id;
  state.messages = await api('/api/conversations/' + id + '/messages');
  try {
    const r = await api('/api/conversations/' + id + '/documents');
    state.attachedDocs = new Set(r.attached);
  } catch { state.attachedDocs = new Set(); }
  const conv = state.conversations.find((c) => c.id === id);
  state.activeProjectId = conv ? conv.project_id || null : null;
  $('#chat-title').textContent = conv ? conv.title : '';
  $('#project-select').value = state.activeProjectId || '';
  renderMessages();
  renderConvList();
  renderDocs();
  renderConvModelBar();
  $('#app').classList.remove('conv-open');
  updateBackdrop();
}

/* ---------- messages ---------- */

function renderMessages() {
  state.editingMessageId = null;
  const box = $('#messages');
  box.innerHTML = '';
  if (!state.messages.length) {
    box.innerHTML =
      '<div class="empty-state">' +
        '<svg class="logo" viewBox="0 0 24 24"><path fill="currentColor" d="M12 2C6.48 2 2 6.02 2 11c0 2.5 1.16 4.76 3.05 6.36L4 22l4.9-2.45c.98.26 2.02.45 3.1.45 5.52 0 10-4.02 10-9S17.52 2 12 2z"/></svg>' +
        '<h2>سلام! من گپ‌یار هستم</h2>' +
        '<p>یک دستیار کاملاً آفلاین که روی رایانهٔ خودت اجرا می‌شود. سؤال بپرس، یا اسنادت را در پنل کناری اضافه کن و تیک بزن تا در این گفتگو از روی آن‌ها پاسخ بدهم. هیچ داده‌ای از این رایانه خارج نمی‌شود.</p>' +
        '<div class="suggestions">' +
          '<button>یک داستان کوتاه دربارهٔ پاییز بنویس</button>' +
          '<button>تفاوت list و tuple در پایتون چیست؟</button>' +
          '<button>فرمول بهاسکار را با LaTeX نشان بده</button>' +
        '</div>' +
      '</div>';
    box.querySelectorAll('.suggestions button').forEach((b) => {
      b.addEventListener('click', () => { $('#input').value = b.textContent; $('#input').focus(); });
    });
    state.lastUsage = null;
    renderTokenMeter(null);
    return;
  }
  for (const m of state.messages) appendMessageEl(m);
  box.scrollTop = box.scrollHeight;
  restoreTokenMeter();
}

function appendMessageEl(m) {
  const el = document.createElement('div');
  el.className = 'msg ' + m.role;
  if (m.role === 'user') {
    const bubble = document.createElement('div');
    bubble.className = 'bubble';
    if (m.images && m.images.length) {
      const row = document.createElement('div');
      row.className = 'msg-images';
      for (const name of m.images) {
        const img = document.createElement('img');
        img.src = name.startsWith('data:') ? name : '/uploads/' + name;
        row.appendChild(img);
      }
      bubble.appendChild(row);
    }
    bubble.appendChild(document.createTextNode(m.content));
    el.appendChild(bubble);
  } else {
    el.innerHTML = '<div class="who">' + ICON_CHAT + 'گپ‌یار</div><div class="body"></div>';
    const body = el.querySelector('.body');
    if (m.reasoning) el.insertBefore(makeThinkingBlock(m.reasoning, false), body);
    body.innerHTML = renderMarkdown(m.content);
    if (m.sources && m.sources.length) linkCitations(body, m.sources);
    if (m.sources && m.sources.length) {
      const row = document.createElement('div');
      row.className = 'sources-row';
      for (const s of m.sources) {
        const chip = document.createElement('button');
        chip.className = 'source-chip';
        chip.textContent = '[' + s.n + '] ' + s.docName;
        chip.title = s.content.slice(0, 200);
        chip.addEventListener('click', () => openSource(m.sources, s));
        row.appendChild(chip);
      }
      el.appendChild(row);
    }
  }
  if (m.id) appendMessageActions(el, m);
  $('#messages').appendChild(el);
  return el;
}

function renderMessagesAtPosition() {
  const top = $('#messages').scrollTop;
  renderMessages();
  $('#messages').scrollTop = top;
}

function appendMessageActions(el, message) {
  const previous = el.querySelector('.message-actions');
  if (previous) previous.remove();
  const actions = document.createElement('div');
  actions.className = 'message-actions';
  if (message.role === 'user') {
    const edit = document.createElement('button');
    edit.type = 'button';
    edit.className = 'message-action edit-message';
    edit.title = 'ویرایش پیام';
    edit.setAttribute('aria-label', edit.title);
    edit.innerHTML = ICON_EDIT;
    edit.disabled = state.streaming;
    edit.addEventListener('click', () => editMessage(el, message));
    actions.appendChild(edit);
  }
  const del = document.createElement('button');
  del.type = 'button';
  del.className = 'message-action delete-message';
  del.title = 'حذف پیام';
  del.setAttribute('aria-label', del.title);
  del.innerHTML = ICON_TRASH;
  del.disabled = state.streaming;
  del.addEventListener('click', async () => {
    if (state.streaming || state.editingMessageId) return;
    if (!confirm('این پیام برای همیشه حذف شود؟ پیام‌های دیگر حذف نمی‌شوند.')) return;
    const convId = state.activeId;
    del.disabled = true;
    try {
      await api('/api/conversations/' + convId + '/messages/' + message.id, { method: 'DELETE' });
      if (state.activeId === convId) {
        state.messages = state.messages.filter((m) => m.id !== message.id);
        renderMessagesAtPosition();
      }
      await loadConversations();
    } catch (err) { toast(err.message); del.disabled = false; }
  });
  actions.appendChild(del);
  el.appendChild(actions);
}

function editMessage(el, message) {
  if (state.streaming || state.editingMessageId) return;
  state.editingMessageId = message.id;
  const convId = state.activeId;
  const bubble = el.querySelector('.bubble');
  const actions = el.querySelector('.message-actions');
  bubble.hidden = true;
  actions.hidden = true;
  const form = document.createElement('form');
  form.className = 'message-editor';
  form.innerHTML = '<textarea aria-label="متن پیام" rows="3"></textarea>' +
    '<p>با ذخیره و ارسال، پاسخ‌های بعد از این پیام حذف و دوباره تولید می‌شوند. تصاویر پیوست حفظ می‌شوند.</p>' +
    '<div class="message-editor-buttons"><button type="button" class="cancel-edit">انصراف</button><button type="submit" class="save-edit">ذخیره و ارسال</button></div>';
  const input = form.querySelector('textarea');
  input.value = message.content;
  const cancel = () => {
    state.editingMessageId = null;
    form.remove();
    bubble.hidden = false;
    actions.hidden = false;
  };
  form.querySelector('.cancel-edit').addEventListener('click', cancel);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); cancel(); }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const content = input.value.trim();
    if (!content) { toast('متن پیام نباید خالی باشد'); input.focus(); return; }
    const idx = state.messages.findIndex((m) => m.id === message.id);
    if (idx < 0) { toast('این پیام در گفتگوی فعلی پیدا نشد'); return; }
    const laterCount = state.messages.length - idx - 1;
    if (laterCount > 0 && !confirm('پاسخ‌های بعد از این پیام حذف و دوباره تولید می‌شوند. ادامه می‌دهید؟')) return;
    if (message.images && message.images.length && !state.status.vision) {
      toast('این پیام تصویر دارد و مدل فعال تصویری نیست؛ ابتدا در تب مدل‌ها یک مدل با mmproj بارگذاری کنید.');
      return;
    }
    const save = form.querySelector('.save-edit');
    const cancelButton = form.querySelector('.cancel-edit');
    save.disabled = true;
    cancelButton.disabled = true;
    input.disabled = true;
    try {
      await api('/api/conversations/' + convId + '/messages/' + message.id, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content, truncateAfter: true }),
      });
      state.editingMessageId = null;
      state.messages[idx].content = content;
      state.messages.splice(idx + 1);
      message.content = content;
      state.lastUsage = null;
      renderTokenMeter(null);
      renderMessages();
      const edited = state.messages[state.messages.length - 1];
      const editedEl = $('#messages').lastElementChild;
      await sendMessage({ text: content, userMsg: edited, userEl: editedEl, conversationId: convId, editMessageId: message.id });
    } catch (err) {
      toast(err.message);
      save.disabled = false;
      cancelButton.disabled = false;
      input.disabled = false;
    }
  });
  el.insertBefore(form, actions);
  input.focus();
}

function nearBottom() {
  const box = $('#messages');
  return box.scrollHeight - box.scrollTop - box.clientHeight < 120;
}

async function sendMessage(editCtx = null) {
  let text, sentImages, userMsg, userEl, conversationId;
  if (editCtx && typeof editCtx === 'object' && editCtx.text) {
    if (state.streaming) return;
    text = editCtx.text;
    sentImages = [];
    userMsg = editCtx.userMsg;
    userEl = editCtx.userEl;
    conversationId = editCtx.conversationId;
    state.lastUsage = null;
    renderTokenMeter(null);
  } else {
    text = $('#input').value.trim();
    if (state.editingMessageId) { toast('ابتدا ویرایش پیام را ذخیره یا لغو کنید'); return; }
    if (!text || state.streaming) return;
    if (!state.status.chatReady && !state.status.chatUnloaded) { alert('مدل هنوز در حال بارگذاری است؛ چند لحظه صبر کنید.'); return; }
    if (state.attachedDocs.size && /(ترجمه|translate)/i.test(text)) {
      toast('برای ترجمهٔ کامل فایل، از دکمهٔ «ترجمه» کنار سند در تب اسناد استفاده کنید.');
    }
    if (!state.activeId) {
      const c = await api('/api/conversations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId: state.pendingAgent || undefined, thinking: state.pendingThinking || undefined }),
      });
      state.activeId = c.id;
      state.conversations.unshift({ id: c.id, title: c.title, model: c.model || null, mmproj: c.mmproj || '', agent_id: c.agent_id || null, thinking: c.thinking || 'off', created_at: Date.now(), updated_at: Date.now(), preview: '' });
      state.pendingAgent = ''; state.pendingThinking = 'off';
      state.messages = [];
      state.attachedDocs = new Set();
      renderDocs();
      renderConvModelBar();
    }
    $('#input').value = '';
    $('#input').style.height = 'auto';
    sentImages = state.pendingImages.slice();
    clearAttachments();
    userMsg = { role: 'user', content: text, images: sentImages.length ? sentImages : null };
    state.messages.push(userMsg);
    if (state.messages.length === 1) renderMessages(); else appendMessageEl(userMsg);
    userEl = $('#messages').lastElementChild;
    conversationId = state.activeId;
  }
  $('#messages').scrollTop = $('#messages').scrollHeight;

  setStreaming(true);
  const el = document.createElement('div');
  el.className = 'msg assistant';
  el.innerHTML = '<div class="who">' + ICON_CHAT + 'گپ‌یار</div><div class="body"></div>';
  const body = el.querySelector('.body');
  body.innerHTML = '<span class="cursor"></span>';
  $('#messages').appendChild(el);
  $('#messages').scrollTop = $('#messages').scrollHeight;

  let full = '';
  let reasoningText = '';
  let thinkEl = null;
  let thinkTextEl = null;
  let sources = [];
  let usage = null;
  let assistantMessageId = null;
  let errMsg = null;
  let aborted = false;
  let streamingDone = false;
  let paintTimer = null;
  let toolNotes = [];
  let toolEl = null;
  const renderToolNotes = () => {
    if (!toolNotes.length) return;
    if (!toolEl) {
      toolEl = document.createElement('div');
      toolEl.className = 'tool-notes';
      el.insertBefore(toolEl, body);
    }
    toolEl.innerHTML = toolNotes.map((t) => {
      const label = t.ok === false ? '\u062e\u0637\u0627' : t.ok === true ? '\u0627\u0646\u062c\u0627\u0645 \u0634\u062f' : '\u062f\u0631 \u062d\u0627\u0644 \u0627\u062c\u0631\u0627';
      const arg = t.label ? ' · ' + escapeHtml(t.label) : '';
      return '<span class="tool-chip' + (t.ok === false ? ' err' : t.ok ? ' ok' : '') + '">\u{1F527} ' + escapeHtml(t.name) + arg + ' <span class="muted">(' + label + ')</span></span>';
    }).join('');
  };

  const buildThink = () => {
    if (thinkEl) return;
    thinkEl = document.createElement('details');
    thinkEl.className = 'thinking-block streaming';
    thinkEl.open = true;
    thinkEl.hidden = !state.showThinking;
    const sum = document.createElement('summary');
    const sp = document.createElement('span');
    sp.className = 'spinner';
    sum.append(sp, document.createTextNode('در حال فکر کردن…'));
    thinkTextEl = document.createElement('div');
    thinkTextEl.className = 'thinking-text';
    thinkEl.append(sum, thinkTextEl);
    el.insertBefore(thinkEl, body);
  };
  liveThink = {
    applyPref: () => {
      if (!thinkEl) return;
      thinkEl.hidden = !state.showThinking;
      if (!full) body.innerHTML = state.showThinking ? '' : '<span class="muted">در حال فکر کردن…</span> <span class="cursor"></span>';
    },
  };
  const paintStream = () => {
    if (streamingDone || paintTimer) return;
    paintTimer = setTimeout(() => {
      paintTimer = null;
      if (streamingDone) return;
      body.innerHTML = renderMarkdown(full);
      const caret = document.createElement('span');
      caret.className = 'cursor';
      const last = body.lastElementChild;
      (last && /^(P|LI|H3|H4|PRE)$/.test(last.tagName) ? last : body).appendChild(caret);
      if (nearBottom()) $('#messages').scrollTop = $('#messages').scrollHeight;
    }, 50);
  };
  state.abort = new AbortController();
  try {
    const payload = { conversationId, message: text, useRag: $('#rag-toggle').checked, project_id: state.activeProjectId || undefined };
    if (sentImages.length) payload.images = sentImages;
    if (editCtx && editCtx.editMessageId) payload.editMessageId = editCtx.editMessageId;
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: state.abort.signal,
    });
    if (!res.ok) {
      let msg = res.statusText;
      try { msg = (await res.json()).error || msg; } catch {}
      throw new Error(msg);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop();
      for (const ev of events) {
        let name = 'message', data = '';
        for (const line of ev.split('\n')) {
          if (line.startsWith('event:')) name = line.slice(6).trim();
          else if (line.startsWith('data:')) data += line.slice(5).trim();
        }
        if (!data) continue;
        const payload = JSON.parse(data);
        if (name === 'model') {
          if (payload.loading) body.innerHTML = '<span class="muted">در حال بارگذاری مدل این گفتگو…</span> <span class="cursor"></span>';
        } else if (name === 'user') userMsg.id = payload.messageId;
        else if (name === 'done') {
          assistantMessageId = payload.messageId;
          if (!usage && payload.usage) {
            usage = { ...payload.usage, context: state.status.contextSize };
            state.lastUsage = usage;
            renderTokenMeter(usage);
          }
        } else if (name === 'sources') sources = payload;
        else if (name === 'tool') {
          if (thinkEl && thinkEl.classList.contains('streaming')) {
            thinkEl.classList.remove('streaming');
            thinkEl.querySelector('summary').textContent = '\u067e\u0627\u06cc\u0627\u0646 \u062a\u0641\u06a9\u0631';
            thinkEl.open = false;
          }
          const a = payload.arguments || {};
          const label = String(a.query || a.expression || a.q || '').slice(0, 60);
          toolNotes.push({ name: payload.name, label, ok: null });
          renderToolNotes();
          if (nearBottom()) $('#messages').scrollTop = $('#messages').scrollHeight;
        } else if (name === 'tool_result') {
          const lastTool = toolNotes[toolNotes.length - 1];
          if (lastTool) lastTool.ok = payload.ok !== false;
          renderToolNotes();
        }
        else if (name === 'usage') {
          usage = payload;
          state.lastUsage = usage;
          renderTokenMeter(usage);
        }
        else if (name === 'thinking') {
          reasoningText += payload.delta;
          buildThink();
          thinkTextEl.textContent = reasoningText;
          thinkEl.hidden = !state.showThinking;
          if (state.showThinking) { if (!full) body.innerHTML = ''; }
          else if (!full) body.innerHTML = '<span class="muted">در حال فکر کردن…</span> <span class="cursor"></span>';
          if (nearBottom()) $('#messages').scrollTop = $('#messages').scrollHeight;
        } else if (name === 'token') {
          if (thinkEl && thinkEl.classList.contains('streaming')) {
            thinkEl.classList.remove('streaming');
            thinkEl.querySelector('summary').textContent = 'تفکر مدل';
            thinkEl.open = false;
          }
          full += payload.delta;
          paintStream();
        } else if (name === 'error') errMsg = payload.error;
      }
    }
  } catch (err) {
    if (err.name === 'AbortError') aborted = true;
    else errMsg = String(err.message || err);
  }

  streamingDone = true;
  if (paintTimer) { clearTimeout(paintTimer); paintTimer = null; }
  if (thinkEl && thinkEl.classList.contains('streaming')) {
    thinkEl.classList.remove('streaming');
    thinkEl.querySelector('summary').textContent = 'تفکر مدل';
    thinkEl.open = false;
  }
  body.innerHTML = full
    ? renderMarkdown(full)
    : aborted ? '<span class="muted">متوقف شد.</span>' : '<span class="muted">پاسخی دریافت نشد.</span>';
  liveThink = null;
  if (sources.length) linkCitations(body, sources);
  if (sources.length && full) {
    const row = document.createElement('div');
    row.className = 'sources-row';
    for (const s of sources) {
      const chip = document.createElement('button');
      chip.className = 'source-chip';
      chip.textContent = '[' + s.n + '] ' + s.docName;
      chip.title = s.content.slice(0, 240);
      chip.addEventListener('click', () => openSource(sources, s));
      row.appendChild(chip);
    }
    el.appendChild(row);
  }
  if (errMsg) {
    const e = document.createElement('div');
    e.className = 'msg-error';
    e.textContent = 'خطا: ' + errMsg;
    el.appendChild(e);
  }
  state.lastUsage = usage;
  renderTokenMeter(usage);
  const assistantMsg = {
    id: assistantMessageId, role: 'assistant', content: full, reasoning: reasoningText || null,
    sources: sources.length ? sources : null,
    prompt_tokens: usage ? usage.prompt_tokens : null,
    completion_tokens: usage ? usage.completion_tokens : null,
  };
  if (state.activeId === conversationId && el.isConnected) {
    state.messages.push(assistantMsg);
    if (userMsg.id && userEl.isConnected) appendMessageActions(userEl, userMsg);
    if (assistantMsg.id) appendMessageActions(el, assistantMsg);
  }
  setStreaming(false);
  if (state.activeId === conversationId && !el.isConnected) await openConversation(conversationId);
  if (state.voiceOut && full) speak(full);
  await loadConversations();
  const conv = state.conversations.find((c) => c.id === state.activeId);
  if (conv) $('#chat-title').textContent = conv.title;
}

function setStreaming(on) {
  state.streaming = on;
  document.querySelectorAll('.message-action').forEach((button) => { button.disabled = on; });
  $('#send').hidden = on;
  $('#stop').hidden = !on;
  $('#send').disabled = !state.status.chatReady && !state.status.chatUnloaded;
}

/* ---------- documents ---------- */

async function loadDocs(projectId) {
  const url = projectId ? '/api/documents?project_id=' + projectId : '/api/documents';
  const [docs, queue] = await Promise.all([
    api(url),
    api('/api/documents/queue-status').catch(() => null),
  ]);
  state.docs = docs;
  state.queueCount = queue && typeof queue.processing === 'number'
    ? queue.processing
    : state.docs.filter((d) => d.status === 'processing').length;
  const busy = state.queueCount > 0
    || state.docs.some((d) => d.status === 'processing'
      || (d.translation && d.translation.status === 'running'));
  if (busy && !state.docsPoll) {
    state.docsPoll = setInterval(() => loadDocs(state.activeProjectId).catch(() => {}), 1500);
  } else if (!busy && state.docsPoll) {
    clearInterval(state.docsPoll);
    state.docsPoll = null;
  }
  renderDocs();
}

function updateDocQueueBadge() {
  const badge = $('#tab-docs-badge');
  if (!badge) return;
  const n = Math.max(0, Number(state.queueCount) || 0);
  badge.textContent = n > 99 ? '99+' : String(n);
  badge.hidden = n === 0;
}

function trackDocBatch(ids) {
  const clean = (ids || []).filter(Boolean);
  if (!clean.length) return;
  if (state.docBatch && state.docBatch.hideTimer) clearTimeout(state.docBatch.hideTimer);
  state.docBatch = { ids: new Set(clean), done: false, doneAt: 0, hideTimer: null };
  renderDocBatch();
}

function renderDocBatch() {
  const box = $('#doc-batch');
  if (!box) return;
  const textEl = $('#doc-batch-text');
  const pctEl = $('#doc-batch-pct');
  const fillEl = $('#doc-batch-fill');
  const byId = new Map(state.docs.map((d) => [d.id, d]));
  let items = [];
  let tracked = false;
  if (state.docBatch && state.docBatch.ids.size) {
    items = [...state.docBatch.ids].map((id) => byId.get(id)).filter(Boolean);
    tracked = items.length > 0;
  }
  if (!tracked) {
    items = state.docs.filter((d) => d.status === 'processing');
    if (!items.length) {
      if (state.docBatch && state.docBatch.done && Date.now() - state.docBatch.doneAt > 10000) state.docBatch = null;
      box.hidden = true;
      return;
    }
  }
  const processing = items.filter((d) => d.status === 'processing');
  const done = items.filter((d) => d.status !== 'processing');
  const errors = done.filter((d) => d.status === 'error').length;
  const cancelled = done.filter((d) => d.status === 'cancelled').length;
  const avg = Math.round(items.reduce((sum, d) => sum + (d.status === 'processing' ? (Number(d.progress) || 0) : 100), 0) / items.length);
  box.hidden = false;
  box.classList.toggle('done', processing.length === 0);
  fillEl.style.width = avg + '%';
  pctEl.textContent = avg + '٪';
  if (!processing.length) {
    const ready = done.length - errors - cancelled;
    const parts = [ready + ' آماده'];
    if (errors) parts.push(errors + ' خطا');
    if (cancelled) parts.push(cancelled + ' لغوشده');
    const summary = (errors || cancelled)
      ? `ایندکس ${items.length} سند پایان یافت: ${parts.join('، ')}`
      : `ایندکس ${items.length} سند کامل شد`;
    textEl.textContent = summary;
    if (state.docBatch && !state.docBatch.done) {
      state.docBatch.done = true;
      state.docBatch.doneAt = Date.now();
      toast(summary);
    }
    if (state.docBatch && !state.docBatch.hideTimer) {
      state.docBatch.hideTimer = setTimeout(() => { state.docBatch = null; renderDocs(); }, 10000);
    }
  } else if (items.length === 1) {
    const d = items[0];
    textEl.textContent = 'در حال ایندکس «' + d.name + '»' + (d.stage ? ' — ' + d.stage : '');
  } else {
    textEl.textContent = `در حال ایندکس اسناد: ${done.length} از ${items.length} تکمیل — ${processing.length} در حال پردازش`;
  }
}

function miniButton(label, handler) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'mini';
  button.textContent = label;
  button.addEventListener('click', (e) => { e.stopPropagation(); handler(); });
  return button;
}

async function startTranslation(doc) {
  const target = (prompt('زبان مقصد ترجمه (fa = فارسی، en = انگلیسی):', 'fa') || '').trim().toLowerCase();
  if (target !== 'fa' && target !== 'en') return;
  try {
    await api('/api/documents/' + doc.id + '/translate', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ target }),
    });
    await loadDocs();
  } catch (err) {
    alert('خطا: ' + err.message);
  }
}

async function retryDocument(doc) {
  try {
    await api('/api/documents/' + doc.id + '/retry', { method: 'POST' });
    trackDocBatch([doc.id]);
    await loadDocs(state.activeProjectId);
  } catch (err) {
    alert('خطا: ' + err.message);
  }
}

async function retryFailedDocuments() {
  const btn = $('#retry-failed-btn');
  if (btn) btn.disabled = true;
  try {
    const r = await api('/api/documents/retry-failed', { method: 'POST' });
    if (r.ids && r.ids.length) trackDocBatch(r.ids);
    if (r.started) toast(r.started + ' سند دوباره در صف ایندکس قرار گرفت' + (r.skipped ? ' (' + r.skipped + ' فایل اصلی ندارد)' : ''));
    else toast(r.skipped ? 'فایل اصلی سندهای خطادار حفظ نشده است؛ دوباره آپلود کنید' : 'سند خطاداری برای تلاش دوباره نیست');
    await loadDocs(state.activeProjectId);
  } catch (err) {
    toast('خطا: ' + err.message);
  } finally {
    if (btn) btn.disabled = false;
  }
}

async function cancelDocument(doc) {
  try {
    const r = await api('/api/documents/' + doc.id + '/cancel', { method: 'POST' });
    if (r && r.state === 'cancelling') toast('در حال لغو «' + doc.name + '»…');
    await loadDocs(state.activeProjectId);
  } catch (err) {
    alert('خطا: ' + err.message);
  }
}

function renderDocs() {
  const list = $('#doc-list');
  list.innerHTML = '';
  for (const d of state.docs) {
    const el = document.createElement('div');
    const attached = state.attachedDocs.has(d.id);
    el.className = 'doc-item' + (attached ? ' attached' : '');
    const size = d.size > 1048576 ? (d.size / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(d.size / 1024)) + ' KB';
    let meta;
    if (d.status === 'processing') {
      const pct = Math.max(0, Math.min(100, Number(d.progress) || 0));
      const stage = d.stage ? escapeHtml(d.stage) : (pct > 0 ? 'در حال پردازش…' : 'در صف ایندکس…');
      meta = '<span class="spinner"></span> ' + stage + ' ' + pct + '٪ (' + d.chunks + ' بخش)';
    }
    else if (d.status === 'error') meta = '<span class="err">خطا: ' + escapeHtml(d.error || 'نامشخص') + '</span>';
    else if (d.status === 'cancelled') meta = '<span class="muted">ایندکس لغو شد</span>';
    else {
      meta = size + ' · ' + d.chunks + ' بخش';
      if (d.translation) {
        if (d.translation.status === 'running') {
          meta += ' · <span class="spinner"></span> ترجمه ' + (d.translation.total ? d.translation.done + '/' + d.translation.total : 'در حال آماده‌سازی…');
        } else if (d.translation.status === 'done') {
          meta += ' · ترجمه آماده';
        } else if (d.translation.status === 'error') {
          meta += ' · <span class="err">خطای ترجمه</span>';
        }
      }
    }
    el.innerHTML =
      '<input type="checkbox" class="doc-attach" title="افزودن/حذف از این گفتگو"' + (attached ? ' checked' : '') + (state.activeId ? '' : ' disabled') + '>' +
      '<div class="ext">' + escapeHtml(d.ext) + '</div>' +
      '<div class="info"><div class="name"></div><div class="meta">' + meta + '</div></div>' +
      '<div class="doc-actions"></div>' +
      '<button class="del" title="حذف سند">' + ICON_TRASH + '</button>';
    el.querySelector('.name').textContent = d.name;
    if (d.source_path) {
      const src = document.createElement('div');
      src.className = 'doc-source';
      src.dir = 'ltr';
      src.title = 'مسیر نسبی مبدأ: ' + d.source_path;
      src.textContent = d.source_path;
      el.querySelector('.info').appendChild(src);
    }
    if (d.status === 'processing') {
      const bar = document.createElement('div');
      bar.className = 'doc-item-progress';
      const fill = document.createElement('span');
      fill.style.width = Math.max(0, Math.min(100, Number(d.progress) || 0)) + '%';
      bar.appendChild(fill);
      el.querySelector('.info').appendChild(bar);
    }
    el.querySelector('.doc-attach').addEventListener('change', (e) => toggleDocAttachment(d.id, e.target.checked));
    const actions = el.querySelector('.doc-actions');
    if (d.status === 'processing') {
      actions.appendChild(miniButton('لغو', () => cancelDocument(d)));
    } else if (d.status === 'error' || d.status === 'cancelled') {
      actions.appendChild(miniButton('تلاش دوباره', () => retryDocument(d)));
    } else if (d.status === 'ready') {
      if (d.translation && d.translation.status === 'running') {
        // progress is shown in meta
      } else if (d.translation && d.translation.status === 'done' && d.translation.download) {
        actions.appendChild(miniButton('دانلود ترجمه', () => window.open('/api/documents/' + d.id + '/translation/download', '_blank')));
      } else {
        actions.appendChild(miniButton(d.translation && d.translation.status === 'error' ? 'ترجمهٔ دوباره' : 'ترجمه', () => startTranslation(d)));
      }
    }
    el.querySelector('.del').addEventListener('click', async () => {
      if (!confirm('سند «' + d.name + '» حذف شود؟')) return;
      await api('/api/documents/' + d.id, { method: 'DELETE' });
      state.attachedDocs.delete(d.id);
      await loadDocs();
    });
    list.appendChild(el);
  }
  const failedCount = state.docs.filter((d) => d.status === 'error' || d.status === 'cancelled').length;
  const retryBtn = $('#retry-failed-btn');
  if (retryBtn) {
    retryBtn.hidden = failedCount === 0;
    retryBtn.textContent = 'تلاش دوباره برای همهٔ خطادارها' + (failedCount ? ' (' + failedCount + ')' : '');
  }
  updateDocQueueBadge();
  renderDocBatch();
}

async function toggleDocAttachment(docId, attached) {
  if (!state.activeId) { renderDocs(); return; }
  try {
    const r = await api('/api/conversations/' + state.activeId + '/documents', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ docId, attached }),
    });
    state.attachedDocs = new Set(r.attached);
  } catch (err) { alert(err.message); }
  renderDocs();
}

async function uploadFiles(files) {
  const list = [...files];
  if (!list.length) return;
  const projParam = state.activeProjectId ? '&project_id=' + encodeURIComponent(state.activeProjectId) : '';
  const maxMb = Number(state.settings?.maxUploadMb) || 200;
  const uploadedIds = [];
  const errors = [];
  for (const file of list) {
    if (file.size > maxMb * 1024 * 1024) {
      errors.push('«' + file.name + '»: حجم بیش از ' + maxMb + ' مگابایت');
      continue;
    }
    const rel = file._rel || file.webkitRelativePath || '';
    const srcParam = rel ? '&source_path=' + encodeURIComponent(rel) : '';
    try {
      const r = await api('/api/documents?name=' + encodeURIComponent(file.name) + projParam + srcParam, { method: 'POST', body: file });
      if (r && r.id) uploadedIds.push(r.id);
    } catch (err) {
      errors.push('«' + file.name + '»: ' + err.message);
    }
  }
  if (uploadedIds.length) trackDocBatch(uploadedIds);
  if (errors.length) {
    if (list.length === 1) alert('خطا در آپلود — ' + errors[0]);
    else toast(errors.length + ' فایل آپلود نشد: ' + errors[0] + (errors.length > 1 ? ' و ' + (errors.length - 1) + ' مورد دیگر' : ''));
  }
  await loadDocs(state.activeProjectId);
}

async function uploadToChat(files) {
  const list = [...files];
  if (!list.length) return;
  const maxMb = Number(state.settings?.maxUploadMb) || 200;
  const tooBig = list.filter((f) => f.size > maxMb * 1024 * 1024);
  for (const f of tooBig) toast('«' + f.name + '» بزرگ‌تر از حد مجاز است (حداکثر ' + maxMb + ' مگابایت).');
  const okList = list.filter((f) => f.size <= maxMb * 1024 * 1024);
  if (!okList.length) return;
  if (!state.activeId) {
    const c = await api('/api/conversations', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: state.pendingAgent || undefined, thinking: state.pendingThinking || undefined }),
    });
    state.activeId = c.id;
    state.conversations.unshift({ id: c.id, title: c.title, model: c.model || null, mmproj: c.mmproj || '', agent_id: c.agent_id || null, thinking: c.thinking || 'off', created_at: Date.now(), updated_at: Date.now(), preview: '' });
    state.pendingAgent = ''; state.pendingThinking = 'off';
    state.messages = []; state.attachedDocs = new Set();
    $('#chat-title').textContent = c.title;
    renderMessages(); renderConvModelBar();
    await loadConversations();
  }
  let added = 0;
  const uploadedIds = [];
  for (const file of okList) {
    try {
      const r = await api('/api/documents?name=' + encodeURIComponent(file.name), { method: 'POST', body: file });
      await api('/api/conversations/' + state.activeId + '/documents', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ docId: r.id, attached: true }),
      });
      state.attachedDocs.add(r.id);
      if (r && r.id) uploadedIds.push(r.id);
      added++;
    } catch (err) {
      toast('خطا در «' + file.name + '»: ' + err.message);
    }
  }
  if (uploadedIds.length) trackDocBatch(uploadedIds);
  await loadDocs();
  renderDocs();
  if (added) toast(added + ' سند به این گفتگو اضافه شد');
}

/* ---------- folder scan / bulk import ---------- */

const FOLDER_BASELINE_KEY = 'gapyar.folderScanBaselines';
const ONE_GB = 1024 * 1024 * 1024;
const DROP_SUPPORTED_EXTS = new Set([
  'pdf', 'docx', 'txt', 'md', 'markdown', 'csv', 'log', 'json', 'xml', 'yaml', 'yml',
  'ini', 'cfg', 'conf', 'tex', 'rst', 'css', 'html', 'htm', 'py', 'c', 'h', 'cpp',
  'hpp', 'cc', 'js', 'ts', 'jsx', 'tsx', 'java', 'cs', 'go', 'rs', 'php', 'rb',
  'swift', 'kt', 'sh', 'bat', 'ps1', 'sql', 'r', 'm', 'pl', 'lua', 'asm', 's',
  'cmake', 'mak', 'makefile', 'gradle', 'vb', 'dart', 'scala', 'ex', 'erl', 'hs',
  'png', 'jpg', 'jpeg', 'bmp', 'webp', 'tif', 'tiff',
]);

function formatFileSize(bytes) {
  const n = Number(bytes) || 0;
  if (n >= 1073741824) return (n / 1073741824).toFixed(2) + ' GB';
  if (n >= 1048576) return (n / 1048576).toFixed(1) + ' MB';
  if (n >= 1024) return Math.round(n / 1024) + ' KB';
  return n + ' B';
}

function loadFolderBaselines() {
  try {
    const o = JSON.parse(localStorage.getItem(FOLDER_BASELINE_KEY) || '{}');
    return o && typeof o === 'object' ? o : {};
  } catch { return {}; }
}

function saveFolderBaselines(all) {
  const keys = Object.keys(all);
  if (keys.length > 20) {
    keys.sort((a, b) => (all[b].savedAt || 0) - (all[a].savedAt || 0));
    for (const k of keys.slice(20)) delete all[k];
  }
  try { localStorage.setItem(FOLDER_BASELINE_KEY, JSON.stringify(all)); } catch {}
}

// Compare a fresh scan with the previous scan of the same folder so the UI can
// highlight new and modified files, then remember this scan as the new baseline.
function flagAgainstBaseline(pathValue, files) {
  const all = loadFolderBaselines();
  const userPrefix = state.user ? state.user.username + ':' : '';
  const key = userPrefix + String(pathValue || '').toLowerCase();
  const prev = all[key]?.files || null;
  const flags = {};
  if (prev) {
    for (const f of files) {
      const old = prev[f.rel];
      if (!old) flags[f.rel] = 'new';
      else if (old.size !== f.size || Math.abs((Number(old.mtime) || 0) - (Number(f.mtime) || 0)) > 1500) flags[f.rel] = 'changed';
    }
  }
  const map = {};
  for (const f of files) map[f.rel] = { size: f.size, mtime: f.mtime };
  all[key] = { path: pathValue, savedAt: Date.now(), files: map };
  saveFolderBaselines(all);
  return { flags, hadBaseline: Boolean(prev) };
}

function openFolderModal() {
  $('#folder-modal').hidden = false;
  $('#folder-path').value = state.folderScan.path || '';
  const statusEl = $('#folder-scan-status');
  if (!state.folderScan.scanning) statusEl.textContent = '';
  statusEl.classList.remove('err');
  $('#folder-import-status').textContent = '';
  $('#folder-import-status').classList.remove('err');
  $('#folder-attach-wrap').hidden = !state.activeId;
  const scanning = Boolean(state.folderScan.scanning);
  $('#folder-scan-cancel').hidden = !scanning;
  $('#folder-scan-progress').hidden = !scanning;
  $('#folder-scan').disabled = scanning;
  renderFolderResults();
  setTimeout(() => { const inp = $('#folder-path'); if (inp && !inp.value) inp.focus(); }, 50);
}

function closeFolderModal() {
  $('#folder-modal').hidden = true;
  if (state.folderScan.scanning) cancelFolderScan();
}

function filteredFolderFiles() {
  const s = state.folderScan;
  const q = s.filter;
  const now = Date.now();
  const dateDays = Number(s.date) || 0;
  let out = s.files.filter((f) => {
    if (q && !f.name.toLowerCase().includes(q) && !f.rel.toLowerCase().includes(q)) return false;
    if (s.ext && f.ext !== s.ext) return false;
    if (s.size === 'lt1' && !(f.size < 1048576)) return false;
    if (s.size === '1to10' && !(f.size >= 1048576 && f.size <= 10 * 1048576)) return false;
    if (s.size === 'gt10' && !(f.size > 10 * 1048576)) return false;
    if (dateDays && !(now - (Number(f.mtime) || 0) <= dateDays * 86400000)) return false;
    return true;
  });
  out = [...out];
  const sort = s.sort || 'rel';
  if (sort === 'name') out.sort((a, b) => a.name.localeCompare(b.name, 'fa'));
  else if (sort === 'size-desc') out.sort((a, b) => b.size - a.size);
  else if (sort === 'size-asc') out.sort((a, b) => a.size - b.size);
  else if (sort === 'mtime-desc') out.sort((a, b) => b.mtime - a.mtime);
  else if (sort === 'mtime-asc') out.sort((a, b) => a.mtime - b.mtime);
  else out.sort((a, b) => a.rel.localeCompare(b.rel, 'fa'));
  return out;
}

function selectedFolderStats() {
  const sel = state.folderScan.selected;
  let bytes = 0;
  let count = 0;
  for (const f of state.folderScan.files) {
    if (sel.has(f.rel)) { bytes += Math.max(0, Number(f.size) || 0); count++; }
  }
  return { count, bytes };
}

function updateFolderSelection(shownCount) {
  const total = state.folderScan.files.length;
  const selected = state.folderScan.selected.size;
  const shown = shownCount == null ? filteredFolderFiles().length : shownCount;
  const stats = selectedFolderStats();
  const countEl = $('#folder-count');
  if (countEl) {
    const shownPart = shown !== total ? ' · ' + shown + ' نمایش' : '';
    countEl.textContent = selected ? selected + ' از ' + total + ' انتخاب شد' + shownPart : total + ' فایل' + shownPart;
  }
  const infoEl = $('#folder-selection-info');
  if (infoEl) {
    if (selected) {
      infoEl.textContent = 'حجم انتخاب‌شده: ' + formatFileSize(stats.bytes);
      infoEl.classList.toggle('warn', stats.bytes > ONE_GB);
    } else {
      infoEl.textContent = '';
      infoEl.classList.remove('warn');
    }
  }
  const btn = $('#folder-import');
  if (btn) {
    btn.disabled = selected === 0 || state.folderScan.scanning;
    btn.textContent = selected
      ? 'ایندکس کردن ' + selected + ' فایل (' + formatFileSize(stats.bytes) + ')'
      : 'ایندکس کردن انتخاب‌شده‌ها';
  }
}

function populateFolderExtFilter() {
  const sel = $('#folder-ext-filter');
  if (!sel) return;
  const exts = [...new Set(state.folderScan.files.map((f) => f.ext))].sort();
  const sig = exts.join(',');
  if (sel.dataset.sig === sig) return;
  sel.dataset.sig = sig;
  sel.innerHTML = '<option value="">همهٔ پسوندها</option>';
  for (const ext of exts) {
    const opt = document.createElement('option');
    opt.value = ext;
    opt.textContent = ext.toUpperCase();
    sel.appendChild(opt);
  }
  sel.value = exts.includes(state.folderScan.ext) ? state.folderScan.ext : '';
  state.folderScan.ext = sel.value;
}

function renderFolderResults() {
  const listEl = $('#folder-file-list');
  if (!listEl) return;
  populateFolderExtFilter();
  const files = filteredFolderFiles();
  const total = state.folderScan.files.length;
  $('#folder-results').hidden = total === 0;
  listEl.innerHTML = '';
  if (!files.length && total) {
    const empty = document.createElement('div');
    empty.className = 'folder-file-empty';
    empty.textContent = 'فایلی با این فیلترها پیدا نشد.';
    listEl.appendChild(empty);
  }
  for (const f of files) {
    const result = state.folderScan.results[f.rel] || null;
    const flag = state.folderScan.flags[f.rel] || null;
    const row = document.createElement('label');
    row.className = 'folder-file-row' + (result?.ok ? ' done' : '') + (result && !result.ok ? ' has-error' : '');
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = state.folderScan.selected.has(f.rel) || Boolean(result?.ok);
    cb.disabled = Boolean(result?.ok);
    cb.addEventListener('change', () => {
      if (cb.checked) state.folderScan.selected.add(f.rel);
      else state.folderScan.selected.delete(f.rel);
      updateFolderSelection();
    });
    const ext = document.createElement('div');
    ext.className = 'ext';
    ext.textContent = f.ext;
    const info = document.createElement('div');
    info.className = 'f-info';
    const nm = document.createElement('div');
    nm.className = 'f-name';
    nm.textContent = f.name;
    const rel = document.createElement('div');
    rel.className = 'f-rel';
    rel.textContent = f.rel;
    const badges = document.createElement('div');
    badges.className = 'f-badges';
    if (flag === 'new') {
      const b = document.createElement('span');
      b.className = 'f-badge new';
      b.textContent = 'جدید';
      badges.appendChild(b);
    } else if (flag === 'changed') {
      const b = document.createElement('span');
      b.className = 'f-badge changed';
      b.textContent = 'تغییریافته';
      badges.appendChild(b);
    }
    if (f.existing && !result?.ok) {
      const b = document.createElement('span');
      b.className = 'f-badge existing';
      b.title = 'سندی با همین نام و حجم از قبل در کتابخانهٔ شما هست';
      b.textContent = 'قبلاً اضافه شده';
      badges.appendChild(b);
    }
    if (result?.ok) {
      const b = document.createElement('span');
      b.className = 'f-badge ok';
      b.textContent = result.replaced ? 'جایگزین شد' : 'افزوده شد';
      badges.appendChild(b);
    }
    info.append(nm, rel);
    if (badges.childNodes.length) info.appendChild(badges);
    if (result && !result.ok) {
      const err = document.createElement('div');
      err.className = 'f-error';
      err.textContent = 'خطا: ' + (result.error || 'نامشخص');
      const retry = document.createElement('button');
      retry.type = 'button';
      retry.className = 'mini f-retry';
      retry.textContent = 'تلاش دوباره';
      retry.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        retryFolderFile(f.rel);
      });
      err.appendChild(retry);
      info.appendChild(err);
    }
    const size = document.createElement('div');
    size.className = 'f-size';
    size.textContent = formatFileSize(f.size);
    row.append(cb, ext, info, size);
    listEl.appendChild(row);
  }
  const chk = $('#folder-replace');
  if (chk) {
    const dupFailed = Object.values(state.folderScan.results).some((r) => r && !r.ok && r.duplicate);
    chk.closest('.folder-replace-wrap')?.classList.toggle('highlight', dupFailed && !chk.checked);
  }
  updateFolderSelection(files.length);
}

function folderSelectAll() {
  for (const f of filteredFolderFiles()) {
    if (!state.folderScan.results[f.rel]?.ok) state.folderScan.selected.add(f.rel);
  }
  renderFolderResults();
}

function folderSelectNone() {
  state.folderScan.selected.clear();
  renderFolderResults();
}

function folderSelectChanged() {
  const flags = state.folderScan.flags || {};
  let count = 0;
  for (const f of state.folderScan.files) {
    if ((flags[f.rel] === 'new' || flags[f.rel] === 'changed') && !state.folderScan.results[f.rel]?.ok) {
      state.folderScan.selected.add(f.rel);
      count++;
    }
  }
  const statusEl = $('#folder-import-status');
  statusEl.classList.remove('err');
  if (!count) {
    statusEl.textContent = state.folderScan.hadBaseline
      ? 'فایل جدید یا تغییریافته‌ای نسبت به اسکن قبلی این پوشه پیدا نشد.'
      : 'این اولین اسکن این پوشه است؛ برای مقایسه، بعداً دوباره اسکن کنید.';
  } else {
    statusEl.textContent = count + ' فایل جدید یا تغییریافته انتخاب شد.';
  }
  renderFolderResults();
}

async function browseDocumentFolder() {
  const btn = $('#folder-browse');
  const statusEl = $('#folder-scan-status');
  const oldLabel = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'در انتظار انتخاب…';
  try {
    const r = await api('/api/documents/browse-folder', { method: 'POST' });
    if (r.path) {
      $('#folder-path').value = r.path;
      await scanFolder();
    }
  } catch (err) {
    statusEl.textContent = 'خطا: ' + err.message;
    statusEl.classList.add('err');
  } finally {
    btn.disabled = false;
    btn.textContent = oldLabel;
  }
}

async function cancelFolderScan() {
  if (!state.folderScan.scanning || !state.folderScan.jobId) return;
  const cancelBtn = $('#folder-scan-cancel');
  if (cancelBtn) cancelBtn.disabled = true;
  const statusEl = $('#folder-scan-status');
  if (statusEl) statusEl.textContent = 'در حال لغو اسکن…';
  try { await api('/api/documents/scan/' + state.folderScan.jobId + '/cancel', { method: 'POST' }); } catch {}
}

function applyScanResult(r) {
  const statusEl = $('#folder-scan-status');
  const input = $('#folder-path');
  state.folderScan.path = r.path;
  input.value = r.path;
  state.folderScan.files = Array.isArray(r.files) ? r.files : [];
  state.folderScan.selected = new Set();
  state.folderScan.results = {};
  state.folderScan.filter = '';
  state.folderScan.ext = '';
  state.folderScan.size = '';
  state.folderScan.date = '';
  state.folderScan.sort = 'rel';
  const baseline = flagAgainstBaseline(r.path, state.folderScan.files);
  state.folderScan.flags = baseline.flags;
  state.folderScan.hadBaseline = baseline.hadBaseline;
  $('#folder-filter').value = '';
  $('#folder-ext-filter').dataset.sig = '';
  $('#folder-size-filter').value = '';
  $('#folder-date-filter').value = '';
  $('#folder-sort').value = 'rel';
  const replaceEl = $('#folder-replace');
  if (replaceEl) {
    replaceEl.checked = false;
    replaceEl.closest('.folder-replace-wrap')?.classList.remove('highlight');
  }
  const skipped = r.skipped || {};
  const extra = [];
  if (skipped.unsupported) extra.push(skipped.unsupported + ' فایل نامعتبر');
  if (skipped.tooBig) extra.push(skipped.tooBig + ' فایل بزرگ‌تر از ' + r.maxUploadMb + ' مگابایت');
  if (skipped.unreadable) extra.push(skipped.unreadable + ' مورد غیرقابل خواندن');
  const shown = state.folderScan.files.length;
  let msg;
  if (!shown) {
    msg = 'در این پوشه فایل قابل ایندکسی (PDF، Word، متن، کد یا عکس) پیدا نشد.';
  } else if (r.matched > shown) {
    msg = shown + ' از ' + r.matched + ' فایل قابل ایندکس نمایش داده شد (فهرست به ' + shown + ' فایل محدود شد).';
  } else {
    msg = shown + ' فایل قابل ایندکس در این پوشه پیدا شد.';
  }
  if (extra.length) msg += ' نادیده گرفته‌شد: ' + extra.join('، ') + '.';
  statusEl.textContent = msg;
  if (!shown) statusEl.classList.add('err');
  state.folderScan.scanning = false;
  const cancelBtn = $('#folder-scan-cancel');
  if (cancelBtn) { cancelBtn.hidden = true; cancelBtn.disabled = false; }
  const progEl = $('#folder-scan-progress');
  if (progEl) progEl.hidden = true;
  const scanBtn = $('#folder-scan');
  if (scanBtn) { scanBtn.disabled = false; scanBtn.textContent = 'اسکن پوشه'; }
}

async function scanFolder() {
  const input = $('#folder-path');
  const statusEl = $('#folder-scan-status');
  const btn = $('#folder-scan');
  const cancelBtn = $('#folder-scan-cancel');
  const progEl = $('#folder-scan-progress');
  const pathValue = input.value.trim();
  statusEl.classList.remove('err');
  if (state.folderScan.scanning) return;
  if (!pathValue) {
    statusEl.textContent = 'مسیر پوشه را وارد کنید یا «انتخاب پوشه…» را بزنید.';
    statusEl.classList.add('err');
    return;
  }
  const oldLabel = btn.textContent;
  state.folderScan.scanning = true;
  state.folderScan.jobId = null;
  btn.disabled = true;
  btn.textContent = 'در حال اسکن…';
  if (cancelBtn) { cancelBtn.hidden = false; cancelBtn.disabled = false; }
  if (progEl) progEl.hidden = false;
  statusEl.textContent = 'در حال اسکن پوشه…';
  let finished = false;
  try {
    const start = await api('/api/documents/scan', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: pathValue }),
    });
    const jobId = start.jobId;
    state.folderScan.jobId = jobId;
    if (start.maxUploadMb && state.settings) state.settings.maxUploadMb = state.settings.maxUploadMb || start.maxUploadMb;
    while (true) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      const st = await api('/api/documents/scan/' + jobId);
      if (st.status === 'running') {
        statusEl.textContent = 'در حال اسکن… ' + (st.dirs || 0) + ' پوشه بررسی شد، ' + (st.matched || 0) + ' فایل قابل ایندکس پیدا شد';
        continue;
      }
      if (st.status === 'cancelled') {
        statusEl.textContent = 'اسکن لغو شد (' + (st.dirs || 0) + ' پوشه بررسی شد، ' + (st.matched || 0) + ' فایل پیدا شد).';
      } else if (st.status === 'error') {
        throw new Error(st.error || 'خطای نامشخص');
      } else {
        applyScanResult(st);
        finished = true;
      }
      break;
    }
  } catch (err) {
    statusEl.textContent = 'خطا در اسکن: ' + err.message;
    statusEl.classList.add('err');
    if (!finished && !state.folderScan.files.length) {
      state.folderScan.files = [];
      state.folderScan.selected = new Set();
    }
  } finally {
    state.folderScan.scanning = false;
    state.folderScan.jobId = null;
    if (cancelBtn) { cancelBtn.hidden = true; cancelBtn.disabled = false; }
    if (progEl) progEl.hidden = true;
    btn.disabled = false;
    btn.textContent = oldLabel;
  }
  renderFolderResults();
}

function callImport(rels, projectId) {
  const attach = Boolean(state.activeId) && Boolean($('#folder-attach')?.checked);
  const replace = Boolean($('#folder-replace')?.checked);
  return api('/api/documents/import', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      dir: state.folderScan.path,
      files: rels,
      project_id: projectId || state.activeProjectId || null,
      conversation_id: state.activeId || null,
      attach,
      replace,
    }),
  });
}

function applyImportResult(r) {
  const imported = r.imported || [];
  const failed = r.failed || [];
  for (const d of imported) {
    state.folderScan.results[d.rel] = {
      ok: true, replaced: Boolean(d.replaced), replacedName: d.replacedName || null,
    };
  }
  for (const f of failed) {
    state.folderScan.results[f.rel] = { ok: false, error: f.error || 'خطا', duplicate: Boolean(f.duplicate) };
  }
  if (r.attached) state.attachedDocs = new Set(r.attached);
  if (imported.length) {
    trackDocBatch(imported.map((d) => d.id));
    for (const d of imported) state.folderScan.selected.delete(d.rel);
  }
  // Keep only failed files selected so the main button can retry them.
  for (const f of failed) state.folderScan.selected.add(f.rel);
  return { imported, failed };
}

function notifyTooBig(bytes) {
  if (bytes <= ONE_GB) return true;
  return confirm('حجم فایل‌های انتخاب‌شده ' + formatFileSize(bytes) +
    ' است و از ۱ گیگابایت بیشتر است. افزودن و ایندکس همهٔ آن‌ها ممکن است زمان زیادی طول بکشد. ادامه می‌دهید؟');
}

async function importFolderSelection() {
  if (!state.folderScan.selected.size || !state.folderScan.path) return;
  const rels = [...state.folderScan.selected];
  if (!notifyTooBig(selectedFolderStats().bytes)) return;
  const btn = $('#folder-import');
  const statusEl = $('#folder-import-status');
  btn.disabled = true;
  statusEl.classList.remove('err');
  statusEl.textContent = 'در حال افزودن فایل‌ها و شروع ایندکس…';
  try {
    const r = await callImport(rels);
    const { imported, failed } = applyImportResult(r);
    const attach = Boolean(state.activeId) && Boolean($('#folder-attach')?.checked);
    const replaced = imported.filter((d) => d.replaced).length;
    if (imported.length) {
      toast(imported.length + ' سند در صف ایندکس قرار گرفت' +
        (replaced ? ' (' + replaced + ' جایگزین شد)' : '') +
        (attach ? ' و به گفتگو اضافه شد' : ''));
    }
    if (failed.length) {
      statusEl.classList.add('err');
      statusEl.textContent = (imported.length ? imported.length + ' سند اضافه شد. ' : '') +
        failed.length + ' مورد خطا داشت: ' +
        failed.slice(0, 3).map((f) => f.rel + ' (' + f.error + ')').join(' · ') +
        (failed.length > 3 ? ' و ' + (failed.length - 3) + ' مورد دیگر' : '');
    } else if (imported.length) {
      statusEl.textContent = imported.length + ' سند اضافه شد و در صف ایندکس قرار گرفت' +
        (replaced ? ' (' + replaced + ' جایگزین شد)' : '') + '.';
    } else {
      statusEl.classList.add('err');
      statusEl.textContent = 'هیچ فایلی اضافه نشد.';
    }
    await loadDocs(state.activeProjectId);
    if (imported.length && !failed.length) closeFolderModal();
  } catch (err) {
    statusEl.classList.add('err');
    statusEl.textContent = 'خطا در افزودن: ' + err.message;
  } finally {
    renderFolderResults();
  }
}

async function retryFolderFile(rel) {
  if (!state.folderScan.path) return;
  const statusEl = $('#folder-import-status');
  statusEl.classList.remove('err');
  statusEl.textContent = 'در حال تلاش دوباره برای «' + rel + '»…';
  try {
    const r = await callImport([rel]);
    const { imported, failed } = applyImportResult(r);
    if (imported.length) {
      toast('«' + (imported[0].name || rel) + '» اضافه شد');
      statusEl.textContent = '«' + (imported[0].name || rel) + '» اضافه شد و در صف ایندکس قرار گرفت.';
    } else if (failed.length) {
      statusEl.classList.add('err');
      statusEl.textContent = failed[0].rel + ': ' + failed[0].error;
    }
    await loadDocs(state.activeProjectId);
  } catch (err) {
    statusEl.classList.add('err');
    statusEl.textContent = 'خطا: ' + err.message;
  }
  renderFolderResults();
}

async function makeProjectFromFolder() {
  if (!state.folderScan.path) {
    const statusEl = $('#folder-scan-status');
    statusEl.textContent = 'ابتدا یک پوشه را اسکن کنید.';
    statusEl.classList.add('err');
    return;
  }
  const baseName = state.folderScan.path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() || 'پروژه';
  const name = prompt('نام پروژهٔ جدید (فایل‌های انتخاب‌شده در آن قرار می‌گیرند):', baseName);
  if (!name || !name.trim()) return;
  if (!state.folderScan.selected.size) {
    for (const f of state.folderScan.files) {
      if (!state.folderScan.results[f.rel]?.ok) state.folderScan.selected.add(f.rel);
    }
    renderFolderResults();
  }
  const rels = [...state.folderScan.selected];
  if (!rels.length) { toast('فایلی برای افزودن به پروژه وجود ندارد'); return; }
  if (!notifyTooBig(selectedFolderStats().bytes)) return;
  const btn = $('#folder-make-project');
  const statusEl = $('#folder-import-status');
  if (btn) btn.disabled = true;
  statusEl.classList.remove('err');
  statusEl.textContent = 'در حال ساخت پروژه و افزودن فایل‌ها…';
  try {
    const p = await createProject(name.trim(), 'ساخته‌شده از پوشهٔ ' + state.folderScan.path);
    const r = await callImport(rels, p.id);
    const { imported, failed } = applyImportResult(r);
    await loadProjects();
    state.activeProjectId = p.id;
    renderProjects();
    if (state.activeId) {
      try {
        await api('/api/conversations/' + state.activeId, {
          method: 'PATCH', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project_id: p.id }),
        });
      } catch {}
    }
    renderConvList();
    if (imported.length) {
      toast(imported.length + ' سند در پروژهٔ «' + p.name + '» قرار گرفت' +
        (failed.length ? ' (' + failed.length + ' مورد خطا)' : ''));
    }
    if (failed.length) {
      statusEl.classList.add('err');
      statusEl.textContent = imported.length + ' سند به پروژهٔ «' + p.name + '» اضافه شد؛ ' +
        failed.length + ' مورد خطا داشت: ' + failed.slice(0, 2).map((f) => f.rel + ' (' + f.error + ')').join(' · ');
    } else if (imported.length) {
      statusEl.textContent = imported.length + ' سند به پروژهٔ «' + p.name + '» اضافه شد و در صف ایندکس قرار گرفت.';
    }
    await loadDocs(state.activeProjectId);
    if (imported.length && !failed.length) closeFolderModal();
  } catch (err) {
    statusEl.classList.add('err');
    statusEl.textContent = 'خطا در ساخت پروژه: ' + err.message;
    if (btn) btn.disabled = false;
  } finally {
    if (btn) btn.disabled = false;
    renderFolderResults();
  }
}

/* ---------- dragging folders onto the upload area ---------- */

function dataTransferEntries(dataTransfer) {
  const items = dataTransfer && dataTransfer.items ? [...dataTransfer.items] : [];
  const entries = [];
  for (const it of items) {
    if (it.kind !== 'file') continue;
    const entry = typeof it.webkitGetAsEntry === 'function' ? it.webkitGetAsEntry() : null;
    if (entry) entries.push(entry);
  }
  return entries;
}

function readEntryFiles(entry, trail, out, depth = 0) {
  return new Promise((resolve) => {
    if (!entry) { resolve(); return; }
    if (entry.isFile) {
      entry.file((file) => {
        try { file._rel = trail ? trail + '/' + file.name : ''; } catch {}
        out.push(file);
        resolve();
      }, () => resolve());
    } else if (entry.isDirectory) {
      if (depth > 10 || entry.name.startsWith('.')) { resolve(); return; }
      const reader = entry.createReader();
      const base = trail ? trail + '/' + entry.name : entry.name;
      const readBatch = () => {
        reader.readEntries(async (batch) => {
          if (!batch.length) { resolve(); return; }
          for (const child of batch) await readEntryFiles(child, base, out, depth + 1);
          readBatch();
        }, () => resolve());
      };
      readBatch();
    } else {
      resolve();
    }
  });
}

async function handleDocDrop(dataTransfer) {
  if (!dataTransfer) return;
  const entries = dataTransferEntries(dataTransfer);
  if (!entries.length) {
    if (dataTransfer.files && dataTransfer.files.length) uploadFiles(dataTransfer.files);
    return;
  }
  // Some desktop shells expose the absolute path of a dropped entry; in that
  // case scan it server-side. Plain browsers do not, so upload via File API.
  const firstDir = entries.find((e) => e.isDirectory);
  const firstPath = firstDir && typeof firstDir.path === 'string' ? firstDir.path : '';
  const isAbs = /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(firstPath);
  const canScan = state.isAdmin || Boolean(state.settings && state.settings.usersCanScanFolders);
  if (entries.length === 1 && firstDir && isAbs && canScan) {
    openFolderModal();
    $('#folder-path').value = firstPath;
    await scanFolder();
    return;
  }
  const files = [];
  for (const entry of entries) await readEntryFiles(entry, '', files, 0);
  const usable = files.filter((f) => {
    const name = f.name || '';
    if (!name || name.startsWith('.')) return false;
    const ext = name.includes('.') ? name.split('.').pop().toLowerCase() : '';
    return DROP_SUPPORTED_EXTS.has(ext);
  });
  if (!usable.length) { toast('فایل قابل ایندکسی در موارد رهاشده پیدا نشد'); return; }
  const maxCount = 2000;
  if (usable.length > maxCount) {
    toast('بیش از ' + maxCount + ' فایل پیدا شد؛ فقط ' + maxCount + ' فایل اول آپلود می‌شود');
  }
  await uploadFiles(usable.slice(0, maxCount));
}

function updateScanFolderVisibility() {
  const btn = $('#scan-folder-btn');
  if (!btn) return;
  const allowed = state.isAdmin || Boolean(state.settings && state.settings.usersCanScanFolders);
  btn.hidden = !allowed;
}

/* ---------- export ---------- */

async function exportConversation(book = false, format = 'docx') {
  if (!state.activeId || !state.messages.length) { alert('ابتدا یک گفتگو دارای پیام باز کنید.'); return; }
  try {
        const params = new URLSearchParams();
    if (book) params.set('mode', 'book');
    if (format === 'pdf') params.set('format', 'pdf');
    const qs = params.toString();
    const res = await fetch('/api/conversations/' + state.activeId + '/export' + (qs ? '?' + qs : ''));
    if (!res.ok) { let m = 'خطا'; try { m = (await res.json()).error; } catch {} throw new Error(m); }
    const blob = await res.blob();
    const cd = res.headers.get('content-disposition') || '';
    let fname = 'conversation.' + format;
    const star = /filename\*=UTF-8''([^;]+)/.exec(cd);
    if (star) fname = decodeURIComponent(star[1]);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = fname;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  } catch (err) { alert('خطا در خروجی Word: ' + err.message); }
}

/* ---------- models ---------- */

async function loadModels() {
  state.models = await api('/api/models');
  if (!state.selectedModel) state.selectedModel = state.models.active;
  renderModels();
  renderConvModelBar();
}

function currentConv() {
  return state.conversations.find((c) => c.id === state.activeId) || null;
}

/* ---------- agents / skills (per conversation) ---------- */

async function loadAgents() {
  try { state.agents = await api('/api/agents'); } catch { state.agents = []; }
  populateConvAgentSelect();
  renderAgentBadge();
}

function populateConvAgentSelect() {
  const sel = $('#conv-agent');
  if (!sel) return;
  const prev = sel.value;
  sel.innerHTML = '';
  const def = document.createElement('option');
  def.value = '';
  def.textContent = '🧭 دستیار عمومی';
  sel.appendChild(def);
  for (const a of state.agents) {
    const opt = document.createElement('option');
    opt.value = a.id;
    opt.textContent = `${a.emoji} ${a.name}`;
    opt.title = a.description || a.name;
    sel.appendChild(opt);
  }
  sel.value = [...sel.options].some((o) => o.value === prev) ? prev : '';
}

function activeAgentId() {
  const conv = currentConv();
  return conv ? (conv.agent_id || '') : state.pendingAgent;
}

function renderAgentBadge() {
  const badge = $('#agent-badge');
  if (!badge) return;
  const a = state.agents.find((x) => x.id === activeAgentId());
  if (a) {
    badge.hidden = false;
    badge.textContent = `${a.emoji} ${a.name}`;
    badge.title = a.description || a.name;
  } else {
    badge.hidden = true;
  }
}

async function saveConvAgent() {
  const agentId = $('#conv-agent').value;
  if (!state.activeId) {
    state.pendingAgent = agentId;
    renderConvModelBar();
    $('#conv-model-note').textContent = agentId ? 'نقش این دستیار برای گفتگوی جدید اعمال می‌شود' : '';
    return;
  }
  try {
    await api('/api/conversations/' + state.activeId, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId: agentId || null }),
    });
    const conv = currentConv();
    if (conv) conv.agent_id = agentId || null;
    renderConvModelBar();
    $('#conv-model-note').textContent = agentId ? 'نقش این دستیار اعمال شد' : '';
  } catch (err) {
    toast('خطا: ' + err.message);
    renderConvModelBar();
  }
}

function renderConvModelBar() {
  const agentSel = $('#conv-agent');
  if (agentSel) {
    const agent = activeAgentId();
    agentSel.value = [...agentSel.options].some((o) => o.value === agent) ? agent : '';
  }
  $('#conv-model-note').textContent = '';
  renderLoadedModel();
  renderAgentBadge();
  renderThinkingUI();
}

function renderLoadedModel() {
  const el = $('#loaded-model');
  const name = currentModelName();
  const label = name ? prettyModel(name) : 'بدون مدل';
  if (el) {
    el.textContent = label;
    el.title = name
      ? `${label} — برای تغییر مدل از تب مدل‌ها استفاده کنید`
      : 'مدل لود نشده است؛ از تب مدل‌ها بارگذاری کنید';
  }
  const popModel = $('#token-pop-model');
  if (popModel) popModel.textContent = name ? prettyModel(name) : '—';
  updateVisionUI();
}

function modelEntry(ref) {
  if (!state.models || !ref) return null;
  return state.models.files.find((f) => !f.mmproj && sameModel(f.ref, ref)) || null;
}

function currentVisionOn() {
  return Boolean(state.status && state.status.vision);
}

function updateVisionUI() {
  const vision = currentVisionOn();
  $('#attach').hidden = !vision;
  if (!vision && state.pendingImages.length) clearAttachments();
}

function currentModelName() {
  return (state.status && state.status.chatModel) || (state.models && state.models.active) || '';
}

function modelThinkingCapable(name) {
  if (!name) return false;
  if (state.models) {
    const f = state.models.files.find((x) => !x.mmproj && sameModel(x.ref, name));
    if (f) return Boolean(f.thinking);
  }
  const n = String(name).split(/[\\/]/).pop().toLowerCase();
  return /qwen3|deepseek|reason|thinking|magistral|qwq|(^|[^a-z])r1([^0-9]|$)/.test(n);
}

function renderThinkingToggle() {
  const btn = $('#thinking-view');
  if (!btn) return;
  btn.classList.toggle('active', state.showThinking);
  btn.title = state.showThinking ? 'نمایش تفکر مدل: روشن' : 'نمایش تفکر مدل: خاموش';
}

function renderThinkingUI() {
  const sel = $('#conv-thinking');
  if (!sel) return;
  const capable = modelThinkingCapable(currentModelName());
  sel.hidden = false;
  sel.classList.toggle('thinking-unsupported', !capable);
  sel.title = capable
    ? 'سطح تفکر مدل'
    : 'این مدل احتمالاً تفکر را پشتیبانی نمی‌کند؛ تنظیم برای مدل‌های Qwen3/DeepSeek-R1/Thinking اعمال می‌شود.';
  const conv = currentConv();
  const level = conv ? (conv.thinking || 'off') : state.pendingThinking;
  sel.value = [...sel.options].some((o) => o.value === level) ? level : 'off';
  renderThinkingToggle();
}

let liveThink = null;

function makeThinkingBlock(text, open) {
  const d = document.createElement('details');
  d.className = 'thinking-block';
  d.hidden = !state.showThinking;
  if (open) d.open = true;
  const s = document.createElement('summary');
  s.textContent = 'تفکر مدل';
  const p = document.createElement('div');
  p.className = 'thinking-text';
  p.textContent = text;
  d.append(s, p);
  return d;
}

function toggleThinkingView() {
  state.showThinking = !state.showThinking;
  localStorage.setItem('gapyar-show-thinking', state.showThinking ? '1' : '0');
  renderThinkingToggle();
  for (const el of document.querySelectorAll('.thinking-block')) el.hidden = !state.showThinking;
  if (liveThink) liveThink.applyPref();
}

async function saveConvThinking() {
  const level = $('#conv-thinking').value;
  if (!state.activeId) {
    state.pendingThinking = level;
    $('#conv-model-note').textContent = 'سطح تفکر برای گفتگوی جدید اعمال می‌شود';
    return;
  }
  try {
    await api('/api/conversations/' + state.activeId, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ thinking: level }),
    });
    const conv = currentConv();
    if (conv) conv.thinking = level;
    $('#conv-model-note').textContent = 'سطح تفکر با ارسال بعدی اعمال می‌شود';
  } catch (err) {
    toast('خطا: ' + err.message);
    renderThinkingUI();
  }
}


let downloadPoll = null;
async function startModelDownload() {
  const url = $('#model-download-url').value.trim();
  const name = $('#model-download-name').value.trim();
  if (!url || !name) { toast('آدرس و نام فایل را وارد کنید'); return; }
  try {
    const r = await api('/api/models/download', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url, name }),
    });
    toast('دانلود شروع شد');
    pollDownloads();
  } catch (err) { alert(err.message); }
}
async function pollDownloads() {
  if (downloadPoll) return;
  downloadPoll = setInterval(async () => {
    try {
      const list = await api('/api/models/downloads');
      const active = list.filter((d) => d.status === 'downloading');
      const box = $('#model-download-status');
      if (!active.length) {
        const last = list[0];
        if (last && last.status === 'done') box.innerHTML = '<span class="ok">دانلود تکمیل شد: ' + escapeHtml(last.name) + '</span>';
        else if (last && last.status === 'error') box.innerHTML = '<span class="err">خطا: ' + escapeHtml(last.error) + '</span>';
        clearInterval(downloadPoll); downloadPoll = null;
        await loadModels(); renderModels();
        return;
      }
      const d = active[0];
      const pct = d.total ? Math.round(d.received / d.total * 100) : 0;
      const mb = (d.received / 1048576).toFixed(1);
      box.innerHTML = '<span class="spinner"></span> در حال دانلود ' + escapeHtml(d.name) + ': ' + mb + ' MB (' + pct + '%)';
    } catch {}
  }, 1500);
}

function renderModels() {
  if (!state.models) return;
  const m = state.models;
  const engine = m.activeBackend === 'gpu'
    ? 'GPU ' + (m.gpuBuild === 'cuda' ? 'CUDA' : m.gpuBuild === 'vulkan' ? 'Vulkan' : '')
    : 'CPU';
  const activeEntry = modelEntry(m.active);
  const activeVision = m.activeMmproj || (activeEntry && activeEntry.pairedMmproj);
  $('#model-current').textContent = 'مدل فعال (همهٔ گفتگوها): ' + prettyModel(m.active) + (activeVision ? ' + تصویری' : '') + ' · موتور فعال: ' + engine.trim() + (m.gpuNote ? ' — ' + m.gpuNote : '');
  $('#model-admin-controls').hidden = !m.isAdmin;
  $('#model-steps').hidden = !m.isAdmin;
  const applyBtn = $('#model-apply');
  if (applyBtn) {
    applyBtn.disabled = state.modelBusy;
    applyBtn.textContent = state.modelBusy ? 'در حال بارگذاری…' : 'انتخاب و بارگذاری مدل';
  }
  const list = $('#model-list');
  list.innerHTML = '';
  const models = m.files.filter((x) => !x.mmproj).sort((a, b) => {
    const aa = sameModel(a.ref, m.active);
    const bb = sameModel(b.ref, m.active);
    if (aa !== bb) return aa ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const buildItem = (f) => {
    const selected = sameModel(f.ref, state.selectedModel);
    const active = sameModel(f.ref, m.active);
    const src = sourceLabel(f);
    const el = document.createElement('div');
    el.className = 'model-item' + (selected ? ' selected' : '');
    const size = (f.size / 1073741824).toFixed(1) + ' GB';
    const role = f.curatedRole
      ? '<div class="curated-note">' + escapeHtml(f.curatedRole) + (f.curatedNote ? ' — ' + escapeHtml(f.curatedNote) : '') + '</div>'
      : '';
    el.innerHTML =
      (m.isAdmin ? '<input type="radio" name="model"' + (selected ? ' checked' : '') + '>' : '') +
      '<div class="info"><div class="name"></div><div class="meta">' + size + (active ? ' · فعال' : '') + (f.pairedMmproj ? ' · تصویری' : '') + (src ? ' · ' + escapeHtml(src) : '') + '</div>' + role + '</div>' +
      (m.isAdmin && !active ? '<button class="load" title="انتخاب و بارگذاری این مدل"' + (state.modelBusy ? ' disabled' : '') + '>بارگذاری</button>' : '') +
      (m.isAdmin && f.source === 'models' && !active ? '<button class="del" title="حذف فایل">' + ICON_TRASH + '</button>' : '');
    el.querySelector('.name').textContent = prettyModel(f.name);
    el.querySelector('.name').title = f.ref;
    if (m.isAdmin) {
      el.addEventListener('click', () => {
        if (state.modelBusy) return;
        state.selectedModel = f.ref;
        renderModels();
      });
      const load = el.querySelector('.load');
      if (load) load.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (state.modelBusy) return;
        state.selectedModel = f.ref;
        renderModels();
        await applyModel();
      });
      const del = el.querySelector('.del');
      if (del) del.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (!confirm('فایل مدل «' + f.name + '» حذف شود؟')) return;
        await api('/api/models/' + encodeURIComponent(f.name), { method: 'DELETE' });
        if (sameModel(state.selectedModel, f.ref)) state.selectedModel = m.active;
        await loadModels();
      });
    }
    return el;
  };
  const featured = models.filter((f) => f.curatedRank >= 0 || sameModel(f.ref, m.active));
  const others = models.filter((f) => !featured.includes(f));
  featured.sort((a, b) => {
    const aa = sameModel(a.ref, m.active);
    const bb = sameModel(b.ref, m.active);
    if (aa !== bb) return aa ? -1 : 1;
    const ar = a.curatedRank >= 0 ? a.curatedRank : 99;
    const br = b.curatedRank >= 0 ? b.curatedRank : 99;
    if (ar !== br) return ar - br;
    return a.name.localeCompare(b.name);
  });
  if (featured.length) {
    const title = document.createElement('div');
    title.className = 'model-section-title';
    title.textContent = 'پیشنهادی: شروع سریع، نگارش و ترجمه';
    const hint = document.createElement('div');
    hint.className = 'model-section-hint';
    hint.textContent = 'Gemma-3-1B برای شروع سریع، Qwen3.8-14B برای بیشترین کیفیت نگارش، Qwen3-8B برای GPU ۸GB و Index-Translate-2B برای ترجمه.';
    list.append(title, hint);
    for (const f of featured) list.appendChild(buildItem(f));
  }
  if (others.length && m.isAdmin) {
    const det = document.createElement('details');
    det.className = 'model-others';
    det.open = others.some((f) => sameModel(f.ref, state.selectedModel));
    const sum = document.createElement('summary');
    sum.textContent = 'سایر مدل‌ها (' + others.length + ') — تخصصی و آزمایشی';
    det.appendChild(sum);
    for (const f of others) det.appendChild(buildItem(f));
    list.appendChild(det);
  } else if (others.length) {
    const note = document.createElement('p');
    note.className = 'muted small model-others-note';
    note.textContent = 'مدل‌های تخصصی دیگر فقط توسط مدیر قابل انتخاب‌اند.';
    list.appendChild(note);
  }
  renderMmprojChoice(m);
}

function renderMmprojChoice(m) {
  const sel = $('#mmproj-select');
  if (!sel) return;
  sel.disabled = state.modelBusy;
  const entry = modelEntry(state.selectedModel || m.active);
  const selectedEl = $('#model-selected');
  if (selectedEl) {
    selectedEl.textContent = entry
      ? 'مدل انتخاب‌شده: ' + prettyModel(entry.name) + (sourceLabel(entry) ? ' — ' + sourceLabel(entry) : '')
      : 'برای شروع، یک مدل را از فهرست پایین انتخاب کنید.';
  }
  sel.innerHTML = '';
  const auto = document.createElement('option');
  auto.value = '__auto__';
  auto.textContent = 'خودکار' + (entry && entry.mmprojMode === 'auto' && entry.pairedMmproj ? ' — ' + prettyModel(entry.pairedMmproj) : '');
  sel.appendChild(auto);
  const none = document.createElement('option');
  none.value = '__none__';
  none.textContent = 'بدون تصویر';
  sel.appendChild(none);
  for (const f of m.files.filter((x) => x.mmproj)) {
    const opt = document.createElement('option');
    opt.value = f.ref;
    opt.textContent = f.name + (sourceLabel(f) ? ' — ' + sourceLabel(f) : '');
    sel.appendChild(opt);
  }
  if (entry && entry.mmprojMode === 'none') {
    sel.value = '__none__';
  } else if (entry && entry.mmprojMode === 'explicit' && entry.pairedMmproj) {
    if (![...sel.options].some((o) => o.value === entry.pairedMmproj)) {
      const opt = document.createElement('option');
      opt.value = entry.pairedMmproj;
      opt.textContent = entry.pairedMmproj;
      sel.appendChild(opt);
    }
    sel.value = entry.pairedMmproj;
  } else {
    sel.value = '__auto__';
  }
  const hint = $('#mmproj-hint');
  if (hint) {
    if (!entry) hint.textContent = 'برای دیدن وضعیت تصویری، یک مدل را از فهرست پایین انتخاب کنید.';
    else if (entry.pairedMmproj) hint.textContent = (entry.mmprojMode === 'auto' ? 'جفت‌شدهٔ خودکار: ' : 'انتخاب‌شده: ') + entry.pairedMmproj;
    else hint.textContent = 'برای این مدل پروجکشن تصویری فعال نیست.';
  }
}

async function applyModel() {
  if (state.modelBusy || !state.models) return;
  const model = state.selectedModel || state.models.active;
  if (!model) return;
  const choice = $('#mmproj-select') ? $('#mmproj-select').value : '__auto__';
  state.modelBusy = true;
  renderModels();
  const status = $('#model-load-status');
  const text = $('#model-load-text');
  const started = Date.now();
  if (status) status.hidden = false;
  const tick = () => {
    if (text) text.textContent = `در حال بارگذاری مدل… (${Math.round((Date.now() - started) / 1000)} ثانیه)`;
  };
  tick();
  const timer = setInterval(tick, 1000);
  try {
    const r = await api('/api/models/select', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, mmproj: choice }),
    });
    state.selectedModel = null;
    await loadModels();
    toast('مدل بارگذاری شد' + (r.mmproj ? ' · حالت تصویری فعال' : ''));
  } catch (err) {
    alert('خطا: ' + err.message);
  } finally {
    clearInterval(timer);
    if (status) status.hidden = true;
    state.modelBusy = false;
    renderModels();
    renderTokenMeter(state.lastUsage);
  }
}

async function addModelByPath() {
  const input = $('#model-path');
  const value = input.value.trim();
  if (!value) { input.focus(); return; }
  const btn = $('#model-add-path');
  btn.disabled = true;
  try {
    const r = await api('/api/models/add', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: value }),
    });
    input.value = '';
    await loadModels();
    state.selectedModel = r.ref;
    renderModels();
    toast('مدل اضافه شد: ' + prettyModel(r.name));
  } catch (err) {
    alert('خطا: ' + err.message);
  }
  btn.disabled = false;
}

async function browseModel(kind) {
  const btn = kind === 'folder' ? $('#model-browse-folder') : $('#model-browse-file');
  const label = btn.textContent;
  btn.disabled = true;
  btn.textContent = 'در انتظار انتخاب…';
  try {
    const r = await api('/api/models/browse', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind }),
    });
    if (!r.path) { toast('انتخابی انجام نشد'); return; }
    $('#model-path').value = r.path;
    await addModelByPath();
  } catch (err) {
    alert('خطا: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = label;
  }
}

/* ---------- image attachments ---------- */

function addImages(files) {
  for (const file of files) {
    if (state.pendingImages.length >= 3) { alert('حداکثر ۳ تصویر'); break; }
    if (file.size > 8 * 1024 * 1024) { alert('حجم «' + file.name + '» بیش از ۸ مگابایت است'); continue; }
    const reader = new FileReader();
    reader.onload = () => { state.pendingImages.push(reader.result); renderAttachments(); };
    reader.readAsDataURL(file);
  }
}

function renderAttachments() {
  const box = $('#attach-previews');
  box.innerHTML = '';
  box.hidden = !state.pendingImages.length;
  state.pendingImages.forEach((url, i) => {
    const t = document.createElement('div');
    t.className = 'thumb';
    t.innerHTML = '<img><button class="remove">×</button>';
    t.querySelector('img').src = url;
    t.querySelector('.remove').addEventListener('click', () => { state.pendingImages.splice(i, 1); renderAttachments(); });
    box.appendChild(t);
  });
}

function clearAttachments() {
  state.pendingImages = [];
  renderAttachments();
}

/* ---------- voice: speech-to-text + read-aloud ---------- */

const rec = { ctx: null, stream: null, proc: null, source: null, chunks: [], active: false };

function micSupported() {
  return Boolean(navigator.mediaDevices && navigator.mediaDevices.getUserMedia && (window.AudioContext || window.webkitAudioContext));
}

function ttsSupported() { return 'speechSynthesis' in window; }

async function toggleRecording() {
  if (state.recording) { stopRecording(true); return; }
  if (!state.status.whisperReady) { toast('موتور صوتی هنوز آماده نیست؛ کمی صبر کنید'); return; }
  if (!micSupported()) { toast('مرورگر شما ضبط صدا را پشتیبانی نمی‌کند'); return; }
  try {
    rec.stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch {
    toast('دسترسی به میکروفون داده نشد');
    return;
  }
  const Ctx = window.AudioContext || window.webkitAudioContext;
  rec.ctx = new Ctx();
  if (rec.ctx.state === 'suspended') await rec.ctx.resume();
  rec.source = rec.ctx.createMediaStreamSource(rec.stream);
  rec.proc = rec.ctx.createScriptProcessor(4096, 1, 1);
  rec.chunks = [];
  rec.proc.onaudioprocess = (e) => { if (rec.active) rec.chunks.push(new Float32Array(e.inputBuffer.getChannelData(0))); };
  rec.source.connect(rec.proc);
  rec.proc.connect(rec.ctx.destination);
  rec.active = true;
  state.recording = true;
  $('#mic').classList.add('recording');
  $('#rec-text').textContent = 'در حال ضبط… برای پایان و ارسال دوباره بزنید';
  $('#rec-banner').hidden = false;
}

function stopRecording(send) {
  if (!state.recording) return;
  rec.active = false;
  state.recording = false;
  $('#mic').classList.remove('recording');
  $('#rec-banner').hidden = true;
  const ctx = rec.ctx;
  const sampleRate = ctx ? ctx.sampleRate : 48000;
  const chunks = rec.chunks;
  try { rec.proc.disconnect(); rec.source.disconnect(); } catch {}
  rec.chunks = [];
  if (rec.stream) rec.stream.getTracks().forEach((t) => t.stop());
  if (ctx) ctx.close().catch(() => {});
  rec.ctx = null; rec.stream = null; rec.proc = null; rec.source = null;
  if (!send) return;
  const total = chunks.reduce((n, c) => n + c.length, 0);
  if (total < sampleRate * 0.3) { toast('صدایی ضبط نشد'); return; }
  const pcm = new Float32Array(total);
  let off = 0;
  for (const c of chunks) { pcm.set(c, off); off += c.length; }
  transcribe(encodeWav16k(pcm, sampleRate));
}

function encodeWav16k(samples, srcRate) {
  const ratio = srcRate / 16000;
  const outLen = Math.floor(samples.length / ratio);
  const out = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    const pos = i * ratio;
    const i0 = Math.floor(pos);
    const i1 = Math.min(i0 + 1, samples.length - 1);
    const frac = pos - i0;
    out[i] = samples[i0] * (1 - frac) + samples[i1] * frac;
  }
  const buf = new ArrayBuffer(44 + out.length * 2);
  const v = new DataView(buf);
  const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  ws(0, 'RIFF'); v.setUint32(4, 36 + out.length * 2, true); ws(8, 'WAVE');
  ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 16000, true); v.setUint32(28, 32000, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  ws(36, 'data'); v.setUint32(40, out.length * 2, true);
  let o = 44;
  for (let i = 0; i < out.length; i++, o += 2) {
    const s = Math.max(-1, Math.min(1, out[i]));
    v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return buf;
}

async function transcribe(wavBuffer) {
  $('#mic').disabled = true;
  $('#rec-text').textContent = 'در حال تبدیل گفتار به متن…';
  $('#rec-banner').hidden = false;
  try {
    const res = await fetch('/api/transcribe', { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: wavBuffer });
    if (!res.ok) { let m = 'خطا'; try { m = (await res.json()).error; } catch {} throw new Error(m); }
    const data = await res.json();
    const text = (data.text || '').trim();
    if (!text) { toast('چیزی تشخیص داده نشد؛ دوباره تلاش کنید'); return; }
    $('#input').value = ($('#input').value ? $('#input').value + ' ' : '') + text;
    $('#input').dispatchEvent(new Event('input'));
    $('#input').focus();
    sendMessage();
  } catch (err) {
    toast('خطای تشخیص گفتار: ' + err.message);
  } finally {
    $('#mic').disabled = false;
    $('#rec-banner').hidden = true;
  }
}

function pickVoice() {
  const voices = window.speechSynthesis.getVoices();
  return voices.find((v) => /^fa/i.test(v.lang)) || voices.find((v) => v.default) || voices[0] || null;
}

function speak(text) {
  if (!ttsSupported()) return;
  const clean = text.replace(/```[\s\S]*?```/g, ' ').replace(/[#*`>|_$\\[\]]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!clean) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(clean);
  const v = pickVoice();
  if (v) { u.voice = v; u.lang = v.lang; } else u.lang = 'fa-IR';
  u.rate = 1; u.pitch = 1;
  window.speechSynthesis.speak(u);
}

function toggleVoiceOut() {
  if (!ttsSupported()) { toast('مرورگر شما خواندن صوتی را پشتیبانی نمی‌کند'); return; }
  state.voiceOut = !state.voiceOut;
  $('#voice-out').classList.toggle('active', state.voiceOut);
  if (!state.voiceOut) window.speechSynthesis.cancel();
  toast(state.voiceOut ? 'خواندن پاسخ‌ها با صدا روشن شد' : 'خواندن صوتی خاموش شد');
}

/* ---------- sources panel ---------- */

function linkCitations(body, sources) {
  if (!body || !sources || !sources.length) return;
  const walker = document.createTreeWalker(body, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      if (!/\[\d+\]/.test(node.nodeValue || '')) return NodeFilter.FILTER_REJECT;
      let el = node.parentElement;
      while (el) {
        if (el.tagName === 'CODE' || el.tagName === 'PRE') return NodeFilter.FILTER_REJECT;
        el = el.parentElement;
      }
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  const textNodes = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode);
  for (const node of textNodes) {
    const text = node.nodeValue || '';
    const frag = document.createDocumentFragment();
    let last = 0;
    const re = /\[(\d+)\]/g;
    let m;
    while ((m = re.exec(text)) !== null) {
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const n = parseInt(m[1], 10);
      const src = sources.find((s) => s.n === n);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'citation';
      btn.textContent = '[' + n + ']';
      if (src) {
        btn.title = src.docName + '\n' + src.content.slice(0, 240);
        btn.addEventListener('click', () => openSource(sources, src));
      } else {
        btn.disabled = true;
      }
      frag.appendChild(btn);
      last = m.index + m[0].length;
    }
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    if (node.parentNode) node.parentNode.replaceChild(frag, node);
  }
}

function showSources(sources, highlight) {
  $('#app').classList.remove('docs-closed');
  updateBackdrop();
  switchTab('sources');
  const list = $('#source-list');
  list.innerHTML = '';
  for (const s of sources) {
    const card = document.createElement('div');
    card.className = 'source-card' + (s.n === highlight ? ' highlight' : '');
    card.innerHTML =
      '<div class="head"><span class="n">' + s.n + '</span><span class="doc"></span>' +
      '<span class="score">' + Math.round(s.score * 100) + '٪</span></div>' +
      '<div class="text"></div>';
    card.querySelector('.doc').textContent = s.docName;
    card.querySelector('.text').textContent = s.content;
    list.appendChild(card);
    if (s.n === highlight) setTimeout(() => card.scrollIntoView({ block: 'nearest' }), 50);
  }
}

// A citation opens the whole file and scrolls to the part it came from.
// Sources saved before this feature only carry a snippet, so they keep the old
// card-only behaviour.
function openSource(sources, s) {
  if (s && s.docId) showDocChunks(s.docId, Number(s.idx) || 0, s);
  else showSources(sources, s ? s.n : undefined);
}

function sourceFailed(src, message) {
  const list = $('#source-list');
  if (src && src.content) { showSources([src], src.n); return; }
  list.innerHTML = '';
  const p = document.createElement('p');
  p.className = 'muted';
  p.textContent = 'نمایش فایل ممکن نشد: ' + message;
  list.appendChild(p);
}

async function showDocChunks(docId, targetIdx, src) {
  $('#app').classList.remove('docs-closed');
  updateBackdrop();
  switchTab('sources');
  const list = $('#source-list');
  list.innerHTML = '<p class="muted">در حال باز کردن فایل…</p>';
  try {
    const r = await api('/api/documents/' + docId + '/chunk?idx=' + targetIdx + '&around=15');
    renderDocViewer(r, src);
  } catch (err) {
    sourceFailed(src, err.message);
  }
}

async function showAllDocChunks(docId, targetIdx, src) {
  const list = $('#source-list');
  list.innerHTML = '<p class="muted">در حال بارگذاری کل فایل…</p>';
  try {
    const r = await api('/api/documents/' + docId + '/chunks');
    r.target = targetIdx;
    r.from = 0;
    r.to = Math.max(0, r.total - 1);
    renderDocViewer(r, src);
  } catch (err) {
    sourceFailed(src, err.message);
  }
}

/* ---------- in-panel PDF viewer: open the cited page and mark the passage ---------- */

let pdfjsPromise = null;
function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = new Promise((resolve, reject) => {
      const found = () => window.pdfjsLib || window.pdfjsDistBuildPdf || window['pdfjs-dist/build/pdf'] || null;
      const done = () => {
        const lib = found();
        if (!lib || !lib.getDocument) { reject(new Error('کتابخانهٔ نمایش PDF بارگذاری نشد')); return; }
        // Without a worker path pdf.js refuses to start; it lives next to the
        // library itself, which the server serves from the pdf-parse build.
        const settings = window.PDFJS || lib.PDFJS;
        if (settings && !settings.workerSrc) settings.workerSrc = '/vendor/pdfjs/pdf.worker.js';
        resolve(lib);
      };
      if (found()) return done();
      const script = document.createElement('script');
      script.src = '/vendor/pdfjs/pdf.js';
      script.onload = done;
      script.onerror = () => reject(new Error('کتابخانهٔ نمایش PDF در دسترس نیست'));
      document.head.appendChild(script);
    });
  }
  return pdfjsPromise;
}

let sharedPromise = null;
function loadShared() {
  // Same helpers the ingestion pipeline used, so a citation is located in the
  // page with exactly the rules that located it in the document.
  if (!sharedPromise) sharedPromise = import('/vendor/shared/docsplit.js');
  return sharedPromise;
}

function buildPdfViewer(r, target) {
  const box = document.createElement('div');
  box.className = 'pdf-view';

  const bar = document.createElement('div');
  bar.className = 'pdf-bar';
  const stage = document.createElement('div');
  stage.className = 'pdf-stage';
  const pageBox = document.createElement('div');
  pageBox.className = 'pdf-page-box';
  const canvas = document.createElement('canvas');
  const marks = document.createElement('div');
  marks.className = 'pdf-hl';
  pageBox.append(canvas, marks);
  stage.appendChild(pageBox);
  const status = document.createElement('div');
  status.className = 'pdf-status';
  box.append(bar, stage, status);

  const st = {
    pdf: null,
    total: 0,
    page: target && target.page ? target.page : 1,
    fit: true,
    scale: 1,
    target,
    token: 0,
    dead: false,
  };

  const label = document.createElement('span');
  label.className = 'pdf-page-label';
  const prev = miniButton('قبلی', () => go(st.page - 1));
  prev.title = 'رفتن به صفحهٔ قبلی';
  const next = miniButton('بعدی', () => go(st.page + 1));
  next.title = 'رفتن به صفحهٔ بعدی';
  const zoomOut = miniButton('−', () => zoom(1 / 1.25));
  zoomOut.title = 'کوچک‌نمایی';
  const zoomIn = miniButton('+', () => zoom(1.25));
  zoomIn.title = 'بزرگ‌نمایی';
  const fitBtn = miniButton('اندازهٔ صفحه', () => { st.fit = true; draw(); });
  bar.append(prev, label, next, zoomOut, zoomIn, fitBtn);

  function go(pageNo) {
    if (!st.pdf) return;
    st.page = pageNo;
    draw();
  }

  function zoom(factor) {
    if (!st.pdf) return;
    st.fit = false;
    st.scale = Math.max(0.25, Math.min(6, st.scale * factor));
    draw();
  }

  function fail(message) {
    st.dead = true;
    box.innerHTML = '';
    // Tells the pending scroll in renderDocViewer that this shell is only a
    // note now, so the jump must land on the cited text block instead.
    box.dataset.failed = '1';
    const note = document.createElement('p');
    note.className = 'muted';
    note.textContent = 'نمایش داخلی PDF ممکن نشد (' + message + ')؛ متن استخراج‌شده در پایین همین صفحه است.';
    box.appendChild(note);
    const cited = document.querySelector('.doc-block.target');
    if (cited) cited.scrollIntoView({ block: 'start' });
  }

  async function draw() {
    if (st.dead || !st.pdf) return;
    const token = ++st.token;
    st.page = Math.max(1, Math.min(st.total, st.page));
    const page = await st.pdf.getPage(st.page);
    if (token !== st.token) return;
    const base = page.getViewport(1);
    const scale = st.fit ? Math.max(0.2, Math.min(5, (stage.clientWidth - 14) / base.width)) : st.scale;
    st.scale = scale;
    const viewport = page.getViewport(scale);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(viewport.width * dpr);
    canvas.height = Math.round(viewport.height * dpr);
    canvas.style.width = Math.round(viewport.width) + 'px';
    canvas.style.height = Math.round(viewport.height) + 'px';
    const ctx = canvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    await page.render({
      canvasContext: ctx,
      viewport,
      transform: dpr === 1 ? undefined : [dpr, 0, 0, dpr, 0, 0],
    }).promise;
    if (token !== st.token) return;
    label.textContent = 'صفحهٔ ' + st.page + ' از ' + st.total;
    prev.disabled = st.page <= 1;
    next.disabled = st.page >= st.total;
    await mark(page, viewport, token);
  }

  async function mark(page, viewport, token) {
    marks.innerHTML = '';
    const cited = st.target;
    if (!cited || !cited.content) return;
    if (cited.page == null) {
      status.textContent = 'شمارهٔ صفحهٔ این سند ذخیره نشده است (قدیمی)؛ متن منبع در پایین آمده.';
      return;
    }
    if (cited.page !== st.page) {
      status.textContent = 'منبع این پاسخ در صفحهٔ ' + cited.page + ' است؛ با دکمه‌های قبلی/بعدی به آن صفحه بروید.';
      return;
    }
    let shared;
    try {
      shared = await loadShared();
    } catch {
      status.textContent = 'محل منبع در فایل PDF قابل نمایش نشد.';
      return;
    }
    const content = await page.getTextContent({ normalizeWhitespace: false, disableCombineTextItems: false });
    if (token !== st.token) return;
    const joined = shared.joinPageItems(content.items);
    const range = shared.findTextRange(joined.text, cited.content);
    if (!range) {
      status.textContent = 'متن منبع در این صفحه پیدا نشد؛ متن استخراج‌شده در پایین آمده است.';
      return;
    }
    let count = 0;
    for (const run of shared.rangeToItemRuns(range, joined.bounds)) {
      const item = content.items[run.item];
      if (!item || !item.str) continue;
      const xs = [];
      const ys = [];
      for (const corner of shared.itemCorners(item, run)) {
        const p = viewport.convertToViewportPoint(corner[0], corner[1]);
        xs.push(p[0]);
        ys.push(p[1]);
      }
      const left = Math.min(...xs);
      const top = Math.min(...ys);
      const width = Math.max(...xs) - left;
      const height = Math.max(...ys) - top;
      if (!(width > 0.5 && height > 0.5)) continue;
      const el = document.createElement('div');
      el.className = 'doc-hl';
      el.style.left = left + 'px';
      el.style.top = top + 'px';
      el.style.width = width + 'px';
      el.style.height = height + 'px';
      marks.appendChild(el);
      count++;
    }
    status.textContent = count
      ? 'بخش نقل‌قول‌شده در همین صفحه هایلایت شده است.'
      : 'متن منبع در این صفحه پیدا نشد؛ متن استخراج‌شده در پایین آمده است.';
  }

  status.textContent = 'در حال بارگذاری PDF…';
  (async () => {
    try {
      const lib = await loadPdfjs();
      const res = await fetch('/api/documents/' + r.id + '/file');
      if (!res.ok) throw new Error(res.status === 404 ? 'فایل اصلی این سند در دسترس نیست' : 'باز کردن فایل PDF ناموفق بود');
      const task = lib.getDocument({ data: new Uint8Array(await res.arrayBuffer()) });
      st.pdf = task.promise ? await task.promise : await task;
      st.total = st.pdf.numPages;
      if (st.page > st.total) st.page = st.total;
      await draw();
    } catch (err) {
      fail(err && err.message ? err.message : 'نمایش PDF ممکن نشد');
    }
  })();

  return box;
}

function renderDocViewer(r, src) {
  const list = $('#source-list');
  list.innerHTML = '';
  const view = document.createElement('div');
  view.className = 'doc-view';

  const head = document.createElement('div');
  head.className = 'doc-view-head';
  const title = document.createElement('div');
  title.className = 'doc-view-title';
  title.textContent = r.name;
  head.appendChild(title);

  const chunks = r.chunks || [];
  const target = chunks.find((c) => c.idx === r.target) || chunks[0] || null;
  const meta = document.createElement('div');
  meta.className = 'doc-view-meta';
  const bits = [r.total + ' بخش'];
  if (target && target.page != null) bits.push('صفحهٔ ' + target.page);
  if (chunks.length && (r.from > 0 || r.to < r.total - 1)) bits.push('نمایش بخش‌های ' + (r.from + 1) + ' تا ' + (r.to + 1));
  meta.textContent = bits.join(' · ');
  head.appendChild(meta);

  const actions = document.createElement('div');
  actions.className = 'doc-view-actions';
  if (r.ext === 'pdf' && r.hasFile) {
    const page = target && target.page != null ? target.page : 1;
    actions.appendChild(miniButton(r.hasPage ? 'باز کردن PDF در صفحهٔ ' + page : 'باز کردن PDF', () => {
      window.open('/api/documents/' + r.id + '/file#page=' + page, '_blank', 'noopener');
    }));
  }
  if (chunks.length && (r.from > 0 || r.to < r.total - 1)) {
    actions.appendChild(miniButton('نمایش همهٔ ' + r.total + ' بخش', () => showAllDocChunks(r.id, target ? target.idx : r.target, src)));
  }
  if (actions.children.length) head.appendChild(actions);
  view.appendChild(head);

  const showPdf = r.ext === 'pdf' && r.hasFile && !!target;
  let pdfShell = null;
  if (showPdf) {
    // The file itself: the cited page, with the cited passage marked on it.
    pdfShell = buildPdfViewer(r, target);
    view.appendChild(pdfShell);
  }

  if (showPdf) {
    const label = document.createElement('div');
    label.className = 'doc-view-label';
    label.textContent = 'متن استخراج‌شدهٔ سند';
    view.appendChild(label);
  } else if (src && src.content) {
    const label = document.createElement('div');
    label.className = 'doc-view-label';
    label.textContent = 'متنی که منبع این پاسخ بوده است';
    view.appendChild(label);
    const echo = document.createElement('div');
    echo.className = 'source-card highlight';
    echo.innerHTML = '<div class="head"><span class="n"></span><span class="doc"></span><span class="score"></span></div><div class="text"></div>';
    echo.querySelector('.n').textContent = src.n;
    echo.querySelector('.doc').textContent = src.docName;
    echo.querySelector('.score').textContent = typeof src.score === 'number' ? Math.round(src.score * 100) + '٪' : '';
    const text = src.content.length > 900 ? src.content.slice(0, 900) + '…' : src.content;
    echo.querySelector('.text').textContent = text;
    view.appendChild(echo);
  }

  const blocks = document.createElement('div');
  blocks.className = 'doc-blocks';
  for (const c of chunks) {
    const block = document.createElement('div');
    block.className = 'doc-block' + (target && c.idx === target.idx ? ' target' : '');
    const headEl = document.createElement('div');
    headEl.className = 'doc-block-head';
    headEl.textContent = 'بخش ' + (c.idx + 1) + (c.page != null ? ' · صفحهٔ ' + c.page : '');
    const body = document.createElement('div');
    body.className = 'doc-block-text';
    body.textContent = c.content;
    block.appendChild(headEl);
    block.appendChild(body);
    blocks.appendChild(block);
  }
  view.appendChild(blocks);
  list.appendChild(view);

  requestAnimationFrame(() => {
    const block = view.querySelector('.doc-block.target');
    // The PDF shell wins when it can actually show the file (a failed viewer
    // flags itself and leaves only a note, so the cited block is the anchor
    // then). 'start' keeps the block header (بخش · صفحه) visible even for
    // blocks taller than the panel, unlike 'center'.
    const anchor = pdfShell && pdfShell.isConnected && !pdfShell.dataset.failed ? pdfShell : block;
    if (anchor) anchor.scrollIntoView({ block: 'start' });
  });
}

function switchTab(tab) {
  document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  $('#tab-docs').hidden = tab !== 'docs';
  $('#tab-sources').hidden = tab !== 'sources';
  $('#tab-models').hidden = tab !== 'models';
  if (tab === 'models') loadModels();
}

/* ---------- settings ---------- */

async function openSettings(tab = 'general') {
  $('#settings-modal').hidden = false;
  try { state.settings = await api('/api/settings'); } catch (err) { alert(err.message); return; }
  updateScanFolderVisibility();
  switchStab(tab);
}

function switchStab(tab) {
  document.querySelectorAll('.stab').forEach((t) => t.classList.toggle('active', t.dataset.stab === tab));
  ['general', 'agents', 'account', 'users', 'storage', 'providers', 'about'].forEach((k) => { $('#stab-' + k).hidden = k !== tab; });
  if (tab === 'general') renderGeneralSettings();
  else if (tab === 'agents') renderAgentsAdmin();
  else if (tab === 'account') renderAccount();
  else if (tab === 'users') loadUsers();
  else if (tab === 'storage') loadStorage();
  else if (tab === 'providers') loadProviders();
  else if (tab === 'about') renderAbout();
}

function renderGeneralSettings() {
  const s = state.settings;
  if (!s) return;
  const dis = state.isAdmin ? '' : ' disabled';
  const backendLabels = { auto: 'خودکار', cpu: 'CPU (bin-cpu)', gpu: 'GPU (خودکار)', cuda: 'GPU — CUDA (bin-cuda)', vulkan: 'GPU — Vulkan (bin-vulkan)' };
  const backendOpts = ['auto', 'cpu', 'gpu', 'cuda', 'vulkan']
    .map((v) => `<option value="${v}"${v === s.backend ? ' selected' : ''}>${backendLabels[v]}</option>`).join('');
  const engineState = s.backendActive === 'gpu'
    ? `فعال: ${s.gpuBuild === 'cuda' ? 'CUDA' : s.gpuBuild === 'vulkan' ? 'Vulkan' : 'GPU'}${s.backendDir ? ' (' + escapeHtml(s.backendDir) + ')' : ''}`
    : `فعال: CPU${s.backendDir ? ' (' + escapeHtml(s.backendDir) + ')' : ''}`;
  const engineDetail = [s.gpuName, s.gpuNote].filter(Boolean).map(escapeHtml).join(' · ');
  $('#stab-general').innerHTML = `
    <div class="set-section-title">مدل و موتور</div>
    <div class="set-field"><label>مدل چت فعال</label><input value="${escapeHtml(s.chatModel)}" disabled><div class="hint">برای تغییر مدل به تب «مدل‌ها» در پنل کناری بروید.</div></div>
    <div class="set-field"><label>پوشه‌های مدل خارجی (هر خط یک مسیر کامل)</label><textarea id="set-extraModelDirs" rows="3" placeholder="E:\AI-Models"${dis}>${escapeHtml((s.extraModelDirs || []).join('\n'))}</textarea><div class="hint">مدل‌های GGUF این پوشه‌ها (تا دو سطح زیرپوشه) بدون کپی در لیست مدل‌ها دیده می‌شوند.</div></div>
    <div class="set-row">
      <div class="set-field"><label>موتور اجرا (backend)</label><select id="set-backend"${dis}>${backendOpts}</select><div class="hint">${engineState}${engineDetail ? ' — ' + engineDetail : ''}</div></div>
      <div class="set-field"><label>لایه‌های GPU (ngl)</label><input id="set-gpuLayers" type="number" value="${s.gpuLayers}"${dis}><div class="hint">۹۹ یعنی همهٔ لایه‌ها؛ اگر حافظه کافی نبود کمتر کنید. فایل‌های llama.cpp را در پوشه‌های bin-cpu (CPU)، bin-cuda (NVIDIA) و bin-vulkan (سایر کارت‌ها) قرار دهید.</div></div>
    </div>
    <div class="set-field"><label>تخلیهٔ خودکار مدل چت پس از بی‌کاری (دقیقه، ۰=خاموش)</label><input id="set-chatIdleMinutes" type="number" min="0" max="1440" value="${s.chatIdleMinutes ?? 0}"${dis}><div class="hint">پس از این مدت، مدل چت از حافظه/VRAM خارج می‌شود و با پیام بعدی دوباره بارگذاری می‌شود؛ embed و rerank فعال می‌مانند. مقدار پیشنهادی ۳۰.</div></div>
    <div class="set-section-title">تولید پاسخ</div>
    <div class="set-row">
      <div class="set-field"><label>دما (temperature)</label><input id="set-temperature" type="number" step="0.1" min="0" max="2" value="${s.temperature}"${dis}></div>
      <div class="set-field"><label>حداکثر توکن پاسخ</label><input id="set-maxTokens" type="number" value="${s.maxTokens}"${dis}></div>
    </div>
    <div class="set-row">
      <div class="set-field"><label>اندازهٔ زمینه (context)</label><input id="set-contextSize" type="number" value="${s.contextSize}"${dis}></div>
      <div class="set-field"><label>رشته‌ها (threads)</label><input id="set-threads" type="number" value="${s.threads}"${dis}></div>
    </div>
    <div class="set-section-title">پردازش اسناد</div>
    <div class="set-row">
      <div class="set-field"><label>حداکثر حجم آپلود (مگابایت)</label><input id="set-maxUploadMb" type="number" min="10" max="2000" value="${s.maxUploadMb ?? 200}"${dis}></div>
      <div class="set-field"><label>حداکثر بخش‌های هر سند</label><input id="set-maxDocChunks" type="number" value="${s.maxDocChunks}"${dis}></div>
    </div>
    <div class="set-row">
      <div class="set-field"><label>حداکثر نویسهٔ استخراج</label><input id="set-maxExtractChars" type="number" value="${s.maxExtractChars}"${dis}></div>
    </div>
    <div class="set-field">
      <label>اسکن پوشه برای کاربران عادی</label>
      <label class="set-check"><input id="set-usersCanScanFolders" type="checkbox" ${s.usersCanScanFolders ? 'checked' : ''}${dis}><span>کاربران غیرمدیر هم بتوانند پوشه‌های روی این رایانه را اسکن و گروهی به کتابخانه اضافه کنند (پیش‌فرض: فقط مدیر)</span></label>
      <div class="hint">اسکن پوشه مسیرهای دلخواه روی دستگاه را می‌خواند؛ فعال کردن این گزینه فقط در شبکهٔ مورد اعتماد توصیه می‌شود. کشیدن پوشه روی کادر آپلود برای همه کاربران از طریق مرورگر ممکن است.</div>
    </div>
    <div class="set-field">
      <label>بازرتبه‌بندی منابع (Rerank)</label>
      <label class="set-check"><input id="set-rerankEnabled" type="checkbox" ${s.rerankEnabled ? 'checked' : ''}${dis}><span>انتخاب دقیق‌تر چانک‌های مرتبط با مدل reranker (مصرف حافظهٔ بیشتر)</span></label>
      <div class="hint">${s.rerankReady ? 'فعال و آماده' : (s.rerankEnabled ? 'در حال بارگذاری یا در دسترس نیست' : 'خاموش')}</div>
    </div>
    <div class="set-section-title">ذخیره‌سازی و خروجی</div>
    <div class="set-row">
      <div class="set-field"><label>نگهداری گفتگوها (روز، ۰=همیشه)</label><input id="set-retentionDays" type="number" value="${s.retentionDays}"${dis}></div>
      <div class="set-field"><label>پوشهٔ خروجی Word</label><input id="set-exportDir" value="${escapeHtml(s.exportDir)}"${dis}></div>
    </div>
    ${state.isAdmin ? `
    <div class="set-section-title">آدرس و پورت برنامه <span class="admin-tag">ویژهٔ مدیر</span></div>
    <div class="set-row">
      <div class="set-field"><label>میزبان (host)</label><input id="set-host" value="${escapeHtml(s.host)}" placeholder="127.0.0.1"><div class="hint">127.0.0.1 فقط همین رایانه؛ 0.0.0.0 دسترسی از شبکهٔ محلی.</div></div>
      <div class="set-field"><label>پورت برنامه</label><input id="set-port" type="number" min="1024" max="65535" value="${s.port}"><div class="hint">با ذخیره، سرور بی‌درنگ به آدرس جدید منتقل می‌شود.</div></div>
    </div>
    <div class="set-section-title">پورت‌های داخلی و امنیت</div>
    <div class="set-row">
      <div class="set-field"><label>پورت مدل چت</label><input id="set-chatPort" type="number" value="${s.chatPort}"></div>
      <div class="set-field"><label>پورت امبدینگ</label><input id="set-embedPort" type="number" value="${s.embedPort}"></div>
      <div class="set-field"><label>پورت Rerank</label><input id="set-rerankPort" type="number" value="${s.rerankPort}"><div class="hint">${s.rerankReady ? 'فعال' : 'غیرفعال یا در حال بارگذاری'}</div></div>
    </div>
    <div class="set-field"><label>کلید API مدل (اختیاری)</label><input id="set-apiKey" type="password" value="${escapeHtml(s.apiKey || '')}"></div>
    ` : ''}
    <div class="set-field"><label>مسیر داده‌ها (dataRoot)</label><input value="${escapeHtml(s.dataRoot)}" disabled></div>
    ${state.isAdmin
      ? '<div class="set-actions"><button id="settings-save" class="btn">ذخیرهٔ تنظیمات</button><span id="settings-note" class="set-note"></span></div><div class="hint">تغییر آدرس/پورت برنامه سرور را بی‌درنگ منتقل کرده و صفحه را به آدرس جدید می‌برد؛ تغییر موتور/زمینه/رشته‌ها/پورت‌های داخلی، موتورهای مربوطه را بازراه‌اندازی می‌کند.</div>'
      : '<p class="muted">فقط مدیر می‌تواند تنظیمات را تغییر دهد.</p>'}
  `;
  if (state.isAdmin) $('#settings-save').addEventListener('click', saveSettings);
}

async function saveSettings() {
  const val = (id) => { const el = $('#set-' + id); return el ? el.value : undefined; };
  const num = (id) => { const v = val(id); return v === undefined ? undefined : Number(v); };
  const patch = {
    backend: val('backend'), gpuLayers: num('gpuLayers'),
    temperature: num('temperature'), maxTokens: num('maxTokens'),
    contextSize: num('contextSize'), chatIdleMinutes: num('chatIdleMinutes'), threads: num('threads'),
    maxUploadMb: num('maxUploadMb'), maxDocChunks: num('maxDocChunks'), maxExtractChars: num('maxExtractChars'),
    retentionDays: num('retentionDays'), exportDir: val('exportDir'),
    host: val('host'), port: num('port'), chatPort: num('chatPort'),
    embedPort: num('embedPort'), rerankPort: num('rerankPort'), apiKey: val('apiKey'),
  };
  const rerankCheckbox = $('#set-rerankEnabled');
  if (rerankCheckbox) patch.rerankEnabled = rerankCheckbox.checked;
  const scanCheckbox = $('#set-usersCanScanFolders');
  if (scanCheckbox) patch.usersCanScanFolders = scanCheckbox.checked;
  const extraDirsEl = $('#set-extraModelDirs');
  if (extraDirsEl) patch.extraModelDirs = extraDirsEl.value.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
  for (const k of Object.keys(patch)) if (patch[k] === undefined) delete patch[k];
  const btn = $('#settings-save');
  btn.disabled = true;
  try {
    const r = await api('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) });
    state.settings = r.settings;
    updateScanFolderVisibility();
    if (r.rebind) {
      const h = (r.rebind.host === '0.0.0.0' || r.rebind.host === '::' || r.rebind.host === '') ? location.hostname : r.rebind.host;
      const url = `${location.protocol}//${h}:${r.rebind.port}/`;
      renderGeneralSettings();
      $('#settings-note').textContent = 'ذخیره شد؛ در حال انتقال به آدرس جدید…';
      setTimeout(async () => {
        let ok = false;
        for (let i = 0; i < 4 && !ok; i++) {
          try { await fetch(url + 'api/auth/me', { mode: 'no-cors', cache: 'no-store' }); ok = true; }
          catch { await new Promise((res) => setTimeout(res, 600)); }
        }
        if (ok) location.href = url;
        else {
          const n = $('#settings-note'); if (n) n.textContent = 'ذخیره شد، اما آدرس جدید در دسترس نیست: ' + url;
          const b = $('#settings-save'); if (b) b.disabled = false;
        }
      }, 1200);
      return;
    }
    renderGeneralSettings();
    await loadModels();
    $('#settings-note').textContent = r.bindPending
      ? 'ذخیره شد؛ آدرس/پورت پس از راه‌اندازی مجدد اعمال می‌شود.'
      : (r.restarted ? 'ذخیره شد؛ مدل بازراه‌اندازی شد.' : 'ذخیره شد.');
  } catch (err) {
    alert('خطا: ' + err.message);
    btn.disabled = false;
  }
}

/* ---------- agents / skills admin ---------- */

let editingAgentId = null;
const EMOJI_PICKS = ['✨', '💻', '🌐', '📝', '📚', '🎓', '🧠', '💡', '📊', '🎯', '🔬', '🤖'];

async function renderAgentsAdmin() {
  const box = $('#stab-agents');
  if (!state.isAdmin) { box.innerHTML = '<p class="muted">مدیریت دستیارها فقط برای مدیر است.</p>'; return; }
  let agents;
  try { agents = await api('/api/agents'); } catch (err) { box.innerHTML = '<p class="muted">' + escapeHtml(err.message) + '</p>'; return; }
  state.agents = agents;
  populateConvAgentSelect();
  renderAgentBadge();
  const editing = agents.find((a) => a.id === editingAgentId) || null;
  if (editingAgentId && !editing) editingAgentId = null;
  box.innerHTML = `
    <div class="set-section-title">دستیارها و مهارت‌ها <span class="admin-tag">ویژهٔ مدیر</span></div>
    <p class="muted agents-intro">هر دستیار یک «نقش» با دستورالعمل ویژه است که رفتار مدل را در گفتگو تغییر می‌دهد؛ مانند برنامه‌نویس، مترجم یا خلاصه‌ساز. مدل از تب «مدل‌ها» بارگذاری می‌شود و بین همهٔ گفتگوها مشترک است؛ انتخاب دستیار فقط نقش، لحن و دما را تغییر می‌دهد.</p>
    <div id="agents-list" class="agents-list"></div>
    <div class="agent-editor" id="agent-editor">
      <div class="agent-editor-head">
        <span id="agent-editor-title">${editing ? 'ویرایش دستیار' : 'افزودن دستیار تازه'}</span>
        <button id="ag-cancel" class="btn ghost small"${editing ? '' : ' hidden'}>انصراف</button>
      </div>
      <div class="set-row">
        <div class="set-field ag-name-field"><label>نام</label><input id="ag-name" maxlength="60" placeholder="مثلاً تحلیل‌گر داده" value="${editing ? escapeHtml(editing.name) : ''}"></div>
        <div class="set-field ag-emoji-field"><label>نماد</label><input id="ag-emoji" maxlength="4" placeholder="✨" value="${editing ? escapeHtml(editing.emoji) : ''}"></div>
      </div>
      <div class="emoji-picks" id="emoji-picks">${EMOJI_PICKS.map((e) => `<button type="button" class="emoji-pick" data-e="${e}">${e}</button>`).join('')}</div>
      <div class="set-field"><label>توضیح کوتاه</label><input id="ag-desc" maxlength="200" placeholder="در یک جمله این دستیار چه می‌کند" value="${editing ? escapeHtml(editing.description) : ''}"></div>
      <div class="set-field"><label>دستورالعمل (System Prompt)</label><textarea id="ag-prompt" rows="7" placeholder="به مدل بگو چگونه رفتار کند…">${editing ? escapeHtml(editing.prompt) : ''}</textarea><div class="hint">این متن به دستورالعمل پایهٔ گپ‌یار افزوده می‌شود و لحن/تخصص پاسخ را تعیین می‌کند.</div></div>
      <div class="set-field ag-temp-field"><label>دما (اختیاری — خالی = پیش‌فرض)</label><input id="ag-temp" type="number" step="0.1" min="0" max="2" placeholder="0.7" value="${editing && editing.temperature != null ? editing.temperature : ''}"></div>
      <div class="set-actions"><button id="ag-save" class="btn">${editing ? 'ذخیرهٔ تغییرات' : 'افزودن دستیار'}</button><span id="ag-note" class="set-note"></span></div>
    </div>
  `;
  const list = $('#agents-list');
  for (const a of agents) {
    const card = document.createElement('div');
    card.className = 'agent-card' + (a.id === editingAgentId ? ' editing' : '');
    card.innerHTML =
      '<div class="a-emoji"></div>' +
      '<div class="a-info"><div class="a-name"></div><div class="a-desc"></div></div>' +
      '<div class="a-actions">' +
        '<button class="a-edit" title="ویرایش">' + ICON_EDIT + '</button>' +
        '<button class="a-del" title="حذف">' + ICON_TRASH + '</button>' +
      '</div>';
    card.querySelector('.a-emoji').textContent = a.emoji;
    const nameEl = card.querySelector('.a-name');
    nameEl.textContent = a.name;
    if (a.builtin) { const b = document.createElement('span'); b.className = 'builtin-badge'; b.textContent = 'پیش‌فرض'; nameEl.appendChild(b); }
    if (a.temperature != null) { const t = document.createElement('span'); t.className = 'temp-badge'; t.textContent = 'دما ' + a.temperature; nameEl.appendChild(t); }
    card.querySelector('.a-desc').textContent = a.description || '—';
    card.querySelector('.a-edit').addEventListener('click', () => { editingAgentId = a.id; renderAgentsAdmin(); setTimeout(() => { $('#agent-editor').scrollIntoView({ block: 'nearest' }); $('#ag-name').focus(); }, 30); });
    card.querySelector('.a-del').addEventListener('click', async () => {
      if (!confirm('دستیار «' + a.name + '» حذف شود؟ گفتگوهایی که از آن استفاده می‌کنند به حالت عمومی برمی‌گردند.')) return;
      try {
        await api('/api/agents/' + a.id, { method: 'DELETE' });
        if (editingAgentId === a.id) editingAgentId = null;
        const conv = currentConv(); if (conv && conv.agent_id === a.id) conv.agent_id = null;
        await renderAgentsAdmin();
        toast('دستیار حذف شد');
      } catch (err) { toast('خطا: ' + err.message); }
    });
    list.appendChild(card);
  }
  $('#emoji-picks').querySelectorAll('.emoji-pick').forEach((b) => b.addEventListener('click', () => { $('#ag-emoji').value = b.dataset.e; }));
  $('#ag-cancel').addEventListener('click', () => { editingAgentId = null; renderAgentsAdmin(); });
  $('#ag-save').addEventListener('click', saveAgentForm);
}

async function saveAgentForm() {
  const note = (m) => { const n = $('#ag-note'); if (n) { n.textContent = m; n.classList.add('err'); } };
  const name = $('#ag-name').value.trim();
  const prompt = $('#ag-prompt').value.trim();
  if (!name) { note('نام دستیار را وارد کنید.'); return; }
  if (!prompt) { note('دستورالعمل را وارد کنید.'); return; }
  const tempRaw = $('#ag-temp').value.trim();
  const temperature = tempRaw === '' ? null : Number(tempRaw);
  if (temperature !== null && (!Number.isFinite(temperature) || temperature < 0 || temperature > 2)) { note('دما باید بین ۰ و ۲ یا خالی باشد.'); return; }
  const body = {
    name, emoji: $('#ag-emoji').value.trim() || '✨', description: $('#ag-desc').value.trim(), prompt, temperature,
  };
  const btn = $('#ag-save');
  btn.disabled = true;
  try {
    if (editingAgentId) await api('/api/agents/' + editingAgentId, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    else await api('/api/agents', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    editingAgentId = null;
    await renderAgentsAdmin();
    toast('دستیار ذخیره شد');
  } catch (err) {
    note('خطا: ' + err.message);
    btn.disabled = false;
  }
}

const MEMORY_SECTION_HTML = [
  '<div class="set-section-title">\u062d\u0627\u0641\u0638\u0647\u0654 \u0628\u0644\u0646\u062f\u0645\u062f\u062a</div>',
  '<div class="set-field"><label>\u062d\u0627\u0641\u0638\u0647\u0654 \u062c\u062f\u06cc\u062f</label><div class="set-inline"><input id="memory-input" placeholder="\u0645\u062b\u0644\u0627\u064b: \u0647\u0645\u06cc\u0634\u0647 \u067e\u0627\u0633\u062e\u200c\u0647\u0627 \u0631\u0627 \u06a9\u0648\u062a\u0627\u0647 \u0628\u062f\u0647"><button id="memory-add" class="btn">\u0627\u0641\u0632\u0648\u062f\u0646</button></div></div>',
  '<div id="memory-list" class="memory-list"></div>',
  '<div class="hint">\u0647\u0631 \u0648\u0642\u062a \u062f\u0631 \u06af\u0641\u062a\u06af\u0648 \u0628\u0646\u0648\u06cc\u0633\u06cc\u062f \u00ab\u06cc\u0627\u062f\u062a \u0628\u0627\u0634\u0647 ...\u00bb \u0647\u0645\u06cc\u0646 \u062c\u0645\u0644\u0647 \u062e\u0648\u062f\u06a9\u0627\u0631 \u0630\u062e\u06cc\u0631\u0647 \u0645\u06cc\u200c\u0634\u0648\u062f \u0648 \u062f\u0631 \u067e\u0627\u0633\u062e\u200c\u0647\u0627\u06cc \u0628\u0639\u062f\u06cc \u0628\u0647 \u0645\u062f\u0644 \u062f\u0627\u062f\u0647 \u0645\u06cc\u200c\u0634\u0648\u062f. \u062d\u0627\u0641\u0638\u0647\u0654 \u067e\u0631\u0648\u0698\u0647 \u0641\u0642\u0637 \u062f\u0631 \u0647\u0645\u0627\u0646 \u067e\u0631\u0648\u0698\u0647 \u0627\u0639\u0645\u0627\u0644 \u0645\u06cc\u200c\u0634\u0648\u062f.</div>',
].join('');

async function renderMemorySection() {
  const list = $('#memory-list');
  if (!list) return;
  const addBtn = $('#memory-add');
  if (addBtn) {
    addBtn.onclick = async () => {
      const input = $('#memory-input');
      const content = (input.value || '').trim();
      if (!content) return;
      try {
        await api('/api/memories', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, project_id: state.activeProjectId || null }) });
        input.value = '';
        await renderMemorySection();
      } catch (err) { alert(err.message); }
    };
  }
  let rows = [];
  try {
    const q = state.activeProjectId ? '?project_id=' + encodeURIComponent(state.activeProjectId) : '';
    rows = await api('/api/memories' + q);
  } catch (err) {
    list.innerHTML = '<p class="muted">' + escapeHtml(err.message) + '</p>';
    return;
  }
  if (!rows.length) {
    list.innerHTML = '<p class="muted">\u0647\u0646\u0648\u0632 \u062d\u0627\u0641\u0638\u0647\u200c\u0627\u06cc \u0630\u062e\u06cc\u0631\u0647 \u0646\u0634\u062f\u0647 \u0627\u0633\u062a.</p>';
    return;
  }
  list.innerHTML = rows.map((r) =>
    '<div class="memory-item" data-id="' + escapeHtml(r.id) + '">' +
    '<span class="memory-text">' + escapeHtml(r.content) + '</span>' +
    (r.project_id ? '<span class="memory-tag">\u067e\u0631\u0648\u0698\u0647</span>' : '') +
    '<button class="memory-del" title="\u062d\u0630\u0641">\u00d7</button></div>'
  ).join('');
  list.querySelectorAll('.memory-del').forEach((b) => {
    b.addEventListener('click', async () => {
      const item = b.closest('.memory-item');
      try { await api('/api/memories/' + item.dataset.id, { method: 'DELETE' }); item.remove(); }
      catch (err) { alert(err.message); }
    });
  });
}
function renderAccount() {
  const u = state.user;
  $('#stab-account').innerHTML = `
    <div class="set-field"><label>نام کاربری</label><input value="${escapeHtml(u.username)}" disabled></div>
    <div class="set-field"><label>نقش</label><input value="${u.role === 'admin' ? 'مدیر' : 'کاربر'}" disabled></div>
    <div class="set-section-title">تغییر گذرواژه</div>
    <div class="set-field"><label>گذرواژهٔ فعلی</label><input id="acc-current" type="password" autocomplete="current-password"></div>
    <div class="set-field"><label>گذرواژهٔ جدید</label><input id="acc-new" type="password" autocomplete="new-password"></div>
    <div class="set-field"><label>تکرار گذرواژهٔ جدید</label><input id="acc-new2" type="password" autocomplete="new-password"></div>
    <div class="set-actions"><button id="acc-save" class="btn">تغییر گذرواژه</button><span id="acc-note" class="set-note"></span></div>
    ${MEMORY_SECTION_HTML}
  `;
  renderMemorySection();
  $('#acc-save').addEventListener('click', async () => {
    const cur = $('#acc-current').value, nw = $('#acc-new').value, nw2 = $('#acc-new2').value;
    if (nw.length < 6) { alert('گذرواژهٔ جدید باید حداقل ۶ نویسه باشد'); return; }
    if (nw !== nw2) { alert('تکرار گذرواژه مطابقت ندارد'); return; }
    try {
      await api('/api/users/' + state.user.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ currentPassword: cur, password: nw }) });
      $('#acc-note').textContent = 'گذرواژه تغییر کرد.';
      $('#acc-current').value = $('#acc-new').value = $('#acc-new2').value = '';
    } catch (err) { alert('خطا: ' + err.message); }
  });
}

async function checkUpdates() {
  const box = $('#about-update-result');
  box.innerHTML = '<p class="muted">در حال بررسی...</p>';
  try {
    const r = await api('/api/updates/check');
    if (r.error) {
      box.innerHTML = '<p class="muted">خطا: ' + escapeHtml(r.error) + '</p>';
    } else if (r.hasUpdate) {
      const title = '<p class="ok">نسخه جدید موجود است: v' + escapeHtml(r.latest) + ' (فعلی: v' + escapeHtml(r.current) + ')</p>';
      if (r.update && r.update.url) {
        const size = r.update.size ? ' (' + escapeHtml(formatFileSize(r.update.size)) + ')' : '';
        box.innerHTML = title
          + '<a class="btn" href="' + escapeHtml(r.update.url) + '" target="_blank" rel="noopener">دانلود بستهٔ آپدیت' + size + '</a> '
          + '<a class="ghost-btn" href="' + escapeHtml(r.htmlUrl) + '" target="_blank" rel="noopener">صفحهٔ انتشار</a>'
          + '<p class="muted">بستهٔ آپدیت فقط فایل‌های تغییرکرده را جایگزین می‌کند؛ مدل‌ها، تنظیمات و اسناد شما دست‌نخورده می‌مانند. پس از نصب، برنامه را دوباره باز کنید.</p>';
      } else {
        box.innerHTML = title + '<a class="btn" href="' + escapeHtml(r.htmlUrl) + '" target="_blank" rel="noopener">دانلود</a>';
      }
    } else {
      box.innerHTML = '<p class="ok">شما آخرین نسخه (v' + escapeHtml(r.current) + ') را دارید.</p>';
    }
  } catch (err) {
    box.innerHTML = '<p class="muted">' + escapeHtml(err.message) + '</p>';
  }
}

async function renderAbout() {
  const box = $('#stab-about');
  if (!state.about) {
    box.innerHTML = '<p class="muted">در حال بارگذاری…</p>';
    try {
      state.about = await api('/api/about');
    } catch (err) {
      box.innerHTML = '<p class="muted">' + escapeHtml(err.message) + '</p>';
      return;
    }
  }
  const a = state.about;
  const st = state.status || {};
  const engine = st.backend === 'gpu'
    ? `GPU — ${st.backendDir || 'bin-cuda'}`
    : `CPU — ${st.backendDir || 'bin-cpu'}`;
  const credits = (a.credits || []).map((c) => `
    <li><b>${escapeHtml(c.name)}</b> <span class="muted">(${escapeHtml(c.license)})</span> — ${escapeHtml(c.use)}</li>`).join('');
  const tech = [
    ['موتور فعال', engine],
    ['نسخهٔ Node.js', a.node || ''],
    ['سامانه', a.platform || ''],
    ...(state.isAdmin && state.settings ? [
      ['پوشهٔ داده', state.settings.dataRoot],
      ['پوشهٔ برنامه', state.settings.appRoot],
    ] : []),
  ].filter(([, v]) => v).map(([k, v]) => `
    <div><span>${escapeHtml(k)}</span><span dir="ltr" style="unicode-bidi:plaintext">${escapeHtml(String(v))}</span></div>`).join('');
  box.innerHTML = `
    <div class="about-hero">
      <div class="about-logo">
        <svg viewBox="0 0 24 24"><path fill="currentColor" d="M12 2C6.48 2 2 6.02 2 11c0 2.5 1.16 4.76 3.05 6.36L4 22l4.9-2.45c.98.26 2.02.45 3.1.45 5.52 0 10-4.02 10-9S17.52 2 12 2z"/></svg>
      </div>
      <div>
        <div class="about-name">${escapeHtml(a.name || 'گپ‌یار')} <span class="about-version">نسخهٔ ${escapeHtml(a.version || '')}</span></div>
        <div class="about-tagline">${escapeHtml(a.tagline || '')} · ${escapeHtml(String(a.nameEn || ''))}</div>
      </div>
    </div>

    <div class="about-card">
      <div class="about-owner">
        <div><div class="label">مالک و توسعه‌دهنده</div><div class="value">${escapeHtml(a.owner || '')}</div></div>
        <div><div class="label">ایمیل پشتیبانی</div><a class="about-mail" href="mailto:${escapeHtml(a.email || '')}">${escapeHtml(a.email || '')}</a></div>
      </div>
      <div class="about-copy">${escapeHtml(a.copyright || '')} — ${escapeHtml(a.rights || '')}</div>
    </div>

    <p class="about-desc">گپ‌یار یک برنامهٔ کاملاً آفلاین است؛ گفتگوها، اسناد و داده‌های شما روی همین رایانه می‌مانند و به اینترنت ارسال نمی‌شوند.</p>

    <div class="set-section-title">اطلاعات فنی</div>
    <div class="about-tech">${tech}</div>

    <div class="set-section-title">اجزای متن‌باز</div>
    <ul class="credits-list">${credits}</ul>

    <div class="about-actions">
      <button id="about-help" class="primary-btn">باز کردن راهنمای کاربر</button>
      <a class="btn about-mail-btn" href="mailto:${escapeHtml(a.email || '')}">تماس با مالک</a>
      <button id="about-refresh" class="ghost-btn">به‌روزرسانی اطلاعات</button>
      <button id="about-update" class="ghost-btn">بررسی به‌روزرسانی</button>
    </div>
    <div id="about-update-result"></div>`;
  $('#about-help').addEventListener('click', () => { $('#settings-modal').hidden = true; openHelp(); });
  $('#about-refresh').addEventListener('click', () => { state.about = null; renderAbout(); });
  $('#about-update').addEventListener('click', checkUpdates);
}

function openHelp(topic = '') {
  const frame = $('#help-frame');
  $('#help-modal').hidden = false;
  if (!frame.dataset.loaded) {
    frame.dataset.loaded = '1';
    frame.addEventListener('load', () => {
      if (topic && frame.contentWindow) frame.contentWindow.location.hash = topic;
    }, { once: true });
    frame.src = 'help/index.html?embed=1';
  } else if (topic && frame.contentWindow) {
    frame.contentWindow.location.hash = topic;
  }
}

function closeHelp() {
  $('#help-modal').hidden = true;
}

async function loadUsers() {
  let users;
  try { users = await api('/api/users'); } catch (err) { $('#stab-users').innerHTML = '<p class="muted">' + escapeHtml(err.message) + '</p>'; return; }
  $('#stab-users').innerHTML = `
    <div class="set-section-title">افزودن کاربر</div>
    <div class="set-row">
      <div class="set-field"><label>نام کاربری</label><input id="new-username" autocomplete="off"></div>
      <div class="set-field"><label>گذرواژه</label><input id="new-password" type="password" autocomplete="new-password"></div>
    </div>
    <div class="set-row">
      <div class="set-field"><label>نقش</label><select id="new-role"><option value="user">کاربر</option><option value="admin">مدیر</option></select></div>
      <div class="set-field" style="display:flex;align-items:flex-end;"><button id="user-add" class="btn">افزودن کاربر</button></div>
    </div>
    <div class="set-section-title">کاربران (${users.length})</div>
    <div id="users-list"></div>
  `;
  const list = $('#users-list');
  for (const u of users) {
    const row = document.createElement('div');
    row.className = 'user-row' + (u.disabled ? ' is-disabled' : '');
    row.innerHTML =
      '<div class="u-info"><div class="u-name"></div><div class="u-meta">' + u.conversations + ' گفتگو · ' + u.documents + ' سند</div></div>' +
      '<span class="role-badge">' + (u.role === 'admin' ? 'مدیر' : 'کاربر') + '</span>' +
      (u.disabled ? '<span class="role-badge off">غیرفعال</span>' : '') +
      (u.id !== state.user.id ? '<button class="u-act toggle" title="فعال/غیرفعال کردن">⏻</button><button class="u-act reset" title="بازنشانی گذرواژه">🔑</button><button class="del" title="حذف کاربر">' + ICON_TRASH + '</button>' : '');
    row.querySelector('.u-name').textContent = u.username;
    const del = row.querySelector('.del');
    if (del) del.addEventListener('click', async () => {
      if (!confirm('حذف «' + u.username + '» و همهٔ گفتگوها و اسناد او؟')) return;
      try { await api('/api/users/' + u.id, { method: 'DELETE' }); loadUsers(); } catch (err) { alert(err.message); }
    });
    const toggle = row.querySelector('.toggle');
    if (toggle) toggle.addEventListener('click', async () => {
      try {
        await api('/api/users/' + u.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ disabled: !u.disabled }) });
        loadUsers();
      } catch (err) { alert(err.message); }
    });
    const reset = row.querySelector('.reset');
    if (reset) reset.addEventListener('click', async () => {
      const p1 = prompt('گذرواژهٔ جدید برای «' + u.username + '»:');
      if (!p1) return;
      if (p1.length < 6) { alert('گذرواژه باید حداقل ۶ نویسه باشد'); return; }
      try {
        await api('/api/users/' + u.id, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: p1 }) });
        toast('گذرواژه تغییر کرد');
      } catch (err) { alert(err.message); }
    });
    list.appendChild(row);
  }
  $('#user-add').addEventListener('click', async () => {
    try {
      await api('/api/users', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('#new-username').value.trim(), password: $('#new-password').value, role: $('#new-role').value }) });
      loadUsers();
    } catch (err) { alert('خطا: ' + err.message); }
  });
}

function fmtBytes(b) {
  return b > 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : b > 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
}

async function loadStorage() {
  let s;
  try { s = await api('/api/storage'); } catch (err) { $('#stab-storage').innerHTML = '<p class="muted">' + escapeHtml(err.message) + '</p>'; return; }
  let perUser = '';
  if (s.perUser) {
    perUser = '<div class="set-section-title">به تفکیک کاربر</div>' +
      s.perUser.map((u) => '<div class="storage-stat"><span>' + escapeHtml(u.username) + '</span><span>' + u.conversations + ' گفتگو · ' + u.documents + ' سند · ' + fmtBytes(u.docBytes) + '</span></div>').join('');
  }
  $('#stab-storage').innerHTML = `
    <div class="storage-stat"><span>پایگاه داده (chat.db)</span><b>${fmtBytes(s.db)}</b></div>
    <div class="storage-stat"><span>فایل‌های آپلودی (uploads)</span><b>${fmtBytes(s.uploads)}</b></div>
    <div class="storage-stat"><span>خروجی‌های Word (exports)</span><b>${fmtBytes(s.exports)}</b></div>
    <div class="storage-stat"><span>مدل‌های چت (models — جدا از دادهٔ کاربر)</span><b>${fmtBytes(s.models)}</b></div>
    <div class="storage-stat"><span>مدل‌های داخلی (runtime — حذف نکنید)</span><b>${fmtBytes(s.internalModels || 0)}</b></div>
    <div class="storage-stat total"><span>مجموع دادهٔ کاربر</span><b>${fmtBytes(s.total)}</b></div>
    <div class="storage-path">${escapeHtml(s.dataRoot)}</div>
    ${perUser}
    ${state.isAdmin ? '<div class="set-actions"><button id="storage-clean" class="btn ghost">پاک‌سازی و فشرده‌سازی</button><span id="storage-note" class="set-note"></span></div><div class="hint">فایل‌های تصویریِ یتیم، نشست‌های منقضی و گفتگوهای قدیمی (طبق تنظیم نگهداری) حذف و دیتابیس VACUUM می‌شود.</div>' : ''}
    ${state.isAdmin ? '<div class="set-actions"><button id="storage-backup" class="btn ghost">پشتیبانگیری</button><button id="storage-restore" class="btn ghost">بازیابی</button><input type="file" id="restore-input" accept=".zip" hidden></div>' : ''}
  `;
  if (state.isAdmin) $('#storage-clean').addEventListener('click', async () => {
    const btn = $('#storage-clean');
    btn.disabled = true;
    try {
      const r = await api('/api/storage/cleanup', { method: 'POST' });
      await loadStorage();
      $('#storage-note').textContent = r.removedFiles + ' فایل یتیم و ' + r.prunedConversations + ' گفتگو پاک شد.';
    } catch (err) { alert('خطا: ' + err.message); btn.disabled = false; }
  });
  if (state.isAdmin) {
    const backupBtn = $('#storage-backup');
    const restoreBtn = $('#storage-restore');
    const restoreInput = $('#restore-input');
    if (backupBtn) backupBtn.addEventListener('click', () => { window.open('/api/backup', '_blank'); });
    if (restoreBtn) restoreBtn.addEventListener('click', () => { if (restoreInput) restoreInput.click(); });
    if (restoreInput) restoreInput.addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      if (!confirm('بازیابی از این فایل انجام شود؟')) { e.target.value = ''; return; }
      try {
        const r = await api('/api/restore', { method: 'POST', body: file });
        toast('بازیابی انجام شد' + (r.needsRestart ? ' - برنامه را ری‌استارت کنید' : ''));
      } catch (err) { alert('خطا: ' + err.message); }
      e.target.value = '';
    });
  }
}


/* ---------- providers ---------- */

let providerData = { active: 'local', providers: [] };

async function loadProviders() {
  try {
    providerData = await api('/api/providers');
  } catch (err) {
    providerData = { active: 'local', providers: [] };
  }
  renderProviders();
}

function renderProviders() {
  const box = $('#stab-providers');
  const activeId = providerData.active || 'local';
  const rows = providerData.providers || [];
  let html = '<div class="set-section-title">\u0627\u0631\u0627\u0626\u0647\u200c\u062f\u0647\u0646\u062f\u0647 \u0641\u0639\u0627\u0644</div>';
  html += '<p class="muted">\u0645\u062f\u0644 \u0645\u062d\u0644\u06cc (llama.cpp) \u0647\u0645\u06cc\u0634\u0647 \u062f\u0631 \u062f\u0633\u062a\u0631\u0633 \u0627\u0633\u062a. \u0628\u0631\u0627\u06cc \u0627\u062a\u0635\u0627\u0644 \u0628\u0647 \u0645\u062f\u0644 \u0634\u0628\u06a9\u0647 \u06cc\u0627 \u0627\u0628\u0631\u06cc\u060c \u06cc\u06a9 \u0627\u0631\u0627\u0626\u0647\u200c\u062f\u0647\u0646\u062f\u0647 \u0627\u0646\u062a\u062e\u0627\u0628 \u06a9\u0646\u06cc\u062f.</p>';

  // Local provider card
  const localActive = activeId === 'local';
  html += '<div class="provider-card' + (localActive ? ' active' : '') + '">';
  html += '<div class="provider-head"><b>\u0645\u062d\u0644\u06cc (llama.cpp)</b>';
  if (localActive) html += ' <span class="badge">\u0641\u0639\u0627\u0644</span>';
  html += '</div>';
  html += '<div class="provider-meta">\u0646\u0648\u0639: \u0645\u062d\u0644\u06cc \u2022 \u0645\u062f\u0644: ' + escapeHtml(state.settings?.chatModel || '') + '</div>';
  if (!localActive) {
    html += '<button class="btn ghost prov-select" data-id="local">\u0627\u0646\u062a\u062e\u0627\u0628</button>';
  }
  html += '</div>';

  // Remote providers
  for (const p of rows) {
    const isActive = p.id === activeId;
    const typeLabel = p.type === 'anthropic' ? 'Anthropic' : 'OpenAI-compatible';
    html += '<div class="provider-card' + (isActive ? ' active' : '') + '">';
    html += '<div class="provider-head"><b>' + escapeHtml(p.name) + '</b>';
    if (isActive) html += ' <span class="badge">\u0641\u0639\u0627\u0644</span>';
    html += '</div>';
    html += '<div class="provider-meta">' + typeLabel + ' \u2022 \u0645\u062f\u0644: ' + escapeHtml(p.chatModel) + '</div>';
    if (p.embedModel) html += '<div class="provider-meta">\u0627\u0645\u0628\u062f\u06cc\u0646\u06af: ' + escapeHtml(p.embedModel) + '</div>';
    if (p.rerankModel) html += '<div class="provider-meta">\u0631\u06cc\u0646\u06a9\u0631: ' + escapeHtml(p.rerankModel) + '</div>';
    html += '<div class="provider-meta url">' + escapeHtml(p.baseUrl) + '</div>';
    html += '<div class="provider-key">API key: ' + (p.hasApiKey ? '<span class="ok">\u062a\u0646\u0638\u06cc\u0645 \u0634\u062f\u0647</span>' : '<span class="warn">\u062a\u0646\u0638\u06cc\u0645 \u0646\u0634\u062f\u0647</span>') + '</div>';
    html += '<div class="provider-actions">';
    if (!isActive) html += '<button class="btn ghost prov-select" data-id="' + escapeHtml(p.id) + '">\u0627\u0646\u062a\u062e\u0627\u0628</button>';
    html += '<button class="btn ghost prov-key" data-id="' + escapeHtml(p.id) + '">\u06a9\u0644\u06cc\u062f API</button>';
    html += '<button class="btn ghost prov-edit" data-id="' + escapeHtml(p.id) + '">\u0648\u06cc\u0631\u0627\u06cc\u0634</button>';
    html += '<button class="btn ghost prov-del" data-id="' + escapeHtml(p.id) + '">\u062d\u0630\u0641</button>';
    html += '</div></div>';
  }

  html += '<div class="set-actions"><button id="prov-add" class="btn">\u0627\u0641\u0632\u0648\u062f\u0646 \u0627\u0631\u0627\u0626\u0647\u200c\u062f\u0647\u0646\u062f\u0647</button></div>';
  box.innerHTML = html;

  box.querySelectorAll('.prov-select').forEach((b) => b.addEventListener('click', () => selectProvider(b.dataset.id)));
  box.querySelectorAll('.prov-key').forEach((b) => b.addEventListener('click', () => promptProviderKey(b.dataset.id)));
  box.querySelectorAll('.prov-edit').forEach((b) => b.addEventListener('click', () => promptProviderEdit(b.dataset.id)));
  box.querySelectorAll('.prov-del').forEach((b) => b.addEventListener('click', () => deleteProvider(b.dataset.id)));
  const addBtn = $('#prov-add');
  if (addBtn) addBtn.addEventListener('click', promptProviderAdd);
}

async function selectProvider(id) {
  try {
    await api('/api/providers/' + id + '/select', { method: 'POST' });
    toast('\u0627\u0631\u0627\u0626\u0647\u200c\u062f\u0647\u0646\u062f\u0647 \u062a\u063a\u06cc\u06cc\u0631 \u06a9\u0631\u062f');
    await loadProviders();
  } catch (err) { alert(err.message); }
}

async function promptProviderKey(id) {
  const current = providerData.providers.find((p) => p.id === id);
  const key = prompt('\u06a9\u0644\u06cc\u062f API \u0628\u0631\u0627\u06cc \u00ab' + (current?.name || id) + '\u00bb (\u0628\u0631\u0627\u06cc \u062d\u0630\u0641 \u062e\u0627\u0644\u06cc \u0628\u06af\u0630\u0627\u0631\u06cc\u062f):', '');
  if (key === null) return;
  try {
    await api('/api/providers/' + id + '/key', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey: key }),
    });
    toast('\u06a9\u0644\u06cc\u062f \u0630\u062e\u06cc\u0631\u0647 \u0634\u062f (\u0631\u0645\u0632\u0646\u06af\u0627\u0631\u06cc \u0634\u062f\u0647)');
    await loadProviders();
  } catch (err) { alert(err.message); }
}

async function promptProviderAdd() {
  const name = prompt('\u0646\u0627\u0645 \u0627\u0631\u0627\u0626\u0647\u200c\u062f\u0647\u0646\u062f\u0647 (\u0645\u062b\u0644\u0627\u064b: \u0633\u0631\u0648\u0631 \u0645\u0646 \u06cc\u0627 Groq):', '');
  if (!name || !name.trim()) return;
  const type = confirm('\u0622\u06cc\u0627 Anthropic \u0627\u0633\u062a\u061f (\u0628\u0631\u0627\u06cc OpenAI-compatible \u062e\u06cc\u0631 \u0628\u0632\u0646\u06cc\u062f)') ? 'anthropic' : 'openai';
  const baseUrl = prompt('\u0622\u062f\u0631\u0633 \u067e\u0627\u06cc\u0647 (\u0645\u062b\u0644\u0627\u064b https://api.groq.com/openai/v1):', '');
  if (!baseUrl || !baseUrl.trim()) return;
  const chatModel = prompt('\u0646\u0627\u0645 \u0645\u062f\u0644 \u0686\u062a (\u0645\u062b\u0644\u0627\u064b llama-3.1-70b-versatile):', '');
  if (!chatModel || !chatModel.trim()) return;
  const embedModel = prompt('\u0646\u0627\u0645 \u0645\u062f\u0644 \u0627\u0645\u0628\u062f\u06cc\u0646\u06af (\u062e\u0627\u0644\u06cc = \u0645\u062d\u0644\u06cc):', '');
  const rerankModel = prompt('\u0646\u0627\u0645 \u0645\u062f\u0644 \u0631\u06cc\u0646\u06a9\u0631 (\u062e\u0627\u0644\u06cc = \u063a\u06cc\u0631\u0641\u0639\u0627\u0644):', '');
  try {
    await api('/api/providers', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: name.trim(), type, baseUrl: baseUrl.trim(), chatModel: chatModel.trim(), embedModel: (embedModel || '').trim(), rerankModel: (rerankModel || '').trim() }),
    });
    toast('\u0627\u0631\u0627\u0626\u0647\u200c\u062f\u0647\u0646\u062f\u0647 \u0627\u0641\u0632\u0648\u062f\u0647 \u0634\u062f');
    await loadProviders();
  } catch (err) { alert(err.message); }
}

async function promptProviderEdit(id) {
  const p = providerData.providers.find((x) => x.id === id);
  if (!p) return;
  const name = prompt('\u0646\u0627\u0645:', p.name);
  if (name === null) return;
  const baseUrl = prompt('\u0622\u062f\u0631\u0633 \u067e\u0627\u06cc\u0647:', p.baseUrl);
  if (baseUrl === null) return;
  const chatModel = prompt('\u0645\u062f\u0644 \u0686\u062a:', p.chatModel);
  if (chatModel === null) return;
  const embedModel = prompt('\u0645\u062f\u0644 \u0627\u0645\u0628\u062f\u06cc\u0646\u06af:', p.embedModel || '');
  if (embedModel === null) return;
  const rerankModel = prompt('\u0645\u062f\u0644 \u0631\u06cc\u0646\u06a9\u0631:', p.rerankModel || '');
  if (rerankModel === null) return;
  try {
    await api('/api/providers/' + id, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, baseUrl, chatModel, embedModel, rerankModel }),
    });
    await loadProviders();
  } catch (err) { alert(err.message); }
}

async function deleteProvider(id) {
  const p = providerData.providers.find((x) => x.id === id);
  if (!p) return;
  if (!confirm('\u0627\u0631\u0627\u0626\u0647\u200c\u062f\u0647\u0646\u062f\u0647 \u00ab' + p.name + '\u00bb \u062d\u0630\u0641 \u0634\u0648\u062f\u061f')) return;
  try {
    await api('/api/providers/' + id, { method: 'DELETE' });
    await loadProviders();
  } catch (err) { alert(err.message); }
}


/* ---------- panels ---------- */

function updateBackdrop() {
  const docsOpen = innerWidth <= 1100 && !$('#app').classList.contains('docs-closed');
  const convOpen = innerWidth <= 760 && $('#app').classList.contains('conv-open');
  $('#panel-backdrop').hidden = !(docsOpen || convOpen);
}

function toggleConvPanel() {
  if (innerWidth <= 760) { $('#app').classList.toggle('conv-open'); updateBackdrop(); }
  else $('#app').classList.toggle('conv-hidden');
}

function toggleDocsPanel() {
  $('#app').classList.toggle('docs-closed');
  updateBackdrop();
}

/* ---------- status ---------- */

async function pollStatus() {
  if (!state.user) return;
  try {
    const s = await api('/api/status');
    const prevModel = state.status.chatModel;
    state.status = s;
    renderLoadedModel();
    if (prevModel !== s.chatModel) renderThinkingUI();
    renderTokenMeter(state.lastUsage);
    const dot = $('#status-dot');
    const text = $('#status-text');
    const usable = s.chatReady || s.chatUnloaded;
    if (s.chatReady && s.embedReady) {
      dot.className = 'ok';
      text.textContent = 'آماده · ' + s.documents + ' سند';
    } else if (s.chatUnloaded && s.embedReady) {
      dot.className = 'ok';
      text.textContent = 'آماده · مدل در حالت خواب (با ارسال پیام بارگذاری می‌شود)';
    } else {
      dot.className = '';
      text.textContent = 'در حال بارگذاری مدل‌ها… (بار اول کمی طول می‌کشد)';
    }
    $('#send').disabled = !usable || state.streaming;
    $('#mic').disabled = !s.whisperReady || state.streaming;
    $('#mic').title = s.whisperReady ? 'گفتگوی صوتی — صحبت کنید' : 'موتور صوتی در حال بارگذاری…';
  } catch {
    if (!state.user) return;
    $('#status-dot').className = 'err';
    $('#status-text').textContent = 'ارتباط با سرور قطع شد';
  }
  setTimeout(pollStatus, (state.status.chatReady || state.status.chatUnloaded) ? 8000 : 2000);
}

/* ---------- theme ---------- */

function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem('gapyar-theme', theme);
}

/* ---------- events ---------- */

function init() {
  $('#new-chat').addEventListener('click', newConversation);
  $('#conv-search').addEventListener('input', renderConvList);
  $('#theme-toggle').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
  $('#docs-toggle').addEventListener('click', toggleDocsPanel);
  $('#conv-panel-toggle').addEventListener('click', toggleConvPanel);
  $('#conv-close').addEventListener('click', () => { $('#app').classList.remove('conv-open'); updateBackdrop(); });
  $('#docs-close').addEventListener('click', () => { $('#app').classList.add('docs-closed'); updateBackdrop(); });
  $('#panel-backdrop').addEventListener('click', () => {
    $('#app').classList.add('docs-closed');
    $('#app').classList.remove('conv-open');
    updateBackdrop();
  });
  $('#export-btn').addEventListener('click', () => exportConversation(false));
  $('#export-pdf-btn').addEventListener('click', () => exportConversation(false, 'pdf'));
  $('#export-book-btn').addEventListener('click', () => exportConversation(true));
  const tokenWrap = $('#token-ring-wrap');
  const tokenBtn = $('#token-ring');
  if (tokenBtn) {
    tokenBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const open = tokenWrap.classList.toggle('open');
      tokenBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
    });
  }
  document.addEventListener('click', (e) => {
    if (tokenWrap && !tokenWrap.contains(e.target)) {
      tokenWrap.classList.remove('open');
      if (tokenBtn) tokenBtn.setAttribute('aria-expanded', 'false');
    }
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && tokenWrap) {
      tokenWrap.classList.remove('open');
      if (tokenBtn) tokenBtn.setAttribute('aria-expanded', 'false');
    }
  });
  $('#conv-agent').addEventListener('change', saveConvAgent);
  $('#agent-badge').addEventListener('click', () => { $('#conv-agent').focus(); });
  $('#conv-thinking').addEventListener('change', saveConvThinking);
  $('#thinking-view').addEventListener('click', toggleThinkingView);
  renderThinkingToggle();
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => switchTab(t.dataset.tab)));

  $('#send').addEventListener('click', () => sendMessage());
  $('#stop').addEventListener('click', () => state.abort?.abort());
  $('#input').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendMessage(); }
  });
  $('#input').addEventListener('input', () => {
    const el = $('#input');
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 200) + 'px';
  });

  $('#attach').addEventListener('click', () => $('#image-input').click());
  $('#image-input').addEventListener('change', (e) => { addImages(e.target.files); e.target.value = ''; });
  $('#upload-doc').addEventListener('click', () => $('#doc-input').click());
  $('#doc-input').addEventListener('change', (e) => { uploadToChat(e.target.files); e.target.value = ''; });
  $('#mic').addEventListener('click', toggleRecording);
  $('#rec-cancel').addEventListener('click', () => stopRecording(false));
  $('#voice-out').addEventListener('click', toggleVoiceOut);
  $('#voice-out').hidden = !ttsSupported();
  const cbox = $('#composer-box');
  cbox.addEventListener('dragover', (e) => { e.preventDefault(); cbox.classList.add('drag'); });
  cbox.addEventListener('dragleave', () => cbox.classList.remove('drag'));
  cbox.addEventListener('drop', (e) => {
    e.preventDefault(); cbox.classList.remove('drag');
    if (e.dataTransfer.files.length) uploadToChat(e.dataTransfer.files);
  });
  $('#model-apply').addEventListener('click', applyModel);
  $('#model-add-path').addEventListener('click', addModelByPath);
  $('#model-path').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); addModelByPath(); }
  });
  $('#model-browse-file').addEventListener('click', () => browseModel('file'));
  $('#model-browse-folder').addEventListener('click', () => browseModel('folder'));

  const dz = $('#dropzone');
  const fi = $('#file-input');
  dz.addEventListener('click', () => fi.click());
  fi.addEventListener('change', () => { uploadFiles(fi.files); fi.value = ''; });
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('drag'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('drag'));
  dz.addEventListener('drop', (e) => {
    e.preventDefault();
    dz.classList.remove('drag');
    handleDocDrop(e.dataTransfer);
  });

  $('#scan-folder-btn').addEventListener('click', openFolderModal);
  $('#retry-failed-btn').addEventListener('click', retryFailedDocuments);
  $('#folder-close').addEventListener('click', closeFolderModal);
  $('#folder-cancel').addEventListener('click', closeFolderModal);
  $('#folder-modal').addEventListener('click', (e) => { if (e.target.id === 'folder-modal') closeFolderModal(); });
  $('#folder-browse').addEventListener('click', browseDocumentFolder);
  $('#folder-scan').addEventListener('click', scanFolder);
  $('#folder-scan-cancel').addEventListener('click', cancelFolderScan);
  $('#folder-path').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); scanFolder(); }
  });
  $('#folder-filter').addEventListener('input', (e) => {
    state.folderScan.filter = e.target.value.trim().toLowerCase();
    renderFolderResults();
  });
  $('#folder-ext-filter').addEventListener('change', (e) => {
    state.folderScan.ext = e.target.value;
    renderFolderResults();
  });
  $('#folder-size-filter').addEventListener('change', (e) => {
    state.folderScan.size = e.target.value;
    renderFolderResults();
  });
  $('#folder-date-filter').addEventListener('change', (e) => {
    state.folderScan.date = e.target.value;
    renderFolderResults();
  });
  $('#folder-sort').addEventListener('change', (e) => {
    state.folderScan.sort = e.target.value;
    renderFolderResults();
  });
  $('#folder-select-all').addEventListener('click', folderSelectAll);
  $('#folder-select-none').addEventListener('click', folderSelectNone);
  $('#folder-select-changed').addEventListener('click', folderSelectChanged);
  $('#folder-import').addEventListener('click', importFolderSelection);
  $('#folder-make-project').addEventListener('click', makeProjectFromFolder);
  $('#folder-replace').addEventListener('change', () => renderFolderResults());

  $('#shutdown').addEventListener('click', async () => {
    if (!confirm('برنامه خاموش شود؟')) return;
    try { await api('/api/shutdown', { method: 'POST' }); } catch {}
    $('#shutdown-overlay').hidden = false;
  });

  $('#model-download-start')?.addEventListener('click', startModelDownload);
  $('#settings-btn').addEventListener('click', () => openSettings('general'));
  $('#settings-close').addEventListener('click', () => { $('#settings-modal').hidden = true; });
  $('#settings-modal').addEventListener('click', (e) => { if (e.target.id === 'settings-modal') $('#settings-modal').hidden = true; });
  document.querySelectorAll('.stab').forEach((t) => t.addEventListener('click', () => switchStab(t.dataset.stab)));

  $('#help-btn').addEventListener('click', () => openHelp());
  $('#help-close').addEventListener('click', closeHelp);
  $('#help-modal').addEventListener('click', (e) => { if (e.target.id === 'help-modal') closeHelp(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'F1') { e.preventDefault(); openHelp(); }
    else if (e.key === 'Escape' && !$('#help-modal').hidden) closeHelp();
    else if (e.key === 'Escape' && !$('#folder-modal').hidden) closeFolderModal();
  });
  window.addEventListener('message', (e) => {
    if (e.origin === location.origin && e.data && e.data.type === 'gapyar-help-close') closeHelp();
  });

  $('#user-btn').addEventListener('click', (e) => { e.stopPropagation(); $('#user-menu').hidden = !$('#user-menu').hidden; });
  document.addEventListener('click', (e) => {
    if (!e.target.closest('#user-menu') && !e.target.closest('#user-btn')) $('#user-menu').hidden = true;
  });
  $('#menu-account').addEventListener('click', () => { $('#user-menu').hidden = true; openSettings('account'); });
  $('#menu-about').addEventListener('click', () => { $('#user-menu').hidden = true; openSettings('about'); });
  $('#menu-logout').addEventListener('click', logout);

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#login-error').textContent = '';
    try {
      const r = await api('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('#login-username').value.trim(), password: $('#login-password').value }) });
      $('#login-password').value = '';
      enterApp(r.user);
    } catch (err) { $('#login-error').textContent = err.message; }
  });
  $('#setup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('#setup-error').textContent = '';
    const p = $('#setup-password').value, p2 = $('#setup-password2').value;
    if (p !== p2) { $('#setup-error').textContent = 'تکرار گذرواژه مطابقت ندارد'; return; }
    try {
      const r = await api('/api/auth/setup', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: $('#setup-username').value.trim(), password: p }) });
      enterApp(r.user);
    } catch (err) { $('#setup-error').textContent = err.message; }
  });

  addEventListener('resize', updateBackdrop);
}

// bootstrap همیشه باید اجرا شود؛ حتی اگر ثبت یک listener خطا بدهد،
// وگرنه کل UI (منوها، وضعیت مدل، لاگین) از کار می‌افتد.
try { init(); } catch (err) { console.error('init error:', err); }
bootstrap();

