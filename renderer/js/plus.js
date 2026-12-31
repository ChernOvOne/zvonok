// Rumpus — то, что надстроено над комнатами и чатом: упоминания, уведомления по комнатам, «Собрать в игру»,
// карточки ссылок, «Момент» и рисование на трансляции. Общее состояние S и помощники приходят из app.js.
import { icon } from './icons.js';
import * as U from './util.js';
import { createInk } from './ink.js';
import { pack } from './ogg.js';

const esc = U.esc;
const $ = (s, r = document) => r.querySelector(s);

export function createPlus(A) {
  const { S, zv, MOBILE, net, mic, voice, sounds, toast } = A;
  const nameOf = (id) => S.users.find((u) => u.id === id)?.name || (S.members || []).find((m) => m.id === id)?.name || '';
  /** Сервер старше — нового не умеет, кнопки не показываем. */
  const srv = (v = '0.13.0') => !!S.info?.version && A.cmpVer(S.info.version, v) >= 0;

  // ---------- уведомления по комнатам: все, только упоминания, тишина ----------
  const NTF = [['all', 'Все сообщения'], ['at', 'Только упоминания'], ['off', 'Ничего']];
  const NTF_F = [['my', 'Мои темы и упоминания'], ['all', 'Все темы'], ['at', 'Только упоминания'], ['off', 'Ничего']];
  // у обсуждений без настройки шумят только темы, где вы пишете; у темы может быть и своя настройка
  function ntf(id, st = S.cfg) {
    const n = st?.notif || {}, up = A.upOf(id); if (!up) return n[id] || (A.isForum(id) ? 'my' : 'all');
    const f = n[id] || n[up] || 'my'; return f === 'my' ? (A.mineTopic(id, st) ? 'all' : 'at') : f;
  }
  function setNtf(id, v) {
    const n = { ...(S.cfg.notif || {}) }; if (v === (A.isForum(id) ? 'my' : A.upOf(id) ? '' : 'all')) delete n[id]; else n[id] = v;
    zv.cfgSet({ notif: null }); A.saveCfg({ notif: n }); A.updateUnread(); A.renderAll();
  }
  const ntfItem = (anchor, r, L = r.kind === 'forum' ? NTF_F : NTF) => ({ label: `Уведомления: ${L.find(([k]) => k === ntf(r.id))[1].toLowerCase()}`, icon: ntf(r.id) === 'off' ? 'bellOff' : 'bell', fn: () => A.openMenu(anchor, L.map(([k, t]) => ({ label: t, icon: k === 'off' ? 'bellOff' : k === 'at' ? 'at' : 'bell', on: ntf(r.id) === k, fn: () => setNtf(r.id, k) })), { head: `<div class="menu-head">Уведомления — «<span data-nt>${esc(r.name)}</span>»</div>` }) });
  /** Нужно ли шуметь об этом сообщении. */
  const loud = (id, hit, st) => { const k = ntf(id, st); return k === 'all' || (k === 'at' && hit); };

  // ---------- упоминания ----------
  const atMe = (m) => !!m.at && m.author.id !== S.me?.id && m.at.some((x) => x.id === '*' || x.id === S.me?.id);
  let AT = null; // открытая подсказка: { from, q, list, i }
  function atBox() { let b = $('#at-box'); if (!b) { b = document.createElement('div'); b.id = 'at-box'; b.className = 'at-box'; b.hidden = true; b.setAttribute('role', 'listbox'); $('#composer').prepend(b); b.onpointerdown = (e) => { const x = e.target.closest('[data-i]'); if (!x) return; e.preventDefault(); atPick(+x.dataset.i); }; } return b; }
  function atClose() { if (!AT) return; AT = null; const b = $('#at-box'); if (b) { b.hidden = true; b.innerHTML = ''; } }
  function atInput() {
    const ta = $('#msg'), r = A.room(S.sel); if (!srv() || !r) return;
    const pre = ta.value.slice(0, ta.selectionStart), m = /(?:^|[^\p{L}\p{N}_])@([^@\n]{0,24})$/u.exec(pre);
    if (!m || (r.dm && !r.group)) return atClose();
    const q = m[1].toLowerCase(), seen = new Set([S.me.id]), ppl = [];
    for (const u of r.group ? r.members : [...S.users, ...(S.members || [])]) if (!seen.has(u.id)) { seen.add(u.id); ppl.push({ id: u.id, name: nameOf(u.id) || u.name, on: S.users.some((x) => x.id === u.id), here: S.users.some((x) => x.id === u.id && x.voice === r.id) }); }
    const rank = (x) => (x.name.toLowerCase().startsWith(q) ? 0 : 4) + (x.here ? 0 : x.on ? 1 : 2);
    const list = ppl.filter((x) => x.name.toLowerCase().includes(q)).sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
    const all = globalThis.ZV_LANG?.lang === 'en' ? 'all' : globalThis.ZV_LANG?.lang === 'de' ? 'alle' : 'все';
    if (all.startsWith(q)) list.splice(q ? 0 : Math.min(3, list.length), 0, { id: '*', name: all });
    if (!list.length) return atClose();
    AT = { from: pre.length - m[1].length, end: pre.length, list: list.slice(0, 7), i: 0 }; atDraw();
  }
  function atDraw() {
    const b = atBox(); b.hidden = false;
    b.innerHTML = AT.list.map((x, i) => `<button type="button" role="option" data-i="${i}" aria-selected="${i === AT.i}">${x.id === '*' ? `<span class="at-all">${icon('at', 16)}</span><b data-nt>@${x.name}</b><small>Придёт уведомление каждому</small>` : `${A.avatar(S.users.find((u) => u.id === x.id) || (S.members || []).find((u) => u.id === x.id) || x, 26)}<b data-nt>${esc(x.name)}</b><small>${x.here ? 'в разговоре' : x.on ? 'в сети' : 'не в сети'}</small>`}</button>`).join('');
  }
  function atPick(i) { const x = AT?.list[i]; if (!x) return; const ta = $('#msg'), v = ta.value, t = `${x.name} `; ta.value = v.slice(0, AT.from) + t + v.slice(AT.end).replace(/^ /, ''); const p = AT.from + t.length; atClose(); ta.focus(); ta.setSelectionRange(p, p); A.autosize(); }
  /** Клавиши, пока подсказка открыта. true — клавиша наша. */
  function atKey(e) {
    if (!AT) return false;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { AT.i = (AT.i + (e.key === 'ArrowDown' ? 1 : AT.list.length - 1)) % AT.list.length; atDraw(); } else if (e.key === 'Enter' || e.key === 'Tab') atPick(AT.i); else if (e.key === 'Escape') atClose(); else return false;
    e.preventDefault(); e.stopPropagation(); return true;
  }

  // ---------- карточка ссылки ----------
  function linkHtml(m) {
    const l = m.link; if (!l) return '';
    return `<div class="lcard${l.img ? '' : ' np'}"><a href="${esc(l.url)}" data-ext title="${esc(l.url)}">${l.img ? `<img src="${A.fileUrl(l.img)}" alt="" loading="lazy" data-lci>` : ''}<span data-nt><small>${esc(l.site || '')}</small><b>${esc(l.title)}</b>${l.desc ? `<i>${esc(l.desc)}</i>` : ''}</span></a>${l.yt ? `<button type="button" class="btn small" data-lyt="${esc(l.yt)}">${icon('tv', 15)}Смотреть вместе</button>` : ''}</div>`;
  }
  document.addEventListener('error', (e) => { const i = e.target; if (i.matches?.('[data-lci]')) { i.closest('.lcard')?.classList.add('np'); i.remove(); } }, true);
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-lyt]'); if (!b) return;
    const go = () => net.send({ t: 'wt', act: 'set', kind: 'yt', vid: b.dataset.lyt, name: 'YouTube' });
    if (S.wt) return toast('Уже смотрите — закончить можно кнопкой над видео');
    if (S.voiceRoom) return go();
    const r = A.room(S.sel); if (!r || r.dm || r.kind) return toast('Сначала зайдите в голосовую комнату', 'warn');
    A.joinVoice(r.id).then(() => { if (S.voiceRoom === r.id) setTimeout(go, 400); });
  });

  // ---------- «Собрать в игру» ----------
  const ANS = [['go', 'Иду', 'check'], ['late', 'Через 15 минут', 'clock'], ['no', 'Пас', 'x']];
  const gathers = () => S.gathers || [];
  const goN = (g) => Object.values(g.ans).filter((a) => a.s !== 'no').length;
  const mine = (g) => g.ans[S.me?.id]?.s;
  const G_HID = new Set(); // спрятал плашку сам
  function gDialog(roomId) {
    const cur = A.room(roomId || S.sel), last = S.cfg.gameLast || [], rooms = S.rooms.filter((r) => A.canUse(r) && !r.kind), was = cur && !cur.dm && !cur.kind ? cur.id : 'tmp';
    let need = S.cfg.gameNeed || 4;
    A.openModal(`<form class="dlg gth" autocomplete="off"><h2>${icon('gamepad', 18)}Собрать в игру</h2>
      <label class="field"><span class="lbl">Во что играем</span><input class="txt" id="g-game" maxlength="60" list="g-list" value="${esc(S.game || last[0] || '')}" placeholder="Начните писать название" autofocus></label><datalist id="g-list" data-nt></datalist>
      ${last.length ? `<div class="chips" data-nt>${last.slice(0, 5).map((x) => `<button type="button" data-gg="${esc(x)}">${esc(x)}</button>`).join('')}</div>` : ''}
      <div class="field"><span class="lbl">Сколько нужно человек вместе с вами</span><div class="stepn" id="g-need" data-nt>${[2, 3, 4, 5, 6, 8, 10].map((n) => `<button type="button" data-n="${n}" class="${n === need ? 'sel' : ''}">${n}</button>`).join('')}</div></div>
      <label class="field"><span class="lbl">Где встречаемся</span><select class="select" id="g-room">${rooms.map((r) => `<option value="${r.id}"${r.id === was ? ' selected' : ''} data-nt>${esc(r.name)}</option>`).join('')}${A.canRooms() ? `<option value="tmp"${was === 'tmp' ? ' selected' : ''}>Новая комната, исчезнет после игры</option>` : ''}</select></label>
      <label class="field"><span class="lbl">Пара слов</span><input class="txt" id="g-note" maxlength="120" placeholder="Необязательно"></label>
      <span class="hint">Всем, кому открыта эта комната, придёт приглашение с кнопками «Иду», «Через 15 минут» и «Пас».</span>
      <div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button><button type="submit" class="btn primary">Позвать</button></div></form>`);
    zv.game?.names?.().then((l) => { const d = $('#g-list'); if (d) d.innerHTML = [...new Set([...last, ...l])].map((x) => `<option value="${esc(x)}">`).join(''); });
    $('#g-need').onclick = (e) => { const b = e.target.closest('[data-n]'); if (!b) return; need = +b.dataset.n; for (const x of b.parentNode.children) x.classList.toggle('sel', x === b); };
    const f = $('.gth'); f.onclick = (e) => { const b = e.target.closest('[data-gg]'); if (b) $('#g-game').value = b.dataset.gg; };
    f.onsubmit = (e) => {
      e.preventDefault(); const game = $('#g-game').value.trim(); if (!game) { $('#g-game').focus(); return toast('Напишите, во что играем', 'warn'); }
      if (!net.send({ t: 'gather_new', game, need, room: $('#g-room').value, note: $('#g-note').value.trim() })) return toast('Нет связи с сервером', 'warn');
      A.saveCfg({ gameLast: [game, ...last.filter((x) => x.toLowerCase() !== game.toLowerCase())].slice(0, 8), gameNeed: need }); A.closeModal();
    };
  }
  const answer = (g, s) => { G_HID.delete(g.id); net.send({ t: 'gather_ans', id: g.id, s }); };
  const gJoin = async (g) => { zv.showWindow?.(); if (!A.room(g.room)) return; if (S.voiceRoom === g.room) return A.selectRoom(g.room); await A.selectRoom(g.room); A.joinVoice(g.room); };
  const gRoom = (g) => A.room(g.room)?.name || '';
  function gInfo(g) {
    const by = (s) => Object.entries(g.ans).filter(([, a]) => a.s === s).map(([id, a]) => (id === S.me.id ? 'вы' : a.name));
    return { go: by('go'), late: by('late'), no: by('no') };
  }
  // кнопки: пока не собрались — ответы; ответил или собрались — «Зайти»
  function gBtns(g, full) {
    const a = mine(g), own = g.by.id === S.me.id, inn = S.voiceRoom === g.room, join = `<button type="button" class="btn sm ${g.done || a === 'go' ? 'go' : ''}" data-g="join" data-gid="${g.id}">${inn ? 'Вы здесь' : 'Зайти'}</button>`;
    const ans = ANS.filter(([k]) => k !== a).map(([k, t, i]) => `<button type="button" class="btn sm ${k === 'go' ? 'pri' : ''}" data-g="${k}" data-gid="${g.id}" title="${t}">${icon(i, 15)}<span>${t}</span></button>`).join('');
    if (full) return `${own ? '' : ans}${a && a !== 'no' ? join : ''}${own || A.myCan('events') ? `<button type="button" class="btn sm" data-g="end" data-gid="${g.id}">Отменить сбор</button>` : ''}`;
    return !a ? ans : a === 'no' ? '' : join;
  }
  /** Плашки над нижней полосой: кого ждём и что ответить. */
  function gLines() {
    return gathers().filter((g) => mine(g) !== 'no' && !G_HID.has(g.id) && !(g.done && S.voiceRoom === g.room)).slice(0, 2).map((g) => {
      const n = goN(g), own = g.by.id === S.me.id;
      return `<div class="gline${mine(g) ? '' : ' new'}"><span class="gi_">${icon('gamepad', 18)}</span><button type="button" class="gt" data-g="info" data-gid="${g.id}"><b class="el" data-nt>${esc(g.game)}</b><small class="el">${g.done ? 'Все в сборе' : own ? 'Ждём остальных' : `Зовёт <span data-nt>${esc(g.by.name)}</span>`}</small></button><span class="gn num" title="Идут из скольких">${n}/${g.need}</span><span class="gb">${gBtns(g)}</span><button type="button" class="ib sm" data-g="hide" data-gid="${g.id}" title="Спрятать" aria-label="Спрятать">${icon('x', 15)}</button></div>`;
    }).join('');
  }
  /** Карточки на странице событий. */
  function gCards() {
    return gathers().map((g) => {
      const i = gInfo(g);
      return `<div class="gcard"><span class="gi_">${icon('gamepad', 24)}</span><div class="gc"><h2 data-nt>${esc(g.game)}</h2><small><span>${g.done ? 'Все в сборе' : `Нужно ${g.need}, идут ${goN(g)}`}</span> · <span data-nt>${esc(gRoom(g))}</span></small>${g.note ? `<p data-nt>${esc(g.note)}</p>` : ''}<div class="gw">${[['go', 'Идут'], ['late', 'Через 15 минут'], ['no', 'Пас']].filter(([k]) => i[k].length).map(([k, t]) => `<span class="w-${k}"><small>${t}</small> <span data-nt>${esc(i[k].join(', '))}</span></span>`).join('')}</div></div><span class="gb">${gBtns(g, 1)}</span></div>`;
    }).join('');
  }
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('[data-g][data-gid]'); if (!b) return; e.stopPropagation();
    const g = gathers().find((x) => x.id === b.dataset.gid), k = b.dataset.g; if (!g) return;
    if (k === 'hide') { G_HID.add(g.id); return A.renderAll(); }
    if (k === 'join') return void gJoin(g);
    if (k === 'end') return void net.send({ t: 'gather_end', id: g.id });
    if (k === 'info') { const i = gInfo(g); return void A.openMenu(b, [...(g.by.id === S.me.id ? [] : ANS.filter(([x]) => x !== mine(g)).map(([x, t, ic]) => ({ label: t, icon: ic, fn: () => answer(g, x) }))), { label: 'Зайти в комнату', icon: 'phone', fn: () => gJoin(g) }, ...(g.by.id === S.me.id || A.myCan('events') ? ['-', { label: 'Отменить сбор', icon: 'x', danger: true, fn: () => net.send({ t: 'gather_end', id: g.id }) }] : [])], { head: `<div class="menu-head"><b data-nt>${esc(g.game)}</b><br><span data-nt>${esc(gRoom(g))}</span>${g.note ? `<br><span data-nt>${esc(g.note)}</span>` : ''}<br>Идут: <span data-nt>${esc(i.go.join(', ') || '—')}</span>${i.late.length ? `<br>Через 15 минут: <span data-nt>${esc(i.late.join(', '))}</span>` : ''}${i.no.length ? `<br>Пас: <span data-nt>${esc(i.no.join(', '))}</span>` : ''}</div>` }); }
    answer(g, k);
  });
  // уведомление с кнопками; act: −1 — нажали на само уведомление
  const acts = new Map();
  const tr = (s) => globalThis.ZV_LANG?.tr?.(s) || s;
  function notifyAct(id, title, body, buttons, fn) {
    acts.set(id, fn); if (acts.size > 30) acts.delete(acts.keys().next().value);
    if (zv.notify) return zv.notify({ id, title: tr(title), body: tr(body), actions: buttons.map(tr) });
    try { const n = new Notification(tr(title), { body: tr(body), silent: true, icon: 'img/icon.png' }); n.onclick = () => fn(-1); } catch { /* уведомления недоступны */ }
  }
  zv.onNotify?.(({ id, act }) => { const f = acts.get(id); acts.delete(id); f?.(act); });
  const quiet = () => A.dnd() || (S.cfg.app || {}).notify === false;
  /** e — запись другого сервера; без неё — тот, на котором мы сейчас. */
  function onGathers(m, e, bnet) {
    const list = m.list || [], find = (id) => list.find((g) => g.id === id), k = (g) => (e ? (e.st?.notif || {}) : S.cfg.notif || {})[g.room] || 'all', n = bnet || net;
    if (!e) { const live = new Set(list.map((g) => g.id)); for (const g of gathers()) if (!live.has(g.id)) zv.notifyClose?.('g:' + g.id); S.gathers = list; A.renderAll(); }
    const go = (g) => (e ? A.switchServer(e.id, () => { const x = gathers().find((y) => y.id === g.id) || g; gJoin(x); }) : gJoin(g)), pre = e ? `${A.srvName(e)} · ` : '';
    const g = m.created && find(m.created), r = m.ready && find(m.ready);
    if (g && g.by.id !== S.me.id && k(g) !== 'off') {
      if (!A.dnd()) { sounds.gather(); zv.attention?.(); }
      if (!quiet() && (!S.focused || e)) notifyAct('g:' + g.id, `${pre}${g.by.name} зовёт в ${g.game}`, g.note || `Нужно ${g.need}, идут ${goN(g)}`, ANS.map((x) => x[1]), (act) => { if (act >= 0) return n.send({ t: 'gather_ans', id: g.id, s: ANS[act]?.[0] || 'go' }); zv.showWindow?.(); if (e) A.switchServer(e.id); });
    }
    const w = m.who && find(m.who.g);
    if (w && !e && w.by.id === S.me.id && m.who.id !== S.me.id && !r) toast(m.who.s === 'go' ? `${m.who.name}: иду` : m.who.s === 'late' ? `${m.who.name}: через 15 минут` : `${m.who.name}: пас`, m.who.s === 'no' ? 'info' : 'ok');
    if (r && r.ans[S.me.id] && r.ans[S.me.id].s !== 'no') {
      if (!A.dnd()) { sounds.ready(); zv.attention?.(); }
      G_HID.delete(r.id);
      if (S.voiceRoom === r.room) return toast(`Все в сборе: ${r.game}`, 'ok');
      if (!S.focused && !quiet()) notifyAct('g:' + r.id, `${pre}Все в сборе: ${r.game}`, 'Нажмите, чтобы зайти в комнату', ['Зайти'], () => go(r));
      else toast(`Все в сборе: ${r.game}`, 'ok', { label: 'Зайти', fn: () => go(r) }, 20000);
    }
  }
  net.on('gathers', (m) => onGathers(m));
  net.on('gather_ping', (m) => {
    const g = gathers().find((x) => x.id === m.id); if (!g || S.voiceRoom === g.room) return;
    if (!A.dnd()) { sounds.gather(); zv.attention?.(); }
    if (!S.focused && !quiet()) notifyAct('g:' + g.id, `Пора: ${g.game}`, 'Прошло 15 минут, вас ждут', ['Зайти', 'Пас'], (a) => (a === 1 ? answer(g, 'no') : gJoin(g)));
    else toast(`Пора: ${g.game}. Прошло 15 минут, вас ждут`, 'info', { label: 'Зайти', fn: () => gJoin(g) }, 20000);
  });

  // ---------- «Момент»: последняя минута разговора ----------
  // Выключен, пока человек сам не включит. Пока включён, об этом видно всем в разговоре.
  const M = { on: false, ctx: null, node: null, src: new Map(), busy: false };
  const momOn = () => !!S.cfg.moment?.on, momSec = () => (S.cfg.moment?.sec === 30 ? 30 : 60), momLive = () => M.on;
  async function momStart() {
    if (M.on || !S.voiceRoom || !momOn()) return; M.on = true;
    try {
      const ctx = M.ctx = new AudioContext({ sampleRate: 24000 }); await ctx.audioWorklet.addModule(new URL('./ring-worklet.js', import.meta.url).href);
      if (M.ctx !== ctx) return ctx.close();
      M.node = new AudioWorkletNode(ctx, 'zv-ring', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit', processorOptions: { sec: 60 } });
      const z = ctx.createGain(); z.gain.value = 0; M.node.connect(z).connect(ctx.destination); // без выхода узел не тикает
      M.t = setInterval(momSync, 1000); momSync(); A.sendState(); A.renderAll();
    } catch (e) { console.warn('момент', e); momStop(); }
  }
  // кто сейчас в разговоре; шёпот в запись не попадает
  function momSync() {
    if (!M.node) return;
    const want = new Map(voice.remoteStreams().map(({ id, stream }) => [id, stream])); if (mic.track) want.set('me', M.me && M.me.getTracks()[0] === mic.track ? M.me : (M.me = new MediaStream([mic.track])));
    for (const [id, s] of M.src) if (want.get(id) !== s.stream) { try { s.n.disconnect(); s.g.disconnect(); } catch { /* */ } M.src.delete(id); }
    for (const [id, stream] of want) {
      if (!M.src.has(id) && stream.getAudioTracks().length) { try { const n = M.ctx.createMediaStreamSource(stream), g = M.ctx.createGain(); n.connect(g).connect(M.node); M.src.set(id, { stream, n, g }); } catch { continue; } }
      const s = M.src.get(id); if (s) s.g.gain.value = (id === 'me' ? S.whisper : S.whispers?.has(id)) ? 0 : 1;
    }
  }
  function momStop() {
    if (!M.on) return; M.on = false; clearInterval(M.t); M.node?.port.postMessage('end'); M.ctx?.close().catch(() => {}); M.ctx = M.node = M.me = null; M.src.clear(); A.sendState();
  }
  function momSet(on) {
    A.saveCfg({ moment: { ...(S.cfg.moment || {}), on } });
    if (on) { if (S.voiceRoom) momStart(); } else momStop();
    A.renderAll();
  }
  function momToggle() {
    if (momOn()) { momSet(false); return toast('«Момент» выключен'); }
    if (!srv()) return toast('Для этого нужно обновить сервер', 'warn');
    A.dialog({ title: 'Включить «Момент»?', ico: 'clock', ok: 'Включить', text: 'Rumpus будет помнить последнюю минуту разговора, чтобы вы могли одним нажатием отправить её в чат. Звук лежит только у вас в памяти и сам стирается. Все в разговоре увидят значок, что у вас это включено.', onOk: () => { momSet(true); toast('Включено. Нажмите «Сохранить момент», когда случится что-то смешное', 'ok'); } });
  }
  async function momSave() {
    if (!S.voiceRoom) return toast('Сначала войдите в комнату', 'warn');
    if (!momOn()) return momToggle();
    if (!M.node || M.busy) return;
    M.busy = true; const room = S.voiceRoom, sec = momSec(), rate = M.ctx.sampleRate;
    try {
      const pcm = await new Promise((ok, no) => { M.node.port.onmessage = (e) => ok(e.data); M.node.port.postMessage(sec); setTimeout(() => no(new Error('нет ответа')), 3000); });
      const N = 48, wave = []; let peak = 0;
      for (let i = 0; i < N; i++) { let s = 0; const a = Math.floor(i * pcm.length / N), b = Math.floor((i + 1) * pcm.length / N); for (let j = a; j < b; j++) s = Math.max(s, Math.abs(pcm[j])); wave.push(s); peak = Math.max(peak, s); }
      if (pcm.length < rate * 2 || peak < 200) { toast('Пока нечего сохранять — все молчат', 'warn'); return; }
      const { blob, ext } = await pack(pcm, rate), d = new Date(), f = await A.upload({ key: U.uid(), file: blob, size: blob.size, mime: blob.type, progress: 0, name: `Момент ${d.toLocaleDateString(globalThis.ZV_LANG?.locale || 'ru-RU')} ${U.fmtTime(d)}.${ext}`.replace(/[/:]/g, '-') });
      net.send({ t: 'msg', room, text: '', files: [f.id], voice: { dur: Math.round(pcm.length / rate * 10) / 10, wave: wave.map((v) => Math.round(Math.sqrt(v / peak) * 31)), mom: true } });
      toast('Момент отправлен в чат', 'ok');
    } catch (e) { toast(`Момент не сохранился: ${e.message}`, 'warn'); } finally { M.busy = false; }
  }
  const momTold = new Set();
  /** Сказать один раз, что у кого-то в разговоре включён «Момент». */
  function momWatch() {
    if (!S.voiceRoom) return momTold.clear();
    for (const u of S.users) { if (u.voice !== S.voiceRoom || u.id === S.me.id) continue; if (!u.mom) momTold.delete(u.id); else if (!momTold.has(u.id)) { momTold.add(u.id); toast(`У ${u.name} включён «Момент»: последнюю минуту разговора можно отправить в чат`, 'info', null, 7000); } }
  }

  // ---------- рисование на чужой трансляции ----------
  let ink = null, inkMode = false, cvs = null, pend = null, inkT = 0, seq = 0;
  const canInk = () => !(S.wt?.kind === 'local') && S.rc?.role !== 'ctl' && S.watch && !S.users.find((u) => u.id === S.watch)?.noink;
  const inkBtn = () => (S.wt?.kind === 'local' ? '' : `<button type="button" class="icon-btn" id="scr-ink" title="Рисовать на экране — увидят все зрители и ведущий" aria-label="Рисовать" aria-pressed="${inkMode}">${icon('edit', 17)}</button>`);
  function area() { const v = $('#scr-video'), c = cvs?.getBoundingClientRect(); if (!v || !c) return { x: 0, y: 0, w: 0, h: 0 }; const r = v.getBoundingClientRect(), vw = v.videoWidth || 16, vh = v.videoHeight || 9, k = Math.min(r.width / vw, r.height / vh), w = vw * k, h = vh * k; return { x: r.left - c.left + (r.width - w) / 2, y: r.top - c.top + (r.height - h) / 2, w, h }; }
  function inkOpen() {
    inkClose(); const box = $('#screen'); if (!box) return;
    cvs = document.createElement('canvas'); cvs.className = 'ink'; box.append(cvs); ink = createInk(cvs, area);
    const at = (e) => { const a = area(), c = cvs.getBoundingClientRect(); return [Math.max(0, Math.min(1, (e.clientX - c.left - a.x) / a.w)), Math.max(0, Math.min(1, (e.clientY - c.top - a.y) / a.h))].map((v) => Math.round(v * 1e4) / 1e4); };
    cvs.addEventListener('pointerdown', (e) => { if (!inkMode || e.button) return; e.preventDefault(); cvs.setPointerCapture(e.pointerId); pend = { k: `${Date.now() % 1e6}-${++seq}`, p: at(e), id: e.pointerId, n: 0 }; flush(); inkT = setInterval(flush, 60); });
    cvs.addEventListener('pointermove', (e) => { if (pend?.id !== e.pointerId) return; for (const x of e.getCoalescedEvents?.() || [e]) { const [a, b] = at(x), l = pend.last; if (l && Math.hypot(a - l[0], b - l[1]) < .002) continue; pend.last = [a, b]; pend.p.push(a, b); } });
    const up = (e) => { if (pend?.id !== e.pointerId) return; clearInterval(inkT); flush(); pend = null; }; cvs.addEventListener('pointerup', up); cvs.addEventListener('pointercancel', up);
    cvs.addEventListener('dblclick', (e) => { if (inkMode) e.stopPropagation(); });
    inkSet(false);
  }
  function flush() { if (!pend?.p.length || !S.watch) return; const p = pend.p.splice(0, 120); ink.add({ u: S.me.id, n: '', c: S.me.color, k: pend.k, p }); const m = { t: 'dr', s: S.watch, k: pend.k, p }; for (const id of voice.peers.keys()) voice.rcSend(id, m); }
  function inkSet(on) { inkMode = !!on && canInk(); cvs?.classList.toggle('on', inkMode); const b = $('#scr-ink'); if (b) { b.setAttribute('aria-pressed', inkMode); b.classList.toggle('on', inkMode); } }
  function inkClose() { clearInterval(inkT); pend = null; ink?.stop(); cvs?.remove(); ink = cvs = null; inkMode = false; }
  document.addEventListener('click', (e) => { if (!e.target.closest?.('#scr-ink')) return; if (!inkMode && !canInk()) return toast(S.rc?.role === 'ctl' ? 'Во время управления рисовать нельзя' : 'Ведущий выключил рисование', 'warn'); inkSet(!inkMode); if (inkMode && !S.cfg.inkTip) { A.saveCfg({ inkTip: 1 }); toast('Обведите место на экране: рисунок увидят все и сам погаснет через 5 секунд'); } });
  addEventListener('resize', () => ink?.kick());
  /** Штрих от другого: рисуем у себя, если смотрим ту же трансляцию или показываем её сами. */
  function inkIn(from, m) {
    const u = S.users.find((x) => x.id === from); if (!u || u.voice !== S.voiceRoom || !Array.isArray(m.p) || m.p.length > 400) return;
    const p = m.p.map((v) => Math.max(0, Math.min(1, +v || 0))), s = { u: from, n: u.name, c: u.color || '#ff5a4e', k: String(m.k).slice(0, 24), p: p.length % 2 ? p.slice(1) : p }; if (!s.p.length) return;
    if (m.s === S.me.id && S.share && !S.share.movie) { if (S.cfg.share?.ink === false) return; zv.draw?.add(S.share.src, s); if (!S.inkTold) { S.inkTold = 1; toast(`${u.name} рисует на вашей трансляции`); } } else if (m.s === S.watch) ink?.add(s);
  }

  // ---------- свои игры в статусе (Windows) ----------
  const myGames = () => (Array.isArray(S.cfg.games) ? S.cfg.games : []);
  const gamesHtml = () => `<div class="group"><span class="lbl">Мои игры</span><span class="hint">Rumpus сам знает больше 300 игр. Если вашей нет, добавьте её: статус станет «Играет в …»</span>
    ${myGames().length ? `<div class="ad-list">${myGames().map((g, i) => `<div class="ad-m"><div class="ad-mn"><b data-nt>${esc(g.name || g.exe)}</b><small>${g.name ? `<span data-nt>${esc(g.exe)}</span>` : 'не показывать в статусе'}</small></div><button type="button" class="btn small" data-gdel="${i}">Убрать</button></div>`).join('')}</div>` : ''}
    <div><button type="button" class="btn small" id="ap-gadd">${icon('plus', 14)}Добавить игру</button></div></div>`;
  const saveGames = (l) => { A.saveCfg({ games: l }); zv.game?.check?.(); };
  function wireGames(body, again) {
    const a = $('#ap-gadd', body); if (a) a.onclick = gameDialog;
    for (const b of body.querySelectorAll('[data-gdel]')) b.onclick = () => { saveGames(myGames().filter((_, i) => i !== +b.dataset.gdel)); again(); };
  }
  function gameDialog() {
    const back = () => setTimeout(() => A.openSettings('app'), 0); let ok = false;
    A.openModal(`<form class="dlg" id="gd" autocomplete="off"><h2>${icon('gamepad', 18)}Добавить игру</h2><span class="hint">Запустите игру и выберите её из открытых программ.</span>
      <div class="res-list" id="gd-l"><span class="hint">Собираю список окон…</span></div>
      <div class="ad-row"><label class="field"><span class="lbl">Файл игры</span><input class="txt" id="gd-e" maxlength="80" placeholder="game.exe" spellcheck="false"></label><label class="field"><span class="lbl">Название в статусе</span><input class="txt" id="gd-n" maxlength="40" placeholder="Моя игра"></label></div>
      <span class="hint">Оставьте название пустым, если эту программу игрой считать не нужно.</span>
      <div class="dlg-btns"><button type="button" class="btn" data-close>Отмена</button><button type="submit" class="btn primary">Добавить</button></div></form>`, { onClose: () => { if (!ok) back(); } });
    zv.game.running().then((l) => { const b = $('#gd-l'); if (!b) return; b.innerHTML = l.length ? l.map((x) => `<button type="button" class="res" data-e="${esc(x.exe)}" data-n="${esc(x.name || x.title)}">${icon('gamepad', 18)}<div data-nt><b>${esc(x.name || x.title)}</b><span>${esc(x.exe)}</span></div></button>`).join('') : '<span class="hint">Открытых программ не нашлось — впишите файл игры сами</span>'; });
    $('#gd-l').onclick = (e) => { const b = e.target.closest('[data-e]'); if (!b) return; $('#gd-e').value = b.dataset.e; $('#gd-n').value = b.dataset.n.slice(0, 40); for (const x of b.parentNode.children) x.classList.toggle('sel', x === b); };
    $('#gd').onsubmit = (e) => { e.preventDefault(); let x = $('#gd-e').value.trim().split(/[\\/]/).pop().toLowerCase(); if (!x) return toast('Выберите игру из списка или впишите файл', 'warn'); if (!x.endsWith('.exe')) x += '.exe'; saveGames([{ exe: x, name: $('#gd-n').value.trim() }, ...myGames().filter((g) => g.exe !== x)].slice(0, 100)); ok = true; A.closeModal(); back(); };
  }

  return { srv, NTF, ntf, setNtf, ntfItem, loud, atMe, atInput, atKey, atClose, linkHtml, gDialog, gLines, gCards, gathers, onGathers, notifyAct, momOn, momLive, momSec, momStart, momStop, momSync, momToggle, momSet, momSave, momWatch, inkBtn, inkOpen, inkClose, inkSet, inkIn, get inkMode() { return inkMode; }, gamesHtml, wireGames };
}
