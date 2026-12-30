// Рисунок поверх трансляции: штрихи в долях картинки (0…1), сами гаснут через несколько секунд.
// Этот же файл main.js вставляет в прозрачное окно на мониторе ведущего, поэтому здесь нет импортов.
export function createInk(canvas, area) {
  const LIFE = 5000, FADE = 900, strokes = new Map(), g = canvas.getContext('2d');
  let raf = 0;
  const box = area || (() => ({ x: 0, y: 0, w: canvas.clientWidth, h: canvas.clientHeight }));
  function draw() {
    raf = 0;
    const now = performance.now(), d = window.devicePixelRatio || 1, W = Math.round(canvas.clientWidth * d), H = Math.round(canvas.clientHeight * d);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, W, H);
    const b = box(), names = new Map(); let next = Infinity;
    for (const [k, s] of strokes) {
      const left = s.at + LIFE - now; if (left <= 0) { strokes.delete(k); continue; }
      next = Math.min(next, left > FADE ? left - FADE : 0);
      g.globalAlpha = Math.min(1, left / FADE); g.lineCap = g.lineJoin = 'round';
      const X = (i) => b.x + s.p[i] * b.w, Y = (i) => b.y + s.p[i + 1] * b.h, n = s.p.length, w = Math.max(3, Math.min(7, b.w / 260));
      g.beginPath(); g.moveTo(X(0), Y(0));
      if (n < 4) g.lineTo(X(0) + 0.1, Y(0));
      for (let i = 2; i < n - 2; i += 2) g.quadraticCurveTo(X(i), Y(i), (X(i) + X(i + 2)) / 2, (Y(i) + Y(i + 2)) / 2);
      if (n >= 4) g.lineTo(X(n - 2), Y(n - 2));
      g.strokeStyle = 'rgba(0,0,0,.55)'; g.lineWidth = w + 3; g.stroke(); g.strokeStyle = s.c; g.lineWidth = w; g.stroke();
      names.set(s.u, [s.n, s.c, X(n - 2), Y(n - 2), g.globalAlpha]);
    }
    g.font = '600 13px "Segoe UI", Roboto, sans-serif'; g.textBaseline = 'middle';
    for (const [n, c, x, y, a] of names.values()) {
      if (!n) continue;
      const w = g.measureText(n).width + 14, l = Math.max(2, Math.min(x + 12, canvas.clientWidth - w - 2)), t = Math.max(2, Math.min(y + 10, canvas.clientHeight - 24));
      g.globalAlpha = a; g.fillStyle = 'rgba(16,18,22,.86)'; g.beginPath(); g.roundRect(l, t, w, 22, 7); g.fill(); g.fillStyle = c; g.fillText(n, l + 7, t + 11.5);
    }
    g.globalAlpha = 1;
    // пока штрихи просто видны, кадры не рисуем: ждём, когда начнут гаснуть
    if (strokes.size) { if (next > 60) wait(next); else raf = requestAnimationFrame(draw); }
  }
  let tm = 0;
  function wait(ms) { clearTimeout(tm); tm = setTimeout(kick, ms); }
  function kick() { clearTimeout(tm); if (!raf) raf = requestAnimationFrame(draw); }
  return {
    /** m: { u — кто, n — имя, c — цвет, k — номер штриха, p — новые точки [x, y, …] } */
    add(m) {
      const k = m.u + '/' + m.k; let s = strokes.get(k);
      if (!s) { if (!m.p.length) return; if (strokes.size > 60) strokes.delete(strokes.keys().next().value); s = { u: m.u, n: m.n, c: m.c, p: [] }; strokes.set(k, s); }
      if (s.p.length < 6000) s.p.push(...m.p); s.at = performance.now(); kick();
    },
    clear() { strokes.clear(); kick(); },
    kick, get size() { return strokes.size; },
    stop() { clearTimeout(tm); cancelAnimationFrame(raf); },
  };
}
