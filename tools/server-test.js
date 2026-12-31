// Проверка протокола сервера: node tools/server-test.js http://127.0.0.1:8790 <groupPass>
const WebSocket = require('../server/node_modules/ws');
const base = process.argv[2] || 'http://127.0.0.1:8790';
const pass = process.argv[3] || 'test-pass-123';
const wsUrl = base.replace(/^http/, 'ws') + '/ws';
let ok = 0, bad = 0;
const check = (cond, label) => { if (cond) { ok++; console.log('  ✓', label); } else { bad++; console.log('  ✗', label); } };

function client(id, name, p = pass, extra = {}) {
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
    ws.on('open', () => { c.send({ t: 'hello', pass: p, id, name, color: '#3a8ee8', ...extra }); resolve(c); });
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

  const a2 = await client('userAAAAAA', 'Вася (телефон)');
  const w2 = await a2.wait((m) => m.t === 'welcome');
  await new Promise((r) => setTimeout(r, 300));
  check(w2.devices === 2 && a.ws.readyState === 1, 'второе устройство того же профиля не выбивает первое');
  b.send({ t: 'msg', room: 'general', text: 'обоим' });
  await a.wait((m) => m.t === 'msg' && m.m.text === 'обоим'); await a2.wait((m) => m.t === 'msg' && m.m.text === 'обоим');
  check(true, 'сообщение приходит на оба устройства');
  a.send({ t: 'join_voice', room: 'general' });
  await b.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'userAAAAAA' && u.voice === 'general'));
  a2.send({ t: 'join_voice', room: 'games' });
  check(!!(await a.wait((m) => m.t === 'voice_moved')), 'голос переходит на другое устройство');
  a.ws.close();

  b.ws.close(); a2.ws.close();

  // ---------- профили, роли, админка ----------
  const OWNER = process.env.ZV_OWNER_KEY || 'owner-key-test-123456';
  const own = await client('ownerOOOOO', 'Хозяин', pass, { secret: 'secret-owner-1234567890', owner: OWNER });
  const wo = await own.wait((m) => m.t === 'welcome');
  check(wo.role === 'owner' && wo.server.managed, 'ссылка владельца делает владельцем');
  const thief = await client('ownerOOOOO', 'Самозванец', pass, { secret: 'другой-секрет-1234567' });
  check((await thief.wait((m) => m.t === 'error')).code === 'id_taken' && (await thief.closed) === 4006, 'чужой id без секрета не пускают');
  const mem = await client('memberMMMM', 'Участник', pass, { secret: 'secret-member-12345678' });
  await mem.wait((m) => m.t === 'welcome');
  mem.send({ t: 'admin_get' });
  await new Promise((r) => setTimeout(r, 300));
  check(!mem.inbox.some((m) => m.t === 'admin'), 'участнику админка не отвечает');
  own.send({ t: 'admin_get' });
  const ad = await own.wait((m) => m.t === 'admin');
  check(ad.members.some((x) => x.id === 'memberMMMM') && ad.log.some((e) => e.kind === 'id_taken') && ad.log.some((e) => e.kind === 'bad_pass'), 'админка: участники и журнал (чужой профиль, неверная ссылка)');
  own.send({ t: 'admin_set', name: 'Наш сервер', color: '#46d17e', maxFileMB: 100, fileDays: 7, membersRooms: false });
  const si = await mem.wait((m) => m.t === 'server_info' && m.name === 'Наш сервер');
  check(si.maxFile === 100 * 1048576 && si.membersRooms === false, 'настройки сервера доходят до всех');
  { // картинка сервера
    const pic = 'data:image/webp;base64,' + 'UklG'.repeat(40), nap = () => new Promise((r) => setTimeout(r, 200));
    own.send({ t: 'admin_set', icon: pic });
    check(!!(await mem.wait((m) => m.t === 'server_info' && m.icon === pic)), 'картинка сервера видна всем');
    mem.inbox.length = 0;
    for (const x of ['https://example.com/a.png', 'data:image/svg+xml;base64,PHN2Zz4=', 'data:image/webp;base64,' + 'A'.repeat(60000), 'data:image/png;base64,"><script>']) own.send({ t: 'admin_set', icon: x });
    mem.send({ t: 'admin_set', icon: '' });
    await nap(); check(!mem.inbox.some((m) => m.t === 'server_info' && m.icon !== pic), 'картинка: чужие адреса, SVG, большие и от участника не принимаются');
    own.send({ t: 'admin_set', icon: '' });
    check(!!(await mem.wait((m) => m.t === 'server_info' && m.icon === '')), 'картинку сервера можно убрать');
  }
  mem.send({ t: 'room_create', name: 'Запрещённая', nonce: 'n1' });
  check(/модератор/.test((await mem.wait((m) => m.t === 'notice')).text), 'участник не создаёт комнату, если запретили');
  mem.send({ t: 'room_update', id: 'general', name: 'Взлом' });
  check(/модератор/.test((await mem.wait((m) => m.t === 'notice')).text), 'участник не меняет чужую комнату');
  own.send({ t: 'role_set', id: 'memberMMMM', role: 'mod' });
  check(!!(await mem.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'memberMMMM' && u.role === 'mod'))), 'назначение модератора видно всем');
  mem.send({ t: 'room_update', id: 'general', topic: 'Про всё', cat: 'Основное', move: 1 });
  const rr = await own.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.topic === 'Про всё'));
  check(rr.rooms.find((r) => r.id === 'general').cat === 'Основное' && rr.rooms[0].id !== 'general', 'модератор: описание, категория, порядок');
  mem.send({ t: 'kick', id: 'ownerOOOOO' });
  check(/старшая/.test((await mem.wait((m) => m.t === 'notice')).text), 'модератор не трогает владельца');
  const vic = await client('victimVVVV', 'Хулиган', pass, { secret: 'secret-victim-12345678' });
  await vic.wait((m) => m.t === 'welcome');
  mem.send({ t: 'kick', id: 'victimVVVV' });
  check((await vic.closed) === 4008, 'модератор выгоняет участника');
  const vic2 = await client('victimVVVV', 'Хулиган', pass, { secret: 'secret-victim-12345678' });
  check((await vic2.closed) === 4008, 'выгнанный 5 минут не заходит');
  own.send({ t: 'ban', id: 'victimVVVV' });
  await own.wait((m) => m.t === 'admin' && m.bans.some((b) => b.id === 'victimVVVV'));
  own.send({ t: 'unban', id: 'victimVVVV' });
  check(!!(await own.wait((m) => m.t === 'admin' && !m.bans.length)), 'блокировка и разблокировка');
  mem.send({ t: 'claim', pass: 'неверный' });
  check((await mem.wait((m) => m.t === 'claim')).ok === false, 'неверный пароль владельца не подходит');
  own.send({ t: 'owner_pass', pass: 'мой-пароль-1' });
  await own.wait((m) => m.t === 'admin' && m.ownerPass);
  mem.send({ t: 'claim', pass: 'мой-пароль-1' });
  check((await mem.wait((m) => m.t === 'claim')).ok === true, 'вход по паролю владельца');
  own.send({ t: 'invite_reset' });
  const iu = await mem.wait((m) => m.t === 'invite_update');
  check(iu.k && iu.k !== pass, 'новая ссылка приходит тем, кто в сети');
  const old = await client('lateLLLLLL', 'Опоздал');
  check((await old.closed) === 4003, 'старая ссылка больше не работает');
  const fresh = await client('lateLLLLLL', 'Опоздал', iu.k);
  check(!!(await fresh.wait((m) => m.t === 'welcome')), 'новая ссылка работает');
  const back = await client('memberMMMM', 'Участник', 'старый-ключ', { secret: 'secret-member-12345678' });
  check(!!(await back.wait((m) => m.t === 'welcome')), 'знакомый профиль входит и без общей ссылки');
  // личные приглашения
  own.send({ t: 'room_create', name: 'Секретная', pass: 'qwerty1', nonce: 'sec' });
  const rc = await own.wait((m) => m.t === 'room_created' && m.nonce === 'sec');
  own.send({ t: 'invite_create', room: rc.id, max: 1, days: 1, nonce: 'x' });
  const ic = await own.wait((m) => m.t === 'invite_created');
  const guest = await client('guestGGGGG', 'Гость', ic.code, { secret: 'secret-guest-123456789' });
  const wg = await guest.wait((m) => m.t === 'welcome');
  check(wg.openRoom === rc.id && wg.rooms.find((r) => r.id === rc.id).access, 'приглашение в комнату: вход и доступ к комнате с паролем');
  const guest2 = await client('guest2GGGG', 'Второй гость', ic.code, { secret: 'secret-guest2-12345678' });
  check((await guest2.closed) === 4003, 'одноразовое приглашение второй раз не работает');
  own.send({ t: 'admin_set', invitePerm: 'mod' });
  await own.wait((m) => m.t === 'admin' && m.settings.invitePerm === 'mod');
  guest.send({ t: 'invite_create' });
  check(/приглашать/.test((await guest.wait((m) => m.t === 'notice')).text), 'участник не приглашает, если запрещено');
  check(!!(await back.wait((m) => m.t === 'server_info' && m.invitePerm === 'mod')), 'настройка «кто приглашает» доходит до всех');
  // группы: чат и звонок на несколько человек
  own.send({ t: 'group_create', name: 'Вечерний созвон', with: ['memberMMMM', 'guestGGGGG'] });
  const gc = await own.wait((m) => m.t === 'dms' && m.open);
  const gid = gc.open;
  const gd = gc.dms.find((d) => d.id === gid);
  check(gd && gd.group && gd.members.length === 3 && gd.name === 'Вечерний созвон', 'группа создаётся с участниками');
  check(!!(await back.wait((m) => m.t === 'dms' && m.dms.some((d) => d.id === gid))), 'участник видит новую группу');
  own.send({ t: 'msg', room: gid, text: 'всем привет' });
  check(!!(await guest.wait((m) => m.t === 'msg' && m.m.room === gid)), 'сообщение в группе доходит всем');
  check(!fresh.inbox.some((m) => m.t === 'msg' && m.m.room === gid), 'посторонний не видит сообщения группы');
  own.send({ t: 'join_voice', room: gid });
  const gr1 = await back.wait((m) => m.t === 'ring' && m.room === gid);
  const gr2 = await guest.wait((m) => m.t === 'ring' && m.room === gid);
  check(gr1.group?.name === 'Вечерний созвон' && !!gr2, 'групповой звонок звонит всем сразу');
  guest.send({ t: 'ring_end', room: gid, reason: 'decline' });
  check((await own.wait((m) => m.t === 'call_decline')).from.name === 'Гость', 'отказ одного виден звонящему, звонок идёт дальше');
  back.send({ t: 'join_voice', room: gid });
  await own.wait((m) => m.t === 'presence' && m.users.filter((u) => u.voice === gid).length === 2);
  check(true, 'второй участник присоединился к групповому звонку');
  fresh.send({ t: 'join_voice', room: gid });
  check(/не ваш/.test((await fresh.wait((m) => m.t === 'notice')).text), 'посторонний не может войти в звонок группы');
  own.send({ t: 'leave_voice' }); back.send({ t: 'leave_voice' });
  await new Promise((r) => setTimeout(r, 150));
  own.send({ t: 'group_update', room: gid, add: ['lateLLLLLL'], name: 'Созвон по пятницам' });
  check(!!(await fresh.wait((m) => m.t === 'dms' && m.dms.some((d) => d.id === gid && d.name === 'Созвон по пятницам'))), 'добавить участника и переименовать');
  back.send({ t: 'group_update', room: gid, remove: 'guestGGGGG' });
  await new Promise((r) => setTimeout(r, 150));
  guest.send({ t: 'history', room: gid });
  check(!(await guest.wait((m) => m.t === 'history' && m.room === gid)).denied, 'убрать другого может только создатель');
  back.send({ t: 'group_update', room: gid, remove: 'memberMMMM' });
  check(!!(await back.wait((m) => m.t === 'dms' && !m.dms.some((d) => d.id === gid))), 'выйти из группы');
  // ---------- 0.6: статусы, закрепы, поиск, опросы, события, эмодзи, звуки, шёпот, просмотр ----------
  {
    const x = await client('featXXXXXX', 'Икс', iu.k, { secret: 'secret-featx-123456789' });
    const wx = await x.wait((m) => m.t === 'welcome');
    check(Array.isArray(wx.events) && Array.isArray(wx.emoji) && Array.isArray(wx.sounds), 'welcome: события, эмодзи и звуки');
    const y = await client('featYYYYYY', 'Игрек', iu.k, { secret: 'secret-featy-123456789' });
    await y.wait((m) => m.t === 'welcome');
    x.send({ t: 'status', mode: 'dnd', text: 'Играю в CS' });
    const ps = await y.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'featXXXXXX' && u.mode === 'dnd'));
    check(ps.users.find((u) => u.id === 'featXXXXXX').stext === 'Играю в CS', 'статус «не беспокоить» и текст видны другим');
    x.send({ t: 'status', mode: 'bogus' });
    check(!!(await y.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'featXXXXXX' && u.mode === null))), 'неизвестный режим сбрасывается');
    // опрос
    x.send({ t: 'msg', room: 'general', poll: { q: 'Во сколько играем?', opts: ['20', '21', ''], multi: false } });
    const pm = await y.wait((m) => m.t === 'msg' && m.m.poll);
    check(pm.m.poll.opts.length === 2 && pm.m.poll.q === 'Во сколько играем?', 'опрос: пустые варианты отброшены');
    x.send({ t: 'msg', room: 'general', poll: { q: 'один?', opts: ['а'] } });
    y.send({ t: 'vote', room: 'general', id: pm.m.id, opt: 0 });
    let pv = await x.wait((m) => m.t === 'poll' && m.id === pm.m.id);
    check(pv.poll.opts[0].v.includes('featYYYYYY'), 'голос засчитан');
    y.send({ t: 'vote', room: 'general', id: pm.m.id, opt: 1 });
    pv = await x.wait((m) => m.t === 'poll' && m.id === pm.m.id);
    check(!pv.poll.opts[0].v.length && pv.poll.opts[1].v.includes('featYYYYYY'), 'один вариант: голос переносится');
    // закреп и поиск
    y.send({ t: 'pin', room: 'general', id: pm.m.id, on: true });
    check(!!(await x.wait((m) => m.t === 'pin' && m.id === pm.m.id && m.pin)), 'сообщение закреплено');
    x.send({ t: 'pins', room: 'general' });
    check((await x.wait((m) => m.t === 'pins')).msgs.some((z) => z.id === pm.m.id), 'список закреплённых');
    x.send({ t: 'msg', room: 'general', text: 'Уникальная фраза для поиска' });
    await y.wait((m) => m.t === 'msg' && m.m.text === 'Уникальная фраза для поиска');
    y.send({ t: 'search', q: 'УНИКАЛЬНАЯ фраза' });
    const sr0 = await y.wait((m) => m.t === 'search');
    check(sr0.results.length === 1 && sr0.results[0].room === 'general', 'поиск по всем комнатам находит сообщение');
    y.send({ t: 'search', q: 'во сколько', room: 'games' });
    check(!(await y.wait((m) => m.t === 'search')).results.length, 'поиск в другой комнате — пусто');
    // события
    x.send({ t: 'event_create', title: 'Катка', ts: Date.now() + 3600e3, room: 'general' });
    const ev1 = await y.wait((m) => m.t === 'events' && m.events.some((e) => e.title === 'Катка'));
    const evId = ev1.events.find((e) => e.title === 'Катка').id;
    check(ev1.events.find((e) => e.id === evId).going.includes('featXXXXXX'), 'событие создано, автор идёт');
    y.send({ t: 'event_go', id: evId });
    check(!!(await x.wait((m) => m.t === 'events' && m.events.find((e) => e.id === evId)?.going.length === 2)), 'второй участник идёт');
    x.send({ t: 'event_create', title: 'Прошлое', ts: Date.now() - 3600e3 });
    check(!!(await x.wait((m) => m.t === 'notice')), 'событие в прошлом не создаётся');
    x.send({ t: 'event_create', title: 'Скоро', ts: Date.now() + 5 * 60e3 });
    check(!!(await y.wait((m) => m.t === 'event_alert' && m.soon && m.ev.title === 'Скоро', 25000)), 'напоминание за 15 минут приходит');
    // эмодзи сервера
    const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000', 'hex');
    const eu = await (await fetch(base + '/api/upload?name=ok.png', { method: 'POST', body: png, headers: { 'x-zv-key': wx.filesKey, 'content-type': 'image/png' } })).json();
    own.send({ t: 'asset_add', kind: 'emoji', name: 'pepe_ok', file: eu.id }); // участникам добавлять запрещено настройкой выше
    const as = await y.wait((m) => m.t === 'assets');
    check(as.emoji.some((e) => e.name === 'pepe_ok' && e.file === eu.id), 'свой эмодзи добавлен');
    own.send({ t: 'asset_add', kind: 'emoji', name: 'Плохое имя', file: eu.id });
    check(!!(await own.wait((m) => m.t === 'notice')), 'недопустимое имя эмодзи отклонено');
    own.send({ t: 'asset_add', kind: 'sound', name: 'bruh', file: eu.id });
    check(!!(await own.wait((m) => m.t === 'notice')), 'картинка вместо звука отклонена');
    x.send({ t: 'asset_add', kind: 'emoji', name: 'nope', file: eu.id });
    check(!!(await x.wait((m) => m.t === 'notice')), 'если участникам запрещено — не добавят');
    // голос: звуковая панель, шёпот, совместный просмотр, запись
    x.send({ t: 'join_voice', room: 'games' }); y.send({ t: 'join_voice', room: 'games' });
    await x.wait((m) => m.t === 'presence' && m.users.filter((u) => u.voice === 'games').length === 2);
    x.send({ t: 'sb', sound: 'b:horn' });
    check((await y.wait((m) => m.t === 'sb')).sound === 'b:horn', 'звук из панели слышат в комнате');
    x.send({ t: 'sb', sound: 'b:horn' });
    await new Promise((r) => setTimeout(r, 300));
    check(!y.inbox.some((m) => m.t === 'sb'), 'слишком частые звуки отсекаются');
    x.send({ t: 'whisper', to: 'featYYYYYY', on: true });
    check((await y.wait((m) => m.t === 'whisper')).from === 'featXXXXXX', 'шёпот доходит до собеседника');
    x.send({ t: 'wt', act: 'set', kind: 'yt', vid: 'aqz-KE-bpKQ', name: 'YouTube' });
    const wt1 = await y.wait((m) => m.t === 'wt');
    check(wt1.w.vid === 'aqz-KE-bpKQ' && wt1.w.playing, 'совместный просмотр включён у всех');
    y.send({ t: 'wt', act: 'pause', pos: 42 });
    const wt2 = await x.wait((m) => m.t === 'wt' && m.act === 'pause');
    check(!wt2.w.playing && Math.round(wt2.w.t) === 42, 'пауза у всех');
    x.send({ t: 'wt', act: 'set', kind: 'yt', vid: 'javascript:1' });
    await new Promise((r) => setTimeout(r, 200));
    check(!y.inbox.some((m) => m.t === 'wt' && m.act === 'set'), 'кривая ссылка не принимается');
    const z = await client('featZZZZZZ', 'Зет', iu.k, { secret: 'secret-featz-123456789' });
    await z.wait((m) => m.t === 'welcome');
    z.send({ t: 'join_voice', room: 'games' });
    check(!!(await z.wait((m) => m.t === 'wt' && m.w.vid === 'aqz-KE-bpKQ')), 'вошедший сразу видит, что смотрят');
    // фильм с компьютера: управляет только показывающий, ушёл — просмотр закончился
    x.send({ t: 'wt', act: 'set', kind: 'local', name: 'Фильм' });
    const lw = await z.wait((m) => m.t === 'wt' && m.w?.kind === 'local');
    check(lw.w.host === 'featXXXXXX' && lw.w.vid === 'featXXXXXX', 'фильм с компьютера: показывающий указан');
    z.send({ t: 'wt', act: 'pause', pos: 5 });
    await new Promise((r) => setTimeout(r, 200));
    check(!x.inbox.some((m) => m.t === 'wt' && m.act === 'pause' && m.w?.kind === 'local'), 'зритель не управляет чужим фильмом');
    x.send({ t: 'leave_voice' });
    check(!!(await z.wait((m) => m.t === 'wt' && !m.w && m.act === 'stop')), 'показывающий ушёл — просмотр закончился');
    x.send({ t: 'join_voice', room: 'games' });
    await z.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'featXXXXXX' && u.voice === 'games'));
    x.send({ t: 'state', muted: false, deaf: false, rec: true });
    check(!!(await y.wait((m) => m.t === 'rec' && m.on)), 'все узнают о записи');
    for (const c of [x, y, z]) c.ws.close();
  }
  // ---------- модерация и должности ----------
  {
    const md = await client('moderNNNNN', 'Модер', iu.k, { secret: 'secret-moder-1234567890' });
    await md.wait((m) => m.t === 'welcome');
    own.send({ t: 'role_set', id: 'moderNNNNN', role: 'mod' });
    await md.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'moderNNNNN' && u.role === 'mod'));
    const q = await client('modQQQQQQQ', 'Ку', iu.k, { secret: 'secret-modq-1234567890' });
    await q.wait((m) => m.t === 'welcome');
    q.send({ t: 'join_voice', room: 'games' });
    await md.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'modQQQQQQQ' && u.voice === 'games'));
    md.send({ t: 'mod_voice', id: 'modQQQQQQQ', act: 'mute' });
    check(!!(await q.wait((m) => m.t === 'force_mute' && m.on)), 'модератор глушит участника');
    q.send({ t: 'state', muted: false, deaf: false });
    const pm = await md.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'modQQQQQQQ' && u.smuted));
    check(pm.users.find((u) => u.id === 'modQQQQQQQ').muted, 'заглушённый не включит микрофон сам');
    md.send({ t: 'mod_voice', id: 'modQQQQQQQ', act: 'kick' });
    check((await q.wait((m) => m.t === 'voice_kicked')).room === 'games', 'модератор выгоняет из голосовой комнаты');
    check(!!(await md.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'modQQQQQQQ' && !u.voice))), 'после этого человек не в комнате');
    md.send({ t: 'mod_voice', id: 'ownerOOOOO', act: 'kick' });
    check(!!(await md.wait((m) => m.t === 'notice' && /старшая/.test(m.text))), 'модератор не трогает владельца');
    q.send({ t: 'join_voice', room: 'games' });
    await md.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'modQQQQQQQ' && u.voice === 'games'));
    md.send({ t: 'room_ban', room: 'games', id: 'modQQQQQQQ', on: true });
    check(!!(await q.wait((m) => m.t === 'voice_kicked' && m.banned)), 'закрыть доступ в комнату — выгоняет из неё');
    const rb = await q.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.id === 'games' && r.banned));
    check(!rb.rooms.find((r) => r.id === 'games').bans, 'участник не видит список закрытых');
    q.send({ t: 'join_voice', room: 'games' });
    check(!!(await q.wait((m) => m.t === 'notice' && /закрыт/.test(m.text))), 'войти в закрытую комнату нельзя');
    q.send({ t: 'history', room: 'games' });
    check((await q.wait((m) => m.t === 'history' && m.room === 'games')).denied, 'и историю её чата не видно');
    const mr = await md.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.id === 'games' && r.bans?.some((b) => b.id === 'modQQQQQQQ')));
    check(!!mr, 'модератор видит, кому закрыта комната');
    md.send({ t: 'room_ban', room: 'games', id: 'modQQQQQQQ', on: false });
    check(!!(await q.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.id === 'games' && !r.banned))), 'доступ можно вернуть');
    // свои должности
    md.send({ t: 'title_set', name: 'Стример', color: '#f2c14e', lvl: 0 });
    await new Promise((r) => setTimeout(r, 150));
    await new Promise((r) => setTimeout(r, 150));
    check(!md.inbox.some((m) => m.t === 'server_info' && Object.keys(m.roles?.titles || {}).length), 'модератор не создаёт должности');
    own.send({ t: 'title_set', name: 'Стример', color: '#f2c14e', lvl: 1 });
    const si = await q.wait((m) => m.t === 'server_info' && Object.values(m.roles?.titles || {}).some((t) => t.name === 'Стример'));
    const tid = Object.keys(si.roles.titles)[0];
    own.send({ t: 'role_set', id: 'modQQQQQQQ', role: 't:' + tid });
    const pr = await md.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'modQQQQQQQ' && u.role === 't:' + tid));
    check(!!pr, 'должность видна всем в списке');
    q.send({ t: 'mod_voice', id: 'moderNNNNN', act: 'mute' });
    check(!!(await q.wait((m) => m.t === 'notice' && /старшая/.test(m.text))), 'права должности — как у модератора, не выше');
    own.send({ t: 'role_style', role: 'mod', name: 'Смотритель', color: '#ff6b6b' });
    check((await q.wait((m) => m.t === 'server_info' && m.roles?.style?.mod)).roles.style.mod.name === 'Смотритель', 'модераторов можно переименовать');
    // права галочками: убрали у модераторов «выключать микрофон» — не могут
    own.send({ t: 'role_style', role: 'mod', perms: ['voice_kick', 'room_ban'] });
    await md.wait((m) => m.t === 'server_info' && m.roles?.perms?.mod?.length === 2);
    q.send({ t: 'join_voice', room: 'games' });
    await md.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'modQQQQQQQ' && u.voice === 'games'));
    md.send({ t: 'mod_voice', id: 'modQQQQQQQ', act: 'mute' });
    await new Promise((r) => setTimeout(r, 200));
    check(!q.inbox.some((m) => m.t === 'force_mute' && m.on), 'без права «выключать микрофон» модератор не глушит');
    md.send({ t: 'kick', id: 'modQQQQQQQ' });
    await new Promise((r) => setTimeout(r, 200));
    check(!q.inbox.some((m) => m.t === 'error' && m.code === 'kicked'), 'и не выгоняет с сервера без права');
    own.send({ t: 'role_style', role: 'mod', perms: ['voice_kick', 'voice_mute', 'room_ban', 'kick', 'msg_del', 'rooms', 'events', 'assets', 'invite'] });
    // своя должность только с правом смотреть состояние сервера
    own.send({ t: 'title_set', name: 'Техник', color: '#f2c14e', lvl: 0, perms: ['stats'] });
    const si2 = await q.wait((m) => m.t === 'server_info' && Object.values(m.roles?.titles || {}).some((t) => t.name === 'Техник'));
    const tech = Object.entries(si2.roles.titles).find(([, t]) => t.name === 'Техник');
    check(tech[1].perms.length === 1 && tech[1].perms[0] === 'stats', 'должность с выбранными правами');
    own.send({ t: 'role_set', id: 'modQQQQQQQ', role: 't:' + tech[0] });
    await md.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'modQQQQQQQ' && u.role === 't:' + tech[0]));
    q.send({ t: 'sys_get' });
    check(!!(await q.wait((m) => m.t === 'sys')), 'право «состояние сервера» работает');
    q.send({ t: 'admin_set', name: 'Взлом' });
    await new Promise((r) => setTimeout(r, 200));
    check(!q.inbox.some((m) => m.t === 'server_info' && m.name === 'Взлом'), 'без права настроек сервер не меняется');
    own.send({ t: 'title_del', id: tech[0] });
    own.send({ t: 'title_del', id: tid });
    check(!!(await md.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'modQQQQQQQ' && !u.role))), 'удалённая должность снимается со всех');
    q.ws.close(); md.ws.close();
  }
  // ---------- состояние сервера ----------
  {
    own.send({ t: 'sys_get' });
    const sy = await own.wait((m) => m.t === 'sys');
    check(sy.mem.total > 0 && sy.cores > 0 && typeof sy.cpu === 'number' && sy.files.n >= 1, 'статистика: процессор, память, файлы');
    check(Array.isArray(sy.backups) && Array.isArray(sy.files.top), 'статистика: копии и крупные комнаты');
    const md = await client('sysMMMMMMM', 'Сисмод', iu.k, { secret: 'secret-sysm-1234567890' });
    const FK = (await md.wait((m) => m.t === 'welcome')).filesKey;
    md.send({ t: 'sys_get' }); md.send({ t: 'sys_act', act: 'f2b_on' }); md.send({ t: 'backup_make' });
    await new Promise((r) => setTimeout(r, 300));
    check(!md.inbox.some((m) => m.t === 'sys' || m.t === 'sys_busy'), 'участник не видит состояние и не управляет');
    md.ws.close();
    own.send({ t: 'sys_act', act: 'rm -rf' });
    await new Promise((r) => setTimeout(r, 200));
    check(!own.inbox.some((m) => m.t === 'sys_busy'), 'неизвестная команда не принимается');
    own.send({ t: 'sys_act', act: 'status' });
    await own.wait((m) => m.t === 'sys_busy');
    if (process.env.ZV_TEST_DATA) check(require('fs').existsSync(require('path').join(process.env.ZV_TEST_DATA, 'sys-request')), 'команда передана системной службе');
    own.send({ t: 'backup_make' });
    const bk = await own.wait((m) => m.t === 'backup_ready' || (m.t === 'notice' && /копию/.test(m.text)), 20000); if (bk.t === 'notice') console.log('DBG', bk.text);
    check(bk.size > 100 && /\.tar\.gz$/.test(bk.name), 'резервная копия готова');
    const r = await fetch(`${base}/f/${bk.id}?k=${encodeURIComponent(FK)}&dl=1`);
    check(r.status === 200, 'копию можно скачать');
    own.send({ t: 'sys_clean', days: 0 });
    check(!!(await own.wait((m) => m.t === 'notice' && /Удалено файлов|старых файлов нет/.test(m.text))), 'очистка старых файлов');
  }
  // ---------- аватарки, вид комнат, раскладка главного экрана ----------
  {
    const q = await client('lookLLLLLL', 'Вид', iu.k, { secret: 'secret-look-1234567890' });
    const w = await q.wait((m) => m.t === 'welcome'); const FK = w.filesKey;
    check(w.av && /^h:n-/.test(w.av.v) && w.av.ts === 0 && w.server.home === null, 'новый участник: герой по умолчанию, раскладка обычная');
    check(w.talk && typeof w.talk === 'object' && w.rooms.some((r) => r.last?.length && r.last[0].n && r.last.at(-1).ts === r.lastTs), 'время разговора и последние сообщения комнат');
    q.send({ t: 'profile', name: 'Вид', color: '#3a8ee8', av: 'h:n-wolf' });
    check(!!(await own.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'lookLLLLLL' && u.av === 'h:n-wolf'))), 'герой-аватарка видна другим');
    const upPic = async (name, mime, size = 200) => (await (await fetch(base + '/api/upload?name=' + name, { method: 'POST', body: Buffer.alloc(size, 7), headers: { 'x-zv-key': FK, 'content-type': mime } })).json()).id;
    const p1 = await upPic('me.webp', 'image/webp'), txt = await upPic('a.txt', 'text/plain'), svg = await upPic('a.svg', 'image/svg+xml');
    for (const bad of [txt, svg, 'AAAAAAAAAAAA']) { q.send({ t: 'profile', name: 'Вид', color: '#3a8ee8', av: 'f:' + bad }); await own.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'lookLLLLLL' && !u.av)); }
    check(true, 'не картинка аватаркой не становится');
    q.send({ t: 'profile', name: 'Вид', color: '#3a8ee8', av: 'f:' + p1 });
    check(!!(await own.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'lookLLLLLL' && u.av === 'f:' + p1))), 'своя картинка-аватарка видна другим');
    q.send({ t: 'profile', name: 'Вид 2', color: '#3a8ee8' });
    check(!!(await own.wait((m) => m.t === 'presence' && m.users.some((u) => u.name === 'Вид 2' && u.av === 'f:' + p1))), 'старая версия меняет ник — аватарка остаётся');
    // звук при входе: из набора, свой WAV, мусор не проходит
    const hiIs = (v) => own.wait((m) => m.t === 'presence' && m.users.some((u) => u.id === 'lookLLLLLL' && (u.hi || '') === v)), setHi = (hi) => q.send({ t: 'profile', name: 'Вид 2', color: '#3a8ee8', hi });
    const upW = async (n, mime) => (await (await fetch(`${base}/api/upload?name=hi.wav`, { method: 'POST', headers: { 'x-zv-key': FK, 'content-type': mime }, body: Buffer.alloc(n, 1) })).json()).id;
    setHi('l:glass:join'); check(!!(await hiIs('l:glass:join')), 'звук при входе из набора виден другим');
    const hw = await upW(9000, 'audio/wav'), hb = await upW(500000, 'audio/wav'), hMp = await upW(9000, 'audio/mpeg'); setHi('f:' + hw); check(!!(await hiIs('f:' + hw)), 'свой звук при входе виден другим');
    for (const badHi of ['f:' + hb, 'f:' + hMp, 'f:' + p1, 'l:../../x', '<b>']) { setHi('l:cut:join'); await hiIs('l:cut:join'); setHi(badHi); if (!(await hiIs(''))) check(false, 'мусор вместо звука: ' + badHi); }
    setHi('f:' + hw); await hiIs('f:' + hw); q.send({ t: 'profile', name: 'Вид 2', color: '#3a8ee8' }); await own.wait((m) => m.t === 'presence');
    q.ws.close(); await own.wait((m) => m.t === 'members' && m.members.some((x) => x.id === 'lookLLLLLL' && x.av === 'f:' + p1));
    const q2 = await client('lookLLLLLL', 'Вид 2', iu.k, { secret: 'secret-look-1234567890', av: 'h:n-old', avTs: 5 });
    const w2 = await q2.wait((m) => m.t === 'welcome');
    check(w2.av.v === 'f:' + p1 && w2.av.ts > 5, 'второе устройство со старым выбором аватарку не сбивает');
    check(w2.hi.v === 'f:' + hw && w2.hi.ts > 0, 'второе устройство узнаёт звук при входе, смена ника его не сбрасывает');
    q2.ws.close(); await new Promise((r) => setTimeout(r, 100));
    const q3 = await client('lookLLLLLL', 'Вид 2', iu.k, { secret: 'secret-look-1234567890', av: 'h:n-new', avTs: Date.now() + 1e9 });
    check((await q3.wait((m) => m.t === 'welcome')).av.v === 'h:n-new', 'более поздний выбор принимается при входе');
    // вид комнаты
    q3.send({ t: 'room_update', id: 'general', icon: 'game', bg: { c: '#112233' } });
    check(!!(await q3.wait((m) => m.t === 'notice' && /создатель и модераторы/.test(m.text))), 'участник комнату не оформляет');
    const p2 = await upPic('bg.jpg', 'image/jpeg');
    own.send({ t: 'room_update', id: 'general', icon: 'game', bg: { f: p2, d: 500 } });
    const rb = (await q3.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.id === 'general' && r.icon))).rooms.find((r) => r.id === 'general');
    check(rb.icon === 'game' && rb.bg.f === p2 && rb.bg.d === 90 && rb.name, 'значок и картинка комнаты видны всем');
    own.send({ t: 'sys_clean', days: 0 }); await new Promise((r) => setTimeout(r, 400));
    check((await fetch(`${base}/f/${p2}?k=${encodeURIComponent(FK)}`)).status === 200, 'картинка комнаты не удаляется вместе со старыми файлами');
    own.send({ t: 'room_update', id: 'general', bg: { p: 'x"><script>' }, icon: '<b>' });
    const rc = (await q3.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.id === 'general' && !r.bg))).rooms.find((r) => r.id === 'general');
    check(!rc.icon && !rc.bg, 'мусор в оформлении отбрасывается');
    own.send({ t: 'room_update', id: 'general', bg: { n: 1, c: '#112233' } });
    const rn = (await q3.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.id === 'general' && r.bg))).rooms.find((r) => r.id === 'general');
    check(JSON.stringify(rn.bg) === '{"n":1}', 'комнату можно оставить без картинки');
    const p3 = await upPic('photo.jpg', 'image/jpeg');
    own.send({ t: 'msg', room: 'general', text: 'фото', files: [p3] }); await q3.wait((m) => m.t === 'msg' && m.m.files?.[0]?.id === p3);
    const q4 = await client('lookMMMMMM', 'Вид 4', iu.k, { secret: 'secret-look-9876543210' });
    const g4 = (await q4.wait((m) => m.t === 'welcome')).rooms.find((r) => r.id === 'general');
    check(g4.pics?.[0]?.f === p3 && g4.pics[0].m && g4.pics.length <= 3, 'последние фото комнаты приходят при входе'); q4.ws.close();
    // раскладка
    q3.send({ t: 'home_set', home: { lay: [{ k: 'general', w: 12, h: 2 }], hid: [] } });
    check(!!(await q3.wait((m) => m.t === 'notice' && /Расставлять/.test(m.text))), 'участник раскладку не меняет');
    own.send({ t: 'home_set', home: { lay: [{ k: 'games', w: 99, h: 0 }, { k: 'games', w: 3, h: 3 }, { k: '../x', w: 3, h: 3 }, null, { k: 'ev', w: 4, h: 4 }], hid: ['free', 5] } });
    const hm = (await q3.wait((m) => m.t === 'home')).home;
    check(JSON.stringify(hm) === JSON.stringify({ lay: [{ k: 'games', w: 12, h: 1 }, { k: 'ev', w: 4, h: 4 }], hid: ['free'] }), 'раскладка проверяется и приходит всем');
    own.send({ t: 'home_set', home: null });
    check((await q3.wait((m) => m.t === 'home')).home === null, 'раскладку можно сбросить');
    // фон личного чата
    q3.send({ t: 'dm_open', with: 'ownerOOOOO' }); const dd = (await q3.wait((m) => m.t === 'dms' && m.open)).open;
    q3.send({ t: 'dm_bg', room: dd, bg: { p: 'zakat', d: 60 } });
    check(!!(await own.wait((m) => m.t === 'dms' && m.dms.some((d) => d.id === dd && d.bg?.p === 'zakat'))), 'фон личного чата видят оба');
    q3.send({ t: 'join_voice', room: 'games' });
    const pt = await own.wait((m) => m.t === 'presence' && m.talk && 'games' in m.talk);
    check(pt.talk.games >= 0 && pt.talk.games < 3, 'разговор начался — время идёт с нуля');
    q3.ws.close();
  }
  // ---------- 0.13: упоминания, карточки ссылок, сборы в игру, повторы событий, временные комнаты ----------
  {
    const ja = await client('newsAAAAAA', 'Кот', iu.k, { secret: 'secret-news-1111111111' }); await ja.wait((m) => m.t === 'welcome');
    const jb = await client('newsBBBBBB', 'Кот Базилио', iu.k, { secret: 'secret-news-2222222222' }); await jb.wait((m) => m.t === 'welcome');
    const say = async (c, text, room = 'general') => { c.send({ t: 'msg', room, text }); return (await ja.wait((m) => m.t === 'msg' && m.m.text === text.trim())).m; };
    let m1 = await say(own, 'Привет, @кот базилио! пиши на a@Кот.ru');
    check(JSON.stringify(m1.at) === JSON.stringify([{ id: 'newsBBBBBB', n: 'кот базилио' }]), 'упоминание: длинный ник, почта не считается');
    m1 = await say(own, '@все собираемся, @Котик мимо');
    check(m1.at?.length === 1 && m1.at[0].id === '*', '@все — упоминание для всех, похожее слово — нет');
    own.send({ t: 'edit', room: 'general', id: m1.id, text: 'теперь @Кот' });
    check((await ja.wait((m) => m.t === 'edit' && m.id === m1.id)).at?.[0]?.id === 'newsAAAAAA', 'после правки упоминания пересчитаны');
    ja.ws.close(); await ja.closed;
    const jc = await client('newsAAAAAA', 'Кот', iu.k, { secret: 'secret-news-1111111111' }); const wj = await jc.wait((m) => m.t === 'welcome');
    check(wj.rooms.find((r) => r.id === 'general').at === m1.ts && Array.isArray(wj.gathers), 'был не в сети — видно, что упоминали');

    // сборы
    own.send({ t: 'gather_new', game: 'Arena Breakout', need: 3, room: 'games' });
    let g = (await jc.wait((m) => m.t === 'gathers' && m.created)).list[0];
    check(g.game === 'Arena Breakout' && g.need === 3 && g.ans.ownerOOOOO.s === 'go', 'сбор виден всем, тот, кто зовёт, уже идёт');
    jc.send({ t: 'gather_ans', id: g.id, s: 'late' });
    check(!(await own.wait((m) => m.t === 'gathers' && m.who?.id === 'newsAAAAAA')).ready, 'двое из трёх — ещё ждём');
    jb.send({ t: 'gather_ans', id: g.id, s: 'no' }); await own.wait((m) => m.t === 'gathers' && m.who?.s === 'no');
    jb.send({ t: 'gather_ans', id: g.id, s: 'go' });
    check((await jc.wait((m) => m.t === 'gathers' && m.ready)).ready === g.id, 'передумал и пошёл — собрались');
    jb.send({ t: 'gather_end', id: g.id }); own.send({ t: 'gather_end', id: g.id });
    check((await jc.wait((m) => m.t === 'gathers' && !m.list.length)).list.length === 0, 'закончить сбор может тот, кто зовёт');

    // временная комната
    own.send({ t: 'gather_new', game: 'Rust', need: 5, room: 'tmp' });
    g = (await jc.wait((m) => m.t === 'gathers' && m.created)).list[0];
    const tr = (await jc.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.tmp))).rooms.find((r) => r.tmp);
    check(tr.name === 'Rust' && tr.id === g.room, 'сбор сам создал временную комнату');
    own.send({ t: 'gather_end', id: g.id });
    own.send({ t: 'room_create', name: 'На вечер', tmp: true, nonce: 'tt' });
    const tc = await own.wait((m) => m.t === 'room_created' && m.nonce === 'tt');
    jc.send({ t: 'join_voice', room: tc.id }); await own.wait((m) => m.t === 'presence' && m.users.some((u) => u.voice === tc.id));
    if (process.env.ZV_TMP_WAIT) {
      await new Promise((r) => setTimeout(r, +process.env.ZV_TMP_WAIT + 800));
      jc.send({ t: 'leave_voice' });
      check(!!(await own.wait((m) => m.t === 'rooms' && !m.rooms.some((r) => r.id === tc.id), 8000)), 'все вышли — временная комната исчезла');
    }

    // повторы
    const ts = Date.UTC(2027, 2, 26, 20, 0); // пятница перед переводом часов в Германии
    own.send({ t: 'event_create', title: 'Каждую пятницу', ts, rep: 'w', tz: 'Europe/Berlin' });
    let e = (await jc.wait((m) => m.t === 'events' && m.created)).events.find((x) => x.rep);
    check(e.rep === 'w' && e.tz === 'Europe/Berlin', 'повторяющееся событие создано');
    jc.send({ t: 'event_skip', id: e.id }); own.send({ t: 'event_skip', id: e.id });
    const e2 = (await jc.wait((m) => m.t === 'events' && !m.created)).events.find((x) => x.rep);
    check(e2.ts === ts + 7 * 864e5 - 3600e3 && e2.id !== e.id && !e2.going.length, 'пропустили раз — следующее через неделю в то же время по часам');
    own.send({ t: 'event_del', id: e2.id }); await jc.wait((m) => m.t === 'events' && !m.events.some((x) => x.rep));
    own.send({ t: 'event_create', title: 'Раз в месяц', ts: Date.UTC(2027, 0, 31, 12), rep: 'm' });
    e = (await jc.wait((m) => m.t === 'events' && m.created)).events.find((x) => x.rep);
    own.send({ t: 'event_skip', id: e.id }); e = (await jc.wait((m) => m.t === 'events' && !m.created)).events.find((x) => x.rep);
    const feb = e.ts; own.send({ t: 'event_skip', id: e.id }); e = (await jc.wait((m) => m.t === 'events' && !m.created)).events.find((x) => x.rep);
    check(feb === Date.UTC(2027, 1, 28, 12) && e.ts === Date.UTC(2027, 2, 31, 12), 'раз в месяц: 31 января → 28 февраля → 31 марта');
    own.send({ t: 'event_del', id: e.id });

    // карточки ссылок
    const lt = process.env.ZV_LINK_TEST;
    if (lt) {
      const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(400, 7)]);
      const site = require('http').createServer((q, r) => {
        if (q.url === '/p.png') { r.writeHead(200, { 'content-type': 'image/png' }); return r.end(png); }
        if (q.url === '/go') { r.writeHead(302, { location: '/page' }); return r.end(); }
        if (q.url === '/in') { r.writeHead(302, { location: 'http://127.0.0.1:1/' }); return r.end(); }
        r.writeHead(200, { 'content-type': 'text/html; charset=windows-1251', 'content-encoding': 'gzip' });
        r.end(require('zlib').gzipSync(Buffer.concat([Buffer.from('<html><head><meta property="og:title" content="'), Buffer.from([0xCF, 0xF0, 0xE8, 0xE2, 0xE5, 0xF2]), Buffer.from(' &amp; &lt;b&gt;"><meta content="Desc" name="description"><meta property="og:image" content="/p.png">')])));
      }).listen(+lt.split(':')[1], '127.0.0.1');
      await new Promise((r) => (site.listening ? r() : site.once('listening', r)));
      own.send({ t: 'msg', room: 'general', text: `смотри http://${lt}/go` });
      const lk = await jc.wait((m) => m.t === 'link', 8000);
      check(lk.link.title === 'Привет & <b>' && lk.link.desc === 'Desc' && !!lk.link.img, 'карточка ссылки: заголовок в чужой кодировке, описание, картинка');
      const pic = await fetch(`${base}/f/${lk.link.img}?k=${wj.filesKey}`);
      check(pic.status === 200 && pic.headers.get('content-type') === 'image/png', 'картинка карточки лежит на своём сервере');
      own.send({ t: 'edit', room: 'general', id: lk.id, text: 'без ссылки' });
      check((await jc.wait((m) => m.t === 'edit' && m.id === lk.id)).link === null && (await fetch(`${base}/f/${lk.link.img}?k=${wj.filesKey}`)).status === 404, 'ссылку убрали — карточка и картинка удалены');
      for (const x of [`http://${lt}/in`, 'http://127.0.0.1:22/', 'http://192.168.0.1/', 'http://[::1]/', 'http://localhost/', 'http://2130706433/']) own.send({ t: 'msg', room: 'general', text: x });
      check(await jc.wait((m) => m.t === 'link', 2500).then(() => false, () => true), 'во внутреннюю сеть сервер по ссылкам не ходит');
      site.close();
    }
    // ---------- 0.16: виды комнат, темы, паки, отложенное ----------
    {
      const ownId = own.id || (await (own.send({ t: 'msg', room: 'general', text: 'кто я' }), jc.wait((m) => m.t === 'msg' && m.m.text === 'кто я'))).m.author.id;
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const up = async (buf, mime, name) => (await (await fetch(`${base}/api/upload?name=${name}&w=8&h=8`, { method: 'POST', headers: { 'x-zv-key': wj.filesKey, 'content-type': mime }, body: buf })).json()).id;
      own.send({ t: 'room_create', name: 'Флуд', kind: 'text', nonce: 'k1' }); const tx = (await own.wait((m) => m.t === 'room_created' && m.nonce === 'k1')).id;
      check((await jc.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.id === tx))).rooms.find((r) => r.id === tx).kind === 'text', 'текстовая комната создана');
      jc.send({ t: 'join_voice', room: tx }); check(/текстовая/.test((await jc.wait((m) => m.t === 'notice')).text), 'в текстовой комнате говорить нельзя');
      own.send({ t: 'room_update', id: tx, kind: '' }); check(!(await jc.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.id === tx && !r.kind))).rooms.find((r) => r.id === tx).kind, 'текстовую сделали голосовой');
      jc.send({ t: 'join_voice', room: tx }); await own.wait((m) => m.t === 'presence' && m.users.some((u) => u.voice === tx));
      own.send({ t: 'room_update', id: tx, kind: 'text' }); check(!!(await own.wait((m) => m.t === 'notice' && /идёт разговор/.test(m.text))), 'пока говорят, вид не меняется');
      jc.send({ t: 'leave_voice' });

      own.send({ t: 'room_create', name: 'Обсуждения', kind: 'forum', pass: 'тайна1', nonce: 'k2' }); const fo = (await own.wait((m) => m.t === 'room_created' && m.nonce === 'k2')).id;
      own.send({ t: 'topic_new', room: fo, title: 'Какой ПК собрать', text: 'Бюджет 100 тысяч', nonce: 'n1' });
      let tp = (await own.wait((m) => m.t === 'topic' && m.nonce === 'n1')).topic;
      const m1 = await own.wait((m) => m.t === 'msg' && m.m.room === tp.id); check(m1.up === fo && m1.m.text === 'Бюджет 100 тысяч', 'тема создана вместе с первым сообщением');
      jc.send({ t: 'msg', room: tp.id, text: 'без пароля' }); jc.send({ t: 'history', room: tp.id });
      check((await jc.wait((m) => m.t === 'history' && m.room === tp.id)).denied === true, 'темы закрыты паролем комнаты');
      jc.send({ t: 'unlock', room: fo, pass: 'тайна1' }); const rl = (await jc.wait((m) => m.t === 'rooms' && m.rooms.some((r) => r.id === fo && r.access))).rooms.find((r) => r.id === fo);
      check(rl.topics.length === 1 && rl.topics[0].txt === 'Бюджет 100 тысяч' && rl.topics[0].n === 0, 'после пароля темы видны вместе с началом');
      jc.send({ t: 'msg', room: fo, text: 'прямо в комнату' }); check(/темах/.test((await jc.wait((m) => m.t === 'notice')).text), 'мимо темы написать нельзя');
      jc.send({ t: 'msg', room: tp.id, text: 'Бери видеокарту получше' }); await own.wait((m) => m.t === 'msg' && m.m.room === tp.id && /видеокарту/.test(m.m.text));
      own.send({ t: 'topics', room: fo }); tp = (await own.wait((m) => m.t === 'topics')).topics[0]; check(tp.n === 1 && /видеокарту/.test(tp.last.t), 'в списке тем число ответов и последний ответ');
      own.send({ t: 'search', q: 'видеокарту' }); const sr = await own.wait((m) => m.t === 'search'); check(sr.results.some((x) => x.room === tp.id) && sr.topics?.[0].up === fo, 'поиск находит сообщения в темах');
      jc.send({ t: 'topic_set', id: tp.id, closed: true }); own.send({ t: 'topic_set', id: tp.id, closed: true, pin: true }); check((await jc.wait((m) => m.t === 'topic' && m.topic.closed)).topic.pin > 0, 'закрыть и закрепить тему может её автор и модератор');
      jc.send({ t: 'msg', room: tp.id, text: 'ещё' }); check(/закрыта/.test((await jc.wait((m) => m.t === 'notice')).text), 'в закрытую тему не написать');
      jc.send({ t: 'topic_del', id: tp.id }); own.send({ t: 'topic_del', id: tp.id }); check((await jc.wait((m) => m.t === 'topic_del')).id === tp.id, 'удалить чужую тему нельзя, свою можно');

      const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(300, 5)]), a1 = await up(png, 'image/png', 'a.png'), a2 = await up(png, 'image/webp', 'b.webp'), bad_ = await up(png, 'text/plain', 'c.txt');
      own.send({ t: 'pack_new', name: 'Мемы', files: [a1, a2, bad_] }); let pk = (await jc.wait((m) => m.t === 'packs')).packs[0]; check(pk.list.length === 2 && pk.name === 'Мемы', 'пак стикеров создан, лишние файлы не взяты');
      jc.send({ t: 'msg', room: 'general', st: a1, text: 'не нужно' }); const sm = await own.wait((m) => m.t === 'msg' && m.m.st); check(sm.m.st.f === a1 && sm.m.st.p === pk.id && !sm.m.text, 'стикер отправлен');
      own.send({ t: 'pack_drop', id: pk.id, f: a2 }); pk = (await jc.wait((m) => m.t === 'packs')).packs[0]; check(pk.list.length === 1, 'стикер убран из пака');
      own.send({ t: 'pack_del', id: pk.id }); check(!(await jc.wait((m) => m.t === 'packs')).packs.length, 'пак удалён');

      own.send({ t: 'later_add', room: 'general', text: 'позже', ts: Date.now() + 300 }); check(!!(await own.wait((m) => m.t === 'notice' && /время в будущем/.test(m.text))), 'в прошлое отложить нельзя');
      jc.send({ t: 'later_add', room: 'general', text: 'пришло само', ts: Date.now() + 5600 }); check((await jc.wait((m) => m.t === 'later')).later.length === 1, 'сообщение отложено');
      jc.send({ t: 'remind_add', room: 'general', id: sm.m.id, ts: Date.now() + 5600 }); check((await jc.wait((m) => m.t === 'later' && m.reminds.length)).reminds[0].m.k === 'sticker', 'напоминание поставлено');
      own.send({ t: 'later_add', room: 'general', text: 'сейчас', ts: Date.now() + 9e6 }); const lt_ = (await own.wait((m) => m.t === 'later')).later[0]; own.send({ t: 'later_now', id: lt_.id });
      check((await jc.wait((m) => m.t === 'msg' && m.m.text === 'сейчас')).m.author.id === ownId, 'отложенное можно отправить сразу');
      jc.ws.close(); await pause(300);
      const lm = await own.wait((m) => m.t === 'msg' && m.m.text === 'пришло само', 11000); check(!!lm.m.author.name && lm.m.author.name !== '?', 'отложенное ушло, хотя автора нет в сети');
      await pause(700); const jd = await client('newsAAAAAA', 'Кот', iu.k, { secret: 'secret-news-1111111111' }); const wd = await jd.wait((m) => m.t === 'welcome');
      check((await jd.wait((m) => m.t === 'remind')).mid === sm.m.id && !wd.later.later.length, 'пропущенное напоминание приходит, когда человек вернулся'); jd.ws.close();
    }
    // ---------- итоги вечера ----------
    if (process.env.ZV_EVE_TICK) {
      const pause = (ms) => new Promise((r) => setTimeout(r, ms));
      const mk = async (o) => { own.send({ t: 'room_create', nonce: o.name, ...o }); return (await own.wait((m) => m.t === 'room_created' && m.nonce === o.name)).id; };
      const ev1 = await mk({ name: 'Вечерняя' }), ev2 = await mk({ name: 'Итоги', kind: 'text' }), ev3 = await mk({ name: 'Тайный вечер', pass: 'тайна2' });
      const e1 = await client('eveAAAAAAA', 'Ира', iu.k, { secret: 'secret-eve-11111111111' }), e2 = await client('eveBBBBBBB', 'Лев', iu.k, { secret: 'secret-eve-22222222222' }); await e2.wait((m) => m.t === 'welcome');
      const card = (room, ms = 4000) => own.wait((m) => m.t === 'msg' && m.m.eve && m.m.room === room, ms).then((m) => m.m, () => null), join = (c, room) => c.send({ t: 'join_voice', room }), out = (c) => c.send({ t: 'leave_voice' });
      e1.send({ t: 'status', text: 'Играет в Dota 2' }); e2.send({ t: 'status', text: 'просто сижу' });
      join(e1, ev1); await pause(700); join(e2, ev1); await pause(300);
      e1.send({ t: 'speaking', on: true }); await pause(400); e1.send({ t: 'speaking', on: false }); e1.send({ t: 'msg', room: ev1, text: 'как дела' }); e2.send({ t: 'wt', act: 'set', kind: 'yt', vid: 'aqz-KE-bpKQ', name: 'YouTube' });
      join(own, ev1); await pause(300); out(own); await pause(400); out(e2); await pause(2000);
      const c1 = await card(ev1, 1500), v = c1?.eve || {}; out(e1);
      check(!!c1 && c1.author.id === 'srv' && /^Итоги: .*Ира/.test(c1.text), 'один остался ждать — вечер всё равно закончился, карточка в чате комнаты');
      check(v.wn === 3 && v.max === 3 && v.who?.[2]?.n === 'Хозяин' && v.s <= 2 && v.b - v.a < 1900 && v.who[2].p.length === 1 && v.who[0].p[0][1] >= v.who[2].p[0][1], 'время считается, пока в комнате хотя бы двое, у каждого своё', v);
      check(v.g?.[0]?.n === 'Dota 2' && v.g[0].w.join() === 'eveAAAAAAA' && v.w?.[0] === 'YouTube' && v.v?.[0] === 'eveAAAAAAA' && v.m === 1 && !v.rn, 'в итогах игра, просмотр, кто больше говорил и сообщения', v);
      own.send({ t: 'edit', room: ev1, id: c1.id, text: 'подделка' }); e1.send({ t: 'del', room: ev1, id: c1.id }); own.send({ t: 'msg', room: 'general', reply: c1.id, text: 'x', fwd: { room: ev1, id: c1.id } });
      check((await own.wait((m) => m.t === 'msg' && m.m.fwd && m.m.room === 'general')).m.eve?.s === v.s && !own.inbox.some((m) => (m.t === 'del' || m.t === 'edit') && m.id === c1.id), 'итоги можно переслать, но не переписать; удаляет их только модератор');
      own.send({ t: 'admin_set', eve: ev2 }); own.send({ t: 'admin_get' }); check((await own.wait((m) => m.t === 'admin' && m.settings.eve === ev2)).settings.eve === ev2, 'для итогов можно выбрать одну комнату');
      for (const c of [e1, e2]) { c.send({ t: 'unlock', room: ev3, pass: 'тайна2' }); } own.send({ t: 'room_create', name: 'Разовая', tmp: true, nonce: 'rz' }); const ev4 = (await own.wait((m) => m.t === 'room_created' && m.nonce === 'rz')).id;
      join(e1, ev4); join(e2, ev4); await pause(1400); out(e1); out(e2); const c2 = await card(ev2); check(c2?.eve.rn === 'Разовая' && c2.eve.r === ev4 && /комнаты «Разовая»/.test(c2.text), 'итоги временной комнаты приходят в выбранную');
      join(e1, ev3); join(e2, ev3); await pause(1400); out(e1); out(e2); const c3 = await card(ev3); check(!!c3 && !c3.eve.rn, 'из комнаты под паролем итоги не выходят');
      own.send({ t: 'admin_set', eve: 'нет такой' }); own.send({ t: 'admin_set', eve: 'off' }); join(e1, ev1); join(e2, ev1); await pause(1400); out(e1); out(e2); check(!(await card(ev1, 1300)), 'выключили — итогов нет');
      own.send({ t: 'admin_set', eve: '' }); join(e1, ev1); join(e2, ev1); await pause(500); out(e1); out(e2); check(!(await card(ev1, 1300)), 'заглянули на минуту — итогов нет');
      own.send({ t: 'admin_set', eve: ev2 }); own.inbox.splice(0, own.inbox.length, ...own.inbox.filter((m) => m.t !== 'dms')); own.send({ t: 'group_create', name: 'Своя компания', with: ['eveAAAAAAA', 'eveBBBBBBB'] });
      const gd = (await own.wait((m) => m.t === 'dms' && m.open)).open; join(e1, gd); await pause(100); join(e2, gd); await pause(1400); out(e1); out(e2); const c5 = await card(gd); check(!!c5 && !c5.eve.rn && c5.eve.wn === 2, 'итоги группового звонка остаются в группе');
      own.send({ t: 'admin_set', eve: '' }); e1.ws.close(); e2.ws.close();
    }
    jb.ws.close();
  }
  // участники не в сети видны, им можно написать
  guest.ws.close();
  const mm = await own.wait((m) => m.t === 'members' && m.members.some((x) => x.id === 'guestGGGGG'));
  check(!!mm, 'список участников включает тех, кто не в сети');
  own.send({ t: 'dm_open', with: 'guestGGGGG' });
  const od = await own.wait((m) => m.t === 'dms' && m.open);
  check(od.dms.some((d) => d.id === od.open && d.with.name === 'Гость'), 'можно написать тому, кто не в сети');
  own.send({ t: 'msg', room: od.open, text: 'прочитаешь потом' });
  const g2 = await client('guestGGGGG', 'Гость', 'x', { secret: 'secret-guest-123456789' });
  const wg2 = await g2.wait((m) => m.t === 'welcome');
  check(wg2.dms.some((d) => d.id === od.open), 'зашёл — личный чат с сообщением уже есть');
  g2.ws.close();
  for (const c of [own, mem, fresh, back]) c.ws.close();
  console.log(`\nИтог: ${ok} прошло, ${bad} не прошло`);
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error('ОШИБКА', e); process.exit(1); });
