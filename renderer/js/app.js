// Созвон — интерфейс: комнаты, голос, чат, файлы, настройки.
import { Net } from './net.js';
import { Mic, AUDIO_DEFAULTS, listDevices } from './audio.js';
import { Voice } from './voice.js';
import { Sounds } from './sounds.js';
import { icon } from './icons.js';
import * as U from './util.js';

const zv = window.zv;
const $ = (s, r = document) => r.querySelector(s);
const esc = U.esc;
const net = new Net();
const mic = new Mic();
const voice = new Voice(net, mic);
const sounds = new Sounds();

const PROBLEM_TEXT = { nomic: 'Микрофон не найден', silent: 'Микрофон молчит', net: 'Плохая связь' };

const S = {
  cfg: {}, me: null, server: null, test: null,
  rooms: [], users: [], sel: null, voiceRoom: null, joining: false,
  chats: new Map(), unread: new Map(), speaking: new Set(), typing: new Map(),
  pending: [], sending: false, editing: null,
  filesKey: '', maxFile: 500 * 1048576,
  muted: false, deaf: false, focused: document.hasFocus(),
  unlockWait: new Map(), createNonce: null, lastState: '', onboarding: false,
  speakingSeen: new Set(), pttHeld: false,
  dms: [], rec: null, cam: null, camEls: new Map(), replyTo: null, readSent: {}, ring: null, calling: null,
};

const user = (id) => S.users.find((u) => u.id === id);
// личный чат выглядит для остального кода как комната с пометкой dm
function dmConv(id) {
  const d = S.dms.find((x) => x.id === id);
  if (!d) return null;
  const live = user(d.with.id);
  const w = live ? { id: live.id, name: live.name, color: live.color } : d.with;
  return { id: d.id, name: w.name, dm: true, with: w, online: !!live, access: true, locked: false, lastTs: d.lastTs };
}
const room = (id) => S.rooms.find((r) => r.id === id) || dmConv(id);
const dmById = (id) => S.dms.find((d) => d.id === id);
const REACTS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👎', '🎉', '🤔', '👀'];
const hiddenSet = (id) => new Set((S.cfg.hidden || {})[id] || []);
const chat = (id) => { if (!S.chats.has(id)) S.chats.set(id, { list: [], more: false, loaded: false, loading: false }); return S.chats.get(id); };
const canUse = (r) => r && (!r.locked || r.access);
const MOBILE = !!zv.mobile;
const fileUrl = (id, dl) => `${net.base}/f/${id}?k=${encodeURIComponent(S.filesKey)}${dl ? '&dl=1' : ''}`;
const saveCfg = (patch) => { Object.assign(S.cfg, patch); zv.cfgSet(patch); };
const saveReadSoon = U.debounce(() => zv.cfgSet({ lastRead: S.cfg.lastRead }), 800);

function avatar(u, size = 36) {
  const fs = Math.round(size * 0.36);
  return `<span class="av" style="width:${size}px;height:${size}px;font-size:${fs}px;background:${esc(u.color || '#888')}">${esc(U.initials(u.name))}</span>`;
}
function statusIcons(u) {
  let s = '';
  if (u.problem) s += `<span class="w" title="${PROBLEM_TEXT[u.problem] || ''}">${icon('warn', 13, 2.2)}</span>`;
  if (u.deaf) s += `<span title="Звук выключен">${icon('headOff', 13, 2.2)}</span>`;
  else if (u.muted) s += `<span title="Микрофон выключен">${icon('micOff', 13, 2.2)}</span>`;
  return s;
}

// ---------- всплывающие сообщения ----------
function toast(text, kind = 'info', action = null, ms = 4500) {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.innerHTML = `${icon(kind === 'warn' ? 'warn' : kind === 'ok' ? 'check' : 'wave', 16)}<span>${esc(text)}</span>`;
  if (action) {
    const b = document.createElement('button');
    b.textContent = action.label;
    b.onclick = () => { action.fn(); el.remove(); };
    el.append(b);
  }
  $('#toasts').append(el);
  setTimeout(() => el.remove(), ms);
}

// ---------- модальные окна и меню ----------
let modalClose = null;
function openModal(html, { onClose, wide } = {}) {
  closeModal();
  const m = $('#modal');
  m.innerHTML = html;
  m.hidden = false;
  const close = () => {
    if (modalClose !== close) return;
    modalClose = null;
    m.hidden = true; m.innerHTML = '';
    onClose?.();
  };
  modalClose = close;
  m.onmousedown = (e) => { if (e.target === m) close(); };
  setTimeout(() => m.querySelector('[autofocus]')?.focus(), 30);
  return close;
}
function closeModal() { modalClose?.(); }

function openMenu(anchor, items, { pop, head } = {}) {
  const menu = $('#menu');
  menu.className = pop ? 'menu pop' : 'menu';
  if (typeof items === 'string') menu.innerHTML = items;
  else {
    menu.innerHTML = (head || '') + items.map((it, i) => (it === '-' ? '<div class="sep"></div>'
      : `<button type="button" data-i="${i}" class="${it.danger ? 'danger' : ''}">${it.icon ? icon(it.icon, 16) : ''}${esc(it.label)}</button>`)).join('');
    menu.onclick = (e) => { const b = e.target.closest('button[data-i]'); if (!b) return; closeMenu(); items[+b.dataset.i].fn(); };
  }
  menu.hidden = false;
  const r = anchor.getBoundingClientRect();
  const w = menu.offsetWidth, h = menu.offsetHeight;
  let x = Math.min(r.left, innerWidth - w - 8), y = r.bottom + 6;
  if (y + h > innerHeight - 8) y = Math.max(46, r.top - h - 6);
  menu.style.left = `${Math.max(8, x)}px`; menu.style.top = `${y}px`;
  return menu;
}
function closeMenu() { const m = $('#menu'); m.hidden = true; m.innerHTML = ''; m.onclick = null; }
document.addEventListener('mousedown', (e) => { if (!$('#menu').hidden && !e.target.closest('#menu')) closeMenu(); });

function dialog({ title, text, ico, field, field2, check, ok = 'Готово', danger, onOk }) {
  const html = `<form class="dlg" id="dlg" autocomplete="off">
    ${ico ? `<span class="dlg-ico ${danger ? 'danger' : ''}">${icon(ico, 22)}</span>` : ''}
    <h3>${esc(title)}</h3>${text ? `<p>${esc(text)}</p>` : ''}
    ${field ? `<label class="field"><span class="lbl">${esc(field.label)}</span><input class="txt" id="dlg-f1" type="${field.type || 'text'}" value="${esc(field.value || '')}" maxlength="${field.max || 64}" placeholder="${esc(field.placeholder || '')}" autofocus></label>` : ''}
    ${field2 ? `<div class="sw"><div>${esc(field2.toggle)}<small>${esc(field2.hint || '')}</small></div><button type="button" class="toggle" id="dlg-tg" role="switch" aria-checked="${field2.on ? 'true' : 'false'}"></button></div>
      <label class="field" id="dlg-f2w" ${field2.on ? '' : 'hidden'}><span class="lbl">${esc(field2.label)}</span><input class="txt" id="dlg-f2" type="password" maxlength="64" placeholder="Минимум 4 символа"></label>` : ''}
    ${check ? `<label class="check"><input type="checkbox" id="dlg-ck" ${check.on ? 'checked' : ''}>${esc(check.label)}</label>` : ''}
    <div class="dlg-err" id="dlg-err"></div>
    <div class="dlg-btns"><button type="button" class="btn" id="dlg-cancel">Отмена</button><button type="submit" class="btn ${danger ? 'danger' : 'primary'}" id="dlg-ok">${esc(ok)}</button></div>
  </form>`;
  const close = openModal(html);
  const form = $('#dlg');
  if (!field) setTimeout(() => $('#dlg-ok')?.focus(), 30);
  $('#dlg-cancel').onclick = close;
  const tg = $('#dlg-tg');
  if (tg) tg.onclick = () => { const on = tg.getAttribute('aria-checked') !== 'true'; tg.setAttribute('aria-checked', String(on)); $('#dlg-f2w').hidden = !on; if (on) $('#dlg-f2').focus(); };
  const err = (t) => { $('#dlg-err').innerHTML = t ? `${icon('warn', 14)}${esc(t)}` : ''; };
  form.onsubmit = async (e) => {
    e.preventDefault();
    const v = {
      f1: $('#dlg-f1')?.value ?? '', ck: $('#dlg-ck')?.checked ?? false,
      toggle: tg ? tg.getAttribute('aria-checked') === 'true' : false, f2: $('#dlg-f2')?.value ?? '',
    };
    $('#dlg-ok').disabled = true;
    try {
      const res = await onOk(v, err);
      if (res !== false) close();
    } finally { const b = $('#dlg-ok'); if (b) b.disabled = false; }
  };
  return close;
}

// ---------- комнаты: пароли и управление ----------
function sendUnlock(roomId, pass) {
  return new Promise((resolve) => {
    S.unlockWait.set(roomId, resolve);
    if (!net.send({ t: 'unlock', room: roomId, pass })) { S.unlockWait.delete(roomId); resolve({ ok: false, reason: 'offline' }); }
    setTimeout(() => { if (S.unlockWait.get(roomId) === resolve) { S.unlockWait.delete(roomId); resolve({ ok: false, reason: 'timeout' }); } }, 8000);
  });
}
function askUnlock(r) {
  return new Promise((resolve) => {
    let done = false;
    dialog({
      title: `«${r.name}» закрыта паролем`, ico: 'lock',
      text: 'Пароль знает тот, кто создал комнату. Без него не видно ни чат, ни голос.',
      field: { label: 'Пароль комнаты', type: 'password' },
      check: { label: 'Запомнить на этом компьютере', on: true },
      ok: 'Войти',
      onOk: async (v, err) => {
        if (!v.f1) { err('Введите пароль'); return false; }
        const res = await sendUnlock(r.id, v.f1);
        if (!res.ok) {
          err(res.reason === 'limit' ? 'Слишком много попыток. Переподключитесь позже' : res.reason === 'offline' ? 'Нет связи с сервером' : 'Неверный пароль, попробуйте ещё раз');
          return false;
        }
        if (v.ck) saveCfg({ roomPass: { ...(S.cfg.roomPass || {}), [r.id]: v.f1 } });
        done = true; resolve(true);
      },
    });
    const prev = modalClose;
    modalClose = () => { prev(); if (!done) resolve(false); };
  });
}
function newRoomDialog() {
  dialog({
    title: 'Новая комната', ico: 'plus',
    field: { label: 'Название', placeholder: 'Например, Игры', max: 40 },
    field2: { toggle: 'Вход по паролю', hint: 'Без пароля комнату не откроют: ни чат, ни голос', label: 'Пароль комнаты', on: false },
    ok: 'Создать',
    onOk: (v, err) => {
      const name = v.f1.trim();
      if (!name) { err('Введите название'); return false; }
      if (v.toggle && v.f2.length < 4) { err('Пароль — минимум 4 символа'); return false; }
      S.createNonce = U.uid();
      S.createPass = v.toggle ? v.f2 : '';
      if (!net.send({ t: 'room_create', name, pass: S.createPass, nonce: S.createNonce })) { err('Нет связи с сервером'); return false; }
    },
  });
}
function roomMenu(anchor, r) {
  if (!canUse(r)) return openMenu(anchor, [{ label: 'Ввести пароль', icon: 'unlock', fn: () => selectRoom(r.id) }]);
  const items = [
    { label: 'Переименовать', icon: 'edit', fn: () => dialog({
      title: 'Переименовать комнату', field: { label: 'Название', value: r.name, max: 40 }, ok: 'Сохранить',
      onOk: (v, err) => { if (!v.f1.trim()) { err('Введите название'); return false; } net.send({ t: 'room_update', id: r.id, name: v.f1.trim() }); },
    }) },
    { label: r.locked ? 'Сменить пароль' : 'Поставить пароль', icon: 'lock', fn: () => dialog({
      title: r.locked ? 'Новый пароль комнаты' : 'Пароль для комнаты', ico: 'lock',
      text: 'Остальным придётся ввести его заново. Сообщите пароль тем, кому нужен доступ.',
      field: { label: 'Пароль', type: 'password' }, ok: 'Сохранить',
      onOk: (v, err) => {
        if (v.f1.length < 4) { err('Минимум 4 символа'); return false; }
        net.send({ t: 'room_update', id: r.id, pass: v.f1 });
        saveCfg({ roomPass: { ...(S.cfg.roomPass || {}), [r.id]: v.f1 } });
        toast('Пароль комнаты сохранён', 'ok');
      },
    }) },
  ];
  if (r.locked) items.push({ label: 'Убрать пароль', icon: 'unlock', fn: () => { net.send({ t: 'room_update', id: r.id, pass: '' }); toast('Комната открыта для всех', 'ok'); } });
  items.push('-', { label: 'Удалить комнату', icon: 'trash', danger: true, fn: () => dialog({
    title: `Удалить «${r.name}»?`, ico: 'trash', danger: true, ok: 'Удалить',
    text: 'История чата и файлы этой комнаты удалятся с сервера насовсем.',
    onOk: () => { net.send({ t: 'room_delete', id: r.id }); },
  }) });
  openMenu(anchor, items);
}

async function selectRoom(id) {
  const r = room(id);
  if (!r) return;
  if (!canUse(r)) {
    S.sel = id; renderAll();
    if (!(await askUnlock(r))) return;
  }
  if (S.sel !== id) { cancelEdit(); S.typing.delete(id); }
  S.sel = id;
  saveCfg({ lastRoom: id });
  if (MOBILE) mobileView('chat');
  const c = chat(id);
  if (!c.loaded && !c.loading && canUse(room(id))) loadHistory(id);
  markRead(id);
  renderAll();
  renderFeed('bottom');
  if (!S.test && !MOBILE) $('#msg').focus();
}
function loadHistory(id, before) {
  const c = chat(id);
  if (c.loading) return;
  c.loading = true;
  if (!net.send({ t: 'history', room: id, before: before || undefined })) c.loading = false;
}
function markRead(id) {
  const c = chat(id);
  const last = c.list[c.list.length - 1];
  const ts = Math.max(last?.ts || 0, room(id)?.lastTs || 0);
  S.cfg.lastRead = { ...(S.cfg.lastRead || {}), [id]: ts };
  saveReadSoon();
  if (room(id)?.dm && ts > (S.readSent[id] || 0) && S.focused && !document.hidden && net.send({ t: 'read', room: id, ts })) S.readSent[id] = ts;
  if (S.unread.has(id)) { S.unread.delete(id); renderRooms(); updateUnread(); }
}
function updateUnread() {
  let n = 0;
  for (const v of S.unread.values()) n += v > 0 ? v : 0;
  zv.setUnread(n);
  document.title = n ? `(${n}) Созвон` : 'Созвон';
}

// ---------- голос ----------
async function joinVoice(id, { video = false } = {}) {
  const r = room(id);
  if (!r || S.joining) return;
  if (!canUse(r) && !(await askUnlock(r))) return;
  if (S.voiceRoom === id) return;
  if (S.voiceRoom) leaveVoice(true);
  if (net.state !== 'online') return toast('Нет связи с сервером', 'warn');
  S.joining = true; renderAll();
  const ok = await mic.use('voice');
  if (!ok) toast('Микрофон не найден или запрещён — вас не слышно, но вы слышите остальных. Проверьте «Настройки → Голос и звук».', 'warn', { label: 'Настройки', fn: () => openSettings('voice') }, 8000);
  mic.setMuted(S.muted || S.deaf);
  voice.setDeaf(S.deaf);
  S.voiceRoom = id;
  voice.start(id);
  net.send({ t: 'join_voice', room: id, muted: S.muted, deaf: S.deaf, video });
  S.lastState = '';
  sendState();
  sounds.join();
  S.joining = false;
  zv.inCall?.(true);
  voice.sync(S.users);
  if (r.dm) startCalling(r);
  renderAll();
  if (video) startCam();
}
function leaveVoice(silent) {
  if (!S.voiceRoom) return;
  net.send({ t: 'leave_voice' });
  stopShare(true); closeWatch(); stopCam(true);
  stopCalling();
  zv.inCall?.(false);
  voice.stop();
  S.voiceRoom = null;
  mic.unuse('voice');
  S.speaking.delete(S.me.id);
  if (!silent) sounds.leave();
  renderAll();
  setTimeout(maybeInstallUpdate, 1500);
}
function currentProblem() {
  if (!S.voiceRoom) return null;
  if (mic.problem) return mic.problem;
  return voice.netProblem() ? 'net' : null;
}
function sendState() {
  const st = { muted: S.muted, deaf: S.deaf, problem: currentProblem(), screen: !!S.share, cam: !!S.cam };
  const key = JSON.stringify(st);
  if (key === S.lastState) return;
  if (net.send({ t: 'state', ...st })) S.lastState = key;
}
function setMuted(m) {
  if (S.deaf && !m) return setDeaf(false);
  S.muted = m;
  mic.setMuted(S.muted || S.deaf);
  if (m) sounds.mute(); else sounds.unmute();
  saveCfg({ state: { muted: S.muted, deaf: S.deaf } });
  sendState(); renderAll();
}
function setDeaf(d) {
  S.deaf = d;
  if (!d && S.muted && S.muteByDeaf) { S.muted = false; }
  if (d && !S.muted) { S.muteByDeaf = true; } else if (d) S.muteByDeaf = false;
  voice.setDeaf(d);
  mic.setMuted(S.muted || S.deaf);
  if (d) sounds.deaf(); else sounds.undeaf();
  saveCfg({ state: { muted: S.muted, deaf: S.deaf } });
  sendState(); renderAll();
}
mic.on('speaking', (on) => {
  if (!S.me) return;
  if (S.voiceRoom) net.send({ t: 'speaking', on });
  if (on && S.voiceRoom) S.speaking.add(S.me.id); else S.speaking.delete(S.me.id);
  renderSpeaking();
});
mic.on('problem', () => { sendState(); renderAll(); });
voice.onChange(() => { renderStage(); renderVpanel(); });
setInterval(() => { if (S.voiceRoom) { sendState(); renderVpanel(); } }, 2000);

function applyHotkeys() {
  const k = S.cfg.keys || {};
  zv.hotkeys.set({ ptt: S.cfg.audio.mode === 'ptt' ? k.ptt || null : null, mute: k.mute || null, deaf: k.deaf || null });
}
zv.onHotkey(({ action, down }) => {
  if (action === 'ptt') { mic.setPtt(down); S.pttHeld = down; renderVpanel(); return; }
  if (!down) return;
  if (action === 'mute') setMuted(!S.muted);
  if (action === 'deaf') setDeaf(!S.deaf);
});

// ---------- отрисовка ----------
function renderAll() { renderTitle(); renderRooms(); renderHeader(); renderStage(); renderVpanel(); renderPeople(); renderComposer(); }

function renderTitle() {
  const n = S.users.length;
  const st = {
    online: ['ok', `Сервер подключён · ${n} в сети`],
    connecting: ['warn', 'Подключаюсь к серверу…'],
    reconnecting: ['warn', 'Связь с сервером потеряна, переподключаюсь…'],
    unreachable: ['warn', 'Сервер не отвечает, пробую снова…'],
    badpass: ['bad', 'Код приглашения не подходит'],
    replaced: ['bad', 'Вы подключились из другого окна'],
    blocked: ['bad', 'Слишком много неверных попыток, подождите минуту'],
    offline: ['', 'Нет подключения'],
  }[net.state] || ['', ''];
  const btn = net.state === 'badpass' ? '<button type="button" id="srv-fix">Сменить код</button>'
    : net.state === 'replaced' ? '<button type="button" id="srv-fix">Подключиться здесь</button>' : '';
  $('#srv').innerHTML = `<span class="dot ${st[0]}"></span>${esc(st[1])}${btn}`;
  const fix = $('#srv-fix');
  if (fix) fix.onclick = () => (net.state === 'badpass' ? openSettings('server') : start());
}

function renderRooms() {
  $('#rooms').innerHTML = S.rooms.map((r) => {
    const inVoice = S.users.filter((u) => u.voice === r.id);
    const un = S.unread.get(r.id);
    const cls = ['room', r.id === S.sel && 'sel', inVoice.length && 'live', !canUse(r) && 'nokey', un && 'unread'].filter(Boolean).join(' ');
    const badge = un > 0 ? `<span class="badge">${un > 99 ? '99+' : un}</span>` : un ? '<span class="udot" title="Есть новые сообщения"></span>' : '';
    const vus = inVoice.map((u) => `<div class="vu${S.speaking.has(u.id) ? ' speaking' : ''}${u.problem ? ' problem' : ''}" data-uid="${u.id}" title="${esc(u.problem ? PROBLEM_TEXT[u.problem] : u.name)}">${avatar(u, 22)}<span class="vu-name">${esc(u.name)}</span><span class="st">${statusIcons(u)}</span></div>`).join('');
    return `<div class="${cls}" data-room="${r.id}" tabindex="0" role="button" aria-label="${esc(r.name)}">
      <span class="room-ico">${icon(canUse(r) ? 'speaker' : 'lock', 16)}</span>
      <span class="room-name">${esc(r.name)}</span>
      ${r.locked && canUse(r) ? `<span class="lock" title="Комната с паролем">${icon('lock', 13, 2.2)}</span>` : ''}
      ${badge}
      <span class="room-act">
        ${S.voiceRoom !== r.id ? `<button type="button" class="go" data-join="${r.id}" title="Войти в голос">${icon('phone', 14)}</button>` : ''}
        <button type="button" data-more="${r.id}" title="Настройки комнаты">${icon('dots', 16)}</button>
      </span>
    </div>${vus ? `<div class="in-voice">${vus}</div>` : ''}`;
  }).join('');
  renderDms();
}
function renderDms() {
  const list = [...S.dms].sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0)).map((d) => dmConv(d.id));
  $('#dms').innerHTML = list.length ? list.map((r) => {
    const un = S.unread.get(r.id);
    const cls = ['room', 'dm', r.id === S.sel && 'sel', un && 'unread'].filter(Boolean).join(' ');
    const badge = un > 0 ? `<span class="badge">${un > 99 ? '99+' : un}</span>` : un ? '<span class="udot"></span>' : '';
    return `<div class="${cls}" data-room="${r.id}" tabindex="0" role="button" aria-label="Личный чат: ${esc(r.name)}">
      <span class="dm-av${r.online ? ' on' : ''}">${avatar(r.with, 30)}</span>
      <span class="room-name">${esc(r.name)}<small>${S.voiceRoom === r.id ? 'звонок' : S.users.some((u) => u.id === r.with.id && u.voice === r.id) ? 'звонит вам' : r.online ? 'в сети' : esc(U.fmtSeen(dmById(r.id)?.with.lastSeen).replace('был(а) в сети ', ''))}</small></span>${badge}</div>`;
  }).join('') : `<div class="dm-empty">${MOBILE ? 'Нажмите на значок людей вверху и выберите человека, чтобы написать ему лично' : 'Нажмите на человека в списке справа, чтобы написать ему лично'}</div>`;
}
function openDm(uid) {
  if (uid === S.me.id) return;
  const ex = S.dms.find((d) => d.with.id === uid);
  if (ex) return selectRoom(ex.id);
  S.dmWant = uid;
  net.send({ t: 'dm_open', with: uid });
}

function renderHeader() {
  renderHeader0();
  if (!MOBILE) return;
  const h = $('#chead');
  h.insertAdjacentHTML('afterbegin', `<button type="button" class="m-back" id="m-back" aria-label="Назад">${icon('chevron', 20, 2.2)}</button>`);
  h.insertAdjacentHTML('beforeend', `<button type="button" class="m-ppl" id="m-ppl" aria-label="Кто в сети">${icon('users', 19)}</button>`);
  $('#m-back').onclick = () => mobileView('list');
  $('#m-ppl').onclick = () => document.body.classList.toggle('m-people');
}
function mobileView(v) {
  document.body.classList.toggle('m-chat', v === 'chat');
  document.body.classList.remove('m-people');
  const vp = $('#vpanel');
  (v === 'chat' ? $('#center') : $('.side')).append(vp);
}
function renderHeader0() {
  const r = room(S.sel);
  if (!r) { $('#chead').innerHTML = ''; return; }
  if (r.dm) {
    const inCall = S.voiceRoom === r.id;
    const partnerIn = S.users.some((u) => u.id === r.with.id && u.voice === r.id);
    const sub = inCall ? (partnerIn ? 'идёт звонок' : 'звоним…') : r.online ? 'в сети' : U.fmtSeen(dmById(r.id)?.with.lastSeen);
    $('#chead').innerHTML = `<span class="chead-av">${avatar(r.with, 30)}</span><h1>${esc(r.name)}</h1>
      <span class="sub${r.online ? ' on' : ''}">${esc(sub)}</span>
      ${S.joining ? '' : inCall ? `<button type="button" class="join leave" id="h-call">${icon('hang', 16)}Завершить</button>`
        : `<div class="call-btns"><button type="button" class="join" id="h-call" ${r.online ? '' : 'disabled title="Собеседник не в сети"'}>${icon('phone', 16)}Позвонить</button>
           <button type="button" class="join icon-only" id="h-vcall" ${r.online ? 'title="Видеозвонок"' : 'disabled title="Собеседник не в сети"'}>${icon('video', 17)}</button></div>`}`;
    const hc = $('#h-call'); if (hc) hc.onclick = () => (inCall ? leaveVoice() : joinVoice(r.id));
    const hv = $('#h-vcall'); if (hv) hv.onclick = () => joinVoice(r.id, { video: true });
    return;
  }
  const n = S.users.filter((u) => u.voice === r.id).length;
  let btn;
  if (!canUse(r)) btn = `<button type="button" class="join" id="h-unlock">${icon('unlock', 16)}Ввести пароль</button>`;
  else if (S.voiceRoom === r.id) btn = `<button type="button" class="join leave" id="h-voice">${icon('x', 16)}Выйти из голоса</button>`;
  else btn = `<button type="button" class="join" id="h-voice">${icon('phone', 16)}${S.voiceRoom ? 'Перейти сюда' : 'Войти в голос'}</button>`;
  $('#chead').innerHTML = `<span class="chead-ico">${icon(r.locked ? 'lock' : 'speaker', 18)}</span><h1>${esc(r.name)}</h1>
    <span class="sub">${n ? `${n} ${U.plural(n, 'человек', 'человека', 'человек')} в голосе` : 'Голос и чат'}</span>${S.joining ? '' : btn}`;
  const hv = $('#h-voice');
  if (hv) hv.onclick = () => (S.voiceRoom === r.id ? leaveVoice() : joinVoice(r.id));
  const hu = $('#h-unlock');
  if (hu) hu.onclick = () => selectRoom(r.id);
}

function peerLine(u) {
  if (u.id === S.me.id) {
    if (S.deaf) return ['звук выключен', ''];
    if (S.muted) return ['микрофон выключен', ''];
    return [S.cfg.audio.mode === 'ptt' ? 'нажми и говори' : 'голосом', ''];
  }
  if (S.voiceRoom !== u.voice) return [u.deaf ? 'звук выключен' : '', ''];
  const p = voice.peers.get(u.id);
  if (!p || p.state === 'new' || p.state === 'connecting') return ['подключение…', ''];
  if (p.state === 'failed' || p.state === 'disconnected') return ['нет связи', 'w'];
  if (p.state !== 'connected') return ['', ''];
  const parts = [];
  if (p.rtt != null) parts.push(`${p.rtt} мс`);
  parts.push(p.relay ? 'через сервер' : 'напрямую');
  if (p.lossPct >= 5) return [`потери ${p.lossPct}% · ${parts.join(' · ')}`, 'w'];
  return [parts.join(' · '), ''];
}
function renderStage() {
  if (S.watch) {
    const w = user(S.watch);
    if (!w || !w.screen || w.voice !== S.voiceRoom) { closeWatch(); if (w) toast(`${w.name} закончил трансляцию`); }
  }
  const r = room(S.sel);
  const list = r && canUse(r) ? S.users.filter((u) => u.voice === r.id) : [];
  const st = $('#stage');
  if (!list.length) { st.hidden = true; st.innerHTML = ''; return; }
  st.hidden = false;
  list.sort((a, b) => (a.id === S.me.id ? -1 : b.id === S.me.id ? 1 : a.name.localeCompare(b.name, 'ru')));
  st.innerHTML = `<div class="tiles">${list.map((u) => {
    const me = u.id === S.me.id;
    const [q, qc] = peerLine(u);
    const vol = voice.userVol[u.id];
    const volTxt = vol?.mute ? 'заглушён' : vol?.vol != null && vol.vol !== 1 ? `${Math.round(vol.vol * 100)}%` : '';
    const cam = u.cam && S.voiceRoom === r.id && (me ? !!S.cam : true);
    return `<div class="tile${me ? '' : ' other'}${cam ? ' has-cam' : ''}${S.speaking.has(u.id) ? ' speaking' : ''}${u.problem ? ' problem' : ''}" data-uid="${u.id}" ${me ? '' : `data-tile="${u.id}" tabindex="0" role="button" title="Громкость ${esc(u.name)}"`}>
      ${volTxt ? `<span class="tile-vol">${volTxt}</span>` : ''}
      ${statusIcons(u) ? `<span class="tile-st">${statusIcons(u)}</span>` : ''}
      ${cam ? `<div class="tile-cam" data-cam="${u.id}"></div><button type="button" class="cam-fs" data-camfs="${u.id}" title="Во весь экран">${icon('expand', 14)}</button>` : avatar(u, 54)}
      <span class="tile-name">${esc(u.name)}${me ? ' (вы)' : ''}</span>
      ${u.problem ? `<span class="tile-alert">${icon('warn', 12, 2.2)}${PROBLEM_TEXT[u.problem]}</span>` : `<span class="tile-q ${qc}">${esc(q)}</span>`}
      ${u.screen ? `<span class="tile-live">${icon('screen', 11, 2.4)}В эфире</span>` : ''}
      ${u.screen && !me ? (S.voiceRoom === r.id
        ? `<button type="button" class="btn small watch${S.watch === u.id ? ' on' : ''}" data-watch="${u.id}">${icon('eye', 14)}${S.watch === u.id ? 'Смотрите' : 'Смотреть'}</button>`
        : '<span class="tile-q">зайдите в голос, чтобы смотреть</span>') : ''}
    </div>`;
  }).join('')}</div>`;
  placeCams(st);
}
// видео не пересоздаём при каждой перерисовке: переносим готовые элементы в новые плитки
function camEl(id) {
  let v = S.camEls.get(id);
  const stream = id === S.me.id ? S.cam : voice.camStream(id);
  if (!stream) return null;
  if (!v) {
    v = document.createElement('video');
    v.autoplay = true; v.muted = true; v.playsInline = true;
    if (id === S.me.id) v.className = 'mirror';
    S.camEls.set(id, v);
  }
  if (v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
  return v;
}
function placeCams(st) {
  const seen = new Set();
  for (const box of st.querySelectorAll('[data-cam]')) {
    const v = camEl(box.dataset.cam);
    if (v) { box.append(v); seen.add(box.dataset.cam); if (v.paused) v.play().catch(() => {}); }
  }
  for (const [id, v] of S.camEls) if (!seen.has(id)) { v.srcObject = null; S.camEls.delete(id); }
}
async function startCam() {
  if (!S.voiceRoom || S.cam || S.camStarting) return;
  S.camStarting = true;
  const want = S.cfg.audio.camId;
  const v = { width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30, max: 30 } };
  let stream = null;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: want && want !== 'default' ? { ...v, deviceId: { exact: want } } : v }); }
  catch { try { stream = await navigator.mediaDevices.getUserMedia({ video: v }); } catch (e) { console.warn('cam', e); } }
  S.camStarting = false;
  if (!stream) { toast('Камера не найдена или занята другой программой', 'warn', { label: 'Настройки', fn: () => openSettings('voice') }); return; }
  if (!S.voiceRoom) { stream.getTracks().forEach((t) => t.stop()); return; }
  const track = stream.getVideoTracks()[0];
  track.contentHint = 'motion';
  track.onended = () => stopCam();
  S.cam = stream;
  voice.setCam(track);
  sendState(); renderAll();
}
function stopCam(silent) {
  if (!S.cam) return;
  S.cam.getTracks().forEach((t) => t.stop());
  S.cam = null;
  voice.setCam(null);
  sendState();
  if (!silent) renderAll();
}

function pingBars(rtt) {
  const lv = rtt == null ? 3 : rtt < 80 ? 3 : rtt < 180 ? 2 : 1;
  return `<span class="ping">${[4, 8, 12].map((h, i) => `<i style="height:${h}px" class="${i < lv ? 'on' : ''}"></i>`).join('')}</span>`;
}
function renderVpanel() {
  if (!S.me) return;
  let vc = '';
  if (S.voiceRoom || S.joining) {
    const r = room(S.voiceRoom);
    const peers = [...voice.peers.values()];
    const connected = peers.filter((p) => p.state === 'connected').length;
    let label = r?.dm ? 'Идёт звонок' : 'Голос подключён', wait = false;
    if (S.joining || (peers.length && !connected && !voice.netProblem())) { label = 'Подключение…'; wait = true; }
    else if (voice.netProblem()) { label = 'Нет связи с участниками'; wait = true; }
    const rtt = voice.avgRtt();
    const sub = [r?.name, !peers.length && !S.joining ? 'вы одни' : rtt != null ? `${rtt} мс` : ''].filter(Boolean).join(' · ');
    vc = `<div class="vconn${wait ? ' wait' : ''}"><div><b>${pingBars(wait ? 0 : rtt)}${label}</b><small>${esc(sub)}</small></div>
      <button type="button" class="tog cam${S.cam ? ' on' : ''}" id="v-cam" title="${S.cam ? 'Выключить камеру' : 'Включить камеру'}">${icon(S.cam ? 'video' : 'videoOff', 18)}</button>
      ${MOBILE ? '' : `<button type="button" class="tog share${S.share ? ' on' : ''}" id="v-share" title="${S.share ? 'Остановить трансляцию' : 'Показать экран'}">${icon(S.share ? 'screenOff' : 'screen', 18)}</button>`}
      <button type="button" class="hang" id="v-hang" title="Выйти из голоса">${icon('hang', 18, 2.2)}</button></div>
      ${S.share ? `<div class="live-line"><i></i>Вы показываете экран · ${voice.watchers() ? `смотрят: ${voice.watchers()}` : 'пока никто не смотрит'}</div>` : ''}`;
  }
  const k = (S.cfg.keys || {}).ptt;
  let line = 'Микрофон вкл.', lc = '';
  if (S.deaf) { line = 'Звук выкл.'; lc = 'r'; }
  else if (S.muted) { line = 'Микрофон выкл.'; lc = 'r'; }
  else if (S.voiceRoom && mic.problem) { line = PROBLEM_TEXT[mic.problem]; lc = 'w'; }
  else if (S.cfg.audio.mode === 'ptt') { line = k ? `Нажми и говори: ${k.name}` : 'Назначьте клавишу в настройках'; lc = k ? '' : 'w'; }
  const pttOn = S.cfg.audio.mode === 'ptt' && S.pttHeld && !S.muted && !S.deaf;
  $('#vpanel').innerHTML = `${vc}<div class="me${S.speaking.has(S.me.id) ? ' speaking' : ''}" data-uid="${S.me.id}">
    ${avatar(S.me, 36)}
    <div class="me-name"><b>${esc(S.me.name)}</b><small class="${lc}" title="${esc(line)}">${esc(line)}</small></div>
    <button type="button" class="tog${S.muted || S.deaf ? ' off' : pttOn ? ' ptt-on' : ''}" id="v-mute" title="${S.muted ? 'Включить микрофон' : 'Выключить микрофон'}">${icon(S.muted || S.deaf ? 'micOff' : 'mic', 18)}</button>
    <button type="button" class="tog${S.deaf ? ' off' : ''}" id="v-deaf" title="${S.deaf ? 'Включить звук' : 'Выключить звук'}">${icon(S.deaf ? 'headOff' : 'head', 18)}</button>
    <button type="button" class="tog" id="v-set" title="Настройки">${icon('gear', 18)}</button>
  </div>`;
  $('#v-mute').onclick = () => setMuted(!S.muted);
  $('#v-deaf').onclick = () => setDeaf(!S.deaf);
  $('#v-set').onclick = () => openSettings('voice');
  const h = $('#v-hang'); if (h) h.onclick = () => leaveVoice();
  const sh = $('#v-share'); if (sh) sh.onclick = () => (S.share ? stopShare() : openSharePicker());
  const vc2 = $('#v-cam'); if (vc2) vc2.onclick = () => (S.cam ? stopCam() : startCam());
}

function renderPeople() {
  const list = [...S.users].sort((a, b) => (!!b.voice - !!a.voice) || a.name.localeCompare(b.name, 'ru'));
  $('#people').innerHTML = `<span class="eyebrow">В сети — ${list.length}</span>` + list.map((u) => {
    let line = 'в сети', c = '';
    if (u.problem && u.voice) { line = PROBLEM_TEXT[u.problem].toLowerCase(); c = 'w'; }
    else if (u.voice && u.voice.startsWith('dm_')) line = 'в личном звонке';
    else if (u.voice) { const r = room(u.voice); line = `в голосе · ${r ? r.name : ''}`; }
    const me = u.id === S.me.id;
    return `<div class="person${me ? '' : ' can-dm'}" data-uid="${u.id}" ${me ? '' : `data-dm="${u.id}" title="Написать ${esc(u.name)} лично"`}>${avatar(u, 32)}<div><span class="pn">${esc(u.name)}${me ? ' (вы)' : ''}</span><small class="${c}">${esc(line)}</small></div>
      ${me ? '' : `<span class="dm-go">${icon('chat', 15)}</span>`}</div>`;
  }).join('');
}

function renderSpeaking() {
  for (const el of document.querySelectorAll('[data-uid]')) {
    const on = S.speaking.has(el.dataset.uid);
    el.classList.toggle('speaking', on);
  }
}

function renderComposer() {
  const r = room(S.sel);
  const ok = r && canUse(r);
  $('#composer').hidden = !ok;
  $('#msg').placeholder = MOBILE ? (r ? 'Сообщение' : '') : r ? (r.dm ? `Написать ${r.name} — Enter отправить, Shift+Enter новая строка` : `Написать в «${r.name}» — Enter отправить, Shift+Enter новая строка`) : '';
}

// ---------- лента ----------
function fileHtml(f) {
  if (f.expired) return `<div class="file gone"><span class="file-ico">${icon('file', 18)}</span><div class="file-n"><b>${esc(f.name)}</b><small>Файл удалён с сервера — хранился 30 дней</small></div></div>`;
  const kind = U.fileKind(f.mime, f.name);
  if (kind === 'image') {
    const w = f.w || 320, h = f.h || 240;
    const dw = Math.round(Math.min(380, w, (300 * w) / h));
    return `<button type="button" class="photo" data-img="${f.id}" data-name="${esc(f.name)}" style="width:${dw}px;aspect-ratio:${w}/${h}" title="${esc(f.name)}"><img src="${fileUrl(f.id)}" alt="${esc(f.name)}" loading="lazy" draggable="false"></button>`;
  }
  if (kind === 'video') return `<video class="vid" src="${fileUrl(f.id)}" controls preload="metadata"></video>`;
  const dl = `<button type="button" class="icon-btn" data-dl="${f.id}" data-name="${esc(f.name)}" title="Скачать">${icon('download', 16)}</button>`;
  return `<div class="file"><span class="file-ico">${esc(U.ext(f.name))}</span><div class="file-n"><b title="${esc(f.name)}">${esc(f.name)}</b><small>${U.fmtSize(f.size)}</small>
    ${kind === 'audio' ? `<audio src="${fileUrl(f.id)}" controls preload="none"></audio>` : ''}</div>${dl}</div>`;
}
function msgHtml(m, prev) {
  const cont = prev && prev.author.id === m.author.id && m.ts - prev.ts < 7 * 60e3 && U.dayKey(prev.ts) === U.dayKey(m.ts);
  const mine = m.author.id === S.me.id;
  const files = m.voice && m.files?.length === 1 && !m.files[0].expired ? voiceHtml(m) : (m.files || []).map(fileHtml).join('');
  const r = room(m.room);
  // статус в личке: ✓ отправлено, ✓✓ доставлено, оранжевые ✓✓ прочитано
  let tick = '';
  if (r?.dm && mine) {
    const d = dmById(m.room) || {};
    const st = m.ts <= (d.otherRead || 0) ? 'read' : m.ts <= (d.otherDelivered || 0) ? 'got' : 'sent';
    tick = `<span class="tick ${st}" title="${{ read: 'Прочитано', got: 'Доставлено', sent: 'Отправлено' }[st]}">${st === 'sent' ? '✓' : '✓✓'}</span>`;
  }
  const rp = m.reply ? `<button type="button" class="reply-q" data-jump="${m.reply.id}" style="--c:${esc(m.reply.author.color)}"><b>${esc(m.reply.author.name)}</b><span>${esc(U.plain(m.reply.text) || { voice: 'Голосовое сообщение', photo: 'Фото', video: 'Видео', file: m.reply.fname || 'Файл' }[m.reply.kind] || 'Сообщение')}</span></button>` : '';
  const fw = m.fwd ? `<div class="fwd">${icon('send', 12, 2.4)}Переслано от <b style="color:${esc(m.fwd.color)}">${esc(m.fwd.name)}</b></div>` : '';
  const rs = Object.entries(m.reactions || {}).filter(([, l]) => l.length);
  const reacts = rs.length ? `<div class="reacts">${rs.map(([e, l]) => `<button type="button" class="react${l.includes(S.me.id) ? ' mine' : ''}" data-react="${e}" title="${esc(l.map((id) => user(id)?.name || (id === m.author.id ? m.author.name : '…')).join(', '))}">${e}<b>${l.length}</b></button>`).join('')}</div>` : '';
  const cont2 = cont && !m.reply && !m.fwd;
  return `<div class="msg${cont2 ? ' cont' : ''}${S.editing === m.id ? ' editing' : ''}${S.replyTo?.id === m.id ? ' replying' : ''}" data-id="${m.id}">
    ${cont2 ? `<span class="msg-time">${U.fmtTime(m.ts)}</span>` : avatar(m.author, 36)}
    <div class="msg-body">
      ${cont2 ? '' : `<div class="mh"><b>${esc(m.author.name)}</b><time title="${new Date(m.ts).toLocaleString('ru-RU')}">${U.fmtTime(m.ts)}</time></div>`}
      ${fw}${rp}
      ${m.text ? `<div class="mt">${U.fmt(m.text)}${m.edited ? ' <span class="edited">(изменено)</span>' : ''}</div>` : ''}
      ${files ? `<div class="atts">${files}</div>` : ''}
      ${reacts}
    </div>
    ${tick}
    <div class="actions">
      <button type="button" data-act="react" title="Реакция">${icon('smile', 15)}</button>
      <button type="button" data-act="reply" title="Ответить">${icon('reply', 15)}</button>
      <button type="button" data-act="more" title="Ещё">${icon('dots', 15)}</button>
    </div>
  </div>`;
}
function feedHtml(id) {
  const r = room(id);
  const c = chat(id);
  let html = '';
  if (c.more) html += `<button type="button" class="feed-more" id="more">Загрузить ранние сообщения</button>`;
  else if (c.loaded && r?.dm) html += `<div class="feed-top"><b>${esc(r.name)}</b>Начало вашей личной переписки. Её видите только вы двое — можно слать файлы, фото и голосовые.</div>`;
  else if (c.loaded) html += `<div class="feed-top"><b>${esc(r?.name || '')}</b>Здесь начинается история комнаты. Пишите, кидайте фото и файлы до ${Math.round(S.maxFile / 1048576)} МБ.</div>`;
  let prev = null;
  const hid = hiddenSet(id);
  for (const m of c.list) {
    if (hid.has(m.id)) continue;
    if (!prev || U.dayKey(prev.ts) !== U.dayKey(m.ts)) { html += `<div class="day">${U.fmtDay(m.ts)}</div>`; prev = null; }
    html += msgHtml(m, prev);
    prev = m;
  }
  return html;
}
function renderFeed(keep = 'auto') {
  const el = $('#feed');
  const r = room(S.sel);
  if (!r) { el.innerHTML = ''; return; }
  if (!canUse(r)) {
    el.innerHTML = `<div class="empty"><span class="big-ico">${icon('lock', 26)}</span><b>Комната закрыта паролем</b><span>Введите пароль, чтобы видеть чат и заходить в голос.</span><button type="button" class="btn primary" id="unlock-here">Ввести пароль</button></div>`;
    $('#unlock-here').onclick = () => selectRoom(r.id);
    $('#jump').hidden = true;
    return;
  }
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  const prevH = el.scrollHeight, prevTop = el.scrollTop;
  el.innerHTML = feedHtml(S.sel);
  if (keep === 'bottom' || (keep === 'auto' && atBottom)) el.scrollTop = el.scrollHeight;
  else if (keep === 'prepend') el.scrollTop = el.scrollHeight - prevH + prevTop;
  else el.scrollTop = prevTop;
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) $('#jump').hidden = true;
}
function appendMsg(m) {
  const el = $('#feed');
  const c = chat(m.room);
  const prev = c.list[c.list.length - 2];
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  if (!prev || U.dayKey(prev.ts) !== U.dayKey(m.ts)) el.insertAdjacentHTML('beforeend', `<div class="day">${U.fmtDay(m.ts)}</div>`);
  el.insertAdjacentHTML('beforeend', msgHtml(m, prev && U.dayKey(prev.ts) === U.dayKey(m.ts) ? prev : null));
  if (atBottom || m.author.id === S.me.id) el.scrollTop = el.scrollHeight;
  else { const j = $('#jump'); j.hidden = false; j.innerHTML = `${icon('arrowDown', 14)}Новые сообщения`; }
}

function renderTyping() {
  const now = Date.now();
  const t = S.typing.get(S.sel);
  const names = [];
  if (t) for (const [id, until] of t) { if (until > now) { const u = user(id); if (u) names.push(u.name); } else t.delete(id); }
  let txt = '';
  if (names.length === 1) txt = `${names[0]} печатает…`;
  else if (names.length === 2) txt = `${names[0]} и ${names[1]} печатают…`;
  else if (names.length > 2) txt = 'Несколько человек печатают…';
  $('#typing').innerHTML = txt ? `<i></i><i></i><i></i>${esc(txt)}` : '';
}
setInterval(renderTyping, 1000);

// ---------- отправка и файлы ----------
function autosize() { const t = $('#msg'); t.style.height = '38px'; t.style.height = `${Math.min(220, t.scrollHeight)}px`; }
let typingSent = 0;
function onInput() {
  autosize();
  if (Date.now() - typingSent > 3000 && $('#msg').value.trim() && !S.editing) { typingSent = Date.now(); net.send({ t: 'typing', room: S.sel }); }
}
async function addFiles(list) {
  for (const file of list) {
    if (!file.size) { toast(`«${file.name}» пустой или это папка`, 'warn'); continue; }
    if (file.size > S.maxFile) { toast(`«${file.name}» больше ${Math.round(S.maxFile / 1048576)} МБ`, 'warn'); continue; }
    if (S.pending.length >= 10) { toast('Не больше 10 файлов в одном сообщении', 'warn'); break; }
    const it = { key: U.uid(), file, name: file.name || 'вставка.png', size: file.size, mime: file.type || 'application/octet-stream', progress: 0 };
    if (/^image\/(png|jpeg|gif|webp|avif)$/.test(it.mime)) {
      it.thumb = URL.createObjectURL(file);
      try { const bm = await createImageBitmap(file); it.w = bm.width; it.h = bm.height; bm.close(); } catch { /* не картинка */ }
    }
    S.pending.push(it);
  }
  renderTray();
}
function dropPending(key) {
  const i = S.pending.findIndex((x) => x.key === key);
  if (i < 0) return;
  const [it] = S.pending.splice(i, 1);
  it.xhr?.abort();
  if (it.thumb) URL.revokeObjectURL(it.thumb);
  renderTray();
}
function renderTray() {
  const tr = $('#tray');
  tr.hidden = !S.pending.length;
  tr.innerHTML = S.pending.map((it) => `<div class="pend" title="${esc(it.name)} · ${U.fmtSize(it.size)}">
    ${it.thumb ? `<img src="${it.thumb}" alt="">` : `<span class="pext">${esc(U.ext(it.name))}</span>`}
    <button type="button" class="x" data-rm="${it.key}" title="Убрать">${icon('x', 11, 3)}</button>
    <small>${esc(it.name)}</small>
    ${S.sending ? `<div class="bar"><i style="width:${Math.round((it.done ? 1 : it.progress) * 100)}%"></i></div>` : ''}
  </div>`).join('');
  const s = $('#send');
  s.classList.toggle('busy', S.sending);
  s.innerHTML = S.sending ? `<span class="spin">${icon('refresh', 18)}</span>` : icon('send', 18, 2.4);
}
function upload(it) {
  return new Promise((resolve, reject) => {
    const x = new XMLHttpRequest();
    it.xhr = x;
    const q = new URLSearchParams({ name: it.name });
    if (it.w && it.h) { q.set('w', it.w); q.set('h', it.h); }
    x.open('POST', `${net.base}/api/upload?${q}`);
    x.setRequestHeader('x-zv-key', S.filesKey);
    x.setRequestHeader('content-type', it.mime);
    x.upload.onprogress = (e) => { if (e.lengthComputable) { it.progress = e.loaded / e.total; renderTray(); } };
    x.onload = () => {
      if (x.status === 200) return resolve(JSON.parse(x.responseText));
      let msg = 'Сервер не принял файл';
      try { msg = JSON.parse(x.responseText).error || msg; } catch { /* */ }
      reject(new Error(msg));
    };
    x.onerror = () => reject(new Error('Нет связи с сервером'));
    x.onabort = () => reject(new Error('abort'));
    x.send(it.file);
  });
}
async function send() {
  if (S.rec) return stopRec(true);
  const ta = $('#msg');
  const text = ta.value.trim();
  if (S.sending) return;
  if (S.editing) {
    const c = chat(S.sel); const m = c.list.find((x) => x.id === S.editing);
    if (m && text !== m.text) net.send({ t: 'edit', room: S.sel, id: S.editing, text });
    cancelEdit();
    return;
  }
  if (!text && !S.pending.length) return;
  if (net.state !== 'online') return toast('Нет связи с сервером — сообщение не отправлено', 'warn');
  const roomId = S.sel;
  if (S.pending.length) {
    S.sending = true; renderTray();
    const ids = [];
    for (const it of [...S.pending]) {
      if (it.done) { ids.push(it.done.id); continue; }
      try { it.done = await upload(it); ids.push(it.done.id); renderTray(); }
      catch (e) {
        S.sending = false; renderTray();
        if (e.message !== 'abort') toast(`${it.name}: ${e.message}`, 'warn');
        return;
      }
    }
    for (const it of S.pending) if (it.thumb) URL.revokeObjectURL(it.thumb);
    S.pending = []; S.sending = false;
    net.send({ t: 'msg', room: roomId, text, files: ids, reply: S.replyTo?.id });
  } else {
    net.send({ t: 'msg', room: roomId, text, reply: S.replyTo?.id });
  }
  ta.value = ''; autosize(); renderTray();
  if (S.replyTo) cancelReply();
  typingSent = 0;
}
function startEdit(id) {
  const m = chat(S.sel).list.find((x) => x.id === id);
  if (!m || m.author.id !== S.me.id || !m.text) return;
  S.editing = id;
  const ta = $('#msg'); ta.value = m.text; autosize(); ta.focus();
  ta.setSelectionRange(ta.value.length, ta.value.length);
  const bar = $('#edit-bar');
  bar.hidden = false;
  bar.innerHTML = `${icon('edit', 14)}Редактирование сообщения · Enter — сохранить <button type="button" id="edit-cancel">Esc — отмена</button>`;
  $('#edit-cancel').onclick = cancelEdit;
  renderFeed('keep');
}
function cancelEdit() {
  if (!S.editing) return;
  S.editing = null;
  $('#edit-bar').hidden = true;
  $('#msg').value = ''; autosize();
  renderFeed('keep');
}

// ---------- ответ, пересылка, реакции, меню сообщения ----------
function findMsg(id) { return chat(S.sel).list.find((x) => x.id === id); }
function startReply(id) {
  const m = findMsg(id); if (!m) return;
  if (S.editing) cancelEdit();
  S.replyTo = m;
  const bar = $('#edit-bar');
  bar.hidden = false;
  bar.innerHTML = `${icon('reply', 14)}<span class="rb-t">Ответ <b>${esc(m.author.name)}</b>: ${esc(U.plain(m.text) || (m.voice ? 'голосовое' : m.files?.[0]?.name || ''))}</span><button type="button" id="reply-x">Esc — отмена</button>`;
  $('#reply-x').onclick = cancelReply;
  $('#msg').focus();
  renderFeed('keep');
}
function cancelReply() {
  if (!S.replyTo) return;
  S.replyTo = null;
  if (!S.editing) $('#edit-bar').hidden = true;
  renderFeed('keep');
}
function jumpTo(id) {
  const el = $(`#feed .msg[data-id="${CSS.escape(id)}"]`);
  if (!el) { toast('Сообщение выше — загрузите ранние сообщения', 'info'); return; }
  el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
}
function reactMenu(anchor, id) {
  openMenu(anchor, `<div class="react-pick">${REACTS.map((e) => `<button type="button" data-e="${e}">${e}</button>`).join('')}</div>`, { pop: true });
  $('#menu').onclick = (e) => { const b = e.target.closest('[data-e]'); if (!b) return; closeMenu(); net.send({ t: 'react', room: S.sel, id, emoji: b.dataset.e }); };
}
function msgMenu(anchor, id) {
  const m = findMsg(id); if (!m) return;
  const mine = m.author.id === S.me.id;
  const items = [
    { label: 'Ответить', icon: 'reply', fn: () => startReply(id) },
    { label: 'Переслать', icon: 'send', fn: () => forwardDialog(m) },
  ];
  if (m.text) items.push({ label: 'Копировать текст', icon: 'copy', fn: () => { zv.copy(m.text); toast('Текст скопирован', 'ok'); } });
  if (mine && m.text) items.push({ label: 'Изменить', icon: 'edit', fn: () => startEdit(id) });
  items.push('-', { label: 'Удалить', icon: 'trash', danger: true, fn: () => delDialog(id) });
  openMenu(anchor, items, { head: `<div class="react-pick in-menu">${REACTS.slice(0, 7).map((e) => `<button type="button" data-e="${e}">${e}</button>`).join('')}</div>` });
  const menu = $('#menu'); const prev = menu.onclick;
  menu.onclick = (e) => {
    const b = e.target.closest('[data-e]');
    if (b) { closeMenu(); net.send({ t: 'react', room: S.sel, id, emoji: b.dataset.e }); return; }
    prev?.(e);
  };
}
function forwardDialog(m) {
  const fromRoom = S.sel;
  const targets = [
    ...S.rooms.filter(canUse).map((r) => ({ key: r.id, room: r.id, name: r.name, ico: icon('speaker', 16) })),
    ...S.dms.map((d) => dmConv(d.id)).map((r) => ({ key: r.id, room: r.id, name: r.name, ico: avatar(r.with, 24) })),
    ...S.users.filter((u) => u.id !== S.me.id && !S.dms.some((d) => d.with.id === u.id)).map((u) => ({ key: 'u:' + u.id, uid: u.id, name: u.name, ico: avatar(u, 24) })),
  ];
  openModal(`<div class="dlg fwd-dlg" role="dialog" aria-label="Переслать">
    <h3>Переслать сообщение</h3>
    <input class="txt" id="fw-q" placeholder="Поиск" autofocus>
    <div class="fw-list" id="fw-list">${targets.map((t) => `<button type="button" data-k="${esc(t.key)}">${t.ico}<span>${esc(t.name)}</span></button>`).join('')}</div>
    <div class="dlg-btns"><button type="button" class="btn" id="fw-x">Отмена</button></div></div>`);
  $('#fw-x').onclick = closeModal;
  $('#fw-q').oninput = (e) => { const q = e.target.value.toLowerCase(); for (const b of $('#fw-list').children) b.hidden = !b.textContent.toLowerCase().includes(q); };
  $('#fw-list').onclick = async (e) => {
    const b = e.target.closest('[data-k]'); if (!b) return;
    const t = targets.find((x) => x.key === b.dataset.k);
    closeModal();
    let to = t.room;
    if (!to) to = await ensureDm(t.uid);
    if (!to) return toast('Не удалось открыть чат', 'warn');
    net.send({ t: 'msg', room: to, fwd: { room: fromRoom, id: m.id } });
    toast(`Переслано: ${t.name}`, 'ok', { label: 'Открыть', fn: () => selectRoom(to) });
  };
}
function ensureDm(uid) {
  const ex = S.dms.find((d) => d.with.id === uid);
  if (ex) return Promise.resolve(ex.id);
  return new Promise((res) => {
    const off = net.on('dms', (m) => { const d = (m.dms || []).find((x) => x.with.id === uid); if (d) { off?.(); res(d.id); } });
    net.send({ t: 'dm_open', with: uid });
    setTimeout(() => { off?.(); res(S.dms.find((d) => d.with.id === uid)?.id || null); }, 4000);
  });
}
function wrapSel(ta, mark) {
  const a = ta.selectionStart, b = ta.selectionEnd, v = ta.value;
  if (mark === '> ') {
    const ls = v.lastIndexOf('\n', a - 1) + 1;
    const sel = v.slice(ls, b).split('\n').map((l) => (l.startsWith('>') ? l.replace(/^>\s?/, '') : '> ' + l)).join('\n');
    ta.value = v.slice(0, ls) + sel + v.slice(b);
    ta.setSelectionRange(ls, ls + sel.length);
  } else {
    const inner = v.slice(a, b);
    ta.value = v.slice(0, a) + mark + inner + mark + v.slice(b);
    ta.setSelectionRange(a + mark.length, b + mark.length);
  }
  autosize();
}

// ---------- личные звонки ----------
function startCalling(r) {
  if (S.users.some((u) => u.id === r.with.id && u.voice === r.id)) return; // принимаем звонок, а не звоним
  S.calling = { room: r.id, answered: false };
  sounds.ringback(true);
  S.calling.timer = setTimeout(() => {
    if (S.calling?.room === r.id) { leaveVoice(true); sounds.leave(); toast(`${r.name} не отвечает`, 'warn'); }
  }, 45000);
}
function stopCalling() {
  if (!S.calling) return;
  clearTimeout(S.calling.timer);
  sounds.ringback(false);
  S.calling = null;
}
function showRing(m) {
  if (S.voiceRoom === m.room) return;
  hideRing();
  S.ring = { room: m.room, from: m.from };
  sounds.ringtone(true);
  zv.ring?.(m.from.name, m.video);
  zv.showWindow(); zv.attention();
  const el = document.createElement('div');
  el.className = 'ring'; el.id = 'ring';
  el.innerHTML = `<div class="ring-card" role="alertdialog" aria-label="Входящий звонок">
    <div class="ring-av">${avatar(m.from, 84)}</div>
    <b>${esc(m.from.name)}</b><span>${m.video ? 'видеозвонок' : 'звонит вам'}${S.voiceRoom ? ' · текущий разговор завершится' : ''}</span>
    <div class="ring-btns">
      <button type="button" class="ring-no" id="ring-no" title="Отклонить">${icon('hang', 24, 2.2)}</button>
      <button type="button" class="ring-yes" id="ring-yes" title="Принять без видео">${icon('phone', 24, 2.2)}</button>
      <button type="button" class="ring-yes" id="ring-vid" title="Принять с видео">${icon('video', 24, 2.2)}</button>
    </div></div>`;
  document.body.append(el);
  const accept = async (video) => {
    const room2 = m.room; hideRing();
    if (!dmById(room2)) await ensureDm(m.from.id);
    await selectRoom(room2);
    joinVoice(room2, { video });
  };
  $('#ring-yes').onclick = () => accept(false);
  $('#ring-vid').onclick = () => accept(true);
  $('#ring-no').onclick = () => { net.send({ t: 'ring_end', room: m.room, reason: 'decline' }); hideRing(); };
  if ((S.cfg.app || {}).notify !== false && !S.focused) {
    try { const n = new Notification(`${m.from.name} звонит`, { body: 'Личный звонок в Созвоне', silent: true, icon: 'img/icon.png' }); n.onclick = () => zv.showWindow(); } catch { /* */ }
  }
  S.ring.timer = setTimeout(() => { if (S.ring?.room === m.room) { hideRing(); missedCall(m.room, m.from); } }, 50000);
}
function hideRing() {
  if (!S.ring) return;
  clearTimeout(S.ring.timer);
  sounds.ringtone(false);
  S.ring = null;
  zv.ringEnd?.();
  $('#ring')?.remove();
}
function missedCall(roomId, from) {
  toast(`Пропущенный звонок от ${from?.name || 'собеседника'}`, 'warn', { label: 'Перезвонить', fn: async () => { await selectRoom(roomId); joinVoice(roomId); } }, 12000);
}

// ---------- удаление: у себя или у всех ----------
function delDialog(id) {
  const r = room(S.sel);
  const m = chat(S.sel).list.find((x) => x.id === id);
  if (!m || !r) return;
  const forAll = m.author.id === S.me.id || r.dm;
  openModal(`<div class="dlg" role="dialog" aria-label="Удалить сообщение">
    <span class="dlg-ico danger">${icon('trash', 22)}</span>
    <h3>Удалить сообщение?</h3>
    <p>${forAll ? (r.dm && m.author.id !== S.me.id ? `«У всех» — сообщение ${esc(m.author.name)} исчезнет и у вас, и у него.` : '«У всех» — исчезнет у всех, файлы удалятся с сервера.') + ' «У себя» — только скроется у вас.' : 'Сообщение скроется только у вас — удалить у всех может только автор.'}</p>
    <div class="dlg-btns"><button type="button" class="btn" id="dd-cancel">Отмена</button>
      <button type="button" class="btn" id="dd-me">У себя</button>
      ${forAll ? '<button type="button" class="btn danger" id="dd-all">У всех</button>' : ''}</div></div>`);
  $('#dd-cancel').onclick = closeModal;
  $('#dd-me').onclick = () => {
    const h = { ...(S.cfg.hidden || {}) };
    h[S.sel] = [...(h[S.sel] || []), id].slice(-500);
    saveCfg({ hidden: h });
    closeModal(); renderFeed('keep');
  };
  const all = $('#dd-all'); if (all) all.onclick = () => { net.send({ t: 'del', room: S.sel, id }); closeModal(); };
}

// ---------- голосовые сообщения ----------
const fmtDur = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
function voiceHtml(m) {
  const f = m.files[0];
  const wave = m.voice.wave?.length ? m.voice.wave : Array(40).fill(6);
  return `<div class="vmsg" data-src="${f.id}" data-dur="${m.voice.dur}">
    <button type="button" class="vplay" data-vplay title="Слушать">${icon('play', 16)}</button>
    <div class="vwave" title="Перемотать">${wave.map((v) => `<i style="height:${Math.max(3, Math.round((v / 31) * 26))}px"></i>`).join('')}</div>
    <span class="vdur">${fmtDur(m.voice.dur)}</span>
    <button type="button" class="vspeed" data-vspeed title="Скорость">${fmtRate(vRate())}</button></div>`;
}
let vp = null; // { audio, el, raf }
const RATES = [1, 1.5, 2];
const vRate = () => (RATES.includes(S.cfg.voiceRate) ? S.cfg.voiceRate : 1);
const fmtRate = (r) => `${String(r).replace('.', ',')}×`;
function cycleRate() {
  const r = RATES[(RATES.indexOf(vRate()) + 1) % RATES.length];
  saveCfg({ voiceRate: r });
  if (vp) vp.audio.playbackRate = r;
  for (const b of document.querySelectorAll('[data-vspeed]')) b.textContent = fmtRate(r);
}
function vpUpdate() {
  if (!vp) return;
  const el = document.querySelector(`.vmsg[data-src="${vp.id}"]`);
  const dur = Number(el?.dataset.dur) || vp.audio.duration || 1;
  const pos = vp.audio.currentTime;
  if (el) {
    const bars = el.querySelectorAll('.vwave i');
    const k = Math.min(1, pos / dur) * bars.length;
    bars.forEach((b, i) => b.classList.toggle('on', i < k));
    el.querySelector('.vdur').textContent = vp.audio.paused && pos === 0 ? fmtDur(dur) : fmtDur(pos);
    el.classList.toggle('playing', !vp.audio.paused);
    el.querySelector('.vplay').innerHTML = icon(vp.audio.paused ? 'play' : 'pause', 16);
  }
  if (!vp.audio.paused) vp.raf = requestAnimationFrame(vpUpdate);
}
function playVoice(el) {
  const id = el.dataset.src;
  if (vp && vp.id === id) {
    if (vp.audio.paused) vp.audio.play().catch(() => {}); else vp.audio.pause();
    return vpUpdate();
  }
  if (vp) { vp.audio.pause(); const old = vp; vp = null; old.audio.currentTime = 0; resetVoiceEl(old.id); }
  const a = new Audio(fileUrl(id));
  const out = S.cfg.audio.outputId; if (out && out !== 'default') a.setSinkId(out).catch(() => {});
  a.volume = Math.min(1, S.cfg.audio.master ?? 1);
  a.playbackRate = vRate(); a.preservesPitch = true;
  vp = { id, audio: a };
  a.onplay = vpUpdate; a.onpause = vpUpdate;
  a.onended = () => { const id2 = vp?.id; vp = null; resetVoiceEl(id2); };
  a.onerror = () => { toast('Не удалось воспроизвести голосовое', 'warn'); vp = null; resetVoiceEl(id); };
  a.play().catch(() => {});
}
function resetVoiceEl(id) {
  const el = document.querySelector(`.vmsg[data-src="${id}"]`); if (!el) return;
  el.classList.remove('playing');
  el.querySelectorAll('.vwave i').forEach((b) => b.classList.remove('on'));
  el.querySelector('.vdur').textContent = fmtDur(Number(el.dataset.dur) || 0);
  el.querySelector('.vplay').innerHTML = icon('play', 16);
}
function seekVoice(el, e) {
  const w = el.querySelector('.vwave').getBoundingClientRect();
  const k = Math.max(0, Math.min(1, (e.clientX - w.left) / w.width));
  if (!vp || vp.id !== el.dataset.src) { playVoice(el); }
  const dur = Number(el.dataset.dur) || 0;
  if (vp) { try { vp.audio.currentTime = k * dur; } catch { /* */ } vpUpdate(); }
}

async function startRec() {
  if (S.rec || S.sending) return;
  const r = room(S.sel); if (!r || !canUse(r)) return;
  if (net.state !== 'online') return toast('Нет связи с сервером', 'warn');
  let stream;
  try {
    const dev = S.cfg.audio.inputId;
    stream = await navigator.mediaDevices.getUserMedia({ audio: {
      deviceId: dev && dev !== 'default' ? { exact: dev } : undefined, channelCount: 1,
      echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
  } catch { toast('Нет доступа к микрофону', 'warn'); return; }
  const mr = new MediaRecorder(stream, { mimeType: 'audio/webm;codecs=opus', audioBitsPerSecond: 64000 });
  const ctx = new AudioContext();
  const an = ctx.createAnalyser(); an.fftSize = 1024;
  ctx.createMediaStreamSource(stream).connect(an);
  const buf = new Float32Array(an.fftSize);
  const rec = { mr, stream, ctx, chunks: [], levels: [], t0: performance.now(), room: S.sel };
  mr.ondataavailable = (e) => { if (e.data.size) rec.chunks.push(e.data); };
  rec.timer = setInterval(() => {
    an.getFloatTimeDomainData(buf);
    let s = 0; for (const x of buf) s += x * x;
    rec.levels.push(Math.sqrt(s / buf.length));
    const sec = (performance.now() - rec.t0) / 1000;
    const t = $('#rec-time'); if (t) t.textContent = fmtDur(sec);
    const w = $('#rec-wave');
    if (w) w.innerHTML = rec.levels.slice(-60).map((v) => `<i style="height:${Math.max(3, Math.min(26, Math.round(Math.sqrt(v) * 80)))}px"></i>`).join('');
    if (sec >= 300) stopRec(true);
  }, 100);
  mr.start(250);
  S.rec = rec;
  renderRec();
}
function renderRec() {
  const on = !!S.rec;
  $('.input').classList.toggle('recording', on);
  $('#recbar').hidden = !on;
  $('#recbar').innerHTML = on ? `<span class="rec-dot"></span><span class="rec-time" id="rec-time">0:00</span><div class="rec-wave" id="rec-wave"></div><span class="hint">Enter — отправить · Esc — отмена</span>` : '';
  $('#rec').innerHTML = icon(on ? 'x' : 'mic', 18);
  $('#rec').title = on ? 'Отменить запись' : 'Записать голосовое';
  $('#rec').classList.toggle('on', on);
  if (on) $('#send').focus();
}
async function stopRec(sendIt) {
  const r = S.rec; if (!r) return;
  S.rec = null;
  clearInterval(r.timer);
  await new Promise((res) => { r.mr.onstop = res; try { r.mr.stop(); } catch { res(); } });
  r.stream.getTracks().forEach((t) => t.stop());
  r.ctx.close().catch(() => {});
  renderRec();
  if (!sendIt) return;
  const dur = (performance.now() - r.t0) / 1000;
  if (dur < 0.8) return toast('Слишком короткое голосовое — держите запись хотя бы секунду', 'warn');
  // форма волны: 48 столбиков 0..31
  const N = 48, L = r.levels.length || 1, wave = [];
  for (let i = 0; i < N; i++) {
    const a = Math.floor((i * L) / N), b = Math.max(a + 1, Math.floor(((i + 1) * L) / N));
    wave.push(Math.max(...r.levels.slice(a, b), 0));
  }
  const peak = Math.max(...wave, 1e-4);
  const w31 = wave.map((v) => Math.round(Math.sqrt(v / peak) * 31));
  const blob = new Blob(r.chunks, { type: 'audio/webm' });
  const d = new Date();
  const it = { key: U.uid(), file: blob, name: `Голосовое ${d.toLocaleDateString('ru-RU')} ${U.fmtTime(d)}.webm`.replace(/[/:]/g, '-'), size: blob.size, mime: 'audio/webm', progress: 0 };
  S.sending = true; renderTray();
  try {
    const meta = await upload(it);
    net.send({ t: 'msg', room: r.room, text: '', files: [meta.id], voice: { dur: Math.round(dur * 10) / 10, wave: w31 } });
  } catch (e) { if (e.message !== 'abort') toast(`Голосовое не отправлено: ${e.message}`, 'warn'); }
  S.sending = false; renderTray();
}

// ---------- просмотр картинок ----------
function openLightbox(id, name) {
  const lb = $('#lightbox');
  lb.hidden = false;
  lb.innerHTML = `<img src="${fileUrl(id)}" alt="${esc(name)}">
    <div class="lb-bar"><span>${esc(name)}</span><button type="button" class="btn small" id="lb-dl">${icon('download', 15)}Скачать</button><button type="button" class="btn small" id="lb-x">${icon('x', 15)}Закрыть</button></div>`;
  $('#lb-dl').onclick = () => zv.download(fileUrl(id, true), name);
  $('#lb-x').onclick = closeLightbox;
  lb.onclick = (e) => { if (e.target === lb) closeLightbox(); };
}
function closeLightbox() { const lb = $('#lightbox'); lb.hidden = true; lb.innerHTML = ''; }

// ---------- громкость участника ----------
function userPop(anchor, id) {
  const u = user(id);
  if (!u) return;
  const v = voice.userVol[id] || {};
  const pct = Math.round((v.vol ?? 1) * 100);
  const menu = openMenu(anchor, `<div class="pop-head">${avatar(u, 32)}<b>${esc(u.name)}</b></div>
    <div class="pop-row"><span>Громкость для вас</span><output id="pv-out">${pct}%</output></div>
    <input type="range" id="pv" min="0" max="300" step="5" value="${pct}" style="--p:${pct / 3}%" aria-label="Громкость ${esc(u.name)}">
    <div class="pop-row"><span>Заглушить для себя</span><button type="button" class="toggle" id="pv-mute" role="switch" aria-checked="${v.mute ? 'true' : 'false'}"></button></div>
    <button type="button" class="btn small" id="pv-reset">Сбросить</button>`, { pop: true });
  const save = () => { S.cfg.userVol = voice.userVol; zv.cfgSet({ userVol: voice.userVol }); renderStage(); };
  $('#pv', menu).oninput = (e) => {
    const val = +e.target.value; e.target.style.setProperty('--p', `${val / 3}%`); $('#pv-out', menu).textContent = `${val}%`;
    voice.setUserVolume(id, { vol: val / 100 });
  };
  $('#pv', menu).onchange = save;
  $('#pv-mute', menu).onclick = (e) => {
    const on = e.currentTarget.getAttribute('aria-checked') !== 'true';
    e.currentTarget.setAttribute('aria-checked', String(on));
    voice.setUserVolume(id, { mute: on }); save();
  };
  $('#pv-reset', menu).onclick = () => { voice.setUserVolume(id, { vol: 1, mute: false }); save(); closeMenu(); };
}

// ---------- настройки ----------
let setTab = 'voice';
let meterRaf = 0;
function updateAudio(patch) {
  S.cfg.audio = { ...S.cfg.audio, ...patch };
  zv.cfgSet({ audio: S.cfg.audio });
  mic.setOpts(patch);
  if ('master' in patch) voice.setMaster(patch.master);
  if ('outputId' in patch) { voice.setOutput(patch.outputId); sounds.setSink(patch.outputId); }
  if ('bitrate' in patch) voice.setBitrate(patch.bitrate);
  if ('sounds' in patch) sounds.enabled = patch.sounds;
  if ('mode' in patch) applyHotkeys();
  renderVpanel(); renderStage();
}
function rng(id, min, max, step, val, unit, label) {
  const p = ((val - min) / (max - min)) * 100;
  return `<div class="range"><input type="range" id="${id}" min="${min}" max="${max}" step="${step}" value="${val}" style="--p:${p}%" aria-label="${esc(label)}"><output id="${id}-o">${val}${unit}</output></div>`;
}
function bindRange(id, unit, fn) {
  const el = $(`#${id}`);
  if (!el) return;
  el.oninput = () => {
    const v = +el.value;
    el.style.setProperty('--p', `${((v - el.min) / (el.max - el.min)) * 100}%`);
    $(`#${id}-o`).textContent = `${v}${unit}`;
    fn(v);
  };
}
function tg(id, on) { return `<button type="button" class="toggle" id="${id}" role="switch" aria-checked="${on ? 'true' : 'false'}"></button>`; }
function bindTg(id, fn) {
  const el = $(`#${id}`);
  if (el) el.onclick = () => { const on = el.getAttribute('aria-checked') !== 'true'; el.setAttribute('aria-checked', String(on)); fn(on); };
}
const NS_OPTS = [
  ['off', 'Выключено', 'Чистый сигнал, если в комнате тихо'],
  ['speex', 'Лёгкое', 'Гул и шипение, звучит естественнее всего'],
  ['rnnoise', 'Стандартное', 'Клавиатура, вентилятор, улица'],
  ['gtcrn', 'Максимальное', 'Нейросеть: шумная обстановка, больше нагрузка'],
];
const KEY_ROWS = [
  ['ptt', 'Нажми и говори', 'Держите — вас слышно. Работает, только когда выбран режим «Нажми и говори»'],
  ['mute', 'Микрофон вкл/выкл', 'Одно нажатие переключает микрофон'],
  ['deaf', 'Звук вкл/выкл', 'Выключает звук и микрофон'],
];

async function voiceTab(body) {
  const a = S.cfg.audio;
  body.innerHTML = `<h2>Голос и звук</h2>
    <div class="row2">
      <label class="field"><span class="lbl">Микрофон</span><select class="select" id="in-dev"><option>Загрузка…</option></select></label>
      <label class="field"><span class="lbl">Вывод звука</span><select class="select" id="out-dev"><option>Загрузка…</option></select></label>
      <label class="field"><span class="lbl">Камера</span><select class="select" id="cam-dev"><option>Загрузка…</option></select></label>
      <div class="field"></div>
      <div class="field"><span class="lbl">Громкость микрофона</span>${rng('in-gain', 0, 200, 5, Math.round(a.gain * 100), '%', 'Громкость микрофона')}</div>
      <div class="field"><span class="lbl">Общая громкость звука</span>${rng('out-vol', 0, 100, 5, Math.round(a.master * 100), '%', 'Громкость звука')}</div>
    </div>
    <div class="group">
      <span class="lbl">Как включается микрофон</span>
      <div class="seg2" id="mode"><button type="button" data-v="vad" class="${a.mode === 'vad' ? 'sel' : ''}">Голосом</button><button type="button" data-v="ptt" class="${a.mode === 'ptt' ? 'sel' : ''}">Нажми и говори</button></div>
      <div id="mode-body"></div>
      <div class="keyrow"><button type="button" class="btn" id="test">${icon('volume', 16)}Проверить микрофон</button><span class="hint" id="test-hint">Вы услышите себя так, как вас слышат друзья. Лучше в наушниках</span></div>
      <span class="hint w" id="mic-warn" hidden></span>
    </div>
    <div class="group"><span class="lbl">Шумоподавление</span>
      <div class="seg" id="ns">${NS_OPTS.map(([v, t, d]) => `<button type="button" data-v="${v}" class="${a.ns === v ? 'sel' : ''}"><b>${t}</b><small>${d}</small></button>`).join('')}</div>
    </div>
    <div class="switches">
      <div class="sw"><div>Эхоподавление<small>Нужно, если слушаете через колонки. В наушниках можно выключить — звук станет чище</small></div>${tg('echo', a.echo)}</div>
      <div class="sw"><div>Автоусиление микрофона<small>Выравнивает громкость, но сжимает динамику голоса. По умолчанию выключено</small></div>${tg('agc', a.agc)}</div>
      <div class="sw"><div>Качество голоса<small>Сколько данных уходит на ваш голос. 96 кбит/с — чистый звук без пережатия</small></div>
        <div class="seg2" id="br">${[64, 96, 128].map((v) => `<button type="button" data-v="${v}" class="${a.bitrate === v ? 'sel' : ''}">${v} кбит/с</button>`).join('')}</div></div>
      <div class="sw"><div>Звуки входа, выхода и сообщений</div>${tg('snd', a.sounds)}</div>
    </div>`;

  const modeBody = () => {
    const mb = $('#mode-body');
    if (S.cfg.audio.mode === 'vad') {
      const thr = S.cfg.audio.threshold;
      const pos = ((thr + 80) / 70) * 100;
      mb.innerHTML = `<div class="meter"><span class="under" id="m-under" style="width:${pos}%"></span><span class="lvl" id="m-lvl"></span>
        <input type="range" id="thr" min="-80" max="-10" step="1" value="${thr}" aria-label="Порог срабатывания"></div>
        <span class="hint">Перетащите метку: звук тише неё не передаётся. Полоса загорается зелёным, когда микрофон открыт</span>`;
      $('#thr').oninput = (e) => {
        const v = +e.target.value; $('#m-under').style.width = `${((v + 80) / 70) * 100}%`; updateAudio({ threshold: v });
      };
    } else {
      const k = (S.cfg.keys || {}).ptt;
      mb.innerHTML = `<div class="keyrow"><span>Клавиша:</span><kbd class="${k ? '' : 'none'}" id="ptt-k">${esc(k ? k.name : 'не назначена')}</kbd>
        <button type="button" class="btn small" id="ptt-bind">Назначить</button></div>
        <span class="hint">Работает, даже когда окно свёрнуто или открыта игра. Подойдёт и боковая кнопка мыши</span>
        <div class="field"><span class="lbl">Задержка отпускания</span>${rng('ptt-rel', 0, 600, 50, S.cfg.audio.pttRelease, ' мс', 'Задержка отпускания')}</div>`;
      $('#ptt-bind').onclick = () => bindKey('ptt', $('#ptt-k'));
      bindRange('ptt-rel', ' мс', (v) => updateAudio({ pttRelease: v }));
    }
  };
  modeBody();
  $('#mode').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    for (const x of $('#mode').children) x.classList.toggle('sel', x === b);
    updateAudio({ mode: b.dataset.v }); modeBody();
  };
  $('#ns').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    for (const x of $('#ns').children) x.classList.toggle('sel', x === b);
    updateAudio({ ns: b.dataset.v });
  };
  $('#br').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    for (const x of $('#br').children) x.classList.toggle('sel', x === b);
    updateAudio({ bitrate: +b.dataset.v });
  };
  bindRange('in-gain', '%', (v) => updateAudio({ gain: v / 100 }));
  bindRange('out-vol', '%', (v) => updateAudio({ master: v / 100 }));
  bindTg('echo', (v) => updateAudio({ echo: v }));
  bindTg('agc', (v) => updateAudio({ agc: v }));
  bindTg('snd', (v) => updateAudio({ sounds: v }));
  $('#test').onclick = async () => {
    if (mic.testEl) { mic.stopTest(); $('#test').innerHTML = `${icon('volume', 16)}Проверить микрофон`; return; }
    await mic.startTest();
    $('#test').innerHTML = `${icon('x', 16)}Остановить проверку`;
  };

  const ok = await mic.use('settings');
  const fill = async () => {
    const { inputs, outputs } = await listDevices();
    const opt = (list, cur) => list.map((d) => `<option value="${esc(d.id)}" ${d.id === cur ? 'selected' : ''}>${esc(d.label)}</option>`).join('') || '<option value="default">Нет устройств</option>';
    if (!$('#in-dev')) return;
    $('#in-dev').innerHTML = opt(inputs, S.cfg.audio.inputId);
    $('#out-dev').innerHTML = opt(outputs, S.cfg.audio.outputId);
    if (!inputs.some((d) => d.id === S.cfg.audio.inputId)) $('#in-dev').value = inputs[0]?.id || 'default';
    if (!outputs.some((d) => d.id === S.cfg.audio.outputId)) $('#out-dev').value = outputs[0]?.id || 'default';
    const cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput')
      .map((d, i) => ({ id: d.deviceId, label: d.label || `Камера ${i + 1}` }));
    $('#cam-dev').innerHTML = cams.length ? opt(cams, S.cfg.audio.camId) : '<option value="">Камера не найдена</option>';
  };
  await fill();
  if (!$('#in-dev')) return;
  $('#in-dev').onchange = (e) => updateAudio({ inputId: e.target.value });
  $('#out-dev').onchange = (e) => updateAudio({ outputId: e.target.value });
  $('#cam-dev').onchange = (e) => { updateAudio({ camId: e.target.value }); if (S.cam) { stopCam(true); startCam(); } };

  const loop = () => {
    const lvl = $('#m-lvl');
    const warn = $('#mic-warn');
    if (warn) {
      const p = !ok ? 'nomic' : mic.problem;
      warn.hidden = !p;
      if (p) warn.textContent = p === 'nomic' ? 'Микрофон не найден или запрещён. Проверьте, что он подключён, и разрешите доступ: Параметры Windows → Конфиденциальность → Микрофон'
        : 'С микрофона не идёт сигнал. Проверьте, не выключен ли он кнопкой на самом микрофоне или в Windows';
    }
    if (lvl) {
      const pct = Math.max(0, Math.min(100, ((mic.level + 80) / 70) * 100));
      lvl.style.width = `${pct}%`;
      lvl.classList.toggle('dim', !mic.open);
    }
    meterRaf = requestAnimationFrame(loop);
  };
  cancelAnimationFrame(meterRaf);
  loop();
}
function bindKey(action, kbdEl) {
  kbdEl.className = 'wait'; kbdEl.textContent = 'Нажмите клавишу… (Esc — отмена)';
  zv.hotkeys.bind().then((b) => {
    if (b) {
      const keys = { ...(S.cfg.keys || {}) };
      for (const [k, v] of Object.entries(keys)) if (v && k !== action && v.type === b.type && v.code === b.code) keys[k] = null;
      keys[action] = b;
      saveCfg({ keys });
    }
    applyHotkeys();
    const k = (S.cfg.keys || {})[action];
    kbdEl.className = k ? '' : 'none';
    kbdEl.textContent = k ? k.name : 'не назначена';
    if (setTab === 'keys') keysTab($('.s-body'));
    renderVpanel();
  });
}
function keysTab(body) {
  const keys = S.cfg.keys || {};
  body.innerHTML = `<h2>Горячие клавиши</h2>
    <p class="hint">Клавиши работают везде: в игре, в браузере и когда окно свёрнуто. Подойдут и боковые кнопки мыши.</p>
    <div class="switches">${KEY_ROWS.map(([k, t, d]) => `<div class="sw"><div>${t}<small>${d}</small></div>
      <div class="keyrow"><kbd class="${keys[k] ? '' : 'none'}" id="k-${k}">${esc(keys[k] ? keys[k].name : 'не назначена')}</kbd>
      <button type="button" class="btn small" data-bind="${k}">Назначить</button>${keys[k] ? `<button type="button" class="btn small" data-clear="${k}">Сбросить</button>` : ''}</div></div>`).join('')}</div>`;
  body.onclick = (e) => {
    const b = e.target.closest('[data-bind]');
    if (b) return bindKey(b.dataset.bind, $(`#k-${b.dataset.bind}`));
    const c = e.target.closest('[data-clear]');
    if (c) { saveCfg({ keys: { ...(S.cfg.keys || {}), [c.dataset.clear]: null } }); applyHotkeys(); keysTab(body); renderVpanel(); }
  };
}
function profileTab(body) {
  body.innerHTML = `<h2>Профиль</h2>
    <div style="display:flex;align-items:center;gap:14px" id="pf-prev">${avatar(S.me, 56)}<div><b style="font-size:16px">${esc(S.me.name)}</b><div class="hint">Так вас видят остальные</div></div></div>
    <label class="field"><span class="lbl">Ник</span><input class="txt" id="pf-name" maxlength="32" value="${esc(S.me.name)}"></label>
    <div class="field"><span class="lbl">Цвет</span><div class="swatches" id="pf-col">${U.COLORS.map((c) => `<button type="button" data-c="${c}" class="${c === S.me.color ? 'sel' : ''}" style="background:${c}" aria-label="Цвет ${c}"></button>`).join('')}</div></div>`;
  const apply = () => {
    saveCfg({ profile: S.me });
    net.send({ t: 'profile', name: S.me.name, color: S.me.color });
    $('#pf-prev').innerHTML = `${avatar(S.me, 56)}<div><b style="font-size:16px">${esc(S.me.name)}</b><div class="hint">Так вас видят остальные</div></div>`;
    renderVpanel();
  };
  $('#pf-name').oninput = U.debounce((e) => { const n = e.target.value.trim(); if (n) { S.me = { ...S.me, name: n }; apply(); } }, 400);
  $('#pf-col').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    for (const x of $('#pf-col').children) x.classList.toggle('sel', x === b);
    S.me = { ...S.me, color: b.dataset.c }; apply();
  };
}
function serverTab(body) {
  const s = S.server;
  body.innerHTML = `<h2>Сервер и приглашение</h2>
    <div class="kv"><span>Сервер</span><span>${esc(s.host)}:${s.port}</span><span>Состояние</span><span>${esc($('#srv').textContent)}</span><span>Задержка</span><span>${net.rtt != null ? net.rtt + ' мс' : '—'}</span></div>
    <div class="group"><span class="lbl">Как соединяться с собеседниками</span>
      <div class="seg two" id="route">
        <button type="button" data-v="auto" class="${S.cfg.audio.route !== 'relay' ? 'sel' : ''}"><b>Авто</b><small>Напрямую, а если не выходит — через сервер. Самая маленькая задержка</small></button>
        <button type="button" data-v="relay" class="${S.cfg.audio.route === 'relay' ? 'sel' : ''}"><b>Всегда через сервер</b><small>Стабильнее в мобильных и строгих сетях, ваш IP не виден собеседникам. Тратит трафик сервера</small></button>
      </div>
      <span class="hint">Касается голоса и трансляции экрана. Сейчас ${(() => { const ps = [...voice.peers.values()].filter((p) => p.state === 'connected'); return ps.length ? `через сервер: ${ps.filter((p) => p.relay).length} из ${ps.length}` : 'вы ни с кем не соединены'; })()}</span></div>
    <div class="group"><span class="lbl">Ссылка-приглашение</span>
      <div class="code-box"><code id="code">${esc(U.inviteLink(s.code).slice(0, 44))}••••••••</code>
      <button type="button" class="btn small" id="code-show">Показать</button><button type="button" class="btn small primary" id="code-copy">${icon('copy', 14)}Копировать</button></div>
      <span class="hint">Отправьте ссылку другу, например в Telegram. Он нажмёт на неё — скачает Созвон или сразу подключится. Ссылка даёт доступ к серверу, не публикуйте её.</span></div>
    <div class="group"><span class="lbl">Сменить сервер</span>
      <textarea class="txt" id="new-code" placeholder="Вставьте ссылку-приглашение на другой сервер"></textarea>
      <span class="dlg-err" id="new-err"></span>
      <div><button type="button" class="btn" id="new-go">Подключиться к новому серверу</button></div></div>`;
  $('#route').onclick = (e) => {
    const b = e.target.closest('button'); if (!b || b.classList.contains('sel')) return;
    for (const x of $('#route').children) x.classList.toggle('sel', x === b);
    updateAudio({ route: b.dataset.v });
    voice.relayOnly = b.dataset.v === 'relay';
    if (voice.room) { voice.rebuild(); toast('Переподключаю голос…'); } else toast('Сохранено', 'ok');
  };
  $('#code-show').onclick = (e) => { $('#code').textContent = U.inviteLink(s.code); e.target.remove(); };
  $('#code-copy').onclick = () => { zv.copy(U.inviteLink(s.code)); toast('Ссылка-приглашение скопирована', 'ok'); };
  if (S.inviteDraft) { $('#new-code').value = U.inviteLink(S.inviteDraft); S.inviteDraft = null; $('#new-go').focus?.(); }
  $('#new-go').onclick = () => {
    let srv;
    try { srv = U.parseInvite($('#new-code').value); } catch (e) { $('#new-err').innerHTML = `${icon('warn', 14)}${esc(e.message)}`; return; }
    leaveVoice(true);
    saveCfg({ server: srv, roomPass: {}, lastRead: {}, lastRoom: null });
    closeModal();
    S.chats.clear(); S.unread.clear(); S.rooms = []; S.users = []; S.sel = null;
    start();
    toast('Подключаюсь к новому серверу…');
  };
}
async function appTab(body) {
  const ap = S.cfg.app || {};
  const ver = await zv.version();
  body.innerHTML = `<h2>Приложение</h2>
    <div class="switches">
      ${MOBILE ? `<div class="sw"><div>Оставаться в сети в фоне<small>Звонки и сообщения приходят, даже когда Созвон свёрнут. В шторке будет значок Созвона</small></div>${tg('ap-bg', ap.background !== false)}</div>`
        : `<div class="sw"><div>Запускать вместе с Windows<small>Созвон стартует свёрнутым в трей</small></div>${tg('ap-auto', !!ap.autostart)}</div>
      <div class="sw"><div>Сворачивать в трей при закрытии<small>Крестик прячет окно, голос продолжает работать. Выйти — через значок в трее</small></div>${tg('ap-tray', ap.tray !== false)}</div>`}
      <div class="sw"><div>Уведомления о сообщениях<small>Когда окно неактивно</small></div>${tg('ap-notify', ap.notify !== false)}</div>
    </div>
    <div class="group"><span class="lbl">Громкость участников</span>
      <div><button type="button" class="btn" id="ap-vol">Сбросить всем на 100%</button></div></div>
    <div class="group"><span class="lbl">Обновления</span>
      <div class="keyrow"><span class="hint" id="upd-info">${esc(S.updInfo || 'Проверяются автоматически каждые 2 часа')}</span><button type="button" class="btn small" id="upd-check">Проверить сейчас</button><button type="button" class="btn small primary" id="upd-now" ${S.updReady ? '' : 'hidden'}>Установить сейчас</button></div>
      <span class="hint">${MOBILE ? 'Когда выходит новая версия, Созвон предложит её скачать — установка в одно касание.' : 'Новые версии ставятся сами. Если вы в голосе — после выхода из него.'}</span></div>
    <div class="kv"><span>Версия</span><span>${esc(ver)}</span><span>Где хранятся файлы</span><span>На вашем сервере, ${Math.round(S.maxFile / 1048576)} МБ на файл, 30 дней</span></div>`;
  $('#upd-check').onclick = () => { S.updInfo = 'Проверяю…'; $('#upd-info').textContent = S.updInfo; zv.updates.check(); };
  $('#upd-now').onclick = installNow;
  const setApp = (p) => saveCfg({ app: { ...(S.cfg.app || {}), ...p } });
  if (MOBILE) bindTg('ap-bg', (v) => { setApp({ background: v }); zv.setBackground?.(v); });
  else {
    bindTg('ap-auto', async (v) => { setApp({ autostart: v }); await zv.setAutostart(v); });
    bindTg('ap-tray', (v) => setApp({ tray: v }));
  }
  bindTg('ap-notify', (v) => { setApp({ notify: v }); if (v && Notification.permission === 'default') Notification.requestPermission(); });
  $('#ap-vol').onclick = () => { voice.userVol = {}; for (const p of voice.peers.values()) voice._route(p); saveCfg({ userVol: {} }); renderStage(); toast('Громкость участников сброшена', 'ok'); };
}
const TABS = [['voice', 'Голос и звук', voiceTab], ['keys', 'Горячие клавиши', keysTab], ['profile', 'Профиль', profileTab], ['server', 'Сервер и приглашение', serverTab], ['app', 'Приложение', appTab]].filter(([k]) => !(MOBILE && k === 'keys'));
function openSettings(tab = 'voice') {
  setTab = tab;
  openModal(`<div class="settings" role="dialog" aria-label="Настройки">
    <nav class="s-nav"><span class="eyebrow">Настройки</span>${TABS.map(([k, t]) => `<button type="button" data-tab="${k}" class="${k === tab ? 'sel' : ''}">${t}</button>`).join('')}</nav>
    <div class="s-wrap" style="position:relative;min-height:0;display:flex"><div class="s-body" style="flex:1"></div>
    <button type="button" class="icon-btn s-close" id="s-close" title="Закрыть (Esc)">${icon('x', 18)}</button></div>
  </div>`, {
    onClose: () => {
      cancelAnimationFrame(meterRaf);
      mic.stopTest();
      mic.unuse('settings');
      zv.hotkeys.cancel();
    },
  });
  const show = (k) => {
    setTab = k;
    cancelAnimationFrame(meterRaf);
    mic.stopTest();
    if (k !== 'voice') mic.unuse('settings');
    for (const b of document.querySelectorAll('.s-nav button[data-tab]')) b.classList.toggle('sel', b.dataset.tab === k);
    const body = $('.s-body');
    body.onclick = null;
    TABS.find((t) => t[0] === k)[2](body);
  };
  $('.s-nav').onclick = (e) => { const b = e.target.closest('[data-tab]'); if (b) show(b.dataset.tab); };
  $('#s-close').onclick = closeModal;
  show(tab);
}

// ---------- первый запуск ----------
function showWelcome(err) {
  S.onboarding = true;
  const w = $('#welcome');
  w.hidden = false;
  const name = S.cfg.profile?.name || '';
  const color = S.cfg.profile?.color || U.COLORS[Math.floor(Math.random() * U.COLORS.length)];
  w.innerHTML = `<form class="card" id="wf" autocomplete="off">
    <span class="logo-mark">${icon('wave', 24, 2.6)}</span>
    <h2>Голос, чат и файлы для своих</h2>
    <p>Откройте ссылку-приглашение от друга или вставьте её ниже. Регистрация не нужна.</p>
    <label class="field"><span class="lbl">Ваш ник</span><input class="txt" id="w-name" maxlength="32" value="${esc(name)}" placeholder="Как вас будут видеть" autofocus></label>
    <div class="field"><span class="lbl">Цвет</span><div class="swatches" id="w-col">${U.COLORS.map((c) => `<button type="button" data-c="${c}" class="${c === color ? 'sel' : ''}" style="background:${c}" aria-label="Цвет ${c}"></button>`).join('')}</div></div>
    <label class="field"><span class="lbl">Ссылка-приглашение</span><textarea class="txt" id="w-code" placeholder="https://chernovone.github.io/zvonok/#ZV1.…">${esc(S.cfg.server?.code ? U.inviteLink(S.cfg.server.code) : '')}</textarea><span class="hint" id="w-hint"></span></label>
    <div class="dlg-err" id="w-err">${err ? `${icon('warn', 14)}${esc(err)}` : ''}</div>
    <button type="submit" class="btn primary" id="w-go" style="height:46px">Подключиться</button>
  </form>`;
  let col = color;
  if (!$('#w-code').value) {
    zv.clipInvite().then((c) => {
      if (c && !$('#w-code').value) { $('#w-code').value = U.inviteLink(c); $('#w-hint').textContent = 'Ссылка взята из буфера обмена'; }
    });
  }
  $('#w-col').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; col = b.dataset.c; for (const x of $('#w-col').children) x.classList.toggle('sel', x === b); };
  $('#wf').onsubmit = (e) => {
    e.preventDefault();
    const nm = $('#w-name').value.trim();
    const errEl = $('#w-err');
    if (!nm) { errEl.innerHTML = `${icon('warn', 14)}Введите ник`; return; }
    let srv;
    try { srv = U.parseInvite($('#w-code').value); } catch (ex) { errEl.innerHTML = `${icon('warn', 14)}${esc(ex.message)}`; return; }
    errEl.innerHTML = '';
    $('#w-go').disabled = true; $('#w-go').textContent = 'Подключаюсь…';
    saveCfg({ profile: { id: S.cfg.profile?.id || U.uid(), name: nm, color: col }, server: srv });
    start();
  };
}
function finishWelcome(ok, why) {
  if (!S.onboarding) return;
  if (ok) { S.onboarding = false; $('#welcome').hidden = true; $('#welcome').innerHTML = ''; return; }
  net.close(true);
  showWelcome(why);
}

// ---------- сеть ----------
function start() {
  S.me = S.cfg.profile;
  S.server = S.cfg.server;
  renderVpanel();
  net.connect(S.server, () => ({ pass: S.server.key, id: S.me.id, name: S.me.name, color: S.me.color, ver: 1 }));
}
net.on('status', (s) => {
  renderTitle();
  if (s === 'badpass') finishWelcome(false, 'Код не подошёл. Попросите у друга свежий код');
  if (s === 'unreachable' && S.onboarding) finishWelcome(false, 'Сервер не отвечает. Проверьте интернет и что код скопирован целиком');
  if (s !== 'online' && S.voiceRoom) renderVpanel();
});
net.on('welcome', (m) => {
  finishWelcome(true);
  S.rooms = m.rooms; S.users = m.users; S.dms = m.dms || [];
  S.filesKey = m.filesKey; S.maxFile = m.maxFile;
  voice.myId = m.you; voice.ice = m.ice;
  S.lastState = '';
  for (const c of S.chats.values()) { c.loaded = false; c.loading = false; }
  const stored = S.cfg.roomPass || {};
  for (const r of S.rooms) if (r.locked && !r.access && stored[r.id]) {
    sendUnlock(r.id, stored[r.id]).then((res) => {
      if (!res.ok && res.reason !== 'offline' && res.reason !== 'timeout') { const rp = { ...(S.cfg.roomPass || {}) }; delete rp[r.id]; saveCfg({ roomPass: rp }); }
    });
  }
  const lr = S.cfg.lastRead || {};
  for (const r of [...S.rooms, ...S.dms]) if (r.access !== false && r.lastTs > (lr[r.id] || 0) && r.id !== S.sel && !S.unread.has(r.id)) S.unread.set(r.id, -1);
  if (!room(S.sel)) S.sel = room(S.cfg.lastRoom)?.id || (S.rooms.find(canUse) || S.rooms[0])?.id || null;
  if (S.voiceRoom) {
    if (canUse(room(S.voiceRoom))) { net.send({ t: 'join_voice', room: S.voiceRoom, muted: S.muted, deaf: S.deaf }); sendState(); }
    else leaveVoice(true);
  }
  if (S.sel && canUse(room(S.sel))) loadHistory(S.sel);
  voice.sync(S.users);
  updateUnread();
  renderAll(); renderFeed('bottom');
  if (S.test && !S.testStarted) { S.testStarted = true; runTest(S.test); }
  if (!S.test) zv.updates.config(net.base, S.filesKey);
});
net.on('rooms', (m) => {
  const before = new Map(S.rooms.map((r) => [r.id, r]));
  S.rooms = m.rooms;
  if (S.voiceRoom && !canUse(room(S.voiceRoom))) leaveVoice();
  if (!room(S.sel)) S.sel = (S.rooms.find(canUse) || S.rooms[0])?.id || null;
  for (const r of S.rooms) {
    const was = before.get(r.id);
    if (r.access && was && !was.access) { const c = chat(r.id); c.loaded = false; if (r.id === S.sel) loadHistory(r.id); }
    if (!r.access && r.locked) { S.chats.delete(r.id); S.unread.delete(r.id); }
  }
  renderAll(); renderFeed('keep');
});
net.on('dms', (m) => {
  const known = new Set(S.dms.map((d) => d.id));
  S.dms = m.dms || [];
  const lr = S.cfg.lastRead || {};
  for (const d of S.dms) if (!known.has(d.id) && d.lastTs > (lr[d.id] || 0) && d.id !== S.sel && !S.unread.has(d.id)) S.unread.set(d.id, -1);
  if (m.open && S.dmWant) { S.dmWant = null; selectRoom(m.open); }
  renderDms(); if (room(S.sel)?.dm) renderHeader();
  updateUnread();
});
net.on('room_created', (m) => {
  if (m.nonce && m.nonce === S.createNonce) {
    if (S.createPass) saveCfg({ roomPass: { ...(S.cfg.roomPass || {}), [m.id]: S.createPass } });
    S.createNonce = null; S.createPass = '';
    selectRoom(m.id);
  }
});
net.on('unlock', (m) => {
  const w = S.unlockWait.get(m.room);
  if (w) { S.unlockWait.delete(m.room); w({ ok: m.ok, reason: m.reason }); }
});
net.on('presence', (m) => {
  const prev = new Map(S.users.map((u) => [u.id, u]));
  S.users = m.users;
  if (S.voiceRoom && S.me) {
    for (const u of S.users) {
      if (u.id === S.me.id) continue;
      const was = prev.get(u.id);
      if (u.voice === S.voiceRoom && was?.voice !== S.voiceRoom) sounds.otherJoin();
    }
    for (const [id, was] of prev) {
      if (id === S.me.id || was.voice !== S.voiceRoom) continue;
      if (user(id)?.voice !== S.voiceRoom) sounds.otherLeave();
    }
  }
  for (const id of [...S.speaking]) if (!user(id)?.voice) S.speaking.delete(id);
  if (S.calling) {
    const r = room(S.calling.room);
    if (r?.dm && S.users.some((u) => u.id === r.with.id && u.voice === r.id)) stopCalling();
    else if (r?.dm && S.calling.answered === false && !S.users.some((u) => u.id === r.with.id)) { leaveVoice(true); toast(`${r.name} вышел(а) из сети`, 'warn'); }
  }
  if (S.voiceRoom && room(S.voiceRoom)?.dm) {
    // собеседник положил трубку после разговора
    const r = room(S.voiceRoom);
    const wasIn = prev.get(r.with.id)?.voice === r.id;
    if (wasIn && !S.users.some((u) => u.id === r.with.id && u.voice === r.id)) { leaveVoice(true); sounds.leave(); toast('Звонок завершён'); }
  }
  voice.sync(S.users);
  renderAll();
});
net.on('speaking', (m) => {
  if (m.on) { S.speaking.add(m.id); const u = user(m.id); if (u) S.speakingSeen.add(u.name); } else S.speaking.delete(m.id);
  renderSpeaking();
});
net.on('signal', (m) => voice.signal(m.from, m.data));
net.on('history', (m) => {
  const c = chat(m.room);
  c.loading = false;
  if (m.denied) return;
  if (!m.before) c.list = m.msgs;
  else c.list = [...m.msgs, ...c.list];
  c.more = m.more; c.loaded = true;
  if (m.room === S.sel) { renderFeed(m.before ? 'prepend' : 'bottom'); markRead(m.room); }
});
net.on('msg', (m) => {
  const msg = m.m;
  const c = chat(msg.room);
  const r = room(msg.room);
  if (r && !r.dm) r.lastTs = msg.ts;
  const dmx = S.dms.find((x) => x.id === msg.room); if (dmx) dmx.lastTs = msg.ts;
  if (c.loaded) {
    c.list.push(msg);
    if (msg.room === S.sel) appendMsg(msg);
  }
  const mine = msg.author.id === S.me.id;
  const seen = msg.room === S.sel && S.focused && !document.hidden;
  if (seen || mine) { if (msg.room === S.sel) markRead(msg.room); }
  else {
    S.unread.set(msg.room, Math.max(0, S.unread.get(msg.room) || 0) + 1);
    updateUnread(); renderRooms();
    sounds.message();
    zv.attention();
    if ((S.cfg.app || {}).notify !== false && !S.focused) {
      try {
        const n = new Notification(r?.dm ? `${msg.author.name} · лично` : `${msg.author.name} · ${r?.name || ''}`, {
          body: msg.text || (msg.voice ? 'Голосовое сообщение' : msg.files?.length ? `Файл: ${msg.files[0].name}` : ''), silent: true, icon: 'img/icon.png',
        });
        n.onclick = () => { zv.showWindow(); selectRoom(msg.room); };
      } catch { /* уведомления недоступны */ }
    }
  }
  const t = S.typing.get(msg.room); if (t) { t.delete(msg.author.id); renderTyping(); }
});
net.on('edit', (m) => {
  const msg = chat(m.room).list.find((x) => x.id === m.id);
  if (!msg) return;
  msg.text = m.text; msg.edited = m.edited;
  if (m.room === S.sel) renderFeed('keep');
});
net.on('del', (m) => {
  const c = chat(m.room);
  c.list = c.list.filter((x) => x.id !== m.id);
  if (S.editing === m.id) cancelEdit();
  if (m.room === S.sel) renderFeed('keep');
});
net.on('typing', (m) => {
  if (!S.typing.has(m.room)) S.typing.set(m.room, new Map());
  S.typing.get(m.room).set(m.id, Date.now() + 5000);
  if (m.room === S.sel) renderTyping();
});
net.on('notice', (m) => toast(m.text, 'warn'));
net.on('react', (m) => {
  const msg = chat(m.room).list.find((x) => x.id === m.id);
  if (!msg) return;
  msg.reactions = m.reactions;
  if (m.room === S.sel) renderFeed('keep');
});
net.on('read', (m) => {
  const d = dmById(m.room); if (!d) return;
  d.otherRead = Math.max(d.otherRead || 0, m.ts);
  d.otherDelivered = Math.max(d.otherDelivered || 0, m.ts);
  if (m.room === S.sel) renderFeed('keep');
});
net.on('ring', (m) => showRing(m));
net.on('ring_end', (m) => {
  if (S.ring?.room === m.room) {
    hideRing();
    if (m.reason === 'cancel') missedCall(m.room, m.from);
  }
  if (S.voiceRoom === m.room && room(m.room)?.dm) {
    const name = room(m.room)?.name || 'Собеседник';
    const txt = { decline: `${name} отклонил(а) звонок`, offline: `${name} не в сети`, busy: `${name} сейчас занят(а)` }[m.reason];
    if (txt) { leaveVoice(true); sounds.leave(); toast(txt, 'warn'); }
  }
});

// ---------- события интерфейса ----------
function wireStatic() {
  $('#logo-mark').innerHTML = icon('wave', 12, 3);
  $('#add-room').innerHTML = icon('plus', 16);
  $('#attach').innerHTML = icon('clip', 18);
  $('#send').innerHTML = icon('send', 18, 2.4);
  $('#add-room').onclick = newRoomDialog;
  if (MOBILE) {
    $('#add-room').insertAdjacentHTML('beforebegin', `<button class="icon-btn" id="m-ppl2" type="button" title="Кто в сети">${icon('users', 18)}</button>`);
    $('#m-ppl2').onclick = () => document.body.classList.add('m-people');
  }
  $('#attach').onclick = () => $('#file-in').click();
  $('#file-in').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
  $('#send').onclick = send;
  const ta = $('#msg');
  ta.oninput = onInput;
  ta.onkeydown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); send(); }
    if (e.key === 'Escape' && S.editing) { e.preventDefault(); cancelEdit(); }
    else if (e.key === 'Escape' && S.replyTo) { e.preventDefault(); cancelReply(); }
    const k = e.code;
    const fmtKey = e.ctrlKey && !e.altKey && (
      (!e.shiftKey && { KeyB: '**', KeyI: '_', KeyU: '__' }[k]) ||
      (e.shiftKey && { KeyX: '~~', KeyP: '||', KeyM: '`', Period: '> ' }[k]));
    if (fmtKey) { e.preventDefault(); wrapSel(ta, fmtKey); }
    if (e.key === 'ArrowUp' && !ta.value && !S.editing) {
      const mine = [...chat(S.sel).list].reverse().find((m) => m.author.id === S.me.id && m.text);
      if (mine) { e.preventDefault(); startEdit(mine.id); }
    }
  };
  ta.onpaste = (e) => { const f = [...(e.clipboardData?.files || [])]; if (f.length) { e.preventDefault(); addFiles(f); } };

  $('#rooms').onclick = (e) => {
    const j = e.target.closest('[data-join]'); if (j) { e.stopPropagation(); joinVoice(j.dataset.join); return; }
    const mo = e.target.closest('[data-more]'); if (mo) { e.stopPropagation(); roomMenu(mo, room(mo.dataset.more)); return; }
    const r = e.target.closest('[data-room]'); if (r) selectRoom(r.dataset.room);
  };
  $('#dms').onclick = (e) => { const r = e.target.closest('[data-room]'); if (r) selectRoom(r.dataset.room); };
  $('#dms').onkeydown = (e) => { const r = e.target.closest('[data-room]'); if (r && e.key === 'Enter') selectRoom(r.dataset.room); };
  $('#people').onclick = (e) => { const p = e.target.closest('[data-dm]'); if (p) openDm(p.dataset.dm); };
  if (MOBILE) document.addEventListener('click', (e) => { if (document.body.classList.contains('m-people') && !e.target.closest('#people, #m-ppl, #m-ppl2')) { e.stopPropagation(); document.body.classList.remove('m-people'); } }, true);
  $('#rec').innerHTML = icon('mic', 18);
  $('#rec').onclick = () => (S.rec ? stopRec(false) : startRec());
  $('#rooms').ondblclick = (e) => { const r = e.target.closest('[data-room]'); if (r && !e.target.closest('button')) joinVoice(r.dataset.room); };
  $('#rooms').oncontextmenu = (e) => { const r = e.target.closest('[data-room]'); if (r) { e.preventDefault(); roomMenu(r, room(r.dataset.room)); } };
  $('#rooms').onkeydown = (e) => { const r = e.target.closest('[data-room]'); if (r && e.key === 'Enter') selectRoom(r.dataset.room); };
  $('#stage').onclick = (e) => { const t = e.target.closest('[data-tile]'); if (t) userPop(t, t.dataset.tile); };
  $('#stage').onkeydown = (e) => { const t = e.target.closest('[data-tile]'); if (t && e.key === 'Enter') userPop(t, t.dataset.tile); };

  const feed = $('#feed');
  feed.onclick = (e) => {
    const a = e.target.closest('a[data-ext]'); if (a) { e.preventDefault(); zv.openExternal(a.getAttribute('href')); return; }
    const img = e.target.closest('[data-img]'); if (img) return openLightbox(img.dataset.img, img.dataset.name);
    const dl = e.target.closest('[data-dl]'); if (dl) { zv.download(fileUrl(dl.dataset.dl, true), dl.dataset.name); toast(`Скачиваю «${dl.dataset.name}»…`); return; }
    if (e.target.closest('#more')) { const c = chat(S.sel); loadHistory(S.sel, c.list[0]?.id); return; }
    const sp = e.target.closest('.spoiler'); if (sp) { sp.classList.add('open'); return; }
    const jm = e.target.closest('[data-jump]'); if (jm) { jumpTo(jm.dataset.jump); return; }
    const rc = e.target.closest('[data-react]'); if (rc) { net.send({ t: 'react', room: S.sel, id: rc.closest('.msg').dataset.id, emoji: rc.dataset.react }); return; }
    const act = e.target.closest('[data-act]');
    if (act) {
      const id = act.closest('.msg').dataset.id;
      if (act.dataset.act === 'react') reactMenu(act, id);
      if (act.dataset.act === 'reply') startReply(id);
      if (act.dataset.act === 'more') msgMenu(act, id);
      return;
    }
    if (e.target.closest('[data-vspeed]')) { cycleRate(); return; }
    const vp = e.target.closest('[data-vplay]'); if (vp) { playVoice(vp.closest('.vmsg')); return; }
    const vw = e.target.closest('.vwave'); if (vw) { seekVoice(vw.closest('.vmsg'), e); return; }
  };
  feed.oncontextmenu = (e) => {
    const m = e.target.closest('.msg'); if (!m || e.target.closest('a, video, audio')) return;
    if (window.getSelection()?.toString()) return; // даём скопировать выделенное
    e.preventDefault();
    const pt = { getBoundingClientRect: () => ({ left: e.clientX, right: e.clientX, top: e.clientY, bottom: e.clientY }) };
    msgMenu(pt, m.dataset.id);
  };
  feed.ondblclick = (e) => { const m = e.target.closest('.msg'); if (m && !e.target.closest('button, a, .mt, video, audio')) startReply(m.dataset.id); };
  feed.onscroll = () => {
    if (feed.scrollTop < 120) { const c = chat(S.sel); if (c.more && !c.loading) loadHistory(S.sel, c.list[0]?.id); }
    if (feed.scrollHeight - feed.scrollTop - feed.clientHeight < 80) $('#jump').hidden = true;
  };
  $('#jump').onclick = () => { feed.scrollTop = feed.scrollHeight; $('#jump').hidden = true; };
  $('#tray').onclick = (e) => { const x = e.target.closest('[data-rm]'); if (x) dropPending(x.dataset.rm); };

  // перетаскивание файлов
  let dragDepth = 0;
  const center = $('#center');
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  center.ondragenter = (e) => { if (!hasFiles(e) || !canUse(room(S.sel))) return; e.preventDefault(); dragDepth++; $('#drop').hidden = false; };
  center.ondragover = (e) => { if (hasFiles(e)) e.preventDefault(); };
  center.ondragleave = () => { if (--dragDepth <= 0) { dragDepth = 0; $('#drop').hidden = true; } };
  center.ondrop = (e) => { e.preventDefault(); dragDepth = 0; $('#drop').hidden = true; if (canUse(room(S.sel))) addFiles([...e.dataTransfer.files]); };
  document.ondragover = (e) => e.preventDefault();
  document.ondrop = (e) => e.preventDefault();

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (S.rec) return stopRec(false);
    if (!$('#lightbox').hidden) return closeLightbox();
    if (!$('#menu').hidden) return closeMenu();
    if (modalClose) return closeModal();
  });
  window.addEventListener('focus', () => { S.focused = true; if (S.sel && chat(S.sel).loaded) markRead(S.sel); });
  window.addEventListener('blur', () => { S.focused = false; });
  window.addEventListener('online', () => net.reconnectNow());
  navigator.mediaDevices.addEventListener('devicechange', async () => {
    if (S.voiceRoom && (mic.problem === 'nomic' || !mic.stream)) {
      mic.users.delete('voice');
      if (await mic.use('voice')) toast('Микрофон подключён', 'ok');
    }
  });
  zv.onDownload((d) => {
    if (d.state === 'completed') toast(`«${d.name}» скачан`, 'ok', { label: 'Показать', fn: () => zv.showFile(d.path) }, 7000);
    if (d.state === 'interrupted') toast(`Не удалось скачать «${d.name}»`, 'warn');
  });
}

// ---------- трансляция экрана ----------
const SHARE_Q = {
  detail: { w: 1920, h: 1080, fps: 30, kbps: 4500, motion: false, t: 'Чётко', d: '1080p · 30 к/с — текст, код, документы' },
  motion: { w: 1280, h: 720, fps: 60, kbps: 6000, motion: true, t: 'Плавно', d: '720p · 60 к/с — игры и видео' },
};
async function openSharePicker() {
  if (!S.voiceRoom) { toast('Сначала зайдите в голосовую комнату', 'warn'); return; }
  let sources = [];
  try { sources = await zv.screen.sources(); } catch { /* */ }
  if (!sources.length) { toast('Не удалось получить список экранов', 'warn'); return; }
  const prefs = S.cfg.share || {};
  let tab = 'screen', sel = null, q = prefs.q || 'detail', withAudio = !!prefs.audio;
  const ownAudioSafe = !!navigator.mediaDevices.getSupportedConstraints().restrictOwnAudio;
  openModal(`<div class="dlg picker" role="dialog" aria-label="Показать экран">
    <div class="picker-head"><h3>Показать экран</h3>
      <div class="seg2" id="sp-tab"><button type="button" data-v="screen" class="sel">Экран целиком</button><button type="button" data-v="window">Окно</button></div></div>
    <div class="sp-grid" id="sp-grid"></div>
    <div class="seg two" id="sp-q">${Object.entries(SHARE_Q).map(([k, v]) => `<button type="button" data-v="${k}" class="${q === k ? 'sel' : ''}"><b>${v.t}</b><small>${v.d}</small></button>`).join('')}</div>
    <div class="sw"><div>Звук компьютера<small>${ownAudioSafe ? 'Зрители услышат игру или видео. Голоса из Созвона в трансляцию не попадут' : 'Зрители услышат весь звук компьютера, включая голоса из Созвона — собеседники могут слышать себя с задержкой'}</small></div>${tg('sp-audio', withAudio)}</div>
    <span class="hint">${S.cfg.audio.route === 'relay' ? 'Видео идёт через ваш сервер.' : 'Видео идёт напрямую каждому зрителю, через сервер — только если напрямую не выходит.'} Отправляется только тем, кто нажал «Смотреть».</span>
    <div class="dlg-btns"><button type="button" class="btn" id="sp-cancel">Отмена</button><button type="button" class="btn primary" id="sp-go" disabled>${icon('screen', 16)}Начать трансляцию</button></div>
  </div>`);
  const grid = () => {
    const list = sources.filter((s) => s.screen === (tab === 'screen'));
    $('#sp-grid').innerHTML = list.length ? list.map((s, i) => `<button type="button" class="sp-item${s.id === sel ? ' sel' : ''}" data-id="${esc(s.id)}">
      <img src="${s.thumb}" alt=""><span>${s.icon ? `<img class="ic" src="${s.icon}" alt="">` : ''}${esc(s.screen ? (sources.filter((x) => x.screen).length > 1 ? `Экран ${i + 1}` : 'Весь экран') : s.name)}</span></button>`).join('')
      : '<span class="hint">Открытых окон не нашлось</span>';
  };
  sel = sources.find((s) => s.screen)?.id || null;
  grid(); $('#sp-go').disabled = !sel;
  $('#sp-tab').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    tab = b.dataset.v; for (const x of $('#sp-tab').children) x.classList.toggle('sel', x === b);
    grid();
  };
  $('#sp-grid').onclick = (e) => {
    const b = e.target.closest('.sp-item'); if (!b) return;
    sel = b.dataset.id; for (const x of $('#sp-grid').children) x.classList.toggle('sel', x === b);
    $('#sp-go').disabled = false;
  };
  $('#sp-grid').ondblclick = (e) => { if (e.target.closest('.sp-item')) $('#sp-go').click(); };
  $('#sp-q').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    q = b.dataset.v; for (const x of $('#sp-q').children) x.classList.toggle('sel', x === b);
  };
  bindTg('sp-audio', (v) => { withAudio = v; });
  $('#sp-cancel').onclick = closeModal;
  $('#sp-go').onclick = async () => {
    $('#sp-go').disabled = true;
    saveCfg({ share: { q, audio: withAudio } });
    closeModal();
    await startShare(sel, withAudio, q);
  };
}
async function startShare(sourceId, withAudio, qk) {
  const q = SHARE_Q[qk] || SHARE_Q.detail;
  let stream;
  try {
    await zv.screen.pick(sourceId, withAudio);
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { max: q.w }, height: { max: q.h }, frameRate: { max: q.fps } },
      audio: withAudio ? { restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false } : false,
    });
  } catch (e) {
    console.warn('share', e);
    toast('Не удалось начать трансляцию. Попробуйте выбрать другой экран или окно', 'warn');
    return;
  }
  if (!S.voiceRoom) { stream.getTracks().forEach((t) => t.stop()); return; }
  const video = stream.getVideoTracks()[0];
  video.contentHint = q.motion ? 'motion' : 'detail';
  try { await video.applyConstraints({ width: { max: q.w }, height: { max: q.h }, frameRate: { max: q.fps } }); } catch { /* */ }
  video.onended = () => stopShare();
  S.share = { stream, q: qk };
  voice.setShare({ video, audio: stream.getAudioTracks()[0] || null, fps: q.fps, kbps: q.kbps, motion: q.motion });
  sendState(); renderAll();
  toast('Трансляция началась. Друзья увидят кнопку «Смотреть» на вашей плитке', 'ok');
}
function stopShare(silent) {
  if (!S.share) return;
  S.share.stream.getTracks().forEach((t) => t.stop());
  S.share = null;
  voice.setShare(null);
  sendState();
  if (!silent) { renderAll(); toast('Трансляция остановлена'); }
}
function openWatch(uid) {
  if (S.watch === uid) return;
  const stream = voice.watch(uid);
  if (!stream) { toast('Не удалось открыть трансляцию: связь с участником ещё не установлена', 'warn'); return; }
  S.watch = uid;
  const u = user(uid);
  const el = $('#screen');
  el.hidden = false;
  const sv = Math.round(voice.screenVol * 100);
  el.innerHTML = `<video id="scr-video" autoplay playsinline muted></video>
    <div class="scr-wait" id="scr-wait"><span class="spin"></span>Подключаюсь к трансляции ${esc(u?.name || '')}…</div>
    <div class="scr-bar">
      <span class="scr-title">${icon('screen', 15)}<b>${esc(u?.name || '')}</b> показывает экран</span>
      <span class="scr-info" id="scr-info"></span>
      <span class="scr-vol" title="Громкость звука трансляции">${icon('volume', 15)}<input type="range" id="scr-vol" min="0" max="100" step="5" value="${sv}" style="--p:${sv}%" aria-label="Громкость трансляции"></span>
      <button type="button" class="icon-btn" id="scr-full" title="Во весь экран (двойной щелчок)">${icon('expand', 17)}</button>
      <button type="button" class="icon-btn" id="scr-close" title="Перестать смотреть">${icon('x', 18)}</button>
    </div>`;
  const v = $('#scr-video');
  v.srcObject = stream;
  v.play().catch(() => {});
  const ready = () => { const w = $('#scr-wait'); if (w && v.videoWidth) w.remove(); };
  v.onloadeddata = ready; v.onresize = ready;
  const full = () => (document.fullscreenElement ? document.exitFullscreen() : el.requestFullscreen().catch(() => {}));
  $('#scr-full').onclick = full;
  v.ondblclick = full;
  $('#scr-close').onclick = () => { closeWatch(); renderStage(); };
  $('#scr-vol').oninput = (e) => { const x = +e.target.value; e.target.style.setProperty('--p', `${x}%`); voice.setScreenVol(x / 100); };
  renderStage();
}
function closeWatch() {
  if (!S.watch) return;
  voice.unwatch();
  S.watch = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  const el = $('#screen'); el.hidden = true; el.innerHTML = '';
}
function updateScreenInfo() {
  if (!S.watch) return;
  const p = voice.peers.get(S.watch);
  const i = $('#scr-info'); if (i) i.textContent = [p?.screenInfo, p?.relay ? 'через сервер' : p ? 'напрямую' : ''].filter(Boolean).join(' · ');
}
voice.onChange(updateScreenInfo);
document.addEventListener('click', (e) => {
  const fs = e.target.closest('[data-camfs]');
  if (fs) { e.stopPropagation(); fs.closest('.tile')?.querySelector('video')?.requestFullscreen?.().catch(() => {}); return; }
  const b = e.target.closest('[data-watch]'); if (!b) return;
  e.stopPropagation();
  const id = b.dataset.watch;
  if (S.watch === id) { closeWatch(); renderStage(); } else openWatch(id);
}, true);

// ---------- автообновление ----------
let updTimer = null;
function maybeInstallUpdate() {
  if (!S.updReady || updTimer) return;
  if (S.voiceRoom || S.joining || S.sending) return; // не обрываем разговор и загрузку
  toast(`Обновление ${S.updReady} установлено, перезапускаю Созвон…`, 'ok', null, 6000);
  updTimer = setTimeout(() => {
    updTimer = null;
    if (S.voiceRoom || S.joining || S.sending) return;
    zv.updates.install();
  }, 4000);
}
zv.onUpdate((d) => {
  if (d.state === 'downloading') S.updInfo = `Скачиваю версию ${d.version}…`;
  if (d.state === 'progress') S.updInfo = `Скачиваю обновление: ${d.pct}%`;
  if (d.state === 'none') S.updInfo = 'Установлена последняя версия';
  if (d.state === 'checking') S.updInfo = 'Проверяю…';
  if (d.state === 'error') S.updInfo = 'Не удалось проверить обновления';
  if (d.state === 'available') {
    S.updAvail = d.version;
    S.updInfo = `Вышла версия ${d.version}`;
    if (!S.updToasted) { S.updToasted = true; toast(`Вышла новая версия Созвона: ${d.version}`, 'ok', { label: 'Скачать', fn: () => zv.updates.install() }, 15000); }
  }
  if (d.state === 'ready') {
    S.updReady = d.version;
    S.updInfo = S.voiceRoom ? `Версия ${d.version} скачана — установится, когда выйдете из голоса` : `Версия ${d.version} скачана`;
    if (S.voiceRoom && !S.updToasted) {
      S.updToasted = true;
      toast(`Обновление ${d.version} скачано — установится, когда выйдете из голоса`, 'ok', { label: 'Сейчас', fn: installNow }, 9000);
    }
    maybeInstallUpdate();
  }
  const el = $('#upd-info'); if (el) el.textContent = S.updInfo;
  const nb = $('#upd-now'); if (nb) { nb.hidden = !S.updReady && !S.updAvail; if (S.updAvail) nb.textContent = 'Скачать'; }
});
function installNow() { if (S.voiceRoom) leaveVoice(true); stopShare(true); zv.updates.install(); }
setInterval(maybeInstallUpdate, 15000);

// ---------- автотест (запуск с ZV_TEST) ----------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function runTest(T) {
  await sleep(500);
  const r = T.room ? S.rooms.find((x) => x.name === T.room || x.id === T.room) : S.rooms[0];
  if (r) await selectRoom(r.id);
  if (T.msg) net.send({ t: 'msg', room: S.sel, text: T.msg });
  if (T.join && r) await joinVoice(r.id);
  if (T.dm) {
    await sleep(1500);
    const u = S.users.find((x) => x.name === T.dm);
    if (u) { openDm(u.id); await sleep(800); net.send({ t: 'msg', room: S.sel, text: 'Привет лично' }); }
    if (T.voiceMsg) { await sleep(500); await startRec(); await sleep(2500); await stopRec(true); await sleep(1500); }
    if (T.rich) {
      const first = chat(S.sel).list[0];
      net.send({ t: 'msg', room: S.sel, text: '**Жирный**, _курсив_, ~~зачёркнутый~~ и ||спойлер 🔥😂||\n> цитата из Telegram', reply: first?.id });
      await sleep(600);
      if (first) net.send({ t: 'react', room: S.sel, id: first.id, emoji: '🔥' });
      if (first) net.send({ t: 'msg', room: 'general', fwd: { room: S.sel, id: first.id } });
      await sleep(800);
    }
    if (T.call) { await joinVoice(S.sel, { video: !!T.video }); }
  }
  if (T.share) {
    await sleep(2500);
    const src = (await zv.screen.sources()).find((s) => s.screen);
    if (src) await startShare(src.id, false, T.share);
  }
  if (T.answer) {
    for (let i = 0; i < 30 && !S.ring; i++) await sleep(300);
    if (S.ring) { await sleep(1200); $(T.video ? '#ring-vid' : '#ring-yes').click(); }
  }
  if (T.watch) {
    for (let i = 0; i < 20 && !S.watch; i++) {
      await sleep(500);
      const u = S.users.find((x) => x.screen && x.id !== S.me.id);
      if (u) openWatch(u.id);
    }
  }
  await sleep(T.duration || 12000);
  if (T.settings) { openSettings(T.settings); await sleep(1500); }
  if (T.picker) { await openSharePicker(); await sleep(1500); }
  if (T.shot) await zv.test.shot(T.shot);
  const peers = [...voice.peers.values()].map((p) => ({ id: p.id, state: p.state, rtt: p.rtt, relay: p.relay, bytesIn: p.bytesIn, loss: p.lossPct }));
  zv.test.report({
    me: S.me.name, net: net.state, rooms: S.rooms.map((x) => x.name), users: S.users.map((u) => u.name),
    voiceRoom: S.voiceRoom, peers, speakingSeen: [...S.speakingSeen], micProblem: mic.problem,
    cams: [...S.camEls].map(([id, v]) => `${user(id)?.name}: ${v.videoWidth}×${v.videoHeight}`), camOn: !!S.cam,
    micLevel: Math.round(mic.level), micOpen: mic.open, sharing: !!S.share, watchers: voice.watchers(),
    dms: S.dms.map((d) => ({ with: d.with.name, unread: S.unread.get(d.id) || 0, msgs: chat(d.id).list.map((m) => (m.voice ? `голосовое ${m.voice.dur}с` : m.text)) })),
    watch: S.watch ? { info: voice.peers.get(S.watch)?.screenInfo, frames: voice.peers.get(S.watch)?.framesIn, w: $('#scr-video')?.videoWidth, h: $('#scr-video')?.videoHeight } : null, chat: chat(S.sel).list.map((m) => `${m.author.name}: ${m.text}`).slice(-5),
  });
}

// ---------- запуск ----------
async function boot() {
  wireStatic();
  S.cfg = (await zv.cfgGet()) || {};
  S.test = await zv.test.cfg();
  S.cfg.audio = { ...AUDIO_DEFAULTS, ...(S.cfg.audio || {}) };
  S.cfg.lastRead = S.cfg.lastRead || {};
  voice.relayOnly = !!S.test?.relay || S.cfg.audio.route === 'relay';
  if (S.test) voice.debug = true;
  if (S.test?.audio) S.cfg.audio = { ...S.cfg.audio, ...S.test.audio };
  await mic.setOpts(S.cfg.audio);
  voice.bitrate = S.cfg.audio.bitrate;
  voice.master = S.cfg.audio.master;
  voice.outputId = S.cfg.audio.outputId;
  voice.userVol = S.cfg.userVol || {};
  sounds.enabled = S.cfg.audio.sounds && !S.test;
  sounds.setSink(S.cfg.audio.outputId);
  S.muted = !!S.cfg.state?.muted; S.deaf = !!S.cfg.state?.deaf;
  voice.deaf = S.deaf;
  applyHotkeys();
  if (S.test?.invite && !S.cfg.server) {
    saveCfg({ profile: { id: S.test.id || U.uid(), name: S.test.name || 'Тест', color: S.test.color || U.COLORS[0] }, server: U.parseInvite(S.test.invite) });
  }
  zv.onInvite(acceptInvite);
  zv.onBack?.(() => {
    if (!$('#menu').hidden) { closeMenu(); return true; }
    if (!$('#modal').hidden) { closeModal(); return true; }
    if (S.watch) { closeWatch(); return true; }
    if (document.body.classList.contains('m-people')) { document.body.classList.remove('m-people'); return true; }
    if (document.body.classList.contains('m-chat')) { mobileView('list'); return true; }
    return false;
  });
  if (MOBILE) document.body.classList.add('mobile');
  const inv = S.test ? null : await zv.takeInvite();
  if (!S.cfg.profile || !S.cfg.server) { showWelcome(); renderTitle(); if (inv) acceptInvite(inv); return; }
  start();
  renderAll();
  if (inv) acceptInvite(inv);
}

// приглашение пришло по ссылке zvonok://join/…
function acceptInvite(code) {
  let srv;
  try { srv = U.parseInvite(code); } catch (e) { toast(e.message, 'warn'); return; }
  zv.takeInvite();
  if (S.onboarding) {
    $('#w-code').value = U.inviteLink(srv.code);
    $('#w-hint').textContent = 'Приглашение получено — осталось ввести ник';
    if ($('#w-name').value.trim()) $('#wf').requestSubmit(); else $('#w-name').focus();
    return;
  }
  const cur = S.server;
  if (cur && cur.host === srv.host && cur.port === srv.port && cur.key === srv.key) { toast('Вы уже на этом сервере', 'ok'); return; }
  S.inviteDraft = srv.code;
  openSettings('server');
  toast('Это приглашение на другой сервер. Нажмите «Подключиться», чтобы перейти', 'warn', null, 8000);
}
boot();
