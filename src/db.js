// Postgres storage. With DATABASE_URL set (e.g. Neon) the app uses that
// database; without it, it runs an embedded Postgres (PGlite) stored in
// DATA_DIR/pgdata, so local runs and tests need no setup.
//
// The API mirrors the old SQLite one, but every call returns a promise:
//   await db.prepare(sql).get(...params)   -> first row or undefined
//   await db.prepare(sql).all(...params)   -> array of rows
//   await db.prepare(sql).run(...params)   -> { changes, lastInsertRowid }
// SQL is written with `?` placeholders; they are numbered for Postgres here.
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');

const DATABASE_URL = (process.env.DATABASE_URL || '').trim();
export const usingExternalDb = Boolean(DATABASE_URL);

// Counts come back as BIGINT and averages as NUMERIC: return plain numbers.
const INT8 = 20;
const NUMERIC = 1700;

let backend;
if (usingExternalDb) {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(INT8, (v) => Number(v));
  pg.types.setTypeParser(NUMERIC, (v) => Number(v));
  const url = new URL(DATABASE_URL);
  url.searchParams.delete('channel_binding'); // not understood by node-postgres
  const local = ['localhost', '127.0.0.1', '::1'].includes(url.hostname);
  const pool = new pg.Pool({
    connectionString: url.toString(),
    ssl: local || url.searchParams.get('sslmode') === 'disable' ? false : { rejectUnauthorized: true },
    max: Number(process.env.PG_POOL_MAX) || 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 15000,
  });
  // An idle connection dropped by the server must not crash the app.
  pool.on('error', (err) => console.error('Postgres pool error:', err.message));
  backend = {
    kind: 'postgres',
    query: (sql, params) => pool.query(sql, params),
    exec: (sql) => pool.query(sql),
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await fn(client);
        await client.query('COMMIT');
        return result;
      } catch (e) {
        try { await client.query('ROLLBACK'); } catch { /* connection already gone */ }
        throw e;
      } finally {
        client.release();
      }
    },
    end: () => pool.end(),
  };
} else {
  const { PGlite } = await import('@electric-sql/pglite');
  const dir = path.join(DATA_DIR, 'pgdata');
  fs.mkdirSync(DATA_DIR, { recursive: true });
  // PGlite runs inside this process, so a lock file left by a server that was
  // killed is always stale. (Don't run two servers on the same DATA_DIR.)
  fs.rmSync(path.join(dir, 'postmaster.pid'), { force: true });
  // Synced folders (e.g. Google Drive on Windows) mark folders read-only, which
  // the embedded Postgres treats as "no write access". Clear that flag.
  if (process.platform === 'win32' && fs.existsSync(dir)) {
    const unlock = (d) => {
      try { fs.chmodSync(d, 0o777); } catch { /* best effort */ }
      for (const e of fs.readdirSync(d, { withFileTypes: true })) if (e.isDirectory()) unlock(path.join(d, e.name));
    };
    unlock(dir);
  }
  const lite = new PGlite(dir, { parsers: { [INT8]: (v) => Number(v), [NUMERIC]: (v) => Number(v) } });
  await lite.waitReady;
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.once(signal, () => { lite.close().finally(() => process.exit(0)); });
  }
  const wrap = (r) => ({ rows: r.rows, rowCount: r.affectedRows ?? r.rows.length });
  backend = {
    kind: 'pglite',
    query: async (sql, params) => wrap(await lite.query(sql, params)),
    exec: (sql) => lite.exec(sql),
    transaction: (fn) => lite.transaction((tx) => fn({ query: async (sql, params) => wrap(await tx.query(sql, params)) })),
    end: () => lite.close(),
  };
}

// Queries inside transaction() run on the transaction's own connection.
const txStore = new AsyncLocalStorage();

function toPg(sql) {
  let n = 0;
  return sql.replace(/\?/g, () => `$${++n}`);
}

async function query(sql, params = []) {
  const runner = txStore.getStore() || backend;
  return runner.query(toPg(sql), params.map((p) => (p === undefined ? null : p)));
}

// Tables whose primary key is not `id`: inserts into them return no id.
const NO_ID_TABLES = new Set(['sessions', 'org_logos', 'attachment_files']);

export const db = {
  prepare(sql) {
    return {
      async get(...params) { return (await query(sql, params)).rows[0]; },
      async all(...params) { return (await query(sql, params)).rows; },
      async run(...params) {
        const insert = sql.trim().match(/^INSERT\s+INTO\s+(\w+)/i);
        if (insert && !NO_ID_TABLES.has(insert[1].toLowerCase()) && !/\bRETURNING\b/i.test(sql)) {
          const r = await query(`${sql} RETURNING id`, params);
          return { changes: r.rowCount, lastInsertRowid: r.rows[0]?.id };
        }
        const r = await query(sql, params);
        return { changes: r.rowCount, lastInsertRowid: undefined };
      },
    };
  },
  exec: (sql) => backend.exec(sql),
  kind: () => backend.kind,
  close: () => backend.end(),
};

export async function transaction(fn) {
  if (txStore.getStore()) return fn(); // already inside one
  return backend.transaction((client) => txStore.run(client, fn));
}

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS organizations (
  id SERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  logo_path TEXT,
  logo_updated_at TEXT,
  contact_email TEXT DEFAULT '',
  contact_phone TEXT DEFAULT '',
  address TEXT DEFAULT '',
  config TEXT NOT NULL DEFAULT '{}',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

-- Logo bytes live in the database so they survive redeploys.
CREATE TABLE IF NOT EXISTS org_logos (
  org_id INTEGER PRIMARY KEY REFERENCES organizations(id) ON DELETE CASCADE,
  mime_type TEXT NOT NULL,
  data BYTEA NOT NULL
);

CREATE TABLE IF NOT EXISTS departments (
  id SERIAL PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS categories (
  id SERIAL PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_templates (
  id SERIAL PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  steps TEXT NOT NULL DEFAULT '[]',
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT,
  role TEXT NOT NULL DEFAULT 'member',
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  job_title TEXT DEFAULT '',
  status TEXT NOT NULL DEFAULT 'active',
  invite_token TEXT,
  reset_token TEXT,
  reset_token_expires TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memos (
  id SERIAL PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  ref_no TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL DEFAULT '',
  priority TEXT NOT NULL DEFAULT 'normal',
  status TEXT NOT NULL DEFAULT 'draft',
  department_id INTEGER REFERENCES departments(id) ON DELETE SET NULL,
  category_id INTEGER REFERENCES categories(id) ON DELETE SET NULL,
  created_by INTEGER NOT NULL REFERENCES users(id),
  round INTEGER NOT NULL DEFAULT 1,
  submitted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS memo_steps (
  id SERIAL PRIMARY KEY,
  memo_id INTEGER NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
  step_order INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id),
  action_type TEXT NOT NULL DEFAULT 'approval',
  status TEXT NOT NULL DEFAULT 'pending',
  note TEXT DEFAULT '',
  acted_by INTEGER,
  acted_at TEXT,
  round INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS memo_versions (
  id SERIAL PRIMARY KEY,
  org_id INTEGER NOT NULL,
  memo_id INTEGER NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT DEFAULT '',
  priority TEXT,
  category_id INTEGER,
  department_id INTEGER,
  steps_snapshot TEXT DEFAULT '[]',
  created_by INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS delegations (
  id SERIAL PRIMARY KEY,
  org_id INTEGER NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  principal_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  delegate_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  reason TEXT DEFAULT '',
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS comments (
  id SERIAL PRIMARY KEY,
  org_id INTEGER NOT NULL,
  memo_id INTEGER NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS attachments (
  id SERIAL PRIMARY KEY,
  org_id INTEGER NOT NULL,
  memo_id INTEGER NOT NULL REFERENCES memos(id) ON DELETE CASCADE,
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL,
  mime_type TEXT DEFAULT 'application/octet-stream',
  size INTEGER NOT NULL DEFAULT 0,
  uploaded_by INTEGER,
  created_at TEXT NOT NULL
);

-- File bytes are kept apart so listing attachments never loads them.
CREATE TABLE IF NOT EXISTS attachment_files (
  attachment_id INTEGER PRIMARY KEY REFERENCES attachments(id) ON DELETE CASCADE,
  data BYTEA NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
  id SERIAL PRIMARY KEY,
  org_id INTEGER NOT NULL,
  memo_id INTEGER REFERENCES memos(id) ON DELETE CASCADE,
  actor_id INTEGER,
  actor_name TEXT NOT NULL DEFAULT 'System',
  action TEXT NOT NULL,
  details TEXT DEFAULT '',
  round INTEGER,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  org_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  memo_id INTEGER,
  type TEXT NOT NULL DEFAULT 'info',
  message TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_memos_org ON memos(org_id, updated_at);
CREATE INDEX IF NOT EXISTS idx_steps_memo ON memo_steps(memo_id, step_order);
CREATE INDEX IF NOT EXISTS idx_steps_user ON memo_steps(user_id);
CREATE INDEX IF NOT EXISTS idx_comments_memo ON comments(memo_id);
CREATE INDEX IF NOT EXISTS idx_events_org ON events(org_id, id);
CREATE INDEX IF NOT EXISTS idx_events_memo ON events(memo_id);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, read);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_delegations ON delegations(org_id, principal_id, status);
CREATE INDEX IF NOT EXISTS idx_attachments_memo ON attachments(memo_id);
CREATE INDEX IF NOT EXISTS idx_versions_memo ON memo_versions(memo_id);
`;

// Every statement is IF NOT EXISTS, so this is safe on each start.
await db.exec(SCHEMA);
