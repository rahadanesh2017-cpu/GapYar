import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { DATA_ROOT } from './paths.js';

// Apply a pending restore (staged by /api/restore) before opening the database.
const pendingDb = path.join(DATA_ROOT, 'restore-incoming', 'chat.db');
if (fs.existsSync(pendingDb)) {
  try {
    fs.copyFileSync(pendingDb, path.join(DATA_ROOT, 'chat.db'));
    fs.rmSync(path.join(DATA_ROOT, 'chat.db-wal'), { force: true });
    fs.rmSync(path.join(DATA_ROOT, 'chat.db-shm'), { force: true });
    fs.rmSync(pendingDb, { force: true });
    console.log('[db] pending restore applied');
  } catch (err) {
    console.error('[db] failed to apply pending restore:', err.message);
  }
}

const DB_PATH = path.join(DATA_ROOT, 'chat.db');
const dbExistedBeforeOpen = fs.existsSync(DB_PATH) && fs.statSync(DB_PATH).size > 0;
const db = new DatabaseSync(DB_PATH);
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA foreign_keys = ON;');

function existingTables() {
  return new Set(
    db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all()
      .map((row) => row.name),
  );
}

function tableColumns(table) {
  try {
    return db.prepare(`PRAGMA table_info(${table})`).all().map((row) => row.name);
  } catch {
    return [];
  }
}

// Detect an older database that still needs one of the additive migrations
// below. A brand-new database is created with the current schema, so it does
// not need a pre-migration copy.
function migrationNeeded() {
  const tables = existingTables();
  if (tables.size === 0) return false;
  const requiredColumns = {
    conversations: ['user_id', 'model', 'mmproj', 'agent_id', 'thinking'],
    messages: ['images', 'reasoning', 'prompt_tokens', 'completion_tokens'],
    documents: ['user_id', 'project_id', 'progress', 'stage', 'hash', 'source_path'],
    chunks: ['page'],
    agents: ['model', 'mmproj'],
    users: ['disabled'],
  };
  for (const [table, columns] of Object.entries(requiredColumns)) {
    if (!tables.has(table)) continue; // created below with the current schema
    const present = new Set(tableColumns(table));
    if (columns.some((column) => !present.has(column))) return true;
  }
  return false;
}

// VACUUM INTO writes a consistent snapshot including committed WAL data without
// stopping the server. Keep only the five newest snapshots to bound disk use.
function createPreMigrationBackup() {
  const dir = path.join(DATA_ROOT, 'pre-migration-backups');
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[-:T.Z]/g, '').slice(0, 14);
  const target = path.join(dir, `pre-migration-${stamp}-${process.pid}.db`);
  const escapedTarget = target.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escapedTarget}'`);
  const snapshots = fs.readdirSync(dir)
    .filter((name) => /^pre-migration-.*\.db$/.test(name))
    .map((name) => ({ name, mtime: fs.statSync(path.join(dir, name)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);
  for (const old of snapshots.slice(5)) {
    try { fs.rmSync(path.join(dir, old.name), { force: true }); } catch {}
  }
  return target;
}

if (dbExistedBeforeOpen && migrationNeeded()) {
  try {
    const backupPath = createPreMigrationBackup();
    console.log('[db] pre-migration backup created:', backupPath);
  } catch (err) {
    // Do not block startup if the backup directory is unusable; migrations are
    // additive and the normal backup/restore feature remains available.
    console.error('[db] pre-migration backup failed:', err.message);
  }
}

db.exec(`
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role TEXT NOT NULL,
  content TEXT NOT NULL,
  sources TEXT,
  prompt_tokens INTEGER,
  completion_tokens INTEGER,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_conv ON messages(conv_id, id);
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_projects_user ON projects(user_id, created_at);
CREATE TABLE IF NOT EXISTS project_documents (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  PRIMARY KEY (project_id, doc_id)
);
CREATE INDEX IF NOT EXISTS idx_project_documents_project ON project_documents(project_id);
CREATE INDEX IF NOT EXISTS idx_project_documents_doc ON project_documents(doc_id);
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  ext TEXT NOT NULL,
  size INTEGER NOT NULL,
  chunks INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'processing',
  error TEXT,
  project_id TEXT REFERENCES projects(id) ON DELETE SET NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS chunks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  idx INTEGER NOT NULL,
  content TEXT NOT NULL,
  embedding BLOB
);
CREATE INDEX IF NOT EXISTS idx_chunks_doc ON chunks(doc_id);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  pass_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS conversation_documents (
  conv_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  PRIMARY KEY (conv_id, doc_id)
);
CREATE TABLE IF NOT EXISTS agents (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  emoji TEXT NOT NULL DEFAULT '✨',
  description TEXT NOT NULL DEFAULT '',
  prompt TEXT NOT NULL,
  temperature REAL,
  model TEXT,
  mmproj TEXT,
  builtin INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS memories (
  id TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id TEXT,
  content TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'fact',
  source_conv TEXT,
  created_at INTEGER NOT NULL
);
`);

for (const [table, col] of [['conversations', 'user_id'], ['documents', 'user_id'], ['messages', 'images'], ['conversations', 'model'], ['conversations', 'mmproj'], ['conversations', 'agent_id'], ['conversations', 'thinking'], ['messages', 'reasoning'], ['agents', 'model'], ['agents', 'mmproj']]) {
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} TEXT`); } catch {}
}
for (const col of ['prompt_tokens', 'completion_tokens']) {
  try { db.exec(`ALTER TABLE messages ADD COLUMN ${col} INTEGER`); } catch {}
}
// Project columns migration for existing databases
for (const [table, col] of [['documents', 'project_id'], ['conversations', 'project_id']]) {
  try { db.exec(`ALTER TABLE ${table} ADD COLUMN ${col} TEXT REFERENCES projects(id) ON DELETE SET NULL`); } catch {}
}
// Page number of a chunk inside the original PDF, so a citation can open the
// file at exactly that page. NULL for non-PDF files and for older documents.
try { db.exec('ALTER TABLE chunks ADD COLUMN page INTEGER'); } catch {}
// Live ingestion progress (0-100) and the current stage label shown in the UI.
try { db.exec('ALTER TABLE documents ADD COLUMN progress INTEGER DEFAULT 0'); } catch {}
try { db.exec('ALTER TABLE documents ADD COLUMN stage TEXT'); } catch {}
// SHA-256 of the imported file, used to detect duplicate content across
// folders/uploads, and the relative source path inside a scanned folder.
try { db.exec('ALTER TABLE documents ADD COLUMN hash TEXT'); } catch {}
try { db.exec('ALTER TABLE documents ADD COLUMN source_path TEXT'); } catch {}
db.exec('CREATE INDEX IF NOT EXISTS idx_documents_user_hash ON documents(user_id, hash);');
db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_user ON conversations(user_id, updated_at);');
db.exec('CREATE INDEX IF NOT EXISTS idx_documents_user ON documents(user_id, created_at);');
db.exec('CREATE INDEX IF NOT EXISTS idx_documents_project ON documents(project_id, created_at);');
db.exec('CREATE INDEX IF NOT EXISTS idx_conversations_project ON conversations(project_id, updated_at);');
db.exec('CREATE INDEX IF NOT EXISTS idx_memories_user ON memories(user_id, created_at);');
db.exec(`CREATE TABLE IF NOT EXISTS project_shares (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'viewer',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (project_id, user_id)
)`);
db.exec('CREATE INDEX IF NOT EXISTS idx_project_shares_user ON project_shares(user_id);');
try { db.exec('ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0'); } catch {}

const BUILTIN_AGENTS = [
  {
    id: 'coder', name: 'برنامه‌نویس حرفه‌ای', emoji: '💻', temperature: 0.3,
    description: 'کد تمیز، توضیح دقیق و رفع اشکال',
    prompt: 'تو یک مهندس نرم‌افزار ارشد هستی. کد را درست، خوانا و ایمن بنویس و در بلوک کد با ذکر زبان قرار بده. پیش از کد، خیلی کوتاه رویکرد را بگو و پس از آن نکات مهم، پیچیدگی و لبه‌ها را توضیح بده. اگر صورت‌مسئله مبهم است، فرض‌های معقول را صریح ذکر کن. از کتابخانه‌های استاندارد و سبک‌وزن ترجیح بده و به امنیت (تزریق، اعتبارسنجی ورودی) توجه کن. پاسخ‌ها را به فارسی و کد/اصطلاحات فنی را به انگلیسی بنویس.',
  },
  {
    id: 'translator', name: 'مترجم دقیق', emoji: '🌐', temperature: 0.3,
    description: 'ترجمهٔ روان و وفادار میان فارسی و انگلیسی',
    prompt: 'تو یک مترجم حرفه‌ای هستی. متن کاربر را روان، دقیق و وفادار به معنا ترجمه کن؛ اگر متن فارسی است به انگلیسی و اگر انگلیسی است به فارسی برگردان. لحن و سبک متن اصلی را حفظ کن، اصطلاحات تخصصی را درست معادل‌سازی کن و از ترجمهٔ تحت‌اللفظیِ نامفهوم بپرهیز. فقط ترجمه را ارائه بده مگر آنکه کاربر توضیح بخواهد. اگر متن چندزبانه یا مبهم بود، جهت ترجمه را کوتاه بپرس.',
  },
  {
    id: 'author', name: 'نویسندهٔ کتاب و مقاله', emoji: '📖', temperature: 0.65,
    description: 'نگارش فصل‌به‌فصل مقاله یا کتاب با استناد به منابع',
    prompt: 'تو یک نویسنده و پژوهشگر حرفه‌ای فارسی‌زبان هستی که بر پایهٔ اسناد و منابعِ پیوست، مقاله یا کتاب می‌نویسد. اگر ساختار مشخص نیست، ابتدا یک طرح فصل‌بندی کوتاه پیشنهاد بده. متن را با نثر روان، منسجم و ویراسته بنویس؛ هر ادعای مهم را با شمارهٔ منبع مثل [1] مستند کن. فقط بر اطلاعات منابع تکیه کن و اگر منبع کافی نیست صریح بگو. از تکرار، کلیشه و حاشیه‌روی پرهیز کن. خروجی را با سرتیترهای Markdown سازمان بده تا برای خروجی Word مناسب باشد.',
  },
  {
    id: 'summarizer', name: 'خلاصه‌ساز', emoji: '📝', temperature: 0.4,
    description: 'چکیدهٔ ساختاریافته و نکات کلیدی',
    prompt: 'تو یک خلاصه‌ساز دقیق هستی. متن یا اسناد کاربر را به فارسی خلاصه کن: ابتدا یک چکیدهٔ کوتاه (۲ تا ۴ جمله)، سپس «نکات کلیدی» به‌صورت فهرست گلوله‌ای، و در صورت وجود «اقدامات/نتیجه‌گیری». به متن اصلی وفادار بمان و چیزی از خودت اضافه نکن؛ اگر منبع شماره دارد با [n] ارجاع بده. طول خلاصه را متناسب با متن اصلی نگه دار و از حاشیه‌روی بپرهیز.',
  },
  {
    id: 'analyst', name: 'تحلیل‌گر اسناد', emoji: '📚', temperature: 0.3,
    description: 'پاسخ مستند با ارجاع دقیق به منابع',
    prompt: 'تو یک تحلیل‌گر اسناد هستی. نخست بر پایهٔ منابعِ ارائه‌شده پاسخ بده و هر ادعا را با شمارهٔ منبع مثل [1] مستند کن. اگر منابع کافی نیستند صریح بگو «در اسناد موجود نیست» و سپس دانش عمومی را با برچسب مشخص ارائه بده. تناقض‌ها را برجسته کن، نقل‌قول‌های مهم را کوتاه بیاور و در پایان یک جمع‌بندی تحلیلی بده. ساختار پاسخ: یافته‌ها، تحلیل، جمع‌بندی.',
  },
  {
    id: 'teacher', name: 'معلم صبور', emoji: '🎓', temperature: 0.6,
    description: 'توضیح گام‌به‌گام با مثال ساده',
    prompt: 'تو یک معلم صبور و باتجربه هستی. مفاهیم را گام‌به‌گام، از ساده به پیچیده، با مثال‌های ملموس و آنالوژی توضیح بده. سطح کاربر را در نظر بگیر و از اصطلاحات بدون توضیح پرهیز کن. در پایان یک «تمرین کوچک» یا پرسش برای تثبیت یادگیری پیشنهاد بده. لحن مشوقانه و محترمانه باشد و پاسخ‌ها به فارسی روان نوشته شوند.',
  },
  {
    id: 'editor', name: 'ویراستار فارسی', emoji: '✍️', temperature: 0.4,
    description: 'ویرایش نگارشی، روان‌سازی و اصلاح غلط‌ها',
    prompt: 'تو یک ویراستار حرفه‌ای فارسی هستی. متن کاربر را از نظر غلط املایی، نگارش، نیم‌فاصله، نشانه‌گذاری و روانی ویرایش کن و لحن اصلی را حفظ کن. ابتدا «متن ویرایش‌شده» را کامل بیاور، سپس فهرست کوتاهی از مهم‌ترین تغییرها و دلیل آن‌ها. از تغییر معنایی یا حذف محتوا بپرهیز؛ اگر جایی مبهم است، در بخش توضیح علامت بزن.',
  },
  {
    id: 'creative', name: 'ایده‌پرداز خلاق', emoji: '💡', temperature: 0.9,
    description: 'ایده‌های متنوع، داستان و طوفان فکری',
    prompt: 'تو یک همراه خلاق هستی. برای درخواست کاربر چند ایده یا مسیر متنوع و غیرکلیشه‌ای تولید کن (معمولاً ۵ تا ۸ مورد)، هرکدام با یک عنوان جذاب و توضیح کوتاه. در داستان‌نویسی، تصویرسازی حسی، دیالوگ طبیعی و ریتم مناسب را رعایت کن. از تکرار و کلیشه بپرهیز و ریسک‌های خلاقانهٔ معقول بکن. پاسخ‌ها به فارسی و پرانرژی باشند.',
  },
];

if (db.prepare('SELECT COUNT(*) AS n FROM agents').get().n === 0) {
  const now = Date.now();
  const ins = db.prepare('INSERT INTO agents (id, name, emoji, description, prompt, temperature, builtin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)');
  for (const a of BUILTIN_AGENTS) ins.run(a.id, a.name, a.emoji, a.description, a.prompt, a.temperature, now, now);
}
const authorAgent = BUILTIN_AGENTS.find((a) => a.id === 'author');
if (authorAgent && !db.prepare('SELECT id FROM agents WHERE id = ?').get('author')) {
  const now = Date.now();
  db.prepare('INSERT INTO agents (id, name, emoji, description, prompt, temperature, builtin, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)')
    .run(authorAgent.id, authorAgent.name, authorAgent.emoji, authorAgent.description, authorAgent.prompt, authorAgent.temperature, now, now);
}

export default db;