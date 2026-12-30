// Rumpus — настройка звуков: наборы, звук на каждое событие, мелодии звонка (общая и для друга), свои файлы
// и звук, который слышат друзья, когда вы заходите. Проигрывает всё sounds.js. Помощники приходят из app.js.
import { icon } from './icons.js';
import * as U from './util.js';
import { SETS, EVENTS, RINGS, okRef } from './sounds.js';

const esc = U.esc;
const $ = (s, r = document) => r.querySelector(s);
const RATE = 32000;
const EV_NAME = Object.fromEntries(EVENTS.flatMap(([, l]) => l));
const ANDROID_SYS = ['sys', 'Как на телефоне', 'Мелодия, которая стоит в системе'];

// ---------- хранилище своих файлов: в настройках только названия, сами звуки в базе браузера ----------
let dbP = null;
const db = () => (dbP ??= new Promise((ok, no) => { const r = indexedDB.open('rumpus-sounds', 1); r.onupgradeneeded = () => r.result.createObjectStore('own'); r.onsuccess = () => ok(r.result); r.onerror = () => { dbP = null; no(r.error); }; }));
const tx = async (mode, fn) => { const d = await db(); return new Promise((ok, no) => { const t = d.transaction('own', mode), q = fn(t.objectStore('own')); t.oncomplete = () => ok(q?.result); t.onerror = () => no(t.error); t.onabort = () => no(t.error); }); };
export const ownGet = (id) => tx('readonly', (s) => s.get(id)).then((v) => v || null, () => null);

/** Кусок записи → моно 32 кГц: ровная громкость, мягкие края. ring — звонок меряем по длинному окну. */
export async function cut(buf, from, len, ring) {
  const n = Math.max(1, Math.round(Math.min(len, buf.duration - from) * RATE)), oc = new OfflineAudioContext(1, n, RATE), s = oc.createBufferSource();
  s.buffer = buf; s.connect(oc.destination); s.start(0, from); const x = (await oc.startRendering()).getChannelData(0);
  const g = gainFor(x, RATE, ring), a = Math.min(n, 160), z = Math.min(n, ring ? 960 : 1600);
  for (let i = 0; i < n; i++) x[i] *= g * Math.min(1, i / a, (n - i) / z);
  return x;
}
/** Во сколько раз изменить громкость, чтобы звук встал вровень с нашими. */
function gainFor(x, rate, ring) {
  const w = Math.min(x.length, Math.round(rate * (ring ? 0.4 : 0.05))); let best = 0, s = 0, pk = 0;
  for (let i = 0; i < x.length; i++) { const v = x[i]; s += v * v; if (i >= w) s -= x[i - w] * x[i - w]; if (s > best) best = s; pk = Math.max(pk, Math.abs(v)); }
  const rms = Math.sqrt(best / w); if (rms < 1e-5) return 1;
  return Math.min(10 ** (-20.5 / 20) / rms, 0.75 / pk);
}
export function wav(x) {
  const b = new ArrayBuffer(44 + x.length * 2), d = new DataView(b), str = (o, s) => { for (let i = 0; i < s.length; i++) d.setUint8(o + i, s.charCodeAt(i)); };
  str(0, 'RIFF'); d.setUint32(4, 36 + x.length * 2, true); str(8, 'WAVEfmt '); d.setUint32(16, 16, true); d.setUint16(20, 1, true); d.setUint16(22, 1, true); d.setUint32(24, RATE, true); d.setUint32(28, RATE * 2, true); d.setUint16(32, 2, true); d.setUint16(34, 16, true); str(36, 'data'); d.setUint32(40, x.length * 2, true);
  for (let i = 0; i < x.length; i++) d.setInt16(44 + i * 2, Math.max(-1, Math.min(1, x[i])) * 32767, true);
  return b;
}

export function createSfx(A) {
  const { S, zv, MOBILE, sounds, toast } = A;
  const C = () => (S.cfg.sfx ||= {});
  sounds.own = ownGet;
  const save = (patch) => { S.cfg.sfx = { ...C(), ...patch }; sounds.cfg = S.cfg.sfx; zv.cfgSet({ sfx: null }); A.saveCfg({ sfx: S.cfg.sfx }); };
  const start = () => { sounds.cfg = C(); };
  const own = () => C().own || [];
  const srvNew = () => !!S.info?.version && A.cmpVer(S.info.version, '0.15.0') >= 0;
  const secs = (d) => `${d.toFixed(1)} с`;
  const personOf = (id) => S.users.find((u) => u.id === id) || (S.members || []).find((m) => m.id === id) || A.room(id) || null;

  // ---------- куда ставим звук ----------
  // «ev:join» — событие, «ring» — звонок, «who:номер» — звонок друга или группы, «hi» — мой звук при входе
  const tKind = (t) => t.split(':')[0], tId = (t) => t.slice(t.indexOf(':') + 1);
  const isRing = (t) => t === 'ring' || tKind(t) === 'who';
  const getT = (t) => (t === 'ring' ? C().ring || 'ring_cut' : t === 'hi' ? S.me.hi || '' : tKind(t) === 'ev' ? C().ev?.[tId(t)] || '' : C().who?.[tId(t)]?.r || '');
  function setT(t, ref) {
    if (t === 'ring') return save({ ring: ref });
    if (t === 'hi') return setHi(ref);
    const k = tKind(t) === 'ev' ? 'ev' : 'who', id = tId(t), m = { ...(C()[k] || {}) };
    if (!ref) delete m[id]; else m[id] = k === 'ev' ? ref : { r: ref, n: personOf(id)?.name || m[id]?.n || '' };
    save({ [k]: m });
  }
  /** Как назвать выбранное: части отдельными кусочками, чтобы перевод работал. */
  function refHtml(ref, t) {
    const sp = (...l) => l.map((x) => `<span>${x}</span>`).join('');
    if (!ref) return `<span class="dim">${t === 'hi' ? 'Обычный звук' : tKind(t) === 'who' ? 'Как у всех' : 'Как в наборе'}</span>`;
    if (ref === 'off') return '<span class="dim">Без звука</span>';
    const o = ref.startsWith('own:') && own().find((x) => x.id === ref.slice(4)); if (o) return `<span data-nt>${esc(o.name)}</span>`;
    if (ref.startsWith('own:')) return '<span class="dim">Файл удалён</span>';
    const r = [ANDROID_SYS, ...RINGS].find((x) => x[0] === ref); if (r) return sp(r[1]);
    const [k, e] = ref.split(':'); if (k === 'b') return sp(A.BOARD.find((x) => x[0] === e)?.[2] || e);
    return tKind(t) === 'ev' && tId(t) === e ? sp(SETS[k]?.n) : sp(SETS[k]?.n, EV_NAME[e]);
  }

  // ---------- выбор звука ----------
  let pv = null; // что сейчас слушаем: { ref, el }
  function hush() { sounds.hush(); if (pv) { clearTimeout(pv.t); mark(pv.el, false); } pv = null; }
  const mark = (el, on) => { el?.classList.toggle('on', on); const i = el?.querySelector('.pl'); if (i) i.innerHTML = icon(on ? 'stop' : 'play', 14); };
  /** Послушать. Второе нажатие останавливает. */
  async function listen(ref, el, ring) {
    const same = pv && pv.el === el; hush(); if (same || !ref || ref === 'off') return;
    if (ref === 'sys') return;
    const me = pv = { ref, el }; mark(el, true);
    const d = await sounds.play(ref, ring ? { vol: 'rvol', max: 0 } : {});
    if (pv !== me) return; me.t = setTimeout(() => { if (pv === me) hush(); }, d * 1000 + 60);
  }
  /** Меню «какой звук поставить»: щелчок сразу ставит и проигрывает. done — перерисовать строку. */
  function pick(anchor, t, done) {
    const ring = isRing(t), ev = tKind(t) === 'ev' ? tId(t) : t === 'hi' ? 'otherJoin' : null, r0 = anchor.getBoundingClientRect(), at = { getBoundingClientRect: () => r0 };
    const it = (ref, name, sub, nt) => `<button type="button" data-ref="${esc(ref)}"><i class="pl">${ref && ref !== 'off' && ref !== 'sys' ? icon('play', 14) : ''}</i><span${nt ? ' data-nt' : ''}>${esc(name)}${sub ? `<small>${esc(sub)}</small>` : ''}</span><i class="ck">${icon('check', 15)}</i></button>`;
    const mine = own().map((o) => it('own:' + o.id, o.name, '', true)).join('');
    const sets = Object.entries(SETS);
    const body = ring
      ? `${t === 'ring' ? '' : it('', 'Как у всех')}${zv.ringNative ? it(...ANDROID_SYS) : ''}${RINGS.map((x) => it(...x)).join('')}${it('off', 'Без звука')}`
      : `${it('', t === 'hi' ? 'Обычный звук' : 'Как в наборе')}${sets.map(([k, s]) => it(`${k}:${ev}`, s.n)).join('')}${t === 'hi' ? '' : it('off', 'Без звука')}`;
    const more = ring ? '' : `<details><summary>Забавные</summary>${A.BOARD.map(([k, , n]) => it('b:' + k, n)).join('')}</details>${sets.map(([k, s]) => `<details><summary><span>${s.n}</span><span class="dim">все звуки</span></summary>${EVENTS.flatMap((g) => g[1]).map(([e, n]) => it(`${k}:${e}`, n)).join('')}</details>`).join('')}`;
    const menu = A.openMenu(at, `<div class="snp"><div class="snp-l">${body}<h6>Свои файлы</h6>${mine}<button type="button" data-file><i class="pl">${icon('plus', 14)}</i><span>Выбрать файл</span></button>${more}</div></div>`, { pop: true, cls: 'snp-m' });
    const upd = () => { const c = getT(t); let hit = false; for (const b of menu.querySelectorAll('[data-ref]')) { const on = !hit && b.dataset.ref === c; hit ||= on; b.classList.toggle('sel', on); } };
    upd(); const sel = menu.querySelector('.sel'), d = sel?.closest('details'); if (d) d.open = true; sel?.scrollIntoView({ block: 'nearest' });
    menu.onclick = (e) => {
      if (e.target.closest('[data-file]')) { A.closeMenu(); return addFile(ring ? 'ring' : t === 'hi' ? 'hi' : 'ev', (o) => setT(t, 'own:' + o.id)); }
      const b = e.target.closest('[data-ref]'); if (!b) return;
      const was = getT(t); if (b.dataset.ref !== was) setT(t, b.dataset.ref);
      listen(b.dataset.ref || (ring ? getT('ring') : t === 'hi' ? '' : sounds.base(ev)), b, ring); upd(); done?.();
    };
  }

  // ---------- свой файл: выбрать кусок ----------
  // ring — звонок, hi — мой звук при входе, ev — событие, any — просто в запас
  const MAX = { ring: 30, hi: 3, ev: 5, any: 30 };
  const CUT_TXT = { ring: 'Выберите кусок до 30 секунд, он будет играть по кругу.', hi: 'Выберите кусок до 3 секунд. Громкость выровняется сама.', ev: 'Выберите кусок до 5 секунд. Громкость выровняется сама.', any: 'Выберите кусок: до 30 секунд для звонка, до 5 для остального. Громкость выровняется сама.' };
  function addFile(kind, onOk) {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'audio/*,video/mp4,video/webm';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      if (f.size > 60e6) return toast('Файл больше 60 МБ. Возьмите короче', 'warn');
      let buf = null; try { buf = await sounds._ctx().decodeAudioData(await f.arrayBuffer()); } catch { /* */ }
      if (!buf) return toast('Не получилось открыть этот файл. Подойдут mp3, wav, ogg, m4a', 'warn');
      cutDialog(buf, f.name.replace(/\.[^.]+$/, '').slice(0, 40) || 'Звук', kind, onOk);
    };
    inp.click();
  }
  function cutDialog(buf, name, kind, onOk) {
    const D = buf.duration, max = MAX[kind], long = () => kind === 'ring' || len > 5, back = $('.s-body') ? { y: $('.s-body').scrollTop } : null; let from = 0, len = Math.min(max, D);
    const rg = (id, lbl, mx, v) => `<div class="field"><span class="lbl">${lbl}</span><div class="range"><input type="range" id="${id}" min="0" max="${mx}" step="0.05" value="${v}" aria-label="${lbl}"><output id="${id}-o"></output></div></div>`;
    const close = A.openModal(`<div class="dlg cut" role="dialog" aria-label="Свой звук"><h3>Свой звук</h3><p>${CUT_TXT[kind]}</p>
      <canvas id="cw" width="960" height="180"></canvas>${D > max ? rg('cf', 'Начало', D.toFixed(2), 0) : ''}${rg('cl', 'Длина', len.toFixed(2), len.toFixed(2))}
      <label class="field"><span class="lbl">Название</span><input class="txt" id="cn" maxlength="40" value="${esc(name)}"></label>
      <div class="dlg-btns"><button type="button" class="btn" id="cp">${icon('play', 15)}<span>Послушать</span></button><button type="button" class="btn" data-close>Отмена</button><button type="button" class="btn primary" id="cs">Сохранить</button></div></div>`, { onClose: () => { stop(); if (back) { A.openSettings('sounds'); const b = $('.s-body'); if (b) b.scrollTop = back.y; } } });
    const cv = $('#cw'), g = cv.getContext('2d'), ch = buf.getChannelData(0), N = 160, pk = Array.from({ length: N }, (_, i) => { let m = 0; const a = Math.floor(i * ch.length / N), z = Math.floor((i + 1) * ch.length / N), st = Math.max(1, Math.floor((z - a) / 400)); for (let j = a; j < z; j += st) m = Math.max(m, Math.abs(ch[j])); return m; }), top = Math.max(0.01, ...pk);
    const css = getComputedStyle(cv), c1 = css.getPropertyValue('--accent').trim() || '#c98d58', c2 = css.color;
    let src = null, play = null;
    const draw = () => { g.clearRect(0, 0, 960, 180); pk.forEach((p, i) => { const t = (i + 0.5) / N * D, on = t >= from && t <= from + len, h = Math.max(4, p / top * 172); g.globalAlpha = on ? 1 : 0.25; g.fillStyle = on ? c1 : c2; g.fillRect(i * 6 + 1, 90 - h / 2, 4, h); }); g.globalAlpha = 1; };
    const upd = () => {
      len = Math.max(Math.min(0.1, D), Math.min(len, max, D)); from = Math.max(0, Math.min(from, D - len));
      for (const [id, v, m] of [['cf', from, D], ['cl', len, Math.min(max, D)]]) { const el = $('#' + id); if (!el) continue; el.value = v; el.style.setProperty('--p', `${v / m * 100}%`); $(`#${id}-o`).textContent = secs(v); }
      draw();
    };
    const stop = () => { try { src?.stop(); } catch { /* */ } src = null; };
    const again = U.debounce(() => { if (src) hear(); }, 150);
    const hear = async () => { stop(); const x = await cut(buf, from, len, long()); if (!cv.isConnected) return; const c = sounds._ctx(), b = c.createBuffer(1, x.length, RATE); b.copyToChannel(x, 0); const me = play = {}; const s = c.createBufferSource(), v = c.createGain(); v.gain.value = sounds.level(kind === 'ring' ? 'rvol' : 'vol'); s.buffer = b; s.connect(v).connect(c.destination); if (sounds.dead) return; s.start(); src = s; s.onended = () => { if (play === me) src = null; }; };
    if ($('#cf')) $('#cf').oninput = (e) => { from = +e.target.value; upd(); again(); };
    $('#cl').oninput = (e) => { len = +e.target.value; upd(); again(); };
    cv.onpointerdown = (e) => { cv.setPointerCapture(e.pointerId); const mv = (x) => { const r = cv.getBoundingClientRect(); from = (x.clientX - r.left) / r.width * D - len / 2; upd(); }; mv(e); cv.onpointermove = mv; cv.onpointerup = () => { cv.onpointermove = null; again(); }; };
    $('#cp').onclick = () => (src ? stop() : hear()); $('#modal [data-close]').onclick = close;
    $('#cs').onclick = async () => {
      $('#cs').disabled = true;
      const o = { id: U.uid().slice(0, 10), name: $('#cn').value.trim() || 'Звук', len: +len.toFixed(2), ring: long() ? 1 : 0 };
      try { const w = wav(await cut(buf, from, len, long())); await tx('readwrite', (s) => s.put(w, o.id)); } catch (e) { console.warn('own sound', e); $('#cs').disabled = false; return toast('Не удалось сохранить звук: нет места на диске', 'warn'); }
      save({ own: [...own(), o].slice(-60) }); onOk?.(o); close(); toast('Звук сохранён', 'ok');
    };
    upd();
  }
  async function delOwn(id) {
    const has = (o) => Object.fromEntries(Object.entries(o || {}).filter(([, v]) => (v.r || v) !== 'own:' + id));
    save({ own: own().filter((o) => o.id !== id), ev: has(C().ev), who: has(C().who), ...(C().ring === 'own:' + id ? { ring: 'ring_cut' } : {}) });
    if (S.me.hi === 'own:' + id) setHi('');
    sounds.forget(id); await tx('readwrite', (s) => s.delete(id)).catch(() => {});
  }

  // ---------- мой звук при входе: его слышат друзья ----------
  // S.me.hi — ссылка на звук, на сервер уходит «l:набор:событие» или номер загруженного файла (у каждого сервера свой, e.hiF)
  const hiFor = (e) => (!S.me.hi ? '' : S.me.hi.startsWith('own:') ? (e.hiF?.ts === S.me.hiTs ? `f:${e.hiF.id}` : null) : `l:${S.me.hi}`);
  async function sendHi(e, n, base, key) {
    if (!e || !S.me.hiTs) return; let hi = hiFor(e);
    if (hi === null) {
      const ts = S.me.hiTs, raw = await ownGet(S.me.hi.slice(4)); if (!raw || !key) return;
      try {
        const b = await sounds._ctx().decodeAudioData(raw.slice(0)), body = b.duration > 3.05 ? wav(await cut(b, 0, 3)) : raw;
        const r = await fetch(`${base}/api/upload?name=hi.wav`, { method: 'POST', headers: { 'x-zv-key': key, 'content-type': 'audio/wav' }, body });
        if (!r.ok || S.me.hiTs !== ts) return; e.hiF = { id: (await r.json()).id, ts }; A.saveServers(); hi = hiFor(e);
      } catch { return; } // нет связи — отправим при следующем подключении
    }
    n.send({ t: 'profile', name: S.me.name, color: S.me.color, hi });
  }
  function setHi(ref) {
    S.me = { ...S.me, hi: ref, hiTs: Math.max(Date.now(), (S.me.hiTs || 0) + 1) }; A.saveCfg({ profile: S.me });
    for (const [e, n, key] of A.links()) sendHi(e, n, n.base, key);
  }
  /** После подключения: у кого новее, того и звук — телефон и компьютер звучат одинаково. */
  async function syncHi(srv, e, n, base, key) {
    if (!srv || !e) return; const have = hiFor(e), my = S.me.hiTs || 0;
    if (srv.v === have) { if (srv.ts > my) { S.me = { ...S.me, hiTs: srv.ts }; if (e.hiF) e.hiF.ts = srv.ts; A.saveCfg({ profile: S.me }); } return; }
    if (my >= srv.ts) return sendHi(e, n, base, key);
    if (!srv.v.startsWith('f:')) { S.me = { ...S.me, hi: srv.v.slice(2), hiTs: srv.ts }; return A.saveCfg({ profile: S.me }); }
    try {
      const raw = await fileWav(`${base}/f/${srv.v.slice(2)}?k=${encodeURIComponent(key)}`); if (!raw) return;
      const o = { id: srv.v.slice(2, 12), name: 'Мой звук при входе', len: +((raw.byteLength - 44) / RATE / 2).toFixed(2) };
      await tx('readwrite', (s) => s.put(raw, o.id)); if (!own().some((x) => x.id === o.id)) save({ own: [...own(), o] });
      S.me = { ...S.me, hi: 'own:' + o.id, hiTs: srv.ts }; e.hiF = { id: srv.v.slice(2), ts: srv.ts }; A.saveCfg({ profile: S.me, servers: S.cfg.servers });
    } catch { /* не скачался — останется прежний */ }
  }
  async function fileWav(url) {
    const r = await fetch(url); if (!r.ok || +r.headers.get('content-length') > 400000) return null;
    const b = await r.arrayBuffer(); return b.byteLength > 44 && b.byteLength <= 400000 && new DataView(b).getUint32(0) === 0x52494646 ? b : null;
  }
  const hiAt = new Map(), hiBuf = new Map(); // не чаще раза в 20 с от одного человека; последние файлы держим в памяти
  /** Друг зашёл: его звук, если он есть и вы не против, иначе обычный. */
  async function friendIn(u) {
    const h = u.hi, quiet = !h || C().friends === false || S.deaf || !sounds.enabled || sounds.dead || A.voice.userVol[u.id]?.mute || Date.now() - (hiAt.get(u.id) || 0) < 20e3;
    if (quiet) return sounds.otherJoin();
    hiAt.set(u.id, Date.now());
    if (h.startsWith('l:')) return okRef(h.slice(2)) && !h.startsWith('l:own') ? sounds.play(h.slice(2), { gain: 0.8, max: 3.2 }) : sounds.otherJoin();
    try {
      let b = hiBuf.get(h);
      if (!b) { const raw = await fileWav(A.fileUrl(h.slice(2))); if (!raw) return sounds.otherJoin(); b = await sounds._ctx().decodeAudioData(raw); b.zg = Math.min(1.5, gainFor(b.getChannelData(0), b.sampleRate)); hiBuf.set(h, b); if (hiBuf.size > 12) hiBuf.delete(hiBuf.keys().next().value); }
      sounds._ctx(); sounds._src(b, { gain: sounds.level() * 0.8 * b.zg, max: 3.2 });
    } catch { sounds.otherJoin(); }
  }

  // ---------- вкладка «Звуки» ----------
  async function tab(body) {
    const row = (t, name, nt) => `<div class="snr" data-st="${esc(t)}"><button type="button" class="icon-btn" data-ls title="Послушать"><i class="pl">${icon('play', 14)}</i></button><b${nt ? ' data-nt' : ''}>${esc(name)}</b>${t.startsWith('who:') ? `<button type="button" class="icon-btn" data-wx title="Убрать">${icon('x', 15)}</button>` : ''}<button type="button" class="btn small" data-pk><span class="snv"></span>${icon('chevron', 14)}</button></div>`;
    const c = C(), set = SETS[c.set] ? c.set : 'cut', on = S.cfg.audio.sounds;
    const who = Object.entries(c.who || {});
    body.innerHTML = `<h2>Звуки</h2>
      <div class="switches"><div class="sw"><div>Звуки программы<small>Вход и выход, кнопки, сообщения. Звонок сюда не входит: его выключают в мелодии</small></div>${A.tg('sn-on', on)}</div></div>
      <div class="row2"><div class="field"><span class="lbl">Громкость звуков</span>${A.rng('sn-v', 0, 100, 5, c.vol ?? 70, '%', 'Громкость звуков')}</div>
        ${zv.ringNative ? '<p class="hint">Звонок играет с громкостью звонка телефона и молчит в беззвучном режиме</p>' : `<div class="field"><span class="lbl">Громкость звонка</span>${A.rng('sn-r', 0, 100, 5, c.rvol ?? 70, '%', 'Громкость звонка')}</div>`}</div>
      <div class="group"><span class="lbl">Набор</span><div class="seg" id="sn-set">${Object.entries(SETS).map(([k, s]) => `<button type="button" data-v="${k}" class="${k === set ? 'sel' : ''}"><b>${s.n}</b><small>${s.d}</small></button>`).join('')}</div><span class="hint">Нажмите, чтобы поставить и послушать</span></div>
      <div class="group"><span class="lbl">Звонок</span><div class="snl">${row('ring', 'Мелодия для всех')}${who.map(([id, x]) => row('who:' + id, personOf(id)?.name || x.n || 'Без имени', true)).join('')}</div>
        <div class="keyrow"><button type="button" class="btn small" id="sn-who">${icon('plus', 14)}Своя мелодия для друга</button></div>
        ${MOBILE ? '' : `<label class="field"><span class="lbl">Где играет звонок</span><select class="select" id="sn-out"><option value="">Там же, где разговор</option></select><span class="hint">Например, из колонок, если наушники лежат на столе</span></label>`}</div>
      <div class="group"><span class="lbl">Когда вы заходите в разговор</span><div class="snl">${row('hi', 'Мой звук для друзей')}</div>
        <span class="hint">${srvNew() || !S.info ? 'Его услышат все, кто уже в комнате. До 3 секунд' : 'Этот сервер ещё не обновлён: друзья услышат обычный звук. Обновить может владелец в «Управлении сервером»'}</span>
        <div class="switches"><div class="sw"><div>Слышать звуки друзей<small>Если выключить, все заходят с обычным звуком</small></div>${A.tg('sn-fr', c.friends !== false)}</div></div></div>
      ${EVENTS.map(([g, l]) => `<div class="group"><span class="lbl">${g}</span><div class="snl">${l.map(([e, n]) => row('ev:' + e, n)).join('')}</div></div>`).join('')}
      <div class="keyrow"><button type="button" class="btn small" id="sn-reset">Вернуть все звуки набора</button></div>
      <div class="group"><span class="lbl">Свои файлы</span><div class="snl" id="sn-own"></div><div class="keyrow"><button type="button" class="btn small" id="sn-add">${icon('plus', 14)}Добавить файл</button></div></div>`;
    const vals = () => { for (const r of body.querySelectorAll('.snr[data-st]')) { const h = refHtml(getT(r.dataset.st), r.dataset.st), v = r.querySelector('.snv'); if (v.innerHTML !== h) v.innerHTML = h; } $('#sn-reset').hidden = !Object.keys(C().ev || {}).length; };
    const ownList = () => { $('#sn-own').innerHTML = own().length ? own().map((o) => `<div class="snr" data-o="${esc(o.id)}"><button type="button" class="icon-btn" data-ls title="Послушать"><i class="pl">${icon('play', 14)}</i></button><b data-nt>${esc(o.name)}</b><small class="dim" data-nt>${secs(o.len)}</small><button type="button" class="icon-btn" data-ox title="Удалить">${icon('trash', 15)}</button></div>`).join('') : '<span class="hint">Пока пусто. Подойдёт любой mp3, wav, ogg или m4a, нужный кусок вырежете здесь же</span>'; };
    vals(); ownList();
    const again = () => { const y = body.scrollTop; tab(body); body.scrollTop = y; };
    A.bindTg('sn-on', (v) => A.updateAudio({ sounds: v }));
    A.bindTg('sn-fr', (v) => save({ friends: v }));
    const beep = U.debounce((r) => { hush(); if (r) listen(getT('ring'), null, true).then(() => setTimeout(hush, 1600)); else sounds.play(sounds.ref('message')); }, 200);
    A.bindRange('sn-v', '%', (v) => { save({ vol: v }); beep(false); });
    if ($('#sn-r')) A.bindRange('sn-r', '%', (v) => { save({ rvol: v }); beep(true); });
    $('#sn-set').onclick = async (e) => {
      const b = e.target.closest('button'); if (!b) return; hush(); save({ set: b.dataset.v }); for (const x of b.parentNode.children) x.classList.toggle('sel', x === b); vals();
      const me = pv = { el: null }; for (const ev of ['join', 'mute', 'message']) { if (pv !== me) return; const d = await sounds.play(sounds.base(ev)); await new Promise((r) => { me.t = setTimeout(r, Math.max(450, d * 1000 + 120)); }); }
    };
    body.onclick = (e) => {
      const r = e.target.closest('.snr'); if (!r) return; const t = r.dataset.st, b = e.target.closest('button');
      if (r.dataset.o) {
        const o = own().find((x) => x.id === r.dataset.o); if (!o) return;
        if (e.target.closest('[data-ox]')) { hush(); return delOwn(o.id).then(() => { ownList(); vals(); }); }
        return b && listen('own:' + o.id, r, o.ring);
      }
      if (e.target.closest('[data-wx]')) { hush(); setT(t, ''); return r.remove(); }
      if (e.target.closest('[data-pk]')) { hush(); return pick(b, t, vals); }
      if (b) { const ref = getT(t) || (t === 'hi' ? sounds.ref('otherJoin') : tKind(t) === 'ev' ? sounds.base(tId(t)) : getT('ring')); if (ref === 'sys') return toast('Это мелодия вашего телефона, она прозвучит при звонке'); listen(ref, r, isRing(t)); }
    };
    $('#sn-reset').onclick = () => { save({ ev: {} }); vals(); toast('Все события снова звучат как в наборе', 'ok'); };
    $('#sn-add').onclick = () => { hush(); addFile('any'); };
    $('#sn-who').onclick = (e) => {
      const btn = e.currentTarget, r0 = btn.getBoundingClientRect(), at = { getBoundingClientRect: () => r0 }, seen = new Set(Object.keys(C().who || {}));
      const l = A.allPeople().filter(({ u }) => !seen.has(u.id) && seen.add(u.id)).sort((a, b) => a.u.name.localeCompare(b.u.name));
      if (!l.length) return toast('Здесь пока никого нет: друзья появятся, когда зайдут на сервер');
      A.openMenu(at, l.slice(0, 80).map(({ u }) => ({ label: u.name, icon: 'users', fn: () => { setT('who:' + u.id, getT('ring')); const n = C().who; n[u.id].n = u.name; save({ who: n }); again(); const p = body.querySelector(`[data-st="who:${CSS.escape(u.id)}"] [data-pk]`); if (p) { p.scrollIntoView({ block: 'nearest' }); pick(p, 'who:' + u.id, () => body.querySelectorAll('.snv').forEach((v) => { const t = v.closest('.snr').dataset.st; if (t) v.innerHTML = refHtml(getT(t), t); })); } } })));
    };
    if ($('#sn-out')) {
      const d = await A.listDevices().catch(() => null), sel = $('#sn-out'); if (!sel) return;
      const outs = (d?.outputs || []).filter((x) => x.id !== 'default' && x.id !== 'communications');
      sel.insertAdjacentHTML('beforeend', `<option value="default">Устройство Windows по умолчанию</option>${outs.map((x) => `<option value="${esc(x.id)}" data-nt>${esc(x.label)}</option>`).join('')}`);
      sel.value = c.ringOut || ''; if (sel.selectedIndex < 0) sel.value = '';
      sel.onchange = () => save({ ringOut: sel.value });
    }
  }
  return { start, tab, pick, hush, syncHi, friendIn, whoName: (id) => refHtml(getT('who:' + id), 'who:' + id), ringFor: (m) => C().who?.[m.group ? m.room : m.from.id]?.r || '', cutDialog };
}
