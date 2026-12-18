'use strict';
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const Database = require('better-sqlite3');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

const db = new Database(path.join(DATA_DIR, 'spots.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS spots (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  type TEXT NOT NULL DEFAULT 'other',
  risk TEXT NOT NULL DEFAULT 'low',
  best_time TEXT NOT NULL DEFAULT 'anytime',
  time_note TEXT NOT NULL DEFAULT '',
  notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS photos (
  id TEXT PRIMARY KEY,
  spot_id TEXT NOT NULL REFERENCES spots(id) ON DELETE CASCADE,
  file TEXT NOT NULL,
  thumb TEXT NOT NULL,
  position INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS photos_spot ON photos(spot_id);
`);

const TYPES = ['wall', 'bridge', 'rooftop', 'abandoned', 'tunnel', 'alley', 'legal', 'other'];
const RISKS = ['low', 'medium', 'high'];
const TIMES = ['anytime', 'morning', 'afternoon', 'evening', 'night'];

const newId = () => crypto.randomBytes(9).toString('base64url');

function photoJson(p) {
  return { id: p.id, url: '/uploads/' + p.file, thumb: '/uploads/' + p.thumb };
}
function spotJson(s) {
  const photos = db.prepare('SELECT * FROM photos WHERE spot_id = ? ORDER BY position, created_at').all(s.id);
  return {
    id: s.id, name: s.name, lat: s.lat, lng: s.lng, type: s.type, risk: s.risk,
    bestTime: s.best_time, timeNote: s.time_note, notes: s.notes,
    createdAt: s.created_at, updatedAt: s.updated_at, photos: photos.map(photoJson),
  };
}

// Validate and normalise a spot payload. `partial` allows missing fields (for updates).
function cleanSpot(body, existing) {
  const b = body || {};
  const base = existing || {};
  const str = (v, max) => String(v ?? '').trim().slice(0, max);
  const out = {
    name: b.name !== undefined ? str(b.name, 120) : base.name,
    lat: b.lat !== undefined ? Number(b.lat) : base.lat,
    lng: b.lng !== undefined ? Number(b.lng) : base.lng,
    type: b.type !== undefined ? b.type : base.type ?? 'other',
    risk: b.risk !== undefined ? b.risk : base.risk ?? 'low',
    best_time: b.bestTime !== undefined ? b.bestTime : base.best_time ?? 'anytime',
    time_note: b.timeNote !== undefined ? str(b.timeNote, 80) : base.time_note ?? '',
    notes: b.notes !== undefined ? str(b.notes, 5000) : base.notes ?? '',
  };
  if (!out.name) out.name = 'Untitled spot';
  if (!Number.isFinite(out.lat) || out.lat < -90 || out.lat > 90) throw httpError(400, 'Invalid latitude');
  if (!Number.isFinite(out.lng) || out.lng < -180 || out.lng > 180) throw httpError(400, 'Invalid longitude');
  if (!TYPES.includes(out.type)) throw httpError(400, 'Invalid spot type');
  if (!RISKS.includes(out.risk)) throw httpError(400, 'Invalid risk level');
  if (!TIMES.includes(out.best_time)) throw httpError(400, 'Invalid best time');
  return out;
}
function httpError(status, message) { const e = new Error(message); e.status = status; return e; }

function removeFiles(rows) {
  for (const r of rows) for (const f of [r.file, r.thumb]) {
    fs.rm(path.join(UPLOAD_DIR, f), { force: true }, () => {});
  }
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

app.get('/api/spots', (req, res) => {
  const rows = db.prepare('SELECT * FROM spots ORDER BY created_at DESC').all();
  res.json(rows.map(spotJson));
});

app.get('/api/spots/:id', (req, res) => {
  const row = db.prepare('SELECT * FROM spots WHERE id = ?').get(req.params.id);
  if (!row) return res.status(404).json({ error: 'Not found' });
  res.json(spotJson(row));
});

app.post('/api/spots', (req, res) => {
  const s = cleanSpot(req.body);
  const id = newId();
  const now = Date.now();
  db.prepare(`INSERT INTO spots (id,name,lat,lng,type,risk,best_time,time_note,notes,created_at,updated_at)
    VALUES (@id,@name,@lat,@lng,@type,@risk,@best_time,@time_note,@notes,@now,@now)`).run({ ...s, id, now });
  res.status(201).json(spotJson(db.prepare('SELECT * FROM spots WHERE id = ?').get(id)));
});

app.put('/api/spots/:id', (req, res) => {
  const existing = db.prepare('SELECT * FROM spots WHERE id = ?').get(req.params.id);
  if (!existing) return res.status(404).json({ error: 'Not found' });
  const s = cleanSpot(req.body, existing);
  db.prepare(`UPDATE spots SET name=@name,lat=@lat,lng=@lng,type=@type,risk=@risk,best_time=@best_time,
    time_note=@time_note,notes=@notes,updated_at=@now WHERE id=@id`).run({ ...s, id: existing.id, now: Date.now() });
  res.json(spotJson(db.prepare('SELECT * FROM spots WHERE id = ?').get(existing.id)));
});

app.delete('/api/spots/:id', (req, res) => {
  const photos = db.prepare('SELECT * FROM photos WHERE spot_id = ?').all(req.params.id);
  const info = db.prepare('DELETE FROM spots WHERE id = ?').run(req.params.id);
  if (!info.changes) return res.status(404).json({ error: 'Not found' });
  removeFiles(photos);
  res.status(204).end();
});

const IMAGE_EXT = { 'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif', 'image/heic': '.heic', 'image/heif': '.heif' };
const upload = multer({
  storage: multer.diskStorage({
    destination: UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, newId() + (IMAGE_EXT[file.mimetype] || '.img')),
  }),
  limits: { fileSize: 25 * 1024 * 1024, files: 40 },
  fileFilter: (req, file, cb) => cb(null, file.mimetype.startsWith('image/')),
});

// Accepts `photos` (full size) and optional `thumbs` (same order). Without a thumb, the full image is reused.
app.post('/api/spots/:id/photos', upload.fields([{ name: 'photos', maxCount: 20 }, { name: 'thumbs', maxCount: 20 }]), (req, res) => {
  const files = (req.files && req.files.photos) || [];
  const thumbs = (req.files && req.files.thumbs) || [];
  const spot = db.prepare('SELECT * FROM spots WHERE id = ?').get(req.params.id);
  if (!spot) {
    removeFiles([...files, ...thumbs].map(f => ({ file: f.filename, thumb: f.filename })));
    return res.status(404).json({ error: 'Not found' });
  }
  if (!files.length) return res.status(400).json({ error: 'No images received' });
  let pos = db.prepare('SELECT COALESCE(MAX(position), -1) AS m FROM photos WHERE spot_id = ?').get(spot.id).m;
  const insert = db.prepare('INSERT INTO photos (id,spot_id,file,thumb,position,created_at) VALUES (?,?,?,?,?,?)');
  const now = Date.now();
  db.transaction(() => {
    files.forEach((f, i) => {
      const t = thumbs[i] ? thumbs[i].filename : f.filename;
      insert.run(newId(), spot.id, f.filename, t, ++pos, now);
    });
  })();
  // Thumbs beyond the number of photos are orphans: delete them.
  thumbs.slice(files.length).forEach(t => fs.rm(t.path, { force: true }, () => {}));
  db.prepare('UPDATE spots SET updated_at = ? WHERE id = ?').run(now, spot.id);
  res.status(201).json(spotJson(db.prepare('SELECT * FROM spots WHERE id = ?').get(spot.id)));
});

app.delete('/api/photos/:id', (req, res) => {
  const photo = db.prepare('SELECT * FROM photos WHERE id = ?').get(req.params.id);
  if (!photo) return res.status(404).json({ error: 'Not found' });
  db.prepare('DELETE FROM photos WHERE id = ?').run(photo.id);
  removeFiles([photo]);
  res.status(204).end();
});

app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '365d', immutable: true }));
app.use('/vendor/leaflet', express.static(path.join(__dirname, 'node_modules/leaflet/dist'), { maxAge: '7d' }));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, p) => {
    if (p.endsWith('sw.js') || p.endsWith('.html') || p.endsWith('manifest.json')) res.setHeader('Cache-Control', 'no-cache');
  },
}));

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found' }));
app.use((err, req, res, next) => {
  const status = err.status || (err instanceof multer.MulterError ? 400 : 500);
  if (status >= 500) console.error(err);
  res.status(status).json({ error: err.message || 'Server error' });
});

app.listen(PORT, HOST, () => console.log(`Spotbook running on http://${HOST}:${PORT} (data: ${DATA_DIR})`));
