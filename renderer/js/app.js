// Rumpus — интерфейс: комнаты, голос, чат, файлы, настройки.
import { Net } from './net.js';
import { Mic, AUDIO_DEFAULTS, listDevices } from './audio.js';
import { Voice } from './voice.js';
import { Sounds } from './sounds.js';
import { createSfx } from './sfx.js';
import { icon } from './icons.js';
import * as U from './util.js';
import { createView } from './view.js';
import { createPlus } from './plus.js';
import { createTalk } from './talk.js';
import { createStick } from './stick.js';
import { createEve } from './eve.js';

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
  chats: new Map(), unread: new Map(), at: new Set(), gathers: [], speaking: new Set(), typing: new Map(),
  pending: [], sending: false, editing: null, topics: new Map(), bgUp: new Map(), packs: [], later: [], reminds: [],
  filesKey: '', maxFile: 500 * 1048576,
  muted: false, deaf: false, focused: document.hasFocus(),
  unlockWait: new Map(), createNonce: null, lastState: '', onboarding: false,
  speakingSeen: new Set(), pttHeld: false,
  dms: [], rec: null, cam: null, camEls: new Map(), replyTo: null, readSent: {}, ring: null, calling: null,
  role: null, info: null, bg: new Map(), afterWelcome: null, admin: null, adminBody: null,
};

let sfx = null; // настройка звуков и мелодий (js/sfx.js)
let plus = null; // упоминания, сборы в игру, «Момент», рисование (js/plus.js)
let talk = null; // виды комнат, темы, отложенные сообщения (js/talk.js)
let stick = null; // стикеры и паки (js/stick.js)
let eve = null; // итоги вечера (js/eve.js)
let view = null; // всё видимое: расположение, темы, карточки, нижняя полоса (js/view.js)

const user = (id) => S.users.find((u) => u.id === id);
// личный чат выглядит для остального кода как комната с пометкой dm
function dmConv(id) {
  const d = S.dms.find((x) => x.id === id);
  if (!d) return null;
  if (d.group) {
    const others = d.members.filter((x) => x.id !== S.me?.id);
    const on = others.filter((x) => user(x.id));
    return { id: d.id, name: d.name, dm: true, group: true, members: d.members, by: d.by, with: { id: '', name: d.name, color: d.color, group: true }, online: on.length > 0, onCount: on.length, access: true, locked: false, lastTs: d.lastTs, bg: d.bg };
  }
  const live = user(d.with.id);
  const w = live ? { id: live.id, name: live.name, color: live.color } : d.with;
  return { id: d.id, name: w.name, dm: true, with: w, online: !!live, access: true, locked: false, lastTs: d.lastTs, bg: d.bg };
}
const room = (id) => S.rooms.find((r) => r.id === id) || talk?.conv(id) || dmConv(id);
const dmById = (id) => S.dms.find((d) => d.id === id);
const REACTS = ['👍', '❤️', '😂', '😮', '😢', '🔥', '👎', '🎉', '🤔', '👀'];
const hiddenSet = (id) => new Set((S.cfg.hidden || {})[id] || []);
const chat = (id) => { if (!S.chats.has(id)) S.chats.set(id, { list: [], more: false, loaded: false, loading: false }); return S.chats.get(id); };
const canUse = (r) => r && !r.banned && (!r.locked || r.access);
const MOBILE = !!zv.mobile;
const fileUrl = (id, dl) => `${net.base}/f/${id}?k=${encodeURIComponent(S.filesKey)}${dl ? '&dl=1' : ''}`;
const saveCfg = (patch) => { Object.assign(S.cfg, patch); zv.cfgSet(patch); };
const saveReadSoon = U.debounce(() => zv.cfgSet({ lastRead: S.cfg.lastRead }), 800);

// ---------- серверы: у каждого свои пароли комнат, прочитанное и последняя комната ----------
const PER = ['roomPass', 'lastRead', 'lastRoom', 'hidden', 'notif', 'myTopics'];
const LV = { owner: 3, admin: 2, mod: 1 };
const ROLE_NAME = { owner: 'владелец', admin: 'админ', mod: 'модератор' };
const curEntry = () => (S.cfg.servers || []).find((e) => e.id === S.cfg.cur);
const entryById = (id) => (S.cfg.servers || []).find((e) => e.id === id);
const srvBase = (e) => e?.info?.name || e?.name || e?.srv?.host || 'Сервер';
// одинаковые названия и цвета у разных серверов путают: второй «Rumpus» показываем как «Rumpus 2» и другим цветом
const srvTwin = (e, f) => { const l = S.cfg?.servers || []; let n = 0; for (const x of l) { if (x.id === e.id) break; if (f(x) === f(e)) n++; } return n; };
const srvName = (e) => { const n = e ? srvTwin(e, srvBase) : 0; return srvBase(e) + (n ? ` ${n + 1}` : ''); };
const SRV_COL = ['#c98d58', '#6fb6ff', '#46d17e', '#c89bff', '#ffd166', '#ff8fab'];
const srvCol0 = (e) => { const c = (e?.info?.color || '').toLowerCase(); return !c || c === '#f0893b' ? SRV_COL[0] : c; }; // #f0893b: цвет по умолчанию у серверов до смены стиля
const srvColor = (e) => { const c = srvCol0(e), n = e ? srvTwin(e, srvCol0) : 0; if (!n) return c; const used = new Set((S.cfg.servers || []).map(srvCol0)), free = SRV_COL.filter((x) => !used.has(x)); return free[(n - 1) % (free.length || 1)] || c; };
const roleLvl = (r) => (r ? LV[r] ?? (String(r).startsWith('t:') && S.info?.roles?.titles?.[r.slice(2)] ? S.info.roles.titles[r.slice(2)].lvl || 0.5 : 0) : 0);
const myLvl = () => roleLvl(S.role);
// права: у каждой должности свой набор, сервер присылает их в server_info
const PERM_NAMES = [
  ['voice_kick', 'Выгонять из голосовых комнат'], ['voice_mute', 'Выключать микрофон другим'], ['room_ban', 'Закрывать доступ в комнаты'],
  ['kick', 'Выгонять с сервера на 5 минут'], ['ban', 'Блокировать на сервере'], ['msg_del', 'Удалять чужие сообщения'],
  ['rooms', 'Создавать и менять любые комнаты'], ['events', 'Удалять чужие события'], ['assets', 'Добавлять эмодзи и звуки сервера'],
  ['invite', 'Приглашать людей'], ['settings', 'Настройки сервера и ссылки-приглашения'], ['roles', 'Назначать должности ниже своей'],
  ['stats', 'Смотреть состояние сервера'],
];
function permsOfRole(r) {
  if (!r) return [];
  if (r === 'owner') return PERM_NAMES.map(([k]) => k);
  if (r === 'admin' || r === 'mod') return S.info?.roles?.perms?.[r] || [];
  return (String(r).startsWith('t:') && S.info?.roles?.titles?.[r.slice(2)]?.perms) || [];
}
const myCan = (p) => !S.info?.managed || S.role === 'owner' || permsOfRole(S.role).includes(p);
const hasAnyPerm = () => S.role === 'owner' || permsOfRole(S.role).length > 0;
const ROLE_COLOR = { owner: '#ffa45e', admin: '#8fc6ff', mod: '#46d17e' };
function roleInfo(r) {
  if (!r) return null;
  if (String(r).startsWith('t:')) { const t = S.info?.roles?.titles?.[r.slice(2)]; return t ? { name: t.name, color: t.color } : null; }
  const st = S.info?.roles?.style?.[r] || {};
  return { name: st.name || ROLE_NAME[r] || r, color: st.color || ROLE_COLOR[r] || '#a4aab6' };
}
// значок должности: цвет и название задаются в управлении сервером
function roleTag(r) { const i = roleInfo(r); return i ? ` <span class="role" data-nt style="color:${esc(i.color)};background:${esc(i.color)}22">${esc(String(r).startsWith('t:') || S.info?.roles?.style?.[r]?.name ? i.name : globalThis.ZV_LANG?.tr?.(i.name) || i.name)}</span>` : ''; }
const roleOf = (id) => user(id)?.role ?? (S.members || []).find((m) => m.id === id)?.role ?? null;
const saveServers = () => saveCfg({ servers: S.cfg.servers });
const newEntry = (srv, name = '') => ({ id: U.uid(), name, srv, secret: U.uid() + U.uid(), st: {} });
const helloFor = (e) => () => ({ pass: e.srv.key, id: S.me.id, secret: e.secret, owner: e.srv.owner || undefined, name: S.me.name, color: S.me.color, ver: 1, ...(avFor(e) && S.me.avTs ? { av: avFor(e), avTs: S.me.avTs } : {}) });

// ---------- аватарка: герой, буквы на цвете или своя картинка ----------
// S.me.av: 'h:имя' | 'c' (буквы) | 'p' (своя, сама картинка в S.me.pic) | '' — тогда сервер даёт героя сам.
// Своя картинка хранится на каждом сервере отдельно, поэтому у записи сервера свой номер файла avF.
const avFor = (e) => (S.me.av === 'p' ? (e.avF?.ts === S.me.avTs ? `f:${e.avF.id}` : '') : S.me.av || '');
const picBlob = async (url) => (await fetch(url)).blob();
async function sendAv(e, n, base, key) {
  let av = avFor(e);
  if (S.me.av === 'p' && !av) {
    if (!S.me.pic || !key) return;
    const ts = S.me.avTs;
    try {
      const r = await fetch(`${base}/api/upload?name=avatar.webp&w=320&h=320`, { method: 'POST', headers: { 'x-zv-key': key, 'content-type': 'image/webp' }, body: dataBlob(S.me.pic) });
      if (!r.ok || S.me.avTs !== ts) return;
      e.avF = { id: (await r.json()).id, ts }; saveServers(); av = avFor(e);
    } catch { return; } // нет связи — отправим при следующем подключении
  }
  if (av) n.send({ t: 'profile', name: S.me.name, color: S.me.color, av });
}
const dataBlob = (u) => { const [h, b] = u.split(','), s = atob(b), a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return new Blob([a], { type: /data:([^;]+)/.exec(h)[1] }); };
/** Сменили аватарку: себе сразу, всем серверам — по очереди. */
const links = () => [[curEntry(), net, S.filesKey], ...[...S.bg].map(([id, b]) => [entryById(id), b.net, b.filesKey])].filter(([e, n]) => e && n);
function setAvatar(av, pic) {
  S.me = { ...S.me, av, avTs: Math.max(Date.now(), (S.me.avTs || 0) + 1), ...(pic ? { pic } : {}) };
  saveCfg({ profile: S.me });
  sendAv(curEntry(), net, net.base, S.filesKey);
  for (const [id, b] of S.bg) sendAv(entryById(id), b.net, b.net.base, b.filesKey);
  renderAll(); renderFeed('keep'); view.tabs();
}
/** После подключения: у кого новее, того и аватарка — телефон и компьютер показывают одно и то же. */
async function syncAv(srv, e, n, base, key) {
  if (!srv || !e) return;
  const have = avFor(e), my = S.me.avTs || 0;
  if (srv.v && srv.v === have) { if (srv.ts > my) { S.me = { ...S.me, avTs: srv.ts }; if (e.avF) e.avF.ts = srv.ts; saveCfg({ profile: S.me }); } return; }
  if (S.me.av && my >= srv.ts) return sendAv(e, n, base, key);
  if (!srv.v || !srv.ts) return; // героя по умолчанию выдал сервер, сами мы ещё не выбирали
  if (!srv.v.startsWith('f:')) { S.me = { ...S.me, av: srv.v, avTs: srv.ts }; saveCfg({ profile: S.me }); return renderAll(); }
  try {
    const b = await picBlob(`${base}/f/${srv.v.slice(2)}?k=${encodeURIComponent(key)}`);
    if (!/^image\//.test(b.type) || b.size > 2e6) return;
    const pic = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(b); });
    S.me = { ...S.me, av: 'p', avTs: srv.ts, pic }; e.avF = { id: srv.v.slice(2), ts: srv.ts };
    saveCfg({ profile: S.me, servers: S.cfg.servers }); renderAll();
  } catch { /* не скачалась — покажем то, что есть */ }
}
/** Человек с другого сервера: его картинка лежит там же. */
function srvUser(u, srv) {
  const b = srv && srv !== S.cfg.cur && S.bg.get(srv);
  return b && /^f:/.test(u.av || '') ? { ...u, src: `${b.net.base}/f/${u.av.slice(2)}?k=${encodeURIComponent(b.filesKey || '')}` } : u;
}
// управлять комнатой: пока у сервера нет владельца — все; иначе создатель и модераторы
const canInvite = () => !S.info?.managed || S.info?.invitePerm === 'all' || myCan('invite') || myLvl() >= ({ all: 0, mod: 1, admin: 2 }[S.info?.invitePerm] || 0);
const canManage = (r) => !S.info?.managed || myCan('rooms') || r?.by === S.me?.id;
const cmpVer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) - (y[i] || 0); return 0; };

// лицо человека: своя картинка, герой или буквы на цвете — решает view.js
const avatar = (u, size = 36) => `<span class="av${u.group ? ' grp' : ''}" data-nt style="--f:${size / 16}rem;--c:${esc(u.color || '#888')}">${view.pic(u, size > 90 ? '' : size > 56 ? '-m' : '-s')}</span>`;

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
// кнопки «Отмена» / «Закрыть» в окнах
document.addEventListener('click', (e) => { if (e.target.closest?.('#modal [data-close]')) closeModal(); });
let modalGuard = null; // окно с работой внутри само решает, закрываться ли по Esc и «Назад»
const askClose = () => (modalGuard ? modalGuard() : closeModal());
function openModal(html, { onClose, wide, guard } = {}) {
  closeModal(); closeMenu();
  const m = $('#modal');
  m.innerHTML = html;
  m.hidden = false;
  const close = () => {
    if (modalClose !== close) return;
    modalClose = modalGuard = null;
    m.hidden = true; m.innerHTML = '';
    onClose?.();
  };
  modalClose = close; modalGuard = guard || null;
  m.onmousedown = (e) => { if (e.target === m && !guard) close(); };
  setTimeout(() => m.querySelector('[autofocus]')?.focus(), 30);
  return close;
}
function closeModal() { modalClose?.(); }

function openMenu(anchor, items, { pop, head, cls } = {}) {
  const menu = $('#menu');
  menu.className = (pop ? 'menu pop' : 'menu') + (cls ? ' ' + cls : '');
  if (typeof items === 'string') menu.innerHTML = items;
  else {
    menu.innerHTML = (head || '') + items.map((it, i) => (it === '-' ? '<div class="sep"></div>'
      : `<button type="button" data-i="${i}" class="${it.danger ? 'danger' : ''}">${it.icon ? icon(it.icon, 16) : ''}${esc(it.label)}${it.on ? `<span class="r">${icon('check', 16)}</span>` : ''}</button>`)).join('');
    menu.onclick = (e) => { const b = e.target.closest('button[data-i]'); if (!b) return; closeMenu(); items[+b.dataset.i].fn(); };
  }
  menu.hidden = false;
  menu.style.maxHeight = '';
  menu.style.left = '0px'; menu.style.top = '0px'; // мерить на свободном месте: у края окна браузер сжал бы меню
  const r = anchor.getBoundingClientRect();
  // открываем туда, где больше места; не влезает — меню ниже ростом и прокручивается внутри
  const below = innerHeight - r.bottom - 14, above = r.top - 14;
  const w = menu.offsetWidth;
  let h = menu.offsetHeight;
  const up = h > below && above > below;
  const room = up ? above : below;
  const side = pop && h > room ? (r.right + w + 16 <= innerWidth ? r.right + 8 : r.left - w - 8) : -1; // карточка человека не влезает ни сверху, ни снизу — ставим сбоку
  if (side >= 8) {
    menu.style.maxHeight = `${innerHeight - 16}px`; h = menu.offsetHeight;
    menu.style.left = `${side}px`; menu.style.top = `${Math.max(8, Math.min(r.top, innerHeight - h - 8))}px`;
    return menu;
  }
  if (h > room) { menu.style.maxHeight = `${Math.max(160, Math.min(room, innerHeight - 16))}px`; h = menu.offsetHeight; }
  const x = Math.min(r.left, innerWidth - w - 8);
  const y = Math.max(8, Math.min(up ? r.top - h - 6 : r.bottom + 6, innerHeight - h - 8));
  menu.style.left = `${Math.max(8, x)}px`; menu.style.top = `${y}px`;
  return menu;
}
function closeMenu() { const m = $('#menu'); m.hidden = true; m.innerHTML = ''; m.onclick = null; }
document.addEventListener('mousedown', (e) => { if (!$('#menu').hidden && !e.target.closest('#menu')) closeMenu(); });
function dialog({ title, text, ico, field, field2, check, ok = 'Готово', danger, onOk, onClose }) {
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
  const close = openModal(html, { onClose });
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
  if (r.banned) { toast('Модератор закрыл вам доступ в эту комнату', 'warn'); return Promise.resolve(false); }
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
      // закрыли окно без пароля (Отмена, Esc, щелчок мимо) — дальше не идём
      onClose: () => { if (!done) resolve(false); },
    });
  });
}
const newRoomDialog = () => talk.newRoom(); // вид комнаты выбирается сразу: голосовая, текстовая, обсуждения
function roomMenu(anchor, r) {
  if (r.tp) return talk.topicMenu(anchor, r);
  if (!canUse(r)) return openMenu(anchor, [{ label: 'Ввести пароль', icon: 'unlock', fn: () => selectRoom(r.id) }]);
  const inv = canInvite() ? [{ label: 'Пригласить в комнату', icon: 'users', fn: () => inviteDialog(r.id) }] : [];
  inv.push(plus.ntfItem(anchor, r));
  if (r.kind === 'forum') inv.unshift({ label: 'Новая тема', icon: 'plus', fn: () => talk.newTopic(r.id) });
  if (plus.srv() && r.kind !== 'forum') inv.push({ label: 'Собрать в игру', icon: 'gamepad', fn: () => plus.gDialog(r.id) });
  if (!canManage(r)) return openMenu(anchor, inv);
  if (r.tmp) inv.push({ label: 'Оставить комнату насовсем', icon: 'pin', fn: () => { net.send({ t: 'room_update', id: r.id, tmp: false }); toast('Комната больше не исчезнет', 'ok'); } });
  const i = S.rooms.indexOf(r);
  const cats = [...new Set(S.rooms.map((x) => x.cat).filter(Boolean))];
  const items = [...inv, ...(inv.length ? ['-'] : []),
    ...(myCan('room_ban') && S.info?.managed ? [{ label: `Кому закрыт доступ${r.bans?.length ? ` (${r.bans.length})` : ''}`, icon: 'lock', fn: () => roomBansDialog(r) }] : []),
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
  // голосовую и текстовую можно менять местами, переписка остаётся; обсуждения устроены иначе
  if (talk.srv() && r.kind !== 'forum' && !r.tmp) items.push({ label: r.kind ? 'Сделать голосовой' : 'Сделать текстовой', icon: r.kind ? 'speaker' : 'lines', fn: () => net.send({ t: 'room_update', id: r.id, kind: r.kind ? '' : 'text' }) });
  items.push({ label: r.topic ? 'Изменить описание' : 'Добавить описание', icon: 'chat', fn: () => dialog({
    title: 'Описание комнаты', text: 'Показывается в шапке комнаты. Например: «Только по делу» или «Сюда — в доту»',
    field: { label: 'Описание', value: r.topic || '', max: 200 }, ok: 'Сохранить',
    onOk: (v) => { net.send({ t: 'room_update', id: r.id, topic: v.f1.trim() }); },
  }) });
  items.push({ label: r.cat ? `Категория: ${r.cat}` : 'Положить в категорию', icon: 'folder', fn: () => dialog({
    title: 'Категория', text: cats.length ? `Уже есть: ${cats.join(', ')}. Напишите одну из них или новую. Пусто — без категории` : 'Комнаты с одной категорией идут в списке вместе под общим заголовком. Пусто — без категории',
    field: { label: 'Категория', value: r.cat || '', max: 40, placeholder: 'Например, Игры' }, ok: 'Сохранить',
    onOk: (v) => { net.send({ t: 'room_update', id: r.id, cat: v.f1.trim() }); },
  }) });
  if (i > 0) items.push({ label: 'Поднять выше', icon: 'arrowDown', fn: () => net.send({ t: 'room_update', id: r.id, move: -1 }) });
  if (i < S.rooms.length - 1) items.push({ label: 'Опустить ниже', icon: 'arrowDown', fn: () => net.send({ t: 'room_update', id: r.id, move: 1 }) });
  items.push('-', { label: 'Удалить комнату', icon: 'trash', danger: true, fn: () => dialog({
    title: `Удалить «${r.name}»?`, ico: 'trash', danger: true, ok: 'Удалить',
    text: r.kind === 'forum' ? 'Все темы, ответы и файлы удалятся с сервера насовсем.' : 'История чата и файлы этой комнаты удалятся с сервера насовсем.',
    onOk: () => { net.send({ t: 'room_delete', id: r.id }); },
  }) });
  openMenu(anchor, items);
}

async function selectRoom(id) {
  const r = room(id);
  if (!r) return;
  if (!canUse(r)) {
    S.sel = id; view.opened(id); renderAll();
    if (!(await askUnlock(r))) return;
  }
  if (S.sel !== id) { cancelEdit(); S.typing.delete(id); }
  S.sel = id;
  saveCfg({ lastRoom: id });
  view.opened(id);
  if (r.kind === 'forum') { // обсуждения: вместо ленты список тем
    if (r.tn > (r.topics || []).length && talk.list(id).length < r.tn) net.send({ t: 'topics', room: id });
    talk.seen(id); renderAll(); renderFeed('bottom'); return;
  }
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
  if (S.unread.has(id) || S.at.has(id)) { S.unread.delete(id); S.at.delete(id); renderRooms(); updateUnread(); }
}
function updateUnread() {
  let n = 0;
  // комнаты без уведомлений в общий счёт не идут
  for (const [id, v] of S.unread) n += v > 0 && plus.loud(id, S.at.has(id)) ? v : 0;
  for (const [sid, b] of S.bg) for (const [id, v] of b.unread) n += plus.loud(id, false, entryById(sid)?.st) ? v : 0;
  zv.setUnread(n);
  renderServers();
  document.title = n ? `(${n}) Rumpus` : 'Rumpus';
}

// ---------- голос ----------
// куда идёт звук на телефоне: громкая связь или динамик у уха; наушники Android выбирает сам
async function setRoute(route) {
  S.route = route;
  const res = await zv.audioRoute(route);
  S.headset = !!res?.headset;
  renderVpanel(); renderStage();
}
function routeBtn(cls, size) {
  if (!zv.audioRoute || !S.voiceRoom) return '';
  const sp = S.route === 'speaker';
  return `<button type="button" class="${cls}${sp ? ' on' : ''}" data-route title="${sp ? 'Громкая связь — нажмите, чтобы слушать у уха' : 'Динамик у уха — нажмите для громкой связи'}">${icon(sp ? 'speaker' : 'phone', size)}</button>`;
}
document.addEventListener('click', (e) => { if (e.target.closest?.('[data-route]')) setRoute(S.route === 'speaker' ? 'earpiece' : 'speaker'); });
async function joinVoice(id, { video = false } = {}) {
  const r = room(id);
  if (!r || S.joining) return;
  if (r.kind) return selectRoom(id); // в текстовых и обсуждениях голоса нет
  if (!canUse(r) && !(await askUnlock(r))) return;
  if (S.voiceRoom === id) return;
  if (S.voiceRoom) leaveVoice(true);
  if (net.state !== 'online') return toast('Нет связи с сервером', 'warn');
  S.joining = true; renderAll();
  const ok = await mic.use('voice');
  if (!ok) toast('Микрофон не найден или запрещён — вас не слышно, но вы слышите остальных. Проверьте «Настройки → Голос и звук».', 'warn', { label: 'Настройки', fn: () => openSettings('voice') }, 8000);
  mic.setMuted(S.muted || S.deaf);
  voice.setDeaf(S.deaf);
  S.voiceRoom = id; S.joinedAt = Date.now(); if (!r.dm) saveCfg({ lastVoice: id });
  voice.start(id);
  net.send({ t: 'join_voice', room: id, muted: S.muted, deaf: S.deaf, video });
  S.lastState = '';
  sendState();
  sounds.join(); sounds.warm();
  S.joining = false;
  zv.inCall?.(true);
  // телефон: голосовой звонок в личке — к уху, видео и комнаты — на громкую (как в Telegram)
  if (zv.audioRoute) setRoute(r.dm && !video ? 'earpiece' : 'speaker');
  voice.sync(S.users);
  if (r.dm) startCalling(r);
  renderAll();
  plus.momStart(); plus.momWatch();
  if (video) startCam();
}
function leaveVoice(silent) {
  stopMovie(true);
  if (!S.voiceRoom) return;
  net.send({ t: 'leave_voice' });
  if (S.rc) rcEnd(false);
  stopShare(true); closeWatch(); stopCam(true); recordStop(); plus.momStop();
  if (S.quiet) { S.quiet = false; voice.setQuiet(1); zv.quiet?.(false); }
  S.whisper = null; S.whispers = new Set(); S.wt = null;
  stopCalling();
  zv.inCall?.(false);
  if (zv.audioRoute) { zv.audioRoute('off'); S.route = null; }
  voice.stop();
  S.voiceRoom = null;
  S.stageBig = false; S.callSince = 0; S.callSwap = false; S.focusCam = null;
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
  const st = { muted: S.muted, deaf: S.deaf, problem: currentProblem(), screen: !!S.share, cam: !!S.cam, rec: !!S.rec2, pc: !MOBILE && !!zv.rc, mom: plus.momLive() || undefined, noink: (S.share && (MOBILE || S.cfg.share?.ink === false)) || undefined };
  const key = JSON.stringify(st);
  if (key === S.lastState) return;
  if (net.send({ t: 'state', ...st })) S.lastState = key;
}
function setMuted(m) {
  if (!m && S.smuted) { toast('Модератор выключил вам микрофон в этой комнате', 'warn'); return; }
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
voice.onChange(() => renderStage());
setInterval(() => { if (S.voiceRoom) { sendState(); renderVpanel(); } }, 2000);

// ---------- «Тише всех»: одной кнопкой приглушить всех на заданные проценты и ею же вернуть ----------
const quietPct = () => Math.max(10, Math.min(100, S.cfg.audio.quiet ?? 70));
function setQuiet(on) {
  on = !!on && !!S.voiceRoom;
  if (on === !!S.quiet) return;
  S.quiet = on;
  voice.setQuiet(on ? 1 - quietPct() / 100 : 1, S.cfg.audio.quietScr);
  if (on) sounds.quiet(); else if (S.voiceRoom) sounds.unquiet();
  zv.quiet?.(on); renderAll(); updateOverlay();
}
/** Проценты и «звук показа тоже» меняются на слух, сразу. */
function quietCfg(patch) { updateAudio(patch); if (S.quiet) voice.setQuiet(1 - quietPct() / 100, S.cfg.audio.quietScr); view?.dock(); }
function applyHotkeys() {
  const k = S.cfg.keys || {};
  zv.hotkeys.set({ ptt: S.cfg.audio.mode === 'ptt' ? k.ptt || null : null, mute: k.mute || null, deaf: k.deaf || null, quiet: k.quiet || null, moment: k.moment || null });
}
zv.onHotkey(({ action, down, toggle }) => {
  if (action === 'ptt') { mic.setPtt(down); S.pttHeld = down; renderVpanel(); return; }
  if (action === 'quiet' && S.cfg.audio.quietHold && !toggle) { setQuiet(down); return; }
  if (!down) return;
  if (action === 'quiet') setQuiet(!S.quiet);
  if (action === 'mute') setMuted(!S.muted);
  if (action === 'deaf') setDeaf(!S.deaf);
  if (action === 'moment') plus.momSave();
});

// ---------- отрисовка ----------
// что изменилось — решает view.js: одинаковое он не перерисовывает, поэтому звать можно часто
function renderAll() { if (!!S.voiceRoom !== S.inCallSent) { S.inCallSent = !!S.voiceRoom; zv.setInCall?.(S.inCallSent); } renderWatch(); updateOverlay(); renderTitle(); view?.render(); renderPeople(); renderComposer(); refreshCf(); }
const soon = () => view?.soon();
const renderRooms = soon, renderDms = soon, renderHeader = soon, renderStage = soon, renderEvents = soon;
const renderVpanel = () => view?.dock();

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
    id_taken: ['bad', 'На этом сервере ваш профиль занят другим устройством'],
    banned: ['bad', 'Вас заблокировали на этом сервере'],
    kicked: ['bad', 'Вас выгнали с сервера на 5 минут'],
  }[net.state] || ['', ''];
  const btn = net.state === 'badpass' ? '<button type="button" id="srv-fix">Сменить код</button>'
    : net.state === 'replaced' ? '<button type="button" id="srv-fix">Подключиться здесь</button>' : '';
  $('#srv').dataset.st = st[0];
  $('#srv').innerHTML = `<span class="dot ${st[0]}"></span><span>${esc(st[1])}</span>${btn}`;
  const fix = $('#srv-fix');
  if (fix) fix.onclick = () => (net.state === 'badpass' ? openSettings('server') : start());
  renderServers();
}

// группа: «идёт звонок · 2», «3 участника · 1 в сети»
function groupSub(r) {
  const inCall = S.users.filter((u) => u.voice === r.id).length;
  if (inCall) return S.voiceRoom === r.id ? `звонок · ${inCall}` : `идёт звонок · ${inCall}`;
  return `${r.members.length} ${U.plural(r.members.length, 'участник', 'участника', 'участников')}${r.onCount ? ` · ${r.onCount} в сети` : ''}`;
}
function openDm(uid) {
  if (uid === S.me.id) return;
  const ex = S.dms.find((d) => d.with.id === uid);
  if (ex) return selectRoom(ex.id);
  S.dmWant = uid;
  net.send({ t: 'dm_open', with: uid });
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
function renderCall(st, r, list) {
  const me = list.find((u) => u.id === S.me.id) || S.me;
  const other = list.find((u) => u.id !== S.me.id);
  const partner = other || r.with;
  const oCam = !!other?.cam, mCam = !!S.cam;
  if (!other) S.callSince = 0; else if (!S.callSince) S.callSince = Date.now();
  if (!mCam || !oCam) S.callSwap = false;
  const mainMe = S.callSwap || (mCam && !oCam && !other); // пока собеседник не ответил — своя камера крупно
  const mainCam = mainMe ? mCam : oCam;
  const pipId = mainMe ? (oCam ? partner.id : null) : (mCam ? S.me.id : null);
  const mainU = mainMe ? me : partner;
  const wasIdle = st.classList.contains('idle');
  st.className = 'stage call' + (mainCam ? ' has-video' : '') + (mainCam && wasIdle ? ' idle' : '');
  const status = !other ? 'звоним…' : other.muted ? 'микрофон выключен' : '';
  const time = `<span class="call-time"${status ? '' : ` data-since="${S.callSince || 0}"`}>${status || '00:00'}</span>`;
  const html = `<div class="call-main">
      ${mainCam ? `<div class="call-video" data-cam="${mainU.id}"></div>` : `<div class="call-who" data-w="${partner.id}">${avatar(partner, 176)}<b data-nt>${esc(partner.name)}</b>${time}</div>`}
      ${mainCam ? `<div class="call-top"><b data-nt>${esc(mainU.name)}</b>${mainMe ? '<span>(вы)</span>' : ''}${time}</div>` : ''}
      ${other?.screen && other.id !== S.me.id ? `<button type="button" class="call-share${S.watch === other.id ? ' on' : ''}" data-watch="${other.id}">${icon('screen', 16)}${S.watch === other.id ? 'Скрыть экран собеседника' : `${esc(other.name)} показывает экран — смотреть`}</button>` : ''}
      ${pipId ? `<div class="call-pip ${S.pipCorner || 'br'}" data-cam="${pipId}" data-pip title="Поменять местами"></div>` : ''}
      <div class="call-ctl">
        <button type="button" data-cc="mic" class="${S.muted || S.deaf ? 'off' : ''}" title="${S.muted ? 'Включить микрофон' : 'Выключить микрофон'}">${icon(S.muted || S.deaf ? 'micOff' : 'mic', 20)}</button>
        ${routeBtn('', 20)}
        <button type="button" data-cc="cam" class="${S.cam ? '' : 'off'}" title="${S.cam ? 'Выключить камеру' : 'Включить камеру'}">${icon(S.cam ? 'video' : 'videoOff', 20)}</button>
        ${MOBILE ? '' : `<button type="button" data-cc="share" class="${S.share ? 'on' : ''}" title="${S.share ? 'Остановить показ экрана' : 'Показать экран'}">${icon(S.share ? 'screenOff' : 'screen', 20)}</button>`}
        <button type="button" data-cc="big" title="${S.stageBig ? 'Свернуть — показать чат' : 'Развернуть на всё окно'}">${icon(S.stageBig ? 'mini' : 'max', 20)}</button>
        <button type="button" data-cc="hang" class="hang" title="Завершить звонок">${icon('hang', 26)}</button>
      </div>
    </div>`;
  if (st._ch !== html) { st._ch = html; st.innerHTML = html; }
  placeCams(st);
  tickCallTime();
  if (mainCam && !wasIdle && !ctlTimer) ctlTimer = setTimeout(() => { ctlTimer = null; st.classList.add('idle'); }, 3000);
}
// таймер звонка «03:12» и автоскрытие кнопок, когда видео и мышь не двигается
function tickCallTime() {
  for (const el of document.querySelectorAll('.call-time[data-since]')) {
    const t = +el.dataset.since;
    if (!t) continue;
    const sec = Math.floor((Date.now() - t) / 1000);
    el.textContent = `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
  }
}
setInterval(tickCallTime, 1000);
let ctlTimer = null;
// имя, время и кнопки поверх видео прячутся через 3 с; движение мыши или касание — показывают снова
const wakeCall = (e) => {
  const st = e.target.closest?.('.stage.call.has-video');
  if (!st) return;
  st.classList.remove('idle'); clearTimeout(ctlTimer);
  ctlTimer = setTimeout(() => { ctlTimer = null; st.classList.add('idle'); }, 3000);
};
document.addEventListener('pointermove', wakeCall);
document.addEventListener('pointerdown', wakeCall);
// окошко своей камеры можно перетащить в любой угол; щелчок — поменять местами
document.addEventListener('pointerdown', (e) => {
  const pip = e.target.closest('[data-pip]');
  if (!pip) return;
  const box = pip.parentElement.getBoundingClientRect();
  const r0 = pip.getBoundingClientRect();
  const sx = e.clientX, sy = e.clientY;
  let moved = false;
  pip.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const dx = ev.clientX - sx, dy = ev.clientY - sy;
    if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
    if (!moved) return;
    pip.style.left = `${r0.left - box.left + dx}px`; pip.style.top = `${r0.top - box.top + dy}px`;
    pip.style.right = 'auto'; pip.style.bottom = 'auto'; pip.classList.add('drag');
  };
  const up = (ev) => {
    pip.removeEventListener('pointermove', move); pip.removeEventListener('pointerup', up);
    if (!moved) { S.callSwap = !S.callSwap; renderStage(); return; }
    const cx = ev.clientX - box.left, cy = ev.clientY - box.top;
    S.pipCorner = (cy < box.height / 2 ? 't' : 'b') + (cx < box.width / 2 ? 'l' : 'r');
    pip.removeAttribute('style'); pip.classList.remove('drag');
    pip.className = `call-pip ${S.pipCorner}`;
  };
  pip.addEventListener('pointermove', move); pip.addEventListener('pointerup', up);
});
function stageAction(e) {
  const cc = e.target.closest('[data-cc]');
  const big = e.target.closest('[data-stbig]');
  const fo = e.target.closest('[data-focus]');
  if (fo) { e.stopPropagation(); S.focusCam = S.focusCam === fo.dataset.focus ? null : fo.dataset.focus; renderStage(); return; }
  if (big) { S.stageBig = !S.stageBig; renderStage(); return; }
  if (!cc) return;
  const a = cc.dataset.cc;
  if (a === 'mic') setMuted(!S.muted);
  else if (a === 'cam') (S.cam ? stopCam() : startCam());
  else if (a === 'share') (S.share ? stopShare() : openSharePicker());
  else if (a === 'big') { S.stageBig = !S.stageBig; renderStage(); }
  else if (a === 'hang') leaveVoice();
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
    v.addEventListener('resize', () => fitCam(v));
    v.addEventListener('loadedmetadata', () => fitCam(v));
    S.camEls.set(id, v);
  }
  if (v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
  return v;
}
// плитка принимает форму видео: вертикальное с телефона не обрезается в горизонтальную рамку
function fitCam(v) {
  const w = v.videoWidth, h = v.videoHeight;
  if (!w || !h) return;
  const host = v.closest('.tile, .call-pip');
  if (!host) return;
  host.style.setProperty('--ar', `${w} / ${h}`);
  host.classList.toggle('portrait', h > w);
  const uid = host.dataset.uid;
  if (uid && (S.camAr = S.camAr || {})[uid] !== w / h) { S.camAr[uid] = w / h; view?.fit(); }
}
// перетаскивание плиток и изменение размера за уголок
document.addEventListener('dragstart', (e) => { const t = e.target.closest?.('[data-drag]'); if (t) { e.dataTransfer.setData('text/zv-tile', t.dataset.drag); e.dataTransfer.effectAllowed = 'move'; t.classList.add('dragging'); } });
document.addEventListener('dragend', (e) => { e.target.closest?.('[data-drag]')?.classList.remove('dragging'); });
document.addEventListener('dragover', (e) => { const t = e.target.closest?.('[data-drag]'); if (t && e.dataTransfer.types.includes('text/zv-tile')) e.preventDefault(); });
document.addEventListener('drop', (e) => {
  const t = e.target.closest?.('[data-drag]');
  const from = e.dataTransfer.getData('text/zv-tile');
  if (!t || !from || from === t.dataset.drag) return;
  e.preventDefault();
  const ord = S.tileOrder; const i = ord.indexOf(from); const j = ord.indexOf(t.dataset.drag);
  if (i < 0 || j < 0) return;
  ord.splice(i, 1); ord.splice(j, 0, from);
  renderStage();
});
document.addEventListener('pointerdown', (e) => {
  const h = e.target.closest('[data-rs]');
  if (!h) return;
  e.preventDefault(); e.stopPropagation();
  const tile = h.closest('.tile'); const id = h.dataset.rs;
  S.tileK = S.tileK || {};
  const k0 = S.focusCam === id ? 2.4 : S.tileK[id] || 1; const h0 = tile.getBoundingClientRect().height; const y0 = e.clientY;
  if (S.focusCam === id) S.focusCam = null;
  h.setPointerCapture(e.pointerId);
  const move = (ev) => { const k = Math.max(0.6, Math.min(3.2, k0 * (h0 + ev.clientY - y0) / h0)); S.tileK[id] = k; view?.fit(); };
  const up = () => { h.removeEventListener('pointermove', move); h.removeEventListener('pointerup', up); };
  h.addEventListener('pointermove', move); h.addEventListener('pointerup', up);
});
function placeCams(st) {
  const seen = new Set();
  // камера открыта на весь экран: её видео живёт в #camfull, плитку не трогаем
  if (S.camFull) {
    if (st.querySelector(`[data-cam="${S.camFull}"]`) && camEl(S.camFull)) seen.add(S.camFull);
    else camFullClose(true);
  }
  for (const box of st.querySelectorAll('[data-cam]')) {
    if (box.dataset.cam === S.camFull) continue;
    const v = camEl(box.dataset.cam);
    if (v) { box.append(v); seen.add(box.dataset.cam); fitCam(v); if (v.paused) v.play().catch(() => {}); }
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
  voice.setCam(track); sounds.camOn();
  sendState(); renderAll();
}
function stopCam(silent) {
  if (!S.cam) return;
  S.cam.getTracks().forEach((t) => t.stop());
  S.cam = null;
  voice.setCam(null);
  sendState();
  if (!silent) { sounds.camOff(); renderAll(); }
}

function renderPeople() {
  if (!S.me || $('#people').hidden) return;
  const q = ($('#p-q')?.value || '').trim().toLowerCase();
  if (q) return renderSearch(q);
  const list = [...S.users].sort((a, b) => (!!b.voice - !!a.voice) || a.name.localeCompare(b.name, 'ru'));
  $('#people-list').innerHTML = favsHtml() + `<span class="eyebrow">В сети — ${list.length}</span>` + list.map((u) => {
    let line = u.mode === 'dnd' ? 'не беспокоить' : u.mode === 'away' ? 'отошёл(ла)' : 'в сети', c = '';
    if (u.stext && !u.voice) line = u.mode ? `${line} · ${u.stext}` : u.stext;
    if (u.problem && u.voice) { line = PROBLEM_TEXT[u.problem].toLowerCase(); c = 'w'; }
    else if (u.voice && u.voice.startsWith('dm_')) line = 'в личном звонке';
    else if (u.voice) { const r = room(u.voice); line = r?.dm ? 'разговаривает' : `в комнате «${r ? r.name : ''}»`; }
    if (u.stext && u.voice && !(u.problem && u.voice)) line = `${u.stext} · ${line}`; // во что играет — видно и в голосе
    const me = u.id === S.me.id;
    return `<div class="person${me ? '' : ' can-dm'}${u.mode ? ' m-' + u.mode : ''}" data-uid="${u.id}" ${me ? '' : `data-dm="${u.id}" title="Написать ${esc(u.name)} лично"`}>${avatar(u, 32)}<div><span class="pn">${esc(u.name)}${me ? ' (вы)' : ''}${roleTag(u.role)}</span><small class="${c}">${esc(line)}</small></div>
      ${me ? '' : `<span class="dm-go">${icon('chat', 15)}</span>`}</div>`;
  }).join('') + offlineHtml();
}
// участники сервера не в сети — им тоже можно написать, прочитают, когда зайдут
function offlineHtml() {
  const on = new Set(S.users.map((u) => u.id));
  const off = (S.members || []).filter((m) => !on.has(m.id) && m.id !== S.me?.id);
  if (!off.length) return '';
  const showAll = S.offAll || off.length <= 30;
  return `<span class="eyebrow off-h">Не в сети — ${off.length}</span>` + (showAll ? off : off.slice(0, 30)).map((u) =>
    `<div class="person off can-dm" data-dm="${u.id}" title="Написать ${esc(u.name)} лично — прочитает, когда зайдёт">${avatar(u, 32)}<div><span class="pn">${esc(u.name)}${roleTag(u.role)}</span><small>${esc(U.fmtSeen(u.lastSeen))}</small></div><span class="dm-go">${icon('chat', 15)}</span></div>`).join('')
    + (showAll ? '' : `<button type="button" class="btn small off-more" id="off-more">Показать всех (${off.length})</button>`);
}
// поиск по нику: на этом сервере и на всех остальных подключённых
function renderSearch(q) {
  const hit = (u) => u.name.toLowerCase().includes(q);
  const row = (u, on, srv) => `<div class="person can-dm${on ? '' : ' off'}" data-dm="${u.id}"${srv ? ` data-srv="${esc(srv)}"` : ''} title="Написать ${esc(u.name)} лично">${avatar(srvUser(u, srv), 32)}<div><span class="pn">${esc(u.name)}</span><small>${on ? 'в сети' : esc(U.fmtSeen(u.lastSeen))}</small></div><span class="dm-go">${icon('chat', 15)}</span></div>`;
  const group = (title, online, members, srv) => {
    const on = new Set(online.map((u) => u.id));
    const seen = new Set();
    const all = [...online, ...members].filter((u) => u.id !== S.me.id && !seen.has(u.id) && seen.add(u.id) && hit(u));
    all.sort((a, b) => (on.has(b.id) - on.has(a.id)) || a.name.localeCompare(b.name));
    return all.length ? `<span class="eyebrow">${esc(title)} — ${all.length}</span>` + all.slice(0, 50).map((u) => row(u, on.has(u.id), srv)).join('') : '';
  };
  const cur = (S.cfg.servers || []).find((e) => e.id === S.cfg.cur);
  let html = group(cur ? srvName(cur) : 'Этот сервер', S.users, S.members || [], '');
  for (const e of S.cfg.servers || []) {
    const b = e.id !== S.cfg.cur && S.bg.get(e.id);
    if (b) html += group(srvName(e), b.online || [], b.members || [], e.id);
  }
  $('#people-list').innerHTML = html || `<span class="hint p-none">Никого с ником «${esc(q)}» нет ни на одном сервере</span>`;
}
document.addEventListener('input', (e) => { if (e.target.id === 'p-q') renderPeople(); });
document.addEventListener('click', (e) => { if (e.target.closest?.('#off-more')) { S.offAll = true; renderPeople(); } });

const renderSpeaking = () => view?.say();

function renderComposer() {
  const r = room(S.sel);
  const ok = r && canUse(r) && r.kind !== 'forum' && !talk.shut(r);
  $('#composer').hidden = !ok; talk.bar();
  const ph = MOBILE ? (r ? 'Сообщение' : '') : r ? (r.dm ? `Написать ${r.name}` : r.tp ? 'Ответить в теме' : `Написать в «${r.name}»`) : '';
  const box = $('#msg'); if (box._ph !== ph) { box._ph = ph; box.placeholder = ph; box.title = MOBILE ? '' : 'Enter — отправить, Shift+Enter — новая строка'; }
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
  if (r?.dm && !r.group && mine) {
    const d = dmById(m.room) || {};
    const st = m.ts <= (d.otherRead || 0) ? 'read' : m.ts <= (d.otherDelivered || 0) ? 'got' : 'sent';
    tick = `<span class="tick ${st}" title="${{ read: 'Прочитано', got: 'Доставлено', sent: 'Отправлено' }[st]}">${st === 'sent' ? '✓' : '✓✓'}</span>`;
  }
  const rp = m.reply ? `<button type="button" class="reply-q" data-jump="${m.reply.id}" style="--c:${esc(m.reply.author.color)}"><b>${esc(m.reply.author.name)}</b><span>${esc(U.plain(m.reply.text) || { voice: 'Голосовое сообщение', photo: 'Фото', video: 'Видео', file: m.reply.fname || 'Файл', sticker: 'Стикер', eve: 'Итоги вечера' }[m.reply.kind] || 'Сообщение')}</span></button>` : '';
  const fw = m.fwd ? `<div class="fwd">${icon('send', 12, 2.4)}Переслано от <b style="color:${esc(m.fwd.color)}">${esc(m.fwd.name)}</b></div>` : '';
  const rs = Object.entries(m.reactions || {}).filter(([, l]) => l.length);
  const reacts = rs.length ? `<div class="reacts">${rs.map(([e, l]) => `<button type="button" class="react${l.includes(S.me.id) ? ' mine' : ''}" data-react="${e}" title="${esc(l.map((id) => user(id)?.name || (id === m.author.id ? m.author.name : '…')).join(', '))}">${e}<b>${l.length}</b></button>`).join('')}</div>` : '';
  const cont2 = cont && !m.reply && !m.fwd && !m.eve;
  // в личке имя и так в шапке, у своих сообщений — тем более
  const head = !cont2 && !mine && !(r?.dm && !r.group) && !(m.eve && !m.fwd);
  return `<div class="msg${cont2 ? ' cont' : ''}${mine ? ' me' : ''}${m.pin ? ' pinned' : ''}${plus.atMe(m) ? ' hit' : ''}${S.editing === m.id ? ' editing' : ''}${S.replyTo?.id === m.id ? ' replying' : ''}${m.st ? ' stm' : ''}${m.eve ? ' ekw' : ''}" data-id="${m.id}">
    ${cont2 || mine || m.eve ? '' : `<span class="msg-av" data-who="${m.author.id}">${avatar(m.author, 34)}</span>`}
    <div class="msg-body" style="--c:${esc(m.author.color || '#888')}">
      ${head ? `<div class="mh"><b>${esc(m.author.name)}</b>${r && !r.dm ? roleTag(roleOf(m.author.id)) : ''}</div>` : ''}
      ${fw}${rp}
      ${m.eve ? eve.html(m) : ''}${m.text && !m.eve ? `<div class="mt">${emojify(U.fmt(m.text, m.at, S.me.id), m.text)}${m.edited ? ' <span class="edited">(изменено)</span>' : ''}</div>` : ''}
      ${m.st ? stick.html(m) : ''}
      ${m.poll ? pollHtml(m) : ''}
      ${plus.linkHtml(m)}
      ${m.voice?.mom ? `<div class="mom-h">${icon('clock', 14)}<span>Момент разговора</span> · <span data-nt>${esc(m.voice.mom.join(', '))}</span></div>` : ''}
      ${files ? `<div class="atts">${files}</div>` : ''}
      ${reacts}
      <span class="at">${m.pin ? `<span class="pin-b" title="Закрепил(а) ${esc(m.pin.by)}">${icon('pin', 12)}</span>` : ''}<time title="${new Date(m.ts).toLocaleString(globalThis.ZV_LANG?.locale || 'ru-RU')}">${U.fmtTime(m.ts)}</time>${tick}</span>
    <div class="actions">
      <button type="button" data-act="react" title="Реакция">${icon('smile', 15)}</button>
      <button type="button" data-act="reply" title="Ответить">${icon('reply', 15)}</button>
      <button type="button" data-act="more" title="Ещё">${icon('dots', 15)}</button>
    </div></div>
  </div>`;
}
function feedHtml(id) {
  const r = room(id);
  const c = chat(id);
  let html = '';
  if (c.more) html += `<button type="button" class="feed-more" id="more">Загрузить ранние сообщения</button>`;
  else if (c.loaded && r?.group) html += `<div class="feed-top"><b>${esc(r.name)}</b>Начало группы. Её видят только участники: ${esc(r.members.map((x) => x.id === S.me.id ? 'вы' : (user(x.id)?.name || x.name)).join(', '))}. Кнопка «Позвонить всем» звонит каждому сразу.</div>`;
  else if (c.loaded && r?.dm) html += `<div class="feed-top"><b>${esc(r.name)}</b>Начало вашей личной переписки. Её видите только вы двое — можно слать файлы, фото и голосовые.</div>`;
  else if (c.loaded && r?.tp) html += `<div class="feed-top"><b data-nt>${esc(r.name)}</b>Тему начал(а) <span data-nt>${esc(r.tp.by.name)}</span>. Всё, что здесь напишут, останется в ней.</div>`;
  else if (c.loaded) html += `<div class="feed-top"><b data-nt>${esc(r?.name || '')}</b>Здесь начинается история комнаты. Пишите, кидайте фото и файлы до ${Math.round(S.maxFile / 1048576)} МБ.</div>`;
  let prev = null;
  const hid = hiddenSet(id);
  for (const m of c.list) {
    if (hid.has(m.id)) continue;
    if (!prev || U.dayKey(prev.ts) !== U.dayKey(m.ts)) { html += `<div class="day">${U.fmtDay(m.ts)}</div>`; prev = null; }
    html += msgHtml(m, prev);
    prev = m;
  }
  if (r?.tp?.closed) html += `<div class="shut">${icon('lock', 14)}Тема закрыта, новые ответы не принимаются</div>`;
  return html;
}
function renderFeed(keep = 'auto') {
  const el = $('#feed');
  const r = room(S.sel);
  if (!r || r.kind === 'forum') { el.innerHTML = ''; return; }
  if (!canUse(r)) {
    if (r.banned) { el.innerHTML = `<div class="empty"><span class="big-ico">${icon('lock', 26)}</span><b>Доступ закрыт</b><span>Модератор закрыл вам доступ в эту комнату.</span></div>`; $('#jump').hidden = true; return; }
    el.innerHTML = `<div class="empty"><span class="big-ico">${icon('lock', 26)}</span><b>Комната закрыта паролем</b><span>Введите пароль, чтобы видеть чат и разговаривать.</span><button type="button" class="btn primary" id="unlock-here">Ввести пароль</button></div>`;
    $('#unlock-here').onclick = () => selectRoom(r.id);
    $('#jump').hidden = true;
    return;
  }
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  const prevH = el.scrollHeight, prevTop = el.scrollTop;
  el.innerHTML = `<div class="feed-in">${feedHtml(S.sel)}</div>`;
  if (keep === 'bottom' || (keep === 'auto' && atBottom)) el.scrollTop = el.scrollHeight;
  else if (keep === 'prepend') el.scrollTop = el.scrollHeight - prevH + prevTop;
  else el.scrollTop = prevTop;
  if (el.scrollHeight - el.scrollTop - el.clientHeight < 80) $('#jump').hidden = true;
}
function appendMsg(m) {
  const el = $('#feed'), inn = $('.feed-in', el);
  if (!inn) return renderFeed();
  const c = chat(m.room);
  const prev = c.list[c.list.length - 2];
  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
  if (!prev || U.dayKey(prev.ts) !== U.dayKey(m.ts)) inn.insertAdjacentHTML('beforeend', `<div class="day">${U.fmtDay(m.ts)}</div>`);
  inn.insertAdjacentHTML('beforeend', msgHtml(m, prev && U.dayKey(prev.ts) === U.dayKey(m.ts) ? prev : null));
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
function autosize() { const t = $('#msg'); t.style.height = 'auto'; t.style.height = `${Math.min(220, t.scrollHeight)}px`; }
let typingSent = 0;
function onInput() {
  autosize(); plus.atInput();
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
/** later: { ts } или { in } — не сейчас, а в это время. */
async function send(later) {
  if (!later?.ts && !later?.in) later = null;
  if (S.rec) return stopRec(true);
  const ta = $('#msg');
  const text = ta.value.trim(); plus.atClose();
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
    S.sending = false;
    if (later) { S.laterWait = net.send({ t: 'later_add', room: roomId, text, files: ids, reply: S.replyTo?.id, ...later }); return renderTray(); } // поле очистится, когда сервер ответит
    net.send({ t: 'msg', room: roomId, text, files: ids, reply: S.replyTo?.id });
  } else {
    if (later) { S.laterWait = net.send({ t: 'later_add', room: roomId, text, reply: S.replyTo?.id, ...later }); return; }
    net.send({ t: 'msg', room: roomId, text, reply: S.replyTo?.id });
  }
  clearInput();
}
function clearInput() {
  for (const it of S.pending) if (it.thumb) URL.revokeObjectURL(it.thumb);
  S.pending = []; $('#msg').value = ''; autosize(); renderTray();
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
  if (mine && m.text && !m.eve) items.push({ label: 'Изменить', icon: 'edit', fn: () => startEdit(id) });
  if (talk.srv()) {
    items.push({ label: 'Напомнить…', icon: 'clock', fn: () => talk.remindMenu(anchor, m) });
    const ph = (m.files || []).find((f) => !f.expired && /^image\/(png|webp|gif|jpeg)$/.test(f.mime)); if (ph && stick.canAdd()) items.push({ label: 'Сделать стикером', icon: 'sticker', fn: () => stick.fromPhoto(anchor, ph) });
  }
  items.push({ label: m.pin ? 'Открепить' : 'Закрепить', icon: 'pin', fn: () => net.send({ t: 'pin', room: S.sel, id, on: !m.pin }) });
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
    ...S.rooms.filter((r) => canUse(r) && r.kind !== 'forum').map((r) => ({ key: r.id, room: r.id, name: r.name, ico: icon(r.kind ? 'lines' : 'speaker', 16) })),
    ...[...S.topics.values()].filter((t) => !t.closed).sort((a, b) => (b.lastTs || b.ts) - (a.lastTs || a.ts)).slice(0, 40).map((t) => ({ key: t.id, room: t.id, name: t.title, ico: icon('topics', 16) })),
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
  if (r.group ? S.users.some((u) => u.id !== S.me.id && u.voice === r.id) : S.users.some((u) => u.id === r.with.id && u.voice === r.id)) return; // принимаем звонок, а не звоним
  S.calling = { room: r.id, answered: false };
  sounds.ringback(true);
  S.calling.timer = setTimeout(() => {
    if (S.calling?.room === r.id) { leaveVoice(true); sounds.leave(); toast(r.group ? 'Никто не ответил' : `${r.name} не отвечает`, 'warn'); }
  }, 45000);
}
function stopCalling() {
  if (!S.calling) return;
  clearTimeout(S.calling.timer);
  sounds.ringback(false);
  S.calling = null;
}
function showRing(m, srv) {
  if (S.voiceRoom === m.room) return;
  hideRing();
  S.ring = { room: m.room, from: m.from, srv };
  const sname = srv ? srvName(entryById(srv)) : '';
  if (!dnd()) sounds.ringtone(true, sfx.ringFor(m), !!S.voiceRoom);
  zv.ring?.(m.group ? `${m.group.name}: ${m.from.name}` : m.from.name, m.video);
  zv.showWindow(); zv.attention();
  const el = document.createElement('div');
  el.className = 'ring'; el.id = 'ring';
  el.innerHTML = `<div class="ring-card" role="alertdialog" aria-label="Входящий звонок">
    <div class="ring-av">${avatar(m.group ? { ...m.group, group: true } : m.from, 84)}</div>
    <b>${esc(m.group ? m.group.name : m.from.name)}</b><span>${m.group ? `${esc(m.from.name)} звонит группе${m.video ? ' · видео' : ''}` : m.video ? 'видеозвонок' : 'звонит вам'}${sname ? ` · сервер «${esc(sname)}»` : ''}${S.voiceRoom ? ' · текущий разговор завершится' : ''}</span>
    <div class="ring-btns">
      <button type="button" class="ring-no" id="ring-no" title="Отклонить">${icon('hang', 28)}</button>
      <button type="button" class="ring-yes" id="ring-yes" title="Принять без видео">${icon('phone', 24, 2.2)}</button>
      <button type="button" class="ring-yes" id="ring-vid" title="Принять с видео">${icon('video', 24, 2.2)}</button>
    </div></div>`;
  document.body.append(el);
  const accept = (video) => {
    const room2 = m.room; hideRing();
    const go = async () => {
      if (!dmById(room2)) await ensureDm(m.from.id);
      await selectRoom(room2);
      joinVoice(room2, { video });
    };
    if (srv) switchServer(srv, go); else go();
  };
  $('#ring-yes').onclick = () => accept(false);
  $('#ring-vid').onclick = () => accept(true);
  $('#ring-no').onclick = () => { (srv ? S.bg.get(srv)?.net : net)?.send({ t: 'ring_end', room: m.room, reason: 'decline' }); hideRing(); };
  if ((S.cfg.app || {}).notify !== false && !S.focused) {
    try { const n = new Notification(`${m.from.name} звонит`, { body: sname ? `Личный звонок · ${sname}` : 'Личный звонок в Rumpus', silent: true, icon: 'img/icon.png' }); n.onclick = () => zv.showWindow(); } catch { /* */ }
  }
  S.ring.timer = setTimeout(() => { if (S.ring?.room === m.room) { hideRing(); missedCall(m.room, m.from, srv); } }, 50000);
}
function hideRing() {
  if (!S.ring) return;
  clearTimeout(S.ring.timer);
  sounds.ringtone(false);
  S.ring = null;
  zv.ringEnd?.();
  $('#ring')?.remove();
}
function missedCall(roomId, from, srv) {
  const go = async () => { await selectRoom(roomId); joinVoice(roomId); };
  toast(`Пропущенный звонок от ${from?.name || 'собеседника'}${srv ? ` (${srvName(entryById(srv))})` : ''}`, 'warn', { label: 'Перезвонить', fn: () => (srv ? switchServer(srv, go) : go()) }, 12000);
}

// ---------- удаление: у себя или у всех ----------
function delDialog(id) {
  const r = room(S.sel);
  const m = chat(S.sel).list.find((x) => x.id === id);
  if (!m || !r) return;
  const forAll = m.author.id === S.me.id || r.dm || myCan('msg_del');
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
    const on = !vp.audio.paused, t = vp.audio.paused && pos === 0 ? fmtDur(dur) : fmtDur(pos), d = el.querySelector('.vdur');
    if (d.textContent !== t) d.textContent = t;
    // значок меняем только при смене состояния: если перерисовывать его каждый кадр, нажатие на паузу теряется
    if (el.classList.contains('playing') !== on) { el.classList.toggle('playing', on); const b = el.querySelector('.vplay'); b.innerHTML = icon(on ? 'pause' : 'play', 16); b.title = on ? 'Пауза' : 'Слушать'; }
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
  const out = S.cfg.audio.outputId; if (out && out !== 'default') a.setSinkId?.(out)?.catch(() => {});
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
  const b = el.querySelector('.vplay'); b.innerHTML = icon('play', 16); b.title = 'Слушать';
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
  const it = { key: U.uid(), file: blob, name: `Голосовое ${d.toLocaleDateString(globalThis.ZV_LANG?.locale || 'ru-RU')} ${U.fmtTime(d)}.webm`.replace(/[/:]/g, '-'), size: blob.size, mime: 'audio/webm', progress: 0 };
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
  const on = user(id), u = on || (S.members || []).find((x) => x.id === id);
  if (!u) return;
  const v = voice.userVol[id] || {};
  const line = on ? (on.stext || (on.mode === 'dnd' ? 'не беспокоить' : on.mode === 'away' ? 'отошёл(ла)' : 'в сети')) : U.fmtSeen(u.lastSeen);
  const ping = on && S.voiceRoom && on.voice === S.voiceRoom ? peerLine(on)[0] : '';
  const dmHere = room(S.sel)?.with?.id === id && view.chatOn();
  const top = MOBILE ? 100 : 300; // телефон: выше 100% звук шёл бы мимо эхоподавления
  const pct = Math.min(top, Math.round((v.vol ?? 1) * 100));
  const menu = openMenu(anchor, `<div class="pop-pic" data-nt style="--c:${esc(u.color || '#888')}">${view.pic(u, '')}</div>
    <div class="pop-head"><div><b data-nt>${esc(u.name)}</b>${roleTag(roleOf(id))}<small>${esc(line)}</small>${ping ? `<small>${esc(ping)}</small>` : ''}</div></div>
    <div class="pop-btns">${dmHere ? '' : `<button type="button" class="btn small" id="pv-dm">${icon('chat', 16)}Написать</button>`}${on && S.voiceRoom !== room(S.dms.find((d) => d.with?.id === id)?.id)?.id ? `<button type="button" class="btn small" id="pv-call">${icon('phone', 16)}Позвонить</button>` : ''}</div>
    <div class="pop-vol"><div class="pop-row"><span>Громкость для вас</span><output id="pv-out">${pct}%</output></div>
    <input type="range" id="pv" min="0" max="${top}" step="5" value="${pct}" style="--p:${pct * 100 / top}%" aria-label="Громкость ${esc(u.name)}">
    <div class="pop-row"><span>Заглушить для себя</span><button type="button" class="toggle" id="pv-mute" role="switch" aria-checked="${v.mute ? 'true' : 'false'}"></button></div>
    <button type="button" class="btn small" id="pv-reset">Сбросить</button>
    <div class="pop-row snr"><span>Мелодия звонка</span><button type="button" class="btn small" id="pv-ring"><span class="snv">${sfx.whoName(id)}</span>${icon('chevron', 14)}</button></div></div>
    <div class="pop-mod pop-acts">${S.voiceRoom && u.voice === S.voiceRoom && u.id !== S.me.id ? `<button type="button" class="pm" id="pv-wh">${icon('ear', 14)}${S.whisper === id ? 'Перестать шептать' : 'Шепнуть'}</button>` : ''}${rcCanAsk(u) && !S.rc ? `<button type="button" class="pm" data-rc="ask" data-uid="${u.id}">${icon('mouse', 14)}Попросить управление</button>` : S.rc?.peer === u.id ? `<button type="button" class="pm danger" data-rc="end">${icon('x', 14)}Закончить управление</button>` : ''}${u.id !== S.me.id ? `<button type="button" class="pm" id="pv-fav">${icon('star', 14)}${isFav(id) ? 'Из избранного' : 'В избранное'}</button>` : ''}</div>`, { pop: true });
  const dmb = $('#pv-dm', menu); if (dmb) dmb.onclick = () => { closeMenu(); openDm(id); };
  const cb = $('#pv-call', menu); if (cb) cb.onclick = async () => { closeMenu(); const rid = await ensureDm(id); if (rid) { await selectRoom(rid); joinVoice(rid); } };
  const wh = $('#pv-wh', menu); if (wh) wh.onclick = () => { closeMenu(); whisperTo(id); };
  const mi = modItems(u); if (mi.length) { const box = document.createElement('div'); box.className = 'pop-mod'; box.innerHTML = '<span class="lbl">Модерация</span>' + mi.map((x, i) => `<button type="button" class="pm${x.danger ? ' danger' : ''}" data-pm="${i}">${icon(x.icon, 14)}${esc(x.label)}</button>`).join(''); menu.appendChild(box); box.onclick = (e) => { const b = e.target.closest('[data-pm]'); if (!b) return; closeMenu(); mi[+b.dataset.pm].fn(); }; }
  const fv = $('#pv-fav', menu); if (fv) fv.onclick = () => { closeMenu(); toggleFav(u); };
  $('#pv-ring', menu).onclick = (e) => sfx.pick(e.currentTarget, 'who:' + id);
  const save = () => { S.cfg.userVol = voice.userVol; zv.cfgSet({ userVol: voice.userVol }); renderStage(); };
  $('#pv', menu).oninput = (e) => {
    const val = +e.target.value; e.target.style.setProperty('--p', `${val * 100 / top}%`); $('#pv-out', menu).textContent = `${val}%`;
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
// ---------- путь связи: личный выбор важнее общей настройки сервера ----------
// личный route: 'direct' | 'relay'; всё остальное (в том числе прежнее 'auto') — «как на сервере»
const myRoute = () => (['direct', 'relay'].includes(S.cfg.audio.route) ? S.cfg.audio.route : 'server');
const wantRelay = () => {
  if (S.test?.relay) return true;
  if (S.info?.turn === false) return false; // на сервере нет ретранслятора — через него связи не будет
  const r = myRoute();
  return (r === 'server' ? S.info?.route : r) === 'relay';
};
/** Применить путь связи; если уже в разговоре — переключаем на ходу. Вернёт true, если путь сменился. */
function applyRoute(everyone = false) {
  const on = wantRelay();
  if (on === voice.relayOnly) return false;
  voice.relayOnly = on;
  voice.reroute(everyone);
  return true;
}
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
  ['quiet', 'Тише всех', 'Приглушает всех собеседников разом, второе нажатие возвращает громкость. Насколько тише — в «Голос и звук»'],
  ['moment', 'Сохранить момент', 'Отправляет в чат последнюю минуту разговора. Сначала включите «Момент» в «Голос и звук»'],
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
    <div class="group"><span class="lbl">Тише всех</span>
      <p class="hint">Когда в игре нужно прислушаться: одна кнопка приглушает всех собеседников, она же возвращает громкость.</p>${MOBILE ? '' : '<p class="hint">Кнопка есть внизу, рядом со «Звуком», а клавишу для игры назначьте в «Горячих клавишах».</p>'}
      <div class="field"><span class="lbl">Насколько тише</span>${rng('q-pct', 10, 100, 5, quietPct(), '%', 'Насколько тише')}</div>
      ${MOBILE ? '' : `<div class="seg2" id="q-hold">${[['', 'Нажал — тише, ещё раз — обратно'], ['1', 'Тише, пока держу клавишу']].map(([v, t]) => `<button type="button" data-v="${v}" class="${(a.quietHold ? '1' : '') === v ? 'sel' : ''}">${t}</button>`).join('')}</div>`}
      <div class="switches"><div class="sw"><div>Приглушать и звук показа экрана<small>Иначе тише становятся только голоса</small></div>${tg('q-scr', !!a.quietScr)}</div></div></div>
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
    <div class="group"><span class="lbl">Качество голоса</span>
      <div class="seg three" id="br">${[[64, 'Экономно', '64 кбит/с. Для слабого или мобильного интернета'], [96, 'Чисто', '96 кбит/с. Голос без пережатия — лучший выбор'], [128, 'Студия', '128 кбит/с. Для хорошего микрофона и быстрого интернета']].map(([v, t, d]) => `<button type="button" data-v="${v}" class="${a.bitrate === v ? 'sel' : ''}"><b>${t}</b><small>${d}</small></button>`).join('')}</div>
    </div>
    <div class="switches">
      <div class="sw"><div>Эхоподавление<small>Нужно, если слушаете через колонки. В наушниках можно выключить — звук станет чище</small></div>${tg('echo', a.echo)}</div>
      <div class="sw"><div>Выравнивать громкость моего голоса<small>Тихий микрофон подтягивается к обычной громкости, слишком громкий — приглушается. Меняется плавно, голос не сжимает</small></div>${tg('alv', a.autoLevel !== false)}</div>
      <div class="sw"><div>Автоусиление микрофона<small>Выравнивает громкость, но сжимает динамику голоса. По умолчанию выключено</small></div>${tg('agc', a.agc)}</div>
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
  bindRange('q-pct', '%', (v) => quietCfg({ quiet: v })); bindTg('q-scr', (v) => quietCfg({ quietScr: v }));
  if ($('#q-hold')) $('#q-hold').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; for (const x of b.parentNode.children) x.classList.toggle('sel', x === b); updateAudio({ quietHold: !!b.dataset.v }); };
  bindRange('out-vol', '%', (v) => updateAudio({ master: v / 100 }));
  bindTg('echo', (v) => updateAudio({ echo: v }));
  bindTg('agc', (v) => updateAudio({ agc: v }));
  bindTg('alv', (v) => updateAudio({ autoLevel: v }));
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
      if (p) warn.textContent = p === 'nomic' ? (MOBILE ? 'Нет доступа к микрофону. Разрешите его: Настройки телефона → Приложения → Rumpus → Разрешения → Микрофон' : 'Микрофон не найден или запрещён. Проверьте, что он подключён, и разрешите доступ: Параметры Windows → Конфиденциальность → Микрофон')
        : (MOBILE ? 'С микрофона не идёт сигнал. Проверьте, не занят ли он другим приложением, и попробуйте ещё раз' : 'С микрофона не идёт сигнал. Проверьте, не выключен ли он кнопкой на самом микрофоне или в Windows');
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
    <div class="mez" id="pf-prev"><button type="button" class="bav" data-a="ownav" title="Загрузить свою картинку" style="--c:${esc(S.me.color)}"><span id="pf-av" data-nt></span><i>${icon('pic', 16)}<span>Своя картинка</span></i></button>
      <div><label class="field"><span class="lbl">Ник</span><input class="txt" id="pf-name" maxlength="32" value="${esc(S.me.name)}"></label>
        <div class="field"><span class="lbl">Цвет имени</span><div class="swatches" id="pf-col">${U.COLORS.map((c) => `<button type="button" data-c="${c}" class="${c === S.me.color ? 'sel' : ''}" style="background:${c}" aria-label="Цвет ${c}"></button>`).join('')}</div></div>
        <div class="field"><button type="button" class="btn small" id="pf-st">${icon('edit', 14)}${S.cfg.stext ? 'Изменить статус' : 'Написать статус…'}</button></div></div></div>
    <div class="group"><span class="lbl">Аватарка</span><div id="av-pick"></div></div>`;
  const apply = () => { saveCfg({ profile: S.me }); net.send({ t: 'profile', name: S.me.name, color: S.me.color }); for (const b of S.bg.values()) b.net.send({ t: 'profile', name: S.me.name, color: S.me.color }); view.tabs(); renderAll(); };
  $('#pf-st').onclick = () => { closeModal(); statusDialog(); };
  view.tabs();
  body.insertAdjacentHTML('beforeend', `<div class="group"><span class="lbl">Перенос на другое устройство</span>
    <span class="hint">Тот же аккаунт на телефоне или другом компьютере: ник, все ваши серверы и права админа. Работает одновременно на нескольких устройствах — сообщения и звонки приходят на все.</span>
    <div class="keyrow"><button type="button" class="btn primary small" id="pf-qr">${icon('users', 14)}${MOBILE ? 'Войти на другом устройстве' : 'Подключить телефон'}</button><button type="button" class="btn small" id="pf-code">${icon('copy', 14)}Скопировать код профиля</button></div>
    <span class="hint">Код профиля пригодится и после переустановки Rumpus: вставьте его на первом экране вместо ссылки-приглашения. Он даёт полный доступ к аккаунту — храните как пароль.</span></div>`);
  $('#pf-qr').onclick = linkDeviceDialog;
  $('#pf-code').onclick = () => { zv.copy(U.makeProfileCode(S.me, S.cfg.servers || [])); toast('Код профиля скопирован — сохраните его в надёжном месте', 'ok', null, 7000); };
  $('#pf-name').oninput = U.debounce((e) => { const n = e.target.value.trim(); if (n) { S.me = { ...S.me, name: n }; apply(); } }, 400);
  $('#pf-col').onclick = (e) => {
    const b = e.target.closest('button'); if (!b) return;
    for (const x of $('#pf-col').children) x.classList.toggle('sel', x === b);
    S.me = { ...S.me, color: b.dataset.c }; apply();
  };
}
const lookTab = (body) => { body.innerHTML = '<div id="look-tab"></div>'; view.tabs(); };
function serverTab(body) {
  const s = S.server;
  body.innerHTML = `<h2>Сервер и приглашение</h2>
    <div class="kv"><span>Сервер</span><span>${esc(s.host)}:${s.port}</span><span>Состояние</span><span>${esc($('#srv').textContent)}</span><span>Задержка</span><span>${net.rtt != null ? net.rtt + ' мс' : '—'}</span></div>
    <div class="group"><span class="lbl">Как соединяться с собеседниками</span>
      <div class="seg three" id="route">
        <button type="button" data-v="server" class="${myRoute() === 'server' ? 'sel' : ''}"><b>Как на сервере</b><small>${S.info?.route === 'relay' ? 'Сейчас для всех выбрано «Через сервер»' : 'Сейчас для всех выбрано «Напрямую»'}</small></button>
        <button type="button" data-v="direct" class="${myRoute() === 'direct' ? 'sel' : ''}"><b>Напрямую</b><small>А если не выходит — через сервер. Самая маленькая задержка</small></button>
        ${S.info?.turn === false ? '' : `<button type="button" data-v="relay" class="${myRoute() === 'relay' ? 'sel' : ''}"><b>Всегда через сервер</b><small>Стабильнее в мобильных и строгих сетях, ваш IP не виден собеседникам. Тратит трафик сервера</small></button>`}
      </div>
      <span class="hint">Касается голоса и трансляции экрана. Сейчас ${(() => { const ps = [...voice.peers.values()].filter((p) => p.state === 'connected'); return ps.length ? `через сервер: ${ps.filter((p) => p.relay).length} из ${ps.length}` : 'вы ни с кем не соединены'; })()}</span></div>
    <div class="group"><span class="lbl">Пригласить</span>
      ${canInvite() ? `<span class="hint">Создайте ссылку — на весь сервер или сразу в комнату, на день или навсегда, для одного человека или для многих. Друг нажмёт на неё — скачает Rumpus или сразу подключится.</span>
      <div><button type="button" class="btn primary small" id="inv-new">${icon('plus', 14)}Создать приглашение</button></div>`
      : '<span class="hint">На этом сервере приглашать могут только ' + (S.info?.invitePerm === 'admin' ? 'админы' : 'модераторы') + '. Попросите их прислать ссылку другу.</span>'}</div>
    ${myCan('settings') && S.info?.managed ? `<div class="group"><span class="lbl">Общая ссылка сервера</span>
      <div class="code-box"><code id="code">${esc(U.inviteLink(s.code).slice(0, 44))}••••••••</code>
      <button type="button" class="btn small" id="code-show">Показать</button><button type="button" class="btn small" id="code-copy">${icon('copy', 14)}Копировать</button></div>
      <span class="hint">Бессрочная и без ограничений — видят только админы. Если утекла, сделайте новую в «Управлении сервером».</span></div>` : ''}
    ${s.owner ? `<div class="group"><span class="lbl">Ссылка владельца</span>
      <span class="hint">Она делает админом сервера. Откройте её на другом устройстве или после переустановки Rumpus. Никому не отправляйте.</span>
      <div><button type="button" class="btn small" id="own-copy">${icon('copy', 14)}Скопировать ссылку владельца</button></div></div>` : ''}
    ${myLvl() >= 3 ? '' : `<div class="group"><span class="lbl">Владелец сервера</span>
      <span class="hint">Вы ставили этот сервер? Введите пароль владельца — Rumpus запомнит, что вы админ.</span>
      <div><button type="button" class="btn small" id="claim">${icon('unlock', 14)}Войти как владелец</button></div></div>`}
    <div class="group"><span class="lbl">Другие серверы</span>
      <span class="hint">Добавить сервер, переключиться или убрать его из списка — в плашке с названием сервера слева вверху.</span></div>`;
  $('#route').onclick = (e) => {
    const b = e.target.closest('button'); if (!b || b.classList.contains('sel')) return;
    for (const x of $('#route').children) x.classList.toggle('sel', x === b);
    updateAudio({ route: b.dataset.v });
    toast(applyRoute() && voice.peers.size ? 'Меняю путь связи — звук пропадёт на мгновение' : 'Сохранено', 'ok');
  };
  const cs = $('#code-show'); if (cs) cs.onclick = (e) => { $('#code').textContent = U.inviteLink(s.code); e.target.remove(); };
  const cc = $('#code-copy'); if (cc) cc.onclick = () => { zv.copy(U.inviteLink(s.code)); toast('Общая ссылка скопирована', 'ok'); };
  const iv = $('#inv-new'); if (iv) iv.onclick = () => inviteDialog();
  const cl = $('#claim'); if (cl) cl.onclick = claimDialog;
  const oc = $('#own-copy'); if (oc) oc.onclick = () => { zv.copy(U.inviteLink(U.makeInvite(s, true))); toast('Ссылка владельца скопирована', 'ok'); };
}
async function appTab(body) {
  const ap = S.cfg.app || {};
  const ver = await zv.version();
  const L = globalThis.ZV_LANG || { pref: 'auto' };
  body.innerHTML = `<h2>Приложение</h2>
    <div class="group"><span class="lbl">Язык</span>
      <div class="seg2" id="ap-lang">${[['auto', 'Как в системе'], ['ru', 'Русский'], ['en', 'English'], ['de', 'Deutsch']].map(([v, t]) => `<button type="button" data-v="${v}" class="${L.pref === v || (v === 'auto' && !['ru', 'en', 'de'].includes(L.pref)) ? 'sel' : ''}" ${v === 'auto' ? '' : 'data-nt'}>${t}</button>`).join('')}</div>
    </div>
    <div class="switches">
      ${MOBILE ? `<div class="sw"><div>Оставаться в сети в фоне<small>Звонки и сообщения приходят, даже когда Rumpus свёрнут. В шторке будет значок Rumpus</small></div>${tg('ap-bg', ap.background !== false)}</div>`
        : `<div class="sw"><div>Запускать вместе с Windows<small>Rumpus стартует свёрнутым в трей</small></div>${tg('ap-auto', !!ap.autostart)}</div>
      <div class="sw"><div>Сворачивать в трей при закрытии<small>Крестик прячет окно, голос продолжает работать. Выйти — через значок в трее</small></div>${tg('ap-tray', ap.tray !== false)}</div>`}
      <div class="sw"><div>Уведомления о сообщениях<small>${MOBILE ? 'Когда Rumpus свёрнут' : 'Когда окно неактивно'}</small></div>${tg('ap-notify', ap.notify !== false)}</div>
    </div>
    ${zv.overlay ? `<div class="group"><span class="lbl">Оверлей поверх игр</span>
      <div class="switches"><div class="sw"><div>Показывать, кто говорит, поверх игры<small>Когда Rumpus свёрнут или вы в игре — список комнаты в углу экрана, говорящий подсвечивается зелёным. Работает в играх в окне и в «полноэкранном оконном» режиме</small></div>${tg('ap-ovl', !!S.cfg.overlay?.on)}</div>
        <div class="sw"><div>Показывать, во что я играю<small>Пока запущена известная игра, статус сам станет «Играет в …» — если вы не написали свой</small></div>${tg('ap-game', ap.game !== false)}</div></div>
      <div class="seg2" id="ap-ovc">${[['tl', 'Слева сверху'], ['tr', 'Справа сверху'], ['bl', 'Слева снизу'], ['br', 'Справа снизу']].map(([v, t]) => `<button type="button" data-v="${v}" class="${(S.cfg.overlay?.corner || 'tl') === v ? 'sel' : ''}">${t}</button>`).join('')}</div></div>` : ''}
    ${zv.game?.running ? plus.gamesHtml() : ''}
    ${zv.rc ? `<div class="group"><span class="lbl">Удалённое управление</span>
      <span class="hint">Друг в той же комнате или звонке может попросить управление вашим компьютером — на его трансляции кнопка «Управлять». Вы каждый раз решаете сами; прекратить — кнопкой «Прекратить» или трижды Esc.</span>
      ${Object.keys(S.cfg.rcTrust || {}).length ? `<span class="lbl">Разрешено без вопроса</span><div class="ad-list">${Object.entries(S.cfg.rcTrust).map(([id, n]) => `<div class="ad-m"><span style="flex:1">${esc(user(id)?.name || n)}</span><button type="button" class="btn small" data-rcuntrust="${esc(id)}">Убрать</button></div>`).join('')}</div>` : ''}
      <span class="hint">Игры и программы, запущенные от администратора, принимают управление, только если Rumpus тоже запущен от администратора.</span></div>` : ''}
    <div class="group"><span class="lbl">Громкость участников</span>
      <div><button type="button" class="btn" id="ap-vol">Сбросить всем на 100%</button></div></div>
    <div class="group"><span class="lbl">Обновления</span>
      <div class="keyrow"><span class="hint" id="upd-info">${esc(S.updInfo || 'Проверяются автоматически каждые 2 часа')}</span><button type="button" class="btn small" id="upd-check">Проверить сейчас</button><button type="button" class="btn small primary" id="upd-now" ${S.updReady ? '' : 'hidden'}>Установить сейчас</button></div>
      <span class="hint">${MOBILE ? 'Когда выходит новая версия, Rumpus предложит её скачать — установка в одно касание.' : 'Новые версии ставятся сами. Если вы разговариваете — после того, как закончите.'}</span></div>
    ${MOBILE ? '' : `<div class="group"><span class="lbl">Rumpus на телефон</span><div class="qr-row"><div class="qr">${qrSvg('https://chernovone.github.io/zvonok/')}</div>
      <span class="hint" style="flex:1;min-width:200px">Наведите камеру телефона — откроется страница, где можно скачать Rumpus для Android. Чтобы войти на телефоне в этот же аккаунт, после установки откройте здесь «Профиль → Подключить телефон».</span></div></div>`}
    <span class="logo-mark sm" role="img" aria-label="Rumpus"></span>
    <div class="kv"><span>Версия</span><span>${esc(ver)}</span><span>Где хранятся файлы</span><span>На вашем сервере, ${Math.round(S.maxFile / 1048576)} МБ на файл, 30 дней</span></div>`;
  $('#ap-lang').onclick = (e) => {
    const b = e.target.closest('button'); if (!b || b.classList.contains('sel')) return;
    const go = () => { L.set?.(b.dataset.v); saveCfg({ lang: b.dataset.v }); location.reload(); };
    if (S.voiceRoom) dialog({ title: 'Сменить язык?', text: 'Приложение перезапустится, текущий разговор прервётся.', ok: 'Сменить', onOk: go });
    else go();
  };
  body.querySelectorAll('[data-rcuntrust]').forEach((b) => { b.onclick = () => { const t = { ...(S.cfg.rcTrust || {}) }; delete t[b.dataset.rcuntrust]; saveCfg({ rcTrust: t }); appTab(body); }; });
  $('#upd-check').onclick = () => { S.updInfo = 'Проверяю…'; $('#upd-info').textContent = S.updInfo; zv.updates.check(); };
  $('#upd-now').onclick = installNow;
  if (zv.game?.running) plus.wireGames(body, () => appTab(body));
  const setApp = (p) => saveCfg({ app: { ...(S.cfg.app || {}), ...p } });
  if (MOBILE) bindTg('ap-bg', (v) => { setApp({ background: v }); zv.setBackground?.(v); });
  else {
    bindTg('ap-auto', async (v) => { setApp({ autostart: v }); await zv.setAutostart(v); });
    bindTg('ap-tray', (v) => setApp({ tray: v }));
    bindTg('ap-game', (v) => { setApp({ game: v }); applyGame(); });
  }
  if (zv.overlay) {
    bindTg('ap-ovl', (v) => { saveCfg({ overlay: { ...(S.cfg.overlay || {}), on: v } }); updateOverlay(true); });
    $('#ap-ovc').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; for (const x of b.parentNode.children) x.classList.toggle('sel', x === b); saveCfg({ overlay: { ...(S.cfg.overlay || {}), corner: b.dataset.v } }); if (S.ovlOn) zv.overlay.set(true, b.dataset.v); };
  }
  bindTg('ap-notify', (v) => { setApp({ notify: v }); if (v && Notification.permission === 'default') Notification.requestPermission(); });
  $('#ap-vol').onclick = () => { voice.userVol = {}; for (const p of voice.peers.values()) voice._route(p); saveCfg({ userVol: {} }); renderStage(); toast('Громкость участников сброшена', 'ok'); };
}
const tabs = () => [['look', 'Внешний вид', lookTab], ['profile', 'Профиль', profileTab], ['voice', 'Голос и звук', voiceTab], ['sounds', 'Звуки', sfx.tab], ['keys', 'Горячие клавиши', keysTab], ['server', 'Сервер и приглашение', serverTab],
  ...(hasAnyPerm() ? [['admin', 'Управление сервером', adminTab]] : []), ...(S.info?.managed && myCan('stats') ? [['sys', 'Состояние сервера', sysTab]] : []), ['app', 'Приложение', appTab], ['help', 'Помощь', helpTab]].filter(([k]) => !(MOBILE && k === 'keys'));
function openSettings(tab = 'voice') {
  setTab = tab;
  openModal(`<div class="settings" role="dialog" aria-label="Настройки">
    <nav class="s-nav"><h2>Настройки</h2>${tabs().map(([k, t]) => `<button type="button" data-tab="${k}" class="${k === tab ? 'sel' : ''}">${t}</button>`).join('')}</nav>
    <div class="s-wrap"><div class="s-body"></div>
    <button type="button" class="icon-btn s-close" id="s-close" title="Закрыть (Esc)">${icon('x', 18)}</button></div>
  </div>`, {
    onClose: () => {
      cancelAnimationFrame(meterRaf); sfx.hush();
      mic.stopTest();
      mic.unuse('settings');
      zv.hotkeys.cancel();
    },
  });
  const show = (k) => {
    setTab = k; sfx.hush();
    cancelAnimationFrame(meterRaf);
    mic.stopTest();
    if (k !== 'voice') mic.unuse('settings');
    for (const b of document.querySelectorAll('.s-nav button[data-tab]')) b.classList.toggle('sel', b.dataset.tab === k);
    const body = $('.s-body');
    body.onclick = null;
    S.adminBody = null;
    S.sysBody = null; clearInterval(S.sysTimer); // ответы «состояния сервера» не должны перерисовать другую вкладку
    (tabs().find((t) => t[0] === k) || tabs()[0])[2](body);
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
    <span class="logo-mark" role="img" aria-label="Rumpus"></span>
    <h2>Голос, чат и файлы для своих</h2>
    <p>Откройте ссылку-приглашение от друга или вставьте её ниже. Регистрация не нужна. Переустановили Rumpus — вставьте код профиля.</p>
    <label class="field"><span class="lbl">Ваш ник</span><input class="txt" id="w-name" maxlength="32" value="${esc(name)}" placeholder="Как вас будут видеть" autofocus></label>
    <div class="field"><span class="lbl">Цвет</span><div class="swatches" id="w-col">${U.COLORS.map((c) => `<button type="button" data-c="${c}" class="${c === color ? 'sel' : ''}" style="background:${c}" aria-label="Цвет ${c}"></button>`).join('')}</div></div>
     <div class="field"><span class="lbl">Аватарка — потом можно поставить свою</span><div class="w-av" id="w-av">${view.heroes().slice(0, 24).map((h) => `<button type="button" data-h="${h}" aria-label="Аватарка"><img src="hero/${h}-s.webp" alt=""></button>`).join('')}</div></div>
    <label class="field"><span class="lbl">Ссылка-приглашение</span><textarea class="txt" id="w-code" placeholder="https://chernovone.github.io/zvonok/#ZV1.…">${esc(curEntry() ? U.inviteLink(U.makeInvite(curEntry().srv, true)) : '')}</textarea><span class="hint" id="w-hint"></span></label>
    <div class="dlg-err" id="w-err">${err ? `${icon('warn', 14)}${esc(err)}` : ''}</div>
    <button type="submit" class="btn primary" id="w-go" style="height:46px">Подключиться</button>
  </form>`;
  let col = color, hero = '';
  $('#w-av').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; hero = b.dataset.h; for (const x of $('#w-av').children) x.classList.toggle('sel', x === b); };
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
    let pc;
    try { pc = U.parseProfileCode($('#w-code').value); } catch (ex) { errEl.innerHTML = `${icon('warn', 14)}${esc(ex.message)}`; return; }
    if (pc) {
      // восстановление профиля: ник, серверы, секреты и ссылки владельца
      const servers = pc.servers.map((x) => ({ ...newEntry(x.srv, x.name), secret: x.secret || U.uid() + U.uid() }));
      if (!servers.length) { errEl.innerHTML = `${icon('warn', 14)}В коде профиля нет серверов`; return; }
      $('#w-go').disabled = true; $('#w-go').textContent = 'Подключаюсь…';
      zv.cfgSet({ roomPass: null, lastRead: null, hidden: null, notif: null, myTopics: null });
      saveCfg({ profile: pc.profile, servers, cur: servers[0].id, server: servers[0].srv, roomPass: {}, lastRead: {}, lastRoom: null, hidden: {}, notif: {} });
      start();
      return;
    }
    if (!nm) { errEl.innerHTML = `${icon('warn', 14)}Введите ник`; return; }
    let srv;
    try { srv = U.parseInvite($('#w-code').value); } catch (ex) { errEl.innerHTML = `${icon('warn', 14)}${esc(ex.message)}`; return; }
    errEl.innerHTML = '';
    $('#w-go').disabled = true; $('#w-go').textContent = 'Подключаюсь…';
    let ent = curEntry();
    if (ent) ent.srv = srv; else { ent = newEntry(srv); S.cfg.servers = [...(S.cfg.servers || []), ent]; }
    saveCfg({ profile: { ...(S.cfg.profile || {}), id: S.cfg.profile?.id || U.uid(), name: nm, color: col, ...(hero ? { av: `h:${hero}`, avTs: Date.now() } : {}) }, servers: S.cfg.servers, cur: ent.id, server: srv });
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
  const e = curEntry();
  S.server = e.srv;
  renderVpanel();
  net.connect(S.server, helloFor(e));
  if (!S.onboarding) for (const x of S.cfg.servers) if (x.id !== e.id) startBg(x);
  renderServers();
}
net.on('status', (s) => {
  renderTitle();
  if (s === 'badpass') finishWelcome(false, 'Код не подошёл. Попросите у друга свежий код');
  if (s === 'unreachable' && S.onboarding) finishWelcome(false, 'Сервер не отвечает. Проверьте интернет и что код скопирован целиком');
  if (s === 'id_taken' && S.onboarding) finishWelcome(false, 'Этот профиль на сервере уже занят. Вставьте свежий код профиля');
  if (s === 'banned' && S.onboarding) finishWelcome(false, 'Вас заблокировали на этом сервере');
  if (s !== 'online' && S.voiceRoom) {
    renderVpanel();
    // короткий обрыв не тревожим: звук только если связи нет уже 3 секунды
    S.lostT ||= setTimeout(() => { if (S.voiceRoom && net.state !== 'online') sounds.error(); }, 3000);
  }
  if (s === 'online') { clearTimeout(S.lostT); S.lostT = 0; }
});
let stuckAt = 0;
net.on('stuck', () => {
  if (S.onboarding || Date.now() - stuckAt < 10 * 60e3) return;
  stuckAt = Date.now();
  toast('Сервер не отвечает. Если включён VPN, выключите его или выберите в нём другую страну', 'warn', null, 9000);
});
net.on('welcome', (m) => {
  const wasOnboarding = S.onboarding;
  finishWelcome(true);
  if (wasOnboarding) for (const x of S.cfg.servers || []) if (x.id !== S.cfg.cur) startBg(x);
  S.role = m.role || null; S.info = m.server || null;
  voice.relayOnly = wantRelay(); // до первых соединений; уже живые переключим, когда все вернутся в комнату
  if (m.openRoom) S.cfg.lastRoom = m.openRoom; // пришли по приглашению в комнату — сразу в неё
  const ce = curEntry();
  if (ce && m.server) { ce.info = srvInfo(m.server); learnSpare(ce, net, m.server); saveServers(); }
  if (!!m.server?.replica !== !!S.onSpare) {
    S.onSpare = !!m.server?.replica;
    if (S.onSpare) toast('Основной сервер не отвечает, вы на запасном. Всё, что напишете, сохранится', 'warn', null, 7000); else toast('Основной сервер вернулся', 'ok');
  }
  S.rooms = m.rooms; S.users = m.users; S.dms = m.dms || []; S.members = m.members || [];
  talk.fill(); S.packs = m.packs || []; talk.set(m.later);
  S.events = m.events || []; setTimeout(evSync, 1500); S.emoji = m.emoji || []; S.sounds = m.sounds || []; S.wt = null; S.gathers = m.gathers || [];
  S.mode = S.cfg.mode || null;
  { const meU = m.users.find((u) => u.id === m.you); const st = { t: 'status', mode: S.mode }; const want = statusWant(meU); if (want != null && meU && meU.stext !== want) st.text = want; if (S.mode || st.text != null) net.send(st); S.gameSent = gameAuto(); }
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
  for (const r of [...S.rooms, ...S.dms]) if (r.access !== false && r.lastTs > (lr[r.id] || 0) && (r.id !== S.sel || !view.chatOn()) && !S.unread.has(r.id)) S.unread.set(r.id, -1);
  S.at.clear(); for (const r of [...S.rooms, ...S.dms]) if (r.access !== false && r.at > (lr[r.id] || 0) && (r.id !== S.sel || !view.chatOn())) S.at.add(r.id);
  talk.unread0();
  S.talk = m.talk || {}; S.talkAt = Date.now();
  if (m.openRoom && room(m.openRoom)) { S.sel = m.openRoom; view.opened(m.openRoom); }
  if (room(S.sel)?.kind === 'forum') talk.seen(S.sel);
  if (!room(S.sel)) S.sel = room(S.cfg.lastRoom)?.id || (S.rooms.find(canUse) || S.rooms[0])?.id || null;
  if (S.voiceRoom) {
    voice.graceUntil = Date.now() + 25000; clearTimeout(S.graceT); S.graceT = setTimeout(() => { voice.sync(S.users); voice.reroute(true); }, 26000);
    if (canUse(room(S.voiceRoom))) { net.send({ t: 'join_voice', room: S.voiceRoom, muted: S.muted, deaf: S.deaf }); sendState(); }
    else leaveVoice(true);
  }
  if (S.sel && canUse(room(S.sel))) loadHistory(S.sel);
  voice.sync(S.users);
  updateUnread();
  renderAll(); renderFeed('bottom');
  if (S.test && !S.testStarted) { S.testStarted = true; runTest(S.test); }
  if (!S.test) zv.updates.config(net.base, S.filesKey);
  if (S.afterWelcome) { const f = S.afterWelcome; S.afterWelcome = null; f(); }
  syncAv(m.av, ce, net, net.base, m.filesKey); sfx.syncHi(m.hi, ce, net, net.base, m.filesKey);
});
net.on('home', (m) => { if (S.info) S.info.home = m.home; view.soon(); });
// последние слова комнаты — для карточек и списка; сервер присылает их при входе, дальше ведём сами
const kindOf = (m) => (m.st ? 'sticker' : m.poll ? 'poll' : m.voice ? 'voice' : m.text ? '' : m.files?.length ? { image: 'photo', video: 'video' }[U.fileKind(m.files[0].mime, m.files[0].name)] || 'file' : '');
const brief = (m) => ({ id: m.id, a: m.author.id, n: m.author.name, c: m.author.color, ts: m.ts, t: (m.poll ? m.poll.q : m.text || m.files?.[0]?.name || '').slice(0, 140), k: kindOf(m), ...(m.eve ? { eve: [m.eve.a, m.eve.b, m.eve.s, m.eve.wn] } : {}) });
function noteMsg(m) {
  if (talk.noteMsg(m)) return;
  const r = S.rooms.find((x) => x.id === m.room) || dmById(m.room); if (!r) return;
  r.last = [...(r.last || []).filter((x) => x.id !== m.id), brief(m)].slice(r.with ? -1 : -4);
  if (r.with || r.group) return;
  const f = (m.files || []).find((x) => U.fileKind(x.mime, x.name) === 'image');
  if (f) r.pics = [{ f: f.id, m: m.id, ts: m.ts }, ...(r.pics || [])].slice(0, 3);
}
function noteEdit(id, room_, fn) { const t = S.topics.get(room_); if (t) { const f = { last: t.last ? [t.last] : [] }; fn(f); t.last = f.last[0]; view.soon(); return; } const r = S.rooms.find((x) => x.id === room_) || dmById(room_); if (r) { fn(r); view.soon(); } }
net.on('server_info', (m) => {
  S.info = m; S.maxFile = m.maxFile;
  if (applyRoute(true) && voice.peers.size) toast(voice.relayOnly ? 'Связь теперь идёт через сервер' : 'Связь теперь идёт напрямую');
  const e = curEntry(); if (e) { e.info = srvInfo(m); learnSpare(e, net, m); saveServers(); }
  renderServers();
  renderAdmin(); // права и должности могли поменяться
});
net.on('invite_update', (m) => {
  const e = curEntry(); if (!e) return;
  S.filesKey = m.filesKey;
  if (m.k) {
    e.srv = { ...e.srv, key: m.k }; e.srv.code = U.makeInvite(e.srv);
    S.server = e.srv; saveCfg({ servers: S.cfg.servers, server: e.srv });
    toast('У сервера новая общая ссылка — у вас она уже обновилась', 'ok', null, 7000);
  }
  if (!S.test) zv.updates.config(net.base, S.filesKey);
  renderFeed('keep');
});
net.on('voice_moved', () => {
  if (!S.voiceRoom) return;
  leaveVoice(true);
  toast('Разговор продолжается на другом вашем устройстве', 'info', null, 6000);
});
net.on('admin', (m) => { S.admin = m; S.role = m.you; renderAdmin(); });
net.on('rooms', (m) => {
  const before = new Map(S.rooms.map((r) => [r.id, r]));
  S.rooms = m.rooms; talk.fill();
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
  if (S.sel && S.sel.startsWith('dm_') && !S.dms.some((d) => d.id === S.sel)) selectRoom(S.rooms[0]?.id); // нас убрали из группы
  renderDms();
  updateUnread();
});
net.on('room_created', (m) => {
  if (m.nonce && m.nonce === S.createNonce) {
    if (S.createPass) saveCfg({ roomPass: { ...(S.cfg.roomPass || {}), [m.id]: S.createPass } });
    S.createNonce = null; S.createPass = '';
    selectRoom(m.id).then(() => { if (m.tmp && !S.voiceRoom) joinVoice(m.id); });
  }
});
net.on('unlock', (m) => {
  const w = S.unlockWait.get(m.room);
  if (w) { S.unlockWait.delete(m.room); w({ ok: m.ok, reason: m.reason }); }
});
net.on('presence', (m) => {
  if (m.talk) { S.talk = m.talk; S.talkAt = Date.now(); }
  const prev = new Map(S.users.map((u) => [u.id, u]));
  S.users = m.users;
  const mine = S.users.find((u) => u.id === S.me?.id); if (mine) S.role = mine.role || null;
  // тот, кого смотрели, закончил показ — не держать на экране застывший кадр
  if (S.watch && !S.wt && prev.get(S.watch)?.screen && !user(S.watch)?.screen) { const n = prev.get(S.watch).name; closeWatch(); toast(`${n}: показ экрана закончен`); }
  if (S.rc && S.users.find((u) => u.id === S.rc.peer)?.voice !== S.voiceRoom) rcEnd(true, `${rcName(S.rc.peer)} вышел(а) — управление закончено`);
  if (S.voiceRoom && S.me) {
    for (const u of S.users) {
      if (u.id === S.me.id) continue;
      const was = prev.get(u.id);
      if (u.voice === S.voiceRoom && was?.voice !== S.voiceRoom) sfx.friendIn(u);
      else if (u.voice === S.voiceRoom && u.screen && was && !was.screen && !S.deaf) sounds.otherShare();
    }
    for (const [id, was] of prev) {
      if (id === S.me.id || was.voice !== S.voiceRoom) continue;
      if (user(id)?.voice !== S.voiceRoom) sounds.otherLeave();
    }
  }
  for (const id of [...S.speaking]) if (!user(id)?.voice) S.speaking.delete(id);
  if (S.calling) {
    const r = room(S.calling.room);
    if (r?.group) { if (S.users.some((u) => u.id !== S.me.id && u.voice === r.id)) stopCalling(); }
    else if (r?.dm && S.users.some((u) => u.id === r.with.id && u.voice === r.id)) stopCalling();
    else if (r?.dm && S.calling.answered === false && !S.users.some((u) => u.id === r.with.id)) { leaveVoice(true); toast(`${r.name} вышел(а) из сети`, 'warn'); }
  }
  if (S.voiceRoom && room(S.voiceRoom)?.group && !S.calling) {
    // в группе все остальные вышли — звонок закончился
    const r = room(S.voiceRoom);
    const had = [...prev.values()].some((u) => u.id !== S.me.id && u.voice === r.id);
    if (had && !S.users.some((u) => u.id !== S.me.id && u.voice === r.id)) { leaveVoice(true); sounds.leave(); toast('Звонок завершён'); }
  } else if (S.voiceRoom && room(S.voiceRoom)?.dm) {
    // собеседник положил трубку после разговора
    const r = room(S.voiceRoom);
    const wasIn = prev.get(r.with.id)?.voice === r.id;
    if (wasIn && !S.users.some((u) => u.id === r.with.id && u.voice === r.id)) { leaveVoice(true); sounds.leave(); toast('Звонок завершён'); }
  }
  voice.sync(S.users);
  plus.momWatch();
  renderAll();
});
net.on('speaking', (m) => {
  if (m.on) { S.speaking.add(m.id); const u = user(m.id); if (u) S.speakingSeen.add(u.name); } else S.speaking.delete(m.id);
  renderSpeaking();
  updateOverlay();
  for (const el of document.querySelectorAll(`.cf[data-cf="${m.id}"]`)) el.classList.toggle('speaking', !!m.on);
});
net.on('signal', (m) => voice.signal(m.from, m.data));
net.on('history', (m) => {
  const c = chat(m.room);
  c.loading = false;
  if (m.denied) return;
  if (!m.before) c.list = m.msgs;
  else c.list = [...m.msgs, ...c.list];
  c.more = m.more; c.loaded = true;
  if (m.room === S.sel) { renderFeed(m.before ? 'prepend' : 'bottom'); if (view.chatOn()) markRead(m.room); renderStage(); }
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
  noteMsg(msg);
  const vis = msg.room === S.sel && view.chatOn(); // на главном экране чат не виден, хотя комната и выбрана
  const seen = vis && S.focused && !document.hidden;
  if (seen || mine) { if (vis) markRead(msg.room); else renderRooms(); }
  else {
    const hit = plus.atMe(msg), loud = !msg.eve && plus.loud(msg.room, hit); // hit — упомянули меня; итоги вечера приходят тихо
    if (hit) S.at.add(msg.room);
    S.unread.set(msg.room, Math.max(0, S.unread.get(msg.room) || 0) + 1);
    updateUnread(); renderRooms();
    if (loud && !dnd()) { if (hit) sounds.mention(); else sounds.message(); zv.attention(); }
    if (loud && hit && S.focused && !document.hidden) toast(`${msg.author.name} упомянул(а) вас: ${U.plain(msg.text).slice(0, 90)}`, 'info', { label: 'Открыть', fn: () => selectRoom(msg.room).then(() => goMsg(msg.room, msg.id)) }, 9000);
    if (loud && (S.cfg.app || {}).notify !== false && !S.focused && !dnd()) {
      try {
        const n = new Notification(hit ? `${msg.author.name} упомянул(а) вас · ${r?.name || ''}` : r?.dm ? `${msg.author.name} · лично` : `${msg.author.name} · ${r?.name || ''}`, {
          body: U.plain(msg.text) || (msg.st ? 'Стикер' : msg.voice ? 'Голосовое сообщение' : msg.files?.length ? `Файл: ${msg.files[0].name}` : ''), silent: true, icon: 'img/icon.png',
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
  msg.text = m.text; msg.edited = m.edited; msg.at = m.at; if ('link' in m) msg.link = m.link || undefined;
  noteEdit(m.id, m.room, (r) => { const b = (r.last || []).find((x) => x.id === m.id); if (b) Object.assign(b, brief(msg)); });
  if (m.room === S.sel) renderFeed('keep');
});
// карточка ссылки догоняет сообщение
net.on('link', (m) => {
  const msg = chat(m.room).list.find((x) => x.id === m.id); if (!msg) return;
  msg.link = m.link; if (m.room === S.sel) renderFeed('auto');
});
net.on('del', (m) => {
  noteEdit(m.id, m.room, (r) => { r.last = (r.last || []).filter((x) => x.id !== m.id); if (r.pics) r.pics = r.pics.filter((x) => x.m !== m.id); });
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
  if (S.voiceRoom === m.room && room(m.room)?.group) {
    if (m.reason === 'offline') { leaveVoice(true); sounds.leave(); toast('В группе сейчас никого нет в сети', 'warn'); }
  } else if (S.voiceRoom === m.room && room(m.room)?.dm) {
    const name = room(m.room)?.name || 'Собеседник';
    const txt = { decline: `${name} отклонил(а) звонок`, offline: `${name} не в сети`, busy: `${name} сейчас занят(а)` }[m.reason];
    if (txt) { leaveVoice(true); sounds.leave(); toast(txt, 'warn'); }
  }
});

net.on('members', (m) => { S.members = m.members || []; renderPeople(); });
net.on('call_decline', (m) => { if (S.voiceRoom === m.room) toast(`${m.from.name} ${m.busy ? 'сейчас занят(а)' : 'отклонил(а) звонок'}`); });

// =====================================================================
// ---------- статус: в сети / отошёл / не беспокоить + свой текст ----------
const dnd = () => S.mode === 'dnd';
const MODE_NAME = { online: 'В сети', away: 'Отошёл(ла)', dnd: 'Не беспокоить' };
function setMode(mode, auto = false) {
  S.mode = mode === 'online' ? null : mode; S.autoAway = auto && mode === 'away';
  if (!auto) saveCfg({ mode: S.mode });
  net.send({ t: 'status', mode: S.mode });
  for (const b of S.bg.values()) b.net.send({ t: 'status', mode: S.mode });
  renderAll();
}
function statusMenu(anchor) {
  const cur = S.mode || 'online';
  openMenu(anchor, [
    ...['online', 'away', 'dnd'].map((k) => ({ label: MODE_NAME[k], icon: k === 'dnd' ? 'bell' : k === 'away' ? 'moon' : 'users', on: cur === k, fn: () => setMode(k) })),
    '-',
    { label: S.cfg.stext ? `Статус: ${S.cfg.stext}` : 'Написать статус…', icon: 'edit', fn: statusDialog },
    '-',
    { label: 'Профиль и аватарка', icon: 'users', fn: () => openSettings('profile') },
    { label: 'Внешний вид', icon: 'pic', fn: () => openSettings('look') },
    { label: 'Настройки', icon: 'gear', fn: () => openSettings() },
  ], { head: `<div class="menu-head">${MODE_NAME[cur]}${dnd() ? ' — без звуков и уведомлений' : ''}</div>` });
}
function statusDialog() {
  dialog({ title: 'Ваш статус', text: 'Его видят все на ваших серверах — например, «Играю в CS до 23:00».', ico: 'edit',
    field: { value: S.cfg.stext || '', placeholder: 'Чем заняты', max: 60 }, ok: 'Сохранить',
    onOk: (v) => { const text = String(v?.f1 ?? v ?? '').trim().slice(0, 60); saveCfg({ stext: text }); S.gameSent = text; setTimeout(applyGame, 0); net.send({ t: 'status', text }); for (const b of S.bg.values()) b.net.send({ t: 'status', text }); } });
}
// сам «отошёл», если 10 минут не трогали компьютер
setInterval(async () => {
  if (!S.me || !zv.idle || S.voiceRoom) return;
  const idle = await zv.idle().catch(() => 0);
  if (idle >= 600 && !S.mode) setMode('away', true);
  else if (idle < 60 && S.autoAway) setMode('online', true);
}, 30e3);

// ---------- избранное: важные люди сверху, видно, где они сейчас ----------
const isFav = (id, srv = S.cfg.cur) => (S.cfg.favs || []).some((f) => f.srv === srv && f.id === id);
function toggleFav(u, srv = S.cfg.cur) {
  const list = (S.cfg.favs || []).filter((f) => !(f.srv === srv && f.id === u.id));
  const add = list.length === (S.cfg.favs || []).length;
  if (add) list.push({ srv, id: u.id, name: u.name, color: u.color });
  saveCfg({ favs: list });
  toast(add ? `${u.name} — в избранном` : `${u.name} убран(а) из избранного`, 'ok');
  renderAll();
}
function favWhere(f) {
  const cur = f.srv === S.cfg.cur;
  const b = !cur && S.bg.get(f.srv);
  const on = cur ? S.users.find((u) => u.id === f.id) : b?.online?.find((u) => u.id === f.id);
  const e = entryById(f.srv);
  if (!on) {
    const mem = (cur ? S.members || [] : b?.members || []).find((m) => m.id === f.id);
    return { on: null, line: mem ? U.fmtSeen(mem.lastSeen) : 'не в сети', srv: e };
  }
  let line = on.mode === 'dnd' ? 'не беспокоить' : on.mode === 'away' ? 'отошёл(ла)' : 'в сети';
  if (on.voice) { const r = cur ? room(on.voice) : b?.rooms?.find((x) => x.id === on.voice); line = on.voice.startsWith('dm_') ? 'в звонке' : `в «${r?.name || 'комнате'}»`; }
  if ((S.cfg.servers || []).length > 1) line += ` · ${srvName(e)}`;
  return { on, line, srv: e };
}
function favsHtml() {
  const favs = (S.cfg.favs || []).filter((f) => entryById(f.srv));
  if (!favs.length) return '';
  const rows = favs.map((f) => ({ f, w: favWhere(f) })).sort((a, b) => !!b.w.on - !!a.w.on);
  return `<span class="eyebrow">Избранное</span>` + rows.map(({ f, w }) => `<div class="person can-dm${w.on ? '' : ' off'}${w.on?.mode ? ' m-' + w.on.mode : ''}" data-dm="${f.id}"${f.srv !== S.cfg.cur ? ` data-srv="${esc(f.srv)}"` : ''} title="Написать ${esc(f.name)} лично">${avatar(srvUser(w.on || f, f.srv), 32)}<div><span class="pn">${esc((w.on || f).name)}<span class="fav-star">${icon('star', 11, 2.4)}</span></span><small>${esc(w.line)}</small></div><span class="dm-go">${icon('chat', 15)}</span></div>`).join('') + '<span class="psep"></span>';
}

// ---------- закреплённые сообщения и поиск по переписке ----------
function pinsDialog() {
  const roomId = S.sel;
  net.send({ t: 'pins', room: roomId });
  const off = net.on('pins', (m) => {
    if (m.room !== roomId) return; off?.();
    openModal(`<div class="dlg wide-list"><h2>${icon('pin', 18)}Закреплённые</h2>
      <div class="res-list">${m.msgs.length ? m.msgs.map((x) => resRow(x)).join('') : `<span class="hint">Пока ничего не закреплено. ${MOBILE ? 'Нажмите на сообщение и подержите' : 'Наведите на сообщение → «⋯»'} → «Закрепить».</span>`}</div>
      <div class="dlg-btns"><button type="button" class="btn" data-close>Закрыть</button></div></div>`);
  });
}
function resRow(x, withRoom) {
  const r = withRoom && room(x.room);
  const txt = x.poll ? `📊 ${x.poll.q}` : U.plain(x.text) || (x.voice ? 'Голосовое сообщение' : x.files?.[0]?.name || '');
  return `<button type="button" class="res" data-go="${esc(x.room)}" data-mid="${x.id}">${avatar(x.author, 28)}<div><b>${esc(x.author.name)}${r ? ` <span class="res-room">${r.dm ? (r.group ? esc(r.name) : 'лично') : r.tp ? `${esc(r.up.name)}, ${esc(r.name)}` : esc(r.name)}</span>` : ''}<time>${esc(U.fmtDay(x.ts))}, ${U.fmtTime(x.ts)}</time></b><span>${esc(txt.slice(0, 200))}</span></div></button>`;
}
function searchDialog() {
  const roomId = S.sel;
  let scope = 'room', t = 0;
  openModal(`<div class="dlg wide-list"><h2>${icon('search', 18)}Поиск по сообщениям</h2>
    <input id="sq" type="search" placeholder="Что ищем? Слово, ссылка или имя файла" autocomplete="off">
    <div class="seg2" id="sscope"><button type="button" class="sel" data-v="room">${room(roomId)?.kind === 'forum' ? 'В этих обсуждениях' : 'В этом чате'}</button><button type="button" data-v="all">Везде на сервере</button></div>
    <div class="res-list" id="sres"><span class="hint">Введите хотя бы 2 буквы</span></div>
    <div class="dlg-btns"><button type="button" class="btn" data-close>Закрыть</button></div></div>`);
  const q = $('#sq'); q.focus();
  const run = () => {
    const v = q.value.trim();
    if (v.length < 2) { $('#sres').innerHTML = '<span class="hint">Введите хотя бы 2 буквы</span>'; return; }
    net.send({ t: 'search', q: v, room: scope === 'room' ? roomId : undefined });
  };
  q.oninput = () => { clearTimeout(t); t = setTimeout(run, 250); };
  $('#sscope').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; scope = b.dataset.v; for (const x of b.parentNode.children) x.classList.toggle('sel', x === b); run(); };
  const off = net.on('search', (m) => {
    const el = $('#sres'); if (!el) { off?.(); return; }
    if (m.q !== q.value.trim().toLowerCase()) return;
    el.innerHTML = m.results.length ? m.results.map((x) => resRow(x, !m.room)).join('') : `<span class="hint">Ничего не нашлось по «${esc(q.value.trim())}»</span>`;
  });
}
// переход к найденному/закреплённому сообщению: подгружаем историю, пока не найдём
document.addEventListener('click', (e) => { const b = e.target.closest?.('[data-go][data-mid]'); if (b) goMsg(b.dataset.go, b.dataset.mid); });
function goMsg(roomId, id) {
  closeModal();
  const tryJump = async (n = 0) => {
    if (S.sel !== roomId || !view.chatOn()) await selectRoom(roomId);
    const c = chat(roomId);
    if (c.list.some((x) => x.id === id)) { setTimeout(() => jumpTo(id), 50); return; }
    if (c.more && n < 30) { loadHistory(roomId, c.list[0]?.id); setTimeout(() => tryJump(n + 1), 400); return; }
    if (!c.loaded && n < 10) { setTimeout(() => tryJump(n + 1), 300); return; }
    toast('Сообщение не найдено — возможно, его удалили', 'warn');
  };
  tryJump();
}

// ---------- опросы ----------
function pollDialog() {
  const roomId = S.sel;
  openModal(`<div class="dlg"><h2>${icon('poll', 18)}Опрос</h2>
    <label class="lbl" for="pq">Вопрос</label><input id="pq" maxlength="200" placeholder="Во сколько играем?">
    <span class="lbl">Варианты</span><div id="popts" class="popts"></div>
    <button type="button" class="btn small" id="padd">${icon('plus', 14)}Ещё вариант</button>
    <label class="chk"><input type="checkbox" id="pmulti"> Можно выбрать несколько</label>
    <div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button><button type="button" class="btn primary" id="psend">Отправить опрос</button></div></div>`);
  const add = (v = '') => { const n = $('#popts').children.length; if (n >= 10) return; $('#popts').insertAdjacentHTML('beforeend', `<input maxlength="100" placeholder="Вариант ${n + 1}" value="${esc(v)}">`); };
  add(); add(); $('#pq').focus();
  $('#padd').onclick = () => { add(); $('#popts').lastElementChild.focus(); };
  $('#psend').onclick = () => {
    const q = $('#pq').value.trim(); const opts = [...$('#popts').children].map((x) => x.value.trim()).filter(Boolean);
    if (!q) return toast('Напишите вопрос', 'warn');
    if (opts.length < 2) return toast('Нужно хотя бы 2 варианта', 'warn');
    net.send({ t: 'msg', room: roomId, poll: { q, opts, multi: $('#pmulti').checked } });
    closeModal();
  };
}
function pollHtml(m) {
  const p = m.poll; const total = new Set(p.opts.flatMap((o) => o.v)).size;
  const voted = p.opts.some((o) => o.v.includes(S.me.id));
  return `<div class="poll"><b class="poll-q">${icon('poll', 15)}${esc(p.q)}</b><small>${p.multi ? 'Можно выбрать несколько' : 'Один вариант'} · ${total ? `${total} ${U.plural(total, 'голос', 'голоса', 'голосов')}` : 'пока никто не голосовал'}</small>
    ${p.opts.map((o, i) => { const pct = total ? Math.round((o.v.length / total) * 100) : 0; const mine = o.v.includes(S.me.id);
      return `<button type="button" class="poll-o${mine ? ' mine' : ''}" data-vote="${i}" title="${esc(o.v.map((id) => user(id)?.name || (S.members || []).find((x) => x.id === id)?.name || '…').join(', '))}"><i style="width:${voted ? pct : 0}%"></i><span>${mine ? icon('check', 13, 3) : ''}${esc(o.t)}</span>${voted ? `<em>${pct}% · ${o.v.length}</em>` : ''}</button>`; }).join('')}</div>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-vote]'); if (!b) return;
  net.send({ t: 'vote', room: S.sel, id: b.closest('.msg').dataset.id, opt: +b.dataset.vote });
});
net.on('poll', (m) => { const x = chat(m.room).list.find((y) => y.id === m.id); if (x) { x.poll = m.poll; if (m.room === S.sel) renderFeed('keep'); } });
net.on('pin', (m) => {
  const x = chat(m.room).list.find((y) => y.id === m.id); if (x) { if (m.pin) x.pin = m.pin; else delete x.pin; if (m.room === S.sel) renderFeed('keep'); }
  if (m.pin && m.room === S.sel) toast(`${m.by} закрепил(а) сообщение`);
});

// ---------- события: «созвон в субботу в 20:00» ----------
function fmtWhen(ts) {
  const d = new Date(ts); const t = U.fmtTime(ts);
  if (U.dayKey(ts) === U.dayKey(Date.now())) return `сегодня в ${t}`;
  if (U.dayKey(ts) === U.dayKey(Date.now() + 864e5)) return `завтра в ${t}`;
  return `${d.toLocaleDateString(globalThis.ZV_LANG?.locale || 'ru-RU', { weekday: 'short', day: 'numeric', month: 'long' })}, ${t}`;
}
// событие, которое повторяется само
const REP = { d: 'Каждый день', w: 'Каждую неделю', '2w': 'Раз в две недели', m: 'Раз в месяц' };
function eventDialog() {
  const d = new Date(Date.now() + 3600e3); d.setMinutes(0, 0, 0);
  const pad = (x) => String(x).padStart(2, '0');
  const val = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:00`;
  openModal(`<div class="dlg"><h2>${icon('calendar', 18)}Новое событие</h2>
    <label class="lbl" for="evt">Что</label><input id="evt" maxlength="100" placeholder="Играем в CS2">
    <label class="lbl" for="evd">Когда</label><input id="evd" type="datetime-local" value="${val}">
    <label class="lbl" for="evr">Где</label><select id="evr"><option value="">Без комнаты</option>${S.rooms.filter((r) => !r.kind).map((r) => `<option value="${r.id}"${r.id === S.sel ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}</select>
    <label class="lbl" for="evx">Подробности</label><input id="evx" maxlength="300" placeholder="Необязательно">
    ${plus.srv() ? `<label class="lbl" for="evp">Повторять</label><select id="evp"><option value="">Один раз</option>${Object.entries(REP).map(([k, t]) => `<option value="${k}">${t}</option>`).join('')}</select>` : ''}
    <span class="hint">Всем на сервере придёт напоминание за 15 минут и в момент начала.</span>
    <div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button><button type="button" class="btn primary" id="evok">Создать</button></div></div>`);
  $('#evt').focus();
  $('#evok').onclick = () => {
    const title = $('#evt').value.trim(); const ts = new Date($('#evd').value).getTime();
    if (!title) return toast('Напишите, что за событие', 'warn');
    if (!ts || ts < Date.now()) return toast('Выберите время в будущем', 'warn');
    net.send({ t: 'event_create', title, ts, room: $('#evr').value || null, desc: $('#evx').value.trim(), ...($('#evp')?.value ? { rep: $('#evp').value, tz: Intl.DateTimeFormat().resolvedOptions().timeZone } : {}) });
    closeModal();
  };
}
function eventMenu(anchor, id) {
  const e = (S.events || []).find((x) => x.id === id); if (!e) return;
  const names = e.going.map((x) => user(x)?.name || (S.members || []).find((m) => m.id === x)?.name || '…');
  const items = [];
  if (e.room && room(e.room)) items.push({ label: 'Войти в комнату', icon: 'phone', fn: () => { selectRoom(e.room); joinVoice(e.room); } });
  items.push({ label: e.going.includes(S.me.id) ? 'Не пойду' : 'Пойду', icon: 'check', fn: () => net.send({ t: 'event_go', id }) });
  if (e.rep && (e.by.id === S.me.id || myCan('events'))) items.push({ label: 'Пропустить этот раз', icon: 'next', fn: () => net.send({ t: 'event_skip', id }) });
  if (e.by.id === S.me.id || myCan('events')) items.push('-', { label: e.rep ? 'Удалить со всеми повторами' : 'Удалить событие', icon: 'trash', danger: true, fn: () => net.send({ t: 'event_del', id }) });
  openMenu(anchor, items, { head: `<div class="menu-head"><b>${esc(e.title)}</b><br>${esc(fmtWhen(e.ts))}${e.rep ? `<br>${REP[e.rep]}` : ''}${e.desc ? `<br>${esc(e.desc)}` : ''}<br>Идут: ${esc(names.join(', ') || 'пока никто')}</div>` });
}
// напоминания: «через 15 минут» и «начинается». Сервер шлёт их только тем, кто в эту минуту на связи,
// поэтому телефон ставит их в будильник сам, а компьютер при подключении показывает пропущенное
const evKey = (e, soon) => `${e.id}:${soon ? 1 : 0}`;
const evSeen = new Set(JSON.parse(localStorage.getItem('zv-ev-seen') || '[]'));
function evMark(k) { evSeen.add(k); localStorage.setItem('zv-ev-seen', JSON.stringify([...evSeen].slice(-80))); }
function evText(e, soon) { return soon ? `Через 15 минут: ${e.title}` : `Начинается: ${e.title}`; }
function evAlert(e, soon) {
  const k = evKey(e, soon); if (evSeen.has(k)) return; evMark(k);
  const r = e.room && room(e.room);
  const text = evText(e, soon);
  if (!dnd()) { sounds.remind(); zv.attention(); }
  toast(text, 'info', r ? { label: 'Войти', fn: () => { selectRoom(r.id); joinVoice(r.id); } } : null, 15000);
  // на телефоне системное уведомление уже пришло из будильника
  if (!zv.eventReminders && !S.focused && !dnd()) notify(text, r ? `Комната «${r.name}»` : fmtWhen(e.ts), () => { if (r) selectRoom(r.id); });
  renderEvents();
}
function evSync() {
  const now = Date.now();
  for (const e of S.events || []) {
    // подключились позже, чем пришло напоминание: показать, если событие ещё не прошло (или идёт меньше 30 минут)
    if (now >= e.ts && now < e.ts + 30 * 60e3) evAlert(e, false);
    else if (now >= e.ts - 15 * 60e3 && now < e.ts) evAlert(e, true);
  }
  if (!zv.eventReminders) return;
  const num = (s) => { let h = 7; for (const c of s) h = (h * 31 + c.charCodeAt(0)) | 0; return 1e6 + (Math.abs(h) % 1e8); };
  const list = [];
  for (const e of S.events || []) {
    const r = e.room && room(e.room); const body = r ? `Комната «${r.name}»` : '';
    // повторяющееся — сразу на несколько раз вперёд: приложение могут долго не открывать
    const d = new Date(e.ts), day = d.getDate();
    for (let i = 0; i < (e.rep ? 4 : 1); i++) {
      const t = new Date(d); if (e.rep === 'm') { t.setDate(1); t.setMonth(d.getMonth() + i); t.setDate(Math.min(day, new Date(t.getFullYear(), t.getMonth() + 1, 0).getDate())); } else if (i) t.setDate(day + i * { d: 1, w: 7, '2w': 14 }[e.rep]);
      const x = i ? { ...e, id: `${e.id}+${i}` } : e;
      list.push({ id: num(evKey(x, true)), at: +t - 15 * 60e3, title: evText(e, true), body });
      list.push({ id: num(evKey(x, false)), at: +t, title: evText(e, false), body });
    }
  }
  for (const r of S.reminds || []) list.push({ id: num('rem' + r.id), at: r.ts - S.skew, title: 'Вы просили напомнить', body: `${r.m.n}: ${U.plain(r.m.t || '') || 'сообщение'}`.slice(0, 140) });
  zv.eventReminders(list.sort((a, b) => a.at - b.at));
}
net.on('events', (m) => {
  S.events = m.events || []; renderEvents(); evSync();
  if (m.created && m.by !== S.me?.id) { const e = S.events.find((x) => x.by.id === m.by) || S.events[S.events.length - 1]; if (e) toast(`Новое событие: ${e.title} — ${fmtWhen(e.ts)}`); }
});
net.on('event_alert', (m) => evAlert(m.ev, m.soon));
setInterval(renderEvents, 60e3);

// ---------- свои эмодзи и стикеры сервера ----------
const EMOJI = ['😀', '😂', '🤣', '😊', '😍', '😎', '🤔', '😏', '😴', '😭', '😡', '🤯', '🥳', '😱', '🙄', '😬', '👍', '👎', '👌', '🙏', '👏', '💪', '🤝', '✌️', '❤️', '🔥', '💯', '🎉', '✨', '⭐', '💀', '👀', '🎮', '🍕', '🍺', '☕', '🚀', '⚡', '✅', '❌'];
const emojiUrl = (name) => { const e = (S.emoji || []).find((x) => x.name === name); return e ? fileUrl(e.file) : null; };
// :name: → картинка; если сообщение — только один свой эмодзи, он показывается крупно (стикер)
function emojify(html, raw) {
  if (!S.emoji?.length || !html.includes(':')) return html;
  const tr = (raw || '').trim();
  const sticker = /^:[a-z0-9_]{2,24}:$/.test(tr) && !!emojiUrl(tr.slice(1, -1));
  return html.replace(/:([a-z0-9_]{2,24}):/g, (all, n) => { const u = emojiUrl(n); return u ? `<img class="${sticker ? 'sticker' : 'cemoji'}" src="${u}" alt=":${n}:" title=":${n}:" draggable="false">` : all; });
}
// вкладка «Эмодзи» в окошке рядом с полем ввода; вторая вкладка, стикеры, живёт в stick.js
function emojiHtml() {
  const own = S.emoji || [];
  return `<div class="emo-scroll">
    ${own.length ? `<span class="eyebrow">Эмодзи сервера</span><div class="emo-grid own">${own.map((e) => `<button type="button" data-ins=":${e.name}:" title=":${e.name}: · добавил(а) ${esc(e.by)}"><img src="${fileUrl(e.file)}" alt=":${e.name}:"></button>`).join('')}</div>` : ''}
    <span class="eyebrow">Обычные</span><div class="emo-grid">${EMOJI.map((e) => `<button type="button" data-ins="${e}">${e}</button>`).join('')}</div></div>
    <button type="button" class="btn small" id="emo-add">${icon('plus', 14)}Добавить свой эмодзи</button>`;
}
function emojiClick(e) {
  if (e.target.closest('#emo-add')) { closeMenu(); return assetDialog('emoji'); }
  const b = e.target.closest('[data-ins]'); if (!b) return;
  const ta = $('#msg'), s = ta.selectionStart ?? ta.value.length;
  ta.value = ta.value.slice(0, s) + b.dataset.ins + ta.value.slice(ta.selectionEnd ?? s);
  ta.focus(); ta.selectionStart = ta.selectionEnd = s + b.dataset.ins.length; autosize();
  if (!e.shiftKey) closeMenu();
}
// добавить эмодзи (картинка) или звук для звуковой панели
function assetDialog(kind) {
  const isE = kind === 'emoji';
  const list = isE ? S.emoji || [] : S.sounds || [];
  openModal(`<div class="dlg"><h2>${icon(isE ? 'smile' : 'music', 18)}${isE ? 'Свой эмодзи или стикер' : 'Свой звук'}</h2>
    <span class="hint">${isE ? 'Картинка PNG, GIF или WebP до 1 МБ. Лучше квадратная, на прозрачном фоне.' : 'Короткий звук MP3, OGG или WAV до 1 МБ — 1–5 секунд.'}</span>
    <label class="lbl" for="an">Название</label><input id="an" maxlength="24" placeholder="${isE ? 'pepe_ok' : 'bruh'}">
    <label class="lbl" for="af">Файл</label><input id="af" type="file" accept="${isE ? 'image/png,image/gif,image/webp,image/jpeg' : 'audio/*'}">
    ${list.length ? `<span class="lbl">Уже есть — ${list.length}</span><div class="asset-list">${list.map((a) => `<span class="asset">${isE ? `<img src="${fileUrl(a.file)}" alt="">` : icon('music', 14)}<b>${esc(a.name)}</b><button type="button" class="x" data-adel="${esc(a.name)}" title="Удалить">${icon('x', 11, 3)}</button></span>`).join('')}</div>` : ''}
    <div class="dlg-btns"><button type="button" class="btn" data-close>Закрыть</button><button type="button" class="btn primary" id="aok">Добавить</button></div></div>`);
  $('#af').onchange = () => { const f = $('#af').files[0]; if (f && !$('#an').value) $('#an').value = f.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 24); };
  for (const d of document.querySelectorAll('[data-adel]')) d.onclick = () => { net.send({ t: 'asset_del', kind: isE ? 'emoji' : 'sound', name: d.dataset.adel }); d.parentNode.remove(); };
  $('#aok').onclick = async () => {
    const name = $('#an').value.trim().toLowerCase(); const f = $('#af').files[0];
    if (!/^[a-z0-9_]{2,24}$/.test(name)) return toast('Название — 2–24 латинские буквы, цифры или _', 'warn');
    if (!f) return toast('Выберите файл', 'warn');
    if (f.size > 1048576) return toast('Файл больше 1 МБ', 'warn');
    const b = $('#aok'); b.disabled = true; b.textContent = 'Загружаю…';
    try {
      const res = await upload({ name: f.name, file: f, mime: f.type || (isE ? 'image/png' : 'audio/mpeg'), size: f.size });
      net.send({ t: 'asset_add', kind: isE ? 'emoji' : 'sound', name, file: res.id });
      toast(isE ? `Эмодзи :${name}: добавлен` : `Звук «${name}» добавлен`, 'ok'); closeModal();
    } catch (e) { toast(e.message, 'warn'); b.disabled = false; b.textContent = 'Добавить'; }
  };
}
net.on('assets', (m) => { S.emoji = m.emoji || []; S.sounds = m.sounds || []; renderFeed('keep'); });

// ---------- звуковая панель ----------
const BOARD = [['horn', '📯', 'Горн'], ['drum', '🥁', 'Ба-дум-тсс'], ['clap', '👏', 'Аплодисменты'], ['fail', '🎺', 'Провал'], ['win', '🏆', 'Победа'], ['tada', '🎉', 'Та-да'], ['bell', '🔔', 'Колокольчик'], ['boing', '🤪', 'Боинг'], ['laser', '🔫', 'Лазер'], ['knock', '🚪', 'Тук-тук']];
const sbVol = () => (S.cfg.sbVol ?? 60) / 100;
function boardMenu(anchor) {
  const own = S.sounds || [];
  const many = BOARD.length + own.length > 12;
  const btn = (k, e, n, t) => `<button type="button" data-sb="${esc(k)}" title="${esc(t || n)}"><span>${e}</span><b>${esc(n)}</b></button>`;
  openMenu(anchor, `<div class="board">
    ${many ? '<input class="txt sb-q" id="sb-q" placeholder="Найти звук" autocomplete="off">' : ''}
    <div class="board-scroll">
      ${own.length ? `<span class="eyebrow">Звуки сервера</span><div class="board-grid">${own.map((a) => btn(a.name, '🔊', a.name, `Добавил(а) ${a.by}`)).join('')}</div><span class="eyebrow">Стандартные</span>` : ''}
      <div class="board-grid">${BOARD.map(([k, e, n]) => btn(`b:${k}`, e, n)).join('')}</div>
    </div>
    <div class="pop-row"><span>Громкость звуков у вас</span><output id="sbv-o">${Math.round(sbVol() * 100)}%</output></div>
    <input type="range" id="sbv" min="0" max="100" step="5" value="${Math.round(sbVol() * 100)}" style="--p:${sbVol() * 100}%" aria-label="Громкость звуков">
    <div class="board-foot"><button type="button" class="btn small" id="sb-add">${icon('plus', 14)}Свой звук</button>
      <span class="hint">${MOBILE ? 'Нажали — слышат все в комнате. Подержать — послушать только у себя' : 'Щелчок — слышат все в комнате. Правой кнопкой — послушать только у себя'}</span></div></div>`, { pop: true });
  const menu = $('#menu');
  $('#sbv', menu).oninput = (e) => { const v = +e.target.value; e.target.style.setProperty('--p', `${v}%`); $('#sbv-o', menu).textContent = `${v}%`; S.cfg.sbVol = v; };
  $('#sbv', menu).onchange = () => saveCfg({ sbVol: S.cfg.sbVol });
  const q = $('#sb-q', menu);
  if (q) {
    q.oninput = () => {
      const t = q.value.trim().toLowerCase();
      for (const b of menu.querySelectorAll('[data-sb]')) b.hidden = !!t && !b.textContent.toLowerCase().includes(t);
    };
    setTimeout(() => q.focus(), 30);
  }
  menu.onclick = (e) => {
    if (e.target.closest('#sb-add')) { closeMenu(); return assetDialog('sound'); }
    const b = e.target.closest('[data-sb]'); if (!b) return;
    // сервер пропускает один звук в 1,2 с — показываем это, а не теряем нажатия молча
    if (Date.now() < (S.sbCool || 0)) { b.classList.remove('nope'); void b.offsetWidth; b.classList.add('nope'); return; }
    S.sbCool = Date.now() + 1250;
    net.send({ t: 'sb', sound: b.dataset.sb });
    b.classList.remove('sent'); void b.offsetWidth; b.classList.add('sent');
    menu.querySelector('.board')?.classList.add('cool');
    setTimeout(() => $('#menu .board')?.classList.remove('cool'), 1250);
  };
  menu.oncontextmenu = (e) => {
    const b = e.target.closest('[data-sb]'); if (!b) return;
    e.preventDefault();
    sbPlay(b.dataset.sb); // только у себя
    b.classList.remove('sent'); void b.offsetWidth; b.classList.add('sent');
  };
}
// проиграть звук панели у себя
function sbPlay(sound) {
  if (sound.startsWith('b:')) { sounds.board(sound.slice(2), sbVol()); return; }
  const a = (S.sounds || []).find((x) => x.name === sound); if (!a) return;
  const el = new Audio(fileUrl(a.file)); el.volume = Math.min(1, sbVol());
  const o = S.cfg.audio?.output; if (o && o !== 'default') el.setSinkId?.(o)?.catch(() => {});
  el.play()?.catch(() => {});
}
// подпись «Вова: 📯 Горн» сверху — видно, кто включил звук
function sbChip(from, sound) {
  let feed = $('#sb-feed');
  if (!feed) { feed = document.createElement('div'); feed.id = 'sb-feed'; feed.className = 'sb-feed'; document.body.append(feed); }
  const b = sound.startsWith('b:') ? BOARD.find((x) => x[0] === sound.slice(2)) : null;
  const who = from === S.me.id ? 'Вы' : user(from)?.name || '';
  const chip = document.createElement('div');
  chip.className = 'sb-chip';
  chip.innerHTML = `<b>${esc(who)}</b><span>${b ? b[1] : '🔊'}</span>${esc(b ? b[2] : sound)}`;
  feed.append(chip);
  while (feed.children.length > 3) feed.firstChild.remove();
  setTimeout(() => chip.remove(), 2600);
}
net.on('sb', (m) => {
  if (!S.voiceRoom || S.deaf || voice.userVol[m.from]?.mute) return;
  sbPlay(m.sound);
  sbChip(m.from, m.sound);
  const t = document.querySelector(`.tile[data-uid="${m.from}"]`); if (t) { t.classList.remove('sbfx'); void t.offsetWidth; t.classList.add('sbfx'); }
});

// ---------- запись разговора ----------
function recordStart() {
  if (S.rec2) return;
  dialog({ title: 'Записать разговор?', text: 'Все в комнате увидят, что идёт запись. Файл сохранится у вас на компьютере, на сервер он не отправляется.', ico: 'rec', ok: 'Начать запись', onOk: () => {
    const ctx = new AudioContext(); const dest = ctx.createMediaStreamDestination();
    const srcs = new Map();
    const attach = () => {
      if (mic.track && !srcs.has('me')) { try { const s = ctx.createMediaStreamSource(new MediaStream([mic.track])); s.connect(dest); srcs.set('me', s); } catch { /* */ } }
      for (const { id, stream } of voice.remoteStreams()) if (!srcs.has(id)) { try { const s = ctx.createMediaStreamSource(stream); s.connect(dest); srcs.set(id, s); } catch { /* */ } }
    };
    attach();
    const mime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg'].find((x) => MediaRecorder.isTypeSupported(x)) || '';
    const rec = new MediaRecorder(dest.stream, mime ? { mimeType: mime, audioBitsPerSecond: 96000 } : {});
    const chunks = [];
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = () => {
      clearInterval(S.rec2?.timer); ctx.close().catch(() => {});
      const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
      const r = room(S.rec2?.room); const d = new Date(S.rec2?.since || Date.now());
      const name = `Rumpus ${(r?.name || '').replace(/[\\/:*?\x22<>|]/g, '')} ${d.toLocaleDateString('ru-RU')} ${String(d.getHours()).padStart(2, '0')}-${String(d.getMinutes()).padStart(2, '0')}.webm`;
      S.rec2 = null; sendState(); renderAll();
      zv.download(URL.createObjectURL(blob), name);
      toast('Запись готова — выберите, куда сохранить', 'ok');
    };
    rec.start(1000);
    S.rec2 = { rec, room: S.voiceRoom, since: Date.now(), timer: setInterval(() => { attach(); renderVpanel(); }, 1000) };
    sendState(); renderAll();
  } });
}
function recordStop() { if (S.rec2 && S.rec2.rec.state !== 'inactive') S.rec2.rec.stop(); }
net.on('rec', (m) => { toast(m.on ? `${m.from.name} записывает разговор` : `${m.from.name} остановил(а) запись`, m.on ? 'warn' : 'info'); });

// ---------- шёпот: сказать одному, остальные не слышат ----------
function whisperTo(id) {
  const u = user(id);
  if (S.whisper) net.send({ t: 'whisper', to: S.whisper, on: false });
  S.whisper = S.whisper === id || !u || u.voice !== S.voiceRoom ? null : id;
  voice.whisper(S.whisper); plus.momSync();
  if (S.whisper) net.send({ t: 'whisper', to: id, on: true });
  renderAll();
}
net.on('whisper', (m) => {
  S.whispers = S.whispers || new Set();
  if (m.on) { S.whispers.add(m.from); if (!dnd()) sounds.whisper(); } else S.whispers.delete(m.from);
  plus.momSync();
  renderStage(); renderVpanel();
});
function whisperBar() {
  const parts = [];
  if (S.whisper) parts.push(`<div class="wbar">${icon('ear', 14)}<span>Вы шепчете <b>${esc(user(S.whisper)?.name || '')}</b> — остальные вас не слышат</span><button type="button" class="btn small" id="w-stop">Говорить всем</button></div>`);
  for (const id of S.whispers || []) { const u = user(id); if (u && u.voice === S.voiceRoom) parts.push(`<div class="wbar in">${icon('ear', 14)}<span><b>${esc(u.name)}</b> шепчет вам</span></div>`); }
  return parts.join('');
}
document.addEventListener('click', (e) => { if (e.target.closest?.('#w-stop')) whisperTo(S.whisper); });

// ---------- смотреть вместе: YouTube или видео из чата, у всех синхронно ----------
const ytId = (s) => { const m = /(?:youtu\.be\/|youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/))([A-Za-z0-9_-]{11})/.exec(s || '') || /^([A-Za-z0-9_-]{11})$/.exec((s || '').trim()); return m ? m[1] : null; };
function watchDialog() {
  const vids = [];
  for (const c of [chat(S.voiceRoom), chat(S.sel)]) for (const m of c.list) for (const f of m.files || []) if (!f.expired && /^video\//.test(f.mime || '') && !vids.some((v) => v.id === f.id)) vids.push(f);
  openModal(`<div class="dlg"><h2>${icon('tv', 18)}Смотреть вместе</h2>
    <span class="hint">Видео идёт у всех в комнате одновременно: пауза и перемотка — тоже у всех.</span>
    <label class="lbl" for="wy">Ссылка на YouTube</label><input id="wy" placeholder="https://youtu.be/…">
    ${!MOBILE ? `<span class="lbl">Или фильм с компьютера</span><button type="button" class="res wt-local" id="wloc">${icon('screen', 18)}<div><b>Выбрать файл…</b><span>Идёт трансляцией от вас — на сервер ничего не загружается, размер не важен</span></div></button>` : ''}
    ${vids.length ? `<span class="lbl">Или видео из чата</span><div class="res-list">${vids.slice(-12).reverse().map((f) => `<button type="button" class="res" data-wfile="${f.id}" data-wname="${esc(f.name)}">${icon('video', 18)}<div><b>${esc(f.name)}</b><span>${U.fmtSize(f.size)}</span></div></button>`).join('')}</div>` : '<span class="hint">Видео, отправленные в чат, тоже можно смотреть вместе — они появятся здесь.</span>'}
    <div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button><button type="button" class="btn primary" id="wok">Смотреть</button></div></div>`);
  $('#wy').focus();
  $('#wok').onclick = () => { const id = ytId($('#wy').value); if (!id) return toast('Не похоже на ссылку YouTube', 'warn'); net.send({ t: 'wt', act: 'set', kind: 'yt', vid: id, name: 'YouTube' }); closeModal(); };
  for (const b of document.querySelectorAll('[data-wfile]')) b.onclick = () => { net.send({ t: 'wt', act: 'set', kind: 'file', vid: b.dataset.wfile, name: b.dataset.wname }); closeModal(); };
  const lb = $('#wloc');
  if (lb) lb.onclick = () => {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'video/*,.mkv,.avi,.mov,.m4v,.ts';
    inp.onchange = () => { const f = inp.files[0]; if (f) { closeModal(); startMovie(f); } };
    inp.click();
  };
}
// фильм с компьютера: играет у вас, остальным идёт трансляцией (как экран, но со звуком фильма)
function startMovie(file) {
  if (!S.voiceRoom) return;
  if (S.share && !S.share.movie) stopShare(true);
  stopMovie(true);
  S.movie = { url: URL.createObjectURL(file), name: file.name };
  net.send({ t: 'wt', act: 'set', kind: 'local', name: file.name.replace(/\.[^.]+$/, '') });
}
function stopMovie(silent) {
  if (!S.movie) return;
  clipStop();
  if (S.share?.movie) { S.share.stream.getTracks().forEach((t) => t.stop()); voice.setShare(null); S.share = null; sendState(); }
  URL.revokeObjectURL(S.movie.url); S.movie = null;
  if (!silent) renderAll();
}
function movieShare(v) {
  // захват с самого плеера: кадры и звук фильма без рабочего стола
  if (S.share?.movie || !S.voiceRoom) return;
  let stream;
  try { stream = v.captureStream(); } catch { toast('Не получилось показать этот файл', 'warn'); return; }
  const video = stream.getVideoTracks()[0];
  if (!video) { toast('В этом файле видео в формате, который не открывается. Подойдут MP4, MKV или WebM с H.264, VP9 или AV1', 'warn', null, 9000); return; }
  video.contentHint = 'detail';
  S.share = { stream, q: 'motion', movie: true };
  // фильм — почти без потерь: до 1080p, битрейт по размеру кадра; 4K ужимаем до 1080p
  const h = v.videoHeight || 1080, scale = h > 1080 ? h / 1080 : 1, eh = h / scale;
  const kbps = eh >= 1000 ? 14000 : eh >= 700 ? 8000 : 5000;
  voice.setShare({ video, audio: stream.getAudioTracks()[0] || null, fps: 30, kbps, motion: true, movie: true, scale });
  sendState(); renderVpanel();
  setTimeout(() => { if (S.movie && !v.paused && v.webkitAudioDecodedByteCount === 0 && v.mozHasAudio !== false) toast('Звук этого файла не поддерживается (часто так с AC3 и DTS в MKV). Видео идёт без звука', 'warn', null, 9000); }, 4000);
}
// громкость совместного просмотра — у каждого своя
const wtVol = () => (S.cfg.wtVol ?? 80);
function wtSetVol(x) {
  const v = WT.el?.querySelector('.wt-body video'); if (v) v.volume = x / 100;
  ytCmd('setVolume', [x]); ytCmd(x ? 'unMute' : 'mute');
}
// вход в YouTube: с адресов VPN плеер просит подтвердить, что вы не бот
async function ytLogin() {
  if (!zv.yt) return;
  const ok = await zv.yt.login();
  S.ytSigned = ok;
  if (ok) { toast('Вы вошли в YouTube — плеер перезагружается', 'ok'); WT.key = ''; renderWatch(); }
}
if (zv.yt) zv.yt.status().then((x) => { S.ytSigned = x; });
const WT = { el: null, key: '', applying: 0, yt: { t: 0 } };
function wtSend(act, pos) { net.send({ t: 'wt', act, pos }); }
function ytCmd(func, args = []) { WT.el?.querySelector('iframe')?.contentWindow?.postMessage(JSON.stringify({ event: 'command', func, args }), '*'); }
function renderWatch() {
  const box = $('#wt'); if (!box) return;
  const w = S.voiceRoom && S.wt;
  if (!w) { if (!box.hidden) { box.hidden = true; box.innerHTML = ''; WT.key = ''; WT.el = null; } return; }
  const key = `${w.kind}:${w.vid}`;
  if (WT.key !== key) {
    WT.key = key; box.hidden = false;
    const org = location.origin.startsWith('http') ? location.origin : 'https://chernovone.github.io';
    const local = w.kind === 'local', host = local && w.host === S.me.id;
    if (local && !host) {
      // зрителю фильм приходит трансляцией — открываем её сами
      box.hidden = true; box.innerHTML = ''; WT.el = null;
      setTimeout(() => { if (S.wt?.kind === 'local' && S.watch !== w.host && user(w.host)?.screen) openWatch(w.host); }, 1500);
      return;
    }
    if (local && !S.movie) { wtSend('stop'); return; } // перезапустили приложение — файла уже нет
    const vol = wtVol();
    box.innerHTML = `<div class="wt-head">${icon('tv', 15)}<b>${local ? 'Показываете фильм' : 'Смотрим вместе'}</b><span>${esc(w.name || '')}${local ? '' : ` · включил(а) ${esc(w.by || '')}`}</span>
      ${w.kind === 'yt' && zv.yt && !S.ytSigned ? `<button type="button" class="btn small" id="wt-yt" title="Если YouTube просит войти или подтвердить, что вы не бот">Войти в YouTube</button>` : ''}
      ${local ? '' : `<span class="scr-vol wt-vol" title="Громкость — только у вас">${icon('volume', 15)}<input type="range" id="wt-vol" min="0" max="100" step="5" value="${vol}" style="--p:${vol}%" aria-label="Громкость"></span>`}
      ${clipBtn()}${cfBtn() || '<span data-cftog hidden></span>'}<button type="button" class="icon-btn" id="wt-full" title="Во весь экран — камеры останутся поверх">${icon('expand', 16)}</button>
      <button type="button" class="btn small" id="wt-stop">Закончить у всех</button></div>
      <div class="wt-body">${w.kind === 'yt'
        ? `<iframe allow="autoplay; encrypted-media; fullscreen" allowfullscreen src="https://www.${S.ytSigned ? 'youtube.com' : 'youtube-nocookie.com'}/embed/${w.vid}?enablejsapi=1&autoplay=1&playsinline=1&rel=0&origin=${encodeURIComponent(org)}"></iframe>`
        : `<video ${local ? '' : 'crossorigin="anonymous" '}src="${local ? S.movie.url : fileUrl(w.vid)}" controls controlslist="nofullscreen noremoteplayback" disablepictureinpicture playsinline${local ? ' autoplay' : ''}></video>`}</div>
      ${local ? '<span class="hint wt-note">Остальные видят фильм трансляцией со звуком, громкость у каждого своя. Пауза и перемотка — у вас.</span>' : ''}`;
    WT.el = box;
    $('#wt-stop').onclick = () => { wtSend('stop'); stopMovie(); };
    const yb = $('#wt-yt'); if (yb) yb.onclick = ytLogin;
    $('#wt-full').onclick = () => (document.fullscreenElement ? document.exitFullscreen() : box.requestFullscreen().catch(() => {}));
    const bv = box.querySelector('.wt-body video'); if (bv) bv.ondblclick = () => $('#wt-full').click();
    const vr = $('#wt-vol'); if (vr) vr.oninput = (e) => { const x = +e.target.value; e.target.style.setProperty('--p', `${x}%`); saveCfg({ wtVol: x }); wtSetVol(x); };
    if (local) {
      const v = box.querySelector('video');
      v.volume = 0.8;
      v.addEventListener('playing', () => movieShare(v), { once: true });
      v.onerror = () => { toast('Этот файл не открывается. Подойдут MP4, MKV или WebM с H.264, VP9 или AV1', 'warn', null, 9000); wtSend('stop'); stopMovie(); };
      return;
    }
    const v = box.querySelector('video');
    if (v) {
      v.volume = vol / 100;
      v.onloadedmetadata = () => wtApply();
      for (const ev of ['play', 'pause', 'seeked']) v.addEventListener(ev, () => {
        if (Date.now() < WT.applying) return;
        wtSend(ev === 'seeked' ? 'seek' : ev, v.currentTime);
      });
    } else {
      const f = box.querySelector('iframe');
      f.onload = () => { const ping = () => f.contentWindow?.postMessage(JSON.stringify({ event: 'listening', id: 'zv' }), '*'); ping(); setTimeout(ping, 800); setTimeout(() => { wtApply(); wtSetVol(vol); }, 1200); };
    }
  }
  wtApply();
}
// подогнать своё видео под общее состояние
function wtApply() {
  const w = S.wt; if (!w || !WT.el || w.kind === 'local') return;
  const target = w.playing ? w.t + (Date.now() - w.recvAt) / 1000 : w.t;
  WT.applying = Date.now() + 800;
  const v = WT.el.querySelector('video');
  if (v) {
    if (v.readyState >= 1 && Math.abs(v.currentTime - target) > 1.2) v.currentTime = target;
    if (w.playing && v.paused) v.play().catch(() => {});
    if (!w.playing && !v.paused) v.pause();
  } else {
    if (Math.abs(WT.yt.t - target) > 2) ytCmd('seekTo', [target, true]);
    ytCmd(w.playing ? 'playVideo' : 'pauseVideo');
  }
}
addEventListener('message', (e) => {
  if (!WT.el || !S.wt || S.wt.kind !== 'yt' || !/youtube/.test(e.origin)) return;
  let d; try { d = JSON.parse(e.data); } catch { return; }
  if (d.event !== 'infoDelivery' || !d.info) return;
  if (d.info.currentTime != null) WT.yt.t = d.info.currentTime;
  if (d.info.playerState == null || Date.now() < WT.applying) return;
  const st = d.info.playerState; // 1 — играет, 2 — пауза
  if (st === 2 && S.wt.playing) wtSend('pause', WT.yt.t);
  else if (st === 1 && !S.wt.playing) wtSend('play', WT.yt.t);
  else if (st === 1 && S.wt.playing) { const exp = S.wt.t + (Date.now() - S.wt.recvAt) / 1000; if (Math.abs(exp - WT.yt.t) > 4) wtSend('seek', WT.yt.t); }
});
net.on('wt', (m) => {
  if (m.room !== S.voiceRoom) return;
  const had = !!S.wt;
  S.wt = m.w ? { ...m.w, recvAt: Date.now() } : null;
  if (m.act === 'set' && m.by && m.by !== S.me.name) toast(`${m.by} включил(а) совместный просмотр`);
  if (!S.wt && had && m.by) toast(`${m.by} закончил(а) совместный просмотр`);
  if (S.movie && (!S.wt || S.wt.kind !== 'local' || S.wt.host !== S.me.id)) stopMovie(true);
  if (!S.wt && had && S.watch && !user(S.watch)?.screen) closeWatch();
  renderWatch(); renderVpanel();
});

// ---------- удалённое управление: как AnyDesk, только внутри разговора и с согласия ----------
// Управляющий видит экран через обычную трансляцию, а мышь и клавиши идут напрямую по каналу данных.
// S.rc = { role: 'host' | 'ctl', peer, since, game, ownShare }
const rcName = (id) => user(id)?.name || 'собеседник';
function rcCanAsk(u) { return !!(u && u.id !== S.me?.id && S.voiceRoom && u.voice === S.voiceRoom && u.pc); }
function rcAsk(uid) {
  if (S.rc) return toast(S.rc.peer === uid ? 'Управление уже идёт' : 'Сначала закончите текущее управление', 'warn');
  if (!rcCanAsk(user(uid))) return toast('Управлять можно только компьютером, и только если вы в одной комнате или звонке', 'warn');
  S.rcPending = uid;
  voice.rcSend(uid, { t: 'req' });
  toast(`Ждём, когда ${rcName(uid)} разрешит управление…`, 'info', null, 8000);
  clearTimeout(S.rcPendingT); S.rcPendingT = setTimeout(() => { if (S.rcPending === uid) { S.rcPending = null; toast(`${rcName(uid)} не ответил(а)`, 'warn'); } }, 45000);
}
voice.onRewatch = (id, stream) => {
  const v = $('#scr-video');
  if (S.watch === id && v && stream) { v.srcObject = stream; v.play().catch(() => {}); }
};
voice.onRc = (from, m) => {
  if (!m || typeof m !== 'object') return;
  if (m.t === 'dr') return plus.inkIn(from, m);
  // мы — тот, кем управляют
  if (m.t === 'req') return rcIncoming(from);
  if (m.t === 'stop') { if (S.rc?.peer === from) rcEnd(true, S.rc.role === 'host' ? `${rcName(from)} закончил(а) управление` : `${rcName(from)} прекратил(а) управление`); return; }
  if (S.rc?.role === 'host' && S.rc.peer === from && ['m', 'r', 'b', 'w', 'k', 'u', 'up'].includes(m.t)) { zv.rc?.input(m); return; }
  // мы — управляющий
  if (m.t === 'ok' && S.rcPending === from) { S.rcPending = null; clearTimeout(S.rcPendingT); rcCtlStart(from); return; }
  if (m.t === 'no' && S.rcPending === from) {
    S.rcPending = null; clearTimeout(S.rcPendingT);
    toast(m.why === 'busy' ? `${rcName(from)} уже управляет кто-то другой` : m.why === 'mobile' ? 'Телефоном управлять нельзя — только компьютером' : `${rcName(from)} не разрешил(а) управление`, 'warn');
  }
};
function rcIncoming(from) {
  const u = user(from);
  if (!u || u.voice !== S.voiceRoom) return;
  if (MOBILE || !zv.rc) return voice.rcSend(from, { t: 'no', why: 'mobile' });
  if (S.rc) return voice.rcSend(from, { t: 'no', why: 'busy' });
  if ((S.cfg.rcTrust || {})[from] || S.test?.features === 'rcauto') { toast(`${u.name} управляет вашим компьютером — вы разрешили это заранее`, 'warn', null, 6000); return rcHostStart(from); }
  sounds.message();
  let answered = false;
  const close = openModal(`<div class="dlg" role="alertdialog" aria-label="Запрос на управление">
    <span class="dlg-ico warn">${icon('mouse', 22)}</span>
    <h3>${esc(u.name)} просит управление вашим компьютером</h3>
    <p>Он увидит ваш экран и сможет двигать мышь и нажимать клавиши. По краю экрана будет красная рамка. Прекратить можно в любой момент — кнопкой в Rumpus или трижды нажав Esc.</p>
    <label class="chk"><input type="checkbox" id="rc-trust"> Разрешать ${esc(u.name)} без вопроса</label>
    <div class="dlg-btns"><button type="button" class="btn" id="rc-no">Отказать</button><button type="button" class="btn primary" id="rc-yes">Разрешить</button></div></div>`,
  { onClose: () => { if (!answered) voice.rcSend(from, { t: 'no' }); } });
  $('#rc-no').onclick = () => close();
  $('#rc-yes').onclick = () => {
    answered = true;
    if ($('#rc-trust').checked) saveCfg({ rcTrust: { ...(S.cfg.rcTrust || {}), [from]: u.name } });
    close(); rcHostStart(from);
  };
}
async function rcHostStart(from) {
  // нужен экран, а не окно: им и будем управлять
  let ownShare = false;
  if (!S.share || S.share.movie || !String(S.share.src || '').startsWith('screen')) {
    let screens = [];
    try { screens = (await zv.screen.sources('screen')); } catch { /* */ }
    if (!screens.length) { voice.rcSend(from, { t: 'no' }); return toast('Не нашёл экран для показа', 'warn'); }
    const src = screens.length === 1 ? screens[0] : await rcPickScreen(screens);
    if (!src) { voice.rcSend(from, { t: 'no' }); return; }
    if (S.share) stopShare(true);
    await startShare(src.id, true, 'rc');
    if (!S.share) { voice.rcSend(from, { t: 'no' }); return; }
    ownShare = true;
  }
  if (!user(from) || user(from).voice !== S.voiceRoom) { if (ownShare) stopShare(); return; }
  await zv.rc.start(S.share.src, rcName(from));
  S.rc = { role: 'host', peer: from, since: Date.now(), ownShare };
  voice.rcSend(from, { t: 'ok' });
  renderAll();
}
function rcPickScreen(screens) {
  return new Promise((res) => {
    let done = false;
    const close = openModal(`<div class="dlg"><h2>${icon('screen', 18)}Каким экраном дать управлять?</h2>
      <div class="rc-screens">${screens.map((x, i) => `<button type="button" class="rc-scr" data-i="${i}">${x.thumb ? `<img src="${x.thumb}" alt="">` : ''}<span>${esc(x.name)}</span></button>`).join('')}</div>
      <div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button></div></div>`, { onClose: () => { if (!done) res(null); } });
    document.querySelector('.rc-screens').onclick = (e) => { const b = e.target.closest('[data-i]'); if (!b) return; done = true; close(); res(screens[+b.dataset.i]); };
  });
}
function rcCtlStart(from) {
  S.rc = { role: 'ctl', peer: from, since: Date.now(), game: false };
  toast(`Вы управляете компьютером ${rcName(from)}. ${MOBILE ? 'Водите пальцем как по тачпаду, щипок — зум. Кнопка в углу прячет панели' : 'Щёлкните по экрану, чтобы начать. Кнопки — у верхнего края картинки'}`, 'ok', null, 6000);
  const tryOpen = (n) => {
    if (S.rc?.peer !== from) return;
    if (user(from)?.screen) { if (S.watch !== from) openWatch(from); else rcAttach(); }
    else if (n < 40) setTimeout(() => tryOpen(n + 1), 250);
  };
  tryOpen(0);
  renderAll();
}
function rcEnd(remote, msg) {
  const r = S.rc; if (!r) return;
  S.rc = null;
  if (!remote) voice.rcSend(r.peer, { t: 'stop' });
  if (r.role === 'host') { zv.rc?.stop(); if (r.ownShare) stopShare(true); }
  else { rcDetach(); }
  toast(msg || 'Управление закончено');
  renderAll();
}
zv.rc?.onAbort(() => { if (S.rc?.role === 'host') rcEnd(false, 'Вы прекратили управление (трижды Esc)'); });

// кнопка в полосе трансляции
function rcBtn(uid) {
  if (S.rc?.role === 'ctl' && S.rc.peer === uid) {
    return `<span class="rc-bar">${MOBILE ? '' : `<button type="button" class="btn small${S.rc.game ? ' on' : ''}" data-rc="game" title="Мышь захватывается целиком — для игр. Выйти — Esc">${icon('gamepad', 14)}Игра</button>`}
      <button type="button" class="btn small danger-t" data-rc="end">${icon('x', 14)}Отпустить</button></span>`;
  }
  if (S.rc || !rcCanAsk(user(uid))) return '';
  return `<button type="button" class="btn small" data-rc="ask" data-uid="${uid}" title="Попросить управление мышью и клавиатурой">${icon('mouse', 14)}Управлять</button>`;
}
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-rc]'); if (!b) return;
  const a = b.dataset.rc;
  if (b.closest('#menu')) closeMenu();
  if (a === 'ask') rcAsk(b.dataset.uid);
  else if (a === 'end' || a === 'hstop') rcEnd(false);
  else if (a === 'game') rcGame(!S.rc?.game);
  else if (a === 'kb') rcKeyboard();
  else if (a === 'tog') { $('#screen')?.classList.toggle('rc-min'); rcTouchUi(); }
  else if (a === 'mode' && S.rcView) { S.rcView.touch = !S.rcView.touch; saveCfg({ rcTouchMode: S.rcView.touch ? 'touch' : 'pad' }); rcTouchUi(); toast(S.rcView.touch ? 'Режим «Касание»: курсор там, где палец. Повёл пальцем — тянешь с зажатой кнопкой' : 'Режим «Тачпад»: водите пальцем, касание — щелчок'); }
  else if (a === 'zoom1') S.rcZoomReset?.();
  else if (a.startsWith('key:')) rcTapKeys(a.slice(4).split('+'));
});
function refreshRcBtns() { const bar = document.querySelector('#screen .scr-bar [data-rcslot]'); if (bar && S.watch) bar.innerHTML = rcBtn(S.watch); }

// ---- управляющий: перехват мыши и клавиатуры над картинкой ----
const rcSend = (m, fast) => { if (S.rc?.role === 'ctl') voice.rcSend(S.rc.peer, m, fast); };
function rcVideoPoint(v, e) {
  // где картинка внутри <video> с полями (object-fit: contain)
  const r = v.getBoundingClientRect(), vw = v.videoWidth || 16, vh = v.videoHeight || 9;
  const k = Math.min(r.width / vw, r.height / vh), w = vw * k, h = vh * k;
  const x = (e.clientX - r.left - (r.width - w) / 2) / w, y = (e.clientY - r.top - (r.height - h) / 2) / h;
  return { x, y, inside: x >= 0 && x <= 1 && y >= 0 && y <= 1 };
}
let rcRaf = 0, rcMove = null;
function rcAttach() {
  const v = $('#scr-video'), box = $('#screen');
  plus.inkSet(false);
  if (!v || !box || S.rc?.role !== 'ctl' || box.querySelector('.rc-layer')) return;
  refreshRcBtns();
  const layer = document.createElement('div');
  layer.className = 'rc-layer'; layer.tabIndex = 0;
  layer.setAttribute('aria-label', `Экран ${rcName(S.rc.peer)} — управление`);
  box.appendChild(layer);
  if (MOBILE) { rcTouch(layer, box); return; }
  const flushMove = () => { rcRaf = 0; if (rcMove) { rcSend(rcMove, true); rcMove = null; } };
  layer.addEventListener('pointermove', (e) => {
    if (S.rc?.game && document.pointerLockElement === layer) { rcSend({ t: 'r', x: e.movementX, y: e.movementY }, true); return; }
    const p = rcVideoPoint(v, e); if (!p.inside) return;
    rcMove = { t: 'm', x: p.x, y: p.y };
    if (!rcRaf) rcRaf = requestAnimationFrame(flushMove);
  });
  layer.addEventListener('pointerdown', (e) => {
    layer.focus({ preventScroll: true });
    if (S.rc?.game && document.pointerLockElement !== layer) { layer.requestPointerLock?.({ unadjustedMovement: true })?.catch?.(() => layer.requestPointerLock()); }
    if (!S.rc?.game) { const p = rcVideoPoint(v, e); if (!p.inside) return; rcSend({ t: 'm', x: p.x, y: p.y }); }
    rcSend({ t: 'b', b: e.button === 2 ? 2 : e.button === 1 ? 1 : 0, d: true });
    e.preventDefault();
  });
  layer.addEventListener('pointerup', (e) => { rcSend({ t: 'b', b: e.button === 2 ? 2 : e.button === 1 ? 1 : 0, d: false }); e.preventDefault(); });
  layer.addEventListener('contextmenu', (e) => e.preventDefault());
  layer.addEventListener('dblclick', (e) => { e.stopPropagation(); e.preventDefault(); });
  layer.addEventListener('wheel', (e) => { e.preventDefault(); const k = e.deltaMode === 1 ? 40 : 1; rcSend({ t: 'w', y: Math.round(-e.deltaY * k * 1.2), x: Math.round(e.deltaX * k * 1.2) }); }, { passive: false });
  const key = (d) => (e) => {
    if (document.activeElement !== layer && document.pointerLockElement !== layer) return;
    if (e.code === 'Escape' && S.rc?.game && d) return; // Esc в игровом режиме отпускает мышь
    e.preventDefault(); e.stopPropagation();
    if (d && e.repeat && !['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space'].includes(e.code)) return;
    rcSend({ t: 'k', c: e.code, d });
  };
  S.rcKeys = { down: key(true), up: key(false), blur: () => rcSend({ t: 'up' }) };
  window.addEventListener('keydown', S.rcKeys.down, true);
  window.addEventListener('keyup', S.rcKeys.up, true);
  layer.addEventListener('blur', S.rcKeys.blur);
  document.addEventListener('pointerlockchange', rcLockChange);
  layer.focus({ preventScroll: true });
}
function rcLockChange() { if (S.rc?.role === 'ctl' && S.rc.game && !document.pointerLockElement) { S.rc.game = false; rcSend({ t: 'up' }); refreshRcBtns(); } }
function rcGame(on) {
  if (S.rc?.role !== 'ctl') return;
  S.rc.game = on;
  const layer = $('#screen .rc-layer');
  if (on && layer) { layer.requestPointerLock?.({ unadjustedMovement: true })?.catch?.(() => layer.requestPointerLock()); toast('Игровой режим: мышь у собеседника, чтобы выйти — Esc', 'info'); }
  if (!on && document.pointerLockElement) document.exitPointerLock();
  refreshRcBtns();
}
function rcDetach() {
  if (S.rcKeys) {
    window.removeEventListener('keydown', S.rcKeys.down, true);
    window.removeEventListener('keyup', S.rcKeys.up, true);
    S.rcKeys = null;
  }
  document.removeEventListener('pointerlockchange', rcLockChange);
  if (document.pointerLockElement) document.exitPointerLock();
  document.querySelector('#screen .rc-layer')?.remove();
  document.querySelector('#screen .rc-keys')?.remove();
  document.querySelector('#screen .rc-tog')?.remove();
  $('#screen')?.classList.remove('rc-min');
  document.body.classList.remove('rc-full');
  const sv = $('#scr-video'); if (sv) sv.style.transform = '';
  S.rcView = null; S.rcZoomReset = null;
  refreshRcBtns();
}

// ---- телефон: экран как тачпад + клавиатура и особые клавиши ----
function rcTouch(layer, box) {
  const v = $('#scr-video');
  const keys = document.createElement('div');
  keys.className = 'rc-keys';
  keys.innerHTML = `<button type="button" class="btn small" data-rc="kb" title="Клавиатура">${icon('keyboard', 15)}</button>
    <button type="button" class="btn small rc-mode" data-rc="mode"></button>
    <button type="button" class="btn small rc-zoom" data-rc="zoom1" hidden></button>
    ${[['Escape', 'Esc'], ['Tab', 'Tab'], ['MetaLeft', 'Win'], ['Enter', '⏎'], ['Backspace', '⌫'], ['ArrowLeft', '←'], ['ArrowUp', '↑'], ['ArrowDown', '↓'], ['ArrowRight', '→'], ['AltLeft+Tab', 'Alt+Tab'], ['ControlLeft+KeyC', 'Ctrl+C'], ['ControlLeft+KeyV', 'Ctrl+V'], ['ControlLeft+KeyZ', 'Ctrl+Z']].map(([k, t]) => `<button type="button" class="btn small" data-rc="key:${k}">${t}</button>`).join('')}
    <input class="rc-kbin" id="rc-kbin" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Набор текста на компьютере">`;
  box.appendChild(keys);
  // кнопка «спрятать / показать панели» — всегда на виду в углу
  const tog = document.createElement('button');
  tog.type = 'button'; tog.className = 'rc-tog'; tog.dataset.rc = 'tog';
  box.appendChild(tog);
  document.body.classList.add('rc-full');
  const inp = $('#rc-kbin');
  inp.addEventListener('beforeinput', (e) => {
    if (e.inputType === 'deleteContentBackward') { e.preventDefault(); rcTapKeys(['Backspace']); }
    else if (e.inputType === 'insertLineBreak') { e.preventDefault(); rcTapKeys(['Enter']); }
  });
  inp.addEventListener('input', () => { if (inp.value) { rcSend({ t: 'u', s: inp.value }); inp.value = ''; } });
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); rcTapKeys(['Enter']); } });

  // зум картинки: щипок двумя пальцами, сдвиг двумя пальцами, когда увеличено
  const z = S.rcView = { k: 1, x: 0, y: 0, touch: S.cfg.rcTouchMode === 'touch' };
  const apply = () => {
    const w = v.offsetWidth, h = v.offsetHeight;
    z.k = Math.min(5, Math.max(1, z.k));
    // двигаем в пределах самой картинки, без чёрных полей вокруг неё (object-fit: contain)
    const vw = v.videoWidth || 16, vh = v.videoHeight || 9, f = Math.min(w / vw, h / vh);
    const pw = vw * f, ph = vh * f, ox = (w - pw) / 2, oy = (h - ph) / 2;
    const lim = (t, size, off, pic) => (z.k * pic <= size ? (size - z.k * pic) / 2 - z.k * off : Math.min(-z.k * off, Math.max(size - z.k * (off + pic), t)));
    z.x = z.k > 1.001 ? lim(z.x, w, ox, pw) : 0; z.y = z.k > 1.001 ? lim(z.y, h, oy, ph) : 0;
    v.style.transformOrigin = '0 0';
    v.style.transform = z.k > 1.001 ? `translate(${z.x}px, ${z.y}px) scale(${z.k})` : '';
    rcTouchUi();
  };
  S.rcZoomReset = () => { z.k = 1; z.x = 0; z.y = 0; apply(); };
  rcTouchUi();

  const pt = (t) => ({ x: t.clientX, y: t.clientY });
  const mid = (a, b) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });
  const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
  let one = null, g = null, longT = 0, lastTap = 0;
  const absTo = (t) => { const p = rcVideoPoint(v, t); if (!p.inside) return false; rcSend({ t: 'm', x: p.x, y: p.y }, true); return true; };
  const release = () => { if (one?.down) { rcSend({ t: 'b', b: 0, d: false }); one.down = false; } };

  layer.addEventListener('touchstart', (e) => {
    e.preventDefault();
    const t = e.touches;
    clearTimeout(longT);
    if (t.length >= 2) {
      // второй палец: жест двумя пальцами, одиночный отменяется
      release(); one = null;
      const r = v.getBoundingClientRect();
      g = { d0: dist(t[0], t[1]), m0: mid(t[0], t[1]), k0: z.k, x0: z.x, y0: z.y, ox: r.left - z.x, oy: r.top - z.y, mode: null, lastY: mid(t[0], t[1]).y, t0: Date.now(), moved: 0 };
      return;
    }
    const p = pt(t[0]);
    one = { s: p, last: p, t0: Date.now(), moved: 0, down: false, drag: false };
    if (z.touch) {
      // касание: курсор сразу туда, где палец
      absTo(t[0]);
      longT = setTimeout(() => { if (one && one.moved < 10 && !one.down) { rcSend({ t: 'b', b: 2, d: true }); rcSend({ t: 'b', b: 2, d: false }); navigator.vibrate?.(20); one.done = true; } }, 550);
    } else {
      // тачпад: двойное касание с удержанием — перетаскивание
      if (Date.now() - lastTap < 300) { one.drag = true; one.down = true; rcSend({ t: 'b', b: 0, d: true }); }
      longT = setTimeout(() => { if (one && one.moved < 10 && !one.drag) { rcSend({ t: 'b', b: 2, d: true }); rcSend({ t: 'b', b: 2, d: false }); navigator.vibrate?.(20); one.done = true; } }, 550);
    }
  }, { passive: false });

  layer.addEventListener('touchmove', (e) => {
    e.preventDefault();
    const t = e.touches;
    if (g && t.length >= 2) {
      const m = mid(t[0], t[1]), r = dist(t[0], t[1]) / (g.d0 || 1);
      g.moved = Math.max(g.moved, Math.hypot(m.x - g.m0.x, m.y - g.m0.y), Math.abs(r - 1) * 100);
      if (!g.mode) {
        if (Math.abs(r - 1) > 0.07) g.mode = 'zoom';
        else if (Math.hypot(m.x - g.m0.x, m.y - g.m0.y) > 8) g.mode = z.k > 1.001 ? 'pan' : 'scroll';
      }
      if (g.mode === 'zoom') {
        // точка под пальцами остаётся под пальцами
        const px = (g.m0.x - g.ox - g.x0) / g.k0, py = (g.m0.y - g.oy - g.y0) / g.k0;
        z.k = Math.min(5, Math.max(1, g.k0 * r));
        z.x = m.x - g.ox - z.k * px; z.y = m.y - g.oy - z.k * py;
        apply();
      } else if (g.mode === 'pan') {
        z.x = g.x0 + (m.x - g.m0.x); z.y = g.y0 + (m.y - g.m0.y); apply();
      } else if (g.mode === 'scroll') {
        const dy = m.y - g.lastY; g.lastY = m.y;
        if (Math.abs(dy) > 1) rcSend({ t: 'w', y: Math.round(dy * 6) });
      }
      return;
    }
    if (!one || t.length !== 1) return;
    const p = pt(t[0]);
    const dx = p.x - one.last.x, dy = p.y - one.last.y;
    one.last = p;
    one.moved += Math.abs(dx) + Math.abs(dy);
    if (z.touch) {
      // касание: повёл пальцем — тянем с зажатой кнопкой (выделение, перетаскивание окон)
      if (!one.down && one.moved >= 10 && !one.done) { clearTimeout(longT); rcSend({ t: 'b', b: 0, d: true }); one.down = true; }
      absTo(t[0]);
    } else {
      // при увеличении курсор едет медленнее — точнее
      const acc = (1.6 + Math.min(2.4, Math.hypot(dx, dy) / 8)) / Math.sqrt(z.k);
      rcSend({ t: 'r', x: Math.round(dx * acc), y: Math.round(dy * acc) }, true);
    }
  }, { passive: false });

  layer.addEventListener('touchend', (e) => {
    e.preventDefault();
    clearTimeout(longT);
    if (g) {
      if (!e.touches.length) {
        // быстрое касание двумя пальцами — правый щелчок
        if (!g.mode && g.moved < 10 && Date.now() - g.t0 < 300) { rcSend({ t: 'b', b: 2, d: true }); rcSend({ t: 'b', b: 2, d: false }); }
        g = null;
      }
      return;
    }
    if (!one || e.touches.length) return;
    const quick = one.moved < 10 && Date.now() - one.t0 < 300 && !one.done;
    if (one.down) release();
    else if (quick) { rcSend({ t: 'b', b: 0, d: true }); rcSend({ t: 'b', b: 0, d: false }); lastTap = Date.now(); }
    if (one.drag) lastTap = 0;
    one = null;
  }, { passive: false });
}
// подписи кнопок режима и зума у телефона
function rcTouchUi() {
  const z = S.rcView; if (!z) return;
  const m = document.querySelector('#screen .rc-mode');
  if (m) { m.innerHTML = `${icon(z.touch ? 'hand' : 'mouse', 14)}${z.touch ? 'Касание' : 'Тачпад'}`; m.title = z.touch ? 'Сейчас: курсор там, где палец. Нажмите — водить как по тачпаду' : 'Сейчас: водите пальцем как по тачпаду. Нажмите — курсор там, где палец'; }
  const zb = document.querySelector('#screen .rc-zoom');
  if (zb) { zb.hidden = z.k <= 1.001; zb.textContent = `${z.k.toFixed(1).replace('.0', '')}× → 1×`; zb.title = 'Вернуть обычный размер'; }
  const box = $('#screen'), tog = box?.querySelector('.rc-tog');
  if (tog) { const min = box.classList.contains('rc-min'); tog.innerHTML = icon(min ? 'menu' : 'x', 18); tog.title = min ? 'Показать кнопки' : 'Спрятать кнопки'; tog.setAttribute('aria-label', tog.title); }
}
function rcKeyboard() { const i = $('#rc-kbin'); if (!i) return; i.focus(); }
function rcTapKeys(codes) {
  for (const c of codes) rcSend({ t: 'k', c, d: true });
  for (const c of [...codes].reverse()) rcSend({ t: 'k', c, d: false });
}

// у того, кем управляют: полоса «Вами управляет … · Прекратить»
function rcHostBar() {
  if (S.rc?.role !== 'host') return '';
  return `<div class="rc-host">${icon('mouse', 15)}<span>Компьютером управляет <b>${esc(rcName(S.rc.peer))}</b></span><button type="button" class="btn small danger" data-rc="hstop">Прекратить</button></div>`;
}

// ---------- клип: записать смешной момент из фильма или трансляции вместе с голосами ----------
const CLIP_MAX = 180;
function clipBtn() {
  if (MOBILE) return '';
  if (S.clip) return `<button type="button" class="btn small clip-btn rec" data-clip title="Остановить запись">${icon('stop', 13)}${fmtClip((Date.now() - S.clip.since) / 1000)}</button>`;
  return `<button type="button" class="btn small clip-btn" data-clip title="Записать момент — видео, звук и ваши голоса">${icon('rec', 13)}Клип</button>`;
}
const fmtClip = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;
function clipSource() {
  // что сейчас смотрим: свой фильм, чужую трансляцию или видео из чата
  if (S.share?.movie) return { video: S.share.stream.getVideoTracks()[0], audio: S.share.stream.getAudioTracks()[0], name: S.wt?.name || 'фильм' };
  if (S.watch) {
    const v = $('#scr-video'), a = voice.screenAudio?.srcObject;
    return { video: v?.srcObject?.getVideoTracks()[0], audio: a?.getAudioTracks?.()[0], name: user(S.watch)?.name || 'трансляция' };
  }
  const wv = $('#wt .wt-body video');
  if (wv) { try { const st = wv.captureStream(); return { video: st.getVideoTracks()[0], audio: st.getAudioTracks()[0], name: S.wt?.name || 'видео' }; } catch { return null; } }
  return null;
}
function clipStart() {
  if (S.clip) return;
  if (S.wt?.kind === 'yt' && !S.watch) return ytClipStart();
  const src = clipSource();
  if (!src?.video) return toast('Нечего записывать — видео ещё не началось', 'warn');
  // звук: фильм + голоса всех в комнате + ваш микрофон
  const ctx = new AudioContext(); const dest = ctx.createMediaStreamDestination();
  const add = (track) => { if (!track) return; try { ctx.createMediaStreamSource(new MediaStream([track])).connect(dest); } catch { /* */ } };
  add(src.audio);
  if (mic.track && !S.muted) add(mic.track);
  for (const { stream } of voice.remoteStreams()) add(stream.getAudioTracks()[0]);
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((x) => MediaRecorder.isTypeSupported(x)) || '';
  let rec;
  try { rec = new MediaRecorder(new MediaStream([src.video, ...dest.stream.getAudioTracks()]), { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 6e6, audioBitsPerSecond: 160000 }); } catch { ctx.close(); return toast('Не получилось начать запись', 'warn'); }
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    clearInterval(S.clip?.timer); ctx.close().catch(() => {});
    const dur = (Date.now() - (S.clip?.since || Date.now())) / 1000, name = S.clip?.name || 'клип';
    S.clip = null; refreshClipBtns();
    if (!chunks.length) return;
    clipDialog(new Blob(chunks, { type: 'video/webm' }), name, dur);
  };
  rec.start(1000);
  S.clip = { rec, since: Date.now(), name: src.name, timer: setInterval(() => { refreshClipBtns(); if ((Date.now() - S.clip.since) / 1000 >= CLIP_MAX) clipStop(); }, 500) };
  refreshClipBtns();
}
// YouTube не отдаёт картинку напрямую: снимаем своё окно и вырезаем плеер, звук — со звуковой карты
async function ytClipStart() {
  const f = $('#wt iframe'); if (!f || !zv.screen?.self) return toast('Не получилось начать запись', 'warn');
  let st;
  try {
    const id = await zv.screen.self(); if (!id) throw new Error('нет окна');
    await zv.screen.pick(id, true);
    st = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { max: 30 } }, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
  } catch (e) { console.warn('clip', e); return toast('Не получилось начать запись', 'warn'); }
  const v = document.createElement('video'); v.muted = true; v.srcObject = st; await v.play().catch(() => {});
  const c = document.createElement('canvas'); const g = c.getContext('2d');
  let raf = 0;
  const draw = () => {
    const r = f.getBoundingClientRect(), dpr = devicePixelRatio || 1;
    const vw = v.videoWidth, vh = v.videoHeight;
    if (vw && r.width) {
      const ox = Math.max(0, (vw - innerWidth * dpr) / 2), oy = Math.max(0, vh - innerHeight * dpr - ox); // рамка окна, если есть
      const w = Math.round(r.width * dpr), h = Math.round(r.height * dpr);
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      g.drawImage(v, ox + r.left * dpr, oy + r.top * dpr, w, h, 0, 0, w, h);
    }
    raf = requestAnimationFrame(draw);
  };
  draw();
  const video = c.captureStream(30).getVideoTracks()[0];
  const ctx = new AudioContext(); const dest = ctx.createMediaStreamDestination();
  const add = (track) => { if (!track) return; try { ctx.createMediaStreamSource(new MediaStream([track])).connect(dest); } catch { /* */ } };
  add(st.getAudioTracks()[0]); // YouTube и голоса друзей уже в звуке компьютера
  if (mic.track && !S.muted) add(mic.track);
  const mime = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'].find((x) => MediaRecorder.isTypeSupported(x)) || '';
  const rec = new MediaRecorder(new MediaStream([video, ...dest.stream.getAudioTracks()]), { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: 6e6, audioBitsPerSecond: 160000 });
  const chunks = [];
  rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
  rec.onstop = () => {
    cancelAnimationFrame(raf); st.getTracks().forEach((t) => t.stop()); video.stop(); ctx.close().catch(() => {});
    clearInterval(S.clip?.timer);
    const dur = (Date.now() - (S.clip?.since || Date.now())) / 1000;
    S.clip = null; refreshClipBtns();
    if (chunks.length) clipDialog(new Blob(chunks, { type: 'video/webm' }), 'YouTube', dur);
  };
  rec.start(1000);
  S.clip = { rec, since: Date.now(), name: 'YouTube', timer: setInterval(() => { refreshClipBtns(); if ((Date.now() - S.clip.since) / 1000 >= CLIP_MAX) clipStop(); }, 500) };
  refreshClipBtns();
}
function clipStop() { if (S.clip && S.clip.rec.state !== 'inactive') S.clip.rec.stop(); }
// пока идёт запись, меняем только время: если заменять кнопку целиком, нажатие в этот миг теряется
function refreshClipBtns() {
  for (const b of document.querySelectorAll('[data-clip]')) {
    if (S.clip && b.classList.contains('rec')) b.lastChild.textContent = fmtClip((Date.now() - S.clip.since) / 1000);
    else b.outerHTML = clipBtn();
  }
}
function clipDialog(blob, srcName, dur) {
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {}); // иначе окно не видно поверх полноэкранного видео
  const url = URL.createObjectURL(blob);
  const d = new Date();
  const name = `Клип ${srcName} ${U.fmtTime(d)}.webm`.replace(/[\\/:*?\x22<>|]/g, '-');
  const r = room(S.voiceRoom);
  let done = false;
  const close = openModal(`<div class="dlg dlg-clip"><h2>${icon('rec', 18)}Клип готов</h2>
    <video src="${url}" controls autoplay playsinline class="clip-prev"></video>
    <span class="hint">${fmtClip(dur)} · ${U.fmtSize(blob.size)}</span>
    <div class="dlg-btns clip-btns"><button type="button" class="btn danger-t" id="cl-del">${icon('trash', 14)}Удалить</button>
      <button type="button" class="btn" id="cl-save">${icon('download', 14)}Сохранить на компьютер</button>
      ${r ? `<button type="button" class="btn primary" id="cl-send">${icon('send', 14)}Отправить в чат${r.dm ? '' : ` «${esc(r.name)}»`}</button>` : ''}</div></div>`,
  { onClose: () => setTimeout(() => URL.revokeObjectURL(url), 60000) });
  $('#cl-del').onclick = () => { done = true; close(); };
  $('#cl-save').onclick = () => { zv.download(url, name); toast('Выберите, куда сохранить клип'); };
  const sb = $('#cl-send');
  if (sb) sb.onclick = async () => {
    if (blob.size > (S.maxFile || 5e8)) return toast(`Клип больше ${U.fmtSize(S.maxFile)} — сохраните его на компьютер`, 'warn');
    sb.disabled = true; sb.textContent = 'Отправляю…';
    const it = { key: U.uid(), file: blob, name, size: blob.size, mime: 'video/webm', progress: 0 };
    try { const meta = await upload(it); net.send({ t: 'msg', room: r.id, text: '', files: [meta.id] }); toast('Клип отправлен в чат', 'ok'); close(); }
    catch (e) { sb.disabled = false; sb.textContent = 'Отправить в чат'; if (e.message !== 'abort') toast(`Не отправилось: ${e.message}`, 'warn'); }
  };
}
document.addEventListener('click', (e) => { if (e.target.closest?.('[data-clip]')) (S.clip ? clipStop() : clipStart()); });

// ---------- камеры поверх фильма и трансляции: таскать, тянуть за угол, скрывать ----------
S.cfHidden = new Set();
function cfBtn() {
  const n = S.users.filter((u) => u.voice === S.voiceRoom && u.cam && u.id !== S.me.id).length;
  if (!n) return '';
  const off = S.cfOff || S.cfHidden.size;
  return `<button type="button" class="btn small cf-tog${off ? '' : ' on'}" data-cftog title="${off ? 'Показать камеры поверх видео' : 'Скрыть камеры'}">${icon(off ? 'video' : 'videoOff', 14)}Камеры · ${n}</button>`;
}
function camFloats(box) {
  if (!box || box.hidden || !box.isConnected) return;
  let layer = box.querySelector(':scope > .cf-layer');
  if (!layer) { layer = document.createElement('div'); layer.className = 'cf-layer'; box.appendChild(layer); }
  const ids = S.cfOff ? [] : S.users.filter((u) => u.voice === S.voiceRoom && u.cam && u.id !== S.me.id && !S.cfHidden.has(u.id)).map((u) => u.id);
  for (const el of [...layer.children]) if (!ids.includes(el.dataset.cf)) el.remove();
  ids.forEach((id, i) => {
    const stream = voice.camStream(id); if (!stream) return;
    let el = layer.querySelector(`[data-cf="${id}"]`);
    if (!el) {
      el = document.createElement('div'); el.className = 'cf'; el.dataset.cf = id;
      el.innerHTML = `<video autoplay playsinline muted></video><span class="cf-name">${esc(user(id)?.name || '')}</span>
        <button type="button" class="cf-x" title="Скрыть камеру">${icon('x', 12)}</button><i class="cf-rs" title="Потяните, чтобы изменить размер"></i>`;
      layer.appendChild(el);
      cfWire(el, layer);
    }
    const v = el.querySelector('video');
    if (v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
    v.onloadedmetadata = v.onresize = () => { if (v.videoWidth) el.style.aspectRatio = `${v.videoWidth} / ${v.videoHeight}`; };
    const p = S.cfPos?.[id] || { w: 0.2, x: 0.785, y: 0.03 + i * 0.25 };
    cfPlace(el, p);
    el.classList.toggle('speaking', S.speaking.has(id));
  });
}
function cfPlace(el, p) {
  el.style.width = `${p.w * 100}%`; el.style.left = `${p.x * 100}%`; el.style.top = `${p.y * 100}%`;
}
function cfWire(el, layer) {
  const id = el.dataset.cf;
  el.querySelector('.cf-x').onclick = (e) => { e.stopPropagation(); S.cfHidden.add(id); refreshCf(); };
  el.onpointerdown = (e) => {
    if (e.button !== 0 || e.target.closest('.cf-x')) return;
    e.preventDefault();
    const box = layer.getBoundingClientRect(), r = el.getBoundingClientRect();
    const resize = !!e.target.closest('.cf-rs');
    const p0 = { x: (r.left - box.left) / box.width, y: (r.top - box.top) / box.height, w: r.width / box.width };
    const sx = e.clientX, sy = e.clientY;
    el.setPointerCapture(e.pointerId); el.classList.add('drag');
    const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
    let p = p0;
    el.onpointermove = (ev) => {
      const dx = (ev.clientX - sx) / box.width, dy = (ev.clientY - sy) / box.height;
      const hFrac = r.height / box.height;
      p = resize ? { ...p0, w: clamp(p0.w + dx, 0.08, Math.min(0.6, 1 - p0.x)) }
        : { ...p0, x: clamp(p0.x + dx, 0, 1 - p0.w), y: clamp(p0.y + dy, 0, 1 - hFrac) };
      cfPlace(el, p);
    };
    el.onpointerup = () => { el.onpointermove = el.onpointerup = null; el.classList.remove('drag'); S.cfPos = { ...(S.cfPos || {}), [id]: p }; };
  };
}
function refreshCf() {
  for (const b of document.querySelectorAll('[data-cftog]')) b.outerHTML = cfBtn() || '<span data-cftog hidden></span>';
  if (S.watch) camFloats($('#screen'));
  if (S.wt && $('#wt') && !$('#wt').hidden) camFloats($('#wt'));
}
document.addEventListener('click', (e) => {
  if (!e.target.closest?.('[data-cftog]')) return;
  if (S.cfOff || S.cfHidden.size) { S.cfOff = false; S.cfHidden.clear(); } else S.cfOff = true;
  refreshCf();
});

// ---------- «Играет в …»: статус сам, пока запущена игра ----------
// Только если человек не написал свой статус и не выключил это в настройках.
const gameAuto = () => (S.cfg.app?.game !== false && S.game ? `Играет в ${S.game}` : '');
// какой текст статуса должен быть на сервере (null — не трогать)
function statusWant(meU) {
  if (S.cfg.stext) return S.cfg.stext;
  const g = gameAuto(); if (g) return g;
  if (S.cfg.stext != null) return '';
  return /^(Играет в|Playing|Spielt) /.test(meU?.stext || '') ? '' : null; // старый «Играет в …» после перезапуска
}
function applyGame() {
  if (S.cfg.stext) return;
  const want = gameAuto();
  if (want === (S.gameSent || '')) return;
  S.gameSent = want;
  net.send({ t: 'status', text: want });
  for (const b of S.bg.values()) b.net.send({ t: 'status', text: want });
}
zv.game?.onChange((g) => { S.game = g || ''; applyGame(); renderAll(); });

// ---------- оверлей поверх игры (Windows) ----------
let ovlT = 0;
// force — переключатель в настройках: отправить состояние, даже если оно будто бы не менялось
function updateOverlay(force) {
  if (!zv.overlay) return;
  const on = !!(S.cfg.overlay?.on && S.voiceRoom);
  if (force || on !== !!S.ovlOn) { S.ovlOn = on; zv.overlay.set(on, S.cfg.overlay?.corner || 'tl'); }
  if (!on) return;
  clearTimeout(ovlT);
  ovlT = setTimeout(() => {
    const list = S.users.filter((u) => u.voice === S.voiceRoom).map((u) => ({ n: u.name, c: u.color, i: U.initials(u.name), s: S.speaking.has(u.id), m: !!(u.muted || u.deaf) }));
    if (S.quiet) list.unshift({ n: `Все тише на ${quietPct()}%`, c: '#ffd166', i: '↓', s: false, m: false });
    zv.overlay.data(list);
  }, 30);
}

// ---------- кнопки голосовой панели: звуки, запись, просмотр ----------
document.addEventListener('click', (e) => {
  const t = e.target.closest?.('#vt-sb, #vt-wt, #vt-rec'); if (!t) return;
  if (t.id === 'vt-sb') boardMenu(t);
  if (t.id === 'vt-wt') { if (S.wt) toast('Уже смотрите — закончить можно кнопкой над видео'); else watchDialog(); }
  if (t.id === 'vt-rec') { if (S.rec2) recordStop(); else recordStart(); }
});
// =====================================================================

// ---------- модерация: выгнать, заглушить, закрыть комнату, заблокировать ----------
function modItems(u) {
  const me = myLvl();
  if (!S.info?.managed || u.id === S.me.id || roleLvl(u.role ?? roleOf(u.id)) >= me) return [];
  const on = user(u.id);
  const items = [];
  if (on?.voice && !on.voice.startsWith('dm_')) {
    if (myCan('voice_kick')) items.push({ label: 'Выгнать из комнаты', icon: 'hang', fn: () => net.send({ t: 'mod_voice', id: u.id, act: 'kick' }) });
    if (myCan('voice_mute')) items.push(on.smuted ? { label: 'Разрешить микрофон', icon: 'mic', fn: () => net.send({ t: 'mod_voice', id: u.id, act: 'unmute' }) }
      : { label: 'Выключить микрофон для всех', icon: 'micOff', fn: () => net.send({ t: 'mod_voice', id: u.id, act: 'mute' }) });
  }
  const r = room(on?.voice && !on.voice.startsWith('dm_') ? on.voice : S.sel);
  if (r && !r.dm && myCan('room_ban')) {
    const banned = (r.bans || []).some((b) => b.id === u.id);
    items.push(banned ? { label: 'Вернуть доступ в комнату', icon: 'unlock', fn: () => net.send({ t: 'room_ban', room: r.id, id: u.id, on: false }) }
      : { label: 'Закрыть доступ в комнату', icon: 'lock', fn: () => dialog({ title: `Закрыть ${u.name} доступ в «${r.name}»?`, ico: 'lock', danger: true, ok: 'Закрыть',
        text: 'Человек не увидит чат комнаты и не сможет в неё войти, пока вы не откроете доступ снова.', onOk: () => net.send({ t: 'room_ban', room: r.id, id: u.id, on: true }) }) });
  }
  if (on && myCan('kick')) items.push({ label: 'Выгнать с сервера (5 мин)', icon: 'logout', fn: () => net.send({ t: 'kick', id: u.id }) });
  if (myCan('ban')) items.push({ label: 'Заблокировать на сервере', icon: 'lock', danger: true, fn: () => dialog({ title: `Заблокировать ${u.name}?`, ico: 'lock', danger: true, ok: 'Заблокировать',
    text: 'Человек не сможет войти ни с этого профиля, ни с этого IP. Снять блокировку можно в управлении сервером.', onOk: () => net.send({ t: 'ban', id: u.id }) }) });
  return items;
}
net.on('voice_kicked', (m) => {
  if (S.voiceRoom !== m.room) return;
  leaveVoice(true); sounds.leave();
  toast(m.banned ? `${m.by} закрыл(а) вам доступ в эту комнату` : `${m.by} вывел(а) вас из комнаты`, 'warn', null, 8000);
});
net.on('force_mute', (m) => {
  S.smuted = !!m.on;
  if (m.on) { S.muted = true; mic.setMuted(true); sendState(); }
  toast(m.on ? `${m.by} выключил(а) вам микрофон` : `${m.by} вернул(а) вам микрофон`, m.on ? 'warn' : 'ok');
  renderAll();
});
// заблокированные в комнате — список для модераторов
function roomBansDialog(r) {
  openModal(`<div class="dlg"><h2>${icon('lock', 18)}Доступ закрыт — «${esc(r.name)}»</h2>
    <div class="res-list">${(r.bans || []).length ? r.bans.map((b) => `<div class="res"><div><b>${esc(b.name)}</b></div><button type="button" class="btn small" data-unrb="${b.id}" style="margin-left:auto">Открыть доступ</button></div>`).join('') : '<span class="hint">Никому не закрыт.</span>'}</div>
    <div class="dlg-btns"><button type="button" class="btn" data-close>Закрыть</button></div></div>`);
  for (const b of document.querySelectorAll('[data-unrb]')) b.onclick = () => { net.send({ t: 'room_ban', room: r.id, id: b.dataset.unrb, on: false }); b.closest('.res').remove(); };
}
// своя должность: название, цвет, права
// галочки прав: дать можно только то, что есть у самого
function permsBox(id, cur) {
  return `<div class="perm-list" id="${id}">${PERM_NAMES.map(([k, n]) => {
    const mine = myCan(k);
    return `<label class="perm${mine ? '' : ' off'}" title="${mine ? '' : 'Этого права нет у вас самого'}"><input type="checkbox" value="${k}"${cur.includes(k) ? ' checked' : ''}${mine ? '' : ' disabled'}><span>${n}</span></label>`;
  }).join('')}</div>`;
}
const readPerms = (id) => [...document.querySelectorAll(`#${id} input:checked`)].map((x) => x.value);
const PRESET = { 0: [], 1: ['voice_kick', 'voice_mute', 'room_ban', 'kick', 'msg_del', 'rooms', 'events', 'assets', 'invite'], 2: PERM_NAMES.map(([k]) => k) };
function swatches(id, cur) { return `<div class="swatches" id="${id}">${U.COLORS.map((c) => `<button type="button" data-c="${c}" class="${c === cur ? 'sel' : ''}" style="background:${c}" aria-label="Цвет ${c}"></button>`).join('')}</div>`; }
function pickOne(el, attr, set) { el.onclick = (e) => { const b = e.target.closest(`[${attr}]`); if (!b) return; set(b.getAttribute(attr)); for (const x of el.children) x.classList.toggle('sel', x === b); }; }
function titleDialog(t = null) {
  const me = myLvl();
  const cur = t ? { ...S.info.roles.titles[t] } : { name: '', color: '#f2c14e', lvl: 0, perms: [] };
  const lv = [[0, 'Выше участников'], [1, 'Как модератор'], [2, 'Как админ']].filter(([v]) => (v || 0.5) < me);
  openModal(`<div class="dlg dlg-role"><h2>${icon('users', 18)}${t ? 'Должность' : 'Новая должность'}</h2>
    <label class="lbl" for="tt-n">Название</label><input id="tt-n" maxlength="24" value="${esc(cur.name)}" placeholder="Стример">
    <span class="lbl">Цвет</span>${swatches('tt-c', cur.color)}
    <span class="lbl">Старшинство</span><div class="seg2" id="tt-l">${lv.map(([v, n]) => `<button type="button" data-v="${v}" class="${v === (cur.lvl || 0) ? 'sel' : ''}">${n}</button>`).join('')}</div>
    <span class="hint">Кого можно модерировать: только тех, у кого должность ниже.</span>
    <span class="lbl">Права</span>${permsBox('tt-p', cur.perms || [])}
    <div class="dlg-btns">${t ? `<button type="button" class="btn danger-t" id="tt-del">Удалить</button>` : ''}<button type="button" class="btn" data-close>Отмена</button><button type="button" class="btn primary" id="tt-ok">Сохранить</button></div></div>`);
  let col = cur.color, l = cur.lvl || 0;
  pickOne($('#tt-c'), 'data-c', (v) => { col = v; });
  pickOne($('#tt-l'), 'data-v', (v) => {
    l = +v;
    // старшинство подставляет обычный набор прав — дальше можно поправить галочками
    for (const x of document.querySelectorAll('#tt-p input')) if (!x.disabled) x.checked = PRESET[l].includes(x.value);
  });
  $('#tt-ok').onclick = () => { const n = $('#tt-n').value.trim(); if (!n) return toast('Назовите должность', 'warn'); net.send({ t: 'title_set', id: t || undefined, name: n, color: col, lvl: l, perms: readPerms('tt-p') }); closeModal(); };
  const d = $('#tt-del'); if (d) d.onclick = () => { net.send({ t: 'title_del', id: t }); closeModal(); };
}
function roleStyleDialog(role) {
  const i = roleInfo(role);
  openModal(`<div class="dlg dlg-role"><h2>${icon('users', 18)}${role === 'admin' ? 'Админы' : 'Модераторы'}</h2>
    <label class="lbl" for="rs-n">Как называть</label><input id="rs-n" maxlength="24" value="${esc(S.info?.roles?.style?.[role]?.name || '')}" placeholder="${esc(ROLE_NAME[role])}">
    <span class="lbl">Цвет</span>${swatches('rs-c', i.color)}
    <span class="lbl">Права</span>${permsBox('rs-p', permsOfRole(role))}
    <div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button><button type="button" class="btn primary" id="rs-ok">Сохранить</button></div></div>`);
  let col = i.color;
  pickOne($('#rs-c'), 'data-c', (v) => { col = v; });
  $('#rs-ok').onclick = () => { net.send({ t: 'role_style', role, name: $('#rs-n').value.trim(), color: col, perms: readPerms('rs-p') }); closeModal(); };
}
function rolesGroupHtml(me) {
  if (!myCan('roles')) return '';
  const titles = Object.entries(S.info?.roles?.titles || {});
  const total = PERM_NAMES.length;
  const row = (key, label, edit) => {
    const i = roleInfo(key), n = permsOfRole(key).length;
    return `<div class="ad-m"><span class="role" data-nt style="color:${esc(i.color)};background:${esc(i.color)}22">${esc(label)}</span><span class="hint" style="flex:1">${n ? `прав: ${n} из ${total}` : 'без особых прав'}</span>${edit ? `<button type="button" class="btn small" ${edit}>Изменить</button>` : ''}</div>`;
  };
  return `<div class="group"><span class="lbl">Должности</span><div class="ad-list">
    ${row('admin', roleInfo('admin').name, me >= 3 ? 'data-rstyle="admin"' : '')}${row('mod', roleInfo('mod').name, me > 1 ? 'data-rstyle="mod"' : '')}
    ${titles.map(([id, t]) => row('t:' + id, t.name, (t.lvl || 0.5) < me ? `data-tedit="${id}"` : '')).join('')}</div>
    <div><button type="button" class="btn small" id="ad-title">${icon('plus', 14)}Новая должность</button></div>
    <span class="hint">Должность видна у имени в списках, в комнате и в чате. Назначить — меню «⋯» у участника ниже.</span></div>`;
}
document.addEventListener('click', (e) => {
  if (e.target.closest?.('#ad-title')) return titleDialog();
  const te = e.target.closest?.('[data-tedit]'); if (te) return titleDialog(te.dataset.tedit);
  const rs = e.target.closest?.('[data-rstyle]'); if (rs) return roleStyleDialog(rs.dataset.rstyle);
});

// ---------- события интерфейса ----------
function wireStatic() {
  $('#people').oncontextmenu = (e) => {
    const p = e.target.closest('[data-dm]'); if (!p) return;
    e.preventDefault();
    const srv = p.dataset.srv || S.cfg.cur; const id = p.dataset.dm;
    const u = (srv === S.cfg.cur ? [...S.users, ...(S.members || [])] : [...(S.bg.get(srv)?.online || []), ...(S.bg.get(srv)?.members || [])]).find((x) => x.id === id) || (S.cfg.favs || []).find((f) => f.srv === srv && f.id === id);
    if (!u) return;
    openMenu(p, [
      { label: 'Написать лично', icon: 'chat', fn: () => goServer(srv, () => openDm(id)) },
      { label: isFav(id, srv) ? 'Убрать из избранного' : 'В избранное', icon: 'star', fn: () => toggleFav(u, srv) },
      ...(srv === S.cfg.cur && modItems(u).length ? ['-', ...modItems(u)] : []),
    ]);
  };
  const ta0 = $('#msg');
  $('#attach').innerHTML = icon('plus', 18);
  $('#send').innerHTML = icon('send', 18, 2.4);
  $('#stage').addEventListener('click', stageAction);
  $('#attach').onclick = (e) => openMenu(e.currentTarget, [
    { label: 'Файл или фото', icon: 'file', fn: () => $('#file-in').click() },
    { label: 'Опрос', icon: 'poll', fn: pollDialog },
    { label: 'Событие — созвон по времени', icon: 'calendar', fn: eventDialog },
    ...(plus.srv() ? [{ label: 'Собрать в игру', icon: 'gamepad', fn: () => plus.gDialog() }] : []),
    ...(talk.srv() ? ['-', ...($('#msg').value.trim() || S.pending.length ? [{ label: 'Отправить позже…', icon: 'clock', fn: () => talk.laterMenu($('#attach')) }] : []), { label: S.later.length + S.reminds.length ? `Отложенное: ${S.later.length + S.reminds.length}` : 'Отложенное', icon: 'calendar', fn: talk.dlg }] : []),
  ]);
  ta0.addEventListener('blur', () => setTimeout(plus.atClose, 150));
  $('#emo').innerHTML = icon('smile', 18);
  $('#emo').onclick = (e) => stick.open(e.currentTarget);
  $('#file-in').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
  $('#send').onclick = () => send(); talk.wire();
  const ta = $('#msg');
  ta.oninput = onInput;
  ta.onkeydown = (e) => {
    if (plus.atKey(e)) return;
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

  $('#people').onclick = (e) => {
    const p = e.target.closest('[data-dm]'); if (!p) return;
    const q = $('#p-q'); if (q.value) { q.value = ''; renderPeople(); }
    if (p.dataset.srv) goServer(p.dataset.srv, () => openDm(p.dataset.dm)); else openDm(p.dataset.dm);
  };
  $('#rec').innerHTML = icon('mic', 18);
  $('#rec').onclick = () => (S.rec ? stopRec(false) : startRec());

  const feed = $('#feed');
  feed.onclick = (e) => {
    const who = e.target.closest('[data-who]'); if (who) { if (who.dataset.who === S.me.id) statusMenu(who); else userPop(who, who.dataset.who); return; }
    const a = e.target.closest('a[data-ext]'); if (a) { e.preventDefault(); zv.openExternal(a.getAttribute('href')); return; }
    const img = e.target.closest('[data-img]'); if (img) return openLightbox(img.dataset.img, img.dataset.name);
    const dl = e.target.closest('[data-dl]'); if (dl) { zv.download(fileUrl(dl.dataset.dl, true), dl.dataset.name); toast(`Скачиваю «${dl.dataset.name}»…`); return; }
    if (e.target.closest('#more')) { const c = chat(S.sel); loadHistory(S.sel, c.list[0]?.id); return; }
    const sp = e.target.closest('.spoiler'); if (sp) { sp.classList.add('open'); return; }
    if (eve.click(e)) return;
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
  const center = $('#body');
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
    if (modalClose) return askClose();
    view.esc();
  });
  window.addEventListener('focus', () => { S.focused = true; if (S.sel && chat(S.sel).loaded && view.chatOn()) markRead(S.sel); });
  window.addEventListener('blur', () => { S.focused = false; });
  // сеть сменилась или окно снова на экране — проверить связь со всеми серверами, а не ждать
  let checkT = 0;
  const netCheck = () => { clearTimeout(checkT); checkT = setTimeout(() => { net.check(); for (const b of S.bg.values()) b.net.check(); }, 400); };
  window.addEventListener('online', netCheck);
  window.addEventListener('zv-net', netCheck);
  // на телефоне свёрнутое приложение не всегда получает blur — судим и по видимости
  document.addEventListener('visibilitychange', () => { if (document.hidden) { S.focused = false; return; } if (MOBILE) window.dispatchEvent(new Event('focus')); netCheck(); });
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
  rc: { w: 1920, h: 1080, fps: 60, kbps: 9000, motion: true, hidden: true },
};
async function openSharePicker() {
  if (!S.voiceRoom) { toast('Сначала войдите в комнату', 'warn'); return; }
  if (MOBILE) return phoneShare();
  let sources = [];
  try { sources = await zv.screen.sources('screen'); } catch { /* */ }
  if (!sources.length) { toast('Не удалось получить список экранов', 'warn'); return; }
  let wins = false; // окна собираются дольше экранов — догружаются в открытый список
  const prefs = S.cfg.share || {};
  let tab = 'screen', sel = null, q = prefs.q || 'detail', withAudio = !!prefs.audio;
  const ownAudioSafe = !!navigator.mediaDevices.getSupportedConstraints().restrictOwnAudio;
  openModal(`<div class="dlg picker" role="dialog" aria-label="Показать экран">
    <div class="picker-head"><h3>Показать экран</h3>
      <div class="seg2" id="sp-tab"><button type="button" data-v="screen" class="sel">Экран целиком</button><button type="button" data-v="window">Окно</button></div></div>
    <div class="sp-grid" id="sp-grid"></div>
    <div class="seg two" id="sp-q">${Object.entries(SHARE_Q).filter(([, v]) => !v.hidden).map(([k, v]) => `<button type="button" data-v="${k}" class="${q === k ? 'sel' : ''}"><b>${v.t}</b><small>${v.d}</small></button>`).join('')}</div>
    <div class="sw"><div>Звук компьютера<small>${ownAudioSafe ? 'Зрители услышат игру или видео. Голоса из Rumpus в трансляцию не попадут' : 'Зрители услышат весь звук компьютера, включая голоса из Rumpus — собеседники могут слышать себя с задержкой'}</small></div>${tg('sp-audio', withAudio)}</div>
    <div class="sw"><div>Зрители могут рисовать<small>Обведут место на экране — вы увидите рисунок поверх всех окон, через 5 секунд он погаснет</small></div>${tg('sp-ink', prefs.ink !== false)}</div>
    <span class="hint">${voice.relayOnly ? 'Видео идёт через ваш сервер.' : 'Видео идёт напрямую каждому зрителю, через сервер — только если напрямую не выходит.'} Отправляется только тем, кто нажал «Смотреть».</span>
    <div class="dlg-btns"><button type="button" class="btn" id="sp-cancel">Отмена</button><button type="button" class="btn primary" id="sp-go" disabled>${icon('screen', 16)}Начать трансляцию</button></div>
  </div>`);
  const grid = () => {
    const list = sources.filter((s) => s.screen === (tab === 'screen'));
    $('#sp-grid').innerHTML = list.length ? list.map((s, i) => `<button type="button" class="sp-item${s.id === sel ? ' sel' : ''}" data-id="${esc(s.id)}">
      <img src="${s.thumb}" alt=""><span>${s.icon ? `<img class="ic" src="${s.icon}" alt="">` : ''}${esc(s.screen ? (sources.filter((x) => x.screen).length > 1 ? `Экран ${i + 1}` : 'Весь экран') : s.name)}</span></button>`).join('')
      : `<span class="hint">${wins ? 'Открытых окон не нашлось' : 'Собираю список окон…'}</span>`;
  };
  zv.screen.sources('window').catch(() => []).then((l) => { wins = true; sources.push(...l); if (tab === 'window' && $('#sp-grid')) grid(); });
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
  let inkOk = prefs.ink !== false; bindTg('sp-ink', (v) => { inkOk = v; });
  $('#sp-cancel').onclick = closeModal;
  $('#sp-go').onclick = async () => {
    $('#sp-go').disabled = true;
    saveCfg({ share: { q, audio: withAudio, ink: inkOk } });
    closeModal();
    await startShare(sel, withAudio, q);
  };
}
// телефон: экран отдаёт сама система, она же спрашивает разрешение
function phoneShare() {
  if (!zv.phoneShare?.ok()) { toast('Показ экрана не поддерживается на этом телефоне: обновите Android System WebView в Google Play', 'warn', null, 9000); return; }
  const prefs = S.cfg.share || {}; let q = prefs.q || 'detail', snd = prefs.audio !== false;
  openModal(`<div class="dlg" role="dialog" aria-label="Показать экран"><h3>Показать экран</h3>
    <div class="seg two" id="sp-q">${Object.entries(SHARE_PH).map(([k, v]) => `<button type="button" data-v="${k}" class="${q === k ? 'sel' : ''}"><b>${v.t}</b><small>${v.d}</small></button>`).join('')}</div>
    ${zv.phoneShare.sound() ? `<div class="sw"><div>Звук телефона<small>Зрители услышат игру или видео. Некоторые приложения свой звук отдавать не разрешают</small></div>${tg('sp-audio', snd)}</div>` : ''}
    <span class="hint">Собеседники увидят всё, что на экране, вместе с уведомлениями и паролями. Можно свернуть Rumpus и открыть любое приложение.</span>
    <div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button><button type="button" class="btn primary" id="sp-go">${icon('screen', 16)}Показать</button></div></div>`);
  $('#sp-q').onclick = (e) => { const b = e.target.closest('button'); if (!b) return; q = b.dataset.v; for (const x of $('#sp-q').children) x.classList.toggle('sel', x === b); };
  if ($('#sp-audio')) bindTg('sp-audio', (v) => { snd = v; });
  $('#modal [data-close]').onclick = closeModal;
  $('#sp-go').onclick = async () => {
    saveCfg({ share: { ...prefs, q, audio: snd } }); closeModal();
    const o = SHARE_PH[q]; let stream;
    if (S.share?.movie) { wtSend('stop'); stopMovie(true); }
    try { stream = await zv.phoneShare.start({ side: o.side, fps: o.fps, kbps: o.kbps, audio: snd }, () => stopShare()); } catch (e) { if (e?.message !== 'denied') { console.warn('share', e); toast('Не удалось показать экран', 'warn'); } return; }
    if (!S.voiceRoom) { zv.phoneShare.stop(); return; }
    const video = stream.getVideoTracks()[0]; video.contentHint = o.motion ? 'motion' : 'detail';
    S.share = { stream, q, phone: true };
    voice.setShare({ video, audio: stream.getAudioTracks()[0] || null, fps: o.fps, kbps: o.kbps, motion: o.motion }); sounds.shareOn();
    sendState(); renderAll(); toast('Экран видят те, кто нажмёт «Смотреть». Откройте нужное приложение', 'ok');
  };
}
const SHARE_PH = { detail: { side: 1600, fps: 20, kbps: 3500, motion: false, t: 'Чётко', d: 'Текст, фото, карты' }, motion: { side: 1280, fps: 30, kbps: 4000, motion: true, t: 'Плавно', d: 'Игры и видео' } };
async function startShare(sourceId, withAudio, qk) {
  const q = SHARE_Q[qk] || SHARE_Q.detail;
  if (S.share?.movie) { wtSend('stop'); stopMovie(true); }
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
  S.share = { stream, q: qk, src: sourceId };
  voice.setShare({ video, audio: stream.getAudioTracks()[0] || null, fps: q.fps, kbps: q.kbps, motion: q.motion });
  sendState(); renderAll(); sounds.shareOn();
  if (qk !== 'rc') toast('Трансляция началась. Друзья увидят кнопку «Смотреть» на вашей плитке', 'ok');
}
function stopShare(silent) {
  if (!S.share) return;
  if (S.rc?.role === 'host') { S.rc.ownShare = false; rcEnd(false); }
  if (S.share.movie) { wtSend('stop'); stopMovie(silent); return; }
  S.share.stream.getTracks().forEach((t) => t.stop());
  S.share = null; S.inkTold = 0; zv.draw?.off(); zv.phoneShare?.stop();
  voice.setShare(null);
  sendState();
  if (!silent) { sounds.shareOff(); renderAll(); toast('Трансляция остановлена'); }
}
function openWatch(uid) {
  if (S.watch === uid) return;
  voice.watchQ = S.cfg.watchQ || 'auto';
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
      <select class="scr-q" id="scr-q" title="Качество трансляции для вас — у остальных своё" aria-label="Качество">${[['auto', 'Авто'], ['high', 'Максимум'], ['mid', 'Среднее'], ['low', 'Экономно']].map(([v, t]) => `<option value="${v}"${(S.cfg.watchQ || 'auto') === v ? ' selected' : ''}>${t}</option>`).join('')}</select>
      <span data-rcslot>${rcBtn(uid)}</span>${plus.inkBtn()}${clipBtn()}${cfBtn() || '<span data-cftog hidden></span>'}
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
  $('#scr-q').onchange = (e) => { saveCfg({ watchQ: e.target.value }); voice.setWatchQ(e.target.value); };
  camFloats(el);
  plus.inkOpen();
  if (S.rc?.role === 'ctl' && S.rc.peer === uid) rcAttach();
  $('#scr-vol').oninput = (e) => { const x = +e.target.value; e.target.style.setProperty('--p', `${x}%`); voice.setScreenVol(x / 100); };
  renderStage();
}
function closeWatch() {
  if (!S.watch) return;
  clipStop();
  if (S.rc?.role === 'ctl') rcEnd(false);
  plus.inkClose();
  voice.unwatch();
  S.watch = null;
  if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
  const el = $('#screen'); el.hidden = true; el.innerHTML = '';
  view?.soon();
}
function updateScreenInfo() {
  if (!S.watch) return;
  const p = voice.peers.get(S.watch);
  const i = $('#scr-info'); if (i) i.textContent = [p?.screenInfo, p?.relay ? 'через сервер' : p ? 'напрямую' : ''].filter(Boolean).join(' · ');
}
voice.onChange(updateScreenInfo);
document.addEventListener('click', (e) => {
  const fs = e.target.closest('[data-camfs]');
  if (fs) { e.stopPropagation(); camFullOpen(fs.dataset.camfs); return; }
  if (e.target.closest('[data-camfull-x]')) { e.stopPropagation(); camFullClose(); return; }
  const b = e.target.closest('[data-watch]'); if (!b) return;
  e.stopPropagation();
  const id = b.dataset.watch;
  if (S.watch === id) { closeWatch(); renderStage(); } else openWatch(id);
}, true);

// ---------- панель над трансляцией: показать при движении, спрятать в покое ----------
// Смотришь — любое движение мыши или касание показывает её на 2,5 с.
// Управляешь компьютером — только у верхнего края картинки, иначе мышь всё время её звала бы.
let scrBarT = 0;
function scrBarHide(sv, ms) {
  clearTimeout(scrBarT);
  scrBarT = setTimeout(() => { scrBarT = 0; if (!sv.querySelector('.scr-bar:hover, .scr-bar select:focus')) sv.classList.remove('bar-on'); }, ms);
}
function scrWake(e) {
  if (document.pointerLockElement) return;
  const sv = e.target.closest?.('#screen');
  if (!sv) { const s = $('#screen'); if (s?.classList.contains('bar-on')) scrBarHide(s, 700); return; }
  const rc = !!sv.querySelector('.rc-layer');
  if (MOBILE && rc) return; // у телефона при управлении свои панели с кнопкой «спрятать»
  const onBar = !!e.target.closest('.scr-bar');
  if (rc && !onBar && e.clientY - sv.getBoundingClientRect().top > 60) { if (sv.classList.contains('bar-on')) scrBarHide(sv, 500); return; }
  sv.classList.add('bar-on');
  if (onBar) clearTimeout(scrBarT); else scrBarHide(sv, rc ? 1500 : 2500);
}
document.addEventListener('pointermove', scrWake, true);
document.addEventListener('pointerdown', scrWake, true);

// ---------- камера собеседника на весь экран ----------
// Видео переносится в отдельный слой поверх всего: перерисовка плиток (кто-то заговорил,
// поменялся пинг) его больше не трогает, поэтому полный экран не сворачивается сам.
function camFullOpen(uid) {
  const v = camEl(uid); if (!v) return;
  camFullClose(true);
  const u = user(uid);
  const box = document.createElement('div');
  box.id = 'camfull'; box.className = 'camfull';
  box.innerHTML = `<span class="camfull-name">${esc(u?.name || '')}${uid === S.me.id ? ' (вы)' : ''}</span>
    <button type="button" class="camfull-x" data-camfull-x title="Свернуть" aria-label="Свернуть">${icon('x', 20)}</button>`;
  box.prepend(v);
  document.body.append(box);
  S.camFull = uid; S.camFullFs = false;
  v.play().catch(() => {});
  box.ondblclick = () => camFullClose();
  box.requestFullscreen?.().catch(() => {}); // где не выйдет (телефон) — слой и так на весь экран
}
function camFullClose(silent) {
  const box = $('#camfull');
  S.camFull = null; S.camFullFs = false;
  if (!box) return;
  if (document.fullscreenElement === box) document.exitFullscreen().catch(() => {});
  box.remove();
  if (!silent) renderStage();
  else setTimeout(renderStage, 0);
}
document.addEventListener('fullscreenchange', () => {
  const box = $('#camfull'); if (!box) return;
  if (document.fullscreenElement === box) S.camFullFs = true;
  else if (S.camFullFs) camFullClose(); // вышли из полного экрана (Esc) — сворачиваем и слой
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#camfull') && !document.fullscreenElement) camFullClose(); });

// ---------- автообновление ----------
let updTimer = null;
function maybeInstallUpdate() {
  if (!S.updReady || updTimer) return;
  if (S.voiceRoom || S.joining || S.sending) return; // не обрываем разговор и загрузку
  toast(`Обновление ${S.updReady} установлено, перезапускаю Rumpus…`, 'ok', null, 6000);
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
    if (!S.updToasted) { S.updToasted = true; toast(`Вышла новая версия Rumpus: ${d.version}`, 'ok', { label: 'Скачать', fn: () => zv.updates.install() }, 15000); }
  }
  if (d.state === 'ready') {
    S.updReady = d.version;
    S.updInfo = S.voiceRoom ? `Версия ${d.version} скачана — установится, когда закончите разговор` : `Версия ${d.version} скачана`;
    if (S.voiceRoom && !S.updToasted) {
      S.updToasted = true;
      toast(`Обновление ${d.version} скачано — установится, когда закончите разговор`, 'ok', { label: 'Сейчас', fn: installNow }, 9000);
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
  if (T.msg && !T.showcase) net.send({ t: 'msg', room: S.sel, text: T.msg });
  if (T.join && r) await joinVoice(r.id);
  if (T.search) setTimeout(() => { view.V.panel = true; view.render(); const q = $('#p-q'); q.value = T.search; renderPeople(); }, 4000);
  if (T.features === 'route') {
    // меняем общий путь связи посреди разговора и меряем самый долгий перерыв в приходе звука
    const R = S.testRoute = { steps: [], gapMs: 0, now: '' };
    let last = -1, lastT = 0;
    setInterval(async () => {
      const p = [...voice.peers.values()][0]; if (!p || p.state !== 'connected') return;
      const st = await p.pc.getStats(); let pair = null, inb = null;
      st.forEach((x) => { if (x.type === 'transport' && x.selectedCandidatePairId) pair = st.get(x.selectedCandidatePairId); if (x.type === 'inbound-rtp' && x.kind === 'audio' && (x.mid == null || x.mid === '0')) inb = x; });
      R.now = pair ? `${st.get(pair.localCandidateId)?.candidateType}/${st.get(pair.remoteCandidateId)?.candidateType}` : '—';
      const t = performance.now();
      if (inb && inb.packetsReceived !== last) { if (last >= 0) R.gapMs = Math.max(R.gapMs, Math.round(t - lastT)); last = inb.packetsReceived; lastT = t; }
      R.lost = inb?.packetsLost; R.got = inb?.packetsReceived;
    }, 50);
    const mark = (n) => { const p = [...voice.peers.values()][0]; R.steps.push({ n, pair: R.now, relayOnly: voice.relayOnly, state: p?.state, gapMs: R.gapMs, got: R.got, lost: R.lost, server: S.info?.route }); R.gapMs = 0; };
    (async () => {
      const boss = !!T.boss;
      await sleep(7000); mark('до');
      if (boss) net.send({ t: 'admin_set', route: 'relay' });
      await sleep(7000); mark('через сервер');
      if (boss) net.send({ t: 'admin_set', route: 'direct' });
      await sleep(7000); mark('напрямую');
      if (T.id === 'testBBBBBB01') { updateAudio({ route: 'relay' }); applyRoute(); }
      await sleep(6000); mark('Петя сам выбрал сервер');
    })();
  }
  if (T.showcase && r) {
    if (T.showcase === 'a') {
      for (const t of ({ en: ['Call tonight at 9 pm, who’s in?', 'I’m in, just grabbing food 🍜', 'Posted the replay from last match, check it out 🔥'], de: ['Heute um 21 Uhr Call, wer ist dabei?', 'Bin dabei, esse nur noch kurz 🍜', 'Hab die Aufnahme vom letzten Match hochgeladen 🔥'] }[globalThis.ZV_LANG?.lang] || ['Вечером созвон в 21:00, кто с нами?', 'Я буду, только поем 🍜', 'Скинул запись прошлой катки, гляньте 🔥'])) { net.send({ t: 'msg', room: S.sel, text: t }); await sleep(250); }
    }
    if (T.showcaseCam) { await sleep(1500); await startCam().catch(() => {}); }
    if (T.features && T.showcase === 'a') {
      const LG = globalThis.ZV_LANG?.lang;
      net.send({ t: 'msg', room: S.sel, poll: { q: { en: 'What time are we playing tonight?', de: 'Wann zocken wir heute?' }[LG] || 'Во сколько сегодня играем?', opts: ['20:00', '21:00', '22:00'], multi: false } });
      net.send({ t: 'event_create', title: { en: 'CS2 match', de: 'CS2-Runde' }[LG] || 'Катка в CS2', ts: Date.now() + 26 * 3600e3, room: S.sel });
      await sleep(600);
      const first = chat(S.sel).list.find((x) => x.text); if (first) net.send({ t: 'pin', room: S.sel, id: first.id, on: true });
      { const st = { en: 'Playing CS till 11 pm', de: 'Zocke CS bis 23 Uhr' }[LG] || 'Играю в CS до 23:00'; saveCfg({ stext: st }); net.send({ t: 'status', mode: 'dnd', text: st }); }
      S.cfg.favs = []; 
    }
    if (T.features && T.showcase === 'b') {
      await sleep(2500);
      const p = chat(S.sel).list.find((x) => x.poll); if (p) net.send({ t: 'vote', room: S.sel, id: p.id, opt: 1 });
      const a = S.users.find((u) => u.id !== S.me.id); if (a) { S.cfg.favs = [{ srv: S.cfg.cur, id: a.id, name: a.name, color: a.color }]; }
      await sleep(800); renderAll();
      if (T.features === 'board') { boardMenu($('#vt-sb')); await sleep(300); $('#menu [data-sb]')?.click(); await sleep(150); $('#menu [data-sb]')?.click(); await sleep(400); console.warn('[sb-test] подпись:', $('#sb-feed')?.innerText.replace(/\n/g, ' '), '· пауза:', !!$('#menu .board.cool')); }
      if (T.features === 'emoji') emojiPicker($('#emo'));
      if (T.features === 'overlay') { saveCfg({ overlay: { on: true, corner: 'tr' } }); updateOverlay(); }
      if (T.features === 'overlayoff') { saveCfg({ overlay: { on: true, corner: 'tr' } }); updateOverlay(); await sleep(2000); saveCfg({ overlay: { on: false, corner: 'tr' } }); updateOverlay(true); console.warn('[ovl-test] выключили'); }
    }
    if (T.features === 'lock') {
      // комната с паролем: «Отмена» закрывает окно, неверный пароль — ошибка, верный — входим
      if (T.showcase === 'a') net.send({ t: 'room_create', name: 'Секрет', pass: 'pass1234' });
      else {
        await sleep(2500);
        const r = S.rooms.find((x) => x.name === 'Секрет');
        const log = (...a) => console.warn('[lock-test]', ...a);
        if (!r) log('нет комнаты');
        else {
          selectRoom(r.id); await sleep(500);
          log('окно открыто', !$('#modal').hidden); $('#dlg-cancel').click(); await sleep(300);
          log('после Отмены закрыто', $('#modal').hidden);
          selectRoom(r.id); await sleep(500);
          $('#dlg-f1').value = 'wrong'; $('#dlg-ok').click(); await sleep(1500);
          log('неверный: ошибка', $('#dlg-err').innerText.trim(), 'окно открыто', !$('#modal').hidden);
          $('#dlg-f1').value = 'pass1234'; $('#dlg-ok').click(); await sleep(1500);
          log('верный: закрыто', $('#modal').hidden, 'открыта комната', S.sel === r.id);
        }
      }
    }
    if (T.features === 'rc') {
      if (T.showcase === 'b') { for (let i = 0; i < 40 && !$('#rc-yes'); i++) await sleep(250); $('#rc-yes')?.click(); for (let i = 0; i < 80 && !$('.rc-scr'); i++) await sleep(150); $('.rc-scr')?.click(); await sleep(7000); await zv.test.shot(T.shot.replace(/\.png$/, '-rc.png')); }
      else {
        await sleep(3000); rcAsk('testBBBBBB01'); for (let i = 0; i < 60 && !$('#screen .rc-layer'); i++) await sleep(250); await sleep(1500);
        const layer = $('#screen .rc-layer'); console.log('rc layer', !!layer, JSON.stringify(S.rc), voice.rcDirect('testBBBBBB01'));
        if (layer) {
          const r = layer.getBoundingClientRect();
          for (let i = 0; i < 30; i++) { layer.dispatchEvent(new PointerEvent('pointermove', { clientX: r.left + 50 + i * 5, clientY: r.top + 80 + i * 3, bubbles: true })); await sleep(16); }
          layer.dispatchEvent(new PointerEvent('pointerdown', { clientX: r.left + 200, clientY: r.top + 150, button: 0, bubbles: true }));
          layer.dispatchEvent(new PointerEvent('pointerup', { clientX: r.left + 200, clientY: r.top + 150, button: 0, bubbles: true }));
          layer.focus(); window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyA', key: 'a', bubbles: true })); window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyA', key: 'a', bubbles: true }));
        }
        await sleep(800); await zv.test.shot(T.shot.replace(/\.png$/, '-rc.png'));
      }
    }
    if (T.features === 'ytclip' && T.showcase === 'a') {
      await sleep(2500); net.send({ t: 'wt', act: 'set', kind: 'yt', vid: 'aqz-KE-bpKQ', name: 'YouTube' });
      await sleep(6000); $('[data-clip]')?.click(); await sleep(3000); $('[data-clip]')?.click(); await sleep(2000);
      await zv.test.shot(T.shot.replace(/\.png$/, '-clip.png'));
    }
    if (T.features === 'movie') {
      await sleep(1000); await startCam().catch(() => {});
      if (T.showcase === 'a') {
        // тестовый «фильм»: 4 секунды анимации со звуком, записанные прямо здесь
        await sleep(2500);
        const c = document.createElement('canvas'); c.width = 1280; c.height = 720; const g = c.getContext('2d');
        const ac = new AudioContext(); const osc = ac.createOscillator(); const dst = ac.createMediaStreamDestination(); osc.connect(dst); osc.start();
        const st = new MediaStream([...c.captureStream(30).getVideoTracks(), ...dst.stream.getAudioTracks()]);
        const rec = new MediaRecorder(st, { mimeType: 'video/webm;codecs=vp8,opus' }); const parts = []; rec.ondataavailable = (e) => parts.push(e.data);
        let f = 0; const tick = setInterval(() => { const gr = g.createLinearGradient(0, 0, 1280, 720); gr.addColorStop(0, `hsl(${f * 3},70%,35%)`); gr.addColorStop(1, `hsl(${f * 3 + 120},70%,20%)`); g.fillStyle = gr; g.fillRect(0, 0, 1280, 720); g.fillStyle = '#fff'; g.font = 'bold 96px sans-serif'; g.fillText('Фильм ' + f, 80 + f * 4, 380); f++; }, 33);
        rec.start(); await sleep(4000); rec.stop(); await new Promise((r) => { rec.onstop = r; }); clearInterval(tick); osc.stop();
        startMovie(new File(parts, 'Мой фильм.webm', { type: 'video/webm' }));
        await sleep(2500); const v = $('#wt video'); if (v) { v.loop = true; v.play().catch(() => {}); }
      }
      if (T.showcase === 'a') { await sleep(1500); await zv.test.gesture('#wt-full'); await sleep(1500); await zv.test.shot(T.shot.replace(/\.png$/, '-fs.png')); await document.exitFullscreen().catch(() => {}); await sleep(800); await zv.test.shot(T.shot.replace(/\.png$/, '-mid.png')); $('[data-clip]')?.click(); await sleep(1500); await zv.test.shot(T.shot.replace(/\.png$/, '-rec.png')); await sleep(1500); $('[data-clip]')?.click(); await sleep(1500); await zv.test.shot(T.shot.replace(/\.png$/, '-clip.png')); }
      if (T.showcase === 'b') { await sleep(9000); const q = $('#scr-q'); if (q) { q.value = 'low'; q.dispatchEvent(new Event('change')); } await sleep(2000); await zv.test.shot(T.shot.replace(/\.png$/, '-mid.png')); }
      if (T.showcase === 'a') { await sleep(4000); for (const p of voice.peers.values()) { const e = p.tx.vid.sender.getParameters().encodings[0]; console.warn('[voice] Q', p.shareQ, e.maxBitrate, e.scaleResolutionDownBy); } }
    }
    if (T.features === 'mod' && T.showcase === 'a') {
      await sleep(2500);
      net.send({ t: 'title_set', name: 'Стример', color: '#f2c14e', lvl: 0 });
      await sleep(600);
      const tid = Object.keys(S.info?.roles?.titles || {})[0];
      const b = S.users.find((u) => u.id !== S.me.id);
      if (b && tid) { net.send({ t: 'role_set', id: b.id, role: 't:' + tid }); await sleep(400); net.send({ t: 'mod_voice', id: b.id, act: 'mute' }); }
      await sleep(900);
      const tile = b && document.querySelector(`#stage [data-uid="${b.id}"]`);
      if (tile) userPop(tile, b.id);
    }
  }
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
  if (T.groupCall) {
    await sleep(1500);
    const u = S.users.find((x) => x.name === T.groupCall);
    if (u) {
      S.dmWant = 'group'; net.send({ t: 'group_create', name: 'Вечерний созвон', with: [u.id] });
      for (let i = 0; i < 20 && !room(S.sel)?.group; i++) await sleep(200);
      net.send({ t: 'msg', room: S.sel, text: 'Всем привет, звоню' });
      await sleep(500); await joinVoice(S.sel, { video: !!T.video });
    }
  }
  if (T.share) {
    await sleep(2500);
    const src = (await zv.screen.sources('screen'))[0];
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
  if (T.audio) updateAudio(T.audio);
  // замер уровней звука по всей цепочке: с устройства, после обработки, на отправке, на приёме
  const LV = { raw: -140, sent: -140, src: -140, in: {}, el: {} };
  const lvDb = (x) => Math.round(20 * Math.log10(Math.max(1e-7, x)) * 10) / 10;
  const lvTimer = setInterval(async () => {
    LV.raw = Math.max(LV.raw, Math.round(mic.rawLevel * 10) / 10); LV.sent = Math.max(LV.sent, Math.round(mic.sent * 10) / 10); LV.auto = Math.round(mic.autoDb * 10) / 10;
    for (const p of voice.peers.values()) {
      try {
        const st = await p.pc.getStats();
        st.forEach((r) => {
          if (r.type === 'media-source' && r.kind === 'audio' && r.audioLevel != null) LV.src = Math.max(LV.src, lvDb(r.audioLevel));
          if (r.type === 'inbound-rtp' && r.kind === 'audio' && r.audioLevel != null) LV.in[p.id] = Math.max(LV.in[p.id] ?? -140, lvDb(r.audioLevel));
        });
      } catch { /* соединение закрылось */ }
      LV.el[p.id] = { vol: p.audio?.volume, muted: p.audio?.muted, boost: !!p.boost, master: voice.master };
    }
  }, 150);
  await sleep(T.duration || 12000);
  clearInterval(lvTimer);
  if (T.second && !S.cfg.servers.some((e) => e.srv.port === U.parseInvite(T.second).port)) {
    // второй сервер в списке (фоном), затем возвращаемся
    const e2 = newEntry(U.parseInvite(T.second), 'Второй');
    S.cfg.servers.push(e2); saveServers(); startBg(e2); await sleep(2500);
  }
  if (T.settings) { openSettings(T.settings); await sleep(1500); if (T.scroll) { document.querySelector(T.scroll)?.scrollIntoView({ block: 'center' }); await sleep(300); } }
  if (T.settings && T.features === 'roles') {
    net.send({ t: 'title_set', name: 'Стример', color: '#f2c14e', lvl: 0 }); await sleep(300);
    net.send({ t: 'title_set', name: 'Ветеран', color: '#c89bff', lvl: 1 }); await sleep(1200);
    await sleep(1500);
    // «Отмена» закрывает окно, потом открываем «Модераторы» с галочками
    $('[data-rstyle="mod"]')?.click(); await sleep(500); $('#modal [data-close]')?.click(); await sleep(400);
    const cancelOk = !document.querySelector('#modal .dlg-role');
    const tid = Object.entries(S.info?.roles?.titles || {}).find(([, t]) => t.name === 'Ветеран')?.[0];
    if (tid) { titleDialog(tid); await sleep(600); await zv.test.shot(T.shot.replace(/\.png$/, '-role.png')); $('#modal [data-close]')?.click(); await sleep(300); toast(cancelOk && !document.querySelector('#modal .dlg-role') ? 'ОТМЕНА РАБОТАЕТ' : 'ОТМЕНА НЕ ЗАКРЫЛА'); }
    const g = [...document.querySelectorAll('.group > .lbl')].find((x) => /Должности/.test(x.textContent)); console.log('roles group', !!g); g?.closest('.group').scrollIntoView({ block: 'start' });
  }
  if (T.srvMenu) { serverMenu(); await sleep(600); }
  if (T.dialog === 'invite') { inviteDialog(); await sleep(400); $('#inv-go').click(); await sleep(1200); }
  if (T.dialog === 'link') { linkDeviceDialog(); await sleep(600); }
  if (T.dialog === 'add') { addServerDialog(); await sleep(300); $('#as-mode [data-v="inst"]')?.click(); await sleep(400); }
  if (T.picker) { await openSharePicker(); await sleep(1500); }
  if (T.shot) await zv.test.shot(T.shot);
  const peers = [...voice.peers.values()].map((p) => ({ id: p.id, state: p.state, rtt: p.rtt, relay: p.relay, bytesIn: p.bytesIn, loss: p.lossPct }));
  zv.test.report({ stageDbg: T.showcase ? [...document.querySelectorAll("#stage, #stage .tiles, #stage .tile")].map((e) => e.className + " " + Math.round(e.getBoundingClientRect().width) + "x" + Math.round(e.getBoundingClientRect().height) + " disp=" + getComputedStyle(e).display + " bg=" + getComputedStyle(e).backgroundColor) : undefined,
    servers: (S.cfg.servers || []).map((e) => ({ name: srvName(e), state: e.id === S.cfg.cur ? net.state : S.bg.get(e.id)?.net.state, unread: srvUnread(e) })), role: S.role,
    me: S.me.name, net: net.state, rooms: S.rooms.map((x) => x.name), users: S.users.map((u) => u.name),
    voiceRoom: S.voiceRoom, peers, speakingSeen: [...S.speakingSeen], micProblem: mic.problem,
    cams: [...S.camEls].map(([id, v]) => `${user(id)?.name}: ${v.videoWidth}×${v.videoHeight}`), camOn: !!S.cam,
    route: S.testRoute, srvRoute: S.info?.route, turn: S.info?.turn, levels: LV, micOpts: { gain: mic.opts.gain, ns: mic.opts.ns, echo: mic.opts.echo, agc: mic.opts.agc, autoLevel: mic.opts.autoLevel },
    micLevel: Math.round(mic.level), micOpen: mic.open, sharing: !!S.share, watchers: voice.watchers(),
    dms: S.dms.map((d) => ({ with: d.with.name, unread: S.unread.get(d.id) || 0, msgs: chat(d.id).list.map((m) => (m.voice ? `голосовое ${m.voice.dur}с` : m.text)) })),
    watch: S.watch ? { info: voice.peers.get(S.watch)?.screenInfo, frames: voice.peers.get(S.watch)?.framesIn, w: $('#scr-video')?.videoWidth, h: $('#scr-video')?.videoHeight } : null, chat: chat(S.sel).list.map((m) => `${m.author.name}: ${m.text}`).slice(-5),
  });
}

// ---------- несколько серверов ----------
// Текущий сервер работает в полную силу (net). С остальными держим лёгкое подключение:
// счётчики непрочитанного, уведомления и входящие звонки.
const STATE_SHORT = {
  connecting: ['warn', 'подключаюсь…'], reconnecting: ['warn', 'переподключаюсь…'], unreachable: ['bad', 'не отвечает'],
  badpass: ['bad', 'ссылка устарела'], id_taken: ['bad', 'профиль занят'], banned: ['bad', 'вы заблокированы'],
  kicked: ['bad', 'выгнали на 5 минут'], replaced: ['bad', 'открыт в другом окне'], blocked: ['bad', 'подождите минуту'], offline: ['', 'не подключён'],
};
function srvStatus(e) {
  const cur = e.id === S.cfg.cur;
  const n = cur ? net : S.bg.get(e.id)?.net;
  if (!n) return ['', 'не подключён'];
  if (n.state === 'online') { const b = cur ? null : S.bg.get(e.id), rep = b ? b.replica : S.onSpare; return [rep ? 'warn' : 'ok', `${b ? b.users : S.users.length} в сети` + (rep ? ' · запасной' : n.way ? ' · через запасной' : '')]; }
  return STATE_SHORT[n.state] || ['', ''];
}
function srvUnread(e) {
  const b = e.id !== S.cfg.cur && S.bg.get(e.id);
  let n = 0;
  if (b) for (const v of b.unread.values()) n += v;
  return n;
}
const okIcon = (s) => typeof s === 'string' && s.length <= 48000 && /^data:image\/(webp|png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(s);
/** Сервер сообщил адрес запасного (или что его больше нет): запоминаем, чтобы перейти на него, когда понадобится. */
function learnSpare(e, n, info) {
  if (!e || !info || info.version === undefined) return;
  const sp = info.spare ? { h: info.spare.h, p: info.spare.p, tls: info.spare.tls !== false, f: info.spare.f || '', id: info.spare.id } : null;
  if (JSON.stringify(sp) === JSON.stringify(e.srv.spare || null)) return;
  const srv = { ...e.srv, spare: sp || undefined }; srv.code = U.makeInvite(srv); e.srv = srv; n.server = srv;
  if (e.id === S.cfg.cur) { S.server = srv; saveCfg({ servers: S.cfg.servers, server: srv }); } else saveServers();
}
const srvInfo = (m) => ({ name: m.name, color: m.color, icon: okIcon(m.icon) ? m.icon : '' });
/** Картинка сервера от владельца или буквы на цвете. */
function srvIcon(e, size = 34) {
  const pic = okIcon(e.info?.icon) ? e.info.icon : '';
  if (pic) return `<img class="si" src="${pic}" alt="" style="width:${size / 16}rem;height:${size / 16}rem">`;
  return `<span class="si" data-nt style="width:${size / 16}rem;height:${size / 16}rem;background:${esc(srvColor(e))}">${esc(U.initials(srvName(e)))}</span>`;
}
const renderServers = () => view?.soon();
// сервер, где вы сейчас: подпись «Сервер» и название; остальные — рядом, в один клик (view.js, srvBar)
const srvAll = () => (S.onboarding ? [] : (S.cfg.servers || []).map((e) => { const [cls, txt] = srvStatus(e); return { id: e.id, cur: e.id === S.cfg.cur, name: srvName(e), cls, txt, rep: e.id === S.cfg.cur && !!S.onSpare && net.state === 'online', n: srvUnread(e), ic: srvIcon(e, 30) }; }));
function goServer(id, after) {
  const e = entryById(id); if (!e) return;
  if (id === S.cfg.cur) { after?.(); return; }
  const go = () => { switchServer(id, after); toast(`Вы на сервере «${srvName(e)}»`, 'ok', null, 2500); };
  if (!S.voiceRoom) { go(); return; }
  dialog({ title: `Перейти на «${srvName(e)}»?`, ico: 'phone', text: 'Вы сейчас в разговоре. Если перейти, вы из него выйдете.', ok: 'Перейти', onOk: go });
}
function serverMenu(at) {
  const anchor = at?.isConnected ? at : $('#srv-pick') || $('#tp');
  const rows = (S.cfg.servers || []).map((e) => {
    const cur = e.id === S.cfg.cur;
    const [cls, txt] = srvStatus(e);
    const n = srvUnread(e);
    return `<div class="srv-row${cur ? ' cur' : ''}" data-go="${e.id}" role="button" tabindex="0">${srvIcon(e, 30)}
      <span class="sp-t"><b data-nt>${esc(srvName(e))}</b><small><span class="dot ${cls}"></span>${esc(cur && ['ok', 'warn'].includes(cls) && net.state === 'online' ? 'вы здесь · ' + txt : txt)}</small></span>
      ${n ? `<span class="badge">${n > 99 ? '99+' : n}</span>` : ''}${cur ? `<span class="srv-ok">${icon('check', 16)}</span>` : ''}
      <button type="button" class="srv-more" data-more="${e.id}" title="Ещё" aria-label="Ещё">${icon('dots', 16)}</button></div>`;
  }).join('');
  const many = (S.cfg.servers || []).length > 7;
  const html = (many ? `<input class="txt" id="srv-q" type="text" placeholder="Найти сервер" aria-label="Найти сервер" autocomplete="off">` : '') + `<div class="srv-list">${rows}</div><div class="sep"></div>`
    + (canInvite() && net.state === 'online' ? `<button type="button" data-act="invite">${icon('users', 16)}Пригласить людей</button>` : '')
    + (hasAnyPerm() ? `<button type="button" data-act="admin">${icon('gear', 16)}Управление сервером</button>` : '')
    + `<button type="button" data-act="add" class="acc">${icon('plus', 16)}Добавить сервер</button>`;
  const m = openMenu(anchor, html, { cls: 'srv-menu' });
  if (many) $('#srv-q').oninput = (ev) => { const q = ev.target.value.trim().toLowerCase(); for (const r of m.querySelectorAll('.srv-row')) r.hidden = !!q && !r.querySelector('b').textContent.toLowerCase().includes(q); };
  m.querySelector('.srv-row.cur')?.scrollIntoView({ block: 'nearest' });
  m.onclick = (ev) => {
    const more = ev.target.closest('[data-more]');
    if (more) { closeMenu(); serverItemMenu(entryById(more.dataset.more)); return; }
    const go = ev.target.closest('[data-go]');
    if (go) { closeMenu(); goServer(go.dataset.go); return; }
    const a = ev.target.closest('[data-act]');
    if (!a) return;
    closeMenu();
    if (a.dataset.act === 'add') addServerDialog(); else if (a.dataset.act === 'invite') inviteDialog(); else openSettings('admin');
  };
  m.onkeydown = (ev) => { if (ev.key === 'Enter' && ev.target.dataset.go) { closeMenu(); goServer(ev.target.dataset.go); } };
}
function serverItemMenu(e) {
  if (!e) return;
  openMenu($('#srv-pick') || $('#tp'), [
    ...(e.id === S.cfg.cur && myCan('settings') ? [{ label: 'Название и картинка', icon: 'edit', fn: () => openSettings('admin') }] : []),
    { label: 'Скопировать приглашение', icon: 'copy', fn: () => { zv.copy(U.inviteLink(U.makeInvite(e.srv))); toast('Ссылка-приглашение скопирована', 'ok'); } },
    '-',
    { label: 'Убрать из списка', icon: 'trash', danger: true, fn: () => dialog({
      title: `Убрать «${srvName(e)}»?`, ico: 'trash', danger: true, ok: 'Убрать',
      text: 'Сервер пропадёт из списка на этом устройстве. Сообщения и файлы на нём останутся — вернуться можно по ссылке-приглашению.',
      onOk: () => removeServer(e.id),
    }) },
  ]);
}
/** Картинка сервера: её видят все, ставит тот, у кого есть право «Настройки сервера». */
function srvPicDlg() {
  const e = curEntry(), i = e?.info; if (!i) return;
  view.srvPic({
    title: 'Картинка сервера', text: 'Её увидят все участники вместо буквы на цвете.', back: 'admin', has: !!i.icon, letter: srvIcon({ ...e, info: { ...i, icon: '' } }, 40),
    set: (d) => { if (net.send({ t: 'admin_set', icon: d })) toast(d ? 'Картинка поставлена' : 'Картинка убрана', 'ok'); else toast('Нет связи с сервером', 'warn'); },
  });
}
function removeServer(id) {
  const list = S.cfg.servers || [];
  if (list.length < 2) { toast('Это единственный сервер. Сначала добавьте другой', 'warn'); return; }
  if (id === S.cfg.cur) switchServer(list.find((x) => x.id !== id).id);
  stopBg(id);
  S.cfg.servers = S.cfg.servers.filter((x) => x.id !== id);
  saveServers(); renderServers(); updateUnread();
}
function switchServer(id, after) {
  const to = entryById(id);
  if (!to) return;
  if (id === S.cfg.cur) { after?.(); return; }
  leaveVoice(true);
  cancelEdit?.();
  const from = curEntry();
  if (from) from.st = Object.fromEntries(PER.map((k) => [k, S.cfg[k]]));
  stopBg(id);
  const st = to.st || {};
  zv.cfgSet({ roomPass: null, lastRead: null, hidden: null, notif: null, myTopics: null }); // в файле настроек объекты сливаются — сначала очищаем
  saveCfg({ servers: S.cfg.servers, cur: id, server: to.srv, roomPass: st.roomPass || {}, lastRead: st.lastRead || {}, lastRoom: st.lastRoom || null, hidden: st.hidden || {}, notif: st.notif || {}, myTopics: st.myTopics || [] });
  S.chats.clear(); S.unread.clear(); S.at.clear(); S.gathers = []; S.typing.clear();
  S.topics.clear(); S.packs = []; talk.set(null);
  S.rooms = []; S.users = []; S.dms = []; S.sel = null; S.readSent = {}; S.role = null; S.info = null; S.admin = null; S.replyTo = null;
  S.afterWelcome = after || null;
  view.reset();
  start();
  renderAll(); renderFeed('bottom'); updateUnread();
}
function startBg(e) {
  if (S.bg.has(e.id) || !S.me) return;
  const n = new Net();
  const b = { net: n, users: 0, unread: new Map(), rooms: [], dms: [] };
  S.bg.set(e.id, b);
  const lastRead = () => (e.st || {}).lastRead || {}, ups = () => { for (const r of b.rooms) for (const t of r.topics || []) S.bgUp.set(t.id, r.id); };
  n.on('status', () => renderServers());
  n.on('welcome', (m) => {
    b.rooms = m.rooms; b.dms = m.dms || []; b.users = m.users.length; b.online = m.users; b.members = m.members || []; b.filesKey = m.filesKey;
    syncAv(m.av, e, n, n.base, m.filesKey); sfx.syncHi(m.hi, e, n, n.base, m.filesKey);
    { const meU = m.users.find((u) => u.id === m.you); const st = { t: 'status', mode: S.mode }; const want = statusWant(meU); if (want != null && meU && meU.stext !== want) st.text = want; if (S.mode || st.text != null) n.send(st); }
    b.role = m.role || null; b.ver = m.version || ''; b.replica = !!m.server?.replica;
    if (m.server) { e.info = srvInfo(m.server); learnSpare(e, n, m.server); saveServers(); }
    b.unread.clear();
    for (const r of [...b.rooms, ...b.dms]) if (r.access !== false && r.lastTs > (lastRead()[r.id] || 0)) b.unread.set(r.id, 1);
    ups(); for (const r of b.rooms) for (const t of r.topics || []) if ((t.lastTs || 0) > (lastRead()[t.id] ?? lastRead()[r.id] ?? 0)) b.unread.set(t.id, 1);
    updateUnread();
  });
  n.on('presence', (m) => { b.users = m.users.length; b.online = m.users; renderServers(); });
  n.on('members', (m) => { b.members = m.members || []; });
  n.on('rooms', (m) => { b.rooms = m.rooms; ups(); });
  n.on('topic', (m) => { S.bgUp.set(m.topic.id, m.room); });
  n.on('dms', (m) => { b.dms = m.dms || []; });
  n.on('server_info', (m) => { e.info = srvInfo(m); learnSpare(e, n, m); saveServers(); renderServers(); });
  n.on('invite_update', (m) => { if (m.k) { e.srv = { ...e.srv, key: m.k }; e.srv.code = U.makeInvite(e.srv); saveServers(); } });
  n.on('msg', ({ m: msg, up }) => {
    if (up) S.bgUp.set(msg.room, up);
    if (msg.author.id === S.me.id) return;
    b.unread.set(msg.room, (b.unread.get(msg.room) || 0) + 1);
    updateUnread();
    const hit = plus.atMe(msg); if (msg.eve || !plus.loud(msg.room, hit, e.st)) return;
    if (!dnd()) { if (hit) sounds.mention(); else sounds.message(); zv.attention(); }
    const r = b.rooms.find((x) => x.id === (up || msg.room));
    const d = b.dms.find((x) => x.id === msg.room);
    if ((S.cfg.app || {}).notify !== false && !dnd()) {
      notify(`${srvName(e)} · ${msg.author.name}${hit ? ' упомянул(а) вас' : ''}${d ? ' · лично' : r ? ` · ${r.name}` : ''}`, msgPreview(msg), () => goServer(e.id, () => selectRoom(msg.room)));
    }
  });
  n.on('gathers', (m) => plus.onGathers(m, e, n));
  n.on('ring', (m) => showRing(m, e.id));
  n.on('ring_end', (m) => {
    if (S.ring?.room === m.room && S.ring.srv === e.id) { hideRing(); if (m.reason === 'cancel') missedCall(m.room, m.from, e.id); }
  });
  n.connect(e.srv, helloFor(e));
}
function stopBg(id) { const b = S.bg.get(id); if (b) { b.net.close(true); S.bg.delete(id); } }
const msgPreview = (msg) => (msg.st ? 'Стикер' : msg.text ? U.plain(msg.text) : msg.voice ? 'Голосовое сообщение' : msg.files?.length ? `Файл: ${msg.files[0].name}` : '').slice(0, 200);
// уведомление с другого сервера: в активном окне — всплывашка, иначе системное
function notify(title, body, onClick) {
  if (S.focused && !document.hidden) { toast(`${title}: ${body}`.slice(0, 160), 'info', { label: 'Открыть', fn: onClick }, 6000); return; }
  try { const n = new Notification(title, { body, silent: true, icon: 'img/icon.png' }); n.onclick = () => { zv.showWindow(); onClick(); }; } catch { /* уведомления недоступны */ }
}
// добавить сервер или обновить уже знакомый (новый ключ, ссылка владельца) и перейти на него
function addServer(srv, after = null) {
  const ex = (S.cfg.servers || []).find((e) => U.sameServer(e.srv, srv));
  if (ex) {
    ex.srv = { ...ex.srv, spare: srv.spare || ex.srv.spare, key: srv.key, fp: srv.fp || ex.srv.fp, owner: srv.owner || ex.srv.owner || '', code: srv.code };
    saveServers();
    if (ex.id === S.cfg.cur) { S.afterWelcome = after; saveCfg({ server: ex.srv }); start(); } else { stopBg(ex.id); switchServer(ex.id, after); }
    return ex;
  }
  const e = newEntry(srv);
  S.cfg.servers = [...(S.cfg.servers || []), e];
  saveServers();
  switchServer(e.id, after);
  return e;
}
function addServerDialog(pre) {
  const canInstall = !!zv.installServer;
  openModal(`<form class="dlg add-srv" id="as" autocomplete="off">
    <span class="dlg-ico">${icon('plus', 22)}</span><h3>Новый сервер</h3>
    ${canInstall ? `<div class="seg two" id="as-mode"><button type="button" data-v="link" class="sel"><b>По ссылке</b><small>Друг уже держит сервер и прислал приглашение</small></button><button type="button" data-v="inst"><b>Свой сервер</b><small>Есть свой VPS — Rumpus сам всё поставит</small></button></div>` : ''}
    <div id="as-link">
      <label class="field"><span class="lbl">Ссылка-приглашение</span><textarea class="txt" id="as-code" placeholder="https://chernovone.github.io/zvonok/#ZV1.…">${pre ? esc(U.inviteLink(U.makeInvite(pre, true))) : ''}</textarea></label>
    </div>
    <div id="as-inst" hidden>
      <p>Подойдёт любой VPS с Ubuntu 22.04 или 24.04: 1 ядро, 1 ГБ памяти. Пароль нужен один раз — Rumpus зайдёт на сервер, поставит всё сам и никуда пароль не сохранит.</p>
      <div class="ad-row"><label class="field"><span class="lbl">IP-адрес сервера</span><input class="txt" id="as-ip" placeholder="Например, 203.0.113.7"></label>
        <label class="field" style="max-width:120px"><span class="lbl">Логин</span><input class="txt" id="as-user" value="root"></label></div>
      <label class="field"><span class="lbl">Пароль от сервера</span><input class="txt" id="as-pass" type="password" placeholder="Из письма или панели хостинга"></label>
      <label class="field"><span class="lbl">Название сервера — его увидят все</span><input class="txt" id="as-name" maxlength="40" placeholder="Например, Ночная смена"></label>
      <pre class="as-log" id="as-log" hidden></pre>
    </div>
    <div class="dlg-err" id="as-err"></div>
    <div class="dlg-btns"><button type="button" class="btn" id="as-cancel">Отмена</button><button type="submit" class="btn primary" id="as-go">Добавить и подключиться</button></div>
  </form>`);
  let mode = 'link', busy = false;
  const err = (t) => { $('#as-err').innerHTML = t ? `${icon('warn', 14)}${esc(t)}` : ''; };
  $('#as-cancel').onclick = () => { if (!busy) closeModal(); };
  if (!pre) zv.clipInvite().then((c) => { if (c && !$('#as-code')?.value) $('#as-code').value = U.inviteLink(c); });
  const md = $('#as-mode');
  if (md) md.onclick = (ev) => {
    const b = ev.target.closest('button'); if (!b || busy) return;
    mode = b.dataset.v;
    for (const x of md.children) x.classList.toggle('sel', x === b);
    $('#as-link').hidden = mode !== 'link'; $('#as-inst').hidden = mode !== 'inst';
    $('#as-go').textContent = mode === 'link' ? 'Добавить и подключиться' : 'Установить';
    err('');
  };
  $('#as').onsubmit = async (ev) => {
    ev.preventDefault();
    if (busy) return;
    const name = $('#as-name').value.trim();
    if (mode === 'link') {
      let srv;
      try { srv = U.parseInvite($('#as-code').value); } catch (e) { err(e.message); return; }
      closeModal(); addServer(srv); toast('Подключаюсь…');
      return;
    }
    const host = $('#as-ip').value.trim(), user = $('#as-user').value.trim() || 'root', password = $('#as-pass').value;
    if (!/^[\w.-]+$/.test(host)) { err('Введите IP-адрес сервера'); return; }
    if (!password) { err('Введите пароль от сервера'); return; }
    busy = true; err('');
    $('#as-go').disabled = true; $('#as-go').textContent = 'Устанавливаю… 3–5 минут';
    const log = $('#as-log'); log.hidden = false; log.textContent = 'Подключаюсь к серверу…\n';
    const res = await zv.installServer({ host, user, password }, (line) => {
      if (!log.isConnected) return;
      log.textContent = (log.textContent + line + '\n').split('\n').slice(-14).join('\n');
      log.scrollTop = log.scrollHeight;
    });
    busy = false;
    if (!$('#as')) return;
    $('#as-go').disabled = false; $('#as-go').textContent = 'Установить';
    if (!res.ok) { err(res.error || 'Не получилось установить'); return; }
    let srv;
    try { srv = U.parseInvite(res.owner); } catch { err('Сервер установился, но ссылку прочитать не удалось. Покажите журнал выше'); return; }
    closeModal();
    addServer(srv, name ? () => net.send({ t: 'admin_set', name }) : null);
    toast('Сервер готов, вы его владелец. Приглашение для друзей — в «Настройки → Сервер и приглашение»', 'ok', null, 10000);
  };
}

// ---------- управление сервером (модераторам и выше) ----------
function adminTab(body) {
  S.adminBody = body;
  body.innerHTML = '<h2>Управление сервером</h2><span class="hint">Загружаю…</span>';
  if (!net.send({ t: 'admin_get' })) body.innerHTML = '<h2>Управление сервером</h2><span class="hint">Нет связи с сервером</span>';
}
// ---------- состояние сервера: нагрузка, место, защита, копии ----------
function sysTab(body) {
  S.sysBody = body;
  body.innerHTML = '<h2>Состояние сервера</h2><span class="hint">Загружаю…</span>';
  if (!net.send({ t: 'sys_get' })) { body.innerHTML = '<h2>Состояние сервера</h2><span class="hint">Нет связи с сервером</span>'; return; }
  clearInterval(S.sysTimer);
  S.sysTimer = setInterval(() => { if (!S.sysBody?.isConnected) return clearInterval(S.sysTimer); net.send({ t: 'sys_get' }); }, 15000);
}
const fmtUp = (sec) => { const d = Math.floor(sec / 86400), h = Math.floor(sec % 86400 / 3600), m = Math.floor(sec % 3600 / 60); return d ? `${d} д ${h} ч` : h ? `${h} ч ${m} мин` : `${m} мин`; };
const fmtBps = (b) => (b * 8 >= 1e6 ? `${(b * 8 / 1e6).toFixed(1)} Мбит/с` : `${Math.round(b * 8 / 1e3)} кбит/с`);
// маленький график за сутки (линия + заливка)
function spark(vals, max, cls) {
  if (vals.length < 2) return '<div class="spark empty"><span>график появится через 10 минут</span></div>';
  const W = 240, H = 44, mx = Math.max(max || 0, ...vals, 1);
  const pts = vals.map((v, i) => `${(i / (vals.length - 1) * W).toFixed(1)},${(H - 2 - v / mx * (H - 6)).toFixed(1)}`);
  return `<svg class="spark ${cls}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><path class="a" d="M0,${H} L${pts.join(' L')} L${W},${H}Z"/><path class="l" d="M${pts.join(' L')}"/></svg>`;
}
function meter(label, pct, main, sub, chart) {
  const lv = pct >= 90 ? 'bad' : pct >= 70 ? 'busy' : 'ok';
  return `<div class="sys-card"><div class="sys-top"><span class="lbl">${label}</span><b class="${lv}">${main}</b></div>
    <div class="sys-bar"><i class="${lv}" style="width:${Math.min(100, Math.max(2, pct))}%"></i></div><small>${sub}</small>${chart || ''}</div>`;
}
function renderSys(m) {
  const body = S.sysBody;
  if (!body || !body.isConnected) return;
  const owner = myLvl() >= 3, st = m.status;
  const memPct = m.mem.total ? Math.round(100 * m.mem.used / m.mem.total) : 0;
  const diskUsed = m.disk ? m.disk.total - m.disk.free : 0, diskPct = m.disk?.total ? Math.round(100 * diskUsed / m.disk.total) : 0;
  const h = m.hist || [];
  const row = (key, title, desc, on, btn) => `<div class="sec-row"><span class="sec-dot ${on ? 'on' : 'off'}"></span><div class="sec-t"><b>${title}</b><small>${desc}</small></div>${btn}</div>`;
  const tb = (act, label, primary) => `<button type="button" class="btn small${primary ? ' primary' : ''}" data-sys="${act}">${label}</button>`;
  body.innerHTML = `<h2>Состояние сервера</h2>
    <span class="hint" data-nt>${esc(m.os)} · ${m.cores} ${U.plural(m.cores, 'ядро', 'ядра', 'ядер')} · работает ${fmtUp(m.uptime)} · Rumpus без перезапуска ${fmtUp(m.procUptime)}</span>
    <div class="sys-grid">
      ${meter('Процессор', m.cpu, m.cpu + '%', `нагрузка ${m.load.join(' · ')}`, spark(h.map((x) => x.cpu), 100, 'c1'))}
      ${meter('Память', memPct, memPct + '%', `${U.fmtSize(m.mem.used)} из ${U.fmtSize(m.mem.total)}`, spark(h.map((x) => x.mem), 100, 'c2'))}
      ${m.disk ? meter('Диск', diskPct, diskPct + '%', `свободно ${U.fmtSize(m.disk.free)} из ${U.fmtSize(m.disk.total)}`) : ''}
      <div class="sys-card"><div class="sys-top"><span class="lbl">Сеть сейчас</span><b class="ok">${m.voice ? `${m.voice} в голосе` : `${m.online} в сети`}</b></div>
        <small>↓ ${fmtBps(m.net.rx)} · ↑ ${fmtBps(m.net.tx)}</small>${spark(h.map((x) => x.rx + x.tx), 0, 'c3')}</div>
    </div>
    <div class="group"><span class="lbl">Файлы чата</span>
      <span class="hint">${m.files.n} ${U.plural(m.files.n, 'файл', 'файла', 'файлов')} · ${U.fmtSize(m.files.size)}. Старые удаляются сами через ${m.files.days} дн. (настраивается в «Управлении сервером»).</span>
      ${m.files.top.length ? `<div class="sys-top-list">${m.files.top.map((x) => `<div><span data-nt>${esc(x.name)}</span><small>${x.n} · ${U.fmtSize(x.size)}</small></div>`).join('')}</div>` : ''}
      <div class="sys-btns">${m.files.old7 ? `<button type="button" class="btn small" data-clean="7">Удалить старше 7 дней — ${U.fmtSize(m.files.old7)}</button>` : ''}${m.files.old30 ? `<button type="button" class="btn small" data-clean="30">Удалить старше 30 дней — ${U.fmtSize(m.files.old30)}</button>` : ''}</div></div>
    ${owner ? `<div class="group"><span class="lbl">Защита</span>
      ${!m.linux ? '<span class="hint">Доступно на сервере с Linux.</span>' : !st ? '<span class="hint">Появится после обновления сервера до последней версии.</span>' : `
      ${row('f2b', 'fail2ban', st.f2b ? `Блокирует адреса, которые подбирают пароль к SSH. Сейчас заблокировано: ${st.banned}, всего: ${st.bannedTotal}` : 'Блокирует адреса, которые подбирают пароль к SSH. Боты делают это постоянно.', st.f2b, st.f2b ? tb('f2b_off', 'Выключить') : tb('f2b_on', 'Установить', true))}
      ${row('fw', 'Файрвол', st.ufw ? 'Открыты только SSH, сайт сервера и порты голоса' : 'Выключен — открыты все порты', st.ufw, st.ufw ? '' : tb('fw_on', 'Включить', true))}
      ${row('upd', 'Обновления безопасности', st.updates ? 'Linux сам ставит исправления уязвимостей' : 'Linux не обновляется сам', st.updates, st.updates ? tb('upd_off', 'Выключить') : tb('upd_on', 'Включить', true))}
      ${row('ssh', 'Вход на сервер только по ключу', st.sshPassword ? (st.sshKeys ? `Сейчас можно войти и по паролю. SSH-ключей: ${st.sshKeys}` : 'Сейчас вход по паролю. Чтобы выключить его, сначала добавьте на сервер SSH-ключ') : 'Пароль для входа не принимается — подобрать нечего', !st.sshPassword, st.sshPassword ? (st.sshKeys ? tb('sshkey_on', 'Включить') : '') : tb('sshkey_off', 'Разрешить пароль'))}
      ${st.reboot ? '<span class="hint warn-t">Linux просит перезагрузку после обновлений — сделайте её в панели хостера, когда никто не разговаривает.</span>' : ''}`}</div>
    <div class="group"><span class="lbl">Резервная копия</span>
      <span class="hint">Настройки, участники, должности и история чатов — всё, чтобы перенести сервер или восстановить его. Копия хранится сутки, скачайте её себе.</span>
      <div class="sys-btns"><button type="button" class="btn small" data-backup="0">${icon('download', 14)}Сделать копию</button><button type="button" class="btn small" data-backup="1">С файлами чата — ${U.fmtSize(m.files.size)}</button></div>
      ${m.backups.map((b) => `<div class="sys-bk">${icon('file', 16)}<span data-nt>${esc(b.name)}</span><small>${U.fmtSize(b.size)} · ${U.fmtTime(b.ts)}</small><button type="button" class="btn small primary" data-dl="${b.id}" data-name="${esc(b.name)}">Скачать</button></div>`).join('')}</div>
    <div class="group"><span class="lbl">Перезапуск</span><span class="hint">Если что-то зависло. Перерыв — несколько секунд, все переподключатся сами.</span>
      <div><button type="button" class="btn small" data-sys="restart">${icon('refresh', 14)}Перезапустить Rumpus на сервере</button></div></div>` : ''}`;
  body.onclick = (e) => {
    const a = e.target.closest('[data-sys]');
    if (a) {
      const act = a.dataset.sys;
      if (act === 'sshkey_on') return dialog({ title: 'Выключить вход по паролю?', ico: 'lock', ok: 'Выключить',
        text: 'Зайти на сервер по SSH можно будет только с SSH-ключом. Пароль root перестанет работать — и для ботов, и для вас. Консоль в панели хостера продолжит работать.',
        onOk: () => { net.send({ t: 'sys_act', act }); a.disabled = true; } });
      if (act === 'restart') return dialog({ title: 'Перезапустить сервер?', ico: 'refresh', ok: 'Перезапустить',
        text: 'Разговоры прервутся на несколько секунд, все переподключатся сами.', onOk: () => net.send({ t: 'sys_act', act, force: true }) });
      net.send({ t: 'sys_act', act }); a.disabled = true; a.textContent = 'Выполняю…';
      return;
    }
    const c = e.target.closest('[data-clean]');
    if (c) return dialog({ title: `Удалить файлы старше ${c.dataset.clean} дней?`, danger: true, ok: 'Удалить', text: 'В чатах вместо них будет «файл удалён». Свои эмодзи и звуки сервера не тронутся.', onOk: () => net.send({ t: 'sys_clean', days: +c.dataset.clean }) });
    const b = e.target.closest('[data-backup]');
    if (b) { net.send({ t: 'backup_make', files: b.dataset.backup === '1' }); b.disabled = true; b.textContent = 'Готовлю копию…'; return; }
    const dl = e.target.closest('[data-dl]');
    if (dl) { zv.download(fileUrl(dl.dataset.dl, true), dl.dataset.name); toast(`Скачиваю «${dl.dataset.name}»…`); }
  };
}
net.on('sys', (m) => { S.sys = m; renderSys(m); });
net.on('backup_ready', () => { toast('Копия готова — нажмите «Скачать»', 'ok'); net.send({ t: 'sys_get' }); });
net.on('sys_busy', (m) => { if (m.act !== 'backup') toast('Команда отправлена серверу…'); });

// ---------- группы ----------
// кого можно позвать: кто в сети, и с кем уже была переписка
function groupCandidates(exclude = []) {
  const map = new Map();
  for (const u of S.users) if (u.id !== S.me.id) map.set(u.id, { id: u.id, name: u.name, color: u.color, on: true });
  for (const d of S.dms) if (!d.group && d.with.id && !map.has(d.with.id)) map.set(d.with.id, { ...d.with, on: false });
  return [...map.values()].filter((u) => !exclude.includes(u.id)).sort((a, b) => (b.on - a.on) || a.name.localeCompare(b.name, 'ru'));
}
function groupDialog(pre = [], addTo = null) {
  const g = addTo ? room(addTo) : null;
  const list = groupCandidates(g ? g.members.map((x) => x.id) : []);
  if (!list.length) { toast(g ? 'Все, кого можно позвать, уже в группе' : 'Пока некого позвать: в сети никого нет', 'warn'); return; }
  openModal(`<form class="dlg grp-dlg" id="grp" autocomplete="off">
    <span class="dlg-ico">${icon('users', 22)}</span><h3>${g ? `Добавить в «${esc(g.name)}»` : 'Новая группа'}</h3>
    ${g ? '' : `<p>Общий чат и звонок на несколько человек — как в Telegram. Звонок приходит всем сразу.</p>
    <label class="field"><span class="lbl">Название</span><input class="txt" id="grp-name" maxlength="40" placeholder="Например, «Вечерний созвон»"></label>`}
    <div class="field"><span class="lbl">Кого позвать</span><div class="grp-list" id="grp-list">${list.map((u) => `<label class="grp-u"><input type="checkbox" value="${u.id}" ${pre.includes(u.id) ? 'checked' : ''}>${avatar(u, 30)}<span>${esc(u.name)}<small>${u.on ? 'в сети' : 'не в сети'}</small></span></label>`).join('')}</div></div>
    <div class="dlg-err" id="grp-err"></div>
    <div class="dlg-btns"><button type="button" class="btn" id="grp-cancel">Отмена</button><button type="submit" class="btn primary">${g ? 'Добавить' : 'Создать'}</button></div>
  </form>`);
  $('#grp-cancel').onclick = closeModal;
  $('#grp').onsubmit = (e) => {
    e.preventDefault();
    const ids = [...document.querySelectorAll('#grp-list input:checked')].map((x) => x.value);
    if (!ids.length) { $('#grp-err').innerHTML = `${icon('warn', 14)}Отметьте хотя бы одного человека`; return; }
    if (g) { net.send({ t: 'group_update', room: g.id, add: ids }); toast('Добавлено', 'ok'); }
    else { S.dmWant = 'group'; net.send({ t: 'group_create', name: $('#grp-name').value.trim(), with: ids }); }
    closeModal();
  };
  setTimeout(() => $('#grp-name')?.focus(), 30);
}
function groupMenu(anchor, r) {
  const mine = r.by === S.me.id;
  const head = `<div class="menu-head">${esc(r.name)}</div>${r.members.map((x) => {
    const live = user(x.id);
    return `<div class="grp-m">${avatar(live || x, 24)}<span>${esc(live?.name || x.name)}${x.id === S.me.id ? ' (вы)' : ''}${x.id === r.by ? ' · создатель' : ''}<small>${live ? (live.voice === r.id ? 'в звонке' : 'в сети') : esc(U.fmtSeen(x.lastSeen))}</small></span>${mine && x.id !== S.me.id ? `<button type="button" class="grp-x" data-kick="${x.id}" title="Убрать из группы">${icon('x', 14)}</button>` : ''}</div>`;
  }).join('')}<div class="sep"></div>`;
  const items = [
    { label: 'Добавить участников', icon: 'plus', fn: () => groupDialog([], r.id) },
    { label: 'Переименовать', icon: 'edit', fn: () => dialog({ title: 'Название группы', field: { label: 'Название', value: r.name, max: 40 }, ok: 'Сохранить', onOk: (v) => { if (v.f1.trim()) net.send({ t: 'group_update', room: r.id, name: v.f1.trim() }); } }) },
    { label: 'Мелодия звонка', icon: 'music', fn: () => sfx.pick(anchor, 'who:' + r.id) },
    '-',
    { label: 'Выйти из группы', icon: 'logout', danger: true, fn: () => dialog({ title: `Выйти из «${r.name}»?`, text: 'Переписка пропадёт из вашего списка. Вернуть вас сможет любой участник группы.', ok: 'Выйти', danger: true, ico: 'logout', onOk: () => { if (S.voiceRoom === r.id) leaveVoice(); net.send({ t: 'group_update', room: r.id, remove: S.me.id }); if (S.sel === r.id) selectRoom(S.rooms[0]?.id); } }) },
  ];
  const menu = openMenu(anchor, items, { head, cls: 'grp-menu' });
  menu.addEventListener('click', (e) => {
    const k = e.target.closest('[data-kick]');
    if (k) { e.stopPropagation(); net.send({ t: 'group_update', room: r.id, remove: k.dataset.kick }); closeMenu(); }
  });
}

// ---------- помощь ----------
const FAQ = [
  ['Как сделать свой сервер', `<p>Нужен VPS — арендованный сервер: Ubuntu 22.04 или 24.04, 1 ядро, 1 ГБ памяти и обязательно <b>белый IPv4-адрес</b>. Подойдёт самый дешёвый тариф почти у любого хостера, обычно 150–400 ₽ в месяц. Хостер пришлёт IP-адрес и пароль от пользователя root.</p>
    <p><b>Из приложения</b> (на компьютере): плашка сервера слева вверху → «Добавить сервер» → «Свой сервер». Введите IP и пароль — Rumpus сам зайдёт на сервер и всё поставит за 3–5 минут. Пароль никуда не сохраняется. Вы сразу станете владельцем.</p>
    <p><b>Или командой</b>: зайдите на сервер по SSH и выполните<br><code>curl -fsSL https://raw.githubusercontent.com/ChernOvOne/zvonok/main/server/get.sh | sudo bash</code><br>В конце будет ссылка-приглашение для друзей, ссылка и пароль владельца.</p>
    <p>Если у хостера есть файрвол в панели управления, откройте там порты 22, 80, 443, 3478 и 49160–50159/udp.</p>`],
  ['Как пригласить друзей', `<p>Плашка сервера → «Пригласить людей», или в меню комнаты «Пригласить в комнату». Выберите срок и сколько человек смогут войти — получится ссылка и QR-код.</p>
    <p>Друг открывает ссылку: если Rumpus нет — скачает его (Windows или Android), если есть — сразу подключится. В комнату с паролем по такой ссылке можно войти без пароля.</p>
    <p>Кто может приглашать — решает владелец в «Управлении сервером».</p>`],
  ['Как зайти с телефона в тот же аккаунт', `<p>На компьютере: «Настройки → Профиль → Подключить телефон». Наведите камеру телефона на QR-код и откройте ссылку. Если Rumpus на телефоне ещё нет, страница предложит скачать его — после установки откройте ссылку ещё раз.</p>
    <p>На телефоне будет тот же ник, все серверы и права. Сообщения и звонки приходят на все устройства, а разговаривать можно с одного: если войти в комнату или ответить на звонок с телефона, компьютер выйдет из него сам.</p>`],
  ['Запасной сервер', `<p>Если у вас два своих сервера, второй может хранить копию первого: комнаты, людей, переписку и файлы. Когда первый перестаёт отвечать, все сами переходят на запасной, обычно меньше чем за минуту. Разговор, который идёт напрямую, при этом не прерывается. Когда первый вернётся, Rumpus заберёт с запасного всё новое и вернёт людей обратно.</p><p>Настраивает владелец: «Управление сервером → Запасной сервер → Подключить». Участникам ничего делать не нужно. Запасной выручает и тогда, когда до основного сервера не достучаться из какой-то сети: связь пойдёт через него.</p><p>Лучше, чтобы серверы были у разных компаний и в разных странах. На запасном может спокойно жить и ваш другой сервер со своими комнатами.</p>`],
  ['Звуки и мелодии звонка', `<p>«Настройки → Звуки»: пять готовых наборов, а каждому событию можно поставить любой звук из любого набора, свой файл или тишину. Из длинной записи нужный кусок вырезается прямо там.</p>
    <p><b>Мелодия звонка</b> бывает общей и отдельной для друга: по ней сразу понятно, кто звонит. Поставить её можно и в карточке друга.</p>
    <p><b>Мой звук для друзей</b>: до трёх секунд, его услышат все в комнате, когда вы заходите. Не хотите слышать чужие, выключите «Слышать звуки друзей».</p>`],
  ['Тише всех', `<p>Нужно прислушаться в игре, а все кричат? Кнопка «Тише» внизу приглушает всех собеседников разом. Нажмите ещё раз, и громкость вернётся прежней, у каждого своя.</p><p>Насколько тише, выбирается в «Голос и звук» или по стрелке у кнопки «Звук». Там же можно выбрать, чтобы становилось тише, только пока вы держите клавишу. Клавишу для игры назначьте в «Горячих клавишах». На телефоне кнопка есть прямо в уведомлении о разговоре.</p>`],
  ['Несколько серверов', `<p>Кнопка «Сервер» слева вверху показывает, на каком вы сейчас сервере. Нажмите на неё, и откроется список: выберите другой сервер, пригласите людей или добавьте новый. Число на кнопке показывает, сколько непрочитанных сообщений на остальных серверах.</p><p>Через три точки сервер можно убрать из списка. Если вы в разговоре, Rumpus сначала переспросит: при переходе вы из него выйдете.</p><p>Название и картинку сервера меняет владелец или админ: «Управление сервером». Можно загрузить свою картинку или взять готовую, увидят её все.</p>
    <p>Новые сообщения и звонки приходят со всех серверов, даже если вы сейчас на другом.</p>`],
  ['Владелец, админы и модераторы', `<p><b>Владелец</b> настраивает сервер, назначает админов и может обновить сервер кнопкой. <b>Админ</b> меняет название и правила, назначает модераторов, блокирует и делает новую общую ссылку. <b>Модератор</b> удаляет чужие сообщения, управляет комнатами и может выгнать человека на 5 минут.</p>
    <p>Переустановили Rumpus? «Настройки → Сервер и приглашение → Войти как владелец» и пароль владельца. Пароль показывается в конце установки сервера; свой, запоминающийся, можно задать в «Управлении сервером».</p>
    <p>Пока владельца у сервера нет, комнатами могут управлять все — как раньше.</p>`],
  ['Не подключается к серверу', `<p><b>«Сервер не отвечает»</b> — проверьте интернет. Иногда провайдер блокирует адрес сервера: попробуйте с VPN или мобильного интернета. Если VPN уже включён, наоборот, выключите его или выберите в нём другую страну: с некоторых адресов VPN сервер недоступен. Если не помогает никому — сервер выключен, напишите владельцу.</p>
    <p><b>«Код не подошёл»</b> — ссылка устарела: владелец сделал новую. Попросите свежую.</p>
    <p><b>«Профиль занят»</b> — этот аккаунт уже есть на сервере с другим секретом. Подключите устройство через «Профиль → Подключить телефон» с того, где вы уже вошли.</p>`],
  ['Плохо слышно или эхо', `<p>«Настройки → Голос и звук»: выберите микрофон, нажмите «Проверить» и послушайте себя. От шума клавиатуры и вентилятора помогает режим шумоподавления «Нейросеть». Эхо обычно из-за колонок — наденьте наушники.</p>
    <p>Громкость каждого собеседника — нажмите на его карточку в комнате, до 300%.</p>
    <p>Если связь рвётся, в «Сервер и приглашение» включите «Всегда через сервер». Владелец может включить это сразу для всех: «Управление сервером → Как идёт связь у всех по умолчанию».</p>`],
  ['Видео и звонки', `<p>Личный звонок — кнопка «Позвонить» в чате с человеком. Своя камера показывается окошком в углу: его можно перетащить, щелчок меняет вас местами. Кнопка со стрелками разворачивает звонок на всё окно.</p>
    <p>В голосовых комнатах камеры можно перетаскивать, тянуть за уголок, чтобы сделать больше, и «Крупно» — один человек на всю ширину.</p>`],
  ['Собрать в игру', `<p>Кнопка «Собрать в игру» на главном экране, в «Событиях» и в меню «+» у поля сообщения. Выберите игру, сколько нужно человек и где встречаетесь. Всем, кому открыта комната, придёт приглашение с кнопками «Иду», «Через 15 минут» и «Пас» — ответить можно прямо из уведомления.</p>
    <p>Когда людей хватает, у всех появится «Все в сборе» и кнопка «Зайти». Тем, кто выбрал «Через 15 минут», Rumpus напомнит сам. Сбор исчезает через 3 часа.</p>
    <p>Вашей игры нет в статусе «Играет в …»? «Настройки → Приложение → Мои игры» — добавьте её из запущенных программ.</p>`],
  ['Упоминания и уведомления комнат', `<p>Напишите @ и выберите человека: ему придёт отдельный звук, а у комнаты появится значок «@». <b>@все</b> зовёт всех, кому открыта комната.</p>
    <p>Уведомления настраиваются для каждой комнаты отдельно: откройте её меню «⋯» → «Уведомления»: «Все», «Упоминания» или «Нет». Настройка только ваша.</p>`],
  ['Сохранить момент', `<p>В разговоре: «Ещё» → «Включить «Момент»». Rumpus держит в памяти последние 30 или 60 секунд разговора. Случилось смешное — «Сохранить момент», и запись появится в чате. На компьютере для этого можно назначить клавишу в «Горячих клавишах».</p>
    <p>Все в комнате видят жёлтый значок у того, кто включил «Момент», и получают об этом сообщение. Пока вы не нажали «Сохранить», запись никуда не отправляется и сама стирается.</p>`],
  ['Показ экрана и рисование', `<p>На компьютере — кнопка «Экран»: монитор целиком или одно окно. На телефоне — «Ещё» → «Показать экран»: можно свернуть Rumpus и открыть любое приложение, его увидят те, кто нажал «Смотреть». Остановить — кнопкой в Rumpus или в шторке.</p>
    <p>Зрители могут рисовать: карандаш над трансляцией, обведите место. Рисунок видят все зрители и ведущий поверх своего экрана, через 5 секунд он гаснет. Рисовать на вашем экране можно запретить в окне «Показать экран». Поверх игр в режиме «полный экран» рисунок не виден — включите в игре «окно без рамки». На экране телефона рисовать нельзя.</p>`],
  ['Какие бывают комнаты', `<p>Вид выбирают при создании. <b>Голосовая</b>: говорить, показывать экран и писать. <b>Текстовая</b>: только переписка, например для мемов или объявлений. <b>Обсуждения</b>: темы, как на форуме, у каждой своя переписка.</p>
    <p>Голосовую можно сделать текстовой и обратно: меню комнаты «⋯». Сообщения при этом остаются.</p>
    <p>В обсуждениях звук приходит только из тем, где вы пишете, и когда вас упомянули. Поменять это можно в меню комнаты → «Уведомления».</p>`],
  ['Стикеры и паки', `<p>Смайлик у поля сообщения → «Стикеры». Паки общие: добавил один, пользуются все на сервере.</p>
    <p>Свой стикер: «Создать» и любая картинка. В редакторе выберите кадр, уберите фон одной кнопкой и добавьте подпись. Фон убирается прямо на вашем устройстве. Несколько картинок сразу: «Паки» → «Новый пак».</p>
    <p>Готовый пак добавляется кнопкой «Из файла» — это файл .rpack, его может прислать друг.</p>
    <p>Не видно, что написано на стикере? Наведите на него мышь, и он вырастет. На телефоне подержите палец на стикере в панели.</p>
    <p>Картинку из чата тоже можно сделать стикером: меню сообщения → «Сделать стикером». Понравился чужой стикер — нажмите на него, откроется весь пак.</p>
    <p><button type="button" class="btn small" data-help>Показать по шагам</button></p>`],
  ['Отправить позже и напомнить', `<p>Напишите сообщение и нажмите правой кнопкой на «Отправить» (на телефоне — подержите палец). Выберите время, и сервер отправит его сам, даже если вы не в сети.</p>
    <p>Чтобы вернуться к чужому сообщению, откройте его меню → «Напомнить…». Всё отложенное видно в полоске над полем ввода и в меню «+».</p>`],
  ['Итоги вечера', `<p>Когда все разошлись, в чат комнаты приходит карточка: сколько вы просидели, кто когда был, во что играли, что смотрели и какие моменты сохранили. Она приходит тихо, без звука.</p>
    <p>Карточка появляется, если хотя бы двое пробыли вместе от 10 минут. Игры попадают в неё от тех, у кого включено «Показывать, во что я играю». Разговоры сервер не слышит и не записывает, он считает только время.</p>
    <p>Владелец может собрать все итоги в одной комнате или выключить их: «Управление сервером → Итоги вечера».</p>`],
  ['Временные комнаты и повторяющиеся события', `<p>При создании комнаты отметьте «Временная»: она исчезнет вместе с чатом через минуту после того, как все выйдут. Передумали — «Оставить комнату насовсем» в её меню.</p>
    <p>Событие может повторяться каждый день, каждую неделю, раз в две недели или раз в месяц. Напоминания приходят каждый раз. Один раз можно пропустить: «⋯» у события → «Пропустить этот раз».</p>`],
  ['Карточки ссылок', `<p>Под ссылкой в чате появляется картинка и заголовок страницы. Страницу открывает ваш сервер, поэтому сайт не видит адреса участников. Видео с YouTube из карточки можно сразу включить всем: «Смотреть вместе». Владелец может выключить карточки в «Управлении сервером».</p>`],
  ['Вид, темы и аватарки', `<p>Настройки → «Внешний вид». Пять расположений: <b>Карточки</b> — все комнаты на одном экране, <b>Обычный</b> — список слева, <b>Вкладки</b> — комнаты сверху, <b>Лобби</b> — люди крупно, <b>Остров</b> — разговор на всё окно. Там же темы, размер текста и картинки комнат: их можно приглушить или выключить.</p>
    <p>Аватарка — в разделе «Профиль». Выберите героя или загрузите свою картинку, её увидят все.</p>
    <p>Окно можно уменьшить до любого размера. В самом маленьком остаются только люди и кнопки.</p>`],
  ['Как оформить комнаты', `<p>На главном экране вида «Карточки» нажмите «Оформить». Карточки можно перетаскивать, а за край — растягивать, остальные подстроятся сами. Кисточка на карточке меняет название, картинку, цвет и значок комнаты.</p>
    <p>Расстановку делают админы и модераторы, её видят все. Вернуть первоначальную: «Готовые расстановки» → «Как было с самого начала».</p>
    <p>Фон личного чата меняется в меню «⋯» самого чата, его увидит и собеседник.</p>`],
  ['Обновления', `<p>На компьютере Rumpus обновляется сам — если вы разговариваете, то после выхода из него. На Android приложение предложит скачать новую версию — установка в одно касание. Сервер владелец обновляет кнопкой в «Управлении сервером».</p>
    <p>До версии 0.10 программа называлась «Созвон». Это та же программа: вход, комнаты и переписка сохраняются, старые ссылки-приглашения работают.</p>`],
  ['Где хранятся сообщения и насколько это безопасно', `<p>Всё хранится только на вашем сервере: сообщения, файлы и голосовые. Соединение с сервером зашифровано, голос и видео — тоже (WebRTC, DTLS-SRTP). Файлы удаляются через 30 дней (владелец может изменить).</p>
    <p>Ссылка-приглашение и код профиля — это ключи. Не выкладывайте их в открытый доступ.</p>`],
];
function helpTab(body) {
  body.innerHTML = `<h2>Помощь</h2><div class="faq">${FAQ.map(([q, a], i) => `<details ${i === 0 ? 'open' : ''}><summary>${esc(q)}</summary><div class="faq-a">${a}</div></details>`).join('')}</div>
    <span class="hint">Не нашли ответ? Инструкция и вопросы — на <a href="#" id="faq-gh">странице проекта на GitHub</a>.</span>`;
  $('#faq-gh').onclick = (e) => { e.preventDefault(); zv.openExternal('https://github.com/ChernOvOne/zvonok#readme'); };
}

// ---------- приглашения ----------
function inviteDialog(roomId) {
  if (!canInvite()) { toast('На этом сервере приглашать могут только модераторы', 'warn'); return; }
  const rooms = S.rooms.filter(canUse);
  const sel = roomId || '';
  openModal(`<form class="dlg inv-dlg" id="inv" autocomplete="off">
    <span class="dlg-ico">${icon('users', 22)}</span><h3>Пригласить на «${esc(srvName(curEntry()))}»</h3>
    <label class="field"><span class="lbl">Куда</span><select class="txt" id="inv-room"><option value="">Весь сервер</option>${rooms.map((r) => `<option value="${r.id}" ${r.id === sel ? 'selected' : ''}>Комната «${esc(r.name)}»${r.locked ? ' — пароль не понадобится' : ''}</option>`).join('')}</select></label>
    <div class="field"><span class="lbl">Сколько действует</span><div class="seg2" id="inv-days">${[[1, '1 день'], [7, '7 дней'], [30, '30 дней'], [0, 'Всегда']].map(([v, t]) => `<button type="button" data-v="${v}" class="${v === 7 ? 'sel' : ''}">${t}</button>`).join('')}</div></div>
    <div class="field"><span class="lbl">Сколько человек</span><div class="seg2" id="inv-max">${[[1, '1'], [5, '5'], [10, '10'], [0, 'Без ограничений']].map(([v, t]) => `<button type="button" data-v="${v}" class="${v === 0 ? 'sel' : ''}">${t}</button>`).join('')}</div></div>
    <div id="inv-out" hidden><div class="code-box"><code id="inv-link"></code></div><div class="qr" id="inv-qr"></div><span class="hint">Отправьте ссылку другу. С телефона можно навести камеру на QR-код.</span></div>
    <div class="dlg-err" id="inv-err"></div>
    <div class="dlg-btns"><button type="button" class="btn" id="inv-cancel">Закрыть</button><button type="submit" class="btn primary" id="inv-go">Создать ссылку</button></div>
  </form>`);
  const pick = (id) => { const el = $(id); el.onclick = (e) => { const b = e.target.closest('button'); if (!b) return; for (const x of el.children) x.classList.toggle('sel', x === b); }; };
  pick('#inv-days'); pick('#inv-max');
  $('#inv-cancel').onclick = closeModal;
  let link = '';
  $('#inv').onsubmit = (e) => {
    e.preventDefault();
    if (link) { zv.copy(link); toast('Приглашение скопировано', 'ok'); return; }
    const nonce = U.uid();
    const room2 = $('#inv-room').value || null;
    const off = net.on('invite_created', (m) => {
      if (m.nonce !== nonce) return;
      off();
      const srv = { ...S.server, key: m.code };
      link = U.inviteLink(U.makeInvite(srv));
      if (!$('#inv')) return;
      $('#inv-out').hidden = false; $('#inv-link').textContent = link;
      $('#inv-qr').innerHTML = qrSvg(link);
      $('#inv-go').innerHTML = `${icon('copy', 14)}Копировать`;
      for (const id of ['#inv-room', '#inv-days', '#inv-max']) $(id).closest('.field').hidden = true;
      zv.copy(link); toast('Приглашение создано и скопировано', 'ok');
    });
    if (!net.send({ t: 'invite_create', room: room2, days: +$('#inv-days .sel').dataset.v, max: +$('#inv-max .sel').dataset.v, nonce })) { off(); $('#inv-err').innerHTML = `${icon('warn', 14)}Нет связи с сервером`; }
  };
}
// QR-код как SVG (библиотека qrcode-generator, лежит в vendor)
function qrSvg(text) {
  try {
    const q = globalThis.qrcode(0, 'L'); q.addData(text); q.make();
    return q.createSvgTag({ cellSize: 4, margin: 3, scalable: true });
  } catch { return '<span class="hint">QR-код не поместился — скопируйте ссылку</span>'; }
}
// подключить телефон: QR с кодом профиля; камера телефона откроет ссылку, Rumpus войдёт в этот же аккаунт
function linkDeviceDialog() {
  const link = U.inviteLink(U.makeProfileCode(S.me, S.cfg.servers || []));
  openModal(`<div class="dlg link-dlg">
    <h3>Подключить телефон</h3>
    <p>Наведите камеру телефона на код и откройте ссылку. Если Rumpus на телефоне нет — страница предложит его скачать, после установки откройте ссылку ещё раз.</p>
    <div class="qr big" id="ld-qr">${qrSvg(link)}</div>
    <p class="hint">На телефоне будет тот же аккаунт: ник, серверы и права. Никому не показывайте этот код — он открывает ваш аккаунт.</p>
    <div class="dlg-btns"><button type="button" class="btn" id="ld-copy">${icon('copy', 14)}Скопировать ссылку</button><button type="button" class="btn primary" id="ld-ok">Готово</button></div>
  </div>`);
  $('#ld-copy').onclick = () => { zv.copy(link); toast('Ссылка для входа скопирована — открывайте только у себя', 'ok'); };
  $('#ld-ok').onclick = closeModal;
}
// пришёл код профиля, а на устройстве уже есть аккаунт
function importProfile(pc) {
  const same = pc.profile.id === S.me?.id;
  dialog({
    title: same ? 'Обновить серверы из кода?' : `Войти как ${pc.profile.name}?`, ico: 'users', ok: same ? 'Обновить' : 'Войти',
    text: same ? 'Серверы из кода добавятся к вашему списку.' : `Этот аккаунт заменит «${S.me?.name || ''}» на этом устройстве. Серверы из кода: ${pc.servers.map((x) => x.name || x.srv.host).join(', ')}.`,
    onOk: async () => {
      leaveVoice(true);
      const servers = pc.servers.map((x) => ({ ...newEntry(x.srv, x.name), secret: x.secret || U.uid() + U.uid() }));
      if (same) for (const e of S.cfg.servers || []) if (!servers.some((x) => U.sameServer(x.srv, e.srv))) servers.push(e);
      await zv.cfgSet({ roomPass: null, lastRead: null, hidden: null, notif: null, myTopics: null });
      await zv.cfgSet({ profile: pc.profile, servers, cur: servers[0].id, server: servers[0].srv, lastRoom: null });
      location.reload();
    },
  });
}
function claimDialog() {
  dialog({
    title: 'Войти как владелец', ico: 'unlock', ok: 'Войти',
    text: 'Пароль владельца показывается в конце установки сервера. Если вы задали свой — введите его.',
    field: { label: 'Пароль владельца', type: 'password', max: 200 },
    onOk: (v, err) => new Promise((resolve) => {
      if (!v.f1) { err('Введите пароль'); resolve(false); return; }
      const off = net.on('claim', (m) => {
        off(); clearTimeout(t);
        if (m.ok) { toast('Готово — вы владелец сервера', 'ok'); closeModal(); openSettings('admin'); resolve(); }
        else { err(m.reason === 'limit' ? 'Слишком много попыток. Переподключитесь позже' : 'Пароль не подошёл'); resolve(false); }
      });
      const t = setTimeout(() => { off(); err('Сервер не ответил'); resolve(false); }, 8000);
      if (!net.send({ t: 'claim', pass: v.f1 })) { off(); clearTimeout(t); err('Нет связи с сервером'); resolve(false); }
    }),
  });
}
const EV_NAME = {
  bad_owner_pass: 'неверный пароль владельца', owner_pass: 'сменён пароль владельца',
  join: 'вошёл', leave: 'вышел', bad_pass: 'неверная ссылка', id_taken: 'чужой профиль', banned: 'попытка входа заблокированного',
  kick: 'выгнан на 5 минут', ban: 'заблокирован', unban: 'разблокирован', role: 'новая роль', owner: 'вошёл по ссылке владельца',
  invite: 'новая общая ссылка', spare: 'запасной сервер', update: 'обновление сервера', route: 'сменил(а) путь связи', invite_new: 'создал(а) приглашение',
  event: 'создал(а) событие', gather: 'собирает в игру', group: 'создал(а) группу', room_ban: 'доступ в комнату', voice_mute: 'микрофон участника', voice_kick: 'убран из разговора',
  backup: 'резервная копия', clean: 'чистка файлов', disk: 'мало места на диске', sys: 'настройки сервера',
};
// ---------- запасной сервер: второй сервер владельца хранит копию и подхватывает, если этот пропал ----------
const SPARE_ERR = { offline: 'Запасной не отвечает. Когда вернётся, копия обновится сама', gone: 'На запасном копию удалили. Подключите его заново', space: 'На запасном кончилось место: новые файлы туда не копируются', cert: 'Запасной переустановили. Подключите его заново', merge: 'Забираю то, что накопилось на запасном…' };
function renderSpare() {
  const el = $('#ad-spare'); if (!el) return;
  if (cmpVer(S.admin?.version || '0', '0.14.0') < 0) { el.innerHTML = '<span class="lbl">Запасной сервер</span><span class="hint">Появится, когда обновите этот сервер.</span>'; return; }
  const m = S.spareSt, x = m?.main, ago = (ts) => (Date.now() - ts < 90e3 ? 'только что' : `${U.fmtDay(ts)}, ${U.fmtTime(ts)}`);
  const st = !x?.on ? '' : x.err ? ['warn', SPARE_ERR[x.err] || `Не получается скопировать: ${x.err}`] : !x.ok ? ['warn', 'Подключаюсь…'] : x.have < x.total ? ['warn', `Комнаты и переписка скопированы, файлы: ${x.have} из ${x.total}`] : ['ok', `Копия полная, обновлена ${ago(x.last)}`];
  el.innerHTML = `<span class="lbl">Запасной сервер</span>
    <span class="hint">Второй ваш сервер хранит копию комнат, людей, переписки и файлов. Если этот перестанет отвечать, все сами перейдут туда, а потом вернутся, и ничего не потеряется. Ещё он выручает, когда до этого сервера не достучаться из какой-то сети.</span>
    ${m?.replica ? '<span class="hint warn">Сейчас вы на запасном. Настроить его можно, когда вернётся основной.</span>' : x?.on ? `<div class="ad-m"><div class="ad-mn"><b data-nt>${esc(x.name || x.h)}</b><small><span class="dot ${st[0]}"></span> ${esc(st[1])}</small></div><button type="button" class="btn small" id="sp-off">Выключить</button></div>` : `<div><button type="button" class="btn" id="sp-on">${icon('plus', 14)}Подключить запасной сервер</button></div>`}
    ${(m?.copies || []).map((c) => `<div class="ad-m"><div class="ad-mn"><b>Здесь хранится копия «${esc(c.name)}»</b><small>${c.serving ? 'Основной не отвечает, сейчас все работают отсюда' : c.ready ? `Обновлена ${esc(ago(c.last))} · файлов ${c.files}, ${U.fmtSize(c.size)}` : 'Копируется…'}</small></div><button type="button" class="btn small" data-spdrop="${c.id}">Удалить</button></div>`).join('')}`;
  const on = $('#sp-on'), off = $('#sp-off'); if (on) on.onclick = spareDialog;
  if (off) off.onclick = () => dialog({ title: 'Выключить запасной сервер?', ico: 'warn', danger: true, ok: 'Выключить', text: 'Копия на нём удалится. Если этот сервер перестанет отвечать, переходить будет некуда.', onOk: () => { net.send({ t: 'spare_off' }); setTimeout(toSpare, 50); } });
  for (const b of el.querySelectorAll('[data-spdrop]')) b.onclick = () => { const c = m.copies.find((y) => y.id === b.dataset.spdrop); dialog({ title: `Удалить копию «${c.name}»?`, ico: 'trash', danger: true, ok: 'Удалить', text: c.serving ? 'Сейчас все работают отсюда! Всё, что написали после отказа основного, пропадёт.' : 'Этот сервер перестанет быть запасным для него.', onOk: () => { net.send({ t: 'spare_drop', id: c.id }); setTimeout(toSpare, 50); } }); };
}
// выбрать второй из своих серверов; знакомит их приложение: берёт у запасного ключ и передаёт основному
const toSpare = () => { S.goSpare = true; openSettings('admin'); }; // обратно в управление, к этому разделу
function spareDialog() {
  let gone = false;
  const why = (e) => { const b = S.bg.get(e.id); return !b || b.net.state !== 'online' ? 'не в сети' : b.replica ? 'сам сейчас на запасном' : b.role !== 'owner' ? 'вы там не владелец' : cmpVer(b.ver || '0', '0.14.0') < 0 ? `сначала обновите его (сейчас ${b.ver})` : ''; };
  const l = (S.cfg.servers || []).filter((e) => e.id !== S.cfg.cur && !U.sameServer(e.srv, S.server));
  openModal(`<div class="dlg"><h3>Запасной сервер</h3><p class="hint">${l.length ? 'Выберите, на каком из ваших серверов хранить копию. Его собственные комнаты и люди останутся как есть.' : 'Нужен второй сервер. Возьмите ещё один VPS, лучше у другой компании и в другой стране, и поставьте на него Rumpus: «Добавить сервер».'}</p>
    <div class="srv-list">${l.map((e) => { const w = why(e); return `<button type="button" class="srv-row" data-sp="${e.id}" ${w ? 'disabled' : ''}>${srvIcon(e, 30)}<span class="sp-t"><b data-nt>${esc(srvName(e))}</b><small>${esc(w || 'подходит')}</small></span></button>`; }).join('')}</div>
    <div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button>${l.length ? '' : '<button type="button" class="btn primary" id="sp-add">Добавить сервер</button>'}</div></div>`, { onClose: () => { if (!gone) setTimeout(toSpare, 0); } });
  const ad = $('#sp-add'); if (ad) ad.onclick = () => { gone = true; closeModal(); addServerDialog(); };
  for (const b of document.querySelectorAll('[data-sp]')) b.onclick = () => { closeModal(); spareSetup(entryById(b.dataset.sp)); };
}
function spareSetup(e) {
  const n = S.bg.get(e.id)?.net, name = srvName(e); if (!n) return;
  const done = (m) => {
    clearTimeout(t); off();
    if (!m || m.error) return toast(m?.error === 'many' ? 'На этом сервере уже много чужих копий' : 'Запасной сервер не ответил, попробуйте ещё раз', 'warn');
    net.send({ t: 'spare_set', h: e.srv.host, p: e.srv.port, tls: e.srv.tls !== false, f: e.srv.fp || '', cert: m.cert, id: m.id, key: m.key, name }); toast(`Запасной сервер — «${name}». Копирую`, 'ok');
  };
  const off = n.on('spare_host', done), t = setTimeout(done, 10e3); n.send({ t: 'spare_host', name: S.info?.name || srvName(curEntry()) });
}
net.on('spare', (m) => { S.spareSt = m; renderSpare(); });
function renderAdmin() {
  const body = S.adminBody;
  if (!body || !body.isConnected || !S.admin) return;
  const a = S.admin, st = a.settings, me = myLvl(), adm = myCan('settings');
  const when = (ts) => (ts ? `${U.fmtDay(ts)}, ${U.fmtTime(ts)}` : '');
  const canTouch = (u) => u.id !== S.me.id && me > roleLvl(u.role) && ['roles', 'kick', 'ban'].some(myCan);
  body.innerHTML = `<h2>Управление сервером</h2>
    ${adm ? `<div class="group"><span class="lbl">Сервер</span>
      <label class="field"><span class="lbl">Название — его видят все участники</span><input class="txt" id="ad-name" maxlength="40" value="${esc(st.name)}"></label>
      ${st.icon === undefined ? '' : `<div class="field"><span class="lbl">Картинка сервера — вместо буквы на цвете</span><div class="keyrow">${srvIcon({ id: S.cfg.cur, info: st }, 56)}<button type="button" class="btn" id="ad-pic">${icon('pic', 14)}${st.icon ? 'Поменять' : 'Выбрать'}</button></div></div>`}
      <div class="field"><span class="lbl">Цвет значка</span><div class="swatches" id="ad-col">${U.COLORS.map((c) => `<button type="button" data-c="${c}" class="${c === st.color ? 'sel' : ''}" style="background:${c}" aria-label="Цвет ${c}"></button>`).join('')}</div></div>
      <div class="ad-row"><label class="field"><span class="lbl">Файл не больше, МБ</span><input class="txt" id="ad-mb" type="number" min="1" max="4000" value="${st.maxFileMB}"></label>
        <label class="field"><span class="lbl">Хранить файлы, дней</span><input class="txt" id="ad-days" type="number" min="1" max="3650" value="${st.fileDays}"></label></div>
      <div class="switches"><div class="sw"><div>Участники могут создавать комнаты<small>Если выключить — только модераторы и выше</small></div>${tg('ad-rooms', st.membersRooms)}</div>
        ${st.links === undefined ? '' : `<div class="sw"><div>Карточки ссылок в чате<small>Сервер сам открывает ссылку и показывает заголовок и картинку. Адреса участников сайту не видны</small></div>${tg('ad-links', st.links)}</div>`}</div>
      ${st.eve === undefined ? '' : `<label class="field"><span class="lbl">Итоги вечера</span><select class="select" id="ad-eve"><option value="">В чат той же комнаты</option>${S.rooms.filter((r) => r.kind !== 'forum').map((r) => `<option value="${r.id}" data-nt${st.eve === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}<option value="off"${st.eve === 'off' ? ' selected' : ''}>Не присылать</option></select><span class="hint">Когда все разошлись, в чат приходит карточка: кто сколько был, во что играли, что смотрели. Если выбрать одну комнату, карточки соберутся в ней, кроме комнат с паролем и групп</span></label>`}
      <div class="field"><span class="lbl">Кто может приглашать</span><div class="seg2" id="ad-invp">${[['all', 'Все'], ['mod', 'Модераторы и выше'], ['admin', 'Только админы']].map(([v, t]) => `<button type="button" data-v="${v}" class="${st.invitePerm === v ? 'sel' : ''}">${t}</button>`).join('')}</div></div>
      ${st.route ? `<div class="field"><span class="lbl">Как идёт связь у всех по умолчанию</span>
        ${st.turn ? `<div class="seg two" id="ad-route">
          <button type="button" data-v="direct" class="${st.route === 'direct' ? 'sel' : ''}"><b>Напрямую</b><small>Меньше задержка, сервер почти не нагружен. Кому напрямую не удаётся, тот сам переходит на сервер</small></button>
          <button type="button" data-v="relay" class="${st.route === 'relay' ? 'sel' : ''}"><b>Через сервер</b><small>Стабильнее в строгих сетях, IP участников скрыты друг от друга. Голос и трансляции тратят трафик сервера</small></button>
        </div>
        <span class="hint">Действует сразу: если идёт разговор, звук пропадёт на мгновение. Кто выбрал путь сам в «Сервер и приглашение», у того останется свой.</span>`
        : '<span class="hint">На этом сервере нет ретранслятора, поэтому связь идёт только напрямую. Поставьте сервер установщиком Rumpus — он настроит ретранслятор сам.</span>'}</div>` : ''}
      <div><button type="button" class="btn primary" id="ad-save">Сохранить</button></div></div>
    <div class="group"><span class="lbl">Ссылка-приглашение</span>
      <span class="hint">Если ссылка попала не к тем людям — сделайте новую. Кто сейчас в сети, получит её автоматически, старая перестанет работать.</span>
      <div><button type="button" class="btn" id="ad-inv">${icon('refresh', 14)}Сделать новую ссылку</button></div></div>` : ''}
    ${me >= 3 ? `<div class="group"><span class="lbl">Пароль владельца</span>
      <span class="hint">${a.ownerPass ? 'Пароль задан.' : 'Сейчас работает только пароль из установки сервера — длинный и неудобный.'} С ним на любом устройстве: «Настройки → Сервер и приглашение → Войти как владелец».</span>
      <div><button type="button" class="btn small" id="ad-opw">${icon('lock', 14)}${a.ownerPass ? 'Сменить пароль' : 'Задать свой пароль'}</button></div></div>` : ''}
    ${me >= 3 ? '<div class="group" id="ad-spare"></div>' : ''}
    ${rolesGroupHtml(me)}
    <div class="group"><span class="lbl">Участники — ${a.members.length}</span><div class="ad-list">${a.members.map((u) => `<div class="ad-m">${avatar(u, 30)}
      <div class="ad-mn"><b>${esc(u.name)}${u.id === S.me.id ? ' (вы)' : ''}${roleTag(u.role)}</b>
      <small>${u.online ? '<span class="on">в сети</span>' : esc(U.fmtSeen(u.lastSeen))}${u.ip ? ` · ${esc(u.ip)}` : ''}</small></div>
      ${canTouch(u) ? `<button type="button" class="icon-btn" data-mm="${u.id}" title="Роль, выгнать, заблокировать">${icon('dots', 16)}</button>` : ''}</div>`).join('')}</div></div>
    ${a.invites?.length ? `<div class="group"><span class="lbl">Действующие приглашения — ${a.invites.length}</span><div class="ad-list">${a.invites.map((v) => `<div class="ad-m"><div class="ad-mn"><b>${v.room ? `В комнату «${esc(v.room)}»` : 'На весь сервер'}</b>
      <small>создал(а) ${esc(v.by)} · использовано ${v.uses}${v.max ? ` из ${v.max}` : ''} · ${v.exp ? `до ${esc(when(v.exp))}` : 'бессрочно'}</small></div>
      <button type="button" class="btn small" data-revoke="${v.id}">Отозвать</button></div>`).join('')}</div></div>` : ''}
    ${a.bans.length ? `<div class="group"><span class="lbl">Заблокированы</span><div class="ad-list">${a.bans.map((b) => `<div class="ad-m"><div class="ad-mn"><b>${esc(b.name)}</b><small>${esc(when(b.ts))}${b.by ? ` · заблокировал(а) ${esc(b.by)}` : ''}</small></div>
      <button type="button" class="btn small" data-unban="${b.id}">Разблокировать</button></div>`).join('')}</div></div>` : ''}
    <div class="group"><span class="lbl">Версия сервера</span><div class="keyrow"><span class="hint">Сейчас ${esc(a.version)}${a.latest ? (cmpVer(a.latest, a.version) > 0 ? ` · вышла ${esc(a.latest)}` : ' · последняя') : ''}</span>
      ${me >= 3 && a.latest && cmpVer(a.latest, a.version) > 0 ? `<button type="button" class="btn small primary" id="ad-upd">Обновить сервер</button>` : ''}</div></div>
    ${me >= 3 ? `<div class="switches"><div class="sw"><div>Обновлять автоматически<small>Ночью, с 4 до 6 по времени сервера, если вышел новый выпуск и никто не разговаривает. Перерыв — несколько секунд</small></div>${tg('ad-auto', a.autoUpdate !== false)}</div></div>` : ''}
    <div class="group"><span class="lbl">Журнал подключений</span><div class="ad-log">${a.log.length ? a.log.map((e) => `<div><span>${esc(when(e.ts))}</span><span class="${['bad_pass', 'id_taken', 'banned', 'bad_owner_pass'].includes(e.kind) ? 'w' : ''}">${esc(EV_NAME[e.kind] || e.kind)}</span><span>${esc(e.name)}</span><span>${esc(e.ip)}</span></div>`).join('')
      : '<span class="hint">Пока пусто — журнал ведётся с последнего запуска сервера</span>'}</div></div>`;
  if (S.goSpare && me >= 3) { S.goSpare = false; setTimeout(() => $('#ad-spare')?.scrollIntoView({ block: 'center' }), 60); }
  if (me >= 3) { renderSpare(); if (cmpVer(a.version, '0.14.0') >= 0) net.send({ t: 'spare_get' }); }
  let col = st.color;
  const ac = $('#ad-col', body);
  if (ac) ac.onclick = (ev) => { const b = ev.target.closest('button'); if (!b) return; col = b.dataset.c; for (const x of ac.children) x.classList.toggle('sel', x === b); };
  const apic = $('#ad-pic', body);
  if (apic) apic.onclick = srvPicDlg;
  const ip = $('#ad-invp', body);
  if (ip) ip.onclick = (ev) => { const b = ev.target.closest('button'); if (!b) return; for (const x of ip.children) x.classList.toggle('sel', x === b); };
  const rt = $('#ad-route', body);
  if (rt) rt.onclick = (ev) => { const b = ev.target.closest('button'); if (!b) return; for (const x of rt.children) x.classList.toggle('sel', x === b); };
  const au = $('#ad-auto', body);
  if (au) au.onclick = () => { const on = au.getAttribute('aria-checked') !== 'true'; au.setAttribute('aria-checked', String(on)); net.send({ t: 'auto_update', on }); };
  const tgr = $('#ad-rooms', body);
  if (tgr) tgr.onclick = () => tgr.setAttribute('aria-checked', String(tgr.getAttribute('aria-checked') !== 'true'));
  const tgl = $('#ad-links', body);
  if (tgl) tgl.onclick = () => tgl.setAttribute('aria-checked', String(tgl.getAttribute('aria-checked') !== 'true'));
  const sv = $('#ad-save', body);
  if (sv) sv.onclick = () => {
    net.send({ t: 'admin_set', name: $('#ad-name').value.trim(), color: col, maxFileMB: +$('#ad-mb').value, fileDays: +$('#ad-days').value, membersRooms: tgr.getAttribute('aria-checked') === 'true', ...(tgl ? { links: tgl.getAttribute('aria-checked') === 'true' } : {}), ...($('#ad-eve') ? { eve: $('#ad-eve').value } : {}), invitePerm: $('#ad-invp .sel')?.dataset.v, route: $('#ad-route .sel')?.dataset.v });
    toast('Настройки сервера сохранены', 'ok');
  };
  const inv = $('#ad-inv', body);
  if (inv) inv.onclick = () => dialog({
    title: 'Сделать новую ссылку-приглашение?', ico: 'refresh', ok: 'Сделать',
    text: 'Старая ссылка перестанет работать. Кто сейчас в сети, получит новую сам. Тем, кто не в сети, придётся прислать новую ссылку.',
    onOk: () => { net.send({ t: 'invite_reset' }); },
  });
  const opw = $('#ad-opw', body);
  if (opw) opw.onclick = () => dialog({
    title: 'Пароль владельца', ico: 'lock', ok: 'Сохранить',
    text: 'Кто его знает, тот становится владельцем сервера. Не используйте пароль от почты или банка.',
    field: { label: 'Новый пароль', type: 'password', max: 100, placeholder: 'Минимум 8 символов' },
    onOk: (v, err) => { if (v.f1.length < 8) { err('Минимум 8 символов'); return false; } net.send({ t: 'owner_pass', pass: v.f1 }); },
  });
  const up = $('#ad-upd', body);
  if (up) up.onclick = () => dialog({
    title: `Обновить сервер до ${a.latest}?`, ico: 'refresh', ok: 'Обновить',
    text: 'Сервер скачает новую версию и перезапустится — у всех на минуту пропадёт связь, потом Rumpus переподключится сам.',
    onOk: () => { net.send({ t: 'server_update' }); },
  });
  body.onclick = (ev) => {
    const rv = ev.target.closest('[data-revoke]');
    if (rv) { net.send({ t: 'invite_revoke', id: rv.dataset.revoke }); return; }
    const ub = ev.target.closest('[data-unban]');
    if (ub) { net.send({ t: 'unban', id: ub.dataset.unban }); return; }
    const mm = ev.target.closest('[data-mm]');
    if (!mm) return;
    const u = a.members.find((x) => x.id === mm.dataset.mm);
    if (!u) return;
    const items = [];
    if (me >= 3 && u.role !== 'admin') items.push({ label: 'Сделать админом', icon: 'users', fn: () => net.send({ t: 'role_set', id: u.id, role: 'admin' }) });
    if (myCan('roles') && me > 1 && u.role !== 'mod') items.push({ label: 'Сделать модератором', icon: 'users', fn: () => net.send({ t: 'role_set', id: u.id, role: 'mod' }) });
    for (const [tid, t] of Object.entries(S.info?.roles?.titles || {})) if (myCan('roles') && (t.lvl || 0.5) < me && u.role !== 't:' + tid) items.push({ label: `Должность: ${t.name}`, icon: 'star', fn: () => net.send({ t: 'role_set', id: u.id, role: 't:' + tid }) });
    if (u.role && myCan('roles')) items.push({ label: 'Снять должность', icon: 'x', fn: () => net.send({ t: 'role_set', id: u.id, role: null }) });
    if (me >= 3) items.push({ label: 'Сделать владельцем', icon: 'users', fn: () => dialog({
      title: `Сделать ${u.name} владельцем?`, ok: 'Сделать', text: 'У владельцев одинаковые права: они могут назначать админов и снимать друг друга.',
      onOk: () => { net.send({ t: 'role_set', id: u.id, role: 'owner' }); },
    }) });
    if (items.length) items.push('-');
    if (u.online && myCan('kick')) items.push({ label: 'Выгнать на 5 минут', icon: 'hang', fn: () => net.send({ t: 'kick', id: u.id }) });
    if (myCan('ban')) items.push({ label: 'Заблокировать', icon: 'lock', danger: true, fn: () => dialog({
      title: `Заблокировать ${u.name}?`, ico: 'lock', danger: true, ok: 'Заблокировать',
      text: 'Человек не сможет войти ни с этого профиля, ни с этого IP. Если у него осталась ссылка-приглашение, надёжнее ещё и сделать новую.',
      onOk: () => { net.send({ t: 'ban', id: u.id }); },
    }) });
    openMenu(mm, items);
  };
}

// ---------- запуск ----------
async function boot() {
  wireStatic();
  S.cfg = (await zv.cfgGet()) || {};
  S.test = await zv.test.cfg();
  S.cfg.audio = { ...AUDIO_DEFAULTS, ...(S.cfg.audio || {}) };
  S.cfg.lastRead = S.cfg.lastRead || {};
  voice.relayOnly = wantRelay();
  if (S.test) voice.debug = true;
  if (S.test?.audio) S.cfg.audio = { ...S.cfg.audio, ...S.test.audio };
  await mic.setOpts(S.cfg.audio);
  voice.bitrate = S.cfg.audio.bitrate;
  voice.master = S.cfg.audio.master;
  voice.outputId = S.cfg.audio.outputId;
  voice.userVol = S.cfg.userVol || {};
  sounds.enabled = S.cfg.audio.sounds; sounds.dead = !!S.test; sfx.start(); if (zv.ringNative) sounds.native = zv.ringNative;
  sounds.setSink(S.cfg.audio.outputId);
  S.muted = !!S.cfg.state?.muted; S.deaf = !!S.cfg.state?.deaf;
  voice.deaf = S.deaf;
  applyHotkeys();
  if (S.test?.invite && !S.cfg.server) {
    saveCfg({ profile: { id: S.test.id || U.uid(), name: S.test.name || 'Тест', color: S.test.color || U.COLORS[0] }, server: U.parseInvite(S.test.invite) });
  }
  // переход со старой версии: один сервер -> список серверов
  if (!S.cfg.servers && S.cfg.server) {
    const e = newEntry(S.cfg.server);
    e.st = Object.fromEntries(PER.map((k) => [k, S.cfg[k]]));
    saveCfg({ servers: [e], cur: e.id });
  }
  if (S.cfg.servers && !curEntry() && S.cfg.servers[0]) saveCfg({ cur: S.cfg.servers[0].id, server: S.cfg.servers[0].srv });
  zv.onInvite(acceptInvite);
  zv.onBack?.(() => {
    if (!$('#menu').hidden) { closeMenu(); return true; }
    if (!$('#modal').hidden) { askClose(); return true; }
    if ($('#camfull')) { camFullClose(); return true; }
    if (S.rc?.role === 'ctl' && document.body.classList.contains('rc-full')) {
      const sc = $('#screen');
      if (sc?.classList.contains('rc-min')) { sc.classList.remove('rc-min'); rcTouchUi(); } else rcEnd(false);
      return true;
    }
    if (S.watch) { closeWatch(); return true; }
    return view.back();
  });
  if (MOBILE) document.body.classList.add('mobile');
  if (S.test?.ui) S.cfg.ui = { ...(S.cfg.ui || {}), ...S.test.ui };
  view.reset(); view.render();
  const inv = S.test ? null : await zv.takeInvite();
  // до 0.10 программа называлась иначе: один раз объясняем тем, кто пользовался ею раньше
  if (!S.cfg.renamed) {
    const old = S.cfg.profile && curEntry() && (!S.test || S.test.renamed);
    saveCfg({ renamed: true });
    if (old) setTimeout(() => toast('Созвон теперь называется Rumpus. Вход, комнаты и переписка на месте', 'ok', null, 12000), 2500);
  }
  if (!S.cfg.profile || !curEntry()) { showWelcome(); renderTitle(); if (inv) acceptInvite(inv); return; }
  start();
  renderAll();
  if (inv) acceptInvite(inv);
}

// приглашение пришло по ссылке rumpus://join/… или прежней zvonok://
function acceptInvite(code) {
  if (/^ZVP1\./.test(code)) {
    let pc; try { pc = U.parseProfileCode(code); } catch (e) { toast(e.message, 'warn'); return; }
    zv.takeInvite();
    if (S.onboarding) { $('#w-code').value = U.inviteLink(code); $('#wf').requestSubmit(); return; }
    importProfile(pc);
    return;
  }
  let srv;
  try { srv = U.parseInvite(code); } catch (e) { toast(e.message, 'warn'); return; }
  zv.takeInvite();
  if (S.onboarding) {
    $('#w-code').value = U.inviteLink(srv.code);
    $('#w-hint').textContent = 'Приглашение получено — осталось ввести ник';
    if ($('#w-name').value.trim()) $('#wf').requestSubmit(); else $('#w-name').focus();
    return;
  }
  const ex = (S.cfg.servers || []).find((e) => U.sameServer(e.srv, srv));
  if (ex) {
    const changed = ex.srv.key !== srv.key || (srv.owner && srv.owner !== ex.srv.owner);
    if (!changed && ex.id === S.cfg.cur) { toast('Вы уже на этом сервере', 'ok'); return; }
    addServer(srv);
    toast(srv.owner ? 'Ссылка владельца принята — вы админ этого сервера' : `Переключаюсь на «${srvName(ex)}»`, 'ok');
    return;
  }
  addServerDialog(srv);
}

// ---------- вид ----------
const allPeople = () => {
  const out = [], add = (l, on, srv, seen) => { for (const u of l || []) if (u.id !== S.me.id && !seen.has(u.id)) { seen.add(u.id); out.push({ u: srvUser(u, srv), on, srv }); } };
  let seen = new Set(); add(S.users, true, '', seen); add(S.members, false, '', seen);
  for (const [id, b] of S.bg) { seen = new Set(); add(b.online, true, id, seen); add(b.members, false, id, seen); }
  return out;
};
sfx = createSfx({
  S, zv, MOBILE, voice, sounds, toast, room, saveCfg, saveServers, fileUrl, cmpVer, openModal, openMenu, closeMenu, openSettings, updateAudio, listDevices, allPeople, links, BOARD, tg, bindTg, rng, bindRange,
});
talk = createTalk({
  S, zv, MOBILE, net, sounds, toast, room, canUse, chat, brief, saveCfg, saveReadSoon, updateUnread, fileUrl, upload, openModal, closeModal, openMenu, dialog, canManage, myCan, selectRoom, goMsg, fmtWhen, send, clearInput, renderFeed, renderComposer, dnd, plus: () => plus, view: () => view,
});
eve = createEve({ avatar, room, goMsg });
stick = createStick({
  S, net, toast, fileUrl, upload, openModal, closeModal, openMenu, closeMenu, dialog, myCan, saveCfg, cancelReply, renderFeed, emojiHtml, emojiClick, MOBILE, talk: () => talk,
  saveBlob: (b, name) => zv.download(URL.createObjectURL(b), name),
});
net.on('later', () => { if (zv.eventReminders) evSync(); }); // телефон ставит напоминания в будильник
plus = createPlus({
  upOf: (id) => S.topics.get(id)?.up || S.bgUp.get(id), mineTopic: (id, st) => talk.mine(id, st), isForum: (id) => S.rooms.some((r) => r.id === id && r.kind === 'forum'),
  S, zv, MOBILE, net, mic, voice, sounds, toast, room, canUse, saveCfg, fileUrl, avatar, cmpVer, openModal, closeModal, openMenu, openSettings, dialog, upload, myCan, dnd, selectRoom, joinVoice, renderAll, updateUnread, sendState, autosize, switchServer, srvName,
  canRooms: () => !S.info?.managed || S.info?.membersRooms !== false || myCan('rooms'),
});
view = createView({
  plus, talk, eve, REP, S, zv, MOBILE, net, mic, voice, room, canUse, chat, fileUrl, saveCfg, toast, PROBLEM_TEXT, NS_OPTS,
  openModal, closeModal, openMenu, openSettings, openLightbox, listDevices,
  selectRoom, openWatch, joinVoice, leaveVoice, setMuted, setDeaf, startCam, stopCam, openSharePicker, stopShare, peerLine, renderCall, placeCams,
  newRoomDialog, roomMenu, groupDialog, groupMenu, groupSub, inviteDialog, searchDialog, pinsDialog, jumpTo, goMsg, eventDialog, eventMenu, fmtWhen, boardMenu,
  userPop, statusMenu, isFav, toggleFav, roleTag, canInvite, canManage, myCan, gameAuto, whisperBar, rcHostBar, renderPeople,
  setQuiet, quietPct, quietCfg, serverMenu, srvAll, goServer, srvTitle: (id) => srvName(entryById(id)), allPeople, setAvatar, upload, updateAudio,
  openPerson: (id, srv) => (srv ? goServer(srv, () => openDm(id)) : openDm(id)),
  // чат снова на экране: он прочитан, лента внизу
  shown: () => { const f = $('#feed'); f.scrollTop = f.scrollHeight; $('#jump').hidden = true; if (chat(S.sel).loaded) markRead(S.sel); renderComposer(); },
});
boot();
