import express from 'express';
import compression from 'compression';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { attachUser } from './src/auth.js';
import { apiRouter } from './src/routes/index.js';
import { asyncSafe } from './src/routes/router.js';
import { db } from './src/db.js';
import { seedIfEmpty } from './src/seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

await seedIfEmpty();
console.log(`Database: ${db.kind() === 'postgres' ? 'Postgres (DATABASE_URL)' : 'embedded PGlite in DATA_DIR'}`);

const app = express();
app.disable('x-powered-by');
// Brotli or gzip for pages, scripts, styles and API replies (whichever the browser accepts).
app.use(compression());
app.use(express.json({ limit: '2mb' }));
// Only API calls need the signed-in user; static files skip the database.
app.use('/api', asyncSafe(attachUser), apiRouter);

app.use(express.static(PUBLIC_DIR, { index: 'index.html', etag: true, lastModified: true, setHeaders(res, p) { res.setHeader('Cache-Control', 'no-cache'); } }));

// SPA fallback: any non-API GET serves the app shell
app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) return res.status(404).json({ error: 'API endpoint not found' });
  res.setHeader('Cache-Control', 'no-cache');
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// eslint-disable-next-line no-unused-vars
app.use((err, _req, res, _next) => {
  const status = err.status || (err.code === 'LIMIT_FILE_SIZE' ? 400 : err.code === 'ER_DUP_UNIQUE' ? 409 : 500);
  if (status >= 500) console.error(err);
  const message = err.code === 'LIMIT_FILE_SIZE' ? 'File too large (max 10 MB)' : err.message || 'Server error';
  res.status(status).json({ error: message });
});

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
app.listen(PORT, HOST, () => {
  console.log(`Inter-Office Memo Management System running at http://localhost:${PORT}`);
});
