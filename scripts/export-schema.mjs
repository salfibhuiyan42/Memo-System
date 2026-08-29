// Dumps the live SQLite schema (tables + indexes) to docs/schema.sql.
// Usage: node scripts/export-schema.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');
const DATA = process.env.DATA_DIR || path.join(ROOT, 'data');
const DB_PATH = path.join(DATA, 'memo.sqlite');

if (!fs.existsSync(DB_PATH)) {
  console.error('Database not found at', DB_PATH, '— start the server once (it seeds automatically), then re-run.');
  process.exit(1);
}

const db = new DatabaseSync(DB_PATH);
const objects = db.prepare(
  "SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 ELSE 2 END, name"
).all();

const header = `-- Inter-Office Memo Management System
-- SQLite schema (auto-generated from the running database via scripts/export-schema.mjs)
-- The application creates this schema automatically at startup (src/db.js),
-- including lightweight ALTER TABLE migrations for older databases.

`;
const out = header + objects.map((o) => `${o.sql};`).join('\n\n') + '\n';
const dest = path.join(ROOT, 'docs', 'schema.sql');
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.writeFileSync(dest, out);
console.log('Wrote', dest, `(${objects.length} objects)`);
