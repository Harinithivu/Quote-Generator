const express  = require('express');
const fetch    = require('node-fetch');
const path     = require('path');
const fs       = require('fs');
const initSqlJs = require('sql.js');

const app  = express();
const PORT = process.env.PORT || 3000;
const DB_PATH = path.join(__dirname, 'quotes.db');

// ── Database ──────────────────────────────────────────────────────────────
let db; // sql.js Database instance

async function initDB() {
  const SQL = await initSqlJs();

  // Load existing DB file if present, otherwise create fresh
  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS quote_history (
      id         INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_id   TEXT,
      content    TEXT NOT NULL,
      author     TEXT NOT NULL,
      tags       TEXT,
      fetched_at TEXT NOT NULL
    )
  `);

  saveDB(); // persist initial schema if new
}

/** Persist the in-memory DB back to disk after every write */
function saveDB() {
  const data = db.export();
  fs.writeFileSync(DB_PATH, Buffer.from(data));
}

// ── Middleware ────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public')));
app.use(express.json());

// ── Routes ────────────────────────────────────────────────────────────────

// GET /api/quote – fetch a random quote and save to history
app.get('/api/quote', async (req, res) => {
  try {
    // ZenQuotes returns an array: [{ q: "...", a: "author", h: "<html>" }]
    const response = await fetch('https://zenquotes.io/api/random');
    if (!response.ok) {
      throw new Error(`ZenQuotes API error: ${response.status}`);
    }
    const [data] = await response.json(); // unwrap the array

    db.run(
      `INSERT INTO quote_history (quote_id, content, author, tags, fetched_at)
       VALUES (?, ?, ?, ?, ?)`,
      [
        null,          // ZenQuotes has no quote ID
        data.q,
        data.a,
        '',            // ZenQuotes has no tags
        new Date().toISOString()
      ]
    );
    saveDB();

    res.json({
      id:      null,
      content: data.q,
      author:  data.a,
      tags:    []
    });
  } catch (err) {
    console.error('Failed to fetch quote:', err.message);
    res.status(500).json({ error: 'Failed to fetch quote. Please try again.' });
  }
});

// GET /api/history – return all saved quotes, newest first
app.get('/api/history', (req, res) => {
  const limit = parseInt(req.query.limit) || 50;
  const stmt  = db.prepare(
    'SELECT * FROM quote_history ORDER BY id DESC LIMIT ?'
  );
  stmt.bind([limit]);
  const rows = [];
  while (stmt.step()) rows.push(stmt.getAsObject());
  stmt.free();

  const history = rows.map(row => ({
    id:        row.id,
    quoteId:   row.quote_id,
    content:   row.content,
    author:    row.author,
    tags:      row.tags ? row.tags.split(',').filter(Boolean) : [],
    fetchedAt: row.fetched_at
  }));

  res.json(history);
});

// DELETE /api/history – clear all history
app.delete('/api/history', (req, res) => {
  db.run('DELETE FROM quote_history');
  saveDB();
  res.json({ message: 'History cleared.' });
});

// DELETE /api/history/:id – delete a single entry
app.delete('/api/history/:id', (req, res) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id)) return res.status(400).json({ error: 'Invalid id.' });

  // Check it exists first
  const check = db.prepare('SELECT id FROM quote_history WHERE id = ?');
  check.bind([id]);
  const found = check.step();
  check.free();

  if (!found) return res.status(404).json({ error: 'Entry not found.' });

  db.run('DELETE FROM quote_history WHERE id = ?', [id]);
  saveDB();
  res.json({ message: 'Entry deleted.' });
});

// ── Start ─────────────────────────────────────────────────────────────────
initDB().then(() => {
  app.listen(PORT, () => {
    console.log(`Quote Generator running at http://localhost:${PORT}`);
  });
}).catch(err => {
  console.error('Failed to initialise database:', err);
  process.exit(1);
});
