// Rumpus — виды комнат, обсуждения с темами, отложенные сообщения и «напомнить».
// Тема — это обычный чат внутри комнаты-обсуждения: лента, поиск, ответы и права у неё те же, что у комнаты.
import { icon } from './icons.js';
import * as U from './util.js';

const esc = U.esc;
const $ = (s, r = document) => r.querySelector(s);
export const KIND = {
  '': ['speaker', 'Голосовая', 'Говорить, показывать экран и писать'],
  text: ['lines', 'Текстовая', 'Только чат, без голоса'],
  forum: ['topics', 'Обсуждения', 'Темы, как на форуме: у каждой своя переписка'],
};

export function createTalk(A) {
  const { S, zv, MOBILE, net, toast } = A;
  S.topics = new Map(); S.later = []; S.reminds = []; S.skew = 0;
  const srv = () => A.plus().srv('0.16.0');
  const now = () => Date.now() + S.skew; // часы компьютера могут врать, поэтому «через час» считаем по серверу
  const F = { q: '', sort: 'new', fresh: new Set(), nonce: '', id: '' };

  // ---------- темы ----------
  const sortT = (a, b) => (b.pin || 0) - (a.pin || 0) || (b.lastTs || b.ts) - (a.lastTs || a.ts);
  const list = (id) => [...S.topics.values()].filter((t) => t.up === id).sort(sortT);
  const put1 = (up, t) => S.topics.set(t.id, { ...t, up });
  const total = (r) => Math.max(r.tn || 0, list(r.id).length);
  /** Тема выглядит для остального кода как комната. */
  function conv(id) {
    const t = S.topics.get(id), r = t && S.rooms.find((x) => x.id === t.up);
    return r ? { id, name: t.title, kind: 'topic', tp: t, up: r, by: t.by?.id, locked: r.locked, access: r.access, banned: r.banned, bg: r.bg, lastTs: t.lastTs || 0 } : null;
  }
  function fill() {
    const keep = new Set();
    for (const r of S.rooms) if (r.kind === 'forum') {
      for (const t of r.topics || []) { put1(r.id, t); keep.add(t.id); }
      if (r.tn > (r.topics || []).length) for (const t of S.topics.values()) if (t.up === r.id) keep.add(t.id); // остальные темы уже загружали
    }
    for (const id of [...S.topics.keys()]) if (!keep.has(id)) { S.topics.delete(id); S.unread.delete(id); S.at.delete(id); }
  }
  const seenTs = (t) => { const l = S.cfg.lastRead || {}; return l[t.id] ?? l[t.up] ?? 0; };
  /** После входа: где появилось новое. */
  function unread0() { for (const t of S.topics.values()) { if ((t.lastTs || t.ts) > seenTs(t) && t.id !== S.sel && !S.unread.has(t.id)) S.unread.set(t.id, -1); if (t.at > seenTs(t) && t.id !== S.sel) S.at.add(t.id); } }
  const unr = (id) => { let n = 0, d = 0; for (const t of S.topics.values()) if (t.up === id) { const u = S.unread.get(t.id); if (!u) continue; if (u > 0 && A.plus().loud(t.id, S.at.has(t.id))) n += u; else d = -1; } return n || d; };
  const hasAt = (id) => [...S.topics.values()].some((t) => t.up === id && S.at.has(t.id));
  const newest = (id) => list(id).reduce((a, t) => (!a || (t.lastTs || t.ts) > (a.lastTs || a.ts) ? t : a), null);
  /** Открыли список тем: непрочитанное показываем точками, а счётчик гаснет. Темы, где вы уже были, ждут, пока их откроют. */
  function seen(id) {
    if (F.id !== id) { F.id = id; F.q = ''; }
    const lr = { ...(S.cfg.lastRead || {}) }, l = list(id); F.fresh = new Set();
    for (const t of l) if (S.unread.has(t.id)) { F.fresh.add(t.id); if (lr[t.id] == null && !S.at.has(t.id)) S.unread.delete(t.id); }
    lr[id] = Math.max(0, ...l.map((t) => t.lastTs || t.ts)); S.cfg.lastRead = lr; A.saveReadSoon(); A.updateUnread();
  }
  const mine = (id, st = S.cfg) => (st?.myTopics || []).includes(id) || (st === S.cfg && S.topics.get(id)?.by?.id === S.me?.id);
  function noteMsg(m) {
    const t = S.topics.get(m.room); if (!t) return false;
    t.last = A.brief(m); t.lastTs = m.ts; t.n = (t.n || 0) + 1; F.fresh.delete(m.room);
    if (m.author.id === S.me?.id && !mine(m.room)) A.saveCfg({ myTopics: [m.room, ...(S.cfg.myTopics || [])].slice(0, 200) });
    return true;
  }
  net.on('topic', (m) => {
    const old = S.topics.get(m.topic.id), was = !!old, r = S.rooms.find((x) => x.id === m.room); put1(m.room, m.topic); if (r) r.tn = m.tn;
    if (!was && m.by === S.me?.id && m.nonce && m.nonce === F.nonce) { F.nonce = ''; A.selectRoom(m.topic.id); }
    else if (!was && m.by && m.by !== S.me?.id) { S.unread.set(m.topic.id, -1); A.updateUnread(); }
    if (was && S.sel === m.topic.id && !!old.closed !== !!m.topic.closed) { A.renderFeed('auto'); A.renderComposer(); }
    A.view().soon();
  });
  net.on('topics', (m) => { const r = S.rooms.find((x) => x.id === m.room); if (r) r.tn = m.topics.length; for (const t of m.topics) put1(m.room, t); A.view().soon(); });
  net.on('topic_del', (m) => {
    const was = S.topics.get(m.id), r = S.rooms.find((x) => x.id === m.room); S.topics.delete(m.id); S.unread.delete(m.id); S.at.delete(m.id); S.chats.delete(m.id); if (r) r.tn = m.tn;
    if (S.sel === m.id) { A.selectRoom(m.room); if (was && was.by?.id !== S.me?.id) toast('Эту тему удалили'); }
    A.updateUnread(); A.view().soon();
  });
  net.on('search', (m) => { for (const t of m.topics || []) if (!S.topics.has(t.id)) put1(t.up, t); });

  // ---------- страница обсуждений: карточками или строками, смотря какой вид выбран ----------
  function page(H, r) {
    const { put, ico, face, ago, btn, sg, nt, G } = H, all = list(r.id), q = F.q.trim().toLowerCase(), rows = G.V === 'list' || G.V === 'tabs' || G.nar;
    put($('#page'), `<div class="pg sc fo${rows ? ' rows' : ''}" data-fo="${r.id}"><div class="fow"><div class="ftb" id="ft-b"></div><div class="ftl" id="ft-l"></div></div></div>`);
    put($('#ft-b'), !all.length ? '' : `<label class="fld">${ico('search', 16)}<input id="ft-q" placeholder="Найти тему" autocomplete="off" aria-label="Найти тему"></label>${sg('tsort', F.sort, [['new', 'Свежие ответы'], ['made', 'Новые темы']])}`);
    const l = all.filter((t) => !q || t.title.toLowerCase().includes(q) || (t.txt || '').toLowerCase().includes(q)); if (F.sort === 'made') l.sort((a, b) => (b.pin || 0) - (a.pin || 0) || b.ts - a.ts);
    const one = (t) => {
      const un = S.unread.has(t.id) || F.fresh.has(t.id), at = S.at.has(t.id), b = t.last && t.n ? t.last : null;
      return `<article class="tpc${t.pic ? ' pic' : ''}${un ? ' un' : ''}" role="button" tabindex="0" data-a="open:${t.id}" data-topic="${t.id}">${t.pic ? `<span class="tim"><img src="${esc(A.fileUrl(t.pic))}" alt="" loading="lazy" draggable="false"></span>` : ''}<div class="tcb"><h3>${at ? '<span class="nb at_" title="Вас упомянули">@</span>' : un ? '<i class="fr" title="Есть новое"></i>' : ''}${t.pin ? `<span title="Закреплена наверху">${ico('pin', 15)}</span>` : ''}${t.closed ? `<span title="Тема закрыта">${ico('lock', 15)}</span>` : ''}<b data-nt>${esc(t.title)}</b></h3>${t.txt ? `<p data-nt>${esc(U.plain(t.txt))}</p>` : ''}<footer>${face({ id: t.by.id, name: t.by.name, color: t.by.color }, 24)}<span class="el"><b data-nt>${esc(t.by.name)}</b> · ${ago(t.ts)}</span><span class="rn" title="Ответов">${ico('chat', 15)}${t.n || 0}</span></footer>${b ? `<div class="trl">${face({ id: b.a, name: b.n, color: b.c }, 20)}<span class="el"><b data-nt>${esc(b.n)}</b> ${H.bt(b)}</span><time>${ago(b.ts)}</time></div>` : ''}</div></article>`;
    };
    const more = total(r) > all.length ? btn('tall:' + r.id, `Показать все темы: ${total(r)}`, 'wide') : '';
    put($('#ft-l'), l.length ? l.map(one).join('') + more : all.length ? '<p class="sys">Такой темы нет</p>' : `<div class="empty"><span class="big-ico">${ico('topics', 28)}</span><b>Тем пока нет</b><span>Вопрос, идея или планы на выходные: у каждой темы будет своя переписка, и ничего не потеряется</span>${btn('newtopic:' + r.id, 'Начать первую тему', 'pri', 'plus')}</div>`);
  }
  document.addEventListener('input', (e) => { if (e.target.id === 'ft-q') { F.q = e.target.value; A.view().render(); } });

  function newTopic(id) {
    const r = S.rooms.find((x) => x.id === id); if (!r) return; const pend = [];
    A.openModal(`<form class="dlg ntp" autocomplete="off"><h2>${icon('topics', 18)}Новая тема</h2>
      <label class="field"><span class="lbl">О чём</span><input class="txt" id="nt-t" maxlength="120" placeholder="Например, какой ПК собрать" autofocus></label>
      <label class="field"><span class="lbl">Расскажите подробнее</span><textarea class="txt" id="nt-x" rows="5" maxlength="4000" placeholder="Необязательно"></textarea></label>
      <div class="ntf" id="nt-f"></div><input type="file" id="nt-i" accept="image/*,video/*" multiple hidden>
      <div class="dlg-err" id="nt-e"></div>
      <div class="dlg-btns"><button type="button" class="btn" id="nt-a">${icon('pic', 16)}Картинка</button><span class="sp_"></span><button type="button" class="btn" data-close>Отмена</button><button type="submit" class="btn primary" id="nt-ok">Создать</button></div></form>`);
    const draw = () => { $('#nt-f').innerHTML = pend.map((p, i) => `<span class="ntp1">${p.url ? `<img src="${p.url}" alt="">` : `<b>${esc(U.ext(p.name))}</b>`}<button type="button" data-x="${i}" aria-label="Убрать" title="Убрать">${icon('x', 12, 3)}</button></span>`).join(''); };
    const add = async (files) => { for (const f of files) { if (pend.length >= 10 || !f.size) continue; if (f.size > S.maxFile) { toast(`«${f.name}» больше ${Math.round(S.maxFile / 1048576)} МБ`, 'warn'); continue; } const p = { name: f.name || 'картинка.png', file: f, mime: f.type || 'application/octet-stream', size: f.size }; if (/^image\//.test(p.mime)) { p.url = URL.createObjectURL(f); try { const b = await createImageBitmap(f); p.w = b.width; p.h = b.height; b.close(); } catch { /* не картинка */ } } pend.push(p); } if ($('#nt-f')) draw(); };
    $('#nt-a').onclick = () => $('#nt-i').click(); $('#nt-i').onchange = (e) => { add([...e.target.files]); e.target.value = ''; };
    $('#nt-f').onclick = (e) => { const b = e.target.closest('[data-x]'); if (b) { const [p] = pend.splice(+b.dataset.x, 1); if (p.url) URL.revokeObjectURL(p.url); draw(); } };
    $('#nt-x').onpaste = (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); add(f); } };
    $('.ntp').onsubmit = async (e) => {
      e.preventDefault(); const title = $('#nt-t').value.trim(), text = $('#nt-x').value.trim(), err = (t) => { const x = $('#nt-e'); if (x) x.innerHTML = t ? `${icon('warn', 14)}${esc(t)}` : ''; };
      if (!title) { $('#nt-t').focus(); return err('Введите название темы'); }
      const b = $('#nt-ok'); b.disabled = true; const files = [];
      try { for (const p of pend) files.push((p.done ||= await A.upload(p)).id); } catch (x) { b.disabled = false; return err(x.message); }
      F.nonce = U.uid(); if (!net.send({ t: 'topic_new', room: id, title, text, files, nonce: F.nonce })) { b.disabled = false; return err('Нет связи с сервером'); }
      for (const p of pend) if (p.url) URL.revokeObjectURL(p.url); A.closeModal();
    };
  }
  const boss = (r) => A.canManage(r.up) || A.myCan('msg_del');
  const canTopic = (r) => !!r?.tp && (boss(r) || r.tp.by?.id === S.me?.id);
  /** Можно ли писать: закрытая тема только для чтения. */
  const shut = (r) => !!r?.tp?.closed && !!S.info?.managed && !A.myCan('msg_del');
  function topicMenu(anchor, r) {
    const set = (p) => net.send({ t: 'topic_set', id: r.id, ...p }), l = [A.plus().ntfItem(anchor, r)];
    if (canTopic(r)) l.push('-', { label: 'Переименовать', icon: 'edit', fn: () => A.dialog({ title: 'Переименовать тему', field: { label: 'Название', value: r.name, max: 120 }, ok: 'Сохранить', onOk: (v, err) => { if (!v.f1.trim()) { err('Введите название'); return false; } set({ title: v.f1.trim() }); } }) });
    if (canTopic(r) && boss(r)) l.push({ label: r.tp.pin ? 'Не держать наверху' : 'Закрепить наверху', icon: 'pin', fn: () => set({ pin: !r.tp.pin }) });
    if (canTopic(r)) l.push({ label: r.tp.closed ? 'Открыть тему снова' : 'Закрыть тему', icon: r.tp.closed ? 'unlock' : 'lock', fn: () => set({ closed: !r.tp.closed }) }, '-',
      { label: 'Удалить тему', icon: 'trash', danger: true, fn: () => A.dialog({ title: `Удалить тему «${r.name}»?`, ico: 'trash', danger: true, ok: 'Удалить', text: 'Вся переписка и файлы темы удалятся с сервера насовсем.', onOk: () => { net.send({ t: 'topic_del', id: r.id }); } }) });
    A.openMenu(anchor, l);
  }
  document.addEventListener('contextmenu', (e) => { const x = e.target.closest?.('[data-topic]'), r = x && conv(x.dataset.topic); if (r) { e.preventDefault(); topicMenu(x, r); } });
  document.addEventListener('dragstart', (e) => { if (e.target.closest?.('.tpc')) e.preventDefault(); });

  // ---------- новая комната: сначала вид ----------
  function newRoom(k0 = '') {
    let kind = k0; const kinds = srv();
    A.openModal(`<form class="dlg nrm" autocomplete="off"><h2>${icon('plus', 18)}Новая комната</h2>
      ${kinds ? `<div class="kinds" role="radiogroup" aria-label="Вид комнаты">${Object.entries(KIND).map(([k, [i, t, d]]) => `<button type="button" role="radio" data-k="${k}" aria-checked="${k === kind}">${icon(i, 22)}<b>${t}</b><small>${d}</small></button>`).join('')}</div>` : ''}
      <label class="field"><span class="lbl">Название</span><input class="txt" id="nr-n" maxlength="40" autofocus></label>
      <div class="sw"><div>Вход по паролю<small id="nr-h"></small></div><button type="button" class="toggle" id="nr-tg" role="switch" aria-checked="false" aria-label="Вход по паролю"></button></div>
      <label class="field" id="nr-pw" hidden><span class="lbl">Пароль комнаты</span><input class="txt" id="nr-p" type="password" maxlength="64" placeholder="Минимум 4 символа"></label>
      ${A.plus().srv() ? '<label class="check" id="nr-tw"><input type="checkbox" id="nr-t">Временная: исчезнет, когда все выйдут</label>' : ''}
      <div class="dlg-err" id="nr-e"></div>
      <div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button><button type="submit" class="btn primary">Создать</button></div></form>`);
    const tg = $('#nr-tg'), on = () => tg.getAttribute('aria-checked') === 'true', err = (t) => { $('#nr-e').innerHTML = t ? `${icon('warn', 14)}${esc(t)}` : ''; };
    const upd = () => { for (const b of document.querySelectorAll('.kinds [data-k]')) b.setAttribute('aria-checked', String(b.dataset.k === kind)); $('#nr-n').placeholder = { '': 'Например, Игры', text: 'Например, Мемы', forum: 'Например, Вопросы и идеи' }[kind]; $('#nr-h').textContent = kind === 'forum' ? 'Без пароля не будет видно ни тем, ни ответов' : kind ? 'Без пароля чат не откроют' : 'Без пароля комнату не откроют: ни чат, ни голос'; const w = $('#nr-tw'); if (w) w.hidden = !!kind; };
    upd(); const ks = $('.kinds'); if (ks) ks.onclick = (e) => { const b = e.target.closest('[data-k]'); if (b) { kind = b.dataset.k; upd(); $('#nr-n').focus(); } };
    tg.onclick = () => { tg.setAttribute('aria-checked', String(!on())); $('#nr-pw').hidden = !on(); if (on()) $('#nr-p').focus(); };
    $('.nrm').onsubmit = (e) => {
      e.preventDefault(); const name = $('#nr-n').value.trim(), pass = on() ? $('#nr-p').value : '';
      if (!name) { $('#nr-n').focus(); return err('Введите название'); } if (on() && pass.length < 4) return err('Пароль — минимум 4 символа');
      S.createNonce = U.uid(); S.createPass = pass;
      if (!net.send({ t: 'room_create', name, kind: kind || undefined, pass, nonce: S.createNonce, tmp: (!kind && $('#nr-t')?.checked) || undefined })) return err('Нет связи с сервером');
      A.closeModal();
    };
  }

  // ---------- отложенные сообщения и «напомнить» ----------
  const HM = (d, h, m = 0) => { const x = new Date(d); x.setHours(h, m, 0, 0); return x; };
  function times(rem) {
    const n = now(), d = new Date(n), l = rem ? [['Через 20 минут', 20], ['Через час', 60], ['Через 3 часа', 180]] : [['Через полчаса', 30], ['Через час', 60], ['Через 3 часа', 180]];
    const out = l.map(([t, m]) => [t, { in: m * 60e3 }]); if (d.getHours() < 19) out.push(['Сегодня в 20:00', { ts: +HM(n, 20) }]);
    const z = HM(n, 10); z.setDate(z.getDate() + 1); out.push(['Завтра в 10:00', { ts: +z }]); return out;
  }
  const local = (ts) => { const d = new Date(ts), p = (x) => String(x).padStart(2, '0'); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`; };
  function pickTime(title, ok, fn) {
    A.openModal(`<form class="dlg" id="ptm"><h2>${icon('clock', 18)}${title}</h2><label class="field"><span class="lbl">Когда</span><input class="txt" type="datetime-local" id="pt-v" value="${local(now() + 36e5)}" min="${local(now())}" autofocus></label><div class="dlg-err" id="pt-e"></div><div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button><button type="submit" class="btn primary">${ok}</button></div></form>`);
    $('#ptm').onsubmit = (e) => { e.preventDefault(); const ts = +new Date($('#pt-v').value); if (!(ts > now() + 5e3)) { $('#pt-e').innerHTML = `${icon('warn', 14)}Укажите время в будущем`; return; } A.closeModal(); fn({ ts }); };
  }
  const menu = (anchor, rem, head, title, ok, fn) => A.openMenu(anchor, [...times(rem).map(([label, v]) => ({ label, icon: 'clock', fn: () => fn(v) })), { label: 'Выбрать время…', icon: 'calendar', fn: () => pickTime(title, ok, fn) }], { head: `<div class="menu-head">${head}</div>` });
  function laterMenu(anchor) {
    if (!srv()) return; if (!$('#msg').value.trim() && !S.pending.length) return toast('Сначала напишите сообщение', 'warn');
    menu(anchor, false, 'Отправить позже', 'Отправить позже', 'Отложить', (v) => A.send(v));
  }
  function remindMenu(anchor, m) { menu(anchor, true, 'Напомнить об этом сообщении', 'Когда напомнить', 'Напомнить', (v) => { if (!net.send({ t: 'remind_add', room: m.room, id: m.id, ...v })) toast('Нет связи с сервером', 'warn'); else S.askRem = 1; }); }
  net.on('later', (m) => set(m));
  function set(m) {
    if (!m) { S.later = []; S.reminds = []; return; } if (m.now) S.skew = m.now - Date.now(); if (Math.abs(S.skew) < 90e3) S.skew = 0;
    S.later = m.later || []; S.reminds = m.reminds || []; bar(); if ($('#lt-l')) draw();
    if (m.added) { const r = S.askRem; S.askRem = 0; if (S.laterWait) { S.laterWait = false; A.clearInput(); } toast(r ? 'Напомним' : 'Сообщение отложено', 'ok', { label: 'Посмотреть', fn: dlg }); }
  }
  const T = (m) => (m.k === 'sticker' ? 'Стикер' : m.k === 'poll' ? `📊 ${m.t}` : m.k === 'voice' ? 'Голосовое сообщение' : m.k && m.k !== 'file' ? { photo: 'Фото', video: 'Видео' }[m.k] : U.plain(m.t || '') || 'Сообщение');
  // полоска над полем ввода: в этом чате что-то ждёт своего часа
  function bar() {
    const e = $('#later-bar'); if (!e) return; const l = S.later.filter((x) => x.room === S.sel); e.hidden = !l.length; if (!l.length) { e.innerHTML = ''; return; }
    e.innerHTML = `${icon('clock', 14)}<span class="rb-t">${l.length > 1 ? `Отложено сообщений: ${l.length}, ближайшее ${A.fmtWhen(l[0].ts)}` : `Уйдёт ${A.fmtWhen(l[0].ts)}: <span data-nt>${esc(U.plain(l[0].text) || 'файл')}</span>`}</span><button type="button" id="lt-open">Посмотреть</button>`; $('#lt-open').onclick = dlg;
  }
  function draw() {
    const w = (id) => { const r = A.room(id); return r ? (r.dm && !r.group ? `${r.name}, лично` : r.name) : ''; };
    const row = (id, head, text, bts) => `<div class="ltr" data-id="${id}"><div><small>${head}</small><p data-nt>${esc(text)}</p></div>${bts}</div>`, x = (k, i, t) => `<button type="button" class="icon-btn" data-k="${k}" title="${t}" aria-label="${t}">${icon(i, 16)}</button>`;
    $('#lt-l').innerHTML = (S.later.length ? `<h6>Отложенные сообщения</h6>${S.later.map((m) => row(m.id, `${A.fmtWhen(m.ts)} · <span data-nt>${esc(w(m.room))}</span>`, U.plain(m.text) || `Файлов: ${m.files.length}`, x('now', 'send', 'Отправить сейчас') + x('del', 'trash', 'Не отправлять'))).join('')}` : '')
      + (S.reminds.length ? `<h6>Напоминания</h6>${S.reminds.map((m) => row(m.id, `${A.fmtWhen(m.ts)} · <span data-nt>${esc(w(m.room))}</span>`, `${m.m.n}: ${T(m.m)}`, x('go', 'external', 'Открыть сообщение') + x('rdel', 'trash', 'Не напоминать'))).join('')}` : '')
      || '<p class="hint">Пусто. Отложить сообщение можно через «+» рядом с полем ввода или правой кнопкой на «Отправить», а напомнить о чужом — через меню сообщения.</p>';
  }
  function dlg() {
    A.openModal(`<div class="dlg wide-list"><h2>${icon('clock', 18)}Отложенное</h2><div id="lt-l" class="lt-l"></div><div class="dlg-btns"><button type="button" class="btn" data-close>Закрыть</button></div></div>`); draw();
    $('#lt-l').onclick = (e) => {
      const b = e.target.closest('[data-k]'), id = b?.closest('[data-id]').dataset.id; if (!b) return;
      if (b.dataset.k === 'go') { const r = S.reminds.find((x) => x.id === id); if (r) A.goMsg(r.room, r.mid); return; }
      net.send({ t: { now: 'later_now', del: 'later_del', rdel: 'remind_del' }[b.dataset.k], id });
    };
  }
  net.on('remind', (m) => {
    const t = `${m.m.n}: ${T(m.m)}`.slice(0, 140), go = () => { if (A.room(m.room)) A.goMsg(m.room, m.mid); else toast('Этот чат вам больше не виден', 'warn'); };
    toast(`Вы просили напомнить. ${t}`, 'info', { label: 'Открыть', fn: go }, 30000);
    if (!A.dnd()) { A.sounds.remind(); zv.attention?.(); }
    if ((S.cfg.app || {}).notify !== false && (!S.focused || document.hidden)) try { const n = new Notification('Вы просили напомнить', { body: t, silent: true, icon: 'img/icon.png' }); n.onclick = () => { zv.showWindow(); go(); }; } catch { /* уведомления недоступны */ }
  });
  /** Нажали «Отправить» правой кнопкой или подержали палец. */
  function wire() { const b = $('#send'); let t = 0; b.addEventListener('contextmenu', (e) => { e.preventDefault(); clearTimeout(t); laterMenu(b); }); }

  return { KIND, conv, list, fill, unread0, unr, hasAt, newest, total, seen, seenTs, mine, noteMsg, page, newTopic, topicMenu, canTopic, shut, newRoom, laterMenu, remindMenu, set, bar, dlg, wire, F, srv };
}
