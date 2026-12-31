// Внешний вид: пять расположений окна, темы, карточки комнат, нижняя полоса, маленькое окошко.
// Здесь только то, что видно. Голос, чат и сервер живут в app.js и приходят сюда через A.
import { ICONS } from './icons.js';
import * as U from './util.js';

export const LOOKS = [['ink', 'Чернила'], ['graphite', 'Графит'], ['plum', 'Слива'], ['day', 'День'], ['round', 'Раунд', 'CS2'], ['raid', 'Рейд', 'Arena Breakout'], ['rust', 'Выживание', 'Rust'], ['night', 'Ночное видение', 'Call of Duty'], ['tanks', 'Танки', 'World of Tanks'], ['ancient', 'Древние', 'Dota'], ['neon', 'Неон', 'Киберпанк'], ['pix', 'Пиксели', 'Ретро']];
const CALM = 4; // первые четыре темы спокойные, остальные игровые
const COL = ['#c98d58', '#e5484d', '#e24b9a', '#8b5cf6', '#4f7cff', '#1fa8b8', '#2fa866'];
const WALLS = ['kamin', 'neon', 'zvezdy', 'zakat', 'gorod', 'sneg', 'les', 'rassvet', 'kino', 'g-arcade', 'g-round', 'g-arena', 'g-rust', 'g-night', 'g-tanks', 'g-ancient', 'g-neon', 'g-tavern'];
const VIEWS = { cards: ['Карточки', 'Все комнаты на одном экране'], list: ['Обычный', 'Всё слева одним списком'], tabs: ['Вкладки', 'Комнаты сверху, места больше'], lobby: ['Лобби', 'Люди крупно, чат рядом'], isle: ['Остров', 'Разговор на всё окно'] };
const HK = { war: ['Шутеры', 'ghost cliff breach jump deep north zone duel'], myth: ['Фэнтези', 'dragon frost thunder rage archer demon bones viking captain raven'], fut: ['Будущее', 'roof rider hacker marine mech robot'], pet: ['Звери', 'wolf fox catnaut panda'], tank: ['Танки и небо', 'hatch welder ace'], maple: ['', 'maple'] };
const OLD = 'operator raider counter wolf commando desert sniper medic rebel breacher heavy tanker tankgirl ace trooper stalker cyber hellmarine robot survivor blade frost storm axe elf shadow skeleton knight samurai viking'.split(' ');
// где на картинке герой, в процентах слева: чтобы в высокой карточке он не обрезался
const FX = { ace: 38, archer: 50, bones: 58, breach: 52, captain: 48, catnaut: 56, cliff: 46, deep: 52, demon: 52, dragon: 48, duel: 48, fox: 45, frost: 60, ghost: 46, hacker: 56, hatch: 50, jump: 66, maple: 42, marine: 52, mech: 52, north: 42, panda: 40, rage: 50, raven: 55, rider: 46, robot: 42, roof: 42, thunder: 50, viking: 42, welder: 52, wolf: 60, zone: 60 };
const PERS = { dm: ['Личные', 'chat'], ev: ['События', 'cal'], pics: ['Новые фото', 'pic'], free: ['Кто свободен', 'users'] };
const ICN = ['wave', 'chat', 'game', 'tv', 'music', 'lock', 'cup', 'star', 'flag', 'book', 'users', 'moon'];
const UI0 = { view: 'cards', look: 'ink', acc: null, size: 'm', split: null, art: true, wall: true, nw: null, cw: null, sh: null };
const CN = 12, GP = 10;

export function createView(A) {
  const { S, zv, MOBILE } = A;
  const $ = (q, e = document) => e.querySelector(q), $$ = (q, e = document) => [...e.querySelectorAll(q)];
  const esc = U.esc, B = document.body, R = document.documentElement;
  const clamp = (a, x, b) => Math.max(a, Math.min(b, x));
  const fmt = (s) => (s >= 3600 ? Math.floor(s / 3600) + ':' : '') + String(Math.floor(s / 60) % 60).padStart(s >= 3600 ? 2 : 1, '0') + ':' + String(s % 60).padStart(2, '0');
  const V = { page: null, list: true, dms: false, dq: '', panel: null, grow: null, nochat: false, pop: null, edit: false, draft: null, hk: 'all', devs: null, noanim: false, skip: new Set() };
  const ui = (k) => S.cfg.ui?.[k] ?? UI0[k];
  const setUi = (p) => A.saveCfg({ ui: { ...(S.cfg.ui || {}), ...p } });
  let G = {};

  // ---------- мелочи ----------
  const ico = (n, s = 20) => `<svg style="width:${s / 16}rem;height:${s / 16}rem" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;
  const put = (e, h) => (e._h === h ? false : (e._h = h, e.innerHTML = h, true)); // то же самое не перерисовываем
  const rem = () => parseFloat(getComputedStyle(R).fontSize) || 16;
  const vw = () => innerWidth / rem() * 16, vh = () => innerHeight / rem() * 16;
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const CS = getComputedStyle(R), SPR = () => CS.getPropertyValue('--spring') || 'ease', SOFT = () => CS.getPropertyValue('--soft') || 'ease';
  const LOC = () => globalThis.ZV_LANG?.locale || 'ru-RU';
  const ib = (a, i, t, c = '', x = '') => `<button type="button" class="ib ${c}" data-a="${a}" aria-label="${t}" title="${t}" ${x}>${ico(i)}</button>`;
  const btn = (a, t, c = '', i = '', x = '') => `<button type="button" class="btn ${c}" data-a="${a}" ${x}>${i ? ico(i, 18) : ''}<span>${t}</span></button>`;
  const mi = (a, i, t, r = '', c = '', x = '') => `<button type="button" class="mi ${c}" data-a="${a}" ${x}>${i ? ico(i, 18) : ''}<span>${t}</span>${r ? `<span class="r">${r}</span>` : ''}</button>`;
  const rad = (a, on, t, x = '') => `<button type="button" class="mi" role="radio" aria-checked="${!!on}" data-a="${a}" ${x}><i class="rd"></i><span ${x ? 'data-nt' : ''}>${t}</span></button>`;
  const sg = (a, v, l) => `<div class="sg">${l.map(([k, t]) => `<button type="button" data-a="${a}:${k}" aria-pressed="${String(v) === String(k)}">${t}</button>`).join('')}</div>`;
  const tg = (a, on, t = 'Переключить') => `<button type="button" class="toggle" role="switch" aria-checked="${!!on}" data-a="${a}" aria-label="${t}"></button>`;
  const opt = (t, d, c) => `<div class="opt"><span><b>${t}</b>${d ? `<small>${d}</small>` : ''}</span>${c}</div>`;
  const nt = (t) => `<span data-nt>${esc(t)}</span>`;
  const ppl = (n) => `${n} ${U.plural(n, 'человек', 'человека', 'человек')}`;
  const bars = '<span class="bars"><i></i><i></i><i></i></span>';
  const hash = (s) => { let h = 7; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h; };

  // ---------- люди и их картинки ----------
  const uo = (x) => (typeof x === 'object' ? x : S.users.find((u) => u.id === x) || (S.members || []).find((u) => u.id === x) || (x === S.me?.id ? S.me : null) || { id: x, name: '…', color: '#888' });
  const isMe = (u) => !!u && u.id === S.me?.id;
  function avOf(u) {
    if (isMe(u) && S.me.av) return S.me.av; // ещё не выбирали — показываем героя, которого выдал сервер: его видят и остальные
    return S.users.find((x) => x.id === u.id)?.av ?? (S.members || []).find((x) => x.id === u.id)?.av ?? u.av ?? '';
  }
  // z: '' большая, '-m' средняя, '-s' маленькая
  function picUrl(u, z = '-s') {
    if (!u || u.group) return '';
    if (u.src) return u.src; // человек с другого сервера
    const a = avOf(u);
    if (a === 'p') return S.me.pic || '';
    const h = /^h:([a-z0-9-]+)$/.exec(a);
    if (h) return `hero/${h[1]}${ui('look') === 'pix' ? (z === '-s' ? '-t' : '-q') : z}.webp`;
    const f = /^f:([\w-]+)$/.exec(a);
    return f ? A.fileUrl(f[1]) : '';
  }
  const ini = (u) => (u.group ? `<svg class="ini" viewBox="-8 -8 40 40" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS.users}</svg>` : `<svg class="ini" viewBox="0 0 40 40" aria-hidden="true"><text x="20" y="20.5">${esc(U.initials(u.name || '?'))}</text></svg>`);
  function pic(u, z, sync) { const p = picUrl(u, z); return p ? `<img src="${esc(p)}" alt="" draggable="false" data-ini="${esc(U.initials(u.name || '?'))}"${sync ? ' decoding="sync"' : ''}>` : ini(u); }
  const stOf = (u) => { const l = S.users.find((x) => x.id === u.id); return isMe(u) ? (S.mode || 'on') : l ? l.mode || 'on' : 'off'; };
  const face = (x, f, st, tk) => { const u = uo(x); return `<span class="face" data-nt ${tk ? `data-w="${u.id}"` : ''} style="--c:${esc(u.color || '#888')}${f ? `;--f:${f / 16}rem` : ''}">${pic(u)}${st && !u.group ? `<u class="${stOf(u)}"></u>` : ''}</span>`; };
  const stk = (a, n = 4) => `<span class="stk">${a.slice(0, n).map((w) => face(w)).join('')}</span>`;
  const stN = (a, n) => { n = Math.max(1, n); const c = a.length > n ? n - 1 : a.length; return `<span class="stk">${a.slice(0, c).map((w) => face(w, 0, 0, 1)).join('')}${a.length > c ? `<i class="pnn">+${a.length - c}</i>` : ''}</span>`; };
  // картинка не загрузилась (удалили с сервера, нет связи) — показываем буквы
  document.addEventListener('error', (e) => { const i = e.target; if (i.tagName !== 'IMG' || !i.dataset.ini) return; const t = document.createElement('template'); t.innerHTML = `<svg class="ini" viewBox="0 0 40 40" aria-hidden="true"><text x="20" y="20.5">${esc(i.dataset.ini)}</text></svg>`; i.replaceWith(t.content.firstElementChild); }, true);

  // ---------- комнаты и личные ----------
  const KW = [[/игр|game|дот|dota|кс\b|cs|танк|рейд|raid|катк/i, 'game', 'g-arcade'], [/кино|фильм|сериал|movie|film|watch/i, 'tv', 'kino'], [/муз|music|радио/i, 'music', 'neon'], [/работ|work|учеб|учёб|дел[ао]|проект/i, 'book', 'rassvet'], [/стрим|stream/i, 'video', 'g-neon']];
  const kw = (r) => KW.find(([x]) => x.test(r.name));
  const icoOf = (r) => (r.locked && !r.access ? 'lock' : r.icon || { text: 'lines', forum: 'topics', topic: 'topics' }[r.kind] || (r.tmp && 'clock') || kw(r)?.[1] || (r.locked ? 'lock' : S.rooms[0]?.id === r.id ? 'wave' : ['chat', 'wave', 'star', 'moon'][hash(r.id) % 4]));
  const DEF = ['zakat', 'les', 'kamin', 'sneg', 'zvezdy', 'rassvet', 'g-tavern'];
  // картинка комнаты: какую поставил админ; не ставил — подбираем сами, чтобы главный экран не был пустым
  function bgOf(r) {
    if (!r || !ui('art')) return null;
    if (r.bg) return r.bg.n ? null : r.bg;
    if (r.dm || r.kind) return null; // текстовые без картинки админа спокойные: там читают
    return { p: kw(r)?.[2] || (S.rooms[0]?.id === r.id ? 'gorod' : r.locked ? 'zvezdy' : DEF[S.rooms.indexOf(r) % DEF.length]), d: 30 };
  }
  const bgSrc = (b, z = '') => (b.u ? b.u : b.f ? A.fileUrl(b.f) : /^[a-z0-9-]+$/.test(b.p || '') ? `img/bg/${b.p}${z}.webp` : '');
  const bgHtml = (b, z) => (b.c ? `<i style="background:${esc(b.c)}"></i>` : `<img src="${esc(bgSrc(b, z))}" alt="" draggable="false">`);
  const ins = (id) => S.users.filter((u) => u.voice === id).sort((a, b) => (isMe(a) - isMe(b)) || a.name.localeCompare(b.name, 'ru')).map((u) => u.id);
  const names = (a) => a.map((w) => uo(w).name).join(', ');
  const dms = () => [...S.dms].sort((a, b) => (b.lastTs || 0) - (a.lastTs || 0)).map((d) => A.room(d.id)).filter(Boolean);
  // виды комнат: голосовая (без пометки), текстовая и обсуждения. Голос есть только в первой и в личных
  const T = () => A.talk, vc = (r) => !!r && (r.dm || !r.kind), fo = (r) => r?.kind === 'forum';
  const vR = () => S.rooms.filter(vc), tR = () => S.rooms.filter((r) => !vc(r)), vr0 = () => (S.rooms.find((r) => r.id === S.cfg.lastVoice && vc(r)) || S.rooms.find(vc))?.id;
  const raw = (id) => S.rooms.find((r) => r.id === id) || S.dms.find((d) => d.id === id);
  const unr = (id) => (fo(raw(id)) ? T().unr(id) : S.unread.get(id) || 0), atOf = (id) => S.at.has(id) || (fo(raw(id)) && T().hasAt(id));
  const nbn = (n) => (n > 0 ? `<span class="nb">${n > 99 ? '99+' : n}</span>` : n ? '<span class="nb dot" title="Есть новые сообщения"></span>' : '');
  const atb = '<span class="nb at_" title="Вас упомянули">@</span>', hush = (id) => (fo(raw(id)) ? A.plus.ntf(id) === 'off' : !A.plus.loud(id, S.at.has(id)));
  const nb = (id) => (atOf(id) ? atb : hush(id) ? nbn(unr(id)).replace('class="nb', 'class="nb off') : nbn(unr(id)));
  const sum = (l) => { let n = 0, d = 0; for (const x of l) { if (hush(x.id)) continue; const u = unr(x.id); if (u > 0) n += u; else if (u) d = -1; } return n || d; };
  const secs = (id) => { const t = S.talk?.[id]; if (t != null) return Math.max(0, t + Math.floor((Date.now() - (S.talkAt || 0)) / 1000)); return id === S.voiceRoom ? Math.max(0, Math.floor((Date.now() - (S.callSince || S.joinedAt || Date.now())) / 1000)) : 0; };
  const tm = (id, c = 'num') => `<span class="${c}" data-t="${id}">${fmt(secs(id))}</span>`;
  // последнее сообщение одной строкой
  const KT = { voice: 'Голосовое', photo: 'Фото', video: 'Видео', file: 'Файл', sticker: 'Стикер' };
  const lastOf = (id) => raw(id)?.last || [];
  const bt = (m) => (m.eve ? A.eve.line(m.eve) : m.k === 'poll' ? `📊 ${nt(m.t)}` : m.k && m.k !== 'file' ? KT[m.k] || 'Файл' : m.t ? nt(U.plain(m.t)) : 'Сообщение');
  const lastLine = (id) => { const m = lastOf(id).at(-1); return !m ? '' : (m.eve ? '' : m.a === S.me.id ? 'Вы: ' : raw(id)?.group ? `${nt(m.n)}: ` : '') + bt(m); };
  // вторая строка текстовой комнаты и обсуждений
  const talkLine = (r) => { if (!fo(r)) return lastLine(r.id) || (r.topic ? nt(r.topic) : r.locked && !r.access ? 'По паролю' : 'Пока пусто'); const t = T().newest(r.id); return t ? nt(t.title) : r.locked && !r.access ? 'По паролю' : r.topic ? nt(r.topic) : 'Тем пока нет'; };
  const nTop = (n) => `${n} ${U.plural(n, 'тема', 'темы', 'тем')}`;
  const ago = (ts) => (!ts ? '' : U.dayKey(ts) === U.dayKey(Date.now()) ? U.fmtTime(ts) : U.dayKey(ts) === U.dayKey(Date.now() - 864e5) ? 'вчера' : new Date(ts).toLocaleDateString(LOC(), { day: 'numeric', month: 'short' }));
  const msgLine = (m, f = 22) => `<span class="lm">${face({ id: m.a, name: m.n, color: m.c }, f)}<span class="el">${bt(m)}</span></span>`;
  // чем занят человек
  function line(u) {
    if (isMe(u)) return S.cfg.stext || A.gameAuto() || 'В сети';
    const l = S.users.find((x) => x.id === u.id);
    if (!l) { const m = (S.members || []).find((x) => x.id === u.id); return m?.lastSeen ? U.fmtSeen(m.lastSeen) : 'не в сети'; }
    const st = l.mode === 'dnd' ? 'не беспокоить' : l.mode === 'away' ? 'отошёл(ла)' : '';
    if (l.stext) return st ? `${st} · ${l.stext}` : l.stext;
    if (st) return st;
    if (l.voice) return l.voice.startsWith('dm_') ? 'в личном звонке' : `в комнате «${S.rooms.find((r) => r.id === l.voice)?.name || ''}»`;
    return 'в сети';
  }
  const dmLine = (r) => (r.group ? A.groupSub(r) : S.voiceRoom === r.id ? 'звонок' : S.users.some((u) => u.id === r.with.id && u.voice === r.id) ? 'звонит вам' : line(uo(r.with.id)));

  // ---------- где что помещается: решает само приложение по ширине окна, человек может поправить ----------
  function geom() {
    const w = vw(), h = vh(), nar = w < 700 || (MOBILE && Math.min(w, h) < 600), rail = !nar && w < 980, mini = !MOBILE && w < 480 && h < 420, view = ui('view'), isle_ = view === 'isle';
    if (isle_) V.list = false;
    if (view === 'cards' && nar && V.list && !V.dms && !V.page) V.page = 'home';
    if (view !== 'cards' && V.page === 'home') V.page = null;
    if (V.page !== 'home') V.edit = false;
    const p = A.room(S.sel), id = S.sel, page = V.page, home = page === 'home', ok = !!p && A.canUse(p), foO = !page && ok && fo(p), one = !!p?.dm && !p.group;
    const n = !page && ok ? ins(id) : [], here = !page && !!p && S.voiceRoom === id, live = n.length > 0;
    const scr = here && (!!S.watch || !$('#wt').hidden), cams = here && (!!S.cam || S.users.some((u) => u.voice === id && u.cam)), mode = scr ? 'scr' : cams ? 'cams' : null;
    const dmo = !page && !!p?.dm && !isle_, col = nar || view === 'list' || view === 'lobby' || dmo;
    const wide = w >= 1660 && view !== 'cards' && !isle_, panel = page !== 'events' && !(home && nar) && !V.edit && (V.panel ?? (!page && !foO && !nar && wide)), over = panel && w < 1240;
    const nav = !col ? 0 : rail ? 76 : V.nw || ui('nw') || clamp(276, w * .19, 330), cw = w - nav - (panel && !over ? 288 : 0) - 16;
    const people = vc(p) && !p.dm && !nar && (view === 'cards' || isle_ ? live : view === 'lobby' && !page) && cw >= 820 && h >= 520 && ui('split') !== 'top' && ok;
    const split = ui('split'), call = one && here && mode !== 'scr';
    const big = people || (here && !!(mode || one || S.stageBig || (nar ? V.grow ?? (view === 'lobby' || isle_) : isle_ || (split === 'side' ? cw >= 760 : cw >= 1180))));
    const side = big && !nar && (people || (split ? split === 'side' && cw >= 700 : cw >= (mode || isle_ ? 820 : 1180)));
    const rnd = view === 'cards' && people && !mode && h >= 660 && n.length <= 8, tall = view === 'lobby' && !nar && big && !mode && !one;
    G = { w, h, nar, rail, mini, fo: foO, vc: vc(p), tp: p?.kind === 'topic' ? p : null, panel: !!panel, over, nav, cw, big, side, here, p, id, n, ok, one, home, col, rnd, tall, call, mode, isle: isle_, solo: here && big && (!!S.stageBig || (isle_ && side && V.nochat)), cap: view === 'cards' || isle_, people: view === 'cards' || view === 'lobby', V: view, ts: parseFloat(getComputedStyle(B).getPropertyValue('--ts')) || 1 };
  }
  const chatOn = () => !V.page && !G.fo && !(G.nar && V.list) && !G.mini && !G.solo;

  // ---------- переезд: запомнили, где стояло, перерисовали, доехало пружиной ----------
  function flip(go) {
    if (V.first !== 0 || still.matches || V.noanim || document.hidden) return go();
    const a = new Map(); for (const e of $$('[data-f]')) { const r = e.getBoundingClientRect(); if (r.width) { a.set(e.dataset.f, r); r.hc = e.matches('.hc'); } }
    go();
    const mv = []; for (const e of $$('[data-f]')) { const n = e.getBoundingClientRect(); if (n.width) mv.push([e, a.get(e.dataset.f), n]); }
    const moved = new Set();
    for (const [e, o, n] of mv) {
      let up = e.parentElement, sk = false; while (up) { if (moved.has(up)) { sk = true; break; } up = up.parentElement; } if (sk) continue;
      if (!o) { if (!e.matches('.sheet,.hc,.cur') && !e.closest('.nav,.strip,.hc') && a.size) e.animate([{ opacity: 0, transform: 'scale(.95)' }, {}], { duration: 260, easing: SOFT() }); continue; }
      if (o.hc && e.matches('.hc')) { moved.add(e); slide(e, o); continue; }
      const dx = o.left + o.width / 2 - n.left - n.width / 2, dy = o.top + o.height / 2 - n.top - n.height / 2, k = o.width / n.width;
      if (o.top > innerHeight - 40 || o.bottom < 40 || n.top > innerHeight || n.bottom < 0) continue;
      if (Math.abs(dx) + Math.abs(dy) < 2 && Math.abs(k - 1) < .02) continue;
      moved.add(e); e.animate([{ transform: `translate(${dx}px,${dy}px) scale(${k})` }, {}], { duration: 420, easing: e.dataset.f === 'cur' || e.dataset.f.startsWith('c:') ? SOFT() : SPR() });
    }
  }
  function slide(e, o) { const n = e.getBoundingClientRect(), dx = o.left - n.left, dy = o.top - n.top; if (Math.abs(dx) + Math.abs(dy) + Math.abs(o.width - n.width) + Math.abs(o.height - n.height) < 2) return; e.animate([{ transform: `translate(${dx}px,${dy}px)`, width: o.width + 'px', height: o.height + 'px' }, { transform: 'none', width: n.width + 'px', height: n.height + 'px' }], { duration: 380, easing: SOFT() }); }

  // ---------- верх: у каждого вида свой ----------
  // Какой сервер открыт: одна кнопка с названием, остальные серверы — в раскрывающемся списке. Число — непрочитанное на остальных
  function srvBtn() {
    const l = A.srvAll(), x = l.find((y) => y.cur); if (!x) return '<span></span>';
    // логотип слева от сервера: целиком, где есть место, в узком окне один знак; на телефоне его нет
    const lg = G.nar ? '' : `<span class="lg_${G.w < 1100 ? ' m' : ''}" role="img" aria-label="Rumpus"></span>`;
    return `<div class="srvs">${lg}<button type="button" class="srvb" id="srv-pick" data-a="srv" aria-haspopup="menu" title="Вы на этом сервере. Нажмите: сменить сервер, пригласить людей, добавить ещё один" aria-label="Сервер «${esc(x.name)}». Открыть список серверов">${x.ic}<span class="tx"><small class="el">${x.rep ? '<span class="dot warn"></span>Запасной сервер' : x.cls === 'ok' ? 'Сервер' : `<span class="dot ${x.cls}"></span>${esc(x.txt)}`}</small><b class="el" data-nt>${esc(x.name)}</b></span>${nbn(l.reduce((a, y) => a + (y.cur ? 0 : y.n), 0))}${ico('down', 16)}</button></div>`;
  }
  // в «Обычном» и «Лобби» место слева ограничено: если название сервера не помещается, от логотипа остаётся знак
  let lgK = '';
  function lgFit() {
    const l = $('#tp .lg_'), b = $('#tp .srvb b'); if (!l || !b || G.w < 1100) { lgK = ''; return; }
    const k = [G.w, G.V, b.textContent, document.body.dataset.look, G.ts].join('|'); if (k === lgK) return; lgK = k;
    l.classList.remove('m'); const w = b.clientWidth; if (b.scrollWidth <= w) return;
    l.classList.add('m'); if (b.clientWidth === w) l.classList.remove('m'); // название и так упёрлось в свой предел
  }
  const srvPre = () => { const l = G.nar ? A.srvAll() : []; return l.length > 1 ? `${nt(l.find((x) => x.cur)?.name || '')} · ` : ''; };
  const find = (c = '') => `<button type="button" class="find ${c}" data-a="find" aria-label="Найти" title="Найти или перейти, Ctrl K">${ico('search', 17)}<span>Найти или перейти</span><kbd data-nt>Ctrl K</kbd></button>`;
  function top_() {
    const e = $('#tp'), tb = (a, on, t, x = '') => `<button type="button" class="tb" data-a="${a}" aria-current="${!!on}">${on ? '<i class="cur" data-f="tb"></i>' : ''}${t}${x}</button>`;
    const dmOn = !V.page && !!G.p?.dm, un = nbn(sum(S.dms)), ev = () => tb('events', V.page === 'events', `${ico('cal', 17)}<b>События</b>`), dm = () => tb('dms', dmOn, `${ico('chat', 17)}<b>Личные</b>`, un);
    if (G.isle) return put(e, G.nar ? `${isle()}${V.page ? '' : hdBtns(1)}` : `${srvBtn()}<span class="ism">${G.w < 1180 ? '' : ib('step:-1', 'back', 'Предыдущая комната', 'sm')}${isle()}${G.w < 1180 ? '' : ib('step:1', 'next', 'Следующая комната', 'sm')}</span><span class="rt">${V.page ? '' : hdBtns(G.w < 1180)}</span>`);
    if (G.nar || G.V === 'list' || G.V === 'lobby') return put(e, srvBtn() + find());
    if (G.V === 'tabs') return put(e, `${srvBtn()}<nav class="tbs">${[vR(), tR()].filter((l) => l.length).map((l) => l.map((r) => { const n = ins(r.id); return tb('open:' + r.id, !V.page && (S.sel === r.id || G.tp?.up.id === r.id), `${ico(icoOf(r), 17)}<b data-nt>${esc(r.name)}</b>`, n.length ? `<span class="ct" title="${esc(names(n))}">${n.length}</span>` : nb(r.id)); }).join('')).join('<i class="tsp"></i>')}${ib('newroom', 'plus', 'Новая комната', 'sm')}</nav><nav class="tbs r">${dm()}${ev()}${find('sq')}</nav>`);
    return put(e, `${srvBtn()}<nav class="pills">${tb('home', G.home || (!V.page && !dmOn), `${ico('home', 17)}<b>Комнаты</b>`)}${dm()}${ev()}</nav><span class="rt">${find('sq')}</span>`);
  }

  // ---------- слева: комнаты, события, личные ----------
  const cur = (on) => (on ? '<i class="cur" data-f="cur"></i>' : ''), bdg = (id) => { const b = nb(id); return b ? `<span class="bdg">${b}</span>` : ''; };
  const evs = () => (S.events || []).filter((e) => e.ts > Date.now() - 3 * 3600e3);
  const dt = (e) => { const d = new Date(e.ts); return `<span class="dt" data-nt>${d.getDate()}<small>${d.toLocaleDateString(LOC(), { month: 'short' }).replace('.', '').slice(0, 3)}</small></span>`; };
  const when = (e) => (e.ts <= Date.now() ? 'идёт сейчас' : A.fmtWhen(e.ts)), again = (e) => (e.rep ? `<span class="rep">${ico('repeat', 13)}${A.REP[e.rep]}</span>` : '');
  function roomRow(r) {
    const n = ins(r.id), on = !V.page && (S.sel === r.id || G.tp?.up.id === r.id), me = S.voiceRoom === r.id, last = lastLine(r.id), v = vc(r);
    return `<div class="rw${n.length ? ' live' : ''}" role="button" tabindex="0" data-a="open:${r.id}" data-room="${r.id}" aria-current="${on}" title="${G.rail ? esc(r.name) : ''}">${cur(on)}<span class="ic">${ico(icoOf(r))}</span>${G.rail && n.length ? `<span class="bdg"><span class="nb go">${n.length}</span></span>` : ''}<span class="tx"><span class="l1"><b data-nt>${esc(r.name)}</b>${n.length ? tm(r.id, 'tm') : ''}${n.length && !unr(r.id) ? '' : bdg(r.id)}</span><span class="l2"><span class="el">${n.length ? n.map((w) => `<span class="wh" data-w="${w}" data-nt>${esc(uo(w).name)}</span>`).join(', ') : !v ? talkLine(r) : last || (r.topic ? nt(r.topic) : r.locked && !r.access ? 'По паролю' : 'Никого нет')}</span></span></span>${!v || me || (on && !G.nar) ? '' : `<button type="button" class="btn sm ${n.length ? 'go in' : 'hv'}" data-a="join:${r.id}">Зайти</button>`}</div>`;
  }
  const dmRow = (r, f = 36) => { const on = !V.page && S.sel === r.id; return `<button type="button" class="rw" data-a="open:${r.id}" data-dmr="${r.id}" aria-current="${on}" title="${G.rail ? esc(r.name) : ''}">${cur(on)}${face(r.group ? r.with : r.with.id, f, 1)}<span class="tx"><span class="l1"><b data-nt>${esc(r.name)}</b><time>${ago(r.lastTs)}</time></span><span class="l2"><span class="el">${lastLine(r.id) || esc(dmLine(r))}</span></span></span>${bdg(r.id)}</button>`; };
  function nav() {
    const only = G.nar ? V.dms : G.V === 'tabs' || G.V === 'cards', all = dms(), q = only && !G.rail && all.length > 7, f = q ? V.dq.toLowerCase() : '', l = all.filter((r) => !f || r.name.toLowerCase().includes(f)), e = evs()[0], on = V.page === 'events';
    const cats = ['']; for (const r of S.rooms) if (r.cat && !cats.includes(r.cat)) cats.push(r.cat);
    // без категории: сначала голосовые, под ними текстовые. В категориях порядок такой, какой сделал админ
    const rl = cats.map((c) => { const x = S.rooms.filter((r) => (r.cat || '') === c); if (!x.length) return ''; if (c) return `<div class="cat" data-nt>${esc(c)}</div>` + x.map(roomRow).join(''); const a = x.filter(vc), b = x.filter((r) => !vc(r)); return a.map(roomRow).join('') + (b.length ? (a.length ? '<div class="cat">Переписка</div>' : '') + b.map(roomRow).join('') : ''); }).join('');
    const ev = `<h6><span>События</span>${ib('newev', 'plus', 'Новое событие', 'sm')}</h6>${e ? `<button type="button" class="rw" data-a="events" aria-current="${on}" title="События">${cur(on)}${dt(e)}<span class="tx"><span class="l1"><b class="el" data-nt>${esc(e.title)}</b></span><span class="l2"><span class="el">${when(e)}</span></span></span></button>` : ''}`;
    put($('#navq'), q ? `<label class="fld">${ico('search', 16)}<input id="dq" placeholder="Имя" autocomplete="off" aria-label="Найти человека"></label>` : ''); if (!q) V.dq = '';
    // на телефоне под чатами остальные люди сервера: кому ещё не писали
    const rest = !G.nar || !only ? [] : [...S.users, ...(S.members || []).filter((m) => !S.users.some((u) => u.id === m.id))].filter((u) => !isMe(u) && !all.some((r) => r.with.id === u.id) && (!f || u.name.toLowerCase().includes(f)));
    // личные всегда последние: список людей растёт, а комнаты и события остаются на виду
    put($('#navl'), `${only ? '' : `<h6><span>Комнаты</span>${ib('newroom', 'plus', 'Новая комната', 'sm')}</h6>${rl}${ev}`}${G.nar && !only ? '' : `<h6><span>Личные</span>${ib('newdm', 'plus', 'Написать человеку или создать группу', 'sm')}</h6>${l.map((r) => dmRow(r)).join('') || `<p class="sys">${f ? 'Никого не нашлось' : 'Здесь будут личные чаты и группы'}</p>`}`}${rest.length ? `<h6><span>На сервере</span></h6>${rest.map((u) => `<button type="button" class="rw" data-a="dm:${u.id}">${face(u, 36, 1)}<span class="tx"><b class="el" data-nt>${esc(u.name)}</b><span class="l2"><span class="el">${esc(line(u))}</span></span></span></button>`).join('')}` : ''}`);
  }

  // ---------- разговор: полоска или крупные плитки ----------
  const alertOf = (u) => { if (u.problem) return A.PROBLEM_TEXT[u.problem]; if (!G.here || isMe(u)) return ''; const [q, c] = A.peerLine(u); return c || q === 'подключение…' ? q : ''; };
  const chipSt = (u) => alertOf(u) || (u.screen ? 'показывает экран' : isMe(u) ? (S.deaf ? 'звук выключен' : S.muted ? 'микрофон выключен' : 'в разговоре') : A.voice.userVol[u.id]?.mute ? 'вы не слышите' : u.deaf ? 'звук выключен' : u.muted ? 'микрофон выключен' : u.stext || 'в разговоре');
  const onAir = (u) => (u.screen ? `<span class="oa" title="Показывает экран">${ico('screen', 12)}</span>` : u.mom ? `<span class="oa mo" title="Может отправить в чат последнюю минуту разговора">${ico('clock', 12)}</span>` : '');
  const mx = (u, s = 16) => { const m = isMe(u) ? { muted: S.muted, deaf: S.deaf } : u; return m.deaf ? `<span class="mx" title="Звук выключен">${ico('headOff', s)}</span>` : m.muted || u.smuted ? `<span class="mx" title="${u.smuted ? 'Заглушён модератором' : 'Микрофон выключен'}">${ico('micOff', s)}</span>` : ''; };
  // под именем: волны, когда человек может говорить, и статус, если он есть
  const chipSub = (u) => { const t = chipSt(u), me = isMe(u), off = alertOf(u) || (me ? S.muted || S.deaf : u.muted || u.deaf || A.voice.userVol[u.id]?.mute); return off ? `<span class="el">${esc(t)}</span>` : `${bars}${t === 'в разговоре' ? '' : `<span class="el">${esc(t)}</span>`}`; };
  const chip = (id) => { const u = uo(id); return `<button type="button" class="chip${u.problem ? ' prb' : ''}" data-w="${id}" data-uid="${id}" data-k="${id}" data-a="who:${id}">${face(u, 40).replace('class="face"', `class="face" data-f="p:${id}"`)}<span><b data-nt>${esc(u.name)}</b><small>${chipSub(u)}</small></span>${onAir(u)}${mx(u)}</button>`; };
  const seat = (id) => { const u = uo(id); return `<button type="button" class="seat${u.problem ? ' prb' : ''}" data-w="${id}" data-uid="${id}" data-k="${id}" data-a="who:${id}"><span class="face" data-f="p:${id}" style="--c:${esc(u.color)}" data-nt>${pic(u, '-m', 1)}${onAir(u)}${mx(u, 15).replace('class="mx"', 'class="mu"')}</span><b data-nt>${esc(u.name)}</b><small>${chipSub(u)}</small></button>`; };
  const fx = (u) => { const m = /^h:n-(.+)$/.exec(avOf(u)); return m ? FX[m[1]] || 50 : 50; };
  function badges(u) {
    const v = A.voice.userVol[u.id], l = [];
    if (u.screen) l.push(`<span class="vb live">${ico('screen', 13)}В эфире</span>`);
    if (u.mom) l.push(`<span class="vb mo" title="Может отправить в чат последнюю минуту разговора">${ico('clock', 13)}</span>`);
    if (u.rec) l.push(`<span class="vb rec">${ico('rec', 11)}запись</span>`);
    if (S.whispers?.has(u.id)) l.push(`<span class="vb">${ico('ear', 13)}шепчет вам</span>`);
    if (S.whisper === u.id) l.push(`<span class="vb">${ico('ear', 13)}вы шепчете</span>`);
    if (v?.mute) l.push('<span class="vb">заглушён</span>'); else if (v?.vol != null && v.vol !== 1) l.push(`<span class="vb" data-nt>${Math.round(v.vol * 100)}%</span>`);
    if (u.smuted) l.push(`<span class="vb">${ico('micOff', 13)}заглушён модератором</span>`);
    const a = alertOf(u); if (a) l.push(`<span class="vb wrn">${ico('warn', 13)}${esc(a)}</span>`);
    return l.length ? `<span class="vbs">${l.join('')}</span>` : '';
  }
  function tile(id) {
    const u = uo(id), me = isMe(u), cam = G.here && u.cam && (me ? !!S.cam : true), any = G.mode === 'cams' || (G.mode === 'scr' && G.anyCam);
    return `<div class="tile${cam ? ' has-cam' : ''}${me ? '' : ' other'}${u.problem ? ' prb' : ''}${S.focusCam === id ? ' focused' : ''}" role="button" tabindex="0" data-w="${id}" data-uid="${id}" data-k="${id}" data-f="p:${id}" data-a="who:${id}" style="--c:${esc(u.color)};--fx:${fx(u)}%"${any ? ` draggable="true" data-drag="${id}"` : ''}>${cam ? `<div class="tile-cam" data-cam="${id}"></div>` : `<span class="tp_" data-nt>${pic(u, '', 1)}</span>`}${badges(u)}${cam ? `<span class="cam-btns"><button type="button" class="cam-fs" data-focus="${id}" title="${S.focusCam === id ? 'Вернуть всех' : 'Крупно'}">${ico(S.focusCam === id ? 'users' : 'eye', 15)}</button><button type="button" class="cam-fs" data-camfs="${id}" title="Во весь экран">${ico('max', 15)}</button></span>` : ''}<span class="nm">${bars}<span class="el" data-nt>${esc(u.name)}</span>${A.roleTag(u.role)}${mx(u, 15)}</span>${u.screen && !me ? (G.here ? `<button type="button" class="btn sm watch${S.watch === id ? ' on' : ' pri'}" data-watch="${id}">${ico('eye', 15)}<span>${S.watch === id ? 'Смотрите' : 'Смотреть'}</span></button>` : '') : ''}${any ? `<span class="tile-rs" data-rs="${id}" title="Потяните, чтобы изменить размер"></span>` : ''}</div>`;
  }
  function sync(box, list) { // плитки не пересоздаются, меняется только то, что изменилось
    const old = new Map([...box.children].map((e) => [e.dataset.k, e])); let i = 0;
    for (const [k, h] of list) { let e = old.get(k); old.delete(k); if (!e || e._h !== h) { const t = document.createElement('template'); t.innerHTML = h; const n = t.content.firstElementChild; n._h = h; if (e) e.replaceWith(n); e = n; } if (box.children[i] !== e) box.insertBefore(e, box.children[i] || null); i++; }
    for (const e of old.values()) e.remove();
  }
  // собеседники строкой: сколько бы их ни было, видно всех
  function strip(n, id) {
    const jb = G.here || G.nar || !S.voiceRoom || !G.ok ? '' : btn('join:' + id, S.voiceRoom ? 'Перейти сюда' : 'Зайти', 'go jn', 'phone');
    if (!G.nar) { const free = G.cw - 40 - (jb ? 130 : 0), sm = n.length * 150 > free, m = Math.max(1, Math.floor(free / 124)) * 2, a = sm && n.length > m ? n.slice(0, m - 1) : n; return `<div class="strip${sm ? ' sm' : ''}">${a.map(chip).join('')}${a.length < n.length ? `<button type="button" class="chip" data-a="panel">Ещё ${n.length - a.length}</button>` : ''}${jb}</div>`; }
    const w = G.w - 24, lo = G.h < 520, l = n.length, m = lo ? Math.floor(w / 42) : 21, a = l > m ? n.slice(0, m - 1) : n, q = a.length + (l > m ? 1 : 0), c = lo ? q : q <= 5 ? q : q <= 14 ? Math.ceil(q / 2) : 7, cw = Math.min(92, (w - 6 * (c - 1)) / c), f = lo ? 32 : Math.min(56, cw - 10);
    return `<div class="strip gr${lo ? ' lo' : ''}" style="--c:${c};--cc:${(cw / 16).toFixed(3)}rem;--fs:${(f / 16).toFixed(3)}rem">${a.map(chip).join('')}${l > m ? `<span class="chip" data-nt>+${l - m + 1}</span>` : ''}</div>`;
  }
  function stage() {
    const t = $('#talk'), st = $('#stage'), r = G.p, id = G.id, n = G.n, show = !!r && G.ok && (n.length > 0 || G.tall);
    G.anyCam = G.here && (!!S.cam || n.some((w) => uo(w).cam));
    t.className = 'talk' + (G.big ? ' big' : '') + (G.mode === 'scr' ? ' scr' : '') + (G.call ? ' oncall' : ''); t.hidden = !show && G.mode !== 'scr'; st.hidden = !show;
    $('#body').className = 'body ' + (G.side ? 'side' : 'top') + (G.solo ? ' solo' : '');
    $('#talk > .grip').hidden = !G.big || G.side || G.solo;
    B.classList.toggle('stage-big', G.solo && !!S.stageBig);
    if (S.focusCam && !n.some((w) => w === S.focusCam && uo(w).cam)) S.focusCam = null;
    if (G.call) { st._c = 1; A.renderCall(st, r, n.map(uo)); return; }
    if (st._c) { st._c = 0; st._h = null; st.innerHTML = ''; st._ch = null; } st.className = 'stage';
    if (!show) { put(st, ''); A.placeCams(st); return; }
    if (G.big) {
      let box = $('.tiles', st); if (!box) { st._h = null; st.innerHTML = '<div class="tiles"></div>'; box = $('.tiles', st); }
      box.className = 'tiles' + (G.rnd ? ' rnd' : G.tall ? ' tall' : '') + (G.anyCam ? ' flow' : '');
      const list = [...n];
      if (G.anyCam) { const ord = (S.tileOrder = S.tileOrder || []); for (const w of list) if (!ord.includes(w)) ord.push(w); list.sort((a, b) => (a === S.focusCam ? -1 : b === S.focusCam ? 1 : 0) || ord.indexOf(a) - ord.indexOf(b)); }
      if (!G.rnd) for (const e of $$('.seat, .mid', box)) e.remove(); else for (const e of $$('.tile', box)) e.remove();
      const lk = r.locked && !r.access, inv = G.here && !G.one && n.length < 4 && !G.mode && !G.nar && A.canInvite();
      sync(box, G.rnd ? [...list.map((w) => [w, seat(w)]), ['mid', `<div class="mid" data-k="mid"><b class="num" data-t="${id}">${fmt(secs(id))}</b><small data-talk></small>${G.here ? (A.canInvite() ? btn('invite', 'Позвать', 'sm', 'plus') : '') : btn('join:' + id, S.voiceRoom ? 'Перейти сюда' : 'Зайти', 'go', 'phone')}</div>`]]
        : [...list.map((w) => [w, tile(w)]), ...((G.tall || G.cap) && !G.here && !G.nar ? [['+me', `<button type="button" class="tile add" data-k="+me" data-a="join:${id}">${ico(lk ? 'lock' : 'phone', 26)}<span>${lk ? 'По паролю' : 'Ваше место'}</span></button>`]] : inv ? [['+', `<button type="button" class="tile add" data-k="+" data-a="invite">${ico('plus', 24)}<span>Позвать</span></button>`]] : [])]);
    } else put(st, n.length ? strip(n, id) : '');
    A.placeCams(st);
  }
  function grid_(n, w, h, g, lo, hi, m) { let o = [0, 0, 0, 1]; for (let c = 1; c <= n; c++) { const r = Math.ceil(n / c); let a = (w - g * (c - 1)) / c, b = (h - g * (r - 1)) / r; if (a <= 0 || b <= 0) continue; if (a / b > hi) a = b * hi; else if (a / b < lo) b = a / lo; if (b > m) { a *= m / b; b = m; } if (a > 0 && b > 0 && a * b > o[0] * 1.001) o = [a * b, a, b, c]; } return o; }
  // камеры разной формы: общая высота подбирается так, чтобы поместились все; у каждого свой размер, если потянули за уголок
  function flow(b, w, h, g) {
    const it = [...b.children].map((e) => { const cam = e.classList.contains('has-cam'), k = S.focusCam && e.dataset.k === S.focusCam ? 2.4 : S.tileK?.[e.dataset.k] || 1; return [e, cam ? S.camAr?.[e.dataset.k] || 16 / 9 : 1.1, k]; });
    const run = (H, set) => { let x = 0, rh = 0, y = 0; for (const [e, ar, k] of it) { let th = H * k, tw = th * ar; if (tw > w) { th *= w / tw; tw = w; } if (th > h) { tw *= h / th; th = h; } if (x && x + g + tw > w + .5) { y += rh + g; x = 0; rh = 0; } x += (x ? g : 0) + tw; rh = Math.max(rh, th); if (set) { e.style.width = Math.floor(tw - .5) + 'px'; e.style.height = Math.floor(th) + 'px'; } } return y + rh; };
    let lo = 24, hi = h; if (run(hi) > h) for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (run(m) > h) hi = m; else lo = m; } else lo = hi; run(lo, 1);
    const px = rem() / 16; let mn = 1e4; for (const e of b.children) { const w_ = e.offsetWidth; mn = Math.min(mn, w_); e.classList.toggle('nw_', w_ < 124 * px); } b.classList.toggle('sm', mn < 200 * px); b.classList.remove('xs');
  }
  function fit() { // самый крупный размер плиток, при котором все помещаются
    const b = $('#stage .tiles'); if (!b || !G.big) return; const px = rem() / 16, g = 8 * px, cam = G.anyCam, scr = G.mode === 'scr', n = b.children.length;
    if (scr) { const t = $('#talk'), H_ = clamp(72 * px, t.clientHeight * .13, 128 * px); b.style.height = Math.round(n * (H_ * 1.33 + g) > b.clientWidth * 1.25 ? Math.min(H_ * 1.7, t.clientHeight * .34) : H_) + 'px'; } else b.style.height = '';
    const w = b.clientWidth, h = b.clientHeight; if (!w || !h) return;
    if (G.rnd) { const a = $$('.seat', b), n_ = a.length, sz = clamp(64 * px, Math.min(w, h) * (n_ > 5 ? .17 : .22), 200 * px), lab = 46 * px, ry = Math.max(0, (h - sz - lab) / 2 - 12 * px), rx = Math.min(w / 2 - sz * .62, Math.max(ry * 1.25, sz * 1.3)), s0 = n_ === 2 ? 180 : -90; b.style.setProperty('--sz', Math.floor(sz) + 'px'); const md = $('.mid', b); if (n_ === 1 && md) { const s_ = a[0].offsetHeight || sz + lab, m_ = md.offsetHeight, t_ = Math.max(8 * px, (h - s_ - m_ - 18 * px) / 2); a[0].style.left = Math.round(w / 2) + 'px'; a[0].style.top = Math.round(t_ + s_ / 2) + 'px'; md.style.top = Math.round(t_ + s_ + 18 * px + m_ / 2) + 'px'; return; } if (md) md.style.top = ''; a.forEach((e, i) => { const t = (s0 + i * 360 / n_) * Math.PI / 180; e.style.left = Math.round(w / 2 + rx * Math.cos(t)) + 'px'; e.style.top = Math.round(h / 2 + (n_ === 1 ? -ry * .8 : ry * Math.sin(t))) + 'px'; }); return; }
    if (cam) return flow(b, w, h, g);
    for (const e of b.children) if (e.style.width) { e.style.width = ''; e.style.height = ''; }
    const o = grid_(n, w, h, g, G.tall ? .56 : scr ? .8 : 1, G.tall ? .74 : scr ? 4 / 3 : G.isle ? 1.4 : 1.25, (G.isle ? 900 : G.tall ? 760 : 540) * px);
    b.style.setProperty('--tw', Math.floor(o[1] - 1) + 'px'); b.style.setProperty('--th', Math.floor(o[2] - 1) + 'px'); b.classList.toggle('xs', o[1] < 112 * px); b.classList.toggle('sm', o[1] < 200 * px);
  }

  // ---------- шапка разговора ----------
  function hdBtns(few) {
    const r = G.p; if (!r) return ''; if (G.tp || G.fo) return `${G.isle && G.tp ? (few ? ib('open:' + r.up.id, 'back', 'Все темы') : btn('open:' + r.up.id, 'Все темы', '', 'back')) : ''}${!G.fo ? '' : G.nar ? ib('newtopic:' + r.id, 'plus', 'Новая тема', 'gq') : btn('newtopic:' + r.id, 'Новая тема', 'pri', 'plus')}${!G.ok || few || G.nar ? '' : ib('search', 'search', 'Поиск по сообщениям')}${few && G.isle ? '' : ib('panel', 'users', 'Кто в сети', '', `aria-pressed="${G.panel}"`)}${ib('pop:room', 'more', 'Ещё', '', 'id="h-more"')}`; const id = r.id, here = G.here, dm = r.dm, off = dm && !r.online && !G.n.length, j = S.joining;
    // на телефоне нижней полосы вне разговора нет, поэтому войти в комнату можно прямо из шапки, даже если в ней пусто
    const call = here || j || !G.vc ? '' : !dm ? (!G.nar || !G.ok ? '' : G.isle ? ib('join:' + id, 'phone', 'Зайти', 'gi', 'id="h-call"') : btn('join:' + id, 'Зайти', 'go cl', 'phone', 'id="h-call"')) : r.group ? btn('join:' + id, G.n.length ? 'Присоединиться' : 'Позвонить всем', 'go cl', 'phone', `id="h-call"${off ? ' disabled title="Никого нет в сети"' : ''}`) : btn('join:' + id, 'Позвонить', 'go cl', 'phone', `id="h-call"${off ? ' disabled title="Собеседник не в сети"' : ''}`);
    const vid = !call || !dm || (few && G.isle) ? '' : btn('joinv:' + id, 'Видео', 'cl', 'video', `id="h-vcall"${off ? ' disabled' : ''}`);
    const lk = !dm && !G.ok ? btn('open:' + id, G.nar ? 'Пароль' : 'Ввести пароль', 'pri', 'unlock', 'id="h-unlock"') : '';
    return `${call}${vid}${lk}${G.nar && here && !G.isle && !G.one && !G.mode ? ib('grow', 'grid', G.big ? 'Собеседники одной строкой' : 'Собеседники крупно', '', `aria-pressed="${G.big}"`) : ''}${G.isle && G.side && !S.stageBig ? ib('nochat', 'chat', G.solo ? 'Показать чат' : 'Убрать чат', '', `aria-pressed="${!G.solo}"`) : G.n.length && !G.nar && !G.isle && !S.stageBig && G.cw >= 820 && (here || G.people) ? ib('split', 'side', G.side ? 'Чат под разговором' : 'Чат сбоку от разговора', '', `aria-pressed="${G.side}"`) : ''}${here && G.big ? ib('big', S.stageBig ? 'mini' : 'max', S.stageBig ? 'Показать чат' : 'Развернуть на всё окно', '', `aria-pressed="${!!S.stageBig}"`) : ''}${!G.ok || few || G.nar ? '' : ib('search', 'search', 'Поиск по сообщениям')}${G.one && !G.nar && !few ? ib('fav', 'star', A.isFav(r.with.id) ? 'Убрать из избранного' : 'В избранное — будет сверху в списке людей', A.isFav(r.with.id) ? 'fav on' : 'fav') : ''}${few && G.isle ? '' : ib('panel', G.one && !G.nar ? 'pic' : 'users', G.one && !G.nar ? 'Сведения о человеке' : 'Кто в сети', '', `aria-pressed="${G.panel}"`)}${ib('pop:room', 'more', 'Ещё', '', 'id="h-more"')}`;
  }
  function head() {
    const h = $('#chead'), r = G.p;
    if (V.page === 'events') return put(h, `${ib('close', 'back', 'Назад', 'back')}<div class="t"><h2>События</h2><small>За 15 минут всем придёт напоминание</small></div>${!A.plus.srv() ? '' : G.nar ? ib('gather', 'gamepad', 'Собрать в игру') : btn('gather', 'Собрать в игру', '', 'gamepad')}${G.nar && A.plus.srv() ? ib('newev', 'plus', 'Новое событие') : btn('newev', 'Новое событие', 'pri', 'plus')}`);
    if (V.page || !r || G.isle) return put(h, '');
    const partner = G.one && G.n.some((w) => w === r.with.id);
    const sub = G.one ? (G.here ? (partner ? `Разговор идёт ${tm(r.id)}` : 'Звоним…') : esc(dmLine(r))) : r.group ? esc(A.groupSub(r)) : !G.ok ? (r.banned ? 'Доступ закрыт' : 'Комната с паролем') : G.here ? '<span data-talk></span>' : G.n.length ? `${ppl(G.n.length)} в разговоре` : G.tp ? `${nt(r.up.name)}, ${r.tp.closed ? 'тема закрыта' : `начал(а) ${nt(r.tp.by.name)}`}` : r.topic ? nt(r.topic) : r.tmp ? 'Временная: исчезнет, когда все выйдут' : G.fo ? (T().total(r) ? nTop(T().total(r)) : 'Обсуждения') : r.kind ? 'Текстовая комната' : 'Голос и чат';
    put(h, `${G.tp ? ib('open:' + r.up.id, 'back', 'Все темы', 'back tpb') : ib('back', 'back', G.V === 'cards' ? 'Все комнаты' : 'Назад', 'back')}${r.dm ? (r.group ? face(r.with, 38) : `<span role="button" tabindex="0" aria-label="${esc(r.name)}" data-a="who:${r.with.id}">${face(r.with.id, 38, 1)}</span>`) : ''}<div class="t"${r.topic ? ` title="${esc(r.topic)}"` : ''}><h2 data-nt>${esc(r.name)}</h2><small>${r.dm ? '' : srvPre()}${sub}</small></div>${hdBtns()}`);
  }
  function wall() {
    const r = G.p, l = ui('look'), art = LOOKS.findIndex((x) => x[0] === l) >= CALM && ui('wall'); let b = bgOf(r), d = b?.d ?? 60;
    if (b && !r.dm) d = clamp(72, 74 + d * .22, 95); // под чатом комната всегда приглушена, чтобы легко читалось
    if (!b && art) { b = { p: 'g-' + (l === 'raid' ? 'arena' : l) }; d = 90; }
    put($('#wl'), !b || G.isle && !G.side ? '' : `<div class="wall" style="--d:${d / 100}">${bgHtml(b, b.p ? '-s' : '')}</div>`);
    const p = G.ok ? A.chat(G.id).list.filter((m) => m.pin).at(-1) : null;
    put($('#pinl'), p ? `<button type="button" class="pinl" data-a="pin:${p.id}" title="Закреплённое сообщение">${ico('pin', 16)}<span class="el">${p.text ? nt(U.plain(p.text)) : p.poll ? nt(p.poll.q) : p.voice ? 'Голосовое сообщение' : 'Файл'}</span></button>` : '');
  }

  // ---------- справа: люди или сведения о человеке ----------
  function panel() {
    const e = $('#people'), was = e.hidden; e.hidden = !G.panel; e.classList.toggle('over', G.over); if (!G.panel) return;
    const one = G.one && !V.page && !G.nar, r = G.p; $('#pf').hidden = !one; $('#people .p-search').hidden = one; $('#people-list').hidden = one;
    if (!one) { if (was) A.renderPeople(); return; }
    const u = uo(r.with.id), ph = A.chat(r.id).list.flatMap((m) => m.files || []).filter((f) => !f.expired && U.fileKind(f.mime, f.name) === 'image').slice(-9).reverse(), on = !!S.users.find((x) => x.id === u.id);
    put($('#pf'), `<div class="pf"><span class="pic" style="--c:${esc(u.color)};--fx:${fx(u)}%" data-nt>${pic(u, '')}</span><div><h2 data-nt>${esc(u.name)}</h2><small>${esc(line(u))}</small></div>${G.here || !on ? '' : btn('join:' + r.id, 'Позвонить', 'go wide', 'phone')}${btn('fav', A.isFav(u.id) ? 'Убрать из избранного' : 'В избранное', 'wide', 'star')}${btn('group:' + u.id, 'Позвать ещё людей', 'wide', 'userPlus')}</div>${ph.length ? `<h6>Фото из переписки</h6><div class="g3">${ph.map((f) => `<button type="button" data-a="img:${f.id}" data-name="${esc(f.name)}"><img src="${esc(A.fileUrl(f.id))}" alt="" loading="lazy"></button>`).join('')}</div>` : ''}`);
  }

  // ---------- нижняя полоса ----------
  const cb = (id, a, i, t, c = '', ar = '', tt = t, x = '') => `<div class="cb ${c}"><button type="button"${id ? ` id="${id}"` : ''}${a ? ` data-a="${a}"` : ''} title="${tt}" aria-label="${t}" ${x}><span class="i">${ico(i)}</span><span>${t}</span></button>${ar ? `<button type="button" class="ar" data-a="pop:${ar}" aria-label="${t}: выбрать" title="Выбрать устройство">${ico('up', 12)}</button>` : ''}</div>`;
  function meLine() {
    const k = (S.cfg.keys || {}).ptt;
    if (S.deaf) return ['Звук выкл.', 'r']; if (S.muted) return ['Микрофон выкл.', 'r'];
    if (S.quiet) return [`Все тише на ${A.quietPct()}%`, 'w'];
    if (S.voiceRoom && A.mic.problem) return [A.PROBLEM_TEXT[A.mic.problem], 'w'];
    if (S.cfg.audio.mode === 'ptt' && S.voiceRoom) return [k ? `Нажми и говори: ${k.name}` : 'Назначьте клавишу в настройках', k ? '' : 'w'];
    return [S.mode === 'dnd' ? 'Не беспокоить' : S.mode === 'away' ? 'Отошёл(ла)' : S.cfg.stext || A.gameAuto() || 'В сети', ''];
  }
  // состояние связи: пусто, пока всё хорошо
  function link() {
    const v = A.voice, ps = [...v.peers.values()], ok = ps.filter((p) => p.state === 'connected').length;
    if (S.joining || (ps.length && !ok && !v.netProblem())) return 'Подключение…';
    if (v.netProblem()) return 'Нет связи с участниками';
    if (A.net.state !== 'online' && ok) return 'Связь с сервером потеряна, разговор идёт';
    return '';
  }
  function dock() {
    if (!S.me) return;
    const v = S.voiceRoom, b = $('#vpanel'), id = v || (!V.page && G.vc && S.sel) || vr0(), p = A.room(id), n = p ? ins(id) : [], room_ = G.w - (G.nar ? 0 : G.nav || (G.rail ? 60 : 236)) - (G.cap ? 40 : 16), off = S.muted || S.deaf, ptt = S.cfg.audio.mode === 'ptt' && S.pttHeld && !off;
    b.classList.toggle('cmpt', !G.nar && room_ < (v ? 1000 : G.cap ? 660 : 560)); b.classList.toggle('x', !G.nar && !!v && room_ < 700); b.hidden = G.nar && !v;
    const [ln, lc] = meLine(), err = v || S.joining ? link() : '', rtt = A.voice.avgRtt(), sp = S.route === 'speaker';
    const call = v ? `${cb('v-cam', 'cam', S.cam ? 'video' : 'videoOff', 'Камера', S.cam ? 'on' : '', '', S.cam ? 'Выключить камеру' : 'Включить камеру')}${MOBILE ? '' : cb('v-share', 'share', S.share ? 'screenOff' : 'screen', 'Экран', (S.share ? 'on' : '') + ' x3', '', S.share ? 'Остановить показ экрана' : 'Показать экран')}<i class="sp"></i>${cb('vt-wt', '', 'tv', 'Вместе', (S.wt ? 'on' : '') + ' x2', '', 'Смотреть вместе: YouTube или видео из чата')}${cb('vt-sb', '', 'music', 'Звуки', 'x2', '', 'Звуковая панель')}${MOBILE ? '' : cb('vt-rec', '', 'rec', S.rec2 ? 'Идёт запись' : 'Запись', (S.rec2 ? 'rec' : '') + ' x2', '', S.rec2 ? 'Остановить запись и сохранить' : 'Записать разговор в файл')}${cb('v-more', 'pop:more', 'more', 'Ещё', 'mr')}` : '';
    const sub = err ? `<span class="wrn">${err}</span>` : v ? '<span data-talk></span>' : !p ? '' : p.dm ? esc(dmLine(p)) : n.length ? nt(names(n)) : 'Никого нет';
    const go = v ? btn('leave', p?.dm ? 'Завершить' : 'Выйти', 'red', 'hang', 'id="v-hang"') : !p ? '' : p.dm ? btn('join:' + id, 'Позвонить', 'go', 'phone', p.online || n.length ? '' : 'disabled title="Собеседник не в сети"') : btn('join:' + id, 'Зайти', 'go', 'phone');
    put(b, `<div class="mec"><button type="button" class="rw" id="v-status" data-a="status" title="Статус и профиль">${face(S.me.id, 38, 1, 1)}<span class="tx"><b class="el" data-nt>${esc(S.me.name)}</b><span class="l2"><span class="el ${lc}">${esc(ln)}</span></span></span></button>${ib('settings', 'gear', 'Настройки', '', 'id="v-set"')}</div>
      <div class="ctl">${cb('v-mute', 'mic', off ? 'micOff' : 'mic', 'Микрофон', off ? 'off' : ptt ? 'on' : '', MOBILE ? '' : 'mic', off ? 'Включить микрофон' : 'Выключить микрофон')}${cb('v-deaf', 'deaf', S.deaf ? 'headOff' : 'head', 'Звук', S.deaf ? 'off' : '', MOBILE ? '' : 'ear', S.deaf ? 'Включить звук' : 'Выключить звук')}${v ? cb('v-quiet', 'quiet', 'quiet', 'Тише', (S.quiet ? 'q' : '') + ' x3', '', S.quiet ? 'Вернуть громкость' : `Приглушить всех на ${A.quietPct()}%`) : ''}${v && zv.audioRoute ? cb('', '', sp ? 'speaker' : 'phone', sp ? 'Громко' : 'У уха', sp ? 'on' : '', '', sp ? 'Громкая связь — нажмите, чтобы слушать у уха' : 'Динамик у уха — нажмите для громкой связи', 'data-route') : ''}${call}</div>
      <div class="end"><button type="button" class="inf" ${id ? `data-a="open:${id}"` : ''} title="${v && rtt != null ? `${rtt} мс` : ''}"><b><span class="el" data-nt>${esc(p?.name || '')}</span>${v ? tm(v) : ''}</b><small>${sub}</small></button>${go}</div>`);
    // пометки над полосой: шёпот, управление, показ экрана, запись
    const w = A.voice.watchers?.() || 0, own = (G.here && G.big && !G.rnd) || G.call; // на крупной плитке кнопка «Смотреть» уже есть
    for (const x of V.skip) if (!uo(x).screen) V.skip.delete(x);
    const air = v && !own ? ins(v).filter((x) => !isMe(uo(x)) && uo(x).screen && S.watch !== x && !V.skip.has(x)).slice(0, 2) : [];
    put($('#notes'), `${v ? A.whisperBar() + A.rcHostBar() : ''}${A.plus.gLines()}${air.map((x) => `<div class="live-line can"><i></i><span>${esc(uo(x).name)} показывает экран</span>${btn('watch:' + x, 'Смотреть', 'sm pri', 'eye')}${ib('skip:' + x, 'x', 'Не сейчас', 'sm')}</div>`).join('')}${S.share ? `<div class="live-line"><i></i><span>${S.share.movie ? 'Вы показываете фильм' : 'Вы показываете экран'} · ${w ? `смотрят: ${w}` : 'пока никто не смотрит'}</span>${MOBILE && !S.share.movie ? btn('share', 'Остановить', 'sm') : ''}</div>` : ''}${S.rec2 ? `<div class="live-line"><i></i><span>Идёт запись</span><span class="num" data-rec></span></div>` : ''}`);
  }

  // ---------- события: список и календарь ----------
  function events() {
    const l = evs(), now = new Date(), y = now.getFullYear(), m = now.getMonth(), len = new Date(y, m + 1, 0).getDate(), lead = (new Date(y, m, 1).getDay() + 6) % 7, cells = [];
    for (let i = 0; i < Math.ceil((lead + len) / 7) * 7; i++) { const d = new Date(y, m, i - lead + 1), k = U.dayKey(d), x = l.find((e) => U.dayKey(e.ts) === k), c = d.getMonth() !== m ? 'o' : k === U.dayKey(now) ? 'td' : ''; cells.push(x ? `<button type="button" class="g7e ${c}" data-a="evgo:${x.id}" title="${esc(x.title)}">${d.getDate()}</button>` : `<span class="${c}">${d.getDate()}</span>`); }
    const wd = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i).toLocaleDateString(LOC(), { weekday: 'short' }));
    put($('#page'), `<div class="pg sc"><div class="pgw evs"><div>${A.plus.gCards()}${l.map((x, i) => { const go = x.going.includes(S.me.id), r = x.room && S.rooms.find((q) => q.id === x.room), n = x.going.length; return `<div class="ev${i ? '' : ' hot'}" id="ev-${x.id}" data-evm="${x.id}">${dt(x)}<div><h2 data-nt>${esc(x.title)}</h2><small>${when(x)}${r ? ` · ${nt(r.name)}` : ''}${again(x)}</small>${x.desc ? `<p data-nt>${esc(x.desc)}</p>` : ''}<div class="go">${stk(x.going, 6)}<small>${n ? `${n} ${U.plural(n, 'идёт', 'идут', 'идут')}` : 'Пока никто не идёт'}</small></div></div><span class="evb">${ib('evmenu:' + x.id, 'more', 'Ещё', 'sm')}${btn('go:' + x.id, go ? 'Вы идёте' : 'Пойду', go ? '' : 'go', go ? 'check' : '')}</span></div>`; }).join('') || `<div class="nil">${ico('cal', 34)}<h2>Пока ничего не запланировано</h2><small>Назначьте время, и всем придёт напоминание</small>${btn('newev', 'Новое событие', 'pri', 'plus')}${A.plus.srv() ? btn('gather', 'Собрать в игру', '', 'gamepad') : ''}</div>`}</div><div class="cal"><h3 data-nt>${esc(now.toLocaleDateString(LOC(), { month: 'long' }))}</h3><div class="g7" data-nt>${wd.map((d) => `<small>${d}</small>`).join('')}${cells.join('')}</div></div></div></div>`);
  }

  // ---------- главный экран «Карточек»: сетка 12 долей, всегда целиком в окне ----------
  // Админ задаёт порядок, ширину и высоту; под каждое окно раскладка пересчитывается сама, дыры закрывают соседи
  const pics = () => S.rooms.filter((r) => r.access !== false).flatMap((r) => (r.pics || []).map((p) => ({ ...p, r: r.id }))).sort((a, b) => b.ts - a.ts);
  function defLay() {
    const r = [...vR(), ...tR()].map((x) => x.id), rest = r.slice(2), n = rest.length + 1 + (pics().length ? 1 : 0), w = n <= 4 ? Math.floor(CN / n) : 3;
    return [r[0] && { k: r[0], w: 7, h: 4 }, r[1] && { k: r[1], w: 5, h: 2 }, { k: 'dm', w: 5, h: r[1] ? 2 : 4 }, { k: 'ev', w: n <= 4 ? CN - w * (n - 1) : 3, h: 2 }, ...rest.map((k) => ({ k, w, h: 2 })), { k: 'pics', w, h: 2 }].filter(Boolean);
  }
  const homeOf = () => (V.edit && V.draft) || (S.info?.home?.lay?.length ? S.info.home : null) || { lay: defLay(), hid: [] };
  function layAll(every) {
    const H = homeOf(); let l = H.lay.filter((x) => PERS[x.k] || S.rooms.some((r) => r.id === x.k)); for (const r of S.rooms) if (!l.some((x) => x.k === r.id)) l.push({ k: r.id, w: 3, h: 2 });
    if (!V.edit && !S.info?.home?.lay?.length && !evs().length) l = l.map((x) => (x.k === 'ev' ? { ...x, h: 1 } : x)); // пустым событиям много места не нужно
    return every ? l : l.filter((x) => !(H.hid || []).includes(x.k) && (x.k !== 'pics' || V.edit || pics().length));
  }
  const lay = (k) => V.draft.lay.find((x) => x.k === k);
  function place(L, mu, f) {
    const T = [], P = [], ok = (r, c, h) => { for (let i = r; i < r + h; i++) if (T[i]?.[c]) return false; return true; }, fill = (b) => { for (let i = b.r; i < b.r + b.h; i++) for (let j = b.c; j < b.c + b.w; j++) (T[i] ??= [])[j] = 1; };
    for (const x of L) {
      const h = Math.max(1, Math.round(x.h * f)); let w = Math.max(mu, x.w); if (CN - w < mu) w = CN; const wm = Math.max(mu, Math.ceil(w * .6)); let b = null;
      for (let r = 0; !b; r++) for (let c = 0; c + wm <= CN; c++) { let n = 0; while (n < w && c + n < CN && ok(r, c + n, h)) n++; if (n >= wm) { b = { k: x.k, r, c, w: n, h }; break; } }
      P.push(b); fill(b);
    }
    const R_ = Math.max(1, ...P.map((b) => b.r + b.h)), row = (r, c, w) => { for (let j = c; j < c + w; j++) if (T[r]?.[j]) return false; return true; };
    // соседи одной высоты делят лишнюю ширину поровну
    for (const a of P) { const ch = [a]; if (P.some((b) => b.r === a.r && b.h === a.h && b.c + b.w === a.c)) continue; for (let n; (n = P.find((b) => b.r === a.r && b.h === a.h && b.c === ch.at(-1).c + ch.at(-1).w)); ) ch.push(n); const z = ch.at(-1).c + ch.at(-1).w; let k = 0; while (z + k < CN && ok(a.r, z + k, a.h)) k++; if (!k) continue; let sh = 0; ch.forEach((b, i) => { const d = Math.floor(k * (i + 1) / ch.length) - Math.floor(k * i / ch.length); b.c += sh; b.w += d; sh += d; }); ch.forEach(fill); }
    // а оставшиеся дыры закрывает тот, кто рядом
    for (let ch = 1; ch; ) { ch = 0; for (const b of P) { while (b.r + b.h < R_ && row(b.r + b.h, b.c, b.w)) { b.h++; fill(b); ch = 1; } while (b.c + b.w < CN && ok(b.r, b.c + b.w, b.h)) { b.w++; fill(b); ch = 1; } while (b.c > 0 && ok(b.r, b.c - 1, b.h)) { b.c--; b.w++; fill(b); ch = 1; } while (b.r > 0 && row(b.r - 1, b.c, b.w)) { b.r--; b.h++; fill(b); ch = 1; } } }
    return { P, R: R_ };
  }
  function pack(L, W, H) {
    const cell = (W + GP) / CN, mus = [148, 100].map((m) => [1, 2, 3, 4, 6, 12].find((x) => x * cell - GP >= m) || 12); let o;
    for (const mu of mus) for (const f of [1, .85, .7, .55, .4, .25, 0]) { o = { ...place(L, mu, f), mu, f: f || .2 }; o.row = (H + GP) / o.R - GP; if (o.row >= 42) return o; }
    return { ...o, row: 44, scroll: true };
  }
  const big_ = (w) => { const u = uo(w); return `<span class="hp" data-w="${w}"><span class="face" data-f="p:${w}" style="--c:${esc(u.color)}" data-nt>${pic(u, '-m')}</span><b class="el" data-nt>${esc(u.name)}</b></span>`; };
  // что показать в карточке, решает её размер: полоска, две строки или всё целиком
  function card(k, w, h) {
    const T = G.ts, one = h < Math.max(108, 96 * T), two = !one && h < 158 * T, bx = Math.max(60, w - 32);
    const eo = !V.edit ? '' : `<span class="eo"><button type="button" class="ib sm" data-a="pop:card:${k}" title="Оформить карточку" aria-label="Оформить карточку">${ico('brush', 17)}</button><i data-ed="e"></i><i data-ed="s"></i><i data-ed="se"></i></span>`;
    if (k === 'dm') {
      const l = dms(), un = nbn(sum(S.dms)), n = Math.max(1, Math.floor((h - 74 * T) / (50 * T))), c = w > 620 ? 2 : 1;
      if (h < 132 * T) return ['one', 'dms', `<header><h2>Личные</h2>${w < 236 ? '' : `<span class="frs">${l.slice(0, Math.max(1, Math.floor((w - 190) / 42))).map((r) => face(r.group ? r.with : r.with.id, 32, 1)).join('')}</span>`}${un}</header>${eo}`];
      const free = S.users.filter((u) => !isMe(u)), rows = l.length ? l.slice(0, n * c).map((r) => dmRow(r).replace('<i class="cur" data-f="cur"></i>', '')) : free.slice(0, n * c).map((u) => `<button type="button" class="rw" data-a="dm:${u.id}">${face(u, 36, 1)}<span class="tx"><b class="el" data-nt>${esc(u.name)}</b><span class="l2"><span class="el">Написать лично</span></span></span></button>`);
      return ['', 'dms', `<header><h2>Личные</h2>${un}${ib('newdm', 'plus', 'Написать человеку или создать группу', 'sm')}</header>${rows.length ? `<div class="dml" style="--c:${c}">${rows.join('')}</div>` : '<span class="lm">Здесь будут личные чаты и группы</span>'}${eo}`];
    }
    if (k === 'pics') {
      const l = pics(), n = Math.min(l.length || 1, w > 330 && h > 150 * T ? 3 : w > 230 ? 2 : 1), t = l.length ? A.room(l[0].r) : null;
      if (!l.length) return ['q', '', `<header><span class="ic">${ico('pic')}</span><h2>Новые фото</h2></header><span class="lm">Появится, когда кто-нибудь пришлёт фото</span>${eo}`];
      return ['pcs', `photo:${l[0].r}:${l[0].m}`, `<span class="pc3 n${n}">${l.slice(0, n).map((x) => `<img src="${esc(A.fileUrl(x.f))}" alt="">`).join('')}</span><footer><span class="tx"><h2>${sum(S.rooms) ? 'Пока вас не было' : 'Новые фото'}</h2>${h < 110 * T ? '' : `<small class="el">${nt(t?.name || '')} · ${ago(l[0].ts)}</small>`}</span></footer>${eo}`];
    }
    if (k === 'ev') {
      const l = evs(), e = l[0], n = Math.max(1, Math.floor((h - 66 * T) / (50 * T))), go = (x) => { const g = x.going.includes(S.me.id); return `<button type="button" class="btn sm" data-a="go:${x.id}">${g ? 'Вы идёте' : 'Пойду'}</button>`; };
      if (!e) return [one ? 'one' : 'q', 'events', `<header><span class="ic">${ico('cal')}</span><h2>Событий нет</h2>${w > 230 ? ib('newev', 'plus', 'Новое событие', 'sm') : ''}</header>${one || two ? '' : '<span class="lm">Назначьте время, и всем придёт напоминание</span>'}${eo}`];
      const r = e.room && S.rooms.find((x) => x.id === e.room), b = ui('art') ? (r && bgOf(r)) || { p: ['sneg', 'zakat', 'g-tavern', 'kamin'][hash(e.id) % 4], d: 30 } : null, ebg = b ? `<span class="hb_" style="--d:${(b.d ?? 30) / 100}">${bgHtml(b, '-s')}</span>` : '', cl = b ? 'pcd' : '';
      if (h < 158 * T) return [`${cl} ${h < 84 ? 'one' : 'mdl'}`, 'events', `${ebg}<header>${dt(e)}<span class="tx"><b class="${h > 84 * T ? 'l2_' : 'el'}" data-nt>${esc(e.title)}</b>${h < 50 * T ? '' : `<small class="el">${when(e)}</small>`}</span>${w > 260 ? go(e) : ''}</header>${eo}`];
      if (h < 330 * T || l.length < 2) return [cl, 'events', `${ebg}<header>${dt(e)}<span class="tx"><h2 data-nt>${esc(e.title)}</h2><small class="el">${when(e)}</small></span></header><footer>${stk(e.going, Math.max(1, Math.floor((w - 130) / 26)))}${go(e)}</footer>${eo}`];
      return ['', 'events', `<header><span class="ic">${ico('cal')}</span><h2>События</h2></header><div class="hr">${l.slice(0, n).map((x) => `<div class="evr">${dt(x)}<span class="tx"><b class="el" data-nt>${esc(x.title)}</b><small class="el">${when(x)}</small></span>${w > 260 ? go(x) : ''}</div>`).join('')}</div>${eo}`];
    }
    if (k === 'free') {
      const a = S.users.filter((u) => !isMe(u) && !u.voice).map((u) => u.id);
      if (h < 120 * T) return ['one', 'panel', `<header><span class="ic">${ico('users')}</span>${w > 250 ? '<h2>Свободны</h2>' : ''}<span class="frs">${a.slice(0, Math.max(1, Math.floor((w - (w > 250 ? 170 : 74)) / 42))).map((x) => `<button type="button" data-a="who:${x}" title="${esc(uo(x).name)}" aria-label="${esc(uo(x).name)}">${face(x, 32, 1)}</button>`).join('')}</span></header>${eo}`];
      const nn = w < 280, c = Math.max(1, Math.floor(bx / (nn ? 42 : 118))), rr = Math.max(1, Math.floor((h - 66 * T) / 46)), ft = c * rr, more = a.length > ft;
      return ['', 'panel', `<header><span class="ic">${ico('users')}</span><h2>Свободны</h2><span class="ct" data-nt>${a.length}</span></header><div class="hl hz${nn ? ' nn' : ''}" style="--c:${c}">${a.slice(0, more ? ft - 1 : ft).map((x) => `<button type="button" class="mp" data-a="who:${x}">${face(x, 32, 1)}<b class="el" data-nt>${esc(uo(x).name)}</b></button>`).join('')}${more ? `<button type="button" class="mp" data-a="panel">${nn ? `<i class="pnn">+${a.length - ft + 1}</i>` : `<b>Ещё ${a.length - ft + 1}</b>`}</button>` : ''}</div>${eo}`];
    }
    const p = S.rooms.find((r) => r.id === k), a = ins(k), L = a.length, un = nb(k), me = S.voiceRoom === k, art = bgOf(p), bg = art ? `<span class="hb_" style="--d:${(art.d ?? 30) / 100}">${bgHtml(art, art.p && w * devicePixelRatio > 900 ? '' : '-s')}</span>` : '', ms = p.access === false ? [] : lastOf(k), lk = p.locked && !p.access;
    if (!vc(p)) return talkCard(p, k, w, h, { one, two, bx, eo, art, bg, ms, lk, un });
    const jt = me ? 'Вы здесь' : lk ? 'По паролю' : 'Зайти', jn = (sm) => (sm && w < 236 ? `<button type="button" class="ib sm ${me ? '' : L ? 'gi' : 'gq'}" data-a="${me ? 'open' : 'join'}:${k}" title="${jt}" aria-label="${jt}">${ico(me ? 'check' : lk ? 'lock' : 'phone', 17)}</button>` : `<button type="button" class="btn ${sm ? 'sm' : ''} ${me || !L ? '' : 'go'}" data-a="${me ? 'open' : 'join'}:${k}">${jt}</button>`);
    const t = L ? tm(k, 'tm') : '', hd = `${art ? (p.locked ? `<span class="lk">${ico('lock', 15)}</span>` : '') : `<span class="ic">${ico(icoOf(p))}</span>`}<h2 data-nt>${esc(p.name)}</h2>`, cl = (L ? 'live' : '') + (art ? ' pcd' : ''), idle = p.topic ? nt(p.topic) : lk ? 'Вход по паролю' : p.tmp ? 'Временная комната' : 'Никого нет';
    if (one) { const f = Math.floor((w - (w < 236 ? 156 : 232)) / 17); return [cl + ' one', 'open:' + k, `${bg}<header>${hd}${L ? (f > 0 && w >= 236 ? stN(a, f + 1) : `<span class="ct" data-nt>${L}</span>`) : ''}${un}${w < 210 ? '' : jn(1)}</header>${eo}`]; }
    if (two) return [cl, 'open:' + k, `${bg}<header>${hd}${w > 210 ? t : ''}${un}</header><footer>${L ? stN(a, Math.floor((bx - (w < 236 ? 46 : 84)) / 24)) : ms.length ? msgLine(ms.at(-1)) : `<span class="lm el">${idle}</span>`}${jn(1)}</footer>${eo}`];
    const nw = Math.min(p.name.length * 11.5 * T + (un ? 34 : 6), w * .6), wf = Math.min(h - 62 * T, 230, L ? (w - 48 - nw) / L - 14 : 230), wn = Math.floor((w * .62 + 14) / (wf + 14)); // невысокая широкая карточка: лица крупно справа, название и кнопка слева
    if (L && h < 330 * T && w > h * 1.9 && wf >= 46 && L <= wn) return [cl + ' wd', 'open:' + k, `${bg}<div class="wl_"><header>${hd}${un}</header><span class="nmz" data-nt>${esc(names(a))}</span><footer>${jn(w < 330)}${t}</footer></div><div class="hf" style="--c:${L};--fs:${(wf / 16).toFixed(3)}rem;--cw_:auto">${a.map(big_).join('')}</div>${eo}`];
    let mid;
    if (L) { // лица такого размера, чтобы поместились все
      const H_ = h - 34 - 34 - 38 - 34, g = 12; let best = null, nm_ = 1;
      for (const lab of [24 * T, 0]) { for (let c = 1; c <= L; c++) { const r = Math.ceil(L / c), cw = (bx - g * (c - 1)) / c, s = Math.min(cw - (lab ? 6 : 2), (H_ - g * (r - 1)) / r - lab, 270); if (!best || s > best[0] + (c > 6 ? 0 : -1)) best = [s, c, Math.min(cw, Math.max(s + 26, 84 * T))]; } nm_ = lab; if (best[0] >= 34) break; best = lab ? null : best; }
      mid = best[0] < 24 ? `<div class="hf">${stN(a, Math.floor(bx / 24))}</div>` : `<div class="hf${nm_ ? '' : ' nn'}" style="--c:${best[1]};--cw_:${(best[2] / 16).toFixed(3)}rem;--fs:${(best[0] / 16).toFixed(3)}rem">${a.map(big_).join('')}</div>`;
    } else { const n = Math.floor((h - 34 - 30 - 40 - 26) / (30 * T)); mid = `<div class="hm_">${n > 0 && ms.length ? ms.slice(-Math.min(n, 5)).map((m) => msgLine(m)).join('') : ''}</div>`; }
    return [cl + (h > 330 && w > 330 ? ' big' : ''), 'open:' + k, `${bg}<header>${hd}${w > 236 ? t : ''}${un}</header>${mid}<footer>${L && w <= 236 ? `<span class="lm">${t}</span>` : L && ms.length ? msgLine(ms.at(-1)) : `<span class="lm el">${L ? '' : idle}</span>`}${jn(w < 236)}</footer>${eo}`];
  }
  // карточка текстовой комнаты: последние слова; обсуждений: свежие темы, каждую можно открыть сразу
  function talkCard(p, k, w, h, { one, two, bx, eo, art, bg, ms, lk, un }) {
    const z = G.ts, F = fo(p), l = F && !lk ? T().list(k) : [], tot = F ? T().total(p) : 0, cl = 'tk' + (art ? ' pcd' : ''), hd = `${art ? (p.locked ? `<span class="lk">${ico('lock', 15)}</span>` : '') : w < 200 && p.name.length > 7 ? '' : `<span class="ic">${ico(icoOf(p))}</span>`}<h2 data-nt>${esc(p.name)}</h2>`;
    const idle = lk ? 'Вход по паролю' : p.topic ? nt(p.topic) : F ? 'Тем пока нет' : 'Пока пусто', lt = F ? l[0] && Math.max(...l.map((t) => t.lastTs || t.ts)) : ms.at(-1)?.ts, sub = F ? (l.length ? `<span class="lm el">${nt((T().newest(k) || l[0]).title)}</span>` : `<span class="lm el">${idle}</span>`) : ms.length ? msgLine(ms.at(-1)) : `<span class="lm el">${idle}</span>`;
    const add = F && !lk ? (w < 250 ? ib('newtopic:' + k, 'plus', 'Новая тема', 'sm') : btn('newtopic:' + k, 'Новая тема', 'sm', 'plus')) : '';
    if (one) return [cl + ' one', 'open:' + k, `${bg}<header>${hd}${w > 420 && h > 40 ? `<span class="tx">${sub}</span>` : ''}${un}</header>${eo}`];
    if (two) return [cl, 'open:' + k, `${bg}<header>${hd}${un}</header><footer>${sub}${w > 236 ? add : ''}</footer>${eo}`];
    const free = h - 34 - 30 - 40 - 26, big = h > 330 && w > 330;
    const tc = w > 900 ? 3 : w > 560 ? 2 : 1, mr = 52 * z, tall = free > mr; // высокая карточка: слова целиком и с именем, низкая: одной строкой
    const mid = F ? `<div class="tl_" style="--c:${tc}">${l.slice(0, tc * Math.max(1, Math.floor((free + 11) / ((big ? 49 : 40) * z)))).map((t) => { const x = S.unread.has(t.id); return `<button type="button" class="tl1${x ? ' un' : ''}" data-a="open:${t.id}" data-topic="${t.id}">${t.pin ? ico('pin', 14) : x ? '<i class="fr"></i>' : ''}<span class="tx"><b class="el" data-nt>${esc(t.title)}</b><small class="el">${t.last && t.n ? `${nt(t.last.n)}: ${bt(t.last)}` : `${nt(t.by.name)}`}</small></span><span class="rn">${t.n ? `${ico('chat', 13)}${t.n}` : ''}</span></button>`; }).join('')}</div>`
      : `<div class="hm_">${ms.slice(-Math.max(1, Math.min(4, Math.floor(free / (tall ? mr : 30 * z))))).map((m) => (tall ? `<span class="tkm">${face({ id: m.a, name: m.n, color: m.c }, 28)}<span class="tx"><b class="el" data-nt>${esc(m.n)}</b><span>${bt(m)}</span></span></span>` : msgLine(m))).join('')}</div>`;
    const ft = F ? `<span class="lm el">${tot ? nTop(tot) : idle}</span>${add}` : `<span class="lm el">${ms.length ? ago(lt) : idle}</span>`;
    return [cl + (big ? ' big' : ''), 'open:' + k, `${bg}<header>${hd}${un}</header>${(F ? l.length : ms.length) ? mid : '<div class="hm_"></div>'}<footer>${ft}</footer>${eo}`];
  }
  function hello() {
    if (S.voiceRoom) { const r = A.room(S.voiceRoom), n = esc(r?.name || ''); return !r?.dm ? `Вы в комнате «${n}»` : r.group ? `Вы в группе «${n}»` : `На связи ${n}`; }
    const a = S.rooms.flatMap((r) => ins(r.id)).map((w) => esc(uo(w).name)), n = a.length, z = G.nar ? 1 : 2;
    return !n ? 'Сейчас тихо' : n === 1 ? `${a[0]} ждёт собеседника` : n === 2 ? `${a[0]} и ${a[1]} говорят` : G.nar ? `${n} говорят` : `${a.slice(0, z).join(', ')} и ещё ${n - z} говорят`;
  }
  const canEdit = () => !S.info?.managed || A.myCan('rooms');
  function home() {
    const tot = S.rooms.reduce((a, r) => a + ins(r.id).length, 0), un = dms().filter((r) => unr(r.id)), H = homeOf(), back = Object.keys(PERS).filter((k) => !H.lay.some((x) => x.k === k) || (H.hid || []).includes(k));
    put($('#page'), '<div class="hw"><header class="hh" id="hh"></header><div class="hg" id="hg"></div></div>');
    put($('#hh'), V.edit ? `<div class="el"><h1 class="el">Оформление</h1><small class="el">${G.w < 560 ? 'Тащите карточки и углы' : 'Тащите карточку, чтобы переставить. Тяните за край, чтобы растянуть'}</small></div><span class="hb">${ib('pop:tpl', 'grid', 'Готовые расстановки')}${back.length ? ib('pop:hid', 'plus', 'Вернуть карточку') : ''}${btn('undo', 'Отменить')}${btn('done', 'Готово', 'pri')}</span>`
      : `<div class="el"><h1 class="el">${hello()}</h1><small class="el">${tot ? `${S.users.length} в сети, ${tot} в разговоре` : `${S.users.length} в сети`}</small></div><span class="hb">${G.nar ? '' : `<button type="button" class="onl" data-a="panel" aria-pressed="${G.panel}" title="Кто в сети">${G.w > 1000 ? stk(S.users.filter((u) => !isMe(u)).map((u) => u.id), 7) || '' : ''}${G.w > 1000 && S.users.length > 1 ? '' : ico('users')}</button>`}${!G.nar && un.length ? `<span class="uw">${un.slice(0, clamp(1, Math.floor((G.w - 1000) / 150), 5)).map((r) => `<button type="button" class="mp" data-a="open:${r.id}" title="Написали вам">${face(r.group ? r.with : r.with.id, 30)}<b class="el" data-nt>${esc(r.name)}</b>${nb(r.id)}</button>`).join('')}</span>` : ''}${canEdit() ? (G.w < 900 ? ib('edit', 'brush', 'Оформить комнаты') : btn('edit', 'Оформить', '', 'brush')) : ''}${!A.plus.srv() ? '' : G.w < 1180 ? ib('gather', 'gamepad', 'Собрать в игру') : btn('gather', 'Собрать в игру', '', 'gamepad')}${G.w < 900 ? ib('newroom', 'plus', 'Новая комната') : btn('newroom', 'Новая комната', '', 'plus')}</span>`);
    homeCards();
  }
  let DR = null;
  function homeCards() {
    const g = $('#hg'); if (!g || !g.clientWidth) return; const z = 16 / rem(), L = pack(layAll(), g.clientWidth * z, g.clientHeight * z), cw = (g.clientWidth * z + GP) / CN; G.L = L;
    g.style.gridTemplateRows = L.scroll ? `repeat(${L.R}, 2.75rem)` : `repeat(${L.R}, minmax(0, 1fr))`; g.classList.toggle('sc', !!L.scroll);
    const old = new Map([...g.children].map((e) => [e.dataset.k, e]));
    L.P.forEach((b, i) => {
      let e = old.get(b.k); old.delete(b.k); if (!e) { e = document.createElement('div'); e.dataset.k = b.k; e.dataset.f = 'c:' + b.k; if (!PERS[b.k]) e.dataset.room = b.k; g.append(e); }
      const [c, a, h] = card(b.k, b.w * cw - GP, b.h * (L.row + GP) - GP), n = 'hc ' + c; if (e.className !== n) e.className = n; put(e, h); e.style.gridArea = `${b.r + 1} / ${b.c + 1} / span ${b.h} / span ${b.w}`;
      if (a && !V.edit) { e.dataset.a = a; e.setAttribute('role', 'button'); e.tabIndex = 0; } else { delete e.dataset.a; e.removeAttribute('role'); if (V.edit) e.tabIndex = 0; else e.removeAttribute('tabindex'); }
      if (!DR && g.children[i] !== e) g.insertBefore(e, g.children[i]);
    });
    for (const e of old.values()) e.remove();
  }

  // ---------- перестановка: карточка едет за пальцем, остальные расступаются ----------
  function relay(skip) {
    const el = $$('#hg > .hc'), a = new Map(el.map((e) => [e, e.getBoundingClientRect()])); for (const e of el) if (e.dataset.k !== skip) e.getAnimations().forEach((x) => x.cancel()); homeCards(); if (still.matches || V.noanim) return;
    for (const e of $$('#hg > .hc')) { const o = a.get(e); if (o && e.dataset.k !== skip) slide(e, o); }
  }
  addEventListener('pointerdown', (e) => {
    if (!V.edit || e.button || V.pop) return; const h = e.target.closest('[data-ed]'), c = e.target.closest('#hg > .hc'); if (!c || (!h && e.target.closest('button'))) return; e.preventDefault();
    const b = G.L.P.find((x) => x.k === c.dataset.k), z = rem() / 16, g = $('#hg'); c.focus({ preventScroll: true }); DR = { k: b.k, e: c, m: h ? h.dataset.ed : 'mv', x: e.clientX, y: e.clientY, r: c.getBoundingClientRect(), w: b.w, h: b.h, f: G.L.f, cw: (g.clientWidth + GP * z) / CN, rh: (G.L.row + GP) * z, mu: G.L.mu, t: 0 };
  });
  addEventListener('pointermove', (e) => {
    if (!DR) return; const dx = e.clientX - DR.x, dy = e.clientY - DR.y, g = $('#hg'); if (!DR.on) { if (Math.hypot(dx, dy) < 4) return; DR.on = 1; B.classList.add('drg'); DR.e.classList.add('up'); }
    if (DR.m !== 'mv') {
      const it = lay(DR.k), w = DR.m === 's' ? DR.w : clamp(DR.mu, DR.w + Math.round(dx / DR.cw), CN), h = DR.m === 'e' ? DR.h : clamp(1, DR.h + Math.round(dy / DR.rh), 12), nh = clamp(1, Math.round(h / DR.f), 12);
      if (w !== DR.lw || nh !== DR.lh) { DR.lw = w; DR.lh = nh; it.w = w; it.h = nh; relay(); DR.e.classList.add('up'); } return;
    }
    const gr = g.getBoundingClientRect(), mv = () => (DR.e.style.transform = `translate(${DR.r.left + dx - gr.left - DR.e.offsetLeft + g.scrollLeft}px,${DR.r.top + dy - gr.top - DR.e.offsetTop + g.scrollTop}px) scale(1.02)`); mv();
    const z = 16 / rem(), px = (e.clientX - gr.left) * z, py = (e.clientY - gr.top + g.scrollTop) * z, cw = DR.cw * z, rh = G.L.row + GP, t = G.L.P.find((b) => px >= b.c * cw && px < (b.c + b.w) * cw && py >= b.r * rh && py < (b.r + b.h) * rh);
    if (!t || t.k === DR.k) { DR.last = null; return; } if (t.k === DR.last || performance.now() - DR.t < 160) return; DR.last = t.k; DR.t = performance.now();
    const l = V.draft.lay, i = l.findIndex((x) => x.k === DR.k), [it] = l.splice(i, 1), j = l.findIndex((x) => x.k === t.k); l.splice(j >= i ? j + 1 : j, 0, it); relay(DR.k); DR.e.classList.add('up'); mv();
  });
  const drop = () => { if (!DR) return; const { e, on, m } = DR, t = e.style.transform; DR = null; B.classList.remove('drg'); e.classList.remove('up'); if (!on) return; if (m === 'mv') { e.style.transform = ''; if (!V.noanim) e.animate([{ transform: t, zIndex: 5 }, { transform: 'none', zIndex: 5 }], { duration: 420, easing: SPR() }); } homeCards(); };
  addEventListener('pointerup', drop); addEventListener('pointercancel', drop);
  addEventListener('keydown', (e) => {
    const c = V.edit && e.target.closest?.('#hg > .hc'), d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key]; if (!c || !d || e.target !== c) return; e.preventDefault(); const it = lay(c.dataset.k), b = G.L.P.find((x) => x.k === it.k), l = V.draft.lay;
    if (e.shiftKey) { it.w = clamp(2, b.w + d[0], CN); it.h = clamp(1, it.h + d[1], 12); } else { const i = l.indexOf(it), j = clamp(0, i + (d[0] || d[1]), l.length - 1); l.splice(i, 1); l.splice(j, 0, it); } relay(); c.focus();
  });

  // ---------- вид «Остров»: все места живут в чёрном островке сверху ----------
  function isle() {
    const r = G.p, v = S.voiceRoom, pg = V.page === 'events' ? 'События' : '', un = nbn(sum([...S.rooms, ...S.dms].filter((x) => (x.id !== S.sel && x.id !== G.tp?.up.id) || V.page)));
    const l = pg ? `<span class="ic">${ico('cal', 17)}</span>` : r?.dm ? face(r.group ? r.with : r.with.id, 32, 1) : `<span class="ic">${ico(r ? icoOf(r) : 'wave', 17)}</span>`;
    const sub = pg ? '<small class="el">Нажмите, чтобы вернуться к комнатам</small>' : v === r?.id && v ? `<small class="el">${srvPre()}<span data-talk></span></small>` : `<small class="el">${r?.dm ? '' : srvPre()}${!r ? '' : r.dm ? esc(dmLine(r)) : G.tp ? nt(r.up.name) : G.fo ? (T().total(r) ? nTop(T().total(r)) : 'Обсуждения') : r.kind ? 'Текстовая комната' : G.n.length ? `${ppl(G.n.length)} в разговоре` : 'Никого нет'}</small>`;
    return `<button type="button" class="isle" data-a="pop:isle" title="Все комнаты и люди" aria-label="Все комнаты и люди">${l}<span class="tx"><b class="el" ${pg ? '' : 'data-nt'}>${esc(pg || r?.name || '')}</b>${sub}</span>${v ? `<span class="ivt"><i></i>${tm(v)}</span>` : ''}${un}${ico('down', 16)}</button>`;
  }
  const clipFrom = (e, a) => { const r = e.getBoundingClientRect(); return `inset(${Math.max(0, a.top - r.top)}px ${Math.max(0, r.right - a.right)}px ${Math.max(0, r.bottom - a.bottom)}px ${Math.max(0, a.left - r.left)}px round 1.4rem)`; };
  function islOpen(e) { if (V.noanim || still.matches) return; e.animate([{ clipPath: clipFrom(e, anc) }, { clipPath: 'inset(0 0 0 0 round 1.9rem)' }], { duration: 440, easing: SOFT() }); for (const x of e.children) x.animate([{ opacity: 0, transform: 'translateY(-.8rem) scale(.97)' }, { opacity: 0, transform: 'translateY(-.6rem) scale(.98)', offset: .18 }, {}], { duration: 440, easing: SOFT() }); }
  function islClose(e) { const a = $('.isle')?.getBoundingClientRect(); if (!a || V.noanim || still.matches) return false; for (const x of e.children) x.animate([{}, { opacity: 0 }], { duration: 120, fill: 'forwards' }); const m = e.animate([{ clipPath: 'inset(0 0 0 0 round 1.9rem)' }, { clipPath: clipFrom(e, a) }], { duration: 220, easing: 'cubic-bezier(.4,0,.2,1)', fill: 'forwards' }); e.inert = true; m.onfinish = () => { m.cancel(); if (!V.pop) { e.hidden = true; e._h = null; e.innerHTML = ''; } e.inert = false; }; return true; }

  // ---------- всплывающие окошки вида ----------
  const SZ = [['Полоска', 4, 1], ['Обычная', 4, 2], ['Широкая', 8, 2], ['Высокая', 3, 4], ['Большая', 6, 4], ['Во всю ширину', 12, 2]];
  const TPL = { one: ['Одна главная', (r) => r.map((k, i) => ({ k, w: i < 2 ? 6 : 3, h: i ? 2 : 4 }))], even: ['Поровну', (r) => r.map((k) => ({ k, w: r.length < 5 ? 6 : r.length < 10 ? 4 : 3, h: 2 }))], cols: ['Столбцами', (r) => r.map((k) => ({ k, w: Math.max(2, Math.floor(CN / Math.min(r.length, 6))), h: 5 }))], rows: ['Полосами', (r) => r.map((k) => ({ k, w: r.length < 7 ? 12 : 6, h: 1 }))] };
  const bgBox = (k) => { const r = A.room(k), b = raw(k)?.bg, cur_ = b && !b.n ? b : null; return `<div class="in2"><div class="dots">${COL.map((c) => `<button type="button" style="--k:${c}" data-a="ccol:${k}:${c}" aria-pressed="${cur_?.c === c}" aria-label="Цвет"></button>`).join('')}</div></div><div class="in2"><div class="walls"><button type="button" data-a="cbg:${k}:" aria-pressed="${r.dm ? !b : !!b?.n}">Без</button><button type="button" data-a="cown:${k}" aria-pressed="${!!cur_?.f}" title="Своя картинка" aria-label="Своя картинка">${ico('plus')}Своя</button>${WALLS.map((x) => `<button type="button" data-a="cbg:${k}:${x}" aria-pressed="${cur_?.p === x}" aria-label="Фон"><img src="img/bg/${x}-t.webp" alt=""></button>`).join('')}</div></div>${cur_ ? `<h6>Приглушить</h6><div class="in2"><input type="range" min="0" max="90" value="${cur_.d || 0}" data-r="dim" data-k="${k}" style="--p:${(cur_.d || 0) / .9}%" aria-label="Приглушить фон"></div>` : ''}`; };
  const devs = (kind) => { const l = V.devs?.[kind]; if (!l) return '<p class="sys">Загрузка…</p>'; const c = S.cfg.audio[kind === 'inputs' ? 'inputId' : 'outputId']; return l.map((d, i) => rad(`dev:${kind}:${i}`, d.id === c || (!l.some((x) => x.id === c) && !i), esc(d.label), ' ')).join('') || '<p class="sys">Нет устройств</p>'; };
  const POP = {
    isle: [54, () => {
      const ir = (r) => { const a = ins(r.id), me = S.voiceRoom === r.id, v = vc(r); return `<div class="ir${a.length ? ' live' : ''}" role="button" tabindex="0" data-a="open:${r.id}" data-room="${r.id}" aria-current="${!V.page && (S.sel === r.id || G.tp?.up.id === r.id)}"><span class="ic">${ico(icoOf(r), 18)}</span><span class="tx"><b class="el" data-nt>${esc(r.name)}</b><small class="el">${a.length ? nt(names(a)) : !v ? talkLine(r) : lastLine(r.id) || (r.topic ? nt(r.topic) : 'Никого нет')}</small></span>${nb(r.id)}${!v ? '' : me ? '<span class="ct">Вы тут</span>' : `<button type="button" class="ib sm ${a.length ? 'gi' : 'gq'}" data-a="join:${r.id}" title="Зайти" aria-label="Зайти">${ico('phone', 17)}</button>`}</div>`; };
      return `${G.nar ? srvBtn() : ''}<div class="isg"><section><h6>Комнаты${ib('newroom', 'plus', 'Новая комната', 'sm')}</h6><div class="irs">${vR().map(ir).join('')}</div>${tR().length ? `<h6>Переписка</h6><div class="irs">${tR().map(ir).join('')}</div>` : ''}</section><section><h6>Личные${ib('newdm', 'plus', 'Написать человеку или создать группу', 'sm')}</h6><div class="ipl sc">${dms().map((r) => dmRow(r, 34).replace(' data-f="cur"', '')).join('') || '<p class="sys">Здесь будут личные чаты и группы</p>'}</div></section></div><footer>${[['find', 'search', 'Найти'], ['events', 'cal', 'События'], ['srv', 'home', 'Серверы'], ['settings', 'gear', 'Настройки']].map(([a, i, t]) => `<button type="button" data-a="${a}">${ico(i, 19)}<span>${t}</span></button>`).join('')}</footer>`;
    }],
    mic: [19, () => `<h6>Микрофон</h6>${devs('inputs')}<div class="in2"><div class="lv"><i data-lv></i></div></div><h6>Шумоподавление</h6><div class="in2">${sg('ns', S.cfg.audio.ns, A.NS_OPTS.map(([v, t]) => [v, t]))}</div><hr>${mi('set:voice', 'tune', 'Все настройки звука')}`],
    ear: [19, () => { const v = Math.round((S.cfg.audio.master ?? 1) * 100); return `<h6>Где слушать</h6>${devs('outputs')}<h6>Общая громкость звука <span class="num" data-vv>${v}%</span></h6><div class="in2"><input type="range" min="0" max="100" step="5" value="${v}" data-r="master" style="--p:${v}%" aria-label="Общая громкость звука"></div>${S.voiceRoom ? `<h6>Тише всех <span class="num" data-vq>${A.quietPct()}%</span></h6><div class="in2"><input type="range" min="10" max="100" step="5" value="${A.quietPct()}" data-r="quiet" style="--p:${(A.quietPct() - 10) / .9}%" aria-label="Насколько тише"></div>${mi('quiet', 'quiet', S.quiet ? 'Вернуть громкость' : 'Приглушить всех')}` : ''}<hr>${mi('set:voice', 'tune', 'Все настройки звука')}`; }],
    more: [17, () => `${G.nar || $('#vpanel')?.classList.contains('x') ? mi('quiet', 'quiet', S.quiet ? 'Вернуть громкость' : `Приглушить всех на ${A.quietPct()}%`) : ''}${MOBILE && !zv.phoneShare ? '' : mi('share', 'screen', S.share ? 'Остановить показ экрана' : 'Показать экран')}${mi('film', 'tv', S.wt ? 'Уже смотрите вместе' : 'Смотреть вместе')}${mi('sounds', 'music', 'Звуковая панель')}${MOBILE ? '' : mi('rec', 'rec', S.rec2 ? 'Остановить запись и сохранить' : 'Записать разговор в файл')}${!A.plus.srv() ? '' : A.plus.momOn() ? mi('momsave', 'clock', 'Сохранить момент') + mi('mom', 'x', 'Выключить «Момент»') : mi('mom', 'clock', 'Включить «Момент»')}${MOBILE ? '' : mi('pop:mic', 'mic', 'Микрофон и шум') + mi('pop:ear', 'head', 'Где слушать')}${G.nar && G.here && !G.one && A.canInvite() ? mi('invite', 'userPlus', 'Пригласить в комнату') : ''}`],
    room: [21, () => {
      const r = G.p; if (!r) return ''; const own = r.dm || (!G.tp && A.canManage(r));
      return `${own && G.ok ? `<h6>${r.dm ? 'Фон чата, его увидят все участники' : 'Вид комнаты, его увидят все'}</h6>${bgBox(r.id)}<hr>` : ''}${G.ok ? mi('search', 'search', 'Поиск по сообщениям') + (G.fo ? '' : mi('pins', 'pin', 'Закреплённые сообщения')) : ''}${G.isle && !G.nar ? mi('panel', 'users', G.panel ? 'Скрыть людей' : 'Показать людей') : ''}${G.one ? mi('fav', 'star', A.isFav(r.with.id) ? 'Убрать из избранного' : 'В избранное') + mi('group:' + r.with.id, 'userPlus', 'Позвать ещё людей') : ''}${r.group ? mi('grpmenu', 'users', 'Участники и настройки группы') : ''}${!r.dm && !G.fo && !G.tp && A.plus.srv() && G.ok ? mi('gather:' + r.id, 'gamepad', 'Собрать в игру') : ''}${!r.dm && !G.tp && canEdit() ? mi('edit', 'brush', 'Оформить все комнаты') : ''}${r.dm ? '' : mi('roommenu:' + r.id, 'gear', G.tp ? 'Действия с темой' : 'Настройки комнаты')}${G.ok ? `<hr><h6>Уведомления</h6><div class="in2">${sg('ntf:' + r.id, A.plus.ntf(r.id), G.fo ? [['my', 'Мои темы'], ['all', 'Все темы'], ['at', 'Упоминания'], ['off', 'Нет']] : [['all', 'Все'], ['at', 'Упоминания'], ['off', 'Нет']])}</div>` : ''}`;
    }],
    card: [21, (k) => { const it = lay(k), p = S.rooms.find((r) => r.id === k), can = p && A.canManage(p); return `<h6>${PERS[k] ? PERS[k][0] : 'Название'}</h6>${can ? `<div class="in2"><label class="fld"><input value="${esc(p.name)}" maxlength="40" data-ren="${k}" aria-label="Название комнаты"></label></div>` : ''}<h6>Размер</h6><div class="in2"><div class="szs">${SZ.map(([t, w, h]) => `<button type="button" data-a="sz:${k}:${w}x${h}" aria-pressed="${it.w === w && it.h === h}"><i><u style="width:${w / 12 * 100}%;height:${h * 25}%"></u></i>${t}</button>`).join('')}</div></div>${can && G.ed !== 0 ? `<h6>Цвет и картинка</h6>${bgBox(k)}<h6>Значок</h6><div class="in2"><div class="icn">${ICN.map((i) => `<button type="button" data-a="cic:${k}:${i}" aria-pressed="${icoOf(p) === i}" aria-label="Значок">${ico(i, 19)}</button>`).join('')}</div></div>` : ''}${p ? '' : `<hr>${mi('hide:' + k, 'x', 'Убрать с главного экрана')}`}`; }],
    tpl: [21, () => `<h6>Готовые расстановки</h6><div class="in2"><div class="szs">${Object.entries(TPL).map(([k, [t]]) => `<button type="button" data-a="tpl:${k}"><i class="tp-${k}">${'<u></u>'.repeat(4)}</i>${t}</button>`).join('')}</div></div><hr>${mi('deflay', 'reply', 'Как было с самого начала')}`],
    hid: [16, () => { const H = homeOf(); return `<h6>Вернуть на экран</h6>${Object.keys(PERS).filter((k) => !H.lay.some((x) => x.k === k) || (H.hid || []).includes(k)).map((k) => mi('show:' + k, PERS[k][1], PERS[k][0])).join('')}`; }],
  };
  let anc = null;
  function pop(animate) {
    const s = V.pop, e = $('#popv');
    if (V.micOn && s?.[0] !== 'mic') { V.micOn = false; A.mic.unuse('pop'); } // шкала больше не нужна — микрофон отпускаем
    if (!s) { if (e.inert || (!e.hidden && e.classList.contains('isp') && islClose(e))) return; e.hidden = true; e._h = null; e.innerHTML = ''; return; }
    if (e.inert) e.getAnimations().forEach((x) => x.finish());
    e.classList.toggle('isp', s[0] === 'isle'); const [w, f] = POP[s[0]], old = e.scrollTop; e.hidden = false; e.style.setProperty('--pw', w + 'rem'); if (animate) { e.style.animation = 'none'; void e.offsetWidth; e.style.animation = ''; }
    const act = document.activeElement, ren = act?.dataset?.ren; put(e, f(s[1])); if (ren && !e.contains(act)) $(`[data-ren="${ren}"]`, e)?.focus(); e.scrollTop = animate ? 0 : old;
    if (s[0] === 'isle') { const r = $('.isle')?.getBoundingClientRect() || anc; if (!r) return; e.style.left = clamp(8, r.left + r.width / 2 - e.offsetWidth / 2, innerWidth - e.offsetWidth - 8) + 'px'; e.style.top = r.top + 'px'; if (animate) { anc = r; e.style.animation = 'none'; islOpen(e); } return; }
    if (G.nar || !anc) { e.style.left = e.style.top = ''; return; }
    const a = anc, r = e.offsetWidth, h = e.offsetHeight, up = a.top + a.height / 2 > innerHeight * .5, x = clamp(8, a.left + a.width / 2 - r / 2, innerWidth - r - 8), y = up ? a.top - h - 8 : a.bottom + 8;
    e.style.left = x + 'px'; e.style.top = clamp(8, y, Math.max(8, innerHeight - h - 8)) + 'px'; e.style.setProperty('--dy', up ? '.5rem' : '-.5rem');
  }
  document.addEventListener('pointerdown', (e) => { if (V.pop && !e.target.closest('#popv, [data-a^="pop:"], .toast, #modal')) { V.pop = null; pop(); } });

  // ---------- маленькое окошко: только люди и кнопки ----------
  function mini() {
    const v = S.voiceRoom || vr0(); if (!v) return put($('#mini'), ''); const n = ins(v), w = G.w - 24, h = G.h - 104, m = Math.max(1, Math.floor((w + 7) / 41) * Math.max(1, Math.floor((h + 7) / 41))), a = n.length > m ? n.slice(0, m - 1) : n, q = a.length + (n.length > m ? 1 : 0), off = S.muted || S.deaf; let f = 0;
    for (let c = 1; c <= q; c++) { const r = Math.ceil(q / c); f = Math.max(f, Math.min((w - 9 * (c - 1)) / c, (h - 9 * (r - 1)) / r, 76)); }
    put($('#mini'), `<header><b class="el"><span data-nt>${esc(A.room(v)?.name || '')}</span> <small class="num" data-t="${v}">${fmt(secs(v))}</small></b><small class="el" data-talk></small></header><div class="pp" style="--f:${(Math.max(26, Math.floor(f) - 1) / 16).toFixed(3)}rem">${a.map((x) => `<button type="button" data-a="who:${x}" title="${esc(uo(x).name)}" aria-label="${esc(uo(x).name)}">${face(x, 0, 0, 1)}</button>`).join('')}${n.length > a.length ? `<span class="pnn">+${n.length - a.length}</span>` : ''}${n.length ? '' : '<small>Никого нет</small>'}</div><footer>${S.voiceRoom ? ib('mic', off ? 'micOff' : 'mic', off ? 'Включить микрофон' : 'Выключить микрофон', off ? 'off' : '') + ib('deaf', S.deaf ? 'headOff' : 'head', S.deaf ? 'Включить звук' : 'Выключить звук', S.deaf ? 'off' : '') + ib('leave', 'hang', 'Выйти', 'red') : btn('join:' + v, 'Зайти', 'go', 'phone')}</footer>`);
  }

  // ---------- всё вместе ----------
  let theme = '';
  function applyLook() {
    const look = LOOKS.some((x) => x[0] === ui('look')) ? ui('look') : 'ink', acc = ui('acc'); B.dataset.look = look; R.dataset.size = ui('size');
    if (acc) { B.style.setProperty('--accent', acc); B.style.setProperty('--accent-ink', '#fff'); } else { B.style.removeProperty('--accent'); B.style.removeProperty('--accent-ink'); }
    const cs = getComputedStyle(B), t = { color: cs.getPropertyValue('--ink').trim(), symbol: look === 'day' ? '#4a5160' : '#b9bec9', height: Math.round(rem() * (ui('view') === 'isle' && !G.nar ? 3.9 : 3)), light: look === 'day' }, k = JSON.stringify(t);
    if (k !== theme) { theme = k; zv.theme?.(t); }
  }
  const HP = () => ({ put, ico, face, ago, btn, sg, nt, bt, G });
  let was = false;
  function render() {
    if (!S.cfg.audio) return; clearTimeout(soonT); soonT = 0; geom(); const D = B.dataset, set = (k, v) => (v ? (D[k] = v === true ? '' : v) : delete D[k]);
    flip(() => {
      applyLook();
      set('mini', G.mini); set('rail', G.rail && G.col); set('nar', G.nar ? (G.home ? 'home' : V.page ? 'in' : V.list ? 'list' : 'in') : ''); const st = $('#app').style;
      st.setProperty('--nw', G.nav / 16 + 'rem'); st.setProperty('--mw', (G.nav || (G.rail ? 60 : 236)) / 16 + 'rem'); const cw = V.cw || ui('cw'), sh = V.sh || ui('sh'); st.setProperty('--cw', (cw ? clamp(320, cw, G.cw - 340) : G.mode ? clamp(330, G.cw * .27, 480) : clamp(420, G.cw * .42, 760)) / 16 + 'rem'); if (sh) st.setProperty('--sh', sh + '%'); else st.removeProperty('--sh');
      if (G.mini) return mini();
      set('view', G.V); set('home', G.home); set('edit', V.edit); set('solo', G.solo); set('col', G.col); set('dm', !V.page && G.p?.dm); set('p', V.page || (G.fo ? 'forum' : '')); $('.nav').hidden = !G.col; const sh_ = $('.sheet'); if (!V.page && G.V === 'cards' && G.p && !G.p.dm) sh_.dataset.f = 'c:' + (G.tp?.up.id || S.sel); else delete sh_.dataset.f;
      if (top_()) lgK = ''; lgFit(); nav(); dock(); head(); $('#body').hidden = !!V.page || G.fo; $('#page').hidden = !V.page && !G.fo;
      panel(); if (G.home) home(); else if (V.page === 'events') events(); else if (G.fo) T().page(HP(), G.p); // список людей раньше: от него зависит ширина карточек
      stage(); if (!V.page) wall(); $('#cgrip').hidden = !G.side || G.solo;
      put($('#tabs'), !G.nar ? '' : [['rooms', 'home', 'Комнаты', nbn(sum(S.rooms))], ['dms', 'chat', 'Личные', nbn(sum(S.dms))], ['events', 'cal', 'События', ''], ['set', 'gear', 'Настройки', '']].map(([k, i, t, n]) => `<button type="button" data-a="tab:${k}" aria-current="${(V.page === 'events' ? 'events' : V.dms ? 'dms' : 'rooms') === k}">${ico(i, 22)}<span>${t}</span>${n}</button>`).join(''));
      fit(); say();
    });
    if (S.me) V.first = 0; if (V.pop) pop();
    const c = chatOn(); if (c && !was && S.sel && S.me) A.shown(); was = c;
  }
  let soonT = 0; const soon = () => { if (!soonT) soonT = setTimeout(render, 0); };
  // высота нижней панели и плашек над ней: под них сдвигаются уведомления и окно комнаты
  const hs = new ResizeObserver((l) => l.forEach((e) => { const n = e.target.classList.contains('notes'), h = Math.round(e.borderBoxSize?.[0]?.blockSize ?? e.contentRect.height); B.style.setProperty(n ? '--nh' : '--barh', (n && h ? h + 8 : h) + 'px'); })); hs.observe($('.notes')); hs.observe($('#vpanel'));
  let rz = 0; addEventListener('resize', () => { cancelAnimationFrame(rz); rz = requestAnimationFrame(() => { V.noanim = true; if (V.pop && !(MOBILE && document.activeElement?.closest?.('#popv'))) { V.pop = null; pop(); } render(); V.noanim = false; }); });

  // кто говорит: меняется только класс, волны и подсветку рисует видеокарта. Подписей «Говорит …» нет: они бегали и мешали
  function talkTxt() {
    for (const e of $$('[data-talk]')) { const id = e.closest('.talk, .hd') ? S.sel : S.voiceRoom || vr0(), l = ins(id), t = l.length > 1 || !S.voiceRoom ? (l.length ? `${ppl(l.length)} в разговоре` : 'Никого нет') : 'Вы здесь одни'; if (e._t !== t) { e._t = t; e.textContent = t; } }
  }
  function say() { for (const e of $$('[data-w]')) e.classList.toggle('say', S.speaking.has(e.dataset.w)); talkTxt(); }
  setInterval(() => { if (document.hidden) return; for (const e of $$('[data-t]')) { const t = fmt(secs(e.dataset.t)); if (e.textContent !== t) e.textContent = t; } const r = $('[data-rec]'); if (r && S.rec2) r.textContent = fmt(Math.floor((Date.now() - S.rec2.since) / 1000)); }, 1000);
  // полоски громкости: десять раз в секунду, а не на каждый кадр монитора, иначе разговор ест процессор
  setInterval(() => { if (document.hidden || still.matches || !S.speaking.size) return; for (const e of $$('.say .bars i')) e.style.transform = `scaleY(${(.25 + Math.random() * .75).toFixed(2)})`; }, 100);
  setInterval(() => { if (document.hidden || !V.pop) return; for (const e of $$('[data-lv]')) e.style.transform = `scaleX(${clamp(.02, (A.mic.level + 80) / 70, 1).toFixed(2)})`; }, 120);

  // ---------- настройки «Внешний вид» и выбор аватарки ----------
  const thm = ([k, t, d]) => `<button type="button" class="th" data-a="look:${k}" aria-pressed="${ui('look') === k}"><span data-look="${k}"><span class="a"><i></i><i></i><i></i></span><span class="b"><i></i><i></i></span><span class="c"><i></i><i></i><i></i></span></span>${t}${d ? `<small data-nt>${d}</small>` : ''}</button>`;
  const lookHtml = () => `<h2>Внешний вид</h2><div class="blk"><h3>Расположение</h3><div class="ths vws">${Object.entries(VIEWS).map(([k, [t, h]]) => `<button type="button" class="th" data-a="view:${k}" aria-pressed="${ui('view') === k}"><span class="wf w-${k}">${'<i></i>'.repeat({ list: 6, tabs: 7, cards: 7, lobby: 7, isle: 6 }[k])}</span>${t}<small>${h}</small></button>`).join('')}</div></div><div class="blk"><h3>Спокойные темы</h3><div class="ths">${LOOKS.slice(0, CALM).map(thm).join('')}</div></div><div class="blk"><h3>Игровые темы</h3><div class="ths">${LOOKS.slice(CALM).map(thm).join('')}</div></div><div class="blk"><h3>Удобство</h3>${opt('Главный цвет', '', `<div class="dots">${COL.map((c) => `<button type="button" style="--k:${c}" data-a="acc:${c}" aria-pressed="${ui('acc') === c}" aria-label="Цвет"></button>`).join('')}<button type="button" class="btn sm" data-a="acc:">Из темы</button></div>`)}${opt('Размер', '', sg('size', ui('size'), [['s', 'Мельче'], ['m', 'Обычный'], ['l', 'Крупнее']]))}${MOBILE ? '' : opt('Чат во время разговора', 'Сам выбирает по ширине окна', sg('spl', ui('split') || '', [['', 'Сам'], ['side', 'Сбоку'], ['top', 'Снизу']]))}${opt('Картинки комнат', 'Фон карточек и чатов. Выключите, если мешает', tg('opt:art', ui('art')))}${opt('Рисунок игровой темы под чатом', 'Еле заметный', tg('opt:wall', ui('wall')))}</div>`;
  const heroes = () => { const n = (k) => HK[k][1].split(' ').map((x) => 'n-' + x), all = ['war', 'myth', 'fut', 'pet', 'tank', 'maple'].flatMap(n); return V.hk === 'all' ? all : V.hk === 'old' ? OLD : V.hk === 'myth' ? [...n('myth'), ...n('maple')] : n(V.hk); };
  const avHtml = () => { const a = avOf(S.me); return `<div class="chs">${[['all', 'Все'], ...['war', 'myth', 'fut', 'pet', 'tank'].map((k) => [k, HK[k][0]]), ['old', 'Портреты']].map(([k, t]) => `<button type="button" class="btn sm" data-a="hk:${k}" aria-pressed="${V.hk === k}">${t}</button>`).join('')}</div><div class="hs"><button type="button" class="own" data-a="ownav">${ico('plus')}<span>Загрузить</span></button>${S.me.pic ? `<button type="button" data-a="hero:p" aria-pressed="${a === 'p'}" aria-label="Ваша картинка"><img src="${S.me.pic}" alt=""></button>` : ''}<button type="button" class="ltr" data-a="hero:c" aria-pressed="${a === 'c' || !a}" aria-label="Буквы на цвете" style="--c:${esc(S.me.color)}">${ini(S.me)}</button>${heroes().map((h) => `<button type="button" data-a="hero:h:${h}" aria-pressed="${a === 'h:' + h}" aria-label="Аватарка"><img src="hero/${h}-m.webp" alt="" loading="lazy"></button>`).join('')}</div>`; };
  const tabs = () => { const l = $('#look-tab'), a = $('#av-pick'), p = $('#pf-av'); if (l) put(l, lookHtml()); if (a) put(a, avHtml()); if (p) put(p, pic(S.me, '')); };

  // ---------- своя картинка: выбрать, подвинуть, приблизить ----------
  let CR = null, up = '';
  const cropSrc = () => { const { im, z } = CR, s = Math.min(im.width, im.height) / z; CR.x = clamp(s / 2, CR.x, im.width - s / 2); CR.y = clamp(s / 2, CR.y, im.height - s / 2); return [CR.x - s / 2, CR.y - s / 2, s, s]; };
  const paint = (c, s) => { c.width = c.height = s; const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(CR.im, ...cropSrc(), 0, 0, s, s); return c; };
  function cropDraw() { if (!CR || !$('#cc')) return; paint($('#cc'), 560); for (const c of $$('.cps canvas')) paint(c, 112); }
  const ME = { title: 'Ваша аватарка', back: 'profile', s: 320, cap: ['В разговоре', 'В чате', 'В списке'], set(d) { A.setAvatar('p', d); A.toast('Аватарка поставлена', 'ok'); } };
  let CT = ME;
  function cropDlg(im, to = ME) {
    const again = to.back && (to !== ME || !!$('.settings')); CT = to; CR = { im, z: 1, x: im.width / 2, y: im.height / 2 }; V.pop = null; pop();
    A.openModal(`<div class="dlg crop"><h3>${to.title}</h3><div class="crp"><canvas id="cc" aria-label="Подвиньте картинку"></canvas></div><label class="zm">${ico('pic', 14)}<input type="range" id="cz" min="0" max="100" value="0" data-r="crop" style="--p:0%" aria-label="Приблизить">${ico('pic', 22)}</label><div class="cps"><span><canvas style="--s:5rem"></canvas><small>${to.cap[0]}</small></span><span><canvas style="--s:2.25rem"></canvas><small>${to.cap[1]}</small></span><span><canvas style="--s:1.4rem"></canvas><small>${to.cap[2]}</small></span></div><div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button><button type="button" class="btn primary" data-a="cropok">Поставить</button></div></div>`, { onClose: () => { CR?.im.close?.(); CR = null; if (again) setTimeout(() => A.openSettings(to.back), 0); } });
    cropDraw();
  }
  const zoom = (z) => { CR.z = clamp(1, z, 5); const r = $('#cz'), v = (CR.z - 1) / 4 * 100; r.value = v; r.style.setProperty('--p', v + '%'); cropDraw(); };
  const toBlob = (c, q) => new Promise((ok) => c.toBlob(ok, 'image/webp', q));
  async function pick(f, to) {
    if (!f) return; let im; try { im = await createImageBitmap(f, { imageOrientation: 'from-image' }); } catch { return A.toast('Картинка не открылась. Попробуйте JPG или PNG', 'warn'); }
    if (to === 'me') return cropDlg(im); if (to?.set) { to.go = 1; cropDlg(im, to); to.go = 0; return; }
    const k = Math.min(1, 1920 / Math.max(im.width, im.height)), c = document.createElement('canvas'); c.width = Math.round(im.width * k); c.height = Math.round(im.height * k); c.getContext('2d').drawImage(im, 0, 0, c.width, c.height); im.close?.(); const b = await toBlob(c, .84);
    try { const m = await A.upload({ file: b, name: 'fon.webp', mime: 'image/webp', w: c.width, h: c.height }); setBg(to, { f: m.id, d: raw(to)?.dm || to.startsWith('dm_') ? 60 : 30 }); render(); } catch (e) { A.toast(`Картинка не загрузилась: ${e.message}`, 'warn'); }
  }
  // картинка сервера: своя с обрезкой, готовая или снова буквы. Храним маленькую — она ездит вместе с названием
  let SP_ = null; const small = (c) => { for (const q of [.88, .75, .6]) { const d = c.toDataURL('image/webp', q); if (d.length < 46000) return d; } return ''; };
  function srvPic(o) {
    SP_ = { ...o, s: 144, cap: ['Крупно', 'В меню', 'Наверху'], set: (d) => { o.set(d); } }; V.pop = null; pop();
    const all = ['war', 'myth', 'fut', 'pet', 'tank', 'maple'].flatMap((k) => HK[k][1].split(' ').map((x) => 'n-' + x));
    A.openModal(`<div class="dlg spd"><h3>${o.title}</h3><p>${esc(o.text)}</p><div class="hs sc"><button type="button" class="own" data-a="spic:up">${ico('plus')}<span>Загрузить</span></button><button type="button" class="ltr" data-a="spic:no" aria-pressed="${!o.has}" aria-label="Без картинки">${o.letter}</button>${WALLS.map((w) => `<button type="button" data-a="spic:w:${w}" aria-label="Готовая картинка"><img src="img/bg/${w}-t.webp" alt="" loading="lazy"></button>`).join('')}${all.map((h) => `<button type="button" data-a="spic:h:${h}" aria-label="Готовая картинка"><img src="hero/${h}-m.webp" alt="" loading="lazy"></button>`).join('')}</div><div class="dlg-btns"><button type="button" class="btn" data-close>Закрыть</button></div></div>`, { onClose: () => { if (SP_?.back && !SP_.go) setTimeout(() => A.openSettings(SP_.back), 0); } });
  }
  async function spic(k, n) {
    const o = SP_; if (!o) return; if (k === 'up') { up = o; $('#pic-in').click(); return; }
    let d = ''; if (k !== 'no') { const im = new Image(); im.src = k === 'w' ? `img/bg/${n}-s.webp` : `hero/${n}.webp`; try { await im.decode(); } catch { return; } const c = document.createElement('canvas'), s = Math.min(im.width, im.height), x = (c.width = c.height = o.s, c.getContext('2d')); x.imageSmoothingQuality = 'high'; x.drawImage(im, (im.width - s) / 2, (im.height - s) * .3, s, s, 0, 0, o.s, o.s); d = small(c); }
    o.set(d); A.closeModal();
  }
  $('#pic-in').addEventListener('change', (e) => { const f = e.target.files[0]; e.target.value = ''; pick(f, up); });
  addEventListener('wheel', (e) => { if (e.target.id === 'cc') { e.preventDefault(); zoom(CR.z * (e.deltaY < 0 ? 1.1 : .91)); } const i = e.target.closest?.('.isle,.ism'); if (i && !V.pop && performance.now() - (V.wh || 0) > 260) { V.wh = performance.now(); run('step:' + (e.deltaY > 0 ? 1 : -1)); } }, { passive: false });
  let cm = null; addEventListener('pointerdown', (e) => { if (e.target.id === 'cc') { cm = [e.clientX, e.clientY, CR.x, CR.y]; e.target.setPointerCapture(e.pointerId); } }); addEventListener('pointermove', (e) => { if (!cm || !CR) return; const k = cropSrc()[2] / $('#cc').clientWidth; CR.x = cm[2] - (e.clientX - cm[0]) * k; CR.y = cm[3] - (e.clientY - cm[1]) * k; cropDraw(); }); addEventListener('pointerup', () => (cm = null));
  // картинку можно бросить прямо на карточку (в «Оформлении») или в окно профиля
  document.addEventListener('drop', (e) => { const f = e.dataTransfer?.files?.[0]; if (!f || !/^image\//.test(f.type)) return; const c = V.edit && e.target.closest('#hg > .hc[data-room]'); if (c && A.canManage(A.room(c.dataset.room))) { e.preventDefault(); pick(f, c.dataset.room); } else if (e.target.closest('#av-pick, .mez')) { e.preventDefault(); pick(f, 'me'); } });

  // ---------- поиск по всему: Ctrl K ----------
  let fq = '', fr = [];
  function results() {
    const q = fq.trim().toLowerCase(), hit = (t) => !q || String(t || '').toLowerCase().includes(q), g = (t, a) => (a.length ? `<h6>${t}</h6>${a.join('')}` : '');
    const people = A.allPeople().filter((x) => hit(x.u.name)).slice(0, q ? 30 : 6);
    return g('Комнаты', S.rooms.filter((r) => hit(r.name)).map((r) => mi('open:' + r.id, icoOf(r), nt(r.name), ins(r.id).length ? ppl(ins(r.id).length) : '')))
      + (q ? g('Темы', [...S.topics.values()].filter((t) => hit(t.title)).sort((a, b) => (b.lastTs || b.ts) - (a.lastTs || a.ts)).slice(0, 8).map((t) => mi('open:' + t.id, 'topics', nt(t.title), nt(raw(t.up)?.name || '')))) : '')
      + g('Группы', dms().filter((r) => r.group && hit(r.name)).map((r) => mi('open:' + r.id, 'users', nt(r.name))))
      + g('Люди', people.map(({ u, on, srv }) => `<button type="button" class="mi" data-a="dm:${u.id}:${srv || ''}">${face(u, 28)}<span data-nt>${esc(u.name)}</span><span class="r">${srv ? nt(A.srvTitle(srv)) : on ? 'в сети' : 'не в сети'}</span></button>`))
      + (q.length > 1 ? g('Сообщения', fr.slice(0, 8).map((m) => `<button type="button" class="mi" data-go="${esc(m.room)}" data-mid="${m.id}">${face(m.author, 28)}<span class="el"><small data-nt>${esc(m.author.name)}, ${esc(A.room(m.room)?.name || '')}</small>${m.poll ? `📊 ${nt(m.poll.q)}` : m.text ? nt(U.plain(m.text)) : m.voice ? 'Голосовое сообщение' : nt(m.files?.[0]?.name || '')}</span><span class="r">${ago(m.ts)}</span></button>`)) : '')
      + g('Настройки', [['look', 'Внешний вид, темы', 'pic'], ['profile', 'Профиль, аватарка', 'users'], ['voice', 'Звук, микрофон, шум', 'mic'], ['app', 'Окно, уведомления', 'mini'], ['server', 'Сервер, приглашения', 'home'], ['help', 'Помощь', 'chat']].filter((x) => (q ? hit(x[1]) : false)).map(([k, t, i]) => mi('set:' + k, i, t)))
      || '<p class="sys">Ничего не нашлось</p>';
  }
  const askSrv = U.debounce(() => { const q = fq.trim(); if (q.length > 1) A.net.send({ t: 'search', q }); }, 250);
  A.net.on('search', (m) => { if (!$('#fr') || m.room || m.q !== fq.trim().toLowerCase()) return; fr = m.results; put($('#fr'), results()); });
  function findDlg() { fq = ''; fr = []; V.pop = null; pop(); A.openModal(`<div class="dlg find-dlg" role="dialog" aria-label="Поиск"><label class="q">${ico('search')}<input id="fq" placeholder="Комната, человек, сообщение или настройка" autocomplete="off" spellcheck="false" aria-label="Поиск" autofocus><button type="button" class="ib" data-close aria-label="Закрыть" title="Закрыть">${ico('x')}</button></label><div class="rs sc" id="fr"></div></div>`); put($('#fr'), results()); $('#fq').focus(); }

  // ---------- оформление комнат ----------
  const sendBg = {};
  function setBg(k, bg, later) {
    const r = raw(k); if (!r) return; if (bg) r.bg = bg; else delete r.bg;
    clearTimeout(sendBg[k]); const go = () => A.net.send(k.startsWith('dm_') ? { t: 'dm_bg', room: k, bg } : { t: 'room_update', id: k, bg }); if (later) sendBg[k] = setTimeout(go, 400); else go();
  }
  const renT = {};
  const snap = () => ({ lay: JSON.parse(JSON.stringify(layAll(1))), hid: [...(homeOf().hid || [])] });

  // ---------- действия ----------
  const el_ = (el, q) => (el?.isConnected ? el : $(q)) || $('#v-more') || B;
  const ACT = {
    async open(k) { V.pop = null; pop(); A.closeModal(); if (!V.page && S.sel === k && !(G.nar && V.list) && A.canUse(A.room(k))) return; await A.selectRoom(k); return 1; },
    async join(k) { V.pop = null; pop(); await A.selectRoom(k); if (S.sel === k && vc(A.room(k)) && A.canUse(A.room(k))) A.joinVoice(k); return 1; },
    newtopic(id) { V.pop = null; pop(); T().newTopic(id); return 1; }, tsort(k) { T().F.sort = k; }, tall(id) { A.net.send({ t: 'topics', room: id }); return 1; },
    async joinv(k) { await A.selectRoom(k); A.joinVoice(k, { video: true }); return 1; },
    dm(id, srv) { A.closeModal(); V.pop = null; pop(); A.openPerson(id, srv); return 1; },
    leave() { A.leaveVoice(); return 1; }, mic() { A.setMuted(!S.muted); return 1; }, deaf() { A.setDeaf(!S.deaf); return 1; }, quiet() { A.setQuiet(!S.quiet); if (V.pop) pop(); return 1; }, cam() { if (S.cam) A.stopCam(); else A.startCam(); return 1; },
    share() { V.pop = null; pop(); if (S.share) A.stopShare(); else A.openSharePicker(); return 1; }, film(_, __, el) { V.pop = null; pop(); $('#vt-wt')?.click(); return 1; }, rec() { V.pop = null; pop(); $('#vt-rec')?.click(); return 1; },
    sounds(_, __, el) { V.pop = null; pop(); A.boardMenu($('#v-more')?.offsetWidth ? $('#v-more') : $('#vt-sb')); return 1; },
    status(_, __, el) { A.statusMenu(el); return 1; }, settings() { V.pop = null; pop(); A.openSettings(); return 1; }, set(t) { V.pop = null; pop(); A.openSettings(t); return 1; }, srvgo(id) { V.pop = null; pop(); A.goServer(id); return 1; }, srv() { V.pop = null; pop(); A.serverMenu($('#srv-pick') || $('.isle')); return 1; },
    async watch(id) { if (S.sel !== S.voiceRoom || V.page) await A.selectRoom(S.voiceRoom); A.openWatch(id); return 1; }, skip(id) { V.skip.add(id); },
    who(id, _, el) { if (isMe({ id })) A.statusMenu(el); else A.userPop(el, id); return 1; },
    find() { findDlg(); return 1; }, search() { V.pop = null; pop(); A.searchDialog(); return 1; }, pins() { V.pop = null; pop(); A.pinsDialog(); return 1; }, pin(id) { A.jumpTo(id); return 1; },
    fav() { V.pop = null; pop(); const r = A.room(S.sel); if (r?.dm && !r.group) A.toggleFav(r.with); return 1; }, group(id) { V.pop = null; pop(); A.groupDialog(id ? [id] : undefined); return 1; }, grpmenu() { V.pop = null; pop(); A.groupMenu($('#h-more'), A.room(S.sel)); return 1; }, roommenu(id) { V.pop = null; pop(); A.roomMenu($('#h-more'), A.room(id)); return 1; }, invite() { V.pop = null; pop(); A.inviteDialog(A.room(S.sel)?.dm ? undefined : G.tp?.up.id || S.sel); return 1; },
    gather(id) { V.pop = null; pop(); A.closeModal(); A.plus.gDialog(id || undefined); return 1; }, ntf(id, v) { A.plus.setNtf(id, v); }, mom() { V.pop = null; pop(); A.plus.momToggle(); return 1; }, momsave() { V.pop = null; pop(); A.plus.momSave(); return 1; },
    newroom() { V.pop = null; pop(); A.newRoomDialog(); return 1; }, newev() { A.eventDialog(); return 1; }, newdm(_, __, el) { A.openMenu(el, [{ label: 'Написать человеку', icon: 'chat', fn: findDlg }, { label: 'Новая группа — чат и звонок на несколько человек', icon: 'userPlus', fn: () => A.groupDialog() }]); return 1; },
    img(id, _, el) { A.openLightbox(id, el.dataset.name || ''); return 1; }, async photo(r, m) { await A.goMsg(r, m); return 1; },
    go(id) { A.net.send({ t: 'event_go', id }); return 1; }, evmenu(id, _, el) { A.eventMenu(el, id); return 1; }, evgo(id) { const e = $('#ev-' + CSS.escape(id)); e?.scrollIntoView({ block: 'center' }); e?.animate([{ background: 'rgb(var(--veil) / .14)' }, {}], 900); return 1; },
    home() { V.pop = null; V.page = 'home'; V.list = true; V.dms = false; V.edit = false; }, events() { V.pop = null; V.page = V.page === 'events' && !G.nar ? (ui('view') === 'cards' ? 'home' : null) : 'events'; V.list = false; V.edit = false; }, close() { V.edit = false; if (G.nar) V.list = true; V.page = ui('view') === 'cards' ? 'home' : null; }, back() { if (G.tp && !V.page) { A.selectRoom(G.tp.up.id); return 1; } V.edit = false; V.list = true; V.panel = G.nar ? null : V.panel; V.page = ui('view') === 'cards' && !(G.nar && V.dms) ? 'home' : null; },
    dms() { const a = dms(); V.dms = true; if (G.nar) { V.page = null; V.list = true; return; } const t = (V.dml && a.find((r) => r.id === V.dml)) || a.find((r) => unr(r.id)) || a[0]; if (!t) { findDlg(); return 1; } A.selectRoom(t.id); return 1; },
    tab(k) { V.pop = null; V.edit = false; V.panel = null; if (k === 'set') { A.openSettings(); return 1; } if (k === 'events') { V.page = 'events'; V.list = false; return; } V.dms = k === 'dms'; V.list = true; V.page = null; if (G.isle && k === 'dms') { V.pop = ['isle']; } },
    split() { setUi({ split: G.side ? 'top' : 'side' }); }, spl(v) { setUi({ split: v || null }); }, panel() { V.pop = null; V.panel = !G.panel; }, grow() { V.grow = !G.big; S.stageBig = false; }, big() { S.stageBig = !S.stageBig; }, nochat() { V.nochat = !V.nochat; },
    step(d) { const l = [...S.rooms.filter(A.canUse), ...dms()], i = l.findIndex((r) => r.id === S.sel); if (l.length) A.selectRoom(l[(i + +d + l.length) % l.length].id); return 1; },
    pop(n, a, el) { if (el && !el.closest('#popv')) anc = el.getBoundingClientRect(); const s = V.pop; V.pop = s && s[0] === n && (s[1] || '') === (a || '') ? null : [n, a]; if (V.pop && (n === 'mic' || n === 'ear')) { A.listDevices().then((d) => { V.devs = d; if (V.pop?.[0] === n) pop(); }); if (n === 'mic') { V.micOn = true; A.mic.use('pop'); } } pop(1); return 1; },
    dev(kind, i) { const d = V.devs?.[kind]?.[+i]; if (d) A.updateAudio(kind === 'inputs' ? { inputId: d.id } : { outputId: d.id }); }, ns(v) { A.updateAudio({ ns: v }); },
    view(v) { V.pop = null; V.panel = null; V.edit = false; V.dms = false; V.nochat = false; setUi({ view: v, split: null }); V.page = v === 'cards' ? 'home' : null; V.list = true; }, look(k) { setUi({ look: k, acc: null }); }, acc(...c) { setUi({ acc: c[0] || null }); }, size(s) { setUi({ size: s }); }, opt(k) { setUi({ [k]: !ui(k) }); },
    hk(k) { V.hk = k; }, hero(a, h) { A.setAvatar(h ? `${a}:${h}` : a); }, ownav() { up = 'me'; $('#pic-in').click(); return 1; },
    async cropok() { const c = paint(document.createElement('canvas'), CT.s), d = CT === ME ? c.toDataURL('image/webp', .9) : small(c); CT.set(d); A.closeModal(); return 1; }, spic(k, n) { spic(k, n); return 1; },
    // оформление главного экрана
    edit() { V.pop = null; if (ui('view') !== 'cards') setUi({ view: 'cards' }); V.draft = snap(); V.before = { ...snap(), rm: Object.fromEntries(S.rooms.map((r) => [r.id, { name: r.name, icon: r.icon || '', bg: r.bg || null }])) }; V.page = 'home'; V.list = true; V.dms = false; V.edit = true; V.panel = null; },
    done() { V.pop = null; const h = { lay: V.draft.lay.map(({ k, w, h }) => ({ k, w, h })), hid: V.draft.hid }; if (S.info) S.info.home = h; A.net.send({ t: 'home_set', home: h }); V.edit = false; V.draft = null; A.toast('Сохранено, так увидят все', 'ok'); },
    undo() { V.pop = null; for (const r of S.rooms) { const o = V.before.rm[r.id]; if (!o) continue; const p = {}; if (o.name !== r.name) p.name = r.name = o.name; if (o.icon !== (r.icon || '')) { p.icon = o.icon; r.icon = o.icon || undefined; } if (JSON.stringify(o.bg) !== JSON.stringify(r.bg || null)) { clearTimeout(sendBg[r.id]); p.bg = o.bg; r.bg = o.bg || undefined; } if (Object.keys(p).length) A.net.send({ t: 'room_update', id: r.id, ...p }); } V.edit = false; V.draft = null; },
    deflay() { V.pop = null; V.draft = { lay: defLay(), hid: [] }; }, sz(k, v) { [lay(k).w, lay(k).h] = v.split('x').map(Number); }, hide(k) { V.draft.hid.push(k); V.pop = null; }, show(k) { V.pop = null; V.draft.hid = V.draft.hid.filter((x) => x !== k); if (!lay(k)) V.draft.lay.push({ k, w: 4, h: 2 }); }, tpl(n) { const p = V.draft.lay.filter((x) => PERS[x.k]).map((x) => ({ k: x.k, w: 6, h: 1 })); V.draft.lay = [...TPL[n][1](S.rooms.map((r) => r.id)), ...p]; },
    ccol(k, c) { const b = raw(k)?.bg; setBg(k, b?.c === c ? null : { c, d: 40 }); }, cbg(k, p) { setBg(k, p ? { p, d: k.startsWith('dm_') ? 60 : 30 } : k.startsWith('dm_') ? null : { n: 1 }); }, cown(k) { up = k; $('#pic-in').click(); return 1; }, cic(k, i) { const r = raw(k); if (r) r.icon = i; A.net.send({ t: 'room_update', id: k, icon: i }); },
  };
  function run(a, el) {
    const [n, ...x] = a.split(':'), f = ACT[n]; if (!f) return; const r = f(x[0], x[1], el);
    if (r === undefined || r === false) { render(); pop(); tabs(); }
  }
  addEventListener('click', (e) => { const b = e.target.closest?.('[data-a]'); if (!b || b.disabled || e.target.closest('[data-watch], [data-camfs], [data-focus], [data-rs], [data-g]')) return; if (V.edit && b.matches('.hc')) return; e.preventDefault(); run(b.dataset.a, b); });
  addEventListener('contextmenu', (e) => { if (V.edit) return; const r = e.target.closest?.('[data-room]'), ev = e.target.closest?.('[data-evm]'), w = e.target.closest?.('.chip[data-uid], .seat[data-uid], .tile[data-uid]'); if (w && !isMe({ id: w.dataset.uid })) { e.preventDefault(); A.userPop(w, w.dataset.uid); return; } if (r) { e.preventDefault(); const x = A.room(r.dataset.room); V.pop = null; pop(); if (x) A.roomMenu(r, x); } else if (ev) { e.preventDefault(); A.eventMenu(ev, ev.dataset.evm); } });
  addEventListener('dblclick', (e) => { const g = e.target.closest?.('[data-grip]'); if (g) { V[g.dataset.grip] = null; setUi({ [g.dataset.grip]: null }); render(); return; } const r = e.target.closest?.('.rw[data-room]'); if (r && !e.target.closest('button') && vc(raw(r.dataset.room))) A.joinVoice(r.dataset.room); });
  addEventListener('input', (e) => {
    const x = e.target; if (x.id === 'dq') { V.dq = x.value; nav(); }
    if (x.id === 'fq') { fq = x.value; put($('#fr'), results()); askSrv(); }
    if (x.dataset.ren) { const k = x.dataset.ren, v = x.value.trim(), r = raw(k); if (v && r) { r.name = v; homeCards(); clearTimeout(renT[k]); renT[k] = setTimeout(() => A.net.send({ t: 'room_update', id: k, name: v }), 600); } }
    if (!x.dataset.r) return; const k = x.dataset.r; x.style.setProperty('--p', x.value / x.max * 100 + '%');
    if (k === 'dim') { const c = x.dataset.k, r = raw(c); if (r?.bg) { setBg(c, { ...r.bg, d: +x.value }, 1); $(`#hg > .hc[data-k="${CSS.escape(c)}"] .hb_`)?.style.setProperty('--d', x.value / 100); if (c === S.sel && !V.page) wall(); } }
    else if (k === 'crop') zoom(1 + x.value / 25); else if (k === 'master') { A.updateAudio({ master: x.value / 100 }); const v = $('[data-vv]'); if (v) v.textContent = x.value + '%'; } else if (k === 'quiet') { A.quietCfg({ quiet: +x.value }); const v = $('[data-vq]'); if (v) v.textContent = x.value + '%'; }
  });
  addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'KeyK' && S.me && !S.onboarding) { e.preventDefault(); return findDlg(); }
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.('[role="button"][data-a]')) { e.preventDefault(); return run(e.target.dataset.a, e.target); }
    if ($('#fr') && ['ArrowDown', 'ArrowUp', 'Enter'].includes(e.key)) { const l = $$('#fr .mi'), i = l.findIndex((x) => x.classList.contains('k')); e.preventDefault(); if (e.key === 'Enter') return (l[i] || l[0])?.click(); if (!l.length) return; l[i]?.classList.remove('k'); const n = l[(i + (e.key === 'ArrowDown' ? 1 : l.length - 1) + (i < 0 && e.key === 'ArrowUp' ? 1 : 0)) % l.length]; n?.classList.add('k'); n?.scrollIntoView({ block: 'nearest' }); }
  });
  // края, за которые можно потянуть; двойное нажатие возвращает как было
  addEventListener('pointerdown', (e) => {
    const g = e.target.closest?.('[data-grip]'); if (!g) return; e.preventDefault(); g.setPointerCapture(e.pointerId); g.classList.add('drag'); V.noanim = true; const k = g.dataset.grip, r = $('#body').getBoundingClientRect(), z = 16 / rem();
    const mv = (v) => { if (k === 'nw') V.nw = clamp(220, v.clientX * z, 440); if (k === 'cw') V.cw = clamp(320, (r.right - v.clientX) * z, 1000); if (k === 'sh') V.sh = clamp(22, (v.clientY - r.top) / r.height * 100, 80); render(); };
    const end = () => { g.classList.remove('drag'); V.noanim = false; removeEventListener('pointermove', mv); removeEventListener('pointerup', end); if (V[k]) { setUi({ [k]: Math.round(V[k]) }); V[k] = null; } }; addEventListener('pointermove', mv); addEventListener('pointerup', end);
  });

  return {
    V, render, soon, dock, say, fit, pic, tabs, heroes, srvPic, geom: () => G,
    chatOn,
    // открыли комнату или чат
    opened(id) { V.page = null; V.list = false; V.dms = !!A.room(id)?.dm; if (V.dms) V.dml = id; V.edit = false; if (G.over) V.panel = null; },
    reset() { V.page = ui('view') === 'cards' ? 'home' : null; V.list = true; V.dms = false; V.edit = false; V.draft = null; V.pop = null; V.first = 1; pop(); },
    esc() { if (V.pop) { V.pop = null; pop(); return true; } if (V.edit) { run('done'); return true; } if (G.over && G.panel) { V.panel = false; render(); return true; } if (V.page === 'events') { run('close'); return true; } return false; },
    back() { if (V.pop) { V.pop = null; pop(); return true; } if (V.edit) { run('undo'); return true; } if (G.panel && G.nar) { V.panel = null; render(); return true; } if (S.stageBig) { S.stageBig = false; render(); return true; } if (G.nar && (V.page === 'events' || !V.list)) { run(V.page === 'events' ? 'close' : 'back'); return true; } if (G.nar && V.dms) { run('tab:rooms'); return true; } return false; },
  };
}
