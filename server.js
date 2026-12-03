require('dotenv').config();
process.env.TZ = process.env.TZ || 'America/Bogota';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const { DatabaseSync } = require('node:sqlite');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cookieParser = require('cookie-parser');

const PORT = process.env.PORT || 3000;
const PROD = process.env.NODE_ENV === 'production';
let SECRET = process.env.JWT_SECRET;
if (!SECRET) {
  SECRET = crypto.randomBytes(32).toString('hex');
  console.warn('AVISO: define JWT_SECRET en .env; las sesiones se cerrarán al reiniciar.');
}
const AREAS = ['Paños', 'Líquidos'];
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'produccion.db'));
db.exec('PRAGMA journal_mode = WAL');
db.exec(`
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL, name TEXT NOT NULL, password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'worker', active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS processes(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  area TEXT NOT NULL, name TEXT NOT NULL, unit TEXT NOT NULL, active INTEGER NOT NULL DEFAULT 1);
CREATE TABLE IF NOT EXISTS records(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id),
  area TEXT NOT NULL, process TEXT NOT NULL, unit TEXT NOT NULL,
  start_ts INTEGER NOT NULL, end_ts INTEGER, quantity REAL, minutes INTEGER, note TEXT);
CREATE INDEX IF NOT EXISTS idx_rec_user ON records(user_id, start_ts);
CREATE INDEX IF NOT EXISTS idx_rec_start ON records(start_ts);
`);

if (!db.prepare('SELECT 1 FROM users LIMIT 1').get()) {
  const u = (process.env.ADMIN_USER || '').trim().toLowerCase();
  const p = process.env.ADMIN_PASSWORD || '';
  if (!u || p.length < 6)
    throw new Error('Configura ADMIN_USER y ADMIN_PASSWORD (mínimo 6 caracteres) en .env antes de crear el administrador inicial.');
  db.prepare('INSERT INTO users(username,name,password_hash,role) VALUES(?,?,?,?)')
    .run(u, 'Administrador', bcrypt.hashSync(p, 10), 'admin');
  console.log(`Administrador inicial creado: usuario "${u}". Cambia la contraseña al entrar.`);
}
if (!db.prepare('SELECT 1 FROM processes LIMIT 1').get()) {
  const ins = db.prepare('INSERT INTO processes(area,name,unit) VALUES(?,?,?)');
  [['Paños', 'Sublimación de paños', 'paños'], ['Paños', 'Marcación de paños', 'paños'],
   ['Paños', 'Conteo de paños por cajas', 'cajas'], ['Paños', 'Empaque', 'cajas'],
   ['Líquidos', 'Envasado', 'frascos'], ['Líquidos', 'Etiquetado', 'frascos'],
   ['Líquidos', 'Tapado y sellado', 'frascos'], ['Líquidos', 'Preparación de líquido', 'litros'],
   ['Líquidos', 'Empaque', 'cajas']].forEach(r => ins.run(...r));
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(express.json({ limit: '100kb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, 'public')));

// --- helpers ---
const attempts = new Map();
const LOGIN_LOCKOUT_MS = 10 * 1000;
function limited(ip) {
  const a = attempts.get(ip);
  return a && a.n >= 10 && Date.now() - a.t < LOGIN_LOCKOUT_MS;
}
function note(ip, ok) {
  if (ok) return attempts.delete(ip);
  const a = attempts.get(ip);
  if (!a || Date.now() - a.t > LOGIN_LOCKOUT_MS) attempts.set(ip, { n: 1, t: Date.now() });
  else a.n++;
}
const str = (v, max = 80) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const num = v => (v === '' || v === null || v === undefined ? NaN : Number(v));
const pad = n => String(n).padStart(2, '0');
const dt = t => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const mins = (s, e) => Math.max(1, Math.round((e - s) / 60000));

function auth(req, res, next) {
  try {
    const { id } = jwt.verify(req.cookies.token || '', SECRET);
    const u = db.prepare('SELECT id,username,name,role FROM users WHERE id=? AND active=1').get(id);
    if (!u) throw new Error();
    req.user = u;
    next();
  } catch { res.status(401).json({ error: 'No autenticado' }); }
}
const adminOnly = (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Solo administradores' });

// --- sesión ---
app.post('/api/login', (req, res) => {
  const ip = req.ip;
  if (limited(ip)) return res.status(429).json({ error: 'Demasiados intentos. Espera 10 segundos.' });
  const u = db.prepare('SELECT * FROM users WHERE username=? AND active=1').get(str(req.body.username, 40).toLowerCase());
  const ok = u && bcrypt.compareSync(str(req.body.password, 200), u.password_hash);
  note(ip, !!ok);
  if (!ok) return res.status(401).json({ error: 'Usuario o contraseña incorrectos' });
  const token = jwt.sign({ id: u.id }, SECRET, { expiresIn: '12h' });
  res.cookie('token', token, { httpOnly: true, sameSite: 'lax', secure: PROD, maxAge: 12 * 3600 * 1000 });
  res.json({ id: u.id, name: u.name, username: u.username, role: u.role });
});
app.post('/api/logout', (req, res) => { res.clearCookie('token'); res.json({ ok: true }); });
app.get('/api/me', auth, (req, res) => res.json(req.user));
app.post('/api/password', auth, (req, res) => {
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(req.user.id);
  const np = str(req.body.new, 200);
  if (!bcrypt.compareSync(str(req.body.current, 200), u.password_hash)) return res.status(400).json({ error: 'La contraseña actual no es correcta' });
  if (np.length < 6) return res.status(400).json({ error: 'La nueva contraseña debe tener mínimo 6 caracteres' });
  db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(np, 10), u.id);
  res.json({ ok: true });
});

// --- trabajadores ---
app.get('/api/processes', auth, (req, res) =>
  res.json(db.prepare('SELECT id,area,name,unit FROM processes WHERE active=1 ORDER BY area,name').all()));

app.post('/api/records/start', auth, (req, res) => {
  const p = db.prepare('SELECT * FROM processes WHERE id=? AND active=1').get(num(req.body.process_id));
  if (!p) return res.status(400).json({ error: 'Proceso no válido' });
  const r = db.prepare('INSERT INTO records(user_id,area,process,unit,start_ts) VALUES(?,?,?,?,?)')
    .run(req.user.id, p.area, p.name, p.unit, Date.now());
  res.json({ id: r.lastInsertRowid });
});
app.post('/api/records/:id/finish', auth, (req, res) => {
  const q = num(req.body.quantity);
  if (!(q >= 0)) return res.status(400).json({ error: 'Cantidad no válida' });
  const r = db.prepare('SELECT * FROM records WHERE id=? AND user_id=? AND end_ts IS NULL').get(num(req.params.id), req.user.id);
  if (!r) return res.status(404).json({ error: 'Trabajo no encontrado o ya terminado' });
  const now = Date.now();
  db.prepare('UPDATE records SET end_ts=?, quantity=?, minutes=?, note=? WHERE id=?')
    .run(now, q, mins(r.start_ts, now), str(req.body.note, 300) || null, r.id);
  res.json({ ok: true });
});
app.get('/api/records/mine', auth, (req, res) =>
  res.json(db.prepare('SELECT * FROM records WHERE user_id=? ORDER BY start_ts DESC LIMIT 100').all(req.user.id)));

// --- administrador ---
const range = req => {
  const from = num(req.query.from), to = num(req.query.to);
  return [isNaN(from) ? 0 : from, isNaN(to) ? 9e15 : to];
};
const listRecords = (from, to) => db.prepare(
  `SELECT r.*, u.name AS user_name FROM records r JOIN users u ON u.id=r.user_id
   WHERE r.start_ts BETWEEN ? AND ? ORDER BY r.start_ts DESC LIMIT 5000`).all(from, to);

app.get('/api/admin/records', auth, adminOnly, (req, res) => res.json(listRecords(...range(req))));
app.patch('/api/admin/records/:id', auth, adminOnly, (req, res) => {
  const r = db.prepare('SELECT * FROM records WHERE id=?').get(num(req.params.id));
  if (!r) return res.status(404).json({ error: 'No existe' });
  const start = isNaN(num(req.body.start_ts)) ? r.start_ts : num(req.body.start_ts);
  const end = req.body.end_ts === null ? null : isNaN(num(req.body.end_ts)) ? r.end_ts : num(req.body.end_ts);
  const q = req.body.quantity === null ? null : isNaN(num(req.body.quantity)) ? r.quantity : num(req.body.quantity);
  if (end !== null && end <= start) return res.status(400).json({ error: 'El fin debe ser posterior al inicio' });
  db.prepare('UPDATE records SET start_ts=?, end_ts=?, quantity=?, minutes=? WHERE id=?')
    .run(start, end, q, end === null ? null : mins(start, end), r.id);
  res.json({ ok: true });
});
app.delete('/api/admin/records/:id', auth, adminOnly, (req, res) => {
  db.prepare('DELETE FROM records WHERE id=?').run(num(req.params.id));
  res.json({ ok: true });
});

app.get('/api/admin/processes', auth, adminOnly, (req, res) =>
  res.json(db.prepare('SELECT id,area,name,unit FROM processes WHERE active=1 ORDER BY area,name').all()));
app.post('/api/admin/processes', auth, adminOnly, (req, res) => {
  const area = str(req.body.area), name = str(req.body.name), unit = str(req.body.unit, 30) || 'unidades';
  if (!AREAS.includes(area) || !name) return res.status(400).json({ error: 'Área o nombre no válidos' });
  db.prepare('INSERT INTO processes(area,name,unit) VALUES(?,?,?)').run(area, name, unit);
  res.json({ ok: true });
});
app.delete('/api/admin/processes/:id', auth, adminOnly, (req, res) => {
  db.prepare('UPDATE processes SET active=0 WHERE id=?').run(num(req.params.id));
  res.json({ ok: true });
});

app.get('/api/admin/users', auth, adminOnly, (req, res) =>
  res.json(db.prepare('SELECT id,username,name,role,active FROM users ORDER BY name').all()));
app.post('/api/admin/users', auth, adminOnly, (req, res) => {
  const username = str(req.body.username, 32).toLowerCase(), name = str(req.body.name), pw = str(req.body.password, 200);
  const role = req.body.role === 'admin' ? 'admin' : 'worker';
  if (!/^[a-z0-9._-]{3,32}$/.test(username)) return res.status(400).json({ error: 'Usuario: 3 a 32 caracteres (letras, números, . _ -)' });
  if (!name || pw.length < 6) return res.status(400).json({ error: 'Falta el nombre o la contraseña (mínimo 6 caracteres)' });
  if (db.prepare('SELECT 1 FROM users WHERE username=?').get(username)) return res.status(409).json({ error: 'Ese usuario ya existe' });
  db.prepare('INSERT INTO users(username,name,password_hash,role) VALUES(?,?,?,?)').run(username, name, bcrypt.hashSync(pw, 10), role);
  res.json({ ok: true });
});
app.patch('/api/admin/users/:id', auth, adminOnly, (req, res) => {
  const id = num(req.params.id);
  const u = db.prepare('SELECT * FROM users WHERE id=?').get(id);
  if (!u) return res.status(404).json({ error: 'No existe' });
  if (id === req.user.id && (req.body.active === false || req.body.role === 'worker'))
    return res.status(400).json({ error: 'No puedes desactivarte ni quitarte el rol de administrador' });
  if (typeof req.body.password === 'string') {
    if (req.body.password.length < 6) return res.status(400).json({ error: 'Contraseña de mínimo 6 caracteres' });
    db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(bcrypt.hashSync(req.body.password, 10), id);
  }
  if (typeof req.body.active === 'boolean') db.prepare('UPDATE users SET active=? WHERE id=?').run(req.body.active ? 1 : 0, id);
  if (req.body.role === 'admin' || req.body.role === 'worker') db.prepare('UPDATE users SET role=? WHERE id=?').run(req.body.role, id);
  if (str(req.body.name)) db.prepare('UPDATE users SET name=? WHERE id=?').run(str(req.body.name), id);
  res.json({ ok: true });
});
app.delete('/api/admin/users/:id', auth, adminOnly, (req, res) => {
  const id = num(req.params.id);
  const u = db.prepare('SELECT id FROM users WHERE id=?').get(id);
  if (!u) return res.status(404).json({ error: 'No existe' });
  if (id === req.user.id) return res.status(400).json({ error: 'No puedes eliminar tu propio usuario' });
  db.prepare('UPDATE users SET active=0 WHERE id=?').run(id);
  res.json({ ok: true });
});

app.get('/api/admin/export.csv', auth, adminOnly, (req, res) => {
  const q = v => '"' + String(v ?? '').replace(/"/g, '""') + '"';
  const rows = [['Empleado', 'Área', 'Proceso', 'Cantidad', 'Unidad', 'Inicio', 'Fin', 'Minutos']]
    .concat(listRecords(...range(req)).filter(r => r.end_ts)
      .map(r => [r.user_name, r.area, r.process, r.quantity, r.unit, dt(r.start_ts), dt(r.end_ts), r.minutes]));
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="registros-produccion.csv"' });
  res.send('\ufeff' + rows.map(r => r.map(q).join(',')).join('\n'));
});

const AI_PROVIDER_CONFIGS = {
  anthropic: { key: 'ANTHROPIC_API_KEY', modelKey: 'ANTHROPIC_MODEL', model: 'claude-sonnet-5-5', type: 'anthropic' },
  groq: { key: 'GROQ_API_KEY', modelKey: 'GROQ_MODEL', model: 'llama-3.3-70b-versatile', url: 'https://api.groq.com/openai/v1/chat/completions', type: 'openai' },
  gemini: { key: 'GEMINI_API_KEY', modelKey: 'GEMINI_MODEL', model: 'gemini-2.5-flash', type: 'gemini' },
  mistral: { key: 'MISTRAL_API_KEY', modelKey: 'MISTRAL_MODEL', model: 'mistral-small-latest', url: 'https://api.mistral.ai/v1/chat/completions', type: 'openai' },
  openrouter: { key: 'OPENROUTER_API_KEY', modelKey: 'OPENROUTER_MODEL', model: 'openrouter/auto', url: 'https://openrouter.ai/api/v1/chat/completions', type: 'openai' },
  cloudflare: { key: 'CLOUDFLARE_API_TOKEN', accountKey: 'CLOUDFLARE_ACCOUNT_ID', modelKey: 'CLOUDFLARE_MODEL', model: '@cf/meta/llama-3.3-70b-instruct-fp8-fast', type: 'cloudflare' },
  zhipu: { key: 'ZHIPU_API_KEY', modelKey: 'ZHIPU_MODEL', model: 'glm-4-flash', url: 'https://open.bigmodel.cn/api/paas/v4/chat/completions', type: 'openai' },
  huggingface: { key: 'HUGGINGFACE_API_KEY', modelKey: 'HUGGINGFACE_MODEL', model: 'meta-llama/Llama-3.1-8B-Instruct', url: 'https://router.huggingface.co/v1/chat/completions', type: 'openai' }
};
const UNSUPPORTED_AI_PROVIDER_KEYS = {
  kilo: 'KILO_API_KEY',
  agnes: 'AGNES_API_KEY',
  aion: 'AION_API_KEY',
  airforce: 'AIRFORCE_API_KEY',
  anyapi: 'ANYAPI_API_KEY'
};
function selectAiProvider(env = process.env) {
  const preferred = (env.AI_PROVIDERS || '').split(',').map(p => p.trim().toLowerCase()).filter(Boolean);
  const order = [...new Set([...preferred, ...Object.keys(AI_PROVIDER_CONFIGS)])];
  for (const name of order) {
    const config = AI_PROVIDER_CONFIGS[name];
    if (config && env[config.key] && (!config.accountKey || env[config.accountKey]))
      return { name, ...config, keyValue: env[config.key], model: env[config.modelKey] || config.model,
        accountId: config.accountKey ? env[config.accountKey] : null };
  }
  return null;
}

app.post('/api/admin/ai', auth, adminOnly, async (req, res) => {
  const provider = selectAiProvider();
  if (!provider) {
    const preferred = (process.env.AI_PROVIDERS || '').split(',').map(p => p.trim().toLowerCase());
    const unsupported = preferred.find(name => UNSUPPORTED_AI_PROVIDER_KEYS[name] && process.env[UNSUPPORTED_AI_PROVIDER_KEYS[name]]);
    if (unsupported) return res.status(503).json({ error: `La clave de ${unsupported} está configurada, pero ese proveedor aún no está integrado.` });
    return res.status(503).json({ error: 'No se encontró una clave de IA compatible. Configura una variable como GROQ_API_KEY, GEMINI_API_KEY, MISTRAL_API_KEY, OPENROUTER_API_KEY o ANTHROPIC_API_KEY en .env y reinicia el servidor.' });
  }
  const redactProviderKey = value => String(value || '').split(provider.keyValue).join('[oculta]');
  const rows = listRecords(...range(req)).filter(r => r.end_ts).slice(0, 400)
    .map(r => [dt(r.start_ts), r.user_name, r.area, r.process, r.quantity, r.unit, r.minutes]);
  if (!rows.length) return res.status(400).json({ error: 'No hay registros terminados en ese rango.' });
  const prompt = 'Eres analista de producción de una empresa de cuidado visual (líquidos limpiadores de lentes y paños de microfibra). ' +
    'Analiza en español estos registros [inicio, empleado, área, proceso, cantidad, unidad, minutos]: ' +
    '1) resumen, 2) productividad (unidades por hora) por proceso y por empleado, 3) anomalías o datos dudosos, ' +
    '4) tres recomendaciones concretas. Sé breve y usa solo los datos dados.\nDatos: ' + JSON.stringify(rows);
  try {
    let url, headers = { 'content-type': 'application/json' }, body;
    if (provider.type === 'anthropic') {
      url = 'https://api.anthropic.com/v1/messages';
      headers['x-api-key'] = provider.keyValue;
      headers['anthropic-version'] = '2023-06-01';
      body = { model: provider.model, max_tokens: 1500, messages: [{ role: 'user', content: prompt }] };
    } else if (provider.type === 'gemini') {
      url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(provider.model)}:generateContent?key=${encodeURIComponent(provider.keyValue)}`;
      body = { contents: [{ parts: [{ text: prompt }] }], generationConfig: { maxOutputTokens: 1500 } };
    } else if (provider.type === 'cloudflare') {
      url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(provider.accountId)}/ai/run/${encodeURI(provider.model)}`;
      headers.authorization = `Bearer ${provider.keyValue}`;
      body = { messages: [{ role: 'user', content: prompt }] };
    } else {
      url = provider.url;
      headers.authorization = `Bearer ${provider.keyValue}`;
      if (provider.name === 'openrouter') {
        headers['HTTP-Referer'] = `http://localhost:${PORT}`;
        headers['X-Title'] = 'Registro de producción';
      }
      body = { model: provider.model, max_tokens: 1500, messages: [{ role: 'user', content: prompt }] };
    }
    const response = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const message = data.error?.message || data.message || data.errors?.[0]?.message;
      return res.status(502).json({ error: redactProviderKey(message) || `Error del proveedor ${provider.name}` });
    }
    const text = provider.type === 'anthropic'
      ? (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('\n')
      : provider.type === 'gemini'
        ? (data.candidates || []).flatMap(c => c.content?.parts || []).map(p => p.text || '').join('\n')
        : provider.type === 'cloudflare' ? data.result?.response || ''
          : data.choices?.[0]?.message?.content || '';
    if (!text) return res.status(502).json({ error: `El proveedor ${provider.name} no devolvió texto.` });
    res.json({ text });
  } catch (error) {
    console.error(`Error al consultar el proveedor ${provider.name}:`, redactProviderKey(error.message));
    res.status(502).json({ error: `No se pudo contactar el proveedor ${provider.name}.` });
  }
});

app.use('/api', (req, res) => res.status(404).json({ error: 'No encontrado' }));
app.listen(PORT, () => console.log(`Servidor listo en http://localhost:${PORT}`));
