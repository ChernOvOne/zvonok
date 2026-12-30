'use strict';
// Запасной сервер. Два сервера Созвона одного владельца: основной всё время отдаёт запасному копию комнат, людей,
// переписки и файлов. Запасной отвечает приложениям по адресу /s/<id>/… :
//   основной жив      — просто передаёт связь дальше на основной (помогает, когда до основного не достучаться из сети человека);
//   основной замолчал — поднимает копию отдельным процессом, и все продолжают на ней.
// Когда основной вернулся, он до запуска забирает всё новое с запасного и сводит две версии по-честному:
// сравнивает с тем, что было в момент подхвата, поэтому ничего не теряется и не двоится.
const http = require('http');
const https = require('https');
const tlsMod = require('tls');
const net = require('net');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { fork, execFileSync } = require('child_process');
const { isDeepStrictEqual: eq } = require('util');

const WAIT = +(process.env.ZV_SPARE_WAIT || 25e3); // сколько основной может молчать, прежде чем запасной проверит его сам
const STEP = +(process.env.ZV_SPARE_STEP || 5e3); // как часто сверяемся
const ID = /^[A-Za-z0-9_-]{12}$/;
const PLAIN = ['server.json', 'rooms.json', 'dms.json', 'seen.json'];
const DATA = /^(?:(?:server|rooms|dms|seen)\.json|history\/[A-Za-z0-9_-]{1,64}\.json|files\/[A-Za-z0-9_-]{12}(?:\.json)?)$/;
const MIN_FREE = 2 * 1024 ** 3; // столько места на диске запасного не трогаем
const safeEqual = (a, b) => { const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? '')); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const sig = (s) => crypto.createHash('sha1').update(s).digest('base64url').slice(0, 10);
const readJson = async (f) => { try { return JSON.parse(await fsp.readFile(f, 'utf8')); } catch { return undefined; } };
async function writeFile(f, body) { await fsp.mkdir(path.dirname(f), { recursive: true }); await fsp.writeFile(f + '.tmp', body, { mode: 0o600 }); await fsp.rename(f + '.tmp', f); }
/** Все файлы данных, кроме вложений: пути относительно папки. */
async function jsonList(dir) {
  const h = await fsp.readdir(path.join(dir, 'history')).catch(() => []);
  return [...PLAIN.filter((f) => fs.existsSync(path.join(dir, f))), ...h.filter((f) => /^[A-Za-z0-9_-]{1,64}\.json$/.test(f)).map((f) => 'history/' + f)];
}

// ---------- запрос к другому серверу: сертификат сверяется с тем, который передали при знакомстве ----------
const wire = (p) => ({ host: p.h, port: p.p, ...(p.tls ? { ca: p.cert, servername: '', checkServerIdentity: () => undefined } : {}) });
const agents = new Map();
function agentOf(p) {
  const k = `${p.h}:${p.p}:${p.tls ? sig(p.cert || '') : ''}`;
  if (!agents.has(k)) agents.set(k, new (p.tls ? https : http).Agent({ keepAlive: true, maxSockets: 6, keepAliveMsecs: 8e3 }));
  return agents.get(k);
}
function call(p, method, url, { json, body, len, key, timeout = 10e3, raw, max = 256e6 } = {}) {
  return new Promise((ok, no) => {
    const headers = { 'x-zv-spare': key || p.key || '' };
    if (json !== undefined) { body = zlib.gzipSync(JSON.stringify(json)); headers['content-encoding'] = 'gzip'; }
    if (Buffer.isBuffer(body)) len = body.length;
    if (len !== undefined) headers['content-length'] = len;
    const q = (p.tls ? https : http).request({ ...wire(p), agent: agentOf(p), method, path: url, headers }, (r) => {
      if (raw) return ok(r);
      const out = []; let n = 0;
      r.on('data', (c) => { n += c.length; if (n > max) q.destroy(new Error('слишком большой ответ')); else out.push(c); });
      r.on('end', () => {
        try { let b = Buffer.concat(out); if (r.headers['content-encoding'] === 'gzip') b = zlib.gunzipSync(b); let j = null; if (/json/.test(r.headers['content-type'] || '')) j = JSON.parse(b.toString()); ok({ code: r.statusCode, json: j, body: b }); } catch (e) { no(e); }
      });
      r.on('error', no);
    });
    q.setTimeout(timeout, () => q.destroy(new Error('нет ответа')));
    q.on('error', no);
    if (body && body.pipe) { body.on('error', (e) => q.destroy(e)); body.pipe(q); } else q.end(body);
  });
}
const stateUrl = (s, what) => `/sp/${s.id}${what ? '/' + what : ''}`;

// ---------- слияние: было (b), у основного (m), у запасного (t) ----------
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const byId = (a) => Array.isArray(a) && a.every((x) => isObj(x) && typeof x.id === 'string');
const flat = (a) => Array.isArray(a) && a.every((x) => x === null || typeof x !== 'object');
function merge3(b, m, t) {
  if (eq(m, t) || eq(b, t)) return m;
  if (eq(b, m)) return t;
  if (isObj(m) && isObj(t)) {
    const o = isObj(b) ? b : {}, out = {};
    for (const k of new Set([...Object.keys(m), ...Object.keys(t)])) {
      if (k === '__proto__') continue;
      // удалили с одной стороны: если на другой не трогали — удаляем, иначе оставляем правку
      if (!(k in t)) { if (!(k in o) || !eq(o[k], m[k])) out[k] = m[k]; } else if (!(k in m)) { if (!(k in o) || !eq(o[k], t[k])) out[k] = t[k]; } else out[k] = merge3(o[k], m[k], t[k]);
    }
    return out;
  }
  if (byId(m) && byId(t)) {
    const map = (a) => new Map((Array.isArray(a) ? a : []).filter(isObj).map((x) => [x.id, x])), B = map(b), M = map(m), T = map(t), out = [];
    const keep = (id) => {
      const x = M.get(id), y = T.get(id), z = B.get(id);
      if (x && y) return merge3(z, x, y);
      const one = x || y; return z && eq(z, one) ? null : one;
    };
    for (const id of new Set([...T.keys(), ...M.keys()])) { const x = keep(id); if (x) out.push(x); }
    return out.length && out.every((x) => typeof x.ts === 'number') ? out.sort((x, y) => x.ts - y.ts) : out;
  }
  if (flat(m) && flat(t)) { const o = new Set(Array.isArray(b) ? b : []); return [...new Set([...m, ...t])].filter((x) => (m.includes(x) && t.includes(x)) || !o.has(x)); }
  if (typeof m === 'number' && typeof t === 'number') return Math.max(m, t); // когда прочитано, когда был в сети
  return t;
}

// ---------- основной вернулся: до запуска забрать новое с запасного ----------
/** Зовётся первой строкой сервера, пока данные ещё не прочитаны. Отдельный процесс — чтобы дождаться сети и не запускаться раньше. */
function returnSync(dir) {
  let s; try { s = JSON.parse(fs.readFileSync(path.join(dir, 'server.json'), 'utf8')).spare; } catch { return; }
  if (!s || !ID.test(s.id || '')) return;
  try { execFileSync(process.execPath, [__filename, '--return', dir], { timeout: 120e3, stdio: 'inherit', env: { ...process.env, NODE_OPTIONS: '' } }); } catch (e) { console.error('запасной сервер: не удалось забрать новое —', e.message.split('\n')[0]); }
}
async function comeBack(dir) {
  const s = (await readJson(path.join(dir, 'server.json')))?.spare; if (!s) return;
  const st = await call(s, 'GET', stateUrl(s, 'state'), { timeout: 4e3 }).catch(() => null);
  if (!st || st.code !== 200 || !st.json?.serving) return;
  const r = await call(s, 'POST', stateUrl(s, 'back'), { timeout: 60e3 });
  if (r.code !== 200) throw new Error('запасной ответил ' + r.code);
  const { base, now, files } = r.json, old = path.join(dir, 'before-merge');
  await fsp.rm(old, { recursive: true, force: true });
  let n = 0;
  for (const f of new Set([...Object.keys(base), ...Object.keys(now)])) {
    if (!DATA.test(f) || f.startsWith('files/')) continue;
    const at = path.join(dir, f), mine = await readJson(at); let res;
    if (!(f in now)) { if (mine !== undefined && eq(mine, base[f])) { await writeFile(path.join(old, f), JSON.stringify(mine)); await fsp.rm(at, { force: true }); n++; } continue; }
    res = mine === undefined ? now[f] : merge3(base[f], mine, now[f]);
    if (f === 'server.json') res = { ...res, spare: mine?.spare || s };
    if (mine !== undefined && eq(res, mine)) continue;
    if (mine !== undefined) await writeFile(path.join(old, f), JSON.stringify(mine)); // прежнее лежит рядом до следующего раза
    await writeFile(at, JSON.stringify(res)); n++;
  }
  // вложения докачаем уже после запуска
  const want = files.filter((m) => ID.test(m?.id || '') && !fs.existsSync(path.join(dir, 'files', m.id + '.json')));
  if (want.length) await writeFile(path.join(dir, 'spare-files.json'), JSON.stringify(want));
  await call(s, 'POST', stateUrl(s, 'done'), { timeout: 20e3 });
  console.log(`запасной сервер: вернулись, изменено файлов ${n}, докачать вложений ${want.length}`);
}

// ---------- основной ----------
function createMain({ dir, files, dirFiles, me, set, log, onChange, restart, busyLine, flush }) {
  const st = { ok: false, last: 0, err: '', have: 0, total: 0, bytes: 0, ice: [], wait: 0 };
  const sent = new Map(); let known = null, jsonBusy = false, fileBusy = false, told = '', pend = new Map(), stop = false, ready = false;
  readJson(path.join(dir, 'spare-files.json')).then((l) => { for (const m of l || []) pend.set(m.id, m); });
  const say = () => { const k = [st.ok, st.err, st.have, st.total].join(); if (k !== told) { told = k; onChange(); } };
  const reset = () => { sent.clear(); known = null; ready = false; Object.assign(st, { ok: false, last: 0, err: '', have: 0, total: 0, bytes: 0, ice: [], wait: 0 }); };
  const fail = (e) => { st.ok = false; st.err = e; say(); };
  async function jsonTick() {
    const s = set.get(); if (!s || jsonBusy || stop) return; jsonBusy = true;
    try {
      const r = await call(s, 'POST', stateUrl(s, 'beat'), { json: me() });
      if (r.code === 403 || r.code === 404) return fail('gone');
      if (r.code !== 200) return fail('code ' + r.code);
      if (r.json.serving) { // запасной работал сам, пока нас не было видно: перезапускаемся и сводим
        const mark = path.join(dir, 'spare-try'), was = await fsp.stat(mark).then((x) => x.mtimeMs, () => 0);
        fail('merge'); if (Date.now() - was < 10 * 60e3) return;
        await fsp.writeFile(mark, ''); log('запасной сервер работал сам — перезапуск, чтобы забрать новое'); return restart();
      }
      st.ice = r.json.ice || []; if (!r.json.ready && ready) { sent.clear(); known = null; ready = false; }
      await flush(); const list = await jsonList(dir);
      for (const f of list) {
        const at = path.join(dir, f), i = await fsp.stat(at).catch(() => null); if (!i) continue;
        const k = i.mtimeMs + ':' + i.size; if (sent.get(f) === k) continue;
        const body = await fsp.readFile(at); try { JSON.parse(body); } catch { continue; } // как раз пишется — возьмём в следующий раз
        const p = await call(s, 'PUT', stateUrl(s, 'd/' + f), { body: zlib.gzipSync(body), timeout: 30e3 }); if (p.code !== 200) return fail(p.code === 507 ? 'space' : 'code ' + p.code);
        sent.set(f, k);
      }
      for (const f of [...sent.keys()]) if (!list.includes(f)) { await call(s, 'DELETE', stateUrl(s, 'd/' + f)); sent.delete(f); }
      if (!ready) { await call(s, 'POST', stateUrl(s, 'ready')); ready = true; }
      st.ok = true; st.last = Date.now(); if (st.err !== 'space') st.err = ''; say();
    } catch (e) { fail(/нет ответа|ECONN|EHOST|ENET|ETIMEDOUT|socket/i.test(e.message + e.code) ? 'offline' : /cert|self.signed|issuer/i.test(e.message + e.code) ? 'cert' : e.message); } finally { jsonBusy = false; }
  }
  async function fileTick() {
    const s = set.get(); if (!s || fileBusy || stop || !st.ok || Date.now() < st.wait) return; fileBusy = true;
    try {
      while (pend.size) { // сначала то, что загрузили, пока работал запасной
        const m = pend.values().next().value, r = await call(s, 'GET', stateUrl(s, 'd/files/' + m.id), { raw: true, timeout: 30e3 });
        if (r.statusCode === 200) {
          const at = path.join(dirFiles, m.id), w = fs.createWriteStream(at + '.part');
          await new Promise((ok, no) => { r.pipe(w); r.on('error', no); r.on('aborted', () => no(new Error('обрыв'))); w.on('finish', ok); w.on('error', no); });
          if ((await fsp.stat(at + '.part')).size !== m.size) throw new Error('файл пришёл не полностью');
          await fsp.rename(at + '.part', at); await writeFile(at + '.json', JSON.stringify(m)); files.set(m.id, m);
        } else r.resume();
        pend.delete(m.id); await writeFile(path.join(dir, 'spare-files.json'), JSON.stringify([...pend.values()]));
      }
      await fsp.rm(path.join(dir, 'spare-files.json'), { force: true });
      const all = [...files.values()].filter((m) => !m.backup); st.total = all.length;
      if (!known) {
        const r = await call(s, 'POST', stateUrl(s, 'files'), { json: { ids: Object.fromEntries(all.map((m) => [m.id, sig(JSON.stringify(m))])) }, timeout: 60e3 }); if (r.code !== 200) return;
        const need = new Set(r.json.need), meta = new Set(r.json.meta); known = new Map(all.filter((m) => !need.has(m.id)).map((m) => [m.id, meta.has(m.id) ? '' : JSON.stringify(m)]));
      }
      st.have = known.size; say();
      for (const m of all) {
        const j = JSON.stringify(m); if (known.get(m.id) === j || stop || set.get() !== s) continue;
        if (!known.has(m.id)) {
          const src = fs.createReadStream(path.join(dirFiles, m.id), { highWaterMark: 256 * 1024 });
          if (busyLine()) src.on('data', (c) => { src.pause(); setTimeout(() => src.resume(), c.length / 3000); }); // идёт разговор — не больше 3 МБ/с, чтобы не мешать голосу
          const r = await call(s, 'PUT', stateUrl(s, 'd/files/' + m.id), { body: src, len: m.size, timeout: 60e3 }).catch((e) => { if (e.code === 'ENOENT') return { code: 0 }; throw e; });
          if (r.code === 0) continue; // файл удалили, пока отправляли
          if (r.code === 507) { st.wait = Date.now() + 10 * 60e3; st.err = 'space'; return say(); }
          if (r.code !== 200) return;
          st.bytes += m.size;
        }
        const r = await call(s, 'PUT', stateUrl(s, 'd/files/' + m.id + '.json'), { body: zlib.gzipSync(j) }); if (r.code !== 200) return;
        known.set(m.id, j); st.have = known.size; say();
      }
      if (st.err === 'space') { st.err = ''; say(); }
      for (const id of [...known.keys()]) if (!files.has(id)) { await call(s, 'DELETE', stateUrl(s, 'd/files/' + id)); known.delete(id); }
      st.have = known.size; say();
    } catch (e) { log('запасной сервер, файлы:', e.message); } finally { fileBusy = false; }
  }
  const tick = () => { jsonTick().then(fileTick); };
  const timer = setInterval(tick, STEP); if (set.get()) setTimeout(tick, 300);
  return {
    state: () => { const s = set.get(); return s ? { on: true, name: s.name, h: s.h, ok: st.ok, last: st.last, err: st.err, have: st.have, total: st.total } : { on: false }; },
    changed() { reset(); tick(); }, ice: () => st.ice,
    async drop(s) { const r = await call(s, 'DELETE', stateUrl(s)).catch(() => null); return !!r && r.code === 200; },
    /** Вложение ещё не докачали с запасного — отдаём прямо оттуда. */
    async through(id, res, headers) {
      const s = set.get(), m = pend.get(id); if (!s || !m) return false;
      const r = await call(s, 'GET', stateUrl(s, 'd/files/' + id), { raw: true }).catch(() => null); if (!r || r.statusCode !== 200) { r?.resume(); return false; }
      res.writeHead(200, headers(m)); r.pipe(res); r.on('error', () => res.destroy()); return true;
    },
    close() { stop = true; clearInterval(timer); },
  };
}

// ---------- запасной: хранит чужие копии ----------
function createHost({ dir, log, ice, version, turn, onChange }) {
  const root = path.join(dir, 'spare'), reps = new Map(); let closing = false;
  const at = (r, ...x) => path.join(root, r.id, ...x);
  const save = (r) => writeFile(path.join(root, r.id + '.json'), JSON.stringify({ id: r.id, key: r.key, name: r.name, by: r.by, ts: r.ts, main: r.main, env: r.env, ready: r.ready, serving: r.serving, used: r.used, since: r.since })).catch((e) => log('запасной, запись:', e.message));
  try {
    for (const f of fs.readdirSync(root)) if (/^[A-Za-z0-9_-]{12}\.json$/.test(f)) { const r = JSON.parse(fs.readFileSync(path.join(root, f), 'utf8')); if (ID.test(r.id || '') && r.key) reps.set(r.id, { ...r, last: Date.now(), tun: new Set() }); }
  } catch { /* копий ещё нет */ }
  const free = async () => { try { const s = await fsp.statfs(dir); return s.bavail * s.bsize; } catch { return Infinity; } };

  function child(r) {
    if (r.child || closing || r.handing) return;
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ZV_')));
    Object.assign(env, { ZV_REPLICA: '1', ZV_NO_AUTOUPDATE: '1', ZV_PORT: '0', ZV_HOST: '127.0.0.1', ZV_DATA: at(r, 'data'), ZV_GROUP_PASS: r.env.groupPass, ZV_FILES_KEY: r.env.filesKey, ZV_TURN_SECRET: turn.secret, ZV_PUBLIC_IP: turn.ip, ZV_VIA_KEY: r.key, ZV_MAX_FILE_MB: String(r.env.maxFileMB || 500), ZV_FILE_DAYS: String(r.env.fileDays || 30) });
    const c = r.child = fork(path.join(__dirname, 'server.js'), [], { env, execArgv: ['--max-old-space-size=160'] }), t0 = Date.now(); r.port = 0;
    c.on('message', (m) => { if (m?.port) { r.port = m.port; log(`запасной: «${r.name}» работает отсюда`); onChange(); } if (m?.used && !r.used) { r.used = true; save(r); } });
    c.on('error', (e) => log('запасной, копия:', e.message));
    c.on('exit', () => { r.child = null; r.port = 0; if (r.serving && !r.handing && !closing) setTimeout(() => child(r), Date.now() - t0 < 5e3 ? 15e3 : 1500); });
  }
  const quit = (r) => new Promise((ok) => { const c = r.child; if (!c) return ok(); const t = setTimeout(() => c.kill('SIGKILL'), 8e3); c.once('exit', () => { clearTimeout(t); ok(); }); try { c.send('stop'); } catch { c.kill(); } });
  const cut = (r) => { for (const s of r.tun) s.destroy(); r.tun.clear(); };
  async function serve(r) {
    if (r.serving || r.busy) return; r.busy = true;
    try {
      // запоминаем, с чего начали: по этому потом сводятся изменения
      await fsp.rm(at(r, 'base'), { recursive: true, force: true });
      for (const f of await jsonList(at(r, 'data'))) { await fsp.mkdir(path.dirname(at(r, 'base', f)), { recursive: true }); await fsp.copyFile(at(r, 'data', f), at(r, 'base', f)); }
      await writeFile(at(r, 'base', 'files.json'), JSON.stringify((await fsp.readdir(at(r, 'data', 'files')).catch(() => [])).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5))));
      r.serving = true; r.used = false; r.since = Date.now(); await save(r); cut(r);
      log(`запасной: основной «${r.name}» не отвечает, работаем вместо него`); child(r); onChange();
    } catch (e) { log('запасной, подхват:', e.message); } finally { r.busy = false; }
  }
  async function toBase(r) { // никто не заходил — просто забываем, что начинали
    r.handing = Date.now(); await quit(r);
    const b = await jsonList(at(r, 'base')); for (const f of await jsonList(at(r, 'data'))) if (!b.includes(f)) await fsp.rm(at(r, 'data', f), { force: true });
    for (const f of b) await fsp.copyFile(at(r, 'base', f), at(r, 'data', f));
    await follow(r);
  }
  async function follow(r) { r.serving = false; r.used = false; r.handing = 0; r.fail = 0; r.last = Date.now(); await fsp.rm(at(r, 'base'), { recursive: true, force: true }); await save(r); cut(r); onChange(); }
  async function watch() {
    for (const r of reps.values()) {
      if (!r.ready && Date.now() - r.ts > 864e5) { await drop(r.id); continue; } // договорились, но копировать так и не начали
      if (r.handing && Date.now() - r.handing > 90e3) r.handing = 0; // основной начал забирать и пропал
      if (r.serving) { child(r); continue; }
      if (!r.ready || !r.main || Date.now() - r.last < WAIT) { r.fail = 0; continue; }
      const h = await call(r.main, 'GET', '/health', { timeout: 4e3 }).catch(() => null);
      if (h?.code === 200) r.fail = 0; else if (Date.now() - r.last >= WAIT && (r.fail = (r.fail || 0) + 1) >= 2) await serve(r);
    }
  }
  const timer = setInterval(() => { watch().catch((e) => log('запасной:', e.message)); }, STEP);

  const json = (res, code, o) => { const b = zlib.gzipSync(JSON.stringify(o)); res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-encoding': 'gzip', 'content-length': b.length }); res.end(b); };
  const body = (req, max = 64e6) => new Promise((ok, no) => { const l = []; let n = 0; req.on('data', (c) => { n += c.length; if (n > max) { no(new Error('велико')); req.destroy(); } else l.push(c); }); req.on('end', () => { try { const b = Buffer.concat(l); ok(req.headers['content-encoding'] === 'gzip' || (b[0] === 0x1f && b[1] === 0x8b) ? zlib.gunzipSync(b, { maxOutputLength: 256e6 }) : b); } catch (e) { no(e); } }); req.on('error', no); req.on('aborted', () => no(new Error('обрыв'))); });

  // разговор двух серверов: /sp/<id>/…, только с ключом
  async function sync(req, res, u) {
    const [, , id, what = '', ...rest] = u.pathname.split('/'), r = ID.test(id || '') && reps.get(id);
    if (!r) return json(res, 404, {}); if (!safeEqual(req.headers['x-zv-spare'], r.key)) return json(res, 403, {});
    if (!r.serving) r.last = Date.now();
    if (req.method === 'DELETE' && !what) { await drop(r.id); return json(res, 200, {}); }
    if (what === 'state') return json(res, 200, { serving: !!r.serving, version });
    if (what === 'beat') {
      const m = JSON.parse(await body(req, 1e6)), was = JSON.stringify([r.main, r.env, r.name]);
      if (r.serving && !r.used && !r.handing) await toBase(r);
      if (!r.serving) { r.main = m.main; r.env = m.env; r.name = String(m.name || '').slice(0, 40); if (JSON.stringify([r.main, r.env, r.name]) !== was) save(r); }
      return json(res, 200, { serving: !!r.serving, ready: !!r.ready, ice: ice(), version });
    }
    if (what === 'back') { // основной забирает накопленное
      if (!r.serving) return json(res, 409, {});
      r.handing = Date.now(); await quit(r); cut(r);
      const all = async (d) => Object.fromEntries((await Promise.all((await jsonList(at(r, d))).map(async (f) => [f, await readJson(at(r, d, f))]))).filter(([, v]) => v !== undefined));
      const had = new Set(await readJson(at(r, 'base', 'files.json')) || []), files = [];
      for (const f of await fsp.readdir(at(r, 'data', 'files')).catch(() => [])) if (f.endsWith('.json') && !had.has(f.slice(0, -5))) { const m = await readJson(at(r, 'data', 'files', f)); if (m && !m.backup) files.push(m); }
      r.handing = Date.now(); return json(res, 200, { base: await all('base'), now: await all('data'), files });
    }
    if (what === 'done') { await follow(r); log(`запасной: «${r.name}» вернулся на основной`); return json(res, 200, {}); }
    if (what === 'd' && req.method === 'GET') {
      const f = rest.join('/'); if (!DATA.test(f)) return json(res, 404, {});
      const i = await fsp.stat(at(r, 'data', f)).catch(() => null); if (!i) return json(res, 404, {});
      res.writeHead(200, { 'content-length': i.size, 'content-type': 'application/octet-stream' }); const s = fs.createReadStream(at(r, 'data', f)); s.on('error', () => res.destroy()); return s.pipe(res);
    }
    if (r.serving) return json(res, 409, { serving: true }); // сейчас работаем сами, чужая запись всё испортит
    if (what === 'ready') { if (!r.ready) { r.ready = true; await save(r); onChange(); } return json(res, 200, {}); }
    if (what === 'files') {
      const { ids } = JSON.parse(await body(req)), need = [], meta = [], have = new Set(await fsp.readdir(at(r, 'data', 'files')).catch(() => []));
      for (const [f, k] of Object.entries(ids)) { if (!ID.test(f)) continue; if (!have.has(f) || !have.has(f + '.json')) need.push(f); else if (sig(JSON.stringify(await readJson(at(r, 'data', 'files', f + '.json')) ?? null)) !== k) meta.push(f); }
      for (const f of have) if (!(f.replace(/\.(json|part)$/, '') in ids)) await fsp.rm(at(r, 'data', 'files', f), { force: true });
      return json(res, 200, { need, meta });
    }
    if (what === 'd') {
      const f = rest.join('/'), to = at(r, 'data', f); if (!DATA.test(f)) return json(res, 400, {});
      if (req.method === 'DELETE') { await fsp.rm(to, { force: true }); if (/^files\/[^.]+$/.test(f)) await fsp.rm(to + '.json', { force: true }); return json(res, 200, {}); }
      if (req.method !== 'PUT') return json(res, 405, {});
      if (f.endsWith('.json')) { const b = await body(req); JSON.parse(b); if (r.serving) return json(res, 409, {}); await writeFile(to, b); return json(res, 200, {}); }
      const len = +req.headers['content-length']; if (!(len >= 0) || await free() - len < MIN_FREE) { json(res, 507, {}); return req.destroy(); }
      await fsp.mkdir(path.dirname(to), { recursive: true }); const w = fs.createWriteStream(to + '.part'); let n = 0;
      try { await new Promise((ok, no) => { req.on('data', (c) => { n += c.length; r.last = Date.now(); if (n > len) no(new Error('велико')); }); req.on('aborted', () => no(new Error('обрыв'))); req.on('error', no); w.on('error', no); w.on('finish', ok); req.pipe(w); }); if (n !== len) throw new Error('не полностью'); } catch (e) { w.destroy(); await fsp.rm(to + '.part', { force: true }); throw e; }
      await fsp.rename(to + '.part', to); return json(res, 200, {});
    }
    return json(res, 404, {});
  }
  // приложения: /s/<id>/… — на основной или на поднятую копию
  const route = (url) => { const m = /^\/s\/([A-Za-z0-9_-]{12})(\/.*)$/.exec(url), r = m && reps.get(m[1]); if (!r) return null; return { r, url: m[2], to: r.serving ? (r.port && !r.handing ? { h: '127.0.0.1', p: r.port } : null) : r.ready ? r.main : null }; };
  function pass(req, res, ip) {
    const g = route(req.url); if (!g) { res.writeHead(404); return res.end(); } if (!g.to) { res.writeHead(503, { 'retry-after': '3' }); return res.end(); }
    const headers = { ...req.headers, 'x-forwarded-for': ip, 'x-zv-via': g.r.key }; delete headers.host; delete headers.connection;
    const q = (g.to.tls ? https : http).request({ ...wire(g.to), agent: agentOf(g.to), method: req.method, path: g.url, headers }, (p) => { const h = { ...p.headers }; delete h.connection; delete h['keep-alive']; res.writeHead(p.statusCode, h); p.pipe(res); p.on('error', () => res.destroy()); });
    q.on('error', () => { if (res.headersSent) res.destroy(); else { res.writeHead(502); res.end(); } }); res.on('close', () => { if (!res.writableEnded) q.destroy(); }); req.pipe(q);
  }
  function upgrade(req, sock, head, ip) {
    const g = route(req.url), no = (c) => { sock.end(`HTTP/1.1 ${c}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`); };
    sock.on('error', () => {}); if (!g) return no('404 Not Found'); if (!g.to) return no('503 Service Unavailable');
    const w = wire(g.to), o = g.to.tls ? tlsMod.connect(w) : net.connect(w.port, w.host); let open = false;
    const t = setTimeout(() => o.destroy(), 8e3), end = () => { clearTimeout(t); g.r.tun.delete(sock); o.destroy(); if (!open) no('502 Bad Gateway'); else sock.destroy(); };
    o.on(g.to.tls ? 'secureConnect' : 'connect', () => {
      open = true; clearTimeout(t); g.r.tun.add(sock); let h = `GET ${g.url} HTTP/1.1\r\n`;
      for (let i = 0; i < req.rawHeaders.length; i += 2) if (!/^x-(forwarded-for|zv-via)$/i.test(req.rawHeaders[i])) h += `${req.rawHeaders[i]}: ${req.rawHeaders[i + 1]}\r\n`;
      o.write(`${h}x-forwarded-for: ${ip}\r\nx-zv-via: ${g.r.key}\r\n\r\n`); if (head?.length) o.write(head);
      o.setNoDelay(true); sock.setNoDelay(true); o.setKeepAlive(true, 20e3); sock.setKeepAlive(true, 20e3); o.pipe(sock); sock.pipe(o);
    });
    o.on('error', () => {}); o.on('close', end); sock.on('close', () => { g.r.tun.delete(sock); o.destroy(); });
  }
  async function drop(id) { const r = reps.get(id); if (!r) return false; reps.delete(id); r.serving = false; cut(r); await quit(r); await fsp.rm(path.join(root, id), { recursive: true, force: true }); await fsp.rm(path.join(root, id + '.json'), { force: true }); onChange(); return true; }
  return {
    async add(name, by) { const r = { id: crypto.randomBytes(9).toString('base64url'), key: crypto.randomBytes(32).toString('base64url'), name: String(name || '').slice(0, 40), by, ts: Date.now(), last: Date.now(), tun: new Set() }; await fsp.mkdir(at(r, 'data', 'files'), { recursive: true }); reps.set(r.id, r); await save(r); return r; },
    async list() {
      const out = [];
      for (const r of reps.values()) { let size = 0, n = 0; for (const f of await fsp.readdir(at(r, 'data', 'files')).catch(() => [])) { const i = await fsp.stat(at(r, 'data', 'files', f)).catch(() => null); if (i) { size += i.size; if (!f.includes('.')) n++; } } out.push({ id: r.id, name: r.name, ts: r.ts, last: r.last, ready: !!r.ready, serving: !!r.serving, since: r.since || 0, files: n, size }); }
      return out;
    },
    http(req, res, u, ip) { if (u.pathname.startsWith('/sp/')) { sync(req, res, u).catch((e) => { log('запасной:', e.message); if (!res.headersSent) { res.writeHead(400); res.end(); } }); return true; } if (u.pathname.startsWith('/s/')) { pass(req, res, ip); return true; } return false; },
    upgrade, drop, busy: () => [...reps.values()].some((r) => r.serving && r.used),
    async close() { closing = true; clearInterval(timer); await Promise.all([...reps.values()].map(quit)); },
  };
}

module.exports = { returnSync, createMain, createHost, merge3 };
if (require.main === module && process.argv[2] === '--return') comeBack(process.argv[3]).then(() => process.exit(0), (e) => { console.error('запасной сервер:', e.message); process.exit(1); });
