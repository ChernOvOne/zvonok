// Запасной сервер вживую: два сервера, основной «падает» и возвращается. node tools/spare-test.js [порт] [--tls]
const { spawn, execFileSync } = require('child_process'); const fs = require('fs'), os = require('os'), path = require('path'), https = require('https'), http = require('http');
const WebSocket = require('../server/node_modules/ws'); const { merge3 } = require('../server/spare');
const P = +(process.argv[2] || 8940), TLS = process.argv.includes('--tls'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'zv-spare-')), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let ok = 0, bad = 0; const check = (c, t) => { if (c) { ok++; console.log('  ✓', t); } else { bad++; console.log('  ✗', t); } };
process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning');
const eq = (a, b) => JSON.stringify(a) === JSON.stringify(b);
// слияние само по себе
check(eq(merge3([{ id: 'a', ts: 1 }], [{ id: 'a', ts: 1 }, { id: 'm', ts: 3 }], [{ id: 'a', ts: 1 }, { id: 't', ts: 2 }]).map((x) => x.id), ['a', 't', 'm']), 'слияние: новое с обеих сторон, по времени');
check(eq(merge3([{ id: 'a' }, { id: 'b' }], [{ id: 'a' }, { id: 'b' }], [{ id: 'b' }]), [{ id: 'b' }]), 'слияние: удалённое не возвращается');
check(eq(merge3({ x: 1, n: { a: { r: 'mod' } } }, { x: 2, n: { a: { r: 'mod' }, b: {} } }, { x: 1, n: { a: { r: 'admin' }, c: {} } }), { x: 2, n: { a: { r: 'admin' }, b: {}, c: {} } }), 'слияние: настройки и роли');
check(eq(merge3(['x', 'y'], ['x', 'y', 'm'], ['y', 't']), ['y', 'm', 't']), 'слияние: списки');

const procs = {}; let want = {};
const cert = (n) => { const d = path.join(tmp, n + '-tls'); fs.mkdirSync(d); execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '30', '-subj', '//CN=zvonok'.slice(process.platform === 'win32' ? 0 : 1), '-addext', 'subjectAltName=IP:127.0.0.1', '-keyout', d + '/key.pem', '-out', d + '/cert.pem'], { stdio: 'ignore' }); return d; };
const tlsDir = TLS ? { m: cert('m'), s: cert('s') } : {};
function start(n) { // как systemd: упал или вышел — поднимаем снова, пока нужен
  want[n] = true; const env = { ...process.env, ZV_PORT: n === 'm' ? P : P + 1, ZV_HOST: '127.0.0.1', ZV_DATA: path.join(tmp, n), ZV_GROUP_PASS: 'pass-of-' + n + '-123', ZV_OWNER_KEY: 'owner-key-' + n + '-123456', ZV_TURN_SECRET: 'turn-' + n, ZV_PUBLIC_IP: n === 'm' ? '127.0.0.1' : '127.0.0.9', ZV_NO_AUTOUPDATE: '1', ZV_SPARE_WAIT: '2000', ZV_SPARE_STEP: '500', ...(TLS ? { ZV_TLS_CERT: tlsDir[n] + '/cert.pem', ZV_TLS_KEY: tlsDir[n] + '/key.pem' } : {}) };
  delete env.NODE_TLS_REJECT_UNAUTHORIZED; // серверы между собой проверяют сертификат по-настоящему
  const log = fs.openSync(path.join(tmp, n + '.log'), 'a'), p = spawn(process.execPath, [path.join(__dirname, '../server/server.js')], { env, stdio: ['ignore', log, log] }); procs[n] = p;
  p.on('exit', () => { fs.closeSync(log); if (want[n]) setTimeout(() => want[n] && start(n), 300); });
}
const kill = (n) => new Promise((r) => { want[n] = false; const p = procs[n]; p.once('exit', r); p.kill('SIGKILL'); });
const base = (n) => `${TLS ? 'https' : 'http'}://127.0.0.1:${n === 'm' ? P : P + 1}`;
const get = (url, o = {}) => new Promise((res) => { const q = (url.startsWith('https') ? https : http).request(url, { method: o.method || 'GET', headers: o.headers, rejectUnauthorized: false }, (r) => { const l = []; r.on('data', (c) => l.push(c)); r.on('end', () => res({ code: r.statusCode, body: Buffer.concat(l), h: r.headers })); }); q.on('error', () => res({ code: 0 })); q.end(o.body); });
function client(url, id, name, pass, extra = {}) {
  return new Promise((res) => {
    const ws = new WebSocket(url.replace(/^http/, 'ws') + '/ws', { rejectUnauthorized: false }), c = { ws, got: [], w: null, open: false, send: (m) => ws.send(JSON.stringify(m)), wait: async (f, ms = 5000) => { const t = Date.now(); for (;;) { const m = c.got.find(f); if (m) return m; if (Date.now() - t > ms) return null; await sleep(40); } } };
    const t = setTimeout(() => { ws.terminate(); res(c); }, 6000); ws.on('error', () => {}); ws.on('close', () => { c.closed = true; clearTimeout(t); res(c); });
    ws.on('open', () => c.send({ t: 'hello', pass, id, secret: 'secret-of-' + id + '-0123456789', name, color: '#46d17e', ver: 1, ...extra }));
    ws.on('message', (d) => { const m = JSON.parse(d); c.got.push(m); if (m.t === 'welcome') { c.w = m; c.open = true; clearTimeout(t); res(c); } });
  });
}
const until = async (f, ms = 15000) => { const t = Date.now(); while (Date.now() - t < ms) { const v = await f(); if (v) return v; await sleep(150); } return null; };
const history = async (c, room) => { c.got = c.got.filter((x) => x.t !== 'history'); c.send({ t: 'history', room }); const m = await c.wait((x) => x.t === 'history' && x.room === room); return m?.msgs || []; };

(async () => {
  start('m'); start('s'); await until(async () => (await get(base('m') + '/health')).code === 200 && (await get(base('s') + '/health')).code === 200);
  const pm = 'pass-of-m-123', ps = 'pass-of-s-123', own = await client(base('m'), 'ownerOwner01', 'Вова', pm, { owner: 'owner-key-m-123456' }), ownS = await client(base('s'), 'ownerOwner01', 'Вова', ps, { owner: 'owner-key-s-123456' }), petya = await client(base('m'), 'petyaPetya01', 'Петя', pm);
  const room = own.w.rooms[0].id, up = async (b, key, t) => JSON.parse((await get(b + '/api/upload?name=a.txt', { method: 'POST', headers: { 'x-zv-key': key, 'content-type': 'text/plain', 'content-length': Buffer.byteLength(t) }, body: t })).body);
  own.send({ t: 'msg', room, text: 'до падения' }); const f1 = await up(base('m'), own.w.filesKey, 'первый файл'); own.send({ t: 'msg', room, text: 'с файлом', files: [f1.id] });
  petya.send({ t: 'spare_host', name: 'x' }); check((await petya.wait((x) => x.t === 'spare_host'))?.error === 'owner', 'не владелец ничего не настроит');
  // знакомство
  ownS.send({ t: 'spare_host', name: 'Основной' }); const k = await ownS.wait((x) => x.t === 'spare_host'); check(k?.id && k.key && (!TLS || /BEGIN CERT/.test(k.cert)), 'запасной выдал ключ');
  own.send({ t: 'spare_get' }); own.send({ t: 'spare_set', h: '127.0.0.1', p: P + 1, tls: TLS, cert: k.cert, f: 'fp', id: k.id, key: k.key, name: 'Запасной' });
  check((await own.wait((x) => x.t === 'server_info' && x.spare))?.spare.id === k.id && !JSON.stringify(own.got.filter((x) => x.t === 'server_info')).includes(k.key), 'приложения узнали адрес, ключ наружу не ушёл');
  check(await until(() => own.got.some((x) => x.t === 'spare' && x.main.ok && x.main.total === 1 && x.main.have === 1)), 'копия готова: ' + JSON.stringify(own.got.filter((x) => x.t === 'spare').at(-1)?.main));
  // основной жив: через запасной попадаем на него же
  const via = base('s') + '/s/' + k.id, v = await client(via, 'vasyaVasya01', 'Вася', pm); check(v.w?.via === true && !v.w.server.replica && await own.wait((x) => x.t === 'presence' && x.users.some((u) => u.name === 'Вася')), 'через запасной — на тот же сервер');
  v.send({ t: 'msg', room, text: 'привет через запасной' }); check(await own.wait((x) => x.t === 'msg' && x.m.text === 'привет через запасной'), 'сообщение дошло на основной');
  check((await get(`${via}/f/${f1.id}?k=${encodeURIComponent(v.w.filesKey)}`)).body?.toString() === 'первый файл', 'файл через запасной'); const f2 = await up(via, v.w.filesKey, 'второй файл'); check(f2.id && (await get(`${base('m')}/f/${f2.id}?k=${encodeURIComponent(own.w.filesKey)}`)).code === 200, 'загрузка через запасной');
  check((await get(`${base('s')}/sp/${k.id}/state`)).code === 403 && (await get(`${base('s')}/sp/${k.id}/d/server.json`, { headers: { 'x-zv-spare': 'x'.repeat(43) } })).code === 403 && (await get(`${base('s')}/s/AAAAAAAAAAAA/health`)).code === 404, 'без ключа копию не отдаёт');
  check((await get(`${base('s')}/sp/${k.id}/d/..%2f..%2fserver.json`, { headers: { 'x-zv-spare': k.key } })).code === 404 && (await get(`${base('s')}/sp/${k.id}/d/files/../../x.json`, { headers: { 'x-zv-spare': k.key } })).code === 404, 'за пределы копии не пускает');
  check(own.w.ice.length && (await client(base('m'), 'iceIceIce001', 'Лёд', pm)).w.ice.some((i) => /127\.0\.0\.9/.test(i.urls[0])), 'приложения получили и ретранслятор запасного');
  own.send({ t: 'role_set', id: 'petyaPetya01', role: 'mod' }); await sleep(1500);
  // падение основного
  let t0 = Date.now(); await kill('m'); const c = await until(async () => { const x = await client(via, 'petyaPetya01', 'Петя', pm); return x.w?.server.replica ? x : null; }); check(!!c, `запасной подхватил за ${((Date.now() - t0) / 1000).toFixed(1)} с`);
  const h = await history(c, room); check(h.some((x) => x.text === 'до падения') && h.some((x) => x.text === 'привет через запасной'), 'переписка на месте: ' + h.length); check(c.w.role === 'mod', 'роли на месте'); check((await get(`${via}/f/${f1.id}?k=${encodeURIComponent(c.w.filesKey)}`)).body?.toString() === 'первый файл' && c.w.filesKey === own.w.filesKey, 'старые файлы открываются по тем же ссылкам');
  c.send({ t: 'msg', room, text: 'пишу на запасном' }); const f3 = await up(via, c.w.filesKey, 'файл с запасного'); c.send({ t: 'msg', room, text: 'файл тут', files: [f3.id] }); const mine = (await c.wait((x) => x.t === 'msg' && x.m.text === 'пишу на запасном')).m;
  const own2 = await client(via, 'ownerOwner01', 'Вова', pm); check(own2.w.role === 'owner', 'владелец остался владельцем'); const gone = h.find((x) => x.text === 'до падения'); own2.send({ t: 'del', room, id: gone.id }); own2.send({ t: 'admin_set', name: 'Новое имя' }); own2.send({ t: 'room_create', name: 'Ночная' }); await sleep(300);
  const newcomer = await client(via, 'newNewNew001', 'Новенький', pm); check(!!newcomer.w, 'новый человек вошёл прямо на запасной');
  // пока основной лежал, на нём остались сообщения, которых запасной не видел
  const hf = path.join(tmp, 'm', 'history', room + '.json'), hm = JSON.parse(fs.readFileSync(hf, 'utf8')); hm.push({ ...hm[0], id: 'lateLate0001', text: 'не успело уйти', ts: Date.now() - 1 }); fs.writeFileSync(hf, JSON.stringify(hm));
  await sleep(2300); start('m'); check(await until(async () => (await get(base('m') + '/health')).code === 200), 'основной поднялся'); check(await until(() => c.closed, 5000), 'людей с запасного отпустили');
  const back = await client(base('m'), 'ownerOwner01', 'Вова', pm), hb = await history(back, room), tx = hb.map((x) => x.text); check(tx.filter((x) => x === 'пишу на запасном').length === 1 && tx.includes('не успело уйти') && !tx.includes('до падения') && hb.some((x) => x.id === mine.id), 'сообщения сошлись: ' + tx.join(' | '));
  check(back.w.server.name === 'Новое имя' && back.w.rooms.some((r) => r.name === 'Ночная') && back.w.members.concat(back.w.users).some((u) => u.name === 'Новенький'), 'имя, комната и новый человек перешли'); check((await get(`${base('m')}/f/${f3.id}?k=${encodeURIComponent(back.w.filesKey)}`)).body?.toString() === 'файл с запасного', 'файл с запасного открывается сразу');
  back.send({ t: 'spare_get' }); check(await until(() => back.got.some((x) => x.t === 'spare' && x.main.ok && x.main.have === x.main.total && x.main.total === 3)), 'копирование продолжилось: ' + JSON.stringify(back.got.filter((x) => x.t === 'spare').at(-1)?.main)); check(fs.existsSync(path.join(tmp, 'm', 'files', f3.id)), 'файл с запасного скачан');
  const again = await client(via, 'vasyaVasya01', 'Вася', pm); check(again.w?.via && !again.w.server.replica, 'запасной снова передаёт на основной');
  // вторая авария: запасной тоже перезапускался
  await sleep(1200); back.send({ t: 'msg', room, text: 'перед второй аварией' }); await sleep(3200); await kill('m'); const c2 = await until(async () => { const x = await client(via, 'petyaPetya01', 'Петя', pm); return x.w?.server.replica ? x : null; }); c2.send({ t: 'msg', room, text: 'вторая авария' }); await sleep(2500); await kill('s'); start('s');
  const c3 = await until(async () => { const x = await client(via, 'petyaPetya01', 'Петя', pm); return x.w?.server.replica ? x : null; }); const h3 = c3 ? (await history(c3, room)).map((x) => x.text) : []; check(h3.includes('вторая авария') && h3.includes('перед второй аварией'), 'запасной сам перезапустился и всё помнит');
  start('m'); const b2 = await until(async () => { const x = await client(base('m'), 'ownerOwner01', 'Вова', pm); return x.w ? x : null; }); const h4 = (await history(b2, room)).map((x) => x.text); check(h4.filter((x) => x === 'вторая авария').length === 1 && h4.filter((x) => x === 'пишу на запасном').length === 1, 'и снова сошлось, без повторов');
  // выключение
  b2.send({ t: 'spare_off' }); check(await b2.wait((x) => x.t === 'server_info' && x.spare === null) && await until(async () => (await get(via + '/health')).code === 404) && !fs.existsSync(path.join(tmp, 's', 'spare', k.id)), 'выключили — копия удалена');
  check(fs.existsSync(path.join(tmp, 's', 'server.json')) && !!(await client(base('s'), 'ownerOwner01', 'Вова', ps)).w, 'свой сервер на запасном не задет');
})().catch((e) => { bad++; console.log('СБОЙ', e.stack); }).finally(async () => {
  want = {}; for (const p of Object.values(procs)) p.kill('SIGKILL'); console.log(`\nпройдено ${ok}, не прошло ${bad}`); if (bad) for (const n of ['m', 's']) console.log(`--- ${n}\n` + fs.readFileSync(path.join(tmp, n + '.log'), 'utf8').split('\n').slice(-25).join('\n')); await sleep(300); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* занято */ } process.exit(bad ? 1 : 0);
});
