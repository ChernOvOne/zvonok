// Проверка протокола сервера: node tools/server-test.js http://127.0.0.1:8790 <groupPass>
const WebSocket = require('../server/node_modules/ws');
const base = process.argv[2] || 'http://127.0.0.1:8790';
const pass = process.argv[3] || 'test-pass-123';
const wsUrl = base.replace(/^http/, 'ws') + '/ws';
let ok = 0, bad = 0;
const check = (cond, label) => { if (cond) { ok++; console.log('  ✓', label); } else { bad++; console.log('  ✗', label); } };

function client(id, name, p = pass) {
  return new Promise((resolve) => {
    const ws = new WebSocket(wsUrl);
    const inbox = [];
    const waiters = [];
    ws.on('message', (raw) => {
      const m = JSON.parse(raw);
      inbox.push(m);
      for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.res(m); }
    });
    const c = {
      ws, inbox,
      send: (o) => ws.send(JSON.stringify(o)),
      wait: (pred, ms = 3000) => new Promise((res, rej) => {
        const hit = inbox.find(pred); if (hit) { inbox.splice(inbox.indexOf(hit), 1); return res(hit); }
        const w = { pred, res: (m) => { clearTimeout(t); inbox.splice(inbox.indexOf(m), 1); res(m); } };
        const t = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); rej(new Error('timeout ' + pred)); }, ms);
        waiters.push(w);
      }),
      closed: new Promise((r) => ws.on('close', (code) => r(code))),
    };
    ws.on('open', () => { c.send({ t: 'hello', pass: p, id, name, color: '#3a8ee8' }); resolve(c); });
  });
}

(async () => {
  console.log('Сервер:', base);
  const h = await (await fetch(base + '/health')).json();
  check(h.ok === true, 'health отвечает');

  const intruder = await client('intruder01', 'Чужой', 'wrong-pass');
  const err = await intruder.wait((m) => m.t === 'error');
  check(err.code === 'bad_pass', 'неверный код отклонён');
  check((await intruder.closed) === 4003, 'соединение закрыто с кодом 4003');

  const a = await client('userAAAAAA', 'Вася');
  const wa = await a.wait((m) => m.t === 'welcome');
  check(wa.rooms.length >= 2 && wa.filesKey && wa.ice.length, 'welcome: комнаты, ключ файлов, ICE');
  const b = await client('userBBBBBB', 'Петя');
  const wb = await b.wait((m) => m.t === 'welcome');
  check(wb.users.some((u) => u.name === 'Вася'), 'Петя видит Васю в сети');

  a.send({ t: 'join_voice', room: 'general', muted: false, deaf: false });
  const pr = await b.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'userAAAAAA' && u.voice === 'general'));
  check(!!pr, 'присутствие: Вася в голосе «Общая»');

  a.send({ t: 'signal', to: 'userBBBBBB', data: { x: 1 } });
  b.send({ t: 'join_voice', room: 'general' });
  await a.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'userBBBBBB' && u.voice === 'general'));
  a.send({ t: 'signal', to: 'userBBBBBB', data: { description: { type: 'offer', sdp: 'v=0' } } });
  const sig = await b.wait((m) => m.t === 'signal');
  check(sig.from === 'userAAAAAA' && sig.data.description.type === 'offer', 'сигнал доходит только внутри одной комнаты');
  check(!b.inbox.some((m) => m.t === 'signal' && m.data.x === 1), 'сигнал до входа в комнату не пропущен');

  a.send({ t: 'speaking', on: true });
  const sp = await b.wait((m) => m.t === 'speaking');
  check(sp.id === 'userAAAAAA' && sp.on, 'индикатор речи');

  // файл
  const body = Buffer.from('Привет, это тестовый файл');
  const up = await fetch(base + '/api/upload?name=' + encodeURIComponent('тест.txt'), {
    method: 'POST', body, headers: { 'x-zv-key': wa.filesKey, 'content-type': 'text/plain' },
  });
  const meta = await up.json();
  check(up.status === 200 && meta.size === body.length, 'загрузка файла');
  const denied = await fetch(base + '/api/upload?name=x', { method: 'POST', body, headers: { 'x-zv-key': 'nope' } });
  check(denied.status === 403, 'загрузка без ключа запрещена');
  const dl = await fetch(`${base}/f/${meta.id}?k=${wa.filesKey}`);
  const txt = Buffer.from(await dl.arrayBuffer()).toString();
  check(dl.status === 200 && txt === body.toString() && /attachment/.test(dl.headers.get('content-disposition')), 'скачивание файла (txt как вложение)');
  const rg = await fetch(`${base}/f/${meta.id}?k=${wa.filesKey}`, { headers: { range: 'bytes=0-5' } });
  check(rg.status === 206 && (await rg.arrayBuffer()).byteLength === 6, 'частичная загрузка (Range)');
  check((await fetch(`${base}/f/${meta.id}`)).status === 403, 'скачивание без ключа запрещено');

  // чат
  a.send({ t: 'msg', room: 'general', text: 'Всем привет!', files: [meta.id], nonce: 'n1' });
  const mb = await b.wait((m) => m.t === 'msg');
  check(mb.m.text === 'Всем привет!' && mb.m.files[0].name === 'тест.txt' && mb.m.author.name === 'Вася', 'сообщение с файлом пришло');
  const ma = await a.wait((m) => m.t === 'msg');
  check(ma.nonce === 'n1', 'автор получил подтверждение (nonce)');

  b.send({ t: 'edit', room: 'general', id: mb.m.id, text: 'взлом' });
  a.send({ t: 'edit', room: 'general', id: mb.m.id, text: 'Всем привет! (испр.)' });
  const ed = await b.wait((m) => m.t === 'edit');
  check(ed.text === 'Всем привет! (испр.)', 'правка: только автор может менять');

  b.send({ t: 'history', room: 'general' });
  const hi = await b.wait((m) => m.t === 'history');
  check(hi.msgs.some((x) => x.id === mb.m.id && x.edited), 'история отдаёт сообщение с правкой');

  b.send({ t: 'typing', room: 'general' });
  check((await a.wait((m) => m.t === 'typing')).id === 'userBBBBBB', 'индикатор «печатает»');

  a.send({ t: 'room_create', name: 'Тестовая' });
  const rm = await b.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.name === 'Тестовая'));
  const tr = rm.rooms.find((r) => r.name === 'Тестовая');
  b.send({ t: 'room_rename', id: tr.id, name: 'Тест-2' });
  await a.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.name === 'Тест-2'));
  a.send({ t: 'room_delete', id: tr.id });
  const rd = await b.wait((m) => m.t === 'rooms' && !m.rooms.some((r) => r.id === tr.id));
  check(!!rd, 'комната: создать, переименовать, удалить');

  a.send({ t: 'del', room: 'general', id: mb.m.id });
  await b.wait((m) => m.t === 'del' && m.id === mb.m.id);
  const gone = await fetch(`${base}/f/${meta.id}?k=${wa.filesKey}`);
  check(gone.status === 404, 'удаление сообщения удаляет и файл');

  const a2 = await client('userAAAAAA', 'Вася (второе окно)');
  const rep = await a.wait((m) => m.t === 'error');
  check(rep.code === 'replaced', 'повторный вход вытесняет старое подключение');
  await a2.wait((m) => m.t === 'welcome');

  b.ws.close(); a2.ws.close();
  console.log(`\nИтог: ${ok} прошло, ${bad} не прошло`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('ОШИБКА', e); process.exit(1); });
