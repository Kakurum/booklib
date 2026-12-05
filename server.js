const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');
const { createClient } = require('@libsql/client');
const path = require('path');
const fs = require('fs');

const app = express();
const crypto = require('crypto');

const APP_USER = process.env.APP_USER || '';
const APP_PASSWORD = process.env.APP_PASSWORD || '';
const AUTH_ENABLED = Boolean(APP_USER && APP_PASSWORD);
const SESSION_SECRET = process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');
const COOKIE_NAME = 'booklib_session';

function parseCookies(req) {
  const header = req.headers.cookie || '';
  return Object.fromEntries(
    header.split(';')
      .map(part => part.trim())
      .filter(Boolean)
      .map(part => {
        const idx = part.indexOf('=');
        return idx === -1 ? [part, ''] : [part.slice(0, idx), decodeURIComponent(part.slice(idx + 1))];
      })
  );
}

function signToken(username) {
  const exp = Date.now() + 1000 * 60 * 60 * 24 * 30; // 30 дней
  const payload = Buffer.from(JSON.stringify({ u: username, exp })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [payload, sig] = token.split('.');
  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.u || !data.exp || Date.now() > data.exp) return null;
    return data.u;
  } catch {
    return null;
  }
}

function requireAuth(req, res, next) {
  if (!AUTH_ENABLED) return next();
  const cookies = parseCookies(req);
  const user = verifyToken(cookies[COOKIE_NAME]);
  if (!user) return res.status(401).json({ error: 'unauthorized' });
  req.user = user;
  next();
}
const PORT = process.env.PORT || 3000;
const dataDir = path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });

// If TURSO_DATABASE_URL / TURSO_AUTH_TOKEN are set, data lives in Turso's
// hosted, persistent SQLite — survives redeploys and restarts. Without them,
// falls back to a local file (fine for trying the app out, but on most free
// hosts that file is NOT guaranteed to persist across redeploys/restarts).
const db = createClient({
  url: process.env.TURSO_DATABASE_URL || `file:${path.join(dataDir, 'library.db')}`,
  authToken: process.env.TURSO_AUTH_TOKEN || undefined
});

async function initDb() {
  await db.execute(`
    CREATE TABLE IF NOT EXISTS books (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      external_id TEXT,
      title TEXT NOT NULL,
      authors TEXT,
      description TEXT,
      cover_url TEXT,
      year TEXT,
      page_count INTEGER,
      categories TEXT,
      status TEXT DEFAULT 'planned',
      rating INTEGER DEFAULT 0,
      notes TEXT DEFAULT '',
      added_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );
  `);
}

app.use(cors());
app.use(express.json({ limit: '8mb' })); // headroom for base64-encoded cover uploads
app.use(express.static(path.join(__dirname, 'public')));
app.get('/api/me', (req, res) => {
  if (!AUTH_ENABLED) return res.json({ authenticated: true, user: APP_USER || 'local' });
  const cookies = parseCookies(req);
  const user = verifyToken(cookies[COOKIE_NAME]);
  if (!user) return res.status(401).json({ authenticated: false });
  res.json({ authenticated: true, user });
});

app.post('/api/login', (req, res) => {
  if (!AUTH_ENABLED) return res.json({ ok: true, user: 'local' });
  const { username, password } = req.body || {};
  const userOk = typeof username === 'string' && username === APP_USER;
  const passOk = typeof password === 'string' && password.length > 0 && APP_PASSWORD.length > 0 &&
    password.length === APP_PASSWORD.length &&
    crypto.timingSafeEqual(Buffer.from(password), Buffer.from(APP_PASSWORD));

  if (!userOk || !passOk) {
    return res.status(401).json({ error: 'Неверный логин или пароль' });
  }

  const token = signToken(APP_USER);
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production' || req.headers['x-forwarded-proto'] === 'https',
    maxAge: 1000 * 60 * 60 * 24 * 30,
    path: '/'
  });
  res.json({ ok: true, user: APP_USER });
});

app.post('/api/logout', (req, res) => {
  res.clearCookie(COOKIE_NAME, { path: '/' });
  res.json({ ok: true });
});

// --- Search external sources by title ---
const GOOGLE_BOOKS_API_KEY = process.env.GOOGLE_BOOKS_API_KEY || '';

function normalizeKey(title, authors) {
  return (title || '').toLowerCase().replace(/[^a-zа-я0-9]/gi, '').slice(0, 40)
    + '|' + (authors || '').toLowerCase().replace(/[^a-zа-я0-9]/gi, '').slice(0, 30);
}

async function searchGoogleBooks(q) {
  const out = [];
  try {
    const keyParam = GOOGLE_BOOKS_API_KEY ? `&key=${GOOGLE_BOOKS_API_KEY}` : '';
    const gUrl = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(q)}&maxResults=40${keyParam}`;
    const gResp = await fetchWithRetry(gUrl);
    if (gResp.ok) {
      const data = await gResp.json();
      for (const item of data.items || []) {
        const v = item.volumeInfo || {};
        out.push({
          external_id: 'gb:' + item.id,
          title: v.title || 'Без названия',
          authors: (v.authors || []).join(', '),
          description: v.description || '',
          cover_url: v.imageLinks ? (v.imageLinks.thumbnail || v.imageLinks.smallThumbnail || '') : '',
          year: (v.publishedDate || '').slice(0, 4),
          page_count: v.pageCount || null,
          categories: (v.categories || []).join(', '),
          source: 'Google Books'
        });
      }
    } else {
      console.error('Google Books HTTP', gResp.status, await gResp.text());
    }
  } catch (e) {
    console.error('Google Books error', e.message);
  }
  return out;
}

// Open Library's API occasionally drops the connection mid-request
// (ECONNRESET) under normal load — not a sign of anything wrong on our end.
// A couple of quick retries with a timeout smooths that over.
async function fetchWithRetry(url, { retries = 2, timeoutMs = 6000 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetch(url, { signal: controller.signal });
      clearTimeout(timer);
      return resp;
    } catch (e) {
      clearTimeout(timer);
      lastErr = e;
      if (attempt < retries) await new Promise(r => setTimeout(r, 300 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function searchOpenLibrary(q) {
  const out = [];
  try {
    const olUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=30&fields=key,title,author_name,first_publish_year,cover_i,subject,number_of_pages_median`;
    const olResp = await fetchWithRetry(olUrl);
    if (olResp.ok) {
      const data = await olResp.json();
      for (const doc of data.docs || []) {
        out.push({
          external_id: 'ol:' + doc.key,
          title: doc.title || 'Без названия',
          authors: (doc.author_name || []).join(', '),
          description: '',
          cover_url: doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-M.jpg` : '',
          year: doc.first_publish_year ? String(doc.first_publish_year) : '',
          page_count: doc.number_of_pages_median || null,
          categories: (doc.subject || []).slice(0, 3).join(', '),
          source: 'Open Library'
        });
      }
    } else {
      console.error('Open Library HTTP', olResp.status);
    }
  } catch (e) {
    console.error('Open Library error (after retries)', e.message);
  }
  return out;
}

// Words too generic to help narrow a search — stripped when trying a
// "keywords only" retry.
const STOPWORDS = new Set([
  'книга', 'книги', 'роман', 'повесть', 'рассказ', 'рассказы', 'сборник',
  'издание', 'том', 'часть', 'серия', 'book', 'novel', 'the', 'a', 'an'
]);

function keywordsOnly(q) {
  return q
    .split(/\s+/)
    .filter(w => w.length > 1 && !STOPWORDS.has(w.toLowerCase()))
    .join(' ');
}

async function runSearch(q) {
  const [googleResults, openLibResults] = await Promise.all([
    searchGoogleBooks(q),
    searchOpenLibrary(q)
  ]);
  const seen = new Map();
  for (const r of [...googleResults, ...openLibResults]) {
    const key = normalizeKey(r.title, r.authors);
    if (!seen.has(key)) seen.set(key, r);
  }
  return Array.from(seen.values());
}
app.use('/api/search', requireAuth);
app.use('/api/books', requireAuth);
app.get('/api/search', async (req, res) => {
  const q = (req.query.q || '').trim();
  if (!q) return res.json([]);

  // 1. Try the query as typed.
  let results = await runSearch(q);

  // 2. If that came up thin, retry with Google Books' "intitle:" operator,
  // which matches the title field specifically rather than any field.
  if (results.length < 5) {
    const intitleResults = await searchGoogleBooks(`intitle:${q}`);
    const seen = new Map(results.map(r => [normalizeKey(r.title, r.authors), r]));
    for (const r of intitleResults) {
      const key = normalizeKey(r.title, r.authors);
      if (!seen.has(key)) seen.set(key, r);
    }
    results = Array.from(seen.values());
  }

  // 3. Still thin, and the query has generic words ("книга", "роман", ...)?
  // Strip them and retry — sometimes that's what's throwing the match off.
  if (results.length < 3) {
    const stripped = keywordsOnly(q);
    if (stripped && stripped.toLowerCase() !== q.toLowerCase()) {
      const strippedResults = await runSearch(stripped);
      const seen = new Map(results.map(r => [normalizeKey(r.title, r.authors), r]));
      for (const r of strippedResults) {
        const key = normalizeKey(r.title, r.authors);
        if (!seen.has(key)) seen.set(key, r);
      }
      results = Array.from(seen.values());
    }
  }

  res.json(results.slice(0, 40));
});

// --- Library CRUD ---
app.get('/api/books', async (req, res) => {
  try {
    const result = await db.execute('SELECT * FROM books ORDER BY added_at DESC');
    res.json(result.rows);
  } catch (e) {
    console.error('DB error (get books)', e.message);
    res.status(500).json({ error: 'database error' });
  }
});

app.post('/api/books', async (req, res) => {
  try {
    const b = req.body;
    const args = {
      external_id: b.external_id || null,
      title: b.title || 'Без названия',
      authors: b.authors || '',
      description: b.description || '',
      cover_url: typeof b.cover_url === 'string' ? b.cover_url.replace(/^http:\/\//i, 'https://') : '',
      year: b.year || '',
      page_count: b.page_count || null,
      categories: b.categories || '',
      status: b.status || 'planned',
      rating: b.rating || 0,
      notes: b.notes || ''
    };
    const insert = await db.execute({
      sql: `INSERT INTO books (external_id, title, authors, description, cover_url, year, page_count, categories, status, rating, notes)
            VALUES (:external_id, :title, :authors, :description, :cover_url, :year, :page_count, :categories, :status, :rating, :notes)`,
      args
    });
    const row = await db.execute({
      sql: 'SELECT * FROM books WHERE id = ?',
      args: [insert.lastInsertRowid]
    });
    res.status(201).json(row.rows[0]);
  } catch (e) {
    console.error('DB error (add book)', e.message);
    res.status(500).json({ error: 'database error' });
  }
});

app.put('/api/books/:id', async (req, res) => {
  try {
    const id = Number(req.params.id);
    const existingResult = await db.execute({ sql: 'SELECT * FROM books WHERE id = ?', args: [id] });
    const existing = existingResult.rows[0];
    if (!existing) return res.status(404).json({ error: 'not found' });

    const rawCover = req.body.cover_url !== undefined ? req.body.cover_url : existing.cover_url;
    const cover_url = typeof rawCover === 'string'
      ? rawCover.replace(/^http:\/\//i, 'https://')
      : '';

    const args = {
      id,
      title: req.body.title !== undefined && req.body.title !== '' ? req.body.title : existing.title,
      authors: req.body.authors !== undefined ? req.body.authors : existing.authors,
      description: req.body.description !== undefined ? req.body.description : existing.description,
      cover_url,
      year: req.body.year !== undefined ? String(req.body.year) : existing.year,
      page_count: req.body.page_count !== undefined ? req.body.page_count : existing.page_count,
      categories: req.body.categories !== undefined ? req.body.categories : existing.categories,
      status: req.body.status !== undefined ? req.body.status : existing.status,
      rating: req.body.rating !== undefined ? Number(req.body.rating) || 0 : existing.rating,
      notes: req.body.notes !== undefined ? req.body.notes : existing.notes
    };

    await db.execute({
      sql: `UPDATE books SET title=:title, authors=:authors, description=:description, cover_url=:cover_url,
              year=:year, page_count=:page_count, categories=:categories, status=:status, rating=:rating,
              notes=:notes, updated_at=datetime('now')
            WHERE id=:id`,
      args
    });

    const row = await db.execute({ sql: 'SELECT * FROM books WHERE id = ?', args: [id] });
    res.json(row.rows[0]);
  } catch (e) {
    console.error('DB error (update book)', e);
    res.status(500).json({ error: 'database error', details: e.message });
  }
});

app.delete('/api/books/:id', async (req, res) => {
  try {
    await db.execute({ sql: 'DELETE FROM books WHERE id = ?', args: [req.params.id] });
    res.status(204).end();
  } catch (e) {
    console.error('DB error (delete book)', e.message);
    res.status(500).json({ error: 'database error' });
  }
});

initDb()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`BookLib server running on http://localhost:${PORT}`);
    });
  })
  .catch(err => {
    console.error('Failed to initialize database:', err.message);
    process.exit(1);
  });
