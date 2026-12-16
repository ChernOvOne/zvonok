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
  b.send({ t: 'room_update', id: tr.id, name: 'Тест-2' });
  await a.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.name === 'Тест-2'));
  a.send({ t: 'room_delete', id: tr.id });
  const rd = await b.wait((m) => m.t === 'rooms' && !m.rooms.some((r) => r.id === tr.id));
  check(!!rd, 'комната: создать, переименовать, удалить');

  // комната с паролем
  a.send({ t: 'room_create', name: 'Секретная', pass: 'тайна-42' });
  const sc = await b.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.name === 'Секретная'));
  const sr = sc.rooms.find((r) => r.name === 'Секретная');
  check(sr.locked && !sr.access, 'закрытая комната видна с замком, доступа нет');
  a.send({ t: 'msg', room: sr.id, text: 'секрет' });
  await a.wait((m) => m.t === 'msg' && m.m.text === 'секрет');
  await new Promise((r) => setTimeout(r, 300));
  check(!b.inbox.some((m) => m.t === 'msg' && m.m.text === 'секрет'), 'сообщения закрытой комнаты не уходят без пароля');
  b.send({ t: 'history', room: sr.id });
  check((await b.wait((m) => m.t === 'history' && m.room === sr.id)).denied === true, 'история закрытой комнаты не отдаётся');
  b.send({ t: 'join_voice', room: sr.id });
  check(!!(await b.wait((m) => m.t === 'notice')), 'в голос закрытой комнаты без пароля не пускает');
  b.send({ t: 'unlock', room: sr.id, pass: 'неверно' });
  check((await b.wait((m) => m.t === 'unlock')).ok === false, 'неверный пароль комнаты отклонён');
  b.send({ t: 'unlock', room: sr.id, pass: 'тайна-42' });
  check((await b.wait((m) => m.t === 'unlock')).ok === true, 'верный пароль открывает комнату');
  b.send({ t: 'history', room: sr.id });
  const sh = await b.wait((m) => m.t === 'history' && m.room === sr.id);
  check(sh.msgs.some((x) => x.text === 'секрет'), 'после пароля история доступна');
  a.send({ t: 'room_update', id: sr.id, pass: 'новый-пароль' });
  await new Promise((r) => setTimeout(r, 300));
  b.send({ t: 'history', room: sr.id });
  check((await b.wait((m) => m.t === 'history' && m.room === sr.id)).denied === true, 'смена пароля отзывает доступ у остальных');
  a.send({ t: 'room_delete', id: sr.id });
  await b.wait((m) => m.t === 'rooms' && !m.rooms.some((r) => r.id === sr.id));

  // статус проблемы и CORS
  b.send({ t: 'state', muted: false, deaf: false, problem: 'silent' });
  check(!!(await a.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'userBBBBBB' && u.problem === 'silent'))), 'статус «микрофон молчит» виден другим');
  const pre = await fetch(base + '/api/upload', { method: 'OPTIONS' });
  check(pre.status === 204 && /x-zv-key/.test(pre.headers.get('access-control-allow-headers') || ''), 'CORS для загрузки из приложения');

  a.send({ t: 'del', room: 'general', id: mb.m.id });
  await b.wait((m) => m.t === 'del' && m.id === mb.m.id);
  const gone = await fetch(`${base}/f/${meta.id}?k=${wa.filesKey}`);
  check(gone.status === 404, 'удаление сообщения удаляет и файл');

  // личные чаты
  a.send({ t: 'dm_open', with: 'userBBBBBB' });
  const dmo = await a.wait((m) => m.t === 'dms' && m.open);
  const dmId = dmo.open;
  check(dmo.dms.some((d) => d.id === dmId && d.with.name === 'Петя'), 'личный чат открывается');
  const vup = await fetch(base + '/api/upload?name=voice.webm', { method: 'POST', body: Buffer.alloc(300, 1), headers: { 'x-zv-key': wa.filesKey, 'content-type': 'audio/webm' } });
  const vmeta = await vup.json();
  a.send({ t: 'msg', room: dmId, text: 'лично', files: [vmeta.id], voice: { dur: 3.2, wave: [1, 5, 9, 31, 40] } });
  const dmb = await b.wait((m) => m.t === 'msg' && m.m.room === dmId);
  check(dmb.m.text === 'лично' && dmb.m.voice && dmb.m.voice.dur === 3.2 && dmb.m.voice.wave[4] === 31, 'личное сообщение и данные голосового дошли');
  check(!!(await b.wait((m) => m.t === 'dms' && m.dms.some((d) => d.id === dmId && d.with.name === 'Вася'))), 'собеседник видит новый личный чат');
  const c = await client('userCCCCCC', 'Чужой');
  await c.wait((m) => m.t === 'welcome');
  c.send({ t: 'history', room: dmId });
  check((await c.wait((m) => m.t === 'history' && m.room === dmId)).denied === true, 'чужой личный чат недоступен');
  check(!c.inbox.some((m) => m.t === 'msg' && m.m.room === dmId), 'личные сообщения не уходят посторонним');
  const st = await a.wait((m) => m.t === 'dms' && m.dms.some((d) => d.id === dmId && d.otherDelivered >= dmb.m.ts));
  check(!!st, 'статус «доставлено» для онлайн-собеседника');
  b.send({ t: 'read', room: dmId, ts: dmb.m.ts });
  const rd2 = await a.wait((m) => m.t === 'read' && m.room === dmId);
  check(rd2.id === 'userBBBBBB' && rd2.ts === dmb.m.ts, 'статус «прочитано» приходит автору');
  c.send({ t: 'read', room: dmId, ts: Date.now() });
  b.send({ t: 'del', room: dmId, id: dmb.m.id });
  check(!!(await a.wait((m) => m.t === 'del' && m.id === dmb.m.id)), 'в личном чате можно удалить сообщение собеседника');
  c.ws.close();

  // личный звонок
  a.send({ t: 'join_voice', room: dmId });
  const ring = await b.wait((m) => m.t === 'ring');
  check(ring.room === dmId && ring.from.name === 'Вася', 'личный звонок: собеседнику приходит вызов');
  b.send({ t: 'ring_end', room: dmId, reason: 'decline' });
  check((await a.wait((m) => m.t === 'ring_end')).reason === 'decline', 'отклонённый звонок виден звонящему');
  a.send({ t: 'leave_voice' });
  a.send({ t: 'join_voice', room: dmId });
  await b.wait((m) => m.t === 'ring');
  a.send({ t: 'leave_voice' });
  check((await b.wait((m) => m.t === 'ring_end')).reason === 'cancel', 'звонящий положил трубку — вызов пропадает');
  await new Promise((r) => setTimeout(r, 100));

  // ответ, пересылка, реакции
  a.send({ t: 'msg', room: 'general', text: 'исходное' });
  const src = await b.wait((m) => m.t === 'msg' && m.m.text === 'исходное');
  b.send({ t: 'msg', room: 'general', text: 'ответ', reply: src.m.id });
  const rp = await a.wait((m) => m.t === 'msg' && m.m.text === 'ответ');
  check(rp.m.reply && rp.m.reply.id === src.m.id && rp.m.reply.text === 'исходное', 'ответ на сообщение с цитатой');
  const fup = await fetch(base + '/api/upload?name=f.txt', { method: 'POST', body: Buffer.from('x'), headers: { 'x-zv-key': wa.filesKey, 'content-type': 'text/plain' } });
  const fmeta = await fup.json();
  a.send({ t: 'msg', room: 'general', text: 'с файлом', files: [fmeta.id] });
  const wf = await b.wait((m) => m.t === 'msg' && m.m.text === 'с файлом');
  b.send({ t: 'msg', room: dmId, fwd: { room: 'general', id: wf.m.id } });
  const fw = await a.wait((m) => m.t === 'msg' && m.m.room === dmId && m.m.fwd);
  check(fw.m.fwd.name === 'Вася' && fw.m.text === 'с файлом' && fw.m.files[0].id === fmeta.id, 'пересылка с подписью «от кого» и файлом');
  a.send({ t: 'del', room: 'general', id: wf.m.id });
  await b.wait((m) => m.t === 'del' && m.id === wf.m.id);
  check((await fetch(`${base}/f/${fmeta.id}?k=${wa.filesKey}`)).status === 200, 'файл живёт, пока есть пересланная копия');
  b.send({ t: 'msg', room: dmId, fwd: { room: 'nope', id: 'x' } });
  b.send({ t: 'react', room: 'general', id: src.m.id, emoji: '🔥' });
  const re = await a.wait((m) => m.t === 'react' && m.id === src.m.id);
  check(re.reactions['🔥'] && re.reactions['🔥'][0] === 'userBBBBBB', 'реакция ставится');
  b.send({ t: 'react', room: 'general', id: src.m.id, emoji: '🔥' });
  const re2 = await a.wait((m) => m.t === 'react' && m.id === src.m.id);
  check(!re2.reactions['🔥'], 'повторное нажатие снимает реакцию');
  b.send({ t: 'react', room: 'general', id: src.m.id, emoji: '<script>' });

  const a2 = await client('userAAAAAA', 'Вася (второе окно)');
  const rep = await a.wait((m) => m.t === 'error');
  check(rep.code === 'replaced', 'повторный вход вытесняет старое подключение');
  await a2.wait((m) => m.t === 'welcome');

  b.ws.close(); a2.ws.close();
  console.log(`\nИтог: ${ok} прошло, ${bad} не прошло`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('ОШИБКА', e); process.exit(1); });
