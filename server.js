const express = require('express');
const cors = require('cors');
const fetch = require('node-fetch');
const Database = require('better-sqlite3');
const path = require('path');
const fs = require('fs');

const app = express();
const PORT = process.env.PORT || 3000;
const dataDir = path.join(__dirname, 'data');
fs.mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, 'library.db'));

db.exec(`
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

app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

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
    const gResp = await fetch(gUrl);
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

async function searchOpenLibrary(q) {
  const out = [];
  try {
    const olUrl = `https://openlibrary.org/search.json?q=${encodeURIComponent(q)}&limit=30&fields=key,title,author_name,first_publish_year,cover_i,subject,number_of_pages_median`;
    const olResp = await fetch(olUrl);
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
    console.error('Open Library error', e.message);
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
app.get('/api/books', (req, res) => {
  const rows = db.prepare('SELECT * FROM books ORDER BY added_at DESC').all();
  res.json(rows);
});

app.post('/api/books', (req, res) => {
  const b = req.body;
  const stmt = db.prepare(`
    INSERT INTO books (external_id, title, authors, description, cover_url, year, page_count, categories, status, rating, notes)
    VALUES (@external_id, @title, @authors, @description, @cover_url, @year, @page_count, @categories, @status, @rating, @notes)
  `);
  const info = stmt.run({
    external_id: b.external_id || null,
    title: b.title || 'Без названия',
    authors: b.authors || '',
    description: b.description || '',
    cover_url: b.cover_url || '',
    year: b.year || '',
    page_count: b.page_count || null,
    categories: b.categories || '',
    status: b.status || 'planned',
    rating: b.rating || 0,
    notes: b.notes || ''
  });
  const row = db.prepare('SELECT * FROM books WHERE id = ?').get(info.lastInsertRowid);
  res.status(201).json(row);
});

app.put('/api/books/:id', (req, res) => {
  const id = req.params.id;
  const existing = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
  if (!existing) return res.status(404).json({ error: 'not found' });
  const b = { ...existing, ...req.body };
  db.prepare(`
    UPDATE books SET title=@title, authors=@authors, description=@description, cover_url=@cover_url,
      year=@year, page_count=@page_count, categories=@categories, status=@status, rating=@rating,
      notes=@notes, updated_at=datetime('now')
    WHERE id=@id
  `).run({ ...b, id });
  const row = db.prepare('SELECT * FROM books WHERE id = ?').get(id);
  res.json(row);
});

app.delete('/api/books/:id', (req, res) => {
  db.prepare('DELETE FROM books WHERE id = ?').run(req.params.id);
  res.status(204).end();
});

app.listen(PORT, () => {
  console.log(`BookLib server running on http://localhost:${PORT}`);
});
