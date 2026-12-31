'use strict';
// Rumpus — сервер группы: вход по коду, комнаты, присутствие, сигналинг WebRTC,
// чат с историей, файлы. Голос идёт напрямую между участниками или через coturn.
const http = require('http');
const https = require('https');
const tlsMod = require('tls');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { WebSocketServer } = require('ws');
const os = require('os');
const { execFile } = require('child_process');
const dns = require('dns');
const net = require('net');
const zlib = require('zlib');

const spareLib = require('./spare');

const VERSION = '0.16.0';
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
  maxRooms: 60,
};
// копия чужого сервера, поднятая запасным: слушает только себя, адрес человека ей передаёт запасной
const REPLICA = !!process.env.ZV_REPLICA;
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
if (!REPLICA) spareLib.returnSync(CFG.data); // были недоступны — сначала забираем то, что накопил запасной

const newId = () => crypto.randomBytes(9).toString('base64url'); // 12 символов
const ID_RE = /^[A-Za-z0-9_-]{6,40}$/;
const FILE_RE = /^[A-Za-z0-9_-]{12}$/;

// ---------- настройки сервера, участники и роли (server.json, меняется из админки) ----------
const OWNER_KEY = process.env.ZV_OWNER_KEY || '';
const SETTINGS_FILE = path.join(CFG.data, 'server.json');
let SET = {};
try { SET = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')) || {}; } catch { /* первый запуск */ }
SET.name = SET.name || 'Rumpus';
SET.color = SET.color || '#c98d58';
for (const k of ['roles', 'secrets', 'bans', 'names', 'invites', 'access', 'status', 'emoji', 'sounds']) SET[k] = SET[k] && typeof SET[k] === 'object' ? SET[k] : {};
if (SET.membersRooms === undefined) SET.membersRooms = true;
if (!Array.isArray(SET.events)) SET.events = [];
for (const k of ['packs', 'later', 'reminds']) if (!Array.isArray(SET[k])) SET[k] = []; // паки стикеров, отложенные сообщения, «напомнить»
if (!Array.isArray(SET.gathers)) SET.gathers = []; // «Собрать в игру»: кто зовёт, сколько нужно, кто что ответил
if (SET.links === undefined) SET.links = true; // карточки ссылок: заголовок и картинка страницы
if (SET.autoUpdate === undefined) SET.autoUpdate = true; // ночное автообновление до опубликованного выпуска
if (!['all', 'mod', 'admin'].includes(SET.invitePerm)) SET.invitePerm = 'all';
if (SET.route !== 'relay') SET.route = 'direct'; // как идёт связь у всех, кто не выбрал сам: напрямую или через сервер
const HAS_TURN = !!(CFG.publicIp && CFG.turnSecret); // без ретранслятора «через сервер» оставило бы всех без связи
if (SET.groupPass) CFG.groupPass = SET.groupPass;
if (SET.maxFileMB) CFG.maxFile = SET.maxFileMB * 1048576;
if (SET.fileDays) CFG.fileDays = SET.fileDays;
// запись по очереди и через временный файл: при сбое питания или копировании на запасной файл всегда целый
function saver(file, text, mode) {
  let run = null, again = false;
  const go = async () => {
    do { again = false; try { await fsp.writeFile(file + '.tmp', text(), { mode }); await fsp.rename(file + '.tmp', file).catch(() => fsp.copyFile(file + '.tmp', file)); } catch (e) { console.error(path.basename(file), e.message); } } while (again);
    run = null;
  };
  return () => { if (run) again = true; else run = go(); return run || Promise.resolve(); };
}
const saveSet = saver(SETTINGS_FILE, () => JSON.stringify(SET, null, 1), 0o600);
const filesKeyFor = (pass) => crypto.createHmac('sha256', pass + '|' + CFG.turnSecret).update('files-v1').digest('base64url').slice(0, 32);
let FILES_KEY = process.env.ZV_FILES_KEY || filesKeyFor(CFG.groupPass);
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('base64');
const LV = { owner: 3, admin: 2, mod: 1 };
// должности: встроенные (владелец, админ, модератор) и свои — «t:<id>» с уровнем прав 0–2
if (!SET.titles || typeof SET.titles !== 'object') SET.titles = {};
if (!SET.roleStyle || typeof SET.roleStyle !== 'object') SET.roleStyle = {};
if (!SET.roomBans || typeof SET.roomBans !== 'object') SET.roomBans = {};
const roleLvl = (r) => (r ? LV[r] ?? (String(r).startsWith('t:') && SET.titles[r.slice(2)] ? SET.titles[r.slice(2)].lvl || 0.5 : 0) : 0);
const lvl = (u) => roleLvl(SET.roles[u.id]);
const lvlOf = (id) => roleLvl(SET.roles[id]);
// права должностей: у каждой — свой набор; старшинство (lvl) решает, кто кого может модерировать
const PERMS = ['voice_kick', 'voice_mute', 'room_ban', 'kick', 'ban', 'msg_del', 'rooms', 'events', 'assets', 'invite', 'settings', 'roles', 'stats'];
const PERMS_DEF = {
  admin: PERMS.slice(),
  mod: ['voice_kick', 'voice_mute', 'room_ban', 'kick', 'msg_del', 'rooms', 'events', 'assets', 'invite'],
  0: [],
};
if (!SET.perms || typeof SET.perms !== 'object') SET.perms = {};
const cleanPerms = (list) => (Array.isArray(list) ? PERMS.filter((p) => list.includes(p)) : null);
function permsOf(role) {
  if (!role) return [];
  if (role === 'owner') return PERMS;
  if (role === 'admin' || role === 'mod') return SET.perms[role] || PERMS_DEF[role];
  const t = String(role).startsWith('t:') && SET.titles[role.slice(2)];
  if (!t) return [];
  return t.perms || (t.lvl >= 2 ? PERMS_DEF.admin : t.lvl >= 1 ? PERMS_DEF.mod : []);
}
const can = (u, p) => !!u && (SET.roles[u.id] === 'owner' || permsOf(SET.roles[u.id]).includes(p));
const rolesInfo = () => ({ style: SET.roleStyle, titles: Object.fromEntries(Object.entries(SET.titles).map(([id, t]) => [id, { ...t, perms: permsOf('t:' + id) }])), perms: { admin: permsOf('admin'), mod: permsOf('mod') }, all: PERMS });
const hasOwner = () => Object.values(SET.roles).includes('owner');
// пока у сервера нет владельца, комнатами управляют все (как раньше)
const canManageRoom = (u, r) => !hasOwner() || can(u, 'rooms') || (r && r.by === u.id);
// кто может приглашать: все / модераторы и выше / админы и выше
const canInvite = (u) => !hasOwner() || SET.invitePerm === 'all' || can(u, 'invite') || lvl(u) >= ({ all: 0, mod: 1, admin: 2 }[SET.invitePerm] || 0);
const inviteOk = (code) => { const v = typeof code === 'string' && SET.invites[code]; return v && (!v.exp || v.exp > Date.now()) && (!v.max || v.uses < v.max) ? v : null; };
function cleanInvites() { const now = Date.now(); for (const [c, v] of Object.entries(SET.invites)) if ((v.exp && v.exp < now) || (v.max && v.uses >= v.max)) delete SET.invites[c]; }
// журнал подключений для админки
const events = [];
function ev(kind, name, ip) { events.push({ ts: Date.now(), kind, name: name || '', ip: ip || '' }); if (events.length > 300) events.shift(); }

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const x = crypto.createHash('sha256').update(a).digest();
  const y = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(x, y) && a.length === b.length;
}
const cleanText = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').slice(0, max);
const cleanName = (s) => cleanText(s, 32).replace(/\s+/g, ' ').trim() || 'Без имени';
const cleanColor = (s) => (/^#[0-9a-fA-F]{6}$/.test(s) ? s : '#e8833a');
// аватарка: «h:имя» — герой из набора приложения, «f:файл» — своя картинка, загруженная на сервер, «c» — просто буквы на цвете
const AV_FILE = /^image\/(png|jpeg|webp)$/, HEX = /^#[0-9a-fA-F]{6}$/;
const picOk = (id, max) => { const f = files.get(id); return !!f && AV_FILE.test(f.mime) && f.size <= max && !f.backup; };
const cleanAv = (s) => (typeof s !== 'string' ? '' : s === 'c' || /^h:[a-z0-9-]{1,24}$/.test(s) ? s : /^f:[A-Za-z0-9_-]{12}$/.test(s) && picOk(s.slice(2), 1048576) ? s : '');
// картинка нужна аватарке, комнате или эмодзи — не удалять её вместе со старыми файлами
const picUsed = (id) => Object.values(SET.names).some((n) => n.av === 'f:' + id || n.hi === 'f:' + id) || rooms.some((r) => r.bg?.f === id) || Object.values(dms).some((d) => d.bg?.f === id) || ['emoji', 'sounds'].some((k) => Object.values(SET[k] || {}).some((a) => a.file === id)) || SET.packs.some((p) => p.list.some((s) => s.f === id));
function picKeep(id, on) {
  const f = id && files.get(id); if (!f || (!on && picUsed(id)) || !!f.keep === on) return;
  f.keep = on; if (!on) f.ts = Date.now();
  fsp.writeFile(path.join(DIR_FILES, f.id + '.json'), JSON.stringify(f)).catch(() => {});
}
// у кого аватарки ещё нет, получает героя: того, который на сервере встречается реже всех
const HEROES = 'ghost cliff breach jump deep north zone duel hatch welder ace dragon frost thunder rage archer demon bones viking captain raven roof rider hacker marine mech robot wolf fox catnaut panda maple'.split(' ');
function giveHero(id) {
  const n = SET.names[id]; if (!n || typeof n.av === 'string') return;
  const cnt = Object.fromEntries(HEROES.map((h) => [h, 0])); for (const x of Object.values(SET.names)) { const h = /^h:n-(.+)$/.exec(x.av || ''); if (h && h[1] in cnt) cnt[h[1]]++; }
  const min = Math.min(...Object.values(cnt)), l = HEROES.filter((h) => cnt[h] === min);
  n.av = 'h:n-' + l[parseInt(crypto.createHash('sha256').update(id).digest('hex').slice(0, 8), 16) % l.length];
}
for (const id of Object.keys(SET.names || {})) giveHero(id);
/** Сменить аватарку. Новее та, что выбрана позже: у человека может быть несколько устройств. */
function setAv(id, m, live) {
  const n = SET.names[id]; if (!n || typeof m.av !== 'string') return;
  const ts = live ? Date.now() : Math.min(Date.now(), Math.max(0, Math.floor(+m.avTs) || 0)); // сменили прямо сейчас — часы устройства не важны
  if (ts <= (n.avTs || 0) && !(m.av.startsWith('f:') && !n.av)) return;
  const was = n.av, av = cleanAv(m.av);
  n.av = av; n.avTs = ts;
  if (av.startsWith('f:')) picKeep(av.slice(2), true);
  if (was && was !== av && was.startsWith('f:')) picKeep(was.slice(2), false);
}
// звук при входе в разговор: «l:набор:событие» из приложения или «f:файл» — свой, короткий WAV до 400 КБ
const hiOk = (id) => { const f = files.get(id); return !!f && /^audio\/(x-)?wav$/.test(f.mime) && f.size <= 400000 && !f.backup; };
const cleanHi = (s) => (/^l:[a-z]{1,8}:[A-Za-z]{2,16}$/.test(s) ? s : /^f:[A-Za-z0-9_-]{12}$/.test(s) && hiOk(s.slice(2)) ? s : '');
function setHi(id, v) {
  const n = SET.names[id]; if (!n || typeof v !== 'string') return;
  const was = n.hi, hi = cleanHi(v); n.hi = hi || undefined; n.hiTs = Date.now();
  if (hi.startsWith('f:')) picKeep(hi.slice(2), true);
  if (was && was !== hi && was.startsWith('f:')) picKeep(was.slice(2), false);
}
// вид комнаты: значок и фон (цвет, готовая картинка или своя) — оформляет админ, видят все
const cleanIcon = (s) => (/^[a-zA-Z]{2,12}$/.test(s || '') ? s : '');
function cleanBg(b) {
  if (!b || typeof b !== 'object') return null;
  if (b.n) return { n: 1 }; // нарочно без картинки (иначе приложение подберёт свою)
  const d = Math.max(0, Math.min(90, Math.round(+b.d) || 0));
  if (HEX.test(b.c || '')) return { c: b.c, d };
  if (/^[a-z0-9-]{2,24}$/.test(b.p || '')) return { p: b.p, d };
  if (/^[A-Za-z0-9_-]{12}$/.test(b.f || '') && picOk(b.f, 3 * 1048576)) return { f: b.f, d };
  return null;
}
// раскладка главного экрана: порядок, ширина и высота карточек — одна на весь сервер
function cleanHome(h) {
  if (!h || typeof h !== 'object' || !Array.isArray(h.lay)) return null;
  const key = (k) => typeof k === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(k); const seenK = new Set(); const lay = [];
  const num = (v, a, b) => Math.max(a, Math.min(b, Math.round(+v) || a));
  for (const x of h.lay.slice(0, 200)) if (x && key(x.k) && !seenK.has(x.k)) { seenK.add(x.k); lay.push({ k: x.k, w: num(x.w, 2, 12), h: num(x.h, 1, 12) }); }
  return { lay, hid: [...new Set((Array.isArray(h.hid) ? h.hid : []).filter(key))].slice(0, 200) };
}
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
const saveRooms = saver(ROOMS_FILE, () => JSON.stringify(rooms, null, 1));
// ---------- личные чаты ----------
// id = dm_ + хеш пары участников; комнатой их не считаем, но история и файлы — те же
const DMS_FILE = path.join(CFG.data, 'dms.json');
let dms = {};
try { dms = JSON.parse(fs.readFileSync(DMS_FILE, 'utf8')) || {}; } catch { /* первый запуск */ }
const saveDms = saver(DMS_FILE, () => JSON.stringify(dms));
const dmIdFor = (a, b) => 'dm_' + crypto.createHash('sha256').update([a, b].sort().join('|')).digest('base64url').slice(0, 20);
const dmRoom = (id) => (dms[id] ? { id, dm: dms[id].who, group: !!dms[id].group } : null);
// групповой чат (личка на несколько человек): те же история, файлы и звонки, участников до 12
const GROUP_MAX = 12;
const knownName = (id) => { const u = users.get(id); return u ? { name: u.name, color: u.color } : SET.names[id] ? { name: SET.names[id].name, color: SET.names[id].color || '#888888' } : null; };
const cleanGroupName = (s) => String(s || '').replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
const inCallOf = (id) => [...users.values()].filter((u) => u.voice === id);
// Виды комнат: голосовая (без поля kind), 'text' — только чат, 'forum' — обсуждения.
// Тема обсуждения — это чат внутри комнаты: своя история, а пароль и запреты берутся у комнаты.
const KINDS = new Set(['text', 'forum']), TOPICS_MAX = 500, TOPICS_SEND = 60;
const topicMap = new Map(); // id темы -> { r: комната, t: тема }
for (const r of rooms) if (r.kind === 'forum') { if (!Array.isArray(r.topics)) r.topics = []; for (const t of r.topics) topicMap.set(t.id, { r, t }); }
const topicRoom = (id) => { const x = topicMap.get(id); return x ? { id, name: x.t.title, up: x.r, tp: x.t } : null; };
// все чаты сервера: комнаты, темы, личные
const allChats = () => [...rooms.filter((r) => r.kind !== 'forum'), ...[...topicMap.keys()].map(topicRoom), ...Object.keys(dms).map(dmRoom)];
const roomById = (id) => rooms.find((r) => r.id === id) || topicRoom(id) || (typeof id === 'string' && id.startsWith('dm_') ? dmRoom(id) : null);
// когда человек был в сети последний раз
const SEEN_FILE = path.join(CFG.data, 'seen.json');
let seen = {};
try { seen = JSON.parse(fs.readFileSync(SEEN_FILE, 'utf8')) || {}; } catch { /* первый запуск */ }
const saveSeen = saver(SEEN_FILE, () => JSON.stringify(seen));
// разослать свежий список личных чатов всем онлайн-собеседникам пользователя
function pushDmsToPartners(uid) {
  for (const d of Object.values(dms)) {
    if (!d.who.includes(uid)) continue;
    for (const other of d.who) {
      const u = other !== uid && users.get(other);
      if (u) send(u.ws, { t: 'dms', dms: dmsPayload(u) });
    }
  }
}
function dmsPayload(u) {
  const out = [];
  for (const [id, d] of Object.entries(dms)) {
    if (!d.who.includes(u.id)) continue;
    const h = hist(id); const last = h[h.length - 1];
    if (d.group) {
      // with — для совместимости со старыми версиями: они покажут группу как обычный чат
      out.push({
        id, group: true, name: d.name, color: d.color, by: d.by, with: { id: '', name: d.name, color: d.color },
        members: d.who.map((x) => ({ id: x, ...(d.names[x] || knownName(x) || { name: 'Без имени', color: '#888888' }), lastSeen: users.has(x) ? 0 : (seen[x] || 0) })),
        lastTs: last ? last.ts : d.ts, at: lastAt(h, u.id) || undefined, last: last ? [brief(last)] : undefined, bg: d.bg || undefined, otherRead: 0, otherDelivered: 0,
      });
      continue;
    }
    const other = d.who.find((x) => x !== u.id) || u.id;
    out.push({
      id, with: { id: other, ...(d.names[other] || { name: 'Без имени', color: '#888888' }), lastSeen: users.has(other) ? 0 : (seen[other] || 0) },
      lastTs: last ? last.ts : d.ts, last: last ? [brief(last)] : undefined, bg: d.bg || undefined,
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
  if (picUsed(id)) return; // этой же картинкой пользуется аватарка, комната или эмодзи
  files.delete(id);
  await fsp.rm(path.join(DIR_FILES, id), { force: true });
  await fsp.rm(path.join(DIR_FILES, id + '.json'), { force: true });
}
function markExpired(ids) {
  const set = new Set(ids);
  for (const r of allChats()) {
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
    if (m.backup && now - m.ts > 864e5) { gone.push(m.id); await removeFile(m.id); continue; } // копия живёт сутки
    if (m.keep) continue; // свои эмодзи и звуки сервера не удаляются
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
  const headersOf = (meta) => { const inline = INLINE_MIME.has(meta.mime) && u.searchParams.get('dl') !== '1'; return {
    'content-type': inline ? meta.mime : 'application/octet-stream',
    'content-disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(meta.name)}`,
    'x-content-type-options': 'nosniff',
    'content-security-policy': "default-src 'none'; sandbox",
    'access-control-allow-origin': '*', // доступ всё равно только по ключу в ссылке
    'cache-control': 'private, max-age=31536000, immutable',
    'accept-ranges': 'bytes',
  }; };
  if (!meta) {
    if (FILE_RE.test(id) && req.method === 'GET' && mainSide) return mainSide.through(id, res, headersOf).then((ok) => { if (!ok) { res.writeHead(404); res.end(); } });
    res.writeHead(404); return res.end();
  }
  const file = path.join(DIR_FILES, id), headers = headersOf(meta);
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
  if (hostSide && hostSide.http(req, res, u, ipOf(req).ip)) return;
  if (req.method === 'POST' && u.pathname === '/api/upload') return upload(req, res, u);
  if ((req.method === 'GET' || req.method === 'HEAD') && u.pathname.startsWith('/f/')) return download(req, res, u);
  if ((req.method === 'GET' || req.method === 'HEAD') && u.pathname.startsWith('/update/')) return updateFile(req, res, u);
  if (u.pathname === '/health') return json(res, 200, { ok: true, version: VERSION });
  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
  res.end('Rumpus: сервер работает. Подключайтесь через приложение.');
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
const wss = new WebSocketServer({ noServer: true, path: '/ws', maxPayload: 256 * 1024 });
server.on('upgrade', (req, sock, head) => {
  if (hostSide && req.url.startsWith('/s/')) return hostSide.upgrade(req, sock, head, ipOf(req).ip);
  if (req.url.split('?')[0] !== '/ws') { sock.on('error', () => {}); return sock.end('HTTP/1.1 404 Not Found\r\nconnection: close\r\ncontent-length: 0\r\n\r\n'); }
  wss.handleUpgrade(req, sock, head, (ws) => wss.emit('connection', ws, req));
});
// адрес человека: чужому заголовку верим, только если его поставил наш запасной или веб-сервер на этой же машине
function ipOf(req) {
  const real = String(req.socket.remoteAddress || ''), key = process.env.ZV_VIA_KEY || SET.spare?.key, via = !!key && safeEqual(req.headers['x-zv-via'] || '', key);
  const said = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
  return { ip: said && (via || /^(::1|127\.|::ffff:127\.)/.test(real)) ? said : real, via };
}
let hostSide = null, mainSide = null; // запасной сервер: храним чужие копии / отдаём свою
const users = new Map(); // id -> user (только онлайн)
const failures = new Map(); // ip -> {n, until}

function send(ws, obj) { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); }
function broadcast(obj, except) {
  const s = JSON.stringify(obj);
  for (const u of users.values()) if (u !== except && u.ws.readyState === 1) u.ws.send(s);
}
const pub = (u) => ({ id: u.id, name: u.name, color: u.color, av: SET.names[u.id]?.av || undefined, hi: SET.names[u.id]?.hi || undefined, role: SET.roles[u.id] || null, voice: u.voice, muted: u.muted, deaf: u.deaf, problem: u.problem || null, screen: !!(u.voice && u.screen), cam: !!(u.voice && u.cam),
  mode: u.mode || null, stext: SET.status[u.id]?.text || '', rec: !!(u.voice && u.rec), smuted: !!(u.voice && u.smuted), pc: !!(u.voice && u.pc), mom: !!(u.voice && u.mom) || undefined, noink: !!(u.voice && u.screen && u.noink) || undefined });
const MODES = new Set(['away', 'dnd']);
const NAME_RE = /^[a-z0-9_]{2,24}$/;
const assets = (kind) => Object.entries(SET[kind]).map(([name, v]) => ({ name, file: v.file, by: v.by }));
// всем, кто в голосе этой комнаты (на том устройстве, где идёт разговор)
function toVoice(roomId, obj, except) {
  const s = JSON.stringify(obj);
  for (const u of users.values()) if (u !== except && u.voice === roomId && u.voiceConn?.ws.readyState === 1) u.voiceConn.ws.send(s);
}
// совместный просмотр: что сейчас смотрит голосовая комната
const watches = new Map(); // roomId -> { kind: 'yt'|'file', vid, name, t, playing, at, by }
const wtNow = (w) => w && { ...w, t: w.playing ? w.t + (Date.now() - w.at) / 1000 : w.t, at: Date.now() };
// ---------- упоминания: @ник и @все ----------
const AT_ALL = ['все', 'всем', 'всех', 'all', 'everyone', 'alle'];
const WORD = /[\p{L}\p{N}_]/u;
const canAccessId = (id, r) => (r.up ? canAccessId(id, r.up) : r.dm ? r.dm.includes(id) : !(SET.roomBans[r.id] || []).includes(id) && (!r.hash || !!users.get(id)?.unlocked.has(r.id) || (SET.access[id] || []).includes(r.id)));
function mentions(text, r) {
  if (!text.includes('@')) return undefined;
  const low = text.toLowerCase(), names = (r.dm || Object.keys(SET.names).filter((id) => !SET.bans[id])).filter((id) => canAccessId(id, r)).map((id) => [id, (knownName(id)?.name || '').toLowerCase()]).filter((x) => x[1]);
  for (const w of AT_ALL) names.push(['*', w]);
  names.sort((a, b) => b[1].length - a[1].length); // сначала длинные: «@Кот Базилио», а не «@Кот»
  const out = new Map(), end = (c) => !c || !WORD.test(c);
  for (let i = low.indexOf('@'); i >= 0 && out.size < 20; i = low.indexOf('@', i + 1)) {
    if (!end(low[i - 1])) continue; // адрес почты
    const rest = low.slice(i + 1, i + 40), hit = names.find(([, n]) => rest.startsWith(n) && end(rest[n.length]));
    if (hit) for (const [id, n] of names) if (n === hit[1] && !out.has(id)) out.set(id, text.slice(i + 1, i + 1 + n.length));
  }
  return out.size ? [...out].map(([id, n]) => ({ id, n })) : undefined;
}
const atMe = (m, id) => !!m.at && m.author.id !== id && m.at.some((x) => x.id === '*' || x.id === id);
// когда человека последний раз упомянули: по этому видно, что его ждут, даже если он был не в сети
function lastAt(h, id) { for (let i = h.length - 1; i >= 0 && i > h.length - 200; i--) if (atMe(h[i], id)) return h[i].ts; return 0; }

// ---------- карточки ссылок ----------
// Страницу открывает сервер, а не собеседники: их адреса сайту не видны. Во внутреннюю сеть сервер по чужой ссылке не ходит.
const BAD_NET = new net.BlockList();
for (const [a, n] of [['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16], ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3]]) BAD_NET.addSubnet(a, n);
const V6_OK = new net.BlockList(); V6_OK.addSubnet('2000::', 3, 'ipv6');
const V6_BAD = new net.BlockList(); for (const [a, n] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]]) V6_BAD.addSubnet(a, n, 'ipv6');
function publicIp(ip) {
  const t = net.isIP(ip);
  if (t === 4) return ip !== CFG.publicIp && !BAD_NET.check(ip);
  return t === 6 && V6_OK.check(ip, 'ipv6') && !V6_BAD.check(ip, 'ipv6');
}
const LINK_TEST = process.env.ZV_LINK_TEST || ''; // проверка сервера: один разрешённый адрес на этой же машине
function getPage(url, { max, accept, hops = 3 }) {
  return new Promise((ok, no) => {
    let u; try { u = new URL(url); } catch { return no(new Error('url')); }
    const test = LINK_TEST && u.host === LINK_TEST, host = u.hostname.replace(/^\[|\]$/g, '');
    if (!/^https?:$/.test(u.protocol) || u.username || u.password || (u.port && !test) || (net.isIP(host) && !publicIp(host) && !test)) return no(new Error('адрес'));
    const lookup = (name, o, cb) => dns.lookup(name, { all: true }, (e, l) => {
      const good = e ? [] : l.filter((x) => publicIp(x.address));
      if (!good.length) return cb(e || new Error('внутренний адрес'));
      if (o.all) cb(null, good); else cb(null, good[0].address, good[0].family);
    });
    const req = (u.protocol === 'https:' ? https : http).request(u, { agent: false, ...(test ? {} : { lookup }), headers: { 'user-agent': 'Mozilla/5.0 (compatible; LinkPreview/1.0)', accept, 'accept-language': 'ru,en;q=0.8', 'accept-encoding': 'gzip, deflate, br' } });
    let done = false;
    const fin = (f, v) => { if (done) return; done = true; clearTimeout(t); req.destroy(); f(v); };
    const t = setTimeout(() => fin(no, new Error('время')), 6000);
    req.on('error', (e) => fin(no, e));
    req.on('response', (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        let next; try { next = new URL(res.headers.location, u).href; } catch { return fin(no, new Error('переход')); }
        if (!hops) return fin(no, new Error('переходы'));
        done = true; clearTimeout(t); req.destroy();
        return getPage(next, { max, accept, hops: hops - 1 }).then(ok, no);
      }
      if (res.statusCode !== 200) return fin(no, new Error('код ' + res.statusCode));
      const type = String(res.headers['content-type'] || '').toLowerCase(), enc = String(res.headers['content-encoding'] || ''), html = /html/.test(type);
      if (!html && +res.headers['content-length'] > max) return fin(no, new Error('большой файл'));
      const src = /gzip|deflate/.test(enc) ? res.pipe(zlib.createUnzip()) : /br/.test(enc) ? res.pipe(zlib.createBrotliDecompress()) : res;
      const buf = []; let n = 0;
      const end = () => fin(ok, { url: u.href, type, body: Buffer.concat(buf) });
      src.on('data', (c) => { buf.push(c); n += c.length; if (n > max) { if (html) end(); else fin(no, new Error('большой файл')); } });
      src.on('end', end); src.on('error', () => (html && n ? end() : fin(no, new Error('чтение')))); res.on('error', () => fin(no, new Error('чтение')));
    });
    req.end();
  });
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', mdash: '—', ndash: '–', hellip: '…' };
const unent = (s) => String(s || '').replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (all, k) => { if (k[0] !== '#') return ENT[k.toLowerCase()] ?? all; const c = /^#x/i.test(k) ? parseInt(k.slice(2), 16) : +k.slice(1); try { return String.fromCodePoint(c); } catch { return ''; } });
const oneLine = (s, max) => cleanText(unent(s), 2000).replace(/\s+/g, ' ').trim().slice(0, max);
function pageMeta({ url, type, body }) {
  let cs = /charset=["']?([\w-]+)/.exec(type)?.[1] || /<meta[^>]{0,200}charset=["']?([\w-]+)/i.exec(body.subarray(0, 4096).toString('latin1'))?.[1] || 'utf-8', html;
  try { html = new TextDecoder(cs).decode(body); } catch { html = body.toString('utf8'); }
  const og = {};
  for (const [tag] of html.matchAll(/<meta\s[^>]{1,3000}>/gi)) {
    const a = {}; for (const x of tag.matchAll(/([a-z:-]{2,20})\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) a[x[1].toLowerCase()] ??= x[2] ?? x[3] ?? x[4] ?? '';
    const k = (a.property || a.name || '').toLowerCase(); if (k && a.content && !(k in og)) og[k] = a.content;
  }
  const pick = (...k) => k.map((x) => og[x]).find((x) => x && x.trim()) || '';
  const img = unent(pick('og:image:secure_url', 'og:image', 'og:image:url', 'twitter:image', 'twitter:image:src')).trim();
  let pic = ''; try { if (img) pic = new URL(img, url).href; } catch { /* битая ссылка */ }
  return { title: oneLine(pick('og:title', 'twitter:title') || /<title[^>]{0,200}>([^<]{1,600})/i.exec(html)?.[1], 140), desc: oneLine(pick('og:description', 'twitter:description', 'description'), 220), site: oneLine(pick('og:site_name'), 40), pic };
}
const ytId = (u) => { const h = u.hostname.replace(/^(www|m|music)\./, ''); const v = h === 'youtu.be' ? u.pathname.slice(1) : h === 'youtube.com' ? u.searchParams.get('v') || /^\/(?:shorts|live|embed)\/([\w-]{11})/.exec(u.pathname)?.[1] : ''; return /^[\w-]{11}$/.test(v || '') ? v : ''; };
async function savePic(url) {
  const r = await getPage(url, { max: 1500e3, accept: 'image/webp,image/png,image/jpeg,image/gif;q=0.8' });
  const mime = /^image\/(png|jpeg|webp|gif)/.exec(r.type)?.[0]; if (!mime || r.body.length < 200) return null;
  const id = newId(), meta = { id, name: 'link.' + mime.slice(6), size: r.body.length, mime, ts: Date.now(), link: true };
  await fsp.writeFile(path.join(DIR_FILES, id), r.body); await fsp.writeFile(path.join(DIR_FILES, id + '.json'), JSON.stringify(meta));
  files.set(id, meta); return id;
}
const linkCache = new Map(); // адрес → готовая карточка, на час
let linkBusy = 0;
async function linkCard(url) {
  const c = linkCache.get(url);
  if (c && Date.now() - c.at < 3600e3 && (!c.card?.img || files.has(c.card.img))) { if (c.card?.img) addRef(c.card.img); return c.card; }
  const u = new URL(url), yt = ytId(u); let m;
  if (yt) {
    const j = JSON.parse((await getPage(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + yt)}`, { max: 65536, accept: 'application/json' })).body.toString('utf8'));
    m = { title: oneLine(j.title, 140), desc: oneLine(j.author_name, 80), site: 'YouTube', pic: `https://i.ytimg.com/vi/${yt}/hq720.jpg` };
  } else {
    const r = await getPage(url, { max: 600e3, accept: 'text/html,application/xhtml+xml' });
    if (!/html/.test(r.type)) throw new Error('не страница');
    m = pageMeta(r);
  }
  let card = null;
  if (m.title) {
    const img = m.pic ? await savePic(m.pic).catch(() => (yt ? savePic(`https://i.ytimg.com/vi/${yt}/mqdefault.jpg`).catch(() => null) : null)) : null;
    card = { url, title: m.title, desc: m.desc && m.desc !== m.title ? m.desc : '', site: m.site || u.hostname.replace(/^www\./, ''), ...(img ? { img } : {}), ...(yt ? { yt } : {}) };
  }
  linkCache.set(url, { at: Date.now(), card }); if (linkCache.size > 300) linkCache.delete(linkCache.keys().next().value);
  return card;
}
/** Карточка для первой ссылки сообщения: само сообщение уходит сразу, карточка догоняет. */
function linkLater(user, room, msg) {
  if (!SET.links || linkBusy >= 4) return;
  const url = /(?:^|[\s(])(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/.exec(msg.text.replace(/```[\s\S]*?```|`[^`\n]*`|\|\|[\s\S]*?\|\|/g, ' '))?.[1];
  if (!url || url.length > 1000 || /ZVP?1\./.test(url)) return; // приглашения никуда не отправляем
  const now = Date.now(); user.linkAt = (user.linkAt || []).filter((t) => now - t < 60e3); if (user.linkAt.length >= 15) return; user.linkAt.push(now);
  linkBusy++;
  linkCard(url).then((card) => {
    if (!card || !hist(room.id).includes(msg) || !msg.text.includes(url)) { if (card?.img) releaseFile(card.img); return; }
    msg.link = card; markDirty(room.id);
    broadcastRoom(room.id, { t: 'link', room: room.id, id: msg.id, link: card });
  }).catch(() => {}).finally(() => { linkBusy--; });
}

// ---------- «Собрать в игру» ----------
const GATHER_LATE = 15 * 60e3, GATHER_LIFE = 3 * 3600e3;
const gathersFor = (u) => SET.gathers.filter((g) => canAccess(u, roomById(g.room))).map((g) => ({ ...g, ans: Object.fromEntries(Object.entries(g.ans).map(([id, a]) => [id, { ...a, name: knownName(id)?.name || '?' }])) }));
function pushGathers(extra = {}) { saveSet(); for (const u of users.values()) send(u.ws, { t: 'gathers', list: gathersFor(u), ...extra }); }
const gatherN = (g) => Object.values(g.ans).filter((a) => a.s === 'go' || a.s === 'late').length;
function gatherCheck(g) {
  if (g.done || gatherN(g) < g.need) return {};
  g.done = Date.now(); return { ready: g.id };
}
setInterval(() => {
  const now = Date.now();
  for (const g of SET.gathers) for (const [id, a] of Object.entries(g.ans)) {
    if (a.s !== 'late' || a.p || now < a.ts + GATHER_LATE) continue;
    a.p = 1; const u = users.get(id); if (u && u.voice !== g.room) send(u.ws, { t: 'gather_ping', id: g.id });
  }
  const keep = SET.gathers.filter((g) => rooms.some((r) => r.id === g.room) && now < (g.done ? g.done + 3600e3 : g.ts + GATHER_LIFE));
  if (keep.length !== SET.gathers.length) { SET.gathers = keep; pushGathers(); }
}, 10e3).unref();

// ---------- временные комнаты: исчезают, когда все вышли ----------
const TMP_WAIT = +(process.env.ZV_TMP_WAIT || 60e3), TMP_NEW = 10 * 60e3; // минута — чтобы пережить обрыв связи; в новую есть 10 минут зайти
function newRoom(user, name, { pass = '', cat = '', tmp = false, kind = '' } = {}) {
  const room = { id: newId(), name, by: user.id, ...(kind ? { kind, ...(kind === 'forum' ? { topics: [] } : {}) } : {}), ...(tmp && !kind ? { tmp: 1, at: Date.now() } : {}) };
  if (cat) room.cat = cat;
  setRoomPass(room, pass);
  rooms.push(room); saveRooms();
  user.unlocked.add(room.id);
  return room;
}
function dropChat(id) {
  for (const msg of hist(id)) { for (const f of msg.files || []) removeFile(f.id); if (msg.link?.img) releaseFile(msg.link.img); }
  history.delete(id); dirty.delete(id);
  fs.rm(path.join(DIR_HIST, id + '.json'), { force: true }, () => {});
}
function dropRoom(r) {
  rooms = rooms.filter((x) => x !== r); saveRooms();
  if (r.bg?.f) picKeep(r.bg.f, false);
  for (const t of r.topics || []) { dropChat(t.id); topicMap.delete(t.id); }
  dropChat(r.id);
  if (SET.gathers.some((g) => g.room === r.id)) { SET.gathers = SET.gathers.filter((g) => g.room !== r.id); pushGathers(); }
}
setInterval(() => {
  const now = Date.now(); let ch = false;
  for (const r of rooms.filter((x) => x.tmp)) {
    if (inCallOf(r.id).length) { r.used = 1; r.free = 0; continue; }
    if (SET.gathers.some((g) => g.room === r.id && !g.done)) { r.free = 0; continue; } // сюда ещё собираются
    r.free = r.free || now;
    if (now - r.free >= (r.used ? TMP_WAIT : TMP_NEW) && rooms.length > 1) { dropRoom(r); ch = true; log('временная комната закрыта'); }
  }
  if (ch) broadcastRooms();
}, Math.min(10e3, TMP_WAIT)).unref();

// ---------- итоги вечера ----------
// Пока в комнате хотя бы двое, раз в несколько секунд отмечаем, кто здесь, во что играет, что смотрят и показывают.
// Разошлись — в чат ложится карточка. Что было сказано, сервер не слышит и не хранит: только время.
const EVE = { tick: +(process.env.ZV_EVE_TICK || 5000), wait: +(process.env.ZV_EVE_WAIT || 5 * 60e3), min: +(process.env.ZV_EVE_MIN || 10 * 60e3) };
const eves = SET.eves && typeof SET.eves === 'object' ? SET.eves : {}; // незаконченные вечера переживают перезапуск
if (SET.eves) { delete SET.eves; saveSet(); }
const gameOf = (id) => /^(?:Играет в|Playing|Spielt) (.{1,60})$/.exec(SET.status[id]?.text || '')?.[1];
function eveTick() {
  const now = Date.now(), by = new Map();
  if (SET.eve === 'off') { for (const id in eves) delete eves[id]; return; }
  for (const u of users.values()) if (u.voice && (!u.voice.startsWith('dm_') || dms[u.voice]?.group)) { if (!by.has(u.voice)) by.set(u.voice, []); by.get(u.voice).push(u); }
  for (const [id, l] of by) {
    const r = roomById(id); if (l.length < 2 || !r) continue;
    const e = (eves[id] ||= { a: now, s: 0, max: 0, who: {}, g: {}, w: {}, x: {} }), dt = e.b && now - e.b <= EVE.tick * 3 ? now - e.b : 0;
    e.b = now; e.s += dt; e.max = Math.max(e.max, l.length); e.n = dms[id]?.name || r.name; e.lock = !!r.hash;
    const w = watches.get(id), gs = new Map(), add = (o, k) => { if (o[k] !== undefined || Object.keys(o).length < 40) o[k] = (o[k] || 0) + dt; };
    if (w) add(e.w, w.kind === 'yt' ? 'YouTube' : cleanText(w.name, 80) || 'Видео');
    for (const u of l) {
      const p = (e.who[u.id] ||= { s: 0, v: 0, k: 0, p: [] }), last = p.p[p.p.length - 1], g = gameOf(u.id);
      p.n = u.name; p.c = u.color; p.s += dt;
      if (last && dt && last[1] === now - dt) last[1] = now; else if (p.p.length < 24) p.p.push([now, now]);
      if (u.screen && w?.host !== u.id) add(e.x, u.id);
      if (g) gs.set(g, [...(gs.get(g) || []), u.id]);
    }
    for (const [g, ids] of gs) { if (!e.g[g] && Object.keys(e.g).length >= 40) continue; const x = (e.g[g] ||= { s: 0, w: {} }); x.s += dt; for (const i of ids) x.w[i] = 1; }
  }
  for (const [id, e] of Object.entries(eves)) if (now - e.b >= EVE.wait) { delete eves[id]; if (e.s >= EVE.min) try { eveSend(id, e); } catch (x) { log('eve', x.message); } }
}
setInterval(eveTick, EVE.tick).unref();
const eveWho = (u) => eves[u.voice]?.who[u.id];
function speakEnd(u) { if (u.spAt) { const p = eveWho(u); if (p) p.v += Math.min(Date.now() - u.spAt, 180e3); u.spAt = 0; } }
const hm = (ms) => { const m = Math.max(1, Math.round(ms / 60e3)); return m < 60 ? `${m} мин` : `${Math.floor(m / 60)} ч${m % 60 ? ` ${m % 60} мин` : ''}`; };
function eveSend(id, e) {
  const from = roomById(id); let r = from;
  // куда: в чат той же комнаты или в одну выбранную. Из комнаты под паролем и из группы итоги не выходят
  if (!id.startsWith('dm_') && !e.lock && SET.eve) r = rooms.find((x) => x.id === SET.eve && x.kind !== 'forum') || from;
  if (!r) return; // временная комната уже закрыта, а отдельной комнаты для итогов нет
  const who = Object.entries(e.who).filter(([, p]) => p.s > 0).sort((a, b) => b[1].s - a[1].s), top = (k, min) => { const l = who.filter(([, p]) => p[k] >= min).sort((a, b) => b[1][k] - a[1][k])[0]; return l && who.length > 1 ? [l[0], Math.round(l[1][k])] : undefined; };
  const rel = (t) => Math.round((t - e.a) / 1000), most = (o, min, n) => Object.entries(o).filter(([, s]) => s >= min).sort((a, b) => b[1] - a[1]).slice(0, n);
  const h = from ? hist(from.id).filter((m) => m.ts >= e.a && m.ts <= e.b + EVE.tick && !m.eve) : [];
  const eve = {
    a: e.a, b: e.b, s: Math.round(e.s / 1000), max: e.max, r: id, rn: r === from ? undefined : e.n, wn: who.length,
    who: who.slice(0, 20).map(([i, p]) => ({ id: i, n: p.n, c: p.c, s: Math.round(p.s / 1000), p: p.p.map(([x, y]) => [rel(x), rel(y)]) })),
    g: Object.entries(e.g).filter(([, x]) => x.s >= EVE.min / 2).sort((a, b) => b[1].s - a[1].s).slice(0, 5).map(([n, x]) => ({ n, s: Math.round(x.s / 1000), w: Object.keys(x.w).slice(0, 20) })),
    w: most(e.w, EVE.min / 5, 4).map(([n]) => n), x: most(e.x, EVE.min / 5, 6).map(([i]) => i),
    m: h.length, ph: h.reduce((n, m) => n + (m.files || []).filter((f) => /^image\//.test(f.mime || '')).length, 0),
    mom: h.filter((m) => m.voice?.mom).slice(-5).map((m) => [m.id, m.ts]), v: top('v', EVE.min / 10), k: top('k', 3),
  };
  const msg = { id: newId(), room: r.id, ts: Date.now(), author: { id: 'srv', name: SET.name, color: SET.color }, files: [], eve, text: `Итоги${eve.rn ? ` комнаты «${eve.rn}»` : ''}: ${hm(e.s)}. Были: ${who.slice(0, 20).map(([, p]) => p.n).join(', ')}` };
  hist(r.id).push(msg); markDirty(r.id);
  if (r.dm) { dmTouch(r.id); for (const i of r.dm) { const u = users.get(i); if (u) send(u.ws, { t: 'dms', dms: dmsPayload(u) }); } }
  broadcastRoom(r.id, { t: 'msg', m: msg });
}

// ---------- повторяющиеся события ----------
const REP = new Set(['d', 'w', '2w', 'm']);
const cleanTz = (z) => { try { new Intl.DateTimeFormat('en', { timeZone: z }); return typeof z === 'string' && z.length < 50 ? z : ''; } catch { return ''; } };
// сдвиг пояса в этот момент: «каждую пятницу в 21:00» остаётся в 21:00 и после перевода часов
function tzOff(ts, tz) {
  if (!tz) return 0;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' }).formatToParts(ts).map((x) => [x.type, +x.value]));
  return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ts / 1000) * 1000;
}
function nextTs(e) {
  const wall = new Date(e.ts + tzOff(e.ts, e.tz));
  if (e.rep === 'm') { const d = e.day || wall.getUTCDate(), y = wall.getUTCFullYear(), m = wall.getUTCMonth() + 1; wall.setUTCDate(1); wall.setUTCMonth(m); wall.setUTCDate(Math.min(d, new Date(Date.UTC(y, m + 1, 0)).getUTCDate())); }
  else wall.setUTCDate(wall.getUTCDate() + { d: 1, w: 7, '2w': 14 }[e.rep]);
  const guess = wall.getTime() - tzOff(e.ts, e.tz);
  return wall.getTime() - tzOff(guess, e.tz);
}
// номер у следующего раза новый: приложения помнят, о каких событиях уже напомнили
function moveOn(e, now = Date.now()) { do e.ts = nextTs(e); while (e.ts <= now); e.id = newId(); delete e.n1; delete e.n2; e.going = []; }

// события: напоминание за 15 минут и в момент начала
const eventsPayload = () => SET.events.map(({ n1, n2, ...e }) => e);
setInterval(() => {
  const now = Date.now(); let ch = false;
  for (const e of SET.events) {
    if (!e.n1 && now >= e.ts - 15 * 60e3 && now < e.ts) { e.n1 = 1; ch = true; broadcast({ t: 'event_alert', ev: e, soon: true }); }
    if (!e.n2 && now >= e.ts) { e.n2 = 1; e.n1 = 1; ch = true; broadcast({ t: 'event_alert', ev: e, soon: false }); }
  }
  const keep = SET.events.filter((e) => e.rep || now < e.ts + 6 * 3600e3), again = keep.filter((e) => e.rep && now > e.ts + 3 * 3600e3);
  for (const e of again) moveOn(e, now);
  if (again.length || keep.length !== SET.events.length) { SET.events = keep.sort((a, b) => a.ts - b.ts); ch = true; broadcast({ t: 'events', events: eventsPayload() }); }
  if (ch) saveSet();
}, 20e3).unref();
const PROBLEMS = new Set(['nomic', 'silent', 'net']);
const REACTIONS = new Set(['👍', '❤️', '😂', '😮', '😢', '🔥', '👎', '🎉', '🤔', '👀']);
const canAccess = (u, r) => !!r && (r.up ? canAccess(u, r.up) : r.dm ? r.dm.includes(u.id) : !(SET.roomBans[r.id] || []).includes(u.id) && (!r.hash || u.unlocked.has(r.id) || (SET.access[u.id] || []).includes(r.id)));
const presence = () => [...users.values()].map(pub);
const packsOut = () => SET.packs.map((p) => ({ id: p.id, name: p.name, by: p.by, byId: p.byId, list: p.list.map((s) => s.f) }));
// когда: «через столько-то» считаем по часам сервера, у людей они бывают неверные
const whenTs = (m) => (Number(m.in) > 0 ? Date.now() + Math.round(Number(m.in)) : Math.round(Number(m.ts) || 0));
const laterOut = (id) => ({ t: 'later', now: Date.now(), later: SET.later.filter((x) => x.by === id).sort((a, b) => a.ts - b.ts), reminds: SET.reminds.filter((x) => x.by === id && !x.due).sort((a, b) => a.ts - b.ts) });
/** Отправить отложенное от имени автора, даже если он сейчас не в сети. */
function sendLater(x, u = users.get(x.by)) {
  const n = SET.names[x.by]; if (!n || SET.bans[x.by]) return;
  u = u || { id: x.by, name: n.name, color: n.color || '#888888', unlocked: new Set(), conns: new Set(), voice: null, ws: { readyState: 3, send() {} } };
  handle(u, { t: 'msg', room: x.room, text: x.text, files: x.files, reply: x.reply }, { ws: u.ws });
}
function remindGo(x) { const u = users.get(x.by); if (!u) { x.due = 1; return false; } send(u.ws, { t: 'remind', id: x.id, room: x.room, mid: x.mid, m: x.m, ts: x.ts }); return true; }
setInterval(() => {
  const now = Date.now(), go = SET.later.filter((x) => x.ts <= now), rm = SET.reminds.filter((x) => x.ts <= now && !x.due); if (!go.length && !rm.length) return;
  const who = new Set([...go, ...rm].map((x) => x.by));
  SET.later = SET.later.filter((x) => !go.includes(x)); const done = new Set(rm.filter(remindGo)); SET.reminds = SET.reminds.filter((x) => !done.has(x)); saveSet();
  for (const x of go) try { sendLater(x); } catch (e) { log('later', e.message); }
  for (const id of who) { const u = users.get(id); if (u) send(u.ws, laterOut(id)); }
}, +(process.env.ZV_LATER_TICK || 3000)).unref();
// сколько идёт разговор в каждой комнате, в секундах: часы у людей бывают неверные, поэтому время не присылаем
const talkAt = new Map();
function talks() {
  const on = new Set([...users.values()].map((u) => u.voice).filter(Boolean)), now = Date.now(), out = {};
  for (const id of talkAt.keys()) if (!on.has(id)) talkAt.delete(id);
  for (const id of on) { if (!talkAt.has(id)) talkAt.set(id, now); if (!id.startsWith('dm_')) out[id] = Math.floor((now - talkAt.get(id)) / 1000); }
  return out;
}
const broadcastPresence = () => broadcast({ t: 'presence', users: presence(), talk: talks() });
// все участники сервера, в том числе не в сети: чтобы им можно было написать (как в Discord)
const MEMBER_DAYS = 90;
function members() {
  const since = Date.now() - MEMBER_DAYS * 864e5;
  return Object.entries(SET.names)
    .filter(([id, n]) => !SET.bans[id] && Math.max(seen[id] || 0, n.ts || 0) > since)
    .map(([id, n]) => ({ id, name: n.name, color: n.color, av: n.av || undefined, role: SET.roles[id] || null, lastSeen: seen[id] || n.ts || 0, stext: SET.status[id]?.text || '' }))
    .sort((a, b) => b.lastSeen - a.lastSeen).slice(0, 500);
}
const broadcastMembers = () => broadcast({ t: 'members', members: members() });
// последние сообщения коротко: карточки и списки показывают их, не загружая всю историю
const brief = (m) => { const f = m.files?.[0]; if (m.eve) return { id: m.id, a: m.author.id, n: m.author.name, c: m.author.color, ts: m.ts, t: m.text.slice(0, 140), k: '', eve: [m.eve.a, m.eve.b, m.eve.s, m.eve.wn] }; if (m.st) return { id: m.id, a: m.author.id, n: m.author.name, c: m.author.color, ts: m.ts, t: '', k: 'sticker' }; return { id: m.id, a: m.author.id, n: m.author.name, c: m.author.color, ts: m.ts, t: (m.text || m.poll?.q || (f && !m.voice ? f.name : '') || '').slice(0, 140), k: m.text ? '' : m.poll ? 'poll' : m.voice ? 'voice' : f ? (/^image\//.test(f.mime || '') ? 'photo' : /^video\//.test(f.mime || '') ? 'video' : 'file') : '' }; };
// последние фото комнаты: из них складывается карточка «Пока вас не было»
function picsOf(h) {
  const o = [];
  for (let i = h.length - 1; i >= 0 && i > h.length - 300 && o.length < 3; i--) for (const f of h[i].files || []) if (o.length < 3 && AV_FILE.test(f.mime || '') && files.has(f.id)) o.push({ f: f.id, m: h[i].id, ts: h[i].ts });
  return o.length ? o : undefined;
}
// ---------- темы обсуждений ----------
const atOf = (t, id) => Math.max(t.ats?.[id] || 0, t.ats?.['*']?.[1] !== id ? t.ats?.['*']?.[0] || 0 : 0);
const topicOut = (u, t) => ({ id: t.id, title: t.title, by: t.by, ts: t.ts, pin: t.pin, closed: t.closed, n: t.n || 0, txt: t.txt || '', pic: t.pic, last: t.last, lastTs: t.lastTs || t.ts, at: atOf(t, u.id) || undefined });
const topicSort = (a, b) => (b.pin || 0) - (a.pin || 0) || (b.lastTs || b.ts) - (a.lastTs || a.ts);
/** Карточка темы хранит всё, что видно в списке: чтобы показать список, истории тем открывать не нужно. */
function topicSync(r, msg) {
  const t = r.tp, h = hist(r.id), last = h[h.length - 1], f = h.find((x) => x.id === t.first);
  t.n = h.length - (f ? 1 : 0); t.last = last ? brief(last) : undefined; t.lastTs = last ? last.ts : t.ts;
  t.txt = f ? (f.text || f.poll?.q || '').slice(0, 240) : ''; t.pic = f?.files?.find((x) => AV_FILE.test(x.mime || '') && !x.expired)?.id;
  for (const a of msg?.at || []) (t.ats ||= {})[a.id] = a.id === '*' ? [msg.ts, msg.author.id] : msg.ts;
  saveRooms();
}
function sendTopic(r, extra = {}) { for (const u of users.values()) if (canAccess(u, r.up)) send(u.ws, { t: 'topic', room: r.up.id, topic: topicOut(u, r.tp), tn: r.up.topics.length, ...extra }); }
const roomsPayload = (u) => rooms.map((r) => {
  const access = canAccess(u, r);
  if (r.kind === 'forum') {
    const l = access ? [...r.topics].sort(topicSort) : [], bans = SET.roomBans[r.id] || [], last = l.reduce((a, t) => (t.last && (!a || t.last.ts > a.ts) ? t.last : a), null);
    return { id: r.id, name: r.name, kind: r.kind, topic: r.topic || '', cat: r.cat || '', icon: r.icon || undefined, bg: r.bg || undefined, by: r.by || null, locked: !!r.hash, access, lastTs: 0, last: last ? [last] : undefined,
      topics: l.slice(0, TOPICS_SEND).map((t) => topicOut(u, t)), tn: l.length, banned: bans.includes(u.id), bans: can(u, 'room_ban') ? bans.map((id) => ({ id, name: knownName(id)?.name || '?' })) : undefined };
  }
  const h = access ? hist(r.id) : []; const last = h[h.length - 1];
  const bans = SET.roomBans[r.id] || [];
  return { id: r.id, name: r.name, kind: r.kind, topic: r.topic || '', cat: r.cat || '', icon: r.icon || undefined, bg: r.bg || undefined, by: r.by || null, locked: !!r.hash, access, lastTs: last ? last.ts : 0, at: lastAt(h, u.id) || undefined, tmp: r.tmp || undefined, last: h.length ? h.slice(-4).map(brief) : undefined, pics: picsOf(h),
    banned: bans.includes(u.id), bans: can(u, 'room_ban') ? bans.map((id) => ({ id, name: knownName(id)?.name || '?' })) : undefined };
});
function broadcastRooms() { for (const u of users.values()) send(u.ws, { t: 'rooms', rooms: roomsPayload(u) }); }
function broadcastRoom(roomId, obj, except) {
  const r = roomById(roomId); const s = JSON.stringify(obj);
  for (const u of users.values()) if (u !== except && canAccess(u, r) && u.ws.readyState === 1) u.ws.send(s);
}

function leaveVoice(user) {
  const was = user.voice; speakEnd(user);
  user.voice = null; user.voiceConn = null; user.screen = false; user.cam = false; user.rec = false; user.smuted = false; user.mom = false;
  if (was && !inCallOf(was).length) watches.delete(was);
  else if (was && watches.get(was)?.kind === 'local' && watches.get(was).host === user.id) {
    watches.delete(was); toVoice(was, { t: 'wt', room: was, w: null, by: user.name, act: 'stop' });
  }
  // звонивший положил трубку до ответа — убираем звонок у собеседника
  if (was && dms[was]?.group) {
    // последний вышел из группового звонка — у остальных перестаёт звонить
    if (!inCallOf(was).length) for (const id of dms[was].who) { const o = users.get(id); if (o && o !== user) send(o.ws, { t: 'ring_end', room: was, reason: 'cancel', from: pub(user) }); }
  } else if (was && was.startsWith('dm_') && dms[was]) {
    const other = users.get(dms[was].who.find((x) => x !== user.id));
    if (other && other.voice !== was) send(other.ws, { t: 'ring_end', room: was, reason: 'cancel', from: pub(user) });
  }
}
function iceFor(uid) {
  if (!HAS_TURN) return [{ urls: ['stun:stun.l.google.com:19302'] }];
  const username = `${Math.floor(Date.now() / 1000) + 48 * 3600}:${uid}`;
  const credential = crypto.createHmac('sha1', CFG.turnSecret).update(username).digest('base64');
  const more = mainSide?.ice() || []; // ретранслятор запасного: если основной пропадёт, разговор перейдёт на него сам
  return [
    ...(more.length ? [more[parseInt(sha(uid).slice(0, 4).replace(/\W/g, ''), 36) % more.length || 0]] : []),
    { urls: [`stun:${CFG.publicIp}:3478`] },
    { urls: [`turn:${CFG.publicIp}:3478?transport=udp`, `turn:${CFG.publicIp}:3478?transport=tcp`], username, credential },
  ];
}

function handle(user, m, conn) {
  switch (m.t) {
    case 'ping': return send(conn.ws, { t: 'pong', n: m.n });
    case 'profile': {
      user.name = cleanName(m.name); user.color = cleanColor(m.color);
      SET.names[user.id] = { ...(SET.names[user.id] || {}), name: user.name, color: user.color }; setAv(user.id, m, true); setHi(user.id, m.hi); saveSet();
      return broadcastPresence();
    }
    case 'unlock': {
      const r = roomById(m.room);
      if (!r || r.up) return;
      if ((user.unlockFails || 0) >= 10) return send(user.ws, { t: 'unlock', room: r.id, ok: false, reason: 'limit' });
      if (!checkRoomPass(r, m.pass)) { user.unlockFails = (user.unlockFails || 0) + 1; return send(user.ws, { t: 'unlock', room: r.id, ok: false }); }
      user.unlocked.add(r.id);
      SET.access[user.id] = [...new Set([...(SET.access[user.id] || []), r.id])]; saveSet();
      send(user.ws, { t: 'unlock', room: r.id, ok: true });
      return send(user.ws, { t: 'rooms', rooms: roomsPayload(user) });
    }
    case 'join_voice': {
      const r = roomById(m.room);
      if (!r) return;
      if (!canAccess(user, r)) return send(user.ws, { t: 'notice', text: r.dm ? 'Это не ваш чат' : (SET.roomBans[r.id] || []).includes(user.id) ? 'Вам закрыт доступ в эту комнату' : 'Нужен пароль комнаты' });
      if (r.kind || r.up) return send(user.ws, { t: 'notice', text: 'Это текстовая комната, говорить в ней нельзя' });
      let callee = null, ringList = [];
      if (r.group) {
        // групповой звонок: звоним всем, кто в сети и ещё не в разговоре; если разговор уже идёт — просто присоединяемся
        const others = r.dm.filter((x) => x !== user.id).map((x) => users.get(x)).filter(Boolean);
        if (!inCallOf(r.id).some((u) => u !== user)) {
          if (!others.length) return send(user.ws, { t: 'ring_end', room: r.id, reason: 'offline' });
          ringList = others.filter((o) => o.voice !== r.id);
        }
      } else if (r.dm) {
        // личный звонок: собеседник должен быть в сети, ему уходит «звонок»
        callee = users.get(r.dm.find((x) => x !== user.id));
        if (!callee) return send(user.ws, { t: 'ring_end', room: r.id, reason: 'offline' });
      }
      // голос — только на одном устройстве: прежнее выходит из разговора
      if (user.voiceConn && user.voiceConn !== conn) { send(user.voiceConn.ws, { t: 'voice_moved' }); if (user.voice) leaveVoice(user, true); }
      if (user.voice && user.voice !== r.id) leaveVoice(user);
      user.voice = r.id; user.voiceConn = conn; user.muted = !!m.muted; user.deaf = !!m.deaf; user.screen = false; user.cam = false; user.rec = false;
      if (watches.has(r.id)) send(conn.ws, { t: 'wt', room: r.id, w: wtNow(watches.get(r.id)) });
      if (callee && callee.voice !== r.id) send(callee.ws, { t: 'ring', room: r.id, from: pub(user), video: !!m.video });
      for (const o of ringList) send(o.ws, { t: 'ring', room: r.id, from: pub(user), video: !!m.video, group: { name: dms[r.id].name, color: dms[r.id].color, n: r.dm.length } });
      // ответили на одном устройстве — на остальных звонок прекращается
      if (r.dm) for (const c of user.conns) if (c !== conn) send(c.ws, { t: 'ring_end', room: r.id, reason: 'answered' });
      return broadcastPresence();
    }
    case 'leave_voice': {
      if (!user.voice || user.voiceConn !== conn) return;
      leaveVoice(user);
      return broadcastPresence();
    }
    case 'ring_end': {
      // собеседник отклонил звонок
      const r = roomById(m.room);
      if (!r || !r.dm || !canAccess(user, r)) return;
      if (r.group) {
        // в группе отказ одного не кончает звонок — остальным просто сообщаем
        for (const o of inCallOf(r.id)) send(o.ws, { t: 'call_decline', room: r.id, from: pub(user), busy: m.reason === 'busy' });
        for (const c of user.conns) if (c !== conn) send(c.ws, { t: 'ring_end', room: r.id, reason: 'answered' });
        return;
      }
      const other = users.get(r.dm.find((x) => x !== user.id));
      if (other && other.voice === r.id) send(other.ws, { t: 'ring_end', room: r.id, reason: m.reason === 'busy' ? 'busy' : 'decline' });
      for (const c of user.conns) if (c !== conn) send(c.ws, { t: 'ring_end', room: r.id, reason: 'answered' });
      return;
    }
    case 'state': {
      if (user.voice && user.voiceConn !== conn) return; // состояние голоса задаёт устройство, которое в разговоре
      user.muted = !!m.muted || !!user.smuted; user.deaf = !!m.deaf;
      user.problem = PROBLEMS.has(m.problem) ? m.problem : null;
      user.screen = !!m.screen;
      user.cam = !!m.cam;
      user.pc = !!m.pc;
      user.noink = !!m.noink; // показывает экран и не хочет, чтобы на нём рисовали
      user.mom = !!m.mom; // помнит последнюю минуту разговора — это видно всем
      if (!!m.rec !== !!user.rec && user.voice) { user.rec = !!m.rec; toVoice(user.voice, { t: 'rec', from: pub(user), on: user.rec }, user); }
      return broadcastPresence();
    }
    case 'speaking': {
      if (!user.voice || user.voiceConn !== conn) return;
      if (!m.on) speakEnd(user); else user.spAt = user.spAt || Date.now();
      return broadcast({ t: 'speaking', id: user.id, on: !!m.on }, user);
    }
    case 'signal': {
      const to = users.get(m.to);
      if (!to || !user.voice || user.voiceConn !== conn || to.voice !== user.voice || !to.voiceConn) return;
      return send(to.voiceConn.ws, { t: 'signal', from: user.id, data: m.data });
    }
    case 'msg': {
      const room = roomById(m.room);
      if (!canAccess(user, room)) return;
      if (room.kind === 'forum') return send(user.ws, { t: 'notice', text: 'Здесь пишут в темах. Если тем не видно, обновите Rumpus' });
      if (room.tp?.closed && !can(user, 'msg_del') && hasOwner()) return send(user.ws, { t: 'notice', text: 'Тема закрыта, писать в неё нельзя' });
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
      let poll = null;
      if (m.poll && typeof m.poll === 'object' && !fwd) {
        const q = cleanText(m.poll.q, 200).trim();
        const opts = (Array.isArray(m.poll.opts) ? m.poll.opts : []).map((o) => cleanText(o, 100).trim()).filter(Boolean).slice(0, 10);
        if (!q || opts.length < 2) return;
        poll = { q, multi: !!m.poll.multi, opts: opts.map((t) => ({ t, v: [] })) };
      }
      if (fwd && src.poll) poll = { ...src.poll, opts: src.poll.opts.map((o) => ({ t: o.t, v: [] })) };
      // стикер из пака: отдельное сообщение без текста
      let st = null;
      if (typeof m.st === 'string' && !fwd) { const p = SET.packs.find((x) => x.list.some((s) => s.f === m.st)); if (p) { st = { f: m.st, p: p.id }; text = ''; fl = []; poll = null; } }
      if (fwd && src.st) st = { ...src.st };
      const eve = (fwd && src.eve) || null;
      if (!text && !fl.length && !poll && !st) return;
      const msg = { id: newId(), room: room.id, ts: Date.now(), author: { id: user.id, name: user.name, color: user.color }, text, files: fl };
      if (fwd) { msg.fwd = { name: cleanName(fwd.name), color: cleanColor(fwd.color) }; if (src.voice) msg.voice = src.voice; }
      if (poll) msg.poll = poll;
      if (st) msg.st = st;
      if (eve) msg.eve = eve;
      const at = mentions(text, room); if (at) msg.at = at;
      // ответ: снимок исходного сообщения из этой же переписки
      if (typeof m.reply === 'string') {
        const o = hist(room.id).find((x) => x.id === m.reply);
        if (o) {
          const f0 = (o.files || [])[0];
          const kind = o.eve ? 'eve' : o.st ? 'sticker' : o.voice ? 'voice' : f0 ? (/^image\//.test(f0.mime || '') ? 'photo' : /^video\//.test(f0.mime || '') ? 'video' : 'file') : '';
          msg.reply = { id: o.id, author: { id: o.author.id, name: o.author.name, color: o.author.color }, text: o.eve ? '' : (o.text || '').slice(0, 200), kind, fname: f0 ? f0.name : '' };
        }
      }
      // голосовое: длительность и форма волны (до 64 столбиков 0..31)
      if (m.voice && fl.length === 1 && /^audio\//.test(fl[0].mime || '')) {
        const dur = Math.max(0, Math.min(3600, Number(m.voice.dur) || 0));
        const wave = (Array.isArray(m.voice.wave) ? m.voice.wave : []).slice(0, 64).map((x) => Math.max(0, Math.min(31, Math.round(Number(x) || 0))));
        msg.voice = { dur: Math.round(dur * 10) / 10, wave };
        // «Сохранить момент»: кусок разговора, подписываем, кто в нём был
        if (m.voice.mom && user.voice === room.id) msg.voice.mom = inCallOf(room.id).map((u) => u.name).slice(0, 12);
      }
      hist(room.id).push(msg); markDirty(room.id);
      if (room.tp) { if (m.first && !room.tp.first) room.tp.first = msg.id; topicSync(room, msg); }
      if (room.dm) {
        // собеседник мог ещё не знать про этот чат — обновим список у обоих
        const d = dms[room.id];
        d.delivered = d.delivered || {}; d.read = d.read || {};
        d.read[user.id] = msg.ts; // своё сообщение — значит, всё до него прочитано
        for (const id of room.dm) if (id !== user.id && users.has(id)) d.delivered[id] = msg.ts;
        dmTouch(room.id, user);
        for (const id of room.dm) { const u = users.get(id); if (u) send(u.ws, { t: 'dms', dms: dmsPayload(u) }); }
      }
      broadcastRoom(room.id, { t: 'msg', m: msg, up: room.up?.id, nonce: typeof m.nonce === 'string' ? m.nonce.slice(0, 40) : undefined });
      return text.includes('://') ? linkLater(user, room, msg) : undefined;
    }
    case 'history': {
      if (!canAccess(user, roomById(m.room))) return send(conn.ws, { t: 'history', room: m.room, msgs: [], more: false, denied: true });
      const h = hist(m.room);
      let end = h.length;
      if (m.before) { const i = h.findIndex((x) => x.id === m.before); if (i >= 0) end = i; }
      const start = Math.max(0, end - 60);
      return send(conn.ws, { t: 'history', room: m.room, msgs: h.slice(start, end), more: start > 0, before: m.before || null });
    }
    case 'edit': {
      const h = canAccess(user, roomById(m.room)) && hist(m.room);
      const msg = h && h.find((x) => x.id === m.id);
      if (!msg || msg.author.id !== user.id || msg.st || msg.eve) return;
      const text = cleanText(m.text, 4000).trim();
      if (!text && !(msg.files || []).length) return;
      msg.text = text; msg.edited = Date.now(); markDirty(m.room);
      const at = mentions(text, roomById(m.room)); if (at) msg.at = at; else delete msg.at;
      if (msg.link && !text.includes(msg.link.url)) { if (msg.link.img) releaseFile(msg.link.img); delete msg.link; }
      broadcastRoom(m.room, { t: 'edit', room: m.room, id: msg.id, text, edited: msg.edited, at: msg.at, link: msg.link || null });
      const er = roomById(m.room); if (er.tp) { topicSync(er); sendTopic(er); }
      return text.includes('://') && !msg.link ? linkLater(user, roomById(m.room), msg) : undefined;
    }
    case 'del': {
      const h = canAccess(user, roomById(m.room)) && hist(m.room);
      const i = h ? h.findIndex((x) => x.id === m.id) : -1;
      // своё — всегда; в личном чате можно удалить у обоих и чужое
      if (i < 0 || (h[i].author.id !== user.id && !roomById(m.room).dm && !can(user, 'msg_del'))) return;
      const [msg] = h.splice(i, 1); markDirty(m.room);
      for (const f of msg.files || []) releaseFile(f.id);
      if (msg.link?.img) releaseFile(msg.link.img);
      broadcastRoom(m.room, { t: 'del', room: m.room, id: m.id });
      const dr = roomById(m.room); if (dr.tp) { topicSync(dr); sendTopic(dr); }
      return;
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
    case 'vote': {
      const r = roomById(m.room);
      const msg = canAccess(user, r) && hist(r.id).find((x) => x.id === m.id);
      const o = msg?.poll?.opts[m.opt];
      if (!o) return;
      const had = o.v.includes(user.id);
      if (!msg.poll.multi) for (const x of msg.poll.opts) x.v = x.v.filter((id) => id !== user.id);
      else o.v = o.v.filter((id) => id !== user.id);
      if (!had) o.v.push(user.id);
      markDirty(r.id);
      return broadcastRoom(r.id, { t: 'poll', room: r.id, id: msg.id, poll: msg.poll });
    }
    case 'pin': {
      const r = roomById(m.room);
      const msg = canAccess(user, r) && hist(r.id).find((x) => x.id === m.id);
      if (!msg) return;
      if (m.on) msg.pin = { by: user.name, ts: Date.now() }; else delete msg.pin;
      markDirty(r.id);
      return broadcastRoom(r.id, { t: 'pin', room: r.id, id: msg.id, pin: msg.pin || null, by: user.name });
    }
    case 'pins': {
      const r = roomById(m.room);
      if (!canAccess(user, r)) return;
      return send(conn.ws, { t: 'pins', room: r.id, msgs: hist(r.id).filter((x) => x.pin).slice(-50).reverse() });
    }
    case 'search': {
      const q = cleanText(m.q, 100).trim().toLowerCase();
      if (q.length < 2) return send(conn.ws, { t: 'search', q, results: [] });
      const one = m.room && roomById(m.room), list = !m.room ? allChats() : one?.kind === 'forum' ? one.topics.map((t) => topicRoom(t.id)) : [one];
      const out = [];
      for (const r of list) {
        if (!r || !canAccess(user, r)) continue;
        for (const x of hist(r.id)) if ((x.text || '').toLowerCase().includes(q) || (x.poll?.q || '').toLowerCase().includes(q) || (x.files || []).some((f) => f.name.toLowerCase().includes(q))) out.push(x);
      }
      out.sort((a, b) => b.ts - a.ts);
      const res = out.slice(0, 60), tps = [...new Set(res.map((x) => x.room))].map((id) => topicMap.get(id)).filter(Boolean).map((x) => ({ ...topicOut(user, x.t), up: x.r.id }));
      return send(conn.ws, { t: 'search', q, room: m.room || null, results: res, topics: tps.length ? tps : undefined });
    }
    case 'status': {
      if (m.mode !== undefined) user.mode = MODES.has(m.mode) ? m.mode : null;
      if (typeof m.text === 'string') {
        const text = cleanText(m.text, 60).replace(/\s+/g, ' ').trim();
        if (text) SET.status[user.id] = { text }; else delete SET.status[user.id];
        saveSet(); broadcastMembers();
      }
      return broadcastPresence();
    }
    case 'event_create': {
      const title = cleanText(m.title, 100).replace(/\s+/g, ' ').trim();
      const ts = Math.round(Number(m.ts) || 0);
      if (!title || ts < Date.now() - 60e3 || ts > Date.now() + 366 * 864e5) return send(user.ws, { t: 'notice', text: 'Укажите название и время в будущем' });
      if (SET.events.length >= 50) return send(user.ws, { t: 'notice', text: 'Слишком много событий — удалите прошедшие' });
      const room = rooms.find((r) => r.id === m.room) ? m.room : null;
      const rep = REP.has(m.rep) ? m.rep : null, tz = rep ? cleanTz(m.tz) : '';
      SET.events.push({ id: newId(), title, ts, room, desc: cleanText(m.desc, 300).trim(), by: { id: user.id, name: user.name }, going: [user.id], ...(rep ? { rep, ...(tz ? { tz } : {}), ...(rep === 'm' ? { day: new Date(ts + tzOff(ts, tz)).getUTCDate() } : {}) } : {}) });
      SET.events.sort((a, b) => a.ts - b.ts); saveSet();
      ev('event', `${user.name}: ${title}`);
      return broadcast({ t: 'events', events: eventsPayload(), created: true, by: user.id });
    }
    case 'event_del': {
      const e = SET.events.find((x) => x.id === m.id);
      if (!e || (e.by.id !== user.id && !can(user, 'events') && hasOwner())) return;
      SET.events = SET.events.filter((x) => x !== e); saveSet();
      return broadcast({ t: 'events', events: eventsPayload() });
    }
    case 'event_skip': {
      // повторяющееся событие: в этот раз не собираемся, следующий — по расписанию
      const e = SET.events.find((x) => x.id === m.id);
      if (!e || !e.rep || (e.by.id !== user.id && !can(user, 'events') && hasOwner())) return;
      moveOn(e, Math.max(Date.now(), e.ts)); SET.events.sort((a, b) => a.ts - b.ts); saveSet();
      return broadcast({ t: 'events', events: eventsPayload() });
    }
    case 'gather_new': {
      const game = cleanText(m.game, 60).replace(/\s+/g, ' ').trim(), need = Math.max(2, Math.min(20, Math.round(+m.need) || 0));
      if (!game) return send(user.ws, { t: 'notice', text: 'Напишите, во что играем' });
      let r = m.room === 'tmp' ? null : rooms.find((x) => x.id === m.room && !x.kind && canAccess(user, x));
      if (!r) {
        if (m.room !== 'tmp' || (!SET.membersRooms && hasOwner() && !can(user, 'rooms')) || rooms.length >= CFG.maxRooms) return send(user.ws, { t: 'notice', text: 'Выберите комнату, где собираетесь' });
        r = newRoom(user, game.slice(0, 40), { tmp: true }); broadcastRooms();
      }
      SET.gathers = SET.gathers.filter((g) => g.by.id !== user.id); // новый сбор заменяет прежний
      if (SET.gathers.length >= 10) return send(user.ws, { t: 'notice', text: 'Сборов уже слишком много' });
      const g = { id: newId(), game, need, room: r.id, note: cleanText(m.note, 120).replace(/\s+/g, ' ').trim() || undefined, by: { id: user.id, name: user.name, color: user.color }, ts: Date.now(), ans: { [user.id]: { s: 'go', ts: Date.now() } } };
      SET.gathers.push(g); ev('gather', `${user.name}: ${game}`);
      return pushGathers({ created: g.id });
    }
    case 'gather_ans': {
      const g = SET.gathers.find((x) => x.id === m.id);
      if (!g || !canAccess(user, roomById(g.room)) || !['go', 'late', 'no'].includes(m.s)) return;
      if (g.ans[user.id]?.s === m.s) return;
      g.ans[user.id] = { s: m.s, ts: Date.now() };
      return pushGathers({ who: { id: user.id, name: user.name, s: m.s, g: g.id }, ...gatherCheck(g) });
    }
    case 'gather_end': {
      const g = SET.gathers.find((x) => x.id === m.id);
      if (!g || (g.by.id !== user.id && !can(user, 'events'))) return;
      SET.gathers = SET.gathers.filter((x) => x !== g);
      return pushGathers();
    }
    case 'event_go': {
      const e = SET.events.find((x) => x.id === m.id);
      if (!e) return;
      e.going = e.going.includes(user.id) ? e.going.filter((x) => x !== user.id) : [...e.going, user.id];
      saveSet();
      return broadcast({ t: 'events', events: eventsPayload() });
    }
    case 'asset_add': {
      // свои эмодзи/стикеры и звуки для звуковой панели
      const kind = m.kind === 'sound' ? 'sounds' : 'emoji';
      const name = String(m.name || '').toLowerCase();
      const f = files.get(m.file);
      if (!NAME_RE.test(name)) return send(user.ws, { t: 'notice', text: 'Название — 2–24 латинские буквы, цифры или _' });
      if (!f || !(kind === 'emoji' ? /^image\//.test(f.mime) && f.size <= 1048576 : /^audio\//.test(f.mime) && f.size <= 1048576)) return send(user.ws, { t: 'notice', text: kind === 'emoji' ? 'Нужна картинка до 1 МБ' : 'Нужен звук до 1 МБ' });
      if (hasOwner() && !SET.membersRooms && !can(user, 'assets')) return send(user.ws, { t: 'notice', text: 'Добавлять могут только модераторы' });
      if (Object.keys(SET[kind]).length >= 200) return send(user.ws, { t: 'notice', text: 'Достигнут предел — 200 штук' });
      const old = SET[kind][name];
      if (old && old.byId !== user.id && !can(user, 'assets') && hasOwner()) return send(user.ws, { t: 'notice', text: 'Такое название уже занято' });
      f.keep = true; fsp.writeFile(path.join(DIR_FILES, f.id + '.json'), JSON.stringify(f)).catch(() => {});
      SET[kind][name] = { file: f.id, by: user.name, byId: user.id }; saveSet();
      return broadcast({ t: 'assets', emoji: assets('emoji'), sounds: assets('sounds') });
    }
    case 'asset_del': {
      const kind = m.kind === 'sound' ? 'sounds' : 'emoji';
      const a = SET[kind][m.name];
      if (!a || (a.byId !== user.id && !can(user, 'assets') && hasOwner())) return;
      const f = files.get(a.file); if (f) { f.keep = false; f.ts = Date.now(); fsp.writeFile(path.join(DIR_FILES, f.id + '.json'), JSON.stringify(f)).catch(() => {}); }
      delete SET[kind][m.name]; saveSet();
      return broadcast({ t: 'assets', emoji: assets('emoji'), sounds: assets('sounds') });
    }
    case 'sb': {
      // звуковая панель: звук слышат все в голосовой комнате
      if (!user.voice || user.voiceConn !== conn || (user.sbAt && Date.now() - user.sbAt < 1200)) return;
      const snd = String(m.sound || '');
      if (!/^b:[a-z]{2,16}$/.test(snd) && !SET.sounds[snd]) return;
      user.sbAt = Date.now(); const ep = eveWho(user); if (ep) ep.k++;
      return toVoice(user.voice, { t: 'sb', from: user.id, sound: snd });
    }
    case 'whisper': {
      const to = users.get(m.to);
      if (!to || !user.voice || to.voice !== user.voice || !to.voiceConn) return;
      return send(to.voiceConn.ws, { t: 'whisper', from: user.id, on: !!m.on });
    }
    case 'wt': {
      if (!user.voice || user.voiceConn !== conn) return;
      const room = user.voice;
      let w = watches.get(room);
      const t = Math.max(0, Math.min(86400, Number(m.pos) || 0));
      if (m.act === 'set') {
        // local — фильм с компьютера: идёт трансляцией от того, кто включил; управляет только он
        const kind = m.kind === 'yt' ? 'yt' : m.kind === 'local' ? 'local' : 'file';
        if (kind === 'yt' ? !/^[A-Za-z0-9_-]{11}$/.test(m.vid || '') : kind === 'file' ? !(FILE_RE.test(m.vid || '') && files.has(m.vid)) : false) return;
        w = { kind, vid: kind === 'local' ? user.id : m.vid, name: cleanText(m.name, 120), t: 0, playing: true, at: Date.now(), by: user.name, host: user.id };
        watches.set(room, w);
      } else if (!w) return;
      else if (w.kind === 'local' && w.host !== user.id && m.act !== 'stop') return;
      else if (m.act === 'stop') { watches.delete(room); w = null; }
      else if (m.act === 'play' || m.act === 'pause' || m.act === 'seek') { w.t = t; w.at = Date.now(); if (m.act !== 'seek') w.playing = m.act === 'play'; }
      else return;
      return toVoice(room, { t: 'wt', room, w: wtNow(w), by: user.name, act: m.act });
    }
    case 'read': {
      const r = roomById(m.room);
      if (!r || !r.dm || !canAccess(user, r)) return;
      const d = dms[r.id]; d.read = d.read || {};
      const ts = Math.min(Number(m.ts) || 0, Date.now());
      if (ts <= (d.read[user.id] || 0)) return;
      d.read[user.id] = ts; saveDms();
      if (r.group) return;
      const other = users.get(r.dm.find((x) => x !== user.id));
      if (other) send(other.ws, { t: 'read', room: r.id, id: user.id, ts });
      return;
    }
    case 'dm_open': {
      if (!ID_RE.test(m.with || '') || m.with === user.id) return;
      const other = users.get(m.with);
      const id = dmIdFor(user.id, m.with);
      if (!dms[id]) {
        // написать можно и тому, кто сейчас не в сети — прочитает, когда зайдёт
        if (!other && !knownName(m.with)) return send(user.ws, { t: 'notice', text: 'Такого участника нет на сервере' });
        dms[id] = { who: [user.id, m.with].sort(), names: other ? {} : { [m.with]: knownName(m.with) }, ts: Date.now() };
      }
      dmTouch(id, user, other);
      return send(user.ws, { t: 'dms', dms: dmsPayload(user), open: id });
    }
    case 'group_create': {
      const ids = [...new Set((Array.isArray(m.with) ? m.with : []).filter((x) => ID_RE.test(x || '') && x !== user.id && knownName(x)))];
      if (!ids.length) return send(user.ws, { t: 'notice', text: 'Выберите, кого позвать в группу' });
      if (ids.length + 1 > GROUP_MAX) return send(user.ws, { t: 'notice', text: `В группе может быть до ${GROUP_MAX} человек` });
      if (Object.values(dms).filter((d) => d.group && d.by === user.id).length >= 50) return send(user.ws, { t: 'notice', text: 'Слишком много групп' });
      const id = 'dm_g' + crypto.randomBytes(12).toString('base64url');
      const who = [user.id, ...ids];
      const names = {}; for (const x of who) names[x] = knownName(x);
      const fallback = who.slice(0, 3).map((x) => names[x].name).join(', ');
      dms[id] = { group: true, name: cleanGroupName(m.name) || fallback, color: cleanColor(m.color), by: user.id, who, names, ts: Date.now() };
      saveDms();
      for (const x of who) { const u = users.get(x); if (u) send(u.ws, { t: 'dms', dms: dmsPayload(u), ...(u === user ? { open: id } : {}) }); }
      ev('group', `${user.name}: «${dms[id].name}»`);
      return;
    }
    case 'group_update': {
      const d = dms[m.room];
      if (!d || !d.group || !d.who.includes(user.id)) return;
      const before = d.who.slice();
      if (m.name !== undefined) { const n = cleanGroupName(m.name); if (n) d.name = n; }
      if (m.color) d.color = cleanColor(m.color);
      if (Array.isArray(m.add)) {
        for (const x of m.add) if (ID_RE.test(x || '') && !d.who.includes(x) && knownName(x) && d.who.length < GROUP_MAX) { d.who.push(x); d.names[x] = knownName(x); }
      }
      // убрать другого может только создатель; себя — любой (это «выйти из группы»)
      if (m.remove && d.who.includes(m.remove) && (m.remove === user.id || d.by === user.id)) {
        d.who = d.who.filter((x) => x !== m.remove);
        const gone = users.get(m.remove);
        if (gone && gone.voice === m.room) { leaveVoice(gone); broadcastPresence(); }
        if (d.by === m.remove) d.by = d.who[0] || null;
      }
      if (!d.who.length) delete dms[m.room];
      saveDms();
      for (const x of new Set([...before, ...(d.who || [])])) { const u = users.get(x); if (u) send(u.ws, { t: 'dms', dms: dmsPayload(u) }); }
      return;
    }
    case 'room_create': {
      if (!SET.membersRooms && hasOwner() && !can(user, 'rooms')) return send(user.ws, { t: 'notice', text: 'Создавать комнаты могут только модераторы' });
      if (rooms.length >= CFG.maxRooms) return send(user.ws, { t: 'notice', text: 'Слишком много комнат' });
      const name = cleanText(m.name, 40).trim();
      if (!name) return;
      const pass = cleanPass(m.pass);
      if (pass && pass.length < 4) return send(user.ws, { t: 'notice', text: 'Пароль комнаты — минимум 4 символа' });
      const room = newRoom(user, name, { pass, cat: cleanText(m.cat, 40).trim(), tmp: !!m.tmp, kind: KINDS.has(m.kind) ? m.kind : '' });
      broadcastRooms();
      return send(user.ws, { t: 'room_created', id: room.id, nonce: m.nonce, tmp: room.tmp });
    }
    case 'room_update': {
      const r = roomById(m.id);
      if (!canAccess(user, r) || r.dm || r.up) return;
      if (!canManageRoom(user, r)) return send(user.ws, { t: 'notice', text: 'Менять комнату могут её создатель и модераторы' });
      // голосовая ↔ текстовая: переписка остаётся; у обсуждений вид не меняется
      if ('kind' in m && r.kind !== 'forum' && (m.kind === 'text' || !m.kind)) {
        if (m.kind && inCallOf(r.id).length) return send(user.ws, { t: 'notice', text: 'В комнате идёт разговор. Поменяйте вид, когда все выйдут' });
        if (m.kind) { r.kind = 'text'; delete r.tmp; } else delete r.kind;
      }
      const name = cleanText(m.name ?? r.name, 40).trim();
      if (name) r.name = name;
      if (r.tmp && m.tmp === false) { delete r.tmp; delete r.free; delete r.used; delete r.at; } // временная стала обычной
      if ('topic' in m) r.topic = cleanText(m.topic, 200).trim();
      if ('cat' in m) { const c = cleanText(m.cat, 40).trim(); if (c) r.cat = c; else delete r.cat; }
      if ('icon' in m) { const i = cleanIcon(m.icon); if (i) r.icon = i; else delete r.icon; }
      if ('bg' in m) {
        const was = r.bg?.f, b = cleanBg(m.bg);
        if (b) r.bg = b; else delete r.bg;
        if (b?.f) picKeep(b.f, true);
        if (was && was !== b?.f) picKeep(was, false);
      }
      if (m.move === -1 || m.move === 1) {
        const i = rooms.indexOf(r), j = i + m.move;
        if (j >= 0 && j < rooms.length) { rooms[i] = rooms[j]; rooms[j] = r; }
      }
      if ('pass' in m) {
        const pass = cleanPass(m.pass);
        if (pass && pass.length < 4) return send(user.ws, { t: 'notice', text: 'Пароль комнаты — минимум 4 символа' });
        setRoomPass(r, pass);
        for (const u of users.values()) if (u !== user) u.unlocked.delete(r.id);
        for (const [id, list] of Object.entries(SET.access)) if (id !== user.id) SET.access[id] = list.filter((x) => x !== r.id);
        saveSet();
      }
      saveRooms();
      return broadcastRooms();
    }
    case 'room_delete': {
      const r = roomById(m.id);
      if (!canAccess(user, r) || r.dm || r.up || rooms.length <= 1) return;
      if (!r.kind && !rooms.some((x) => x !== r && !x.kind)) return send(user.ws, { t: 'notice', text: 'Это последняя голосовая комната, удалить её нельзя' });
      if (!canManageRoom(user, r)) return send(user.ws, { t: 'notice', text: 'Удалить комнату могут её создатель и модераторы' });
      if ([...users.values()].some((u) => u.voice === r.id)) return send(user.ws, { t: 'notice', text: 'В комнате идёт разговор, удалить нельзя' });
      dropRoom(r);
      return broadcastRooms();
    }
    // ---------- темы обсуждений ----------
    case 'topic_new': {
      const r = rooms.find((x) => x.id === m.room), title = cleanText(m.title, 120).replace(/\s+/g, ' ').trim();
      if (!canAccess(user, r) || r.kind !== 'forum') return;
      if (!title) return send(user.ws, { t: 'notice', text: 'Введите название темы' });
      if (r.topics.length >= TOPICS_MAX) return send(user.ws, { t: 'notice', text: 'Слишком много тем. Удалите старые' });
      const t = { id: newId(), title, by: { id: user.id, name: user.name, color: user.color }, ts: Date.now(), n: 0 };
      r.topics.push(t); topicMap.set(t.id, { r, t }); saveRooms();
      sendTopic(topicRoom(t.id), { by: user.id, nonce: typeof m.nonce === 'string' ? m.nonce.slice(0, 40) : undefined });
      if (cleanText(m.text, 4000).trim() || (Array.isArray(m.files) && m.files.length)) { handle(user, { t: 'msg', room: t.id, text: m.text, files: m.files, first: true }, conn); sendTopic(topicRoom(t.id)); }
      return;
    }
    case 'topic_set': {
      const r = roomById(m.id), t = r?.tp; if (!t || !canAccess(user, r)) return;
      const boss = canManageRoom(user, r.up) || can(user, 'msg_del'), title = cleanText(m.title, 120).replace(/\s+/g, ' ').trim();
      if (!boss && t.by.id !== user.id) return;
      if (title) t.title = title;
      if ('closed' in m) { if (m.closed) t.closed = 1; else delete t.closed; }
      if ('pin' in m && boss) { if (m.pin) t.pin = Date.now(); else delete t.pin; }
      saveRooms(); return sendTopic(r);
    }
    case 'topic_del': {
      const r = roomById(m.id), t = r?.tp; if (!t || !canAccess(user, r)) return;
      if (t.by.id !== user.id && !canManageRoom(user, r.up) && !can(user, 'msg_del')) return;
      r.up.topics = r.up.topics.filter((x) => x !== t); topicMap.delete(t.id); dropChat(t.id); saveRooms();
      for (const u of users.values()) if (canAccess(u, r.up)) send(u.ws, { t: 'topic_del', room: r.up.id, id: t.id, tn: r.up.topics.length });
      return;
    }
    case 'topics': {
      const r = rooms.find((x) => x.id === m.room); if (!canAccess(user, r) || r.kind !== 'forum') return;
      return send(conn.ws, { t: 'topics', room: r.id, topics: [...r.topics].sort(topicSort).map((t) => topicOut(user, t)) });
    }
    // ---------- паки стикеров ----------
    case 'pack_new': case 'pack_add': case 'pack_name': case 'pack_del': case 'pack_drop': {
      if (hasOwner() && !SET.membersRooms && !can(user, 'assets')) return send(user.ws, { t: 'notice', text: 'Добавлять могут только модераторы' });
      let p = SET.packs.find((x) => x.id === m.id); const name = cleanText(m.name, 40).replace(/\s+/g, ' ').trim();
      if (m.t !== 'pack_new' && (!p || (p.byId !== user.id && !can(user, 'assets') && hasOwner()))) return;
      const good = (Array.isArray(m.files) ? m.files : []).map((x) => files.get(x)).filter((f) => f && /^image\/(png|webp|gif)$/.test(f.mime) && f.size <= 524288 && !f.backup);
      if (m.t === 'pack_new') {
        if (!name || !good.length) return send(user.ws, { t: 'notice', text: 'Нужны название и картинки до 512 КБ' });
        if (SET.packs.length >= 40) return send(user.ws, { t: 'notice', text: 'Достигнут предел — 40 паков' });
        p = { id: newId(), name, by: user.name, byId: user.id, list: [] }; SET.packs.push(p);
      }
      if (m.t === 'pack_name' && name) p.name = name;
      if (m.t === 'pack_new' || m.t === 'pack_add') for (const f of good) if (p.list.length < 120 && !p.list.some((s) => s.f === f.id)) { p.list.push({ f: f.id }); picKeep(f.id, true); }
      const off = m.t === 'pack_del' ? p.list : m.t === 'pack_drop' ? p.list.filter((s) => s.f === m.f) : [];
      if (off.length) p.list = p.list.filter((s) => !off.includes(s));
      if (m.t === 'pack_del' || !p.list.length) SET.packs = SET.packs.filter((x) => x !== p);
      for (const s of off) picKeep(s.f, false);
      saveSet(); return broadcast({ t: 'packs', packs: packsOut(), by: user.id, made: m.t === 'pack_new' ? p.id : undefined, nonce: typeof m.nonce === 'string' ? m.nonce.slice(0, 40) : undefined });
    }
    // ---------- отложенные сообщения и «напомнить» ----------
    case 'later_add': {
      const r = roomById(m.room), ts = whenTs(m), text = cleanText(m.text, 4000).trim(), fl = (Array.isArray(m.files) ? m.files : []).slice(0, 10).filter((id) => files.has(id));
      if (!canAccess(user, r) || r.kind === 'forum' || (!text && !fl.length)) return;
      const far = fl.length ? Math.max(1, CFG.fileDays - 1) : 366; // файлы на сервере живут не вечно
      if (ts < Date.now() + 5e3 || ts > Date.now() + far * 864e5) return send(conn.ws, { t: 'notice', text: fl.length && ts > Date.now() ? `С файлами можно отложить не больше чем на ${far} дн.` : 'Укажите время в будущем' });
      if (SET.later.filter((x) => x.by === user.id).length >= 50) return send(conn.ws, { t: 'notice', text: 'Отложенных сообщений уже 50, больше нельзя' });
      SET.later.push({ id: newId(), by: user.id, room: r.id, text, files: fl, ts, ...(typeof m.reply === 'string' ? { reply: m.reply.slice(0, 40) } : {}) }); saveSet();
      return send(user.ws, { ...laterOut(user.id), added: true });
    }
    case 'later_del': case 'later_now': {
      const x = SET.later.find((y) => y.id === m.id && y.by === user.id); if (!x) return;
      SET.later = SET.later.filter((y) => y !== x); saveSet();
      if (m.t === 'later_now') sendLater(x, user);
      else for (const f of x.files) releaseFile(f);
      return send(user.ws, laterOut(user.id));
    }
    case 'remind_add': {
      const r = roomById(m.room), x = canAccess(user, r) && r.kind !== 'forum' && hist(r.id).find((y) => y.id === m.id), ts = whenTs(m);
      if (!x || ts < Date.now() + 5e3 || ts > Date.now() + 366 * 864e5) return send(conn.ws, { t: 'notice', text: 'Укажите время в будущем' });
      if (SET.reminds.filter((y) => y.by === user.id).length >= 100) return send(conn.ws, { t: 'notice', text: 'Напоминаний уже 100, больше нельзя' });
      SET.reminds = SET.reminds.filter((y) => !(y.by === user.id && y.mid === x.id));
      SET.reminds.push({ id: newId(), by: user.id, room: r.id, mid: x.id, ts, m: brief(x) }); saveSet();
      return send(user.ws, { ...laterOut(user.id), added: true });
    }
    case 'remind_del': {
      SET.reminds = SET.reminds.filter((y) => !(y.id === m.id && y.by === user.id)); saveSet();
      return send(user.ws, laterOut(user.id));
    }
    case 'dm_bg': {
      // фон личного чата или группы: меняет любой участник, видят все участники
      const d = dms[m.room]; if (!d || !d.who.includes(user.id)) return;
      const was = d.bg?.f, b = cleanBg(m.bg);
      if (b) d.bg = b; else delete d.bg;
      if (b?.f) picKeep(b.f, true);
      if (was && was !== b?.f) picKeep(was, false);
      saveDms();
      for (const id of d.who) { const o = users.get(id); if (o) send(o.ws, { t: 'dms', dms: dmsPayload(o) }); }
      return;
    }
    case 'home_set': {
      if (hasOwner() && !can(user, 'rooms')) return send(user.ws, { t: 'notice', text: 'Расставлять комнаты могут админы и модераторы' });
      const h = cleanHome(m.home);
      if (h) SET.home = h; else delete SET.home;
      saveSet();
      return broadcast({ t: 'home', home: SET.home || null });
    }
    // ---------- админка ----------
    case 'admin_get': {
      if (lvl(user) < 1 && !permsOf(SET.roles[user.id]).length) return;
      return adminSend(user);
    }
    case 'admin_set': {
      if (!can(user, 'settings')) return;
      const nm = cleanText(m.name, 40).trim(); if (nm) SET.name = nm;
      if (/^#[0-9a-fA-F]{6}$/.test(m.color || '')) SET.color = m.color;
      if (m.icon === '' || okIcon(m.icon)) SET.icon = m.icon;
      if (m.maxFileMB !== undefined) { SET.maxFileMB = Math.max(1, Math.min(4000, Math.round(+m.maxFileMB) || 500)); CFG.maxFile = SET.maxFileMB * 1048576; }
      if (m.fileDays !== undefined) { SET.fileDays = Math.max(1, Math.min(3650, Math.round(+m.fileDays) || 30)); CFG.fileDays = SET.fileDays; }
      if (m.membersRooms !== undefined) SET.membersRooms = !!m.membersRooms;
      if (m.links !== undefined) SET.links = !!m.links;
      if (m.eve === '' || m.eve === 'off' || rooms.some((r) => r.id === m.eve && r.kind !== 'forum')) SET.eve = m.eve; // итоги вечера: в чат комнаты, никуда или в одну комнату
      if (['all', 'mod', 'admin'].includes(m.invitePerm)) SET.invitePerm = m.invitePerm;
      if (HAS_TURN && ['direct', 'relay'].includes(m.route) && m.route !== SET.route) { SET.route = m.route; ev('route', `${user.name} → ${m.route === 'relay' ? 'через сервер' : 'напрямую'}`); }
      saveSet();
      broadcast(serverInfo());
      return adminSend(user);
    }
    case 'role_set': {
      const role = m.role === 'owner' || m.role === 'admin' || m.role === 'mod' || (typeof m.role === 'string' && m.role.startsWith('t:') && SET.titles[m.role.slice(2)]) ? m.role : null;
      const cur = lvlOf(m.id), me = lvl(user);
      if (!ID_RE.test(m.id || '') || !SET.names[m.id]) return;
      // владелец меняет всех; админ — только тех, кто ниже, и не выше модератора
      if (me < 3 && (!can(user, 'roles') || cur >= me || roleLvl(role) >= me)) return;
      if (m.id === user.id && me === 3 && Object.values(SET.roles).filter((x) => x === 'owner').length < 2) return send(user.ws, { t: 'notice', text: 'Сначала назначьте другого владельца' });
      if (role) SET.roles[m.id] = role; else delete SET.roles[m.id];
      saveSet(); ev('role', `${SET.names[m.id]?.name || '?'} → ${role ? (role.startsWith('t:') ? SET.titles[role.slice(2)].name : role) : 'участник'}`);
      broadcastPresence();
      broadcast(serverInfo());
      return adminSend(user);
    }
    case 'kick':
    case 'ban': {
      if (!can(user, m.t) || !ID_RE.test(m.id || '') || m.id === user.id) return;
      if (lvlOf(m.id) >= lvl(user)) return send(user.ws, { t: 'notice', text: 'Нельзя: у человека такая же или старшая должность' });
      const target = users.get(m.id);
      const nm = target?.name || SET.names[m.id]?.name || '?';
      if (m.t === 'ban') { SET.bans[m.id] = { name: nm, ip: target?.ip || SET.names[m.id]?.ip || '', ts: Date.now(), by: user.name }; delete SET.roles[m.id]; saveSet(); }
      else kicks.set(m.id, Date.now() + 5 * 60e3);
      ev(m.t, nm, target?.ip);
      if (target) { send(target.ws, { t: 'error', code: m.t === 'ban' ? 'banned' : 'kicked' }); target.ws.close(m.t === 'ban' ? 4007 : 4008, m.t); }
      return adminSend(user);
    }
    case 'title_set': {
      // своя должность: название, цвет и уровень прав (не выше, чем у того, кто создаёт)
      if (!can(user, 'roles')) return;
      const name = cleanText(m.name, 24).replace(/\s+/g, ' ').trim();
      if (!name) return send(user.ws, { t: 'notice', text: 'Назовите должность' });
      let l = Math.max(0, Math.min(2, Math.round(Number(m.lvl) || 0)));
      while (l > 0 && (l || 0.5) >= lvl(user)) l--;
      if ((l || 0.5) >= lvl(user)) return;
      // нельзя дать больше прав, чем есть у самого
      const perms = (cleanPerms(m.perms) || (l >= 2 ? PERMS_DEF.admin : l >= 1 ? PERMS_DEF.mod : [])).filter((p) => can(user, p));
      const id = typeof m.id === 'string' && SET.titles[m.id] ? m.id : newId().slice(0, 8).replace(/[^A-Za-z0-9]/g, 'x');
      if (SET.titles[id] && (SET.titles[id].lvl || 0.5) >= lvl(user)) return;
      if (!SET.titles[id] && Object.keys(SET.titles).length >= 30) return send(user.ws, { t: 'notice', text: 'Не больше 30 должностей' });
      SET.titles[id] = { name, color: cleanColor(m.color), lvl: l, perms };
      saveSet(); broadcast(serverInfo()); broadcastPresence(); broadcastMembers();
      return adminSend(user);
    }
    case 'title_del': {
      const t = SET.titles[m.id];
      if (!t || !can(user, 'roles') || (t.lvl || 0.5) >= lvl(user)) return;
      delete SET.titles[m.id];
      for (const [id, r] of Object.entries(SET.roles)) if (r === 't:' + m.id) delete SET.roles[id];
      saveSet(); broadcast(serverInfo()); broadcastPresence(); broadcastMembers();
      return adminSend(user);
    }
    case 'role_style': {
      // переименовать или перекрасить «Админ» и «Модератор»
      if (!['admin', 'mod'].includes(m.role) || (m.role === 'admin' ? lvl(user) < 3 : !can(user, 'roles') || lvl(user) <= 1)) return;
      const np = cleanPerms(m.perms);
      if (np) SET.perms[m.role] = np.filter((p) => can(user, p));
      const name = cleanText(m.name, 24).replace(/\s+/g, ' ').trim();
      SET.roleStyle[m.role] = { ...(name ? { name } : {}), ...(/^#[0-9a-fA-F]{6}$/.test(m.color || '') ? { color: m.color } : {}) };
      saveSet(); broadcast(serverInfo());
      return adminSend(user);
    }
    case 'mod_voice': {
      // модерация в голосовой комнате: выгнать, заглушить для всех
      const target = users.get(m.id);
      if (!target || target === user || !can(user, m.act === 'kick' ? 'voice_kick' : 'voice_mute')) return;
      if (lvlOf(target.id) >= lvl(user)) return send(user.ws, { t: 'notice', text: 'Нельзя: у человека такая же или старшая должность' });
      if (m.act === 'kick') {
        if (!target.voice) return;
        const room = target.voice;
        if (target.voiceConn) send(target.voiceConn.ws, { t: 'voice_kicked', by: user.name, room });
        leaveVoice(target); ev('voice_kick', `${user.name} → ${target.name}`);
      } else if (m.act === 'mute' || m.act === 'unmute') {
        target.smuted = m.act === 'mute';
        if (target.smuted) target.muted = true;
        for (const c of target.conns) send(c.ws, { t: 'force_mute', on: target.smuted, by: user.name });
        ev('voice_mute', `${user.name} → ${target.name}: ${m.act}`);
      } else return;
      return broadcastPresence();
    }
    case 'room_ban': {
      // закрыть человеку доступ в комнату (и выгнать из её голоса)
      const r = rooms.find((x) => x.id === m.room);
      if (!r || !can(user, 'room_ban') || !ID_RE.test(m.id || '') || m.id === user.id) return;
      if (lvlOf(m.id) >= lvl(user)) return send(user.ws, { t: 'notice', text: 'Нельзя: у человека такая же или старшая должность' });
      const list = new Set(SET.roomBans[r.id] || []);
      if (m.on) list.add(m.id); else list.delete(m.id);
      if (list.size) SET.roomBans[r.id] = [...list]; else delete SET.roomBans[r.id];
      if (m.on) SET.access[m.id] = (SET.access[m.id] || []).filter((x) => x !== r.id);
      saveSet();
      const target = users.get(m.id);
      if (target && m.on) {
        target.unlocked.delete(r.id);
        if (target.voice === r.id) { if (target.voiceConn) send(target.voiceConn.ws, { t: 'voice_kicked', by: user.name, room: r.id, banned: true }); leaveVoice(target); }
        for (const c of target.conns) send(c.ws, { t: 'notice', text: `${user.name} закрыл(а) вам доступ в комнату «${r.name}»` });
      }
      ev('room_ban', `${user.name}: ${knownName(m.id)?.name || '?'} ${m.on ? '⛔' : '✓'} ${r.name}`);
      broadcastRooms(); broadcastPresence();
      return;
    }
    case 'unban': {
      if (!can(user, 'ban') || !SET.bans[m.id]) return;
      ev('unban', SET.bans[m.id].name); delete SET.bans[m.id]; saveSet();
      return adminSend(user);
    }
    case 'invite_reset': {
      // новая ссылка-приглашение: кто сейчас в сети, получит её сам; старая перестаёт работать
      if (!can(user, 'settings')) return;
      SET.groupPass = crypto.randomBytes(15).toString('base64url');
      CFG.groupPass = SET.groupPass; FILES_KEY = filesKeyFor(CFG.groupPass);
      saveSet(); ev('invite', user.name);
      // общую ссылку получают только те, кому можно приглашать; остальные входят по своему профилю
      for (const u of users.values()) send(u.ws, canInvite(u) ? { t: 'invite_update', k: CFG.groupPass, filesKey: FILES_KEY } : { t: 'invite_update', filesKey: FILES_KEY });
      return adminSend(user);
    }
    case 'invite_create': {
      if (!canInvite(user)) return send(conn.ws, { t: 'notice', text: 'На этом сервере приглашать могут только ' + (SET.invitePerm === 'admin' ? 'админы' : 'модераторы') });
      const room = m.room ? roomById(m.room) : null;
      if (m.room && (!room || room.dm || room.up || !canAccess(user, room))) return;
      cleanInvites();
      const code = 'i' + crypto.randomBytes(12).toString('base64url');
      const days = [1, 7, 30].includes(+m.days) ? +m.days : 0;
      SET.invites[code] = { by: user.id, room: room ? room.id : null, uses: 0, max: [1, 5, 10, 50].includes(+m.max) ? +m.max : 0, exp: days ? Date.now() + days * 864e5 : 0, ts: Date.now() };
      saveSet(); ev('invite_new', user.name);
      return send(conn.ws, { t: 'invite_created', code, room: room ? room.id : null, nonce: m.nonce });
    }
    case 'invite_revoke': {
      if (!can(user, 'settings')) return;
      for (const c of Object.keys(SET.invites)) if (sha(c).slice(0, 10) === m.id) delete SET.invites[c];
      saveSet();
      return adminSend(user);
    }
    case 'claim': {
      // «Войти как владелец»: пароль владельца (свой, из админки) или ключ из установки
      if ((user.claimFails || 0) >= 5) return send(conn.ws, { t: 'claim', ok: false, reason: 'limit' });
      const pw = typeof m.pass === 'string' ? m.pass.slice(0, 200) : '';
      const ok = !!pw && ((OWNER_KEY && safeEqual(pw, OWNER_KEY)) || (SET.ownerPass && crypto.timingSafeEqual(Buffer.from(hashPass(pw, SET.ownerPass.salt), 'base64'), Buffer.from(SET.ownerPass.hash, 'base64'))));
      if (!ok) { user.claimFails = (user.claimFails || 0) + 1; ev('bad_owner_pass', user.name, user.ip); return send(conn.ws, { t: 'claim', ok: false }); }
      SET.roles[user.id] = 'owner'; saveSet(); ev('owner', user.name, user.ip);
      send(conn.ws, { t: 'claim', ok: true });
      broadcastPresence(); broadcast(serverInfo());
      return;
    }
    case 'owner_pass': {
      if (lvl(user) < 3) return;
      const pw = typeof m.pass === 'string' ? m.pass : '';
      if (pw.length < 8 || pw.length > 100) return send(user.ws, { t: 'notice', text: 'Пароль владельца — от 8 символов' });
      const salt = crypto.randomBytes(16).toString('base64');
      SET.ownerPass = { salt, hash: hashPass(pw, salt) }; saveSet(); ev('owner_pass', user.name);
      send(user.ws, { t: 'notice', text: 'Пароль владельца сохранён' });
      return adminSend(user);
    }
    case 'server_update': {
      if (lvl(user) < 3) return;
      latestVersion().then(() => {
        requestUpdate(latest.tag, user.name);
        send(user.ws, { t: 'notice', text: 'Обновление запущено — сервер перезапустится через пару минут' });
      });
      return;
    }
    // запасной сервер: только владелец. Приложение владельца знакомит два сервера: берёт у запасного ключ и отдаёт основному
    case 'spare_get': { if (SET.roles[user.id] !== 'owner') return; user.spareEye = m.on !== false; return user.spareEye ? spareSend(user) : undefined; }
    case 'spare_host': {
      if (SET.roles[user.id] !== 'owner' || !hostSide) return send(conn.ws, { t: 'spare_host', error: 'owner' });
      return hostSide.list().then((l) => (l.length >= 5 ? send(conn.ws, { t: 'spare_host', error: 'many' }) : hostSide.add(cleanText(m.name, 40), user.name).then((r) => { ev('spare', `${user.name}: храним копию «${r.name}»`); spareChanged(); send(conn.ws, { t: 'spare_host', id: r.id, key: r.key, cert: pemOf(), tls: !!tls, version: VERSION }); }))).catch((e) => log('запасной:', e.message));
    }
    case 'spare_set': {
      if (SET.roles[user.id] !== 'owner' || !mainSide) return;
      const s = { h: String(m.h || ''), p: +m.p | 0, tls: m.tls !== false, cert: String(m.cert || '').slice(0, 8000), f: String(m.f || '').slice(0, 100), id: String(m.id || ''), key: String(m.key || ''), name: cleanText(m.name, 40) };
      if (!/^[A-Za-z0-9.-]{1,120}$/.test(s.h) || s.p < 1 || s.p > 65535 || !FILE_RE.test(s.id) || !/^[A-Za-z0-9_-]{40,60}$/.test(s.key) || (s.tls && !/^-----BEGIN CERTIFICATE-----/.test(s.cert)) || (s.h === CFG.publicIp && s.p === CFG.port)) return send(user.ws, { t: 'notice', text: 'Этот сервер нельзя сделать запасным' });
      const old = SET.spare; SET.spare = s; saveSet(); ev('spare', `${user.name} → ${s.name}`); if (old) mainSide.drop(old); mainSide.changed(); broadcast(serverInfo()); return spareSend(user);
    }
    case 'spare_off': {
      if (SET.roles[user.id] !== 'owner' || !mainSide || !SET.spare) return;
      const old = SET.spare; SET.spare = null; saveSet(); ev('spare', `${user.name}: выключен`); mainSide.drop(old); mainSide.changed(); broadcast(serverInfo()); return spareSend(user);
    }
    case 'spare_drop': { if (SET.roles[user.id] !== 'owner' || !hostSide) return; return hostSide.drop(String(m.id || '')).then(() => { ev('spare', `${user.name}: копия удалена`); return spareSend(user); }); }
    case 'sys_get': {
      if (!can(user, 'stats')) return;
      return sysSend(user);
    }
    case 'sys_act': {
      // действия на самом сервере (от root через sysadmin.sh) — только владелец
      if (lvl(user) < 3 || !SYS_ACTS.has(m.act)) return;
      if (Date.now() - sysActAt < 5000) return send(user.ws, { t: 'notice', text: 'Подождите пару секунд' });
      if (m.act === 'restart' && [...users.values()].some((u) => u.voice && u !== user)) {
        if (!m.force) return send(user.ws, { t: 'sys_confirm', act: 'restart', voice: [...users.values()].filter((u) => u.voice).length });
      }
      sysActAt = Date.now();
      try { fs.writeFileSync(path.join(CFG.data, 'sys-request'), m.act); } catch { return send(user.ws, { t: 'notice', text: 'Не удалось передать команду' }); }
      ev('sys', `${user.name}: ${m.act}`);
      sysWaiters.add(user);
      return send(user.ws, { t: 'sys_busy', act: m.act });
    }
    case 'sys_clean': {
      // удалить файлы старше N дней прямо сейчас
      if (!can(user, 'stats')) return;
      const days = Math.max(0, Math.min(3650, Math.round(Number(m.days))));
      if (!Number.isFinite(days)) return;
      const cut = Date.now() - days * 864e5;
      const gone = [...files.values()].filter((f) => !f.keep && f.ts < cut).map((f) => f.id);
      let freed = 0;
      for (const id of gone) { freed += files.get(id)?.size || 0; removeFile(id); }
      if (gone.length) markExpired(gone);
      ev('clean', `${user.name}: ${gone.length} файлов, ${Math.round(freed / 1048576)} МБ`);
      send(user.ws, { t: 'notice', text: gone.length ? `Удалено файлов: ${gone.length}, освобождено ${fmtSize(freed)}` : 'Таких старых файлов нет' });
      return sysSend(user);
    }
    case 'backup_make': {
      if (lvl(user) < 3) return;
      if (backupBusy) return send(user.ws, { t: 'notice', text: 'Копия уже готовится' });
      makeBackup(!!m.files).then((meta) => {
        send(user.ws, { t: 'backup_ready', id: meta.id, name: meta.name, size: meta.size });
        ev('backup', `${user.name}: ${fmtSize(meta.size)}`);
      }, (e) => send(user.ws, { t: 'notice', text: 'Не удалось сделать копию: ' + (e.message || e) }));
      return send(user.ws, { t: 'sys_busy', act: 'backup' });
    }
    case 'auto_update': {
      if (lvl(user) < 3) return;
      SET.autoUpdate = !!m.on; saveSet();
      return adminSend(user);
    }
  }
}

const kicks = new Map(); // id -> до какого времени нельзя войти
// картинка сервера: маленькая, лежит прямо в настройках — видна и тогда, когда сервер у человека не открыт
const okIcon = (s) => typeof s === 'string' && s.length <= 48000 && /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(s);
const serverInfo = () => ({ t: 'server_info', icon: SET.icon || '', home: SET.home || null, roles: rolesInfo(), name: SET.name, color: SET.color, version: VERSION, maxFile: CFG.maxFile, membersRooms: SET.membersRooms, managed: hasOwner(), invitePerm: SET.invitePerm, turn: HAS_TURN, route: HAS_TURN ? SET.route : 'direct',
  spare: SET.spare ? { h: SET.spare.h, p: SET.spare.p, tls: SET.spare.tls !== false, f: SET.spare.f || '', id: SET.spare.id } : null, replica: REPLICA || undefined });
// одно подключение на человека снаружи, внутри — все его устройства
function muxWs(user) {
  return {
    get readyState() { for (const c of user.conns) if (c.ws.readyState === 1) return 1; return 3; },
    send(str) { for (const c of user.conns) if (c.ws.readyState === 1) c.ws.send(str); },
    close(code, why) { for (const c of [...user.conns]) c.ws.close(code, why); },
  };
}
// последняя версия сервера — только из опубликованного выпуска на GitHub, не из текущей разработки
let latest = { v: '', tag: '', at: 0 };
async function latestVersion() {
  if (Date.now() - latest.at < 3600e3) return latest.v;
  latest.at = Date.now();
  try {
    const rel = await (await fetch('https://api.github.com/repos/ChernOvOne/zvonok/releases/latest', { headers: { 'user-agent': 'zvonok-server', accept: 'application/vnd.github+json' }, signal: AbortSignal.timeout(5000) })).json();
    const tag = String(rel.tag_name || '');
    if (!/^v[\d.]+$/.test(tag)) return latest.v;
    const r = await fetch(`https://raw.githubusercontent.com/ChernOvOne/zvonok/${tag}/server/server.js`, { headers: { range: 'bytes=0-1500' }, signal: AbortSignal.timeout(5000) });
    const mm = /const VERSION = '([\d.]+)'/.exec(await r.text());
    if (mm) { latest.v = mm[1]; latest.tag = tag; }
  } catch { /* нет интернета — не страшно */ }
  return latest.v;
}
const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };
function requestUpdate(tag, who) {
  fs.writeFile(path.join(CFG.data, 'update-request'), /^v[\d.]+$/.test(tag || '') ? tag : 'main', () => {});
  ev('update', who);
}
// ночью (4–6 утра по времени сервера), если вышел новый выпуск и никто не разговаривает — обновляемся сами
let autoTried = 0;
setInterval(async () => {
  if (!SET.autoUpdate || process.env.ZV_NO_AUTOUPDATE) return;
  const h = new Date().getHours();
  if (h < 4 || h >= 6 || Date.now() - autoTried < 20 * 3600e3) return;
  if ([...users.values()].some((u) => u.voice)) return;
  const v = await latestVersion();
  if (!v || !newer(v, VERSION)) return;
  autoTried = Date.now();
  log('автообновление', VERSION, '→', v);
  requestUpdate(latest.tag, 'автоматически');
}, 10 * 60e3).unref();
// ---------- статистика и обслуживание сервера ----------
const SYS_ACTS = new Set(['status', 'f2b_on', 'f2b_off', 'upd_on', 'upd_off', 'fw_on', 'sshkey_on', 'sshkey_off', 'restart']);
let sysActAt = 0, backupBusy = false;
const sysWaiters = new Set();
const fmtSize = (b) => (b >= 1073741824 ? (b / 1073741824).toFixed(1) + ' ГБ' : b >= 1048576 ? Math.round(b / 1048576) + ' МБ' : Math.round(b / 1024) + ' КБ');
function cpuTimes() { let idle = 0, total = 0; for (const c of os.cpus()) { for (const v of Object.values(c.times)) total += v; idle += c.times.idle; } return { idle, total }; }
function netBytes() {
  try {
    let rx = 0, tx = 0;
    for (const line of fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)) {
      const [name, rest] = line.split(':'); if (!rest || name.trim() === 'lo') continue;
      const v = rest.trim().split(/\s+/).map(Number); rx += v[0]; tx += v[8];
    }
    return { rx, tx };
  } catch { return null; }
}
function memInfo() {
  try {
    const t = fs.readFileSync('/proc/meminfo', 'utf8');
    const g = (k) => +(new RegExp('^' + k + ':\\s+(\\d+)', 'm').exec(t)?.[1] || 0) * 1024;
    return { total: g('MemTotal'), used: g('MemTotal') - g('MemAvailable') };
  } catch { return { total: os.totalmem(), used: os.totalmem() - os.freemem() }; }
}
function diskInfo() {
  try { const st = fs.statfsSync(CFG.data); return { total: st.blocks * st.bsize, free: st.bavail * st.bsize }; } catch { return null; }
}
let lastCpu = cpuTimes(), lastNet = netBytes(), lastNetAt = Date.now(), cpuNow = 0, rateNow = { rx: 0, tx: 0 };
const sysHist = []; // точка раз в 5 минут, сутки
function sampleSys() {
  const c = cpuTimes(); const dt = c.total - lastCpu.total;
  cpuNow = dt > 0 ? Math.round(100 * (1 - (c.idle - lastCpu.idle) / dt)) : 0; lastCpu = c;
  const n = netBytes(), now = Date.now();
  if (n && lastNet) { const s2 = (now - lastNetAt) / 1000; rateNow = { rx: Math.max(0, (n.rx - lastNet.rx) / s2), tx: Math.max(0, (n.tx - lastNet.tx) / s2) }; }
  lastNet = n; lastNetAt = now;
}
setInterval(sampleSys, 15e3).unref();
let diskWarnAt = 0;
setInterval(() => {
  sampleSys();
  const mem = memInfo();
  sysHist.push({ ts: Date.now(), cpu: cpuNow, mem: mem.total ? Math.round(100 * mem.used / mem.total) : 0, rx: Math.round(rateNow.rx), tx: Math.round(rateNow.tx), voice: [...users.values()].filter((u) => u.voice).length, online: users.size });
  while (sysHist.length > 288) sysHist.shift();
  // место кончается — скажем владельцам (не чаще раза в 12 часов)
  const d = diskInfo();
  if (d && d.total && d.free / d.total < 0.1 && Date.now() - diskWarnAt > 12 * 3600e3) {
    diskWarnAt = Date.now(); ev('disk', `свободно ${fmtSize(d.free)}`);
    for (const u of users.values()) if (can(u, 'stats')) for (const c of u.conns) send(c.ws, { t: 'notice', text: `На сервере кончается место: свободно ${fmtSize(d.free)}. Управление сервером → Сервер.`, warn: true });
  }
}, 5 * 60e3).unref();
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(path.join(CFG.data, f), 'utf8')); } catch { return null; } };
// ответ sysadmin.sh: следим за файлом и рассылаем ждущим
let lastSysTs = readJson('sys-last.json')?.ts || 0;
setInterval(() => {
  const l = readJson('sys-last.json');
  if (!l || l.ts === lastSysTs) return;
  lastSysTs = l.ts;
  for (const u of sysWaiters) if (u.conns.size) { if (l.msg) send(u.ws, { t: 'notice', text: l.msg.replace(/^!/, ''), warn: l.msg.startsWith('!') }); sysSend(u); }
  sysWaiters.clear();
}, 1500).unref();
async function filesTop() {
  const byRoom = new Map();
  for (const r of allChats()) {
    let size = 0, n = 0;
    for (const m of hist(r.id)) for (const f of m.files || []) { const meta = !f.expired && files.get(f.id); if (meta) { size += meta.size; n++; } }
    const k = r.up?.id || r.id, was = byRoom.get(k); // темы считаем вместе с их комнатой
    if (n) byRoom.set(k, { name: r.dm ? 'Личные сообщения' : (r.up || r).name, size: size + (was?.size || 0), n: n + (was?.n || 0) });
  }
  const dmsAll = [...byRoom.entries()].filter(([id]) => dms[id]).reduce((a, [, v]) => ({ name: v.name, size: a.size + v.size, n: a.n + v.n }), { name: 'Личные сообщения', size: 0, n: 0 });
  const list = [...byRoom.entries()].filter(([id]) => !dms[id]).map(([, v]) => v);
  if (dmsAll.n) list.push(dmsAll);
  return list.sort((a, b) => b.size - a.size).slice(0, 6);
}
async function sysSend(user) {
  if (!can(user, 'stats')) return;
  sampleSys();
  const mem = memInfo(), disk = diskInfo();
  const all = [...files.values()];
  const now = Date.now();
  const old = (d) => all.filter((f) => !f.keep && now - f.ts > d * 864e5).reduce((a, f) => a + f.size, 0);
  send(user.ws, {
    t: 'sys', os: readJson('sys-status.json')?.os || `${os.type()} ${os.release()}`,
    cpu: cpuNow, cores: os.cpus().length, load: os.loadavg().map((x) => Math.round(x * 100) / 100),
    mem, disk, net: rateNow, uptime: Math.round(os.uptime()), procUptime: Math.round(process.uptime()),
    files: { n: all.length, size: all.reduce((a, f) => a + f.size, 0), old30: old(30), old7: old(7), top: await filesTop(), days: CFG.fileDays },
    voice: [...users.values()].filter((u) => u.voice).length, online: users.size,
    hist: sysHist, status: lvl(user) >= 3 ? readJson('sys-status.json') : null, linux: process.platform === 'linux',
    backups: lvl(user) >= 3 ? [...files.values()].filter((f) => f.backup).map((f) => ({ id: f.id, name: f.name, size: f.size, ts: f.ts })) : [],
  });
}
// резервная копия: настройки и история (без файлов чата, если не попросили; без сертификата — он привязан к адресу сервера)
async function makeBackup(withFiles) {
  backupBusy = true;
  try {
    for (const f of [...files.values()].filter((x) => x.backup)) await removeFile(f.id); // храним только последнюю
    await flushHistory();
    const id = newId();
    const d = new Date();
    const name = `zvonok-backup-${d.toISOString().slice(0, 10)}${withFiles ? '-full' : ''}.tar.gz`;
    const out = path.join(DIR_FILES, id);
    const items = fs.readdirSync(CFG.data).filter((x) => !['files', 'update', 'tls', 'sys-request', 'update-request', 'sys-status.json', 'sys-last.json', 'spare', 'spare-try', 'spare-files.json', 'before-merge'].includes(x) && !x.endsWith('.tmp'));
    if (withFiles) items.push('files');
    await new Promise((res, rej) => execFile('tar', ['-czf', 'files/' + id, '--exclude', 'files/' + id, ...items], { cwd: CFG.data, timeout: 30 * 60e3 }, (e) => (e ? rej(e) : res())));
    const size = fs.statSync(out).size;
    const meta = { id, name, size, mime: 'application/gzip', ts: Date.now(), keep: true, backup: true };
    await fsp.writeFile(path.join(DIR_FILES, id + '.json'), JSON.stringify(meta));
    files.set(id, meta);
    return meta;
  } finally { backupBusy = false; }
}

async function adminSend(user) {
  const me = lvl(user), seeIp = can(user, 'settings') || can(user, 'ban');
  const ids = new Set([...Object.keys(SET.names), ...users.keys()]);
  const members = [...ids].map((id) => {
    const u = users.get(id); const n = SET.names[id] || {};
    return { id, name: u?.name || n.name || 'Без имени', color: u?.color || n.color || '#888888', role: SET.roles[id] || null, online: !!u, lastSeen: u ? 0 : (seen[id] || n.ts || 0), ip: seeIp ? (u?.ip || n.ip || '') : '' };
  }).filter((x) => !SET.bans[x.id]).sort((a, b) => roleLvl(b.role) - roleLvl(a.role) || b.online - a.online || (b.lastSeen - a.lastSeen));
  send(user.ws, {
    t: 'admin', you: SET.roles[user.id] || null, perms: SET.roles[user.id] === 'owner' ? PERMS : permsOf(SET.roles[user.id]), version: VERSION, latest: await latestVersion(), autoUpdate: SET.autoUpdate,
    ownerPass: !!SET.ownerPass,
    settings: { name: SET.name, color: SET.color, icon: SET.icon || '', maxFileMB: Math.round(CFG.maxFile / 1048576), fileDays: CFG.fileDays, membersRooms: SET.membersRooms, links: SET.links, eve: SET.eve || '', invitePerm: SET.invitePerm, turn: HAS_TURN, route: HAS_TURN ? SET.route : 'direct' },
    invites: can(user, 'settings') ? (cleanInvites(), Object.entries(SET.invites).map(([code, v]) => ({ id: sha(code).slice(0, 10), by: SET.names[v.by]?.name || '?', room: v.room ? (roomById(v.room)?.name || '') : '', uses: v.uses, max: v.max, exp: v.exp, ts: v.ts }))) : [],
    members, bans: can(user, 'ban') ? Object.entries(SET.bans).map(([id, b]) => ({ id, name: b.name, ts: b.ts, by: b.by })) : [],
    log: events.slice(-200).reverse().map((e) => (seeIp ? e : { ...e, ip: '' })),
  });
}

wss.on('connection', (ws, req) => {
  const { ip, via } = ipOf(req);
  const f = failures.get(ip);
  if (f && f.until > Date.now()) { send(ws, { t: 'error', code: 'blocked' }); return ws.close(4029, 'blocked'); }
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  let user = null, conn = null;
  const helloTimer = setTimeout(() => ws.close(4000, 'hello timeout'), 10e3);

  ws.on('message', (raw, isBinary) => {
    if (isBinary) return;
    let m;
    try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (!user) {
      if (m.t !== 'hello') return ws.close(4001, 'hello expected');
      if (!ID_RE.test(m.id || '')) return ws.close(4002, 'bad id');
      // вход: общая ссылка, личное приглашение или уже знакомый профиль (секрет совпал)
      const secret0 = typeof m.secret === 'string' && m.secret.length >= 16 && m.secret.length <= 100 ? m.secret : '';
      const member = !!SET.secrets[m.id] && !!secret0 && safeEqual(sha(secret0), SET.secrets[m.id]);
      const inv = !safeEqual(m.pass, CFG.groupPass) && !member ? inviteOk(m.pass) : null;
      if (!member && !inv && !safeEqual(m.pass, CFG.groupPass)) {
        const rec = failures.get(ip) || { n: 0, until: 0 };
        rec.n += 1; if (rec.n >= 8) { rec.until = Date.now() + 15 * 60e3; rec.n = 0; }
        failures.set(ip, rec);
        send(ws, { t: 'error', code: 'bad_pass' });
        log('неверный код от', ip); ev('bad_pass', '', ip);
        return ws.close(4003, 'bad pass');
      }
      failures.delete(ip);
      clearTimeout(helloTimer);
      const ban = SET.bans[m.id] || Object.values(SET.bans).find((b) => b.ip && b.ip === ip);
      if (ban) { ev('banned', cleanName(m.name), ip); send(ws, { t: 'error', code: 'banned' }); return ws.close(4007, 'banned'); }
      if ((kicks.get(m.id) || 0) > Date.now()) { send(ws, { t: 'error', code: 'kicked' }); return ws.close(4008, 'kicked'); }
      // секрет профиля: кто первым вошёл под этим id, тот им и владеет (id виден всем, секрет — нет)
      const secret = typeof m.secret === 'string' && m.secret.length >= 16 && m.secret.length <= 100 ? m.secret : '';
      if (SET.secrets[m.id]) {
        if (!secret || !safeEqual(sha(secret), SET.secrets[m.id])) { ev('id_taken', cleanName(m.name), ip); send(ws, { t: 'error', code: 'id_taken' }); return ws.close(4006, 'id taken'); }
      } else if (secret) SET.secrets[m.id] = sha(secret);
      if (OWNER_KEY && typeof m.owner === 'string' && safeEqual(m.owner, OWNER_KEY) && SET.roles[m.id] !== 'owner') { SET.roles[m.id] = 'owner'; ev('owner', cleanName(m.name), ip); setImmediate(() => broadcast(serverInfo())); }
      // приглашение в комнату: доступ к ней остаётся навсегда (даже если комната с паролем)
      const viaInvite = inviteOk(m.pass);
      if (viaInvite) {
        viaInvite.uses += 1;
        if (viaInvite.room) SET.access[m.id] = [...new Set([...(SET.access[m.id] || []), viaInvite.room])];
      }
      const newMember = !SET.names[m.id];
      SET.names[m.id] = { ...(SET.names[m.id] || {}), name: cleanName(m.name), color: cleanColor(m.color), ip, ts: Date.now() };
      if (SET.names[m.id].av && !cleanAv(SET.names[m.id].av)) SET.names[m.id].av = ''; // картинка пропала — пусть пришлёт заново
      setAv(m.id, m); giveHero(m.id);
      saveSet();
      if (newMember) setTimeout(broadcastMembers, 50);
      conn = { ws, ip };
      user = users.get(m.id);
      const fresh = !user;
      if (user && user.conns.size >= 6) { send(ws, { t: 'error', code: 'too_many' }); return ws.close(4009, 'too many devices'); }
      if (!user) {
        user = { id: m.id, ip, name: cleanName(m.name), color: cleanColor(m.color), conns: new Set(), voice: null, voiceConn: null, muted: false, deaf: false, problem: null, unlocked: new Set() };
        user.ws = muxWs(user);
        users.set(user.id, user);
      } else { user.name = cleanName(m.name); user.color = cleanColor(m.color); user.ip = ip; }
      user.conns.add(conn);
      for (const [id, d] of Object.entries(dms)) if (d.who.includes(user.id)) dms[id].names[user.id] = { name: user.name, color: user.color };
      send(ws, {
        t: 'welcome', you: user.id, version: VERSION, rooms: roomsPayload(user), dms: dmsPayload(user), users: presence(), talk: talks(),
        members: members(), events: eventsPayload(), gathers: gathersFor(user), emoji: assets('emoji'), sounds: assets('sounds'), packs: packsOut(), later: laterOut(user.id), ice: iceFor(user.id), filesKey: FILES_KEY, maxFile: CFG.maxFile,
        server: serverInfo(), via: via || undefined, role: SET.roles[user.id] || null, canInvite: canInvite(user), av: { v: SET.names[user.id].av || '', ts: SET.names[user.id].avTs || 0 }, hi: { v: SET.names[user.id].hi || '', ts: SET.names[user.id].hiTs || 0 },
        openRoom: viaInvite && viaInvite.room ? viaInvite.room : null, devices: user.conns.size,
      });
      if (REPLICA && process.send) process.send({ used: true });
      const due = SET.reminds.filter((x) => x.by === user.id && x.due); if (due.length) { SET.reminds = SET.reminds.filter((x) => !due.includes(x)); saveSet(); setTimeout(() => due.forEach(remindGo), 1500).unref(); }
      broadcastPresence();
      log('вошёл', user.name, ip, fresh ? '' : `(устройств: ${user.conns.size})`); ev('join', user.name, ip);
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
    try { handle(user, m, conn); } catch (e) { log('handle', m.t, e.message); }
  });

  ws.on('close', () => {
    clearTimeout(helloTimer);
    if (!user || !conn) return;
    user.conns.delete(conn);
    if (user.voiceConn === conn) { leaveVoice(user); if (user.conns.size) broadcastPresence(); }
    if (user.conns.size === 0 && users.get(user.id) === user) {
      users.delete(user.id);
      if (user.voice) leaveVoice(user);
      seen[user.id] = Date.now(); saveSeen();
      if (SET.names[user.id]) SET.names[user.id] = { ...SET.names[user.id], name: user.name, color: user.color };
      broadcastPresence();
      broadcastMembers();
      pushDmsToPartners(user.id);
      log('вышел', user.name); ev('leave', user.name, user.ip);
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

// ---------- запасной сервер: мы чей-то основной и (или) храним чужие копии ----------
const pemOf = () => { try { return tls ? fs.readFileSync(CFG.tlsCert, 'utf8') : ''; } catch { return ''; } };
function spareChanged() { for (const u of users.values()) if (SET.roles[u.id] === 'owner' && u.spareEye) spareSend(u); }
async function spareSend(u) { send(u.ws, { t: 'spare', main: mainSide ? mainSide.state() : { on: !!SET.spare, name: SET.spare?.name }, copies: hostSide ? await hostSide.list() : [], replica: REPLICA, version: VERSION }); }
if (!REPLICA) {
  hostSide = spareLib.createHost({
    dir: CFG.data, log, version: VERSION, turn: { secret: CFG.turnSecret, ip: CFG.publicIp }, onChange: spareChanged,
    ice: () => (!HAS_TURN ? [] : Array.from({ length: 8 }, (_, i) => { const username = `${Math.floor(Date.now() / 1000) + 72 * 3600}:spare${i}`; return { urls: [`turn:${CFG.publicIp}:3478?transport=udp`], username, credential: crypto.createHmac('sha1', CFG.turnSecret).update(username).digest('base64') }; })),
  });
  mainSide = spareLib.createMain({
    dir: CFG.data, files, dirFiles: DIR_FILES, log, set: { get: () => SET.spare || null }, onChange: spareChanged, restart: shutdown, flush: flushHistory, busyLine: () => [...users.values()].some((u) => u.voice),
    me: () => ({ version: VERSION, name: SET.name, main: { h: CFG.publicIp || '127.0.0.1', p: CFG.port, tls: !!tls, cert: pemOf() }, env: { groupPass: CFG.groupPass, filesKey: FILES_KEY, maxFileMB: Math.round(CFG.maxFile / 1048576), fileDays: CFG.fileDays } }),
  });
}

server.listen(CFG.port, CFG.host, () => { if (REPLICA && process.send) process.send({ port: server.address().port }); log(`Rumpus ${VERSION} слушает ${tls ? 'https' : 'http'}://${CFG.host}:${server.address().port}`); });

let closing = false;
async function shutdown() {
  if (closing) return; closing = true;
  setTimeout(() => process.exit(0), 12e3).unref();
  if (Object.keys(eves).length) SET.eves = eves;
  await hostSide?.close(); await flushHistory(); await Promise.all([saveSet(), saveRooms(), saveDms(), saveSeen()]);
  process.exit(0);
}
if (REPLICA) { process.on('message', (m) => { if (m === 'stop') shutdown(); }); process.on('disconnect', shutdown); }
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
