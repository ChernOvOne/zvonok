'use strict';
// Созвон — сервер группы: вход по коду, комнаты, присутствие, сигналинг WebRTC,
// чат с историей, файлы. Голос идёт напрямую между участниками или через coturn.
const http = require('http');
const https = require('https');
const tlsMod = require('tls');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');

const VERSION = '0.6.1';
const CFG = {
  port: +(process.env.ZV_PORT || 443),
  host: process.env.ZV_HOST || '0.0.0.0',
  groupPass: process.env.ZV_GROUP_PASS || '',
  turnSecret: process.env.ZV_TURN_SECRET || '',
  publicIp: process.env.ZV_PUBLIC_IP || '',
  data: process.env.ZV_DATA || path.join(__dirname, 'data'),
  tlsCert: process.env.ZV_TLS_CERT || '',
  tlsKey: process.env.ZV_TLS_KEY || '',
  maxFile: +(process.env.ZV_MAX_FILE_MB || 500) * 1024 * 1024,
  fileDays: +(process.env.ZV_FILE_DAYS || 30),
  maxStorage: +(process.env.ZV_MAX_STORAGE_GB || 60) * 1024 ** 3,
  historyKeep: 3000,
  maxRooms: 30,
};
if (!CFG.groupPass || CFG.groupPass.length < 8) {
  console.error('ZV_GROUP_PASS не задан или короче 8 символов');
  process.exit(1);
}

const DIR_FILES = path.join(CFG.data, 'files');
const DIR_HIST = path.join(CFG.data, 'history');
const DIR_UPDATE = path.join(CFG.data, 'update');
const ROOMS_FILE = path.join(CFG.data, 'rooms.json');
fs.mkdirSync(DIR_FILES, { recursive: true });
fs.mkdirSync(DIR_HIST, { recursive: true });
fs.mkdirSync(DIR_UPDATE, { recursive: true });

const newId = () => crypto.randomBytes(9).toString('base64url'); // 12 символов
const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;
const FILE_RE = /^[A-Za-z0-9_-]{12}$/;
const FILES_KEY = crypto.createHmac('sha256', CFG.groupPass + '|' + CFG.turnSecret)
  .update('files-v1').digest('base64url').slice(0, 32);

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = crypto.createHash('sha256').update(a).digest();
  const y = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(x, y) && a.length === b.length;
}
const cleanText = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max);
const cleanName = (s) => cleanText(s, 32).replace(/\s+/g, ' ').trim() || 'Без имени';
const cleanColor = (s) => (/^#[0-9a-fA-F]{6}$/.test(s) ? s : '#e8833a');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// ---------- комнаты ----------
let rooms = [];
try { rooms = JSON.parse(fs.readFileSync(ROOMS_FILE, 'utf8')); } catch { /* первый запуск */ }
if (!Array.isArray(rooms) || !rooms.length) {
  rooms = [{ id: 'general', name: 'Общая' }, { id: 'games', name: 'Игры' }];
}
const hashPass = (pass, salt) => crypto.scryptSync(pass, salt, 32).toString('base64');
function setRoomPass(room, pass) {
  if (pass) { room.salt = crypto.randomBytes(16).toString('base64'); room.hash = hashPass(pass, room.salt); }
  else { delete room.salt; delete room.hash; }
}
function checkRoomPass(room, pass) {
  if (!room.hash) return true;
  if (typeof pass !== 'string' || !pass || pass.length > 200) return false;
  return crypto.timingSafeEqual(Buffer.from(hashPass(pass, room.salt), 'base64'), Buffer.from(room.hash, 'base64'));
}
const cleanPass = (p) => (typeof p === 'string' ? p.slice(0, 64) : '');
const saveRooms = () => fsp.writeFile(ROOMS_FILE, JSON.stringify(rooms, null, 1)).catch((e) => log('rooms save', e.message));
// ---------- личные чаты ----------
// id = dm_ + хеш пары участников; комнатой их не считаем, но история и файлы — те же
const DMS_FILE = path.join(CFG.data, 'dms.json');
let dms = {};
try { dms = JSON.parse(fs.readFileSync(DMS_FILE, 'utf8')) || {}; } catch { /* первый запуск */ }
const saveDms = () => fsp.writeFile(DMS_FILE, JSON.stringify(dms)).catch((e) => log('dms save', e.message));
const dmIdFor = (a, b) => 'dm_' + crypto.createHash('sha256').update([a, b].sort().join('|')).digest('base64url').slice(0, 20);
const dmRoom = (id) => (dms[id] ? { id, dm: dms[id].who } : null);
const roomById = (id) => rooms.find((r) => r.id === id) || (typeof id === 'string' && id.startsWith('dm_') ? dmRoom(id) : null);
// когда человек был в сети последний раз
const SEEN_FILE = path.join(CFG.data, 'seen.json');
let seen = {};
try { seen = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')) || {}; } catch { /* первый запуск */ }
const saveSeen = () => fsp.writeFile(SEEN_FILE, JSON.stringify(seen)).catch(() => {});
// разослать свежий список личных чатов всем онлайн-собеседникам пользователя
function pushDmsToPartners(uid) {
  for (const d of Object.values(dms)) {
    if (!d.who.includes(uid)) continue;
    const other = d.who.find((x) => x !== uid);
    const u = other && users.get(other);
    if (u) send(u.ws, { t: 'dms', dms: dmsPayload(u) });
  }
}
function dmsPayload(u) {
  const out = [];
  for (const [id, d] of Object.entries(dms)) {
    if (!d.who.includes(u.id)) continue;
    const other = d.who.find((x) => x !== u.id) || u.id;
    const h = hist(id); const last = h[h.length - 1];
    out.push({
      id, with: { id: other, ...(d.names[other] || { name: 'Без имени', color: '#888888' }), lastSeen: users.has(other) ? 0 : (seen[other] || 0) },
      lastTs: last ? last.ts : d.ts,
      otherRead: (d.read || {})[other] || 0, otherDelivered: (d.delivered || {})[other] || 0,
    });
  }
  return out;
}
function dmTouch(id, ...us) {
  for (const u of us) if (u) dms[id].names[u.id] = { name: u.name, color: u.color };
  saveDms();
}

// ---------- история чата ----------
const history = new Map(); // roomId -> [msg]
const dirty = new Set();
function hist(roomId) {
  if (!history.has(roomId)) {
    let arr = [];
    try { arr = JSON.parse(fs.readFileSync(path.join(DIR_HIST, roomId + '.json'), 'utf8')); } catch { /* пусто */ }
    history.set(roomId, Array.isArray(arr) ? arr : []);
  }
  return history.get(roomId);
}
function markDirty(roomId) { dirty.add(roomId); }
async function flushHistory() {
  for (const id of [...dirty]) {
    dirty.delete(id);
    const arr = hist(id);
    if (arr.length > CFG.historyKeep) arr.splice(0, arr.length - CFG.historyKeep);
    const file = path.join(DIR_HIST, id + '.json');
    try {
      await fsp.writeFile(file + '.tmp', JSON.stringify(arr));
      await fsp.rename(file + '.tmp', file);
    } catch (e) { log('history save', e.message); }
  }
}
setInterval(flushHistory, 2000);

// ---------- файлы ----------
const files = new Map(); // id -> meta
for (const f of fs.readdirSync(DIR_FILES)) {
  if (!f.endsWith('.json')) continue;
  try { const m = JSON.parse(fs.readFileSync(path.join(DIR_FILES, f), 'utf8')); if (FILE_RE.test(m.id)) files.set(m.id, m); } catch { /* битый */ }
}
for (const f of fs.readdirSync(DIR_FILES)) if (f.endsWith('.part')) fs.rm(path.join(DIR_FILES, f), () => {});

const INLINE_MIME = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif',
  'video/mp4', 'video/webm', 'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm', 'audio/mp4', 'audio/flac']);

// файл может быть в нескольких сообщениях (пересылка): удаляем, когда ссылок не осталось
function addRef(id) {
  const meta = files.get(id); if (!meta) return;
  meta.refs = (meta.refs || 1) + 1;
  fsp.writeFile(path.join(DIR_FILES, id + '.json'), JSON.stringify(meta)).catch(() => {});
}
function releaseFile(id) {
  const meta = files.get(id); if (!meta) return;
  if ((meta.refs || 1) > 1) { meta.refs -= 1; fsp.writeFile(path.join(DIR_FILES, id + '.json'), JSON.stringify(meta)).catch(() => {}); return; }
  removeFile(id);
}
async function removeFile(id) {
  files.delete(id);
  await fsp.rm(path.join(DIR_FILES, id), { force: true });
  await fsp.rm(path.join(DIR_FILES, id + '.json'), { force: true });
}
function markExpired(ids) {
  const set = new Set(ids);
  for (const r of [...rooms, ...Object.keys(dms).map((id) => ({ id }))]) {
    let changed = false;
    for (const m of hist(r.id)) for (const f of m.files || []) if (set.has(f.id) && !f.expired) { f.expired = true; changed = true; }
    if (changed) markDirty(r.id);
  }
}
async function cleanupFiles() {
  const now = Date.now();
  const all = [...files.values()].sort((a, b) => a.ts - b.ts);
  let total = all.reduce((s, m) => s + m.size, 0);
  const gone = [];
  for (const m of all) {
    if (now - m.ts > CFG.fileDays * 864e5 || total > CFG.maxStorage) {
      total -= m.size; gone.push(m.id); await removeFile(m.id);
    }
  }
  if (gone.length) { markExpired(gone); log('удалено старых файлов:', gone.length); }
}
setInterval(cleanupFiles, 3600e3);
setTimeout(cleanupFiles, 10e3);

// ---------- HTTP ----------
function json(res, code, obj) {
  res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function authorized(req, u) {
  return safeEqual(req.headers['x-zv-key'] || u.searchParams.get('k') || '', FILES_KEY);
}
function upload(req, res, u) {
  if (!authorized(req, u)) return json(res, 403, { error: 'Нет доступа' });
  const size = +req.headers['content-length'];
  if (!Number.isFinite(size) || size <= 0) return json(res, 411, { error: 'Пустой файл' });
  if (size > CFG.maxFile) return json(res, 413, { error: `Файл больше ${Math.round(CFG.maxFile / 1048576)} МБ` });
  const name = cleanText(u.searchParams.get('name') || 'file', 180).replace(/[\\/:*?"<>|]/g, '_').trim() || 'file';
  let mime = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  if (!/^[a-z0-9.+-]+\/[a-z0-9.+-]+$/.test(mime)) mime = 'application/octet-stream';
  const w = Math.min(20000, Math.max(0, +u.searchParams.get('w') | 0));
  const h = Math.min(20000, Math.max(0, +u.searchParams.get('h') | 0));
  const id = newId();
  const tmp = path.join(DIR_FILES, id + '.part');
  const out = fs.createWriteStream(tmp);
  let got = 0, failed = false;
  const fail = (code, msg) => {
    if (failed) return; failed = true;
    out.destroy(); fs.rm(tmp, { force: true }, () => {});
    if (!res.headersSent) json(res, code, { error: msg });
    req.destroy();
  };
  req.on('data', (c) => { got += c.length; if (got > size || got > CFG.maxFile) fail(413, 'Размер не совпадает'); });
  req.on('aborted', () => fail(400, 'Загрузка прервана'));
  req.on('error', () => fail(400, 'Ошибка загрузки'));
  req.pipe(out);
  out.on('error', () => fail(500, 'Не удалось сохранить'));
  out.on('finish', async () => {
    if (failed) return;
    if (got !== size) return fail(400, 'Файл пришёл не полностью');
    const meta = { id, name, size: got, mime, ts: Date.now() };
    if (w && h) { meta.w = w; meta.h = h; }
    try {
      await fsp.rename(tmp, path.join(DIR_FILES, id));
      await fsp.writeFile(path.join(DIR_FILES, id + '.json'), JSON.stringify(meta));
    } catch { return fail(500, 'Не удалось сохранить'); }
    files.set(id, meta);
    json(res, 200, meta);
  });
}
function download(req, res, u) {
  if (!authorized(req, u)) { res.writeHead(403); return res.end(); }
  const id = u.pathname.split('/')[2] || '';
  const meta = FILE_RE.test(id) && files.get(id);
  if (!meta) { res.writeHead(404); return res.end(); }
  const file = path.join(DIR_FILES, id);
  const inline = INLINE_MIME.has(meta.mime) && u.searchParams.get('dl') !== '1';
  const headers = {
    'content-type': inline ? meta.mime : 'application/octet-stream',
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'cache-control': 'private, max-age=31536000, immutable',
    'accept-ranges': 'bytes',
  };
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  let start = 0, end = meta.size - 1, code = 200;
  if (m && (m[1] || m[2])) {
    if (m[1]) { start = +m[1]; if (m[2]) end = Math.min(+m[2], end); }
    else { start = Math.max(0, meta.size - +m[2]); }
    if (start > end || start >= meta.size) {
      res.writeHead(416, { 'content-range': `bytes */${meta.size}` }); return res.end();
    }
    code = 206; headers['content-range'] = `bytes ${start}-${end}/${meta.size}`;
  }
  headers['content-length'] = end - start + 1;
  res.writeHead(code, headers);
  if (req.method === 'HEAD') return res.end();
  const s = fs.createReadStream(file, { start, end });
  s.on('error', () => res.destroy());
  s.pipe(res);
}
// обновления приложения: /update/latest.yml и установщик (кладёт tools/release.ps1)
function updateFile(req, res, u) {
  if (!authorized(req, u)) { res.writeHead(403); return res.end(); }
  const name = decodeURIComponent(u.pathname.slice('/update/'.length));
  if (!/^[A-Za-z0-9._-]{1,120}$/.test(name)) { res.writeHead(404); return res.end(); }
  const file = path.join(DIR_UPDATE, name);
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) { res.writeHead(404); return res.end(); }
    res.writeHead(200, {
      'content-type': name.endsWith('.yml') ? 'text/yaml; charset=utf-8' : name.endsWith('.json') ? 'application/json'
        : name.endsWith('.apk') ? 'application/vnd.android.package-archive' : 'application/octet-stream',
      ...(name.endsWith('.apk') ? { 'content-disposition': `attachment; filename="${name}"` } : {}),
      'content-length': st.size, 'cache-control': 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    const s = fs.createReadStream(file);
    s.on('error', () => res.destroy());
    s.pipe(res);
  });
}
const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'x-zv-key, content-type',
  'access-control-allow-methods': 'GET, HEAD, POST, OPTIONS',
  'access-control-max-age': '86400',
};
function onHttp(req, res) {
  for (const [k, v] of Object.entries(CORS)) res.setHeader(k, v);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  let u;
  try { u = new URL(req.url, 'https://local'); } catch { res.writeHead(400); return res.end(); }
  if (req.method === 'POST' && u.pathname === '/api/upload') return upload(req, res, u);
  if ((req.method === 'GET' || req.method === 'HEAD') && u.pathname.startsWith('/f/')) return download(req, res, u);
  if ((req.method === 'GET' || req.method === 'HEAD') && u.pathname.startsWith('/update/')) return updateFile(req, res, u);
  if (u.pathname === '/health') return json(res, 200, { ok: true, version: VERSION });
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Созвон: сервер работает. Подключайтесь через приложение.');
}

const tls = CFG.tlsCert && CFG.tlsKey;
// Второй сертификат — настоящий (Let's Encrypt) для имени вида 1-2-3-4.sslip.io. Им пользуется Android,
// который не принимает самоподписанные. По IP (компьютерная версия) отдаётся прежний самоподписанный.
const LE = tls ? { cert: path.join(path.dirname(CFG.tlsCert), 'le-cert.pem'), key: path.join(path.dirname(CFG.tlsCert), 'le-key.pem') } : null;
let leCtx = null, leMtime = 0;
function loadLe() {
  try {
    const m = fs.statSync(LE.cert).mtimeMs;
    if (m === leMtime) return;
    leCtx = tlsMod.createSecureContext({ cert: fs.readFileSync(LE.cert), key: fs.readFileSync(LE.key) });
    leMtime = m; log('загружен сертификат Let\'s Encrypt');
  } catch { /* сертификата нет — только самоподписанный */ }
}
if (LE) { loadLe(); setInterval(loadLe, 6 * 3600e3).unref(); }
const server = tls
  ? https.createServer({
    cert: fs.readFileSync(CFG.tlsCert), key: fs.readFileSync(CFG.tlsKey),
    SNICallback: (name, cb) => cb(null, leCtx && name && !/^[\d.]+$/.test(name) ? leCtx : null),
  }, onHttp)
  : http.createServer(onHttp);
server.requestTimeout = 0; // большие файлы грузятся долго
server.headersTimeout = 30e3;

// ---------- WebSocket ----------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 256 * 1024 });
const users = new Map(); // id -> user (только онлайн)
const failures = new Map(); // ip -> {n, until}

function send(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function broadcast(obj, except) {
  const s = JSON.stringify(obj);
  for (const u of users.values()) if (u !== except && u.ws.readyState === 1) u.ws.send(s);
}
const pub = (u) => ({ id: u.id, name: u.name, color: u.color, voice: u.voice, muted: u.muted, deaf: u.deaf, problem: u.problem || null, screen: !!(u.voice && u.screen), cam: !!(u.voice && u.cam) });
const PROBLEMS = new Set(['nomic', 'silent', 'net']);
const REACTIONS = new Set(['👍', '❤️', '😂', '😮', '😢', '🔥', '👎', '🎉', '🤔', '👀']);
const canAccess = (u, r) => !!r && (r.dm ? r.dm.includes(u.id) : (!r.hash || u.unlocked.has(r.id)));
const presence = () => [...users.values()].map(pub);
const broadcastPresence = () => broadcast({ t: 'presence', users: presence() });
const roomsPayload = (u) => rooms.map((r) => {
  const access = canAccess(u, r);
  const h = access ? hist(r.id) : []; const last = h[h.length - 1];
  return { id: r.id, name: r.name, locked: !!r.hash, access, lastTs: last ? last.ts : 0 };
});
function broadcastRooms() { for (const u of users.values()) send(u.ws, { t: 'rooms', rooms: roomsPayload(u) }); }
function broadcastRoom(roomId, obj, except) {
  const r = roomById(roomId); const s = JSON.stringify(obj);
  for (const u of users.values()) if (u !== except && canAccess(u, r) && u.ws.readyState === 1) u.ws.send(s);
}

function leaveVoice(user) {
  const was = user.voice;
  user.voice = null; user.screen = false; user.cam = false;
  // звонивший положил трубку до ответа — убираем звонок у собеседника
  if (was && was.startsWith('dm_') && dms[was]) {
    const other = users.get(dms[was].who.find((x) => x !== user.id));
    if (other && other.voice !== was) send(other.ws, { t: 'ring_end', room: was, reason: 'cancel', from: pub(user) });
  }
}
function iceFor(uid) {
  if (!CFG.publicIp || !CFG.turnSecret) return [{ urls: ['stun:stun.l.google.com:19302'] }];
  const username = `${Math.floor(Date.now() / 1000) + 48 * 3600}:${uid}`;
  const credential = crypto.createHmac('sha1', CFG.turnSecret).update(username).digest('base64');
  return [
    { urls: [`stun:${CFG.publicIp}:3478`] },
    { urls: [`turn:${CFG.publicIp}:3478?transport=udp`, `turn:${CFG.publicIp}:3478?transport=tcp`], username, credential },
  ];
}

function handle(user, m) {
  switch (m.t) {
    case 'ping': return send(user.ws, { t: 'pong', n: m.n });
    case 'profile': {
      user.name = cleanName(m.name); user.color = cleanColor(m.color);
      return broadcastPresence();
    }
    case 'unlock': {
      const r = roomById(m.room);
      if (!r) return;
      if ((user.unlockFails || 0) >= 10) return send(user.ws, { t: 'unlock', room: r.id, ok: false, reason: 'limit' });
      if (!checkRoomPass(r, m.pass)) { user.unlockFails = (user.unlockFails || 0) + 1; return send(user.ws, { t: 'unlock', room: r.id, ok: false }); }
      user.unlocked.add(r.id);
      send(user.ws, { t: 'unlock', room: r.id, ok: true });
      return send(user.ws, { t: 'rooms', rooms: roomsPayload(user) });
    }
    case 'join_voice': {
      const r = roomById(m.room);
      if (!r) return;
      if (!canAccess(user, r)) return send(user.ws, { t: 'notice', text: r.dm ? 'Это не ваш чат' : 'Нужен пароль комнаты' });
      let callee = null;
      if (r.dm) {
        // личный звонок: собеседник должен быть в сети, ему уходит «звонок»
        callee = users.get(r.dm.find((x) => x !== user.id));
        if (!callee) return send(user.ws, { t: 'ring_end', room: r.id, reason: 'offline' });
      }
      if (user.voice && user.voice !== r.id) leaveVoice(user);
      user.voice = r.id; user.muted = !!m.muted; user.deaf = !!m.deaf;
      if (callee && callee.voice !== r.id) send(callee.ws, { t: 'ring', room: r.id, from: pub(user), video: !!m.video });
      return broadcastPresence();
    }
    case 'leave_voice': {
      if (!user.voice) return;
      leaveVoice(user);
      return broadcastPresence();
    }
    case 'ring_end': {
      // собеседник отклонил звонок
      const r = roomById(m.room);
      if (!r || !r.dm || !canAccess(user, r)) return;
      const other = users.get(r.dm.find((x) => x !== user.id));
      if (other && other.voice === r.id) send(other.ws, { t: 'ring_end', room: r.id, reason: m.reason === 'busy' ? 'busy' : 'decline' });
      return;
    }
    case 'state': {
      user.muted = !!m.muted; user.deaf = !!m.deaf;
      user.problem = PROBLEMS.has(m.problem) ? m.problem : null;
      user.screen = !!m.screen;
      user.cam = !!m.cam;
      return broadcastPresence();
    }
    case 'speaking': {
      if (!user.voice) return;
      return broadcast({ t: 'speaking', id: user.id, on: !!m.on }, user);
    }
    case 'signal': {
      const to = users.get(m.to);
      if (!to || !user.voice || to.voice !== user.voice) return;
      return send(to.ws, { t: 'signal', from: user.id, data: m.data });
    }
    case 'msg': {
      const room = roomById(m.room);
      if (!canAccess(user, room)) return;
      let text = cleanText(m.text, 4000).replace(/^\s+|\s+$/g, '');
      let fl = (Array.isArray(m.files) ? m.files : []).slice(0, 10)
        .map((id) => files.get(id)).filter(Boolean)
        .map(({ id, name, size, mime, w, h }) => ({ id, name, size, mime, w, h }));
      // пересылка: копируем текст, файлы и голосовое из сообщения, к которому есть доступ
      let fwd = null, src = null;
      if (m.fwd && typeof m.fwd === 'object') {
        const sr = roomById(m.fwd.room);
        src = canAccess(user, sr) && hist(sr.id).find((x) => x.id === m.fwd.id);
        if (!src) return;
        fwd = src.fwd || { name: src.author.name, color: src.author.color };
        text = src.text || '';
        fl = (src.files || []).filter((f) => !f.expired && files.has(f.id)).map((f) => ({ ...f }));
        for (const f of fl) addRef(f.id);
      }
      if (!text && !fl.length) return;
      const msg = { id: newId(), room: room.id, ts: Date.now(), author: { id: user.id, name: user.name, color: user.color }, text, files: fl };
      if (fwd) { msg.fwd = { name: cleanName(fwd.name), color: cleanColor(fwd.color) }; if (src.voice) msg.voice = src.voice; }
      // ответ: снимок исходного сообщения из этой же переписки
      if (typeof m.reply === 'string') {
        const o = hist(room.id).find((x) => x.id === m.reply);
        if (o) {
          const f0 = (o.files || [])[0];
          const kind = o.voice ? 'voice' : f0 ? (/^image\//.test(f0.mime || '') ? 'photo' : /^video\//.test(f0.mime || '') ? 'video' : 'file') : '';
          msg.reply = { id: o.id, author: { id: o.author.id, name: o.author.name, color: o.author.color }, text: (o.text || '').slice(0, 200), kind, fname: f0 ? f0.name : '' };
        }
      }
      // голосовое: длительность и форма волны (до 64 столбиков 0..31)
      if (m.voice && fl.length === 1 && /^audio\//.test(fl[0].mime || '')) {
        const dur = Math.max(0, Math.min(3600, Number(m.voice.dur) || 0));
        const wave = (Array.isArray(m.voice.wave) ? m.voice.wave : []).slice(0, 64).map((x) => Math.max(0, Math.min(31, Math.round(Number(x) || 0))));
        msg.voice = { dur: Math.round(dur * 10) / 10, wave };
      }
      hist(room.id).push(msg); markDirty(room.id);
      if (room.dm) {
        // собеседник мог ещё не знать про этот чат — обновим список у обоих
        const d = dms[room.id];
        d.delivered = d.delivered || {}; d.read = d.read || {};
        d.read[user.id] = msg.ts; // своё сообщение — значит, всё до него прочитано
        for (const id of room.dm) if (id !== user.id && users.has(id)) d.delivered[id] = msg.ts;
        dmTouch(room.id, user);
        for (const id of room.dm) { const u = users.get(id); if (u) send(u.ws, { t: 'dms', dms: dmsPayload(u) }); }
      }
      return broadcastRoom(room.id, { t: 'msg', m: msg, nonce: typeof m.nonce === 'string' ? m.nonce.slice(0, 40) : undefined });
    }
    case 'history': {
      if (!canAccess(user, roomById(m.room))) return send(user.ws, { t: 'history', room: m.room, msgs: [], more: false, denied: true });
      const h = hist(m.room);
      let end = h.length;
      if (m.before) { const i = h.findIndex((x) => x.id === m.before); if (i >= 0) end = i; }
      const start = Math.max(0, end - 60);
      return send(user.ws, { t: 'history', room: m.room, msgs: h.slice(start, end), more: start > 0, before: m.before || null });
    }
    case 'edit': {
      const h = canAccess(user, roomById(m.room)) && hist(m.room);
      const msg = h && h.find((x) => x.id === m.id);
      if (!msg || msg.author.id !== user.id) return;
      const text = cleanText(m.text, 4000).trim();
      if (!text && !(msg.files || []).length) return;
      msg.text = text; msg.edited = Date.now(); markDirty(m.room);
      return broadcastRoom(m.room, { t: 'edit', room: m.room, id: msg.id, text, edited: msg.edited });
    }
    case 'del': {
      const h = canAccess(user, roomById(m.room)) && hist(m.room);
      const i = h ? h.findIndex((x) => x.id === m.id) : -1;
      // своё — всегда; в личном чате можно удалить у обоих и чужое
      if (i < 0 || (h[i].author.id !== user.id && !roomById(m.room).dm)) return;
      const [msg] = h.splice(i, 1); markDirty(m.room);
      for (const f of msg.files || []) releaseFile(f.id);
      return broadcastRoom(m.room, { t: 'del', room: m.room, id: m.id });
    }
    case 'typing': {
      if (!canAccess(user, roomById(m.room))) return;
      return broadcastRoom(m.room, { t: 'typing', room: m.room, id: user.id }, user);
    }
    case 'react': {
      const r = roomById(m.room);
      if (!canAccess(user, r) || !REACTIONS.has(m.emoji)) return;
      const msg = hist(r.id).find((x) => x.id === m.id);
      if (!msg) return;
      const rs = msg.reactions || {};
      const list = rs[m.emoji] || [];
      const i = list.indexOf(user.id);
      if (i >= 0) list.splice(i, 1); else list.push(user.id);
      if (list.length) rs[m.emoji] = list; else delete rs[m.emoji];
      msg.reactions = rs; markDirty(r.id);
      return broadcastRoom(r.id, { t: 'react', room: r.id, id: msg.id, reactions: rs });
    }
    case 'read': {
      const r = roomById(m.room);
      if (!r || !r.dm || !canAccess(user, r)) return;
      const d = dms[r.id]; d.read = d.read || {};
      const ts = Math.min(Number(m.ts) || 0, Date.now());
      if (ts <= (d.read[user.id] || 0)) return;
      d.read[user.id] = ts; saveDms();
      const other = users.get(r.dm.find((x) => x !== user.id));
      if (other) send(other.ws, { t: 'read', room: r.id, id: user.id, ts });
      return;
    }
    case 'dm_open': {
      if (!ID_RE.test(m.with || '') || m.with === user.id) return;
      const other = users.get(m.with);
      const id = dmIdFor(user.id, m.with);
      if (!dms[id]) {
        if (!other) return send(user.ws, { t: 'notice', text: 'Собеседник не в сети' });
        dms[id] = { who: [user.id, m.with].sort(), names: {}, ts: Date.now() };
      }
      dmTouch(id, user, other);
      return send(user.ws, { t: 'dms', dms: dmsPayload(user), open: id });
    }
    case 'room_create': {
      if (rooms.length >= CFG.maxRooms) return send(user.ws, { t: 'notice', text: 'Слишком много комнат' });
      const name = cleanText(m.name, 40).trim();
      if (!name) return;
      const pass = cleanPass(m.pass);
      if (pass && pass.length < 4) return send(user.ws, { t: 'notice', text: 'Пароль комнаты — минимум 4 символа' });
      const room = { id: newId(), name };
      setRoomPass(room, pass);
      rooms.push(room); saveRooms();
      user.unlocked.add(room.id);
      broadcastRooms();
      return send(user.ws, { t: 'room_created', id: room.id, nonce: m.nonce });
    }
    case 'room_update': {
      const r = roomById(m.id);
      if (!canAccess(user, r) || r.dm) return;
      const name = cleanText(m.name ?? r.name, 40).trim();
      if (name) r.name = name;
      if ('pass' in m) {
        const pass = cleanPass(m.pass);
        if (pass && pass.length < 4) return send(user.ws, { t: 'notice', text: 'Пароль комнаты — минимум 4 символа' });
        setRoomPass(r, pass);
        for (const u of users.values()) if (u !== user) u.unlocked.delete(r.id);
      }
      saveRooms();
      return broadcastRooms();
    }
    case 'room_delete': {
      const r = roomById(m.id);
      if (!canAccess(user, r) || r.dm || rooms.length <= 1) return;
      if ([...users.values()].some((u) => u.voice === r.id)) return send(user.ws, { t: 'notice', text: 'В комнате идёт разговор, удалить нельзя' });
      rooms = rooms.filter((x) => x !== r); saveRooms();
      for (const msg of hist(r.id)) for (const f of msg.files || []) removeFile(f.id);
      history.delete(r.id); dirty.delete(r.id);
      fs.rm(path.join(DIR_HIST, r.id + '.json'), { force: true }, () => {});
      return broadcastRooms();
    }
  }
}

wss.on('connection', (ws, req) => {
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
  const f = failures.get(ip);
  if (f && f.until > Date.now()) { send(ws, { t: 'error', code: 'blocked' }); return ws.close(4029, 'blocked'); }
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  let user = null;
  const helloTimer = setTimeout(() => ws.close(4000, 'hello timeout'), 10e3);

  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (!user) {
      if (m.t !== 'hello') return ws.close(4001, 'hello expected');
      if (!safeEqual(m.pass, CFG.groupPass)) {
        const rec = failures.get(ip) || { n: 0, until: 0 };
        rec.n += 1; if (rec.n >= 8) { rec.until = Date.now() + 15 * 60e3; rec.n = 0; }
        failures.set(ip, rec);
        send(ws, { t: 'error', code: 'bad_pass' });
        log('неверный код от', ip);
        return ws.close(4003, 'bad pass');
      }
      failures.delete(ip);
      clearTimeout(helloTimer);
      if (!ID_RE.test(m.id || '')) return ws.close(4002, 'bad id');
      const old = users.get(m.id);
      if (old) { old.replaced = true; send(old.ws, { t: 'error', code: 'replaced' }); old.ws.close(4005, 'replaced'); }
      user = { id: m.id, name: cleanName(m.name), color: cleanColor(m.color), ws, voice: null, muted: false, deaf: false, problem: null, unlocked: new Set() };
      users.set(user.id, user);
      for (const [id, d] of Object.entries(dms)) if (d.who.includes(user.id)) dms[id].names[user.id] = { name: user.name, color: user.color };
      send(ws, {
        t: 'welcome', you: user.id, version: VERSION, rooms: roomsPayload(user), dms: dmsPayload(user), users: presence(),
        ice: iceFor(user.id), filesKey: FILES_KEY, maxFile: CFG.maxFile,
      });
      broadcastPresence();
      log('вошёл', user.name, ip);
      // всё, что пришло в личку, пока человека не было, теперь доставлено
      for (const [id, d] of Object.entries(dms)) {
        if (!d.who.includes(user.id)) continue;
        const h = hist(id); const last = h[h.length - 1];
        if (last) { d.delivered = d.delivered || {}; d.delivered[user.id] = last.ts; }
      }
      saveDms();
      pushDmsToPartners(user.id);
      return;
    }
    try { handle(user, m); } catch (e) { log('handle', m.t, e.message); }
  });

  ws.on('close', () => {
    clearTimeout(helloTimer);
    if (user && users.get(user.id) === user) {
      users.delete(user.id);
      if (user.voice) leaveVoice(user);
      seen[user.id] = Date.now(); saveSeen();
      broadcastPresence();
      pushDmsToPartners(user.id);
      log('вышел', user.name);
    }
  });
  ws.on('error', () => {});
});

setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) { ws.terminate(); continue; }
    ws.isAlive = false; ws.ping();
  }
  const now = Date.now();
  for (const [ip, r] of failures) if (r.until < now && r.n === 0) failures.delete(ip);
}, 25e3);

server.listen(CFG.port, CFG.host, () => log(`Созвон ${VERSION} слушает ${tls ? 'https' : 'http'}://${CFG.host}:${CFG.port}`));

async function shutdown() { await flushHistory(); process.exit(0); }
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
