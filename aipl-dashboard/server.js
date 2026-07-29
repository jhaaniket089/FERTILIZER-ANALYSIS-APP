// ============================================================
// AIPL Fertilizer Dashboard — backend server
// ------------------------------------------------------------
// Stores data in flat JSON files under ./data. That's enough for
// a small internal team tool. If usage grows a lot, swap the
// readJSON/writeJSON helpers for a real database (SQLite/Postgres)
// without touching the API routes below.
// ============================================================

const express = require('express');
const fs = require('fs');
const path = require('path');

const app = express();
const PORT = process.env.PORT || 3000;

const DATA_DIR = path.join(__dirname, 'data');
const DOCS_FILE = path.join(DATA_DIR, 'documents.json');       // uploaded-PDF sections, shared by everyone
const OVERRIDES_FILE = path.join(DATA_DIR, 'overrides.json');  // rows merged into built-in sections
const META_FILE = path.join(DATA_DIR, 'meta.json');            // misc state, e.g. last live-data refresh

if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
for (const f of [DOCS_FILE, OVERRIDES_FILE]) {
  if (!fs.existsSync(f)) fs.writeFileSync(f, '{}');
}
if (!fs.existsSync(META_FILE)) {
  fs.writeFileSync(META_FILE, JSON.stringify({ lastLiveRefresh: null }, null, 2));
}

function readJSON(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { return {}; }
}
function writeJSON(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

app.use(express.json({ limit: '5mb' }));
app.use(express.static(path.join(__dirname, 'public')));

// ------------------------------------------------------------
// Admin login — TWO named IDs, ONE shared password. Set these in
// Render → Environment tab:
//   ADMIN_IDS = aniket@aaryahan,jb@aaryahan   (comma-separated, no spaces needed)
//   ADMIN_KEY = qwer1234
// If you don't set them, these exact values are used as a default
// (below) so the site works out of the box — but change ADMIN_KEY
// to something only you and jb know once this is live for real.
// ------------------------------------------------------------
const ADMIN_IDS = (process.env.ADMIN_IDS || 'aniket@aaryahan,jb@aaryahan')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const ADMIN_KEY = process.env.ADMIN_KEY || 'qwer1234';

if (!process.env.ADMIN_KEY) {
  console.warn('[WARNING] ADMIN_KEY env var is not set — using the built-in default password. Set ADMIN_KEY in Render → Environment before relying on this for real security.');
}

// Protects write endpoints (upload / delete / merge). Viewing the
// dashboard itself is never gated — every user with the link can see
// all sections. This only checks the password (same one both admin
// IDs share), matching what the frontend sends on every write request.
function requireAdmin(req, res, next) {
  const provided = req.headers['x-admin-key'];
  if (provided && provided === ADMIN_KEY) return next();
  return res.status(401).json({ error: 'Incorrect or missing admin password.' });
}

// Login endpoint for the hidden admin modal. Checks that the ID is one
// of the two allowed IDs AND the password matches. Doesn't issue a
// special token — after a successful login the frontend just remembers
// the password and sends it as x-admin-key on every write request.
app.post('/api/admin-login', (req, res) => {
  const { id, password } = req.body || {};
  const idOk = id && ADMIN_IDS.includes(String(id).trim().toLowerCase());
  const passOk = password === ADMIN_KEY;
  if (idOk && passOk) return res.json({ ok: true });
  return res.status(401).json({ error: 'Incorrect ID or password.' });
});

// ------------------------------------------------------------
// Uploaded documents — each PDF upload becomes its own section,
// visible to every user of the deployed site (not per-browser).
// ------------------------------------------------------------

app.get('/api/documents', (req, res) => {
  res.json(readJSON(DOCS_FILE));
});

app.post('/api/documents', requireAdmin, (req, res) => {
  const { name, rows } = req.body || {};
  if (!name || !Array.isArray(rows) || rows.length === 0) {
    return res.status(400).json({ error: 'name and a non-empty rows[] array are required' });
  }
  const docs = readJSON(DOCS_FILE);
  const id = 'doc_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
  const doc = { id, name: String(name).slice(0, 120), uploadedAt: new Date().toISOString(), rows };
  docs[id] = doc;
  writeJSON(DOCS_FILE, docs);
  res.json(doc);
});

app.delete('/api/documents/:id', requireAdmin, (req, res) => {
  const docs = readJSON(DOCS_FILE);
  if (!docs[req.params.id]) return res.status(404).json({ error: 'not found' });
  delete docs[req.params.id];
  writeJSON(DOCS_FILE, docs);
  res.json({ ok: true });
});

// ------------------------------------------------------------
// Overrides — rows merged into an existing built-in section
// (e.g. adding a fresh price into the DAP section instead of
// creating a whole new section for it).
// ------------------------------------------------------------

app.get('/api/overrides', (req, res) => {
  res.json(readJSON(OVERRIDES_FILE));
});

app.post('/api/overrides', requireAdmin, (req, res) => {
  const { key, latest, prev } = req.body || {};
  if (!key || typeof latest !== 'number' || typeof prev !== 'number') {
    return res.status(400).json({ error: 'key (string), latest (number), prev (number) are required' });
  }
  const overrides = readJSON(OVERRIDES_FILE);
  overrides[key] = { latest, prev };
  writeJSON(OVERRIDES_FILE, overrides);
  res.json({ ok: true });
});

// ------------------------------------------------------------
// Server clock — lets the frontend show a real, live "as of"
// timestamp for the built-in reference sections without needing
// browser storage tricks.
// ------------------------------------------------------------
app.get('/api/now', (req, res) => {
  const meta = readJSON(META_FILE);
  res.json({ now: new Date().toISOString(), lastLiveRefresh: meta.lastLiveRefresh || null });
});

// ------------------------------------------------------------
// PLACEHOLDER: daily live-data refresh hook.
// ------------------------------------------------------------
// There is no free/public API for Argus FMB fertilizer prices —
// it's a paid subscription. This function is intentionally a
// no-op stub so we never invent numbers. Once you have real API
// access to a data source (Argus, Trading Economics, Nasdaq Data
// Link, an internal feed, etc.), replace the body of this
// function with a real fetch() call that updates a sections.json
// file the frontend reads from, and this scheduler will start
// actually refreshing the built-in commodity sections once a day.
async function refreshLiveMarketData() {
  const meta = readJSON(META_FILE);
  meta.lastLiveRefresh = new Date().toISOString();
  writeJSON(META_FILE, meta);
  console.log('[live-data] refresh hook ran (no data source configured yet)');
}

// Run once on boot, then once every 24 hours.
refreshLiveMarketData();
setInterval(refreshLiveMarketData, 24 * 60 * 60 * 1000);

app.listen(PORT, () => {
  console.log(`AIPL Fertilizer Dashboard running at http://localhost:${PORT}`);
  console.log(`Admin IDs allowed: ${ADMIN_IDS.join(', ')}`);
});
