// Rumpus — редактор стикера: кадр, фон, подпись. Всё считается на устройстве.
import { icon } from './icons.js';

const $ = (s, r = document) => r.querySelector(s);
const OUT = 512, SRC = 1024, MAX = 512 * 1024, COL = ['#ffffff', '#111111', '#ffd83d', '#ff5147', '#4cc3ff'];
const cv = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; };
const clamp = (a, v, b) => Math.min(b, Math.max(a, v));
const font = (px) => `700 ${px}px Oswald, Impact, sans-serif`;

/** Убрать фон: отдельный поток живёт только пока считает. */
function cutOut(src) {
  return new Promise((ok, no) => {
    const w = new Worker(new URL('./cut.js', import.meta.url), { type: 'module' }), end = (f, v) => { clearTimeout(t); w.terminate(); f(v); }, t = setTimeout(() => end(no, new Error('слишком долго')), 90000);
    w.onmessage = ({ data: d }) => (d.mask ? end(ok, d.mask) : end(no, new Error(d.err))); w.onerror = (e) => end(no, new Error(e.message || 'поток не запустился'));
    createImageBitmap(src).then((bmp) => w.postMessage({ bmp }, [bmp]), (e) => end(no, e));
  });
}

/** Открыть редактор. Вернёт готовый файл или null, если человек передумал. */
export function editSticker(A, file, { title = 'Новый стикер', ok = 'Готово' } = {}) {
  return new Promise(async (done) => {
    let bmp; try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch { A.toast('Картинка не открылась. Попробуйте JPG или PNG', 'warn'); return done(null); }
    const k0 = Math.min(1, SRC / Math.max(bmp.width, bmp.height)), im = cv(bmp.width * k0, bmp.height * k0), ix = im.getContext('2d'); ix.imageSmoothingQuality = 'high'; ix.drawImage(bmp, 0, 0, im.width, im.height); bmp.close();
    const E = { rot: 0, flip: 1, shape: 'free', z: 1, x: 0, y: 0, mask: null, line: false, tool: 'move', br: 40, caps: [{ t: '' }, { t: '' }], cs: 13, cc: COL[0], tab: 'frame' };
    let cut = im, undo = [], touched = false, busy = false, cur = null, res = null, raf = 0, alive = true;

    const close = A.openModal(`<div class="dlg ste"><h2>${icon('sticker', 18)}<span class="el">${title}</span><button type="button" class="icon-btn" id="se-un" title="Отменить мазок" aria-label="Отменить мазок" hidden>${icon('undo', 18)}</button></h2>
      <div class="se-b"><div class="se-s"><canvas id="se-c" aria-label="Стикер. Подвиньте картинку, чтобы выбрать кадр"></canvas><div class="se-w" id="se-w" hidden>Убираю фон…</div></div>
      <div class="se-p"><div class="sg" id="se-t">${[['frame', 'Кадр'], ['bg', 'Фон'], ['cap', 'Подпись']].map(([k, n]) => `<button type="button" data-t0="${k}">${n}</button>`).join('')}</div><div class="se-q" id="se-q"></div></div></div>
      <div class="dlg-btns"><button type="button" class="btn" id="se-no">Отмена</button><button type="button" class="btn primary" id="se-ok">${ok}</button></div></div>`, { onClose: () => { alive = false; cancelAnimationFrame(raf); removeEventListener('keydown', key, true); removeEventListener('resize', fit); done(res); }, guard: () => leave() });
    const c = $('#se-c'), x = c.getContext('2d');

    // ---------- геометрия ----------
    const size = () => { const turn = E.rot % 2, w = turn ? im.height : im.width, h = turn ? im.width : im.height; if (E.shape !== 'free') return [1, 1, w, h]; const m = Math.max(w, h); return [w / m, h / m, w, h]; };
    /** Где лежит картинка при длинной стороне кадра S. */
    function place(S) {
      const [fw, fh, w, h] = size(), pad = E.line ? .045 : 0, s = Math.max(fw * S / w, fh * S / h) * E.z * (1 - pad * 2);
      return new DOMMatrix().translate(fw * S / 2 + E.x * S, fh * S / 2 + E.y * S).rotate(E.rot * 90).scale(s * E.flip, s).translate(-im.width / 2, -im.height / 2);
    }
    function path(g, W, H, pad) {
      g.beginPath(); if (E.shape === 'round') g.ellipse(W / 2, H / 2, W / 2 - pad, H / 2 - pad, 0, 0, 7); else g.roundRect(pad, pad, W - pad * 2, H - pad * 2, E.mask ? 0 : Math.min(W, H) * .07);
    }
    /** Подписи: перенос по словам, длинное слово уменьшает буквы. */
    function lines(g, cap, W, S) {
      let px = E.cs / 100 * S; const t = cap.t.trim().toUpperCase(); if (!t) return null; const lim = W * .95; g.font = font(px);
      const wide = Math.max(...t.split(/\s+/).map((v) => g.measureText(v).width)); if (wide > lim) { px *= lim / wide; g.font = font(px); }
      const out = ['']; for (const v of t.split(/\s+/)) { const n = out.at(-1) ? out.at(-1) + ' ' + v : v; if (g.measureText(n).width <= lim) out[out.length - 1] = n; else out.push(v); }
      return { px, out, w: Math.max(...out.map((v) => g.measureText(v).width)), h: out.length * px * 1.12 };
    }
    function caption(g, i, W, H, S) {
      const cap = E.caps[i], l = lines(g, cap, W, S); if (!l) { cap.box = null; return; }
      const cy = clamp(l.h / 2, (cap.y ?? (i ? 1 : 0)) * H, H - l.h / 2 - S * .01), cx = clamp(Math.min(W / 2, l.w / 2 + S * .02), (cap.x ?? .5) * W, Math.max(W / 2, W - l.w / 2 - S * .02)); cap.box = [cx - l.w / 2, cy - l.h / 2, l.w, l.h, cx, cy].map((v, j) => v / (j % 2 ? H : W));
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.miterLimit = 2; g.lineWidth = l.px * .2; g.strokeStyle = E.cc === '#111111' ? '#fff' : '#000'; g.fillStyle = E.cc;
      l.out.forEach((v, j) => { const y = cy - l.h / 2 + l.px * 1.12 * (j + .5) + l.px * .04; g.strokeText(v, cx, y); g.fillText(v, cx, y); });
    }
    function paint(g, S, stage) {
      const [fw, fh] = size(), W = fw * S, H = fh * S, M = place(S), pad = E.line ? S * .045 : 0, L = cv(W, H), l = L.getContext('2d');
      g.clearRect(0, 0, W, H); l.imageSmoothingQuality = 'high'; l.save(); path(l, W, H, pad); l.clip(); l.setTransform(M); l.drawImage(cut, 0, 0); l.restore();
      if (E.line) { // белый контур: силуэт по кругу под картинкой
        const Q = cv(W, H), q = Q.getContext('2d'); q.drawImage(L, 0, 0); q.globalCompositeOperation = 'source-in'; q.fillStyle = '#fff'; q.fillRect(0, 0, W, H);
        const r = S * .02; for (let i = 0; i < 28; i++) g.drawImage(Q, Math.cos(i / 28 * 6.2832) * r, Math.sin(i / 28 * 6.2832) * r);
      }
      if (stage && E.tool === 'back' && E.tab === 'bg') { g.save(); g.globalAlpha = .28; g.setTransform(M); g.drawImage(im, 0, 0); g.restore(); }
      g.drawImage(L, 0, 0); caption(g, 0, W, H, S); caption(g, 1, W, H, S);
    }
    function fit() { const [fw, fh] = size(), b = c.parentElement.clientWidth, s = Math.min(b / fw, c.parentElement.clientHeight / fh); c.style.width = fw * s + 'px'; c.style.height = fh * s + 'px'; const S = Math.min(1024, Math.round(Math.max(fw, fh) * s * devicePixelRatio)); c.width = Math.round(fw * S); c.height = Math.round(fh * S); E.S = S; draw(); const f = document.activeElement; if (f?.matches?.('.ste .txt')) f.scrollIntoView({ block: 'center' }); } // открылась клавиатура: поле подписи остаётся на виду
    function draw() { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; if (!alive) return; paint(x, E.S, true); if (cur && brush()) { x.lineWidth = Math.max(1.5, E.S * .004); for (const [s, d] of [['#000', 1], ['#fff', 0]]) { x.strokeStyle = s; x.beginPath(); x.arc(cur[0], cur[1], E.br / 1000 * E.S + d, 0, 7); x.stroke(); } } }); }
    const brush = () => E.tab === 'bg' && E.tool !== 'move';
    const recut = () => { if (!E.mask) { cut = im; return; } if (cut === im) cut = cv(im.width, im.height); const g = cut.getContext('2d'); g.globalCompositeOperation = 'copy'; g.drawImage(im, 0, 0); g.globalCompositeOperation = 'destination-in'; g.drawImage(E.mask, 0, 0); };
    const copy = (m) => { const o = cv(im.width, im.height), g = o.getContext('2d'); if (m) g.drawImage(m, 0, 0); else { g.fillStyle = '#fff'; g.fillRect(0, 0, o.width, o.height); } return o; };
    const keep = () => { undo.push(E.mask && copy(E.mask)); if (undo.length > 8) undo.shift(); $('#se-un').hidden = false; };
    const back = () => { if (!undo.length || busy) return; E.mask = undo.pop(); $('#se-un').hidden = !undo.length; recut(); side(); draw(); };

    // ---------- фон ----------
    async function wipe() {
      if (busy) return; busy = true; $('#se-w').hidden = false; side();
      try {
        const m = await cutOut(im); if (!alive) return; const d = m.data; let x0 = m.width, y0 = m.height, x1 = -1, y1 = -1, n = 0;
        for (let j = 0; j < m.height; j += 2) for (let i = 0; i < m.width; i += 2) if (d[(j * m.width + i) * 4 + 3] > 90) { n++; if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j; }
        if (n * 4 < m.width * m.height * .01) A.toast('Не вышло понять, что оставить. Сотрите лишнее кистью', 'warn', null, 6000);
        else {
          keep(); E.mask = cv(im.width, im.height); E.mask.getContext('2d').putImageData(m, 0, 0); recut(); touched = true; E.line = true;
          // то, что осталось, — в середину и крупно
          E.z = 1; E.x = E.y = 0; const M = place(1), p = [[x0, y0], [x1, y0], [x0, y1], [x1, y1]].map(([a, b]) => M.transformPoint(new DOMPoint(a, b))), X = p.map((v) => v.x), Y = p.map((v) => v.y), [fw, fh] = size(), bw = Math.max(...X) - Math.min(...X), bh = Math.max(...Y) - Math.min(...Y);
          E.z = clamp(.5, Math.min(fw / bw, fh / bh) * .9, 5); E.x = (fw / 2 - (Math.max(...X) + Math.min(...X)) / 2) * E.z; E.y = (fh / 2 - (Math.max(...Y) + Math.min(...Y)) / 2) * E.z;
        }
      } catch (e) { if (alive) A.toast(`Не получилось убрать фон: ${e.message}`, 'warn', null, 7000); }
      busy = false; if (!alive) return; $('#se-w').hidden = true; side(); draw();
    }

    // ---------- панель ----------
    const rng = (k, n, min, max, v) => `<label class="se-r"><span>${n}</span><input type="range" data-k="${k}" min="${min}" max="${max}" value="${v}" style="--p:${(v - min) / (max - min) * 100}%"></label>`;
    const zv = () => Math.round(Math.log10(E.z / .5) * 100), seg = (k, l, v) => `<div class="sg">${l.map(([a, n]) => `<button type="button" data-${k}="${a}" aria-pressed="${a === v}">${n}</button>`).join('')}</div>`;
    function side() {
      for (const b of document.querySelectorAll('#se-t button')) b.setAttribute('aria-pressed', String(b.dataset.t0 === E.tab)); c.classList.toggle('br', brush());
      $('#se-q').innerHTML = E.tab === 'frame' ? `${seg('sh', [['free', 'Как есть'], ['sq', 'Квадрат'], ['round', 'Круг']], E.shape)}${rng('z', 'Размер', 0, 100, zv())}
        <div class="se-l"><button type="button" class="btn" data-do="rot">${icon('rotate', 16)}Повернуть</button><button type="button" class="btn" data-do="flip">${icon('flip', 16)}Отразить</button></div><p class="hint">Двигайте картинку прямо в окне. Приблизить можно колёсиком или двумя пальцами.</p>`
        : E.tab === 'bg' ? `<div class="se-l"><button type="button" class="btn${E.mask ? '' : ' primary'}" data-do="wipe"${busy ? ' disabled' : ''}>${icon('wand', 16)}${busy ? 'Убираю фон…' : 'Убрать фон'}</button>${E.mask ? '<button type="button" class="btn" data-do="orig">Как было</button>' : ''}</div>
        ${seg('tl', [['move', 'Двигать'], ['era', 'Стереть'], ['back', 'Вернуть']], E.tool)}${E.tool === 'move' ? '' : rng('br', 'Кисть', 8, 120, E.br)}
        <label class="check"><input type="checkbox" id="se-ln"${E.line ? ' checked' : ''}>Белый контур</label><p class="hint">${E.mask ? 'Осталось лишнее или пропал кусок — поправьте кистью «Стереть» или «Вернуть».' : 'Фон убирается на вашем устройстве, картинка никуда не отправляется.'}</p>`
        : `<input class="txt" id="se-a" maxlength="80" placeholder="Сверху" aria-label="Подпись сверху" value=""><input class="txt" id="se-z" maxlength="80" placeholder="Снизу" aria-label="Подпись снизу" value="">${rng('cs', 'Буквы', 6, 26, E.cs)}
        <div class="se-k">${COL.map((v, i) => `<button type="button" data-cl="${v}" style="--k:${v}" aria-pressed="${v === E.cc}" aria-label="${['Белый', 'Чёрный', 'Жёлтый', 'Красный', 'Голубой'][i]}"></button>`).join('')}</div><p class="hint">Подпись можно взять и передвинуть прямо на картинке.</p>`;
      if (E.tab === 'cap') { $('#se-a').value = E.caps[0].t; $('#se-z').value = E.caps[1].t; }
    }
    const zoom = (z, s) => { const o = E.z; E.z = clamp(.5, z, 5); E.x *= E.z / o; E.y *= E.z / o; touched = true; const r = !s && $('[data-k="z"]'); if (r) { r.value = zv(); r.style.setProperty('--p', zv() + '%'); } draw(); };
    $('.ste').addEventListener('input', (e) => {
      const t = e.target, k = t.dataset.k; touched = true;
      if (k) { t.style.setProperty('--p', (t.value - t.min) / (t.max - t.min) * 100 + '%'); if (k === 'z') return zoom(.5 * 10 ** (t.value / 100), true); E[k] = +t.value; if (k === 'br') cur = [c.width / 2, c.height / 2]; return draw(); }
      if (t.id === 'se-ln') { E.line = t.checked; return draw(); }
      const i = t.id === 'se-a' ? 0 : t.id === 'se-z' ? 1 : -1; if (i < 0) return; E.caps[i].t = t.value; draw(); document.fonts.load(font(40), t.value.toUpperCase() || '\u0410').then(draw, () => {});
    });
    $('.ste').addEventListener('change', (e) => { if (e.target.dataset.k === 'br') { cur = null; draw(); } });
    $('.ste').addEventListener('click', (e) => {
      const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
      if (b.id === 'se-un') return back(); if (b.id === 'se-no') return leave(); if (b.id === 'se-ok') return save();
      if (d.t0) { E.tab = d.t0; side(); return draw(); }
      if (d.sh) { E.shape = d.sh; E.x = E.y = 0; touched = true; side(); return fit(); }
      if (d.tl) { E.tool = d.tl; side(); return draw(); }
      if (d.cl) { E.cc = d.cl; side(); return draw(); }
      if (d.do === 'rot') { E.rot = (E.rot + 1) % 4; [E.x, E.y] = [-E.y, E.x]; touched = true; return fit(); }
      if (d.do === 'flip') { if (E.rot % 2) { E.rot = (E.rot + 2) % 4; } E.flip *= -1; E.x *= -1; touched = true; return draw(); }
      if (d.do === 'wipe') return wipe(); if (d.do === 'orig') { keep(); E.mask = null; recut(); side(); draw(); }
    });

    // ---------- мышь и пальцы ----------
    const P = new Map(); let g0 = null; const at = (e) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) / r.width * c.width, (e.clientY - r.top) / r.height * c.height]; };
    const src = (p) => place(E.S).inverse().transformPoint(new DOMPoint(p[0], p[1]));
    function dab(a, b) { if (!E.mask) { E.mask = copy(null); recut(); } const g = E.mask.getContext('2d'), M = place(E.S), s = Math.hypot(M.a, M.b), p = src(a), q = src(b); g.save(); g.globalCompositeOperation = E.tool === 'era' ? 'destination-out' : 'source-over'; g.strokeStyle = '#fff'; g.lineCap = g.lineJoin = 'round'; g.lineWidth = E.br / 500 * E.S / s; g.filter = `blur(${(1.2 / s).toFixed(2)}px)`; g.beginPath(); g.moveTo(p.x, p.y); g.lineTo(q.x + .01, q.y); g.stroke(); g.restore(); recut(); draw(); }
    c.addEventListener('pointerdown', (e) => {
      if (busy || e.button) return; e.preventDefault(); c.setPointerCapture(e.pointerId); const p = at(e); P.set(e.pointerId, p); touched = true;
      if (P.size === 2) { const [a, b] = [...P.values()]; if (g0?.k === 'br') back(); g0 = { k: 'two', d: Math.hypot(a[0] - b[0], a[1] - b[1]), z: E.z, m: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], x: E.x, y: E.y }; return; }
      if (brush()) { keep(); g0 = { k: 'br', p }; cur = p; return dab(p, p); }
      const i = [1, 0].find((j) => { const b = E.caps[j].box, u = p[0] / c.width, v = p[1] / c.height; return b && u >= b[0] - .02 && u <= b[0] + b[2] + .02 && v >= b[1] - .02 && v <= b[1] + b[3] + .02; });
      g0 = i !== undefined ? { k: 'cap', i, p, b: E.caps[i].box } : { k: 'mv', p, x: E.x, y: E.y };
    });
    c.addEventListener('pointermove', (e) => {
      const p = at(e); if (brush() && e.pointerType === 'mouse') { cur = p; draw(); } if (!P.has(e.pointerId) || !g0) return; const old = P.get(e.pointerId); P.set(e.pointerId, p);
      if (g0.k === 'two' && P.size === 2) { const [a, b] = [...P.values()], z = clamp(.5, g0.z * Math.hypot(a[0] - b[0], a[1] - b[1]) / (g0.d || 1), 5), r = z / g0.z; E.x = g0.x * r + ((a[0] + b[0]) / 2 - g0.m[0]) / E.S; E.y = g0.y * r + ((a[1] + b[1]) / 2 - g0.m[1]) / E.S; E.z = z; const s = $('[data-k="z"]'); if (s) { s.value = zv(); s.style.setProperty('--p', zv() + '%'); } return draw(); }
      if (g0.k === 'br') { cur = p; return dab(old, p); }
      if (g0.k === 'cap') { const o = E.caps[g0.i]; o.x = g0.b[4] + (p[0] - g0.p[0]) / c.width; o.y = g0.b[5] + (p[1] - g0.p[1]) / c.height; return draw(); }
      if (g0.k === 'mv') { E.x = clamp(-1.5, g0.x + (p[0] - g0.p[0]) / E.S, 1.5); E.y = clamp(-1.5, g0.y + (p[1] - g0.p[1]) / E.S, 1.5); draw(); }
    });
    const up = (e) => { P.delete(e.pointerId); if (!P.size) g0 = null; else if (g0?.k === 'two') { const p = [...P.values()][0]; g0 = brush() ? null : { k: 'mv', p, x: E.x, y: E.y }; } if (e.pointerType !== 'mouse') cur = null; draw(); };
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('pointerleave', () => { if (cur && !P.size) { cur = null; draw(); } });
    c.addEventListener('wheel', (e) => { e.preventDefault(); if (!busy) zoom(E.z * (e.deltaY < 0 ? 1.08 : .926)); }, { passive: false });

    // ---------- закрыть и сохранить ----------
    let sure = 0; function leave() { if (touched && Date.now() - sure > 4000) { sure = Date.now(); const b = $('#se-no'); b.textContent = 'Точно закрыть?'; b.classList.add('danger'); setTimeout(() => { if (b.isConnected) { b.textContent = 'Отмена'; b.classList.remove('danger'); } }, 4000); return; } close(); }
    function key(e) { if (e.code === 'KeyZ' && (e.ctrlKey || e.metaKey) && e.target.tagName !== 'INPUT') { e.preventDefault(); e.stopImmediatePropagation(); back(); } }
    function render(S) { const [fw, fh] = size(), o = cv(fw * S, fh * S), g = o.getContext('2d', { willReadFrequently: true }); paint(g, S, false); const d = g.getImageData(0, 0, o.width, o.height).data; let x0 = o.width, y0 = o.height, x1 = -1, y1 = -1; for (let j = 0, i = 3; j < o.height; j++) for (let k = 0; k < o.width; k++, i += 4) if (d[i] > 8) { if (k < x0) x0 = k; if (k > x1) x1 = k; if (j < y0) y0 = j; y1 = j; } return { o, b: [x0, y0, x1 - x0 + 1, y1 - y0 + 1] }; }
    async function save() {
      if (busy) return; busy = true; const b = $('#se-ok'); b.disabled = true;
      try {
        await document.fonts.load(font(40), E.caps.map((v) => v.t).join('').toUpperCase() || '\u0410').catch(() => {});
        let r = render(OUT); if (r.b[2] < 4 || r.b[3] < 4) { A.toast('Стикер получился пустым', 'warn'); busy = false; b.disabled = false; return; }
        const k = Math.min(2, OUT / Math.max(r.b[2], r.b[3])); if (k > 1.02) r = render(Math.floor(OUT * k)); // пустые края убираем, рисунок оставляем крупным
        const s = Math.min(1, OUT / Math.max(r.b[2], r.b[3])), o = cv(r.b[2] * s, r.b[3] * s), g = o.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(r.o, ...r.b, 0, 0, o.width, o.height);
        let q; for (const v of [.92, .8, .6]) { q = await new Promise((f) => o.toBlob(f, 'image/webp', v)); if (q && q.size <= MAX) break; }
        res = new File([q], (file.name || 'sticker').replace(/\.[^.]+$/, '') + '.webp', { type: 'image/webp' }); res.ready = { w: o.width, h: o.height }; close();
      } catch (e) { A.toast(`Стикер не сохранился: ${e.message}`, 'warn'); busy = false; b.disabled = false; }
    }
    addEventListener('keydown', key, true); addEventListener('resize', fit); side(); fit(); document.fonts.load(font(40), '\u0410a').then(draw, () => {});
  });
}
