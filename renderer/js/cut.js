// Rumpus — убрать фон у картинки. Работает прямо на устройстве, картинка никуда не отправляется.
// Отдельный поток: запускается по нажатию и сразу завершается, чтобы не держать память.
import * as ort from '../vendor/cut/ort.js';

const DIR = new URL('../vendor/cut/', import.meta.url).href, N = 320;
ort.env.wasm.numThreads = 1; ort.env.wasm.wasmPaths = { mjs: DIR + 'ort-wasm.js', wasm: DIR + 'ort-wasm.wasm' };

/** Среднее по квадрату со стороной 2r+1 за один проход. */
function box(a, r) {
  const t = new Float32Array(N * N), o = new Float32Array(N * N);
  for (let y = 0; y < N; y++) { let s = 0, n = 0, i = y * N; for (let x = 0; x < r; x++) { s += a[i + x]; n++; } for (let x = 0; x < N; x++) { if (x + r < N) { s += a[i + x + r]; n++; } if (x - r - 1 >= 0) { s -= a[i + x - r - 1]; n--; } t[i + x] = s / n; } }
  for (let x = 0; x < N; x++) { let s = 0, n = 0; for (let y = 0; y < r; y++) { s += t[y * N + x]; n++; } for (let y = 0; y < N; y++) { if (y + r < N) { s += t[(y + r) * N + x]; n++; } if (y - r - 1 >= 0) { s -= t[(y - r - 1) * N + x]; n--; } o[y * N + x] = s / n; } }
  return o;
}

self.onmessage = async ({ data: { bmp } }) => {
  try {
    const w = bmp.width, h = bmp.height, c = new OffscreenCanvas(N, N), x = c.getContext('2d', { willReadFrequently: true });
    x.imageSmoothingQuality = 'high'; x.drawImage(bmp, 0, 0, N, N); const d = x.getImageData(0, 0, N, N).data, T = N * N, inp = new Float32Array(3 * T), g = new Float32Array(T);
    let mx = 1; for (let i = 0; i < T * 4; i += 4) mx = Math.max(mx, d[i], d[i + 1], d[i + 2]);
    for (let i = 0; i < T; i++) { const R = d[i * 4] / mx, G = d[i * 4 + 1] / mx, B = d[i * 4 + 2] / mx; inp[i] = (R - .485) / .229; inp[T + i] = (G - .456) / .224; inp[2 * T + i] = (B - .406) / .225; g[i] = (.299 * R + .587 * G + .114 * B); }
    const s = await ort.InferenceSession.create(DIR + 'u2netp.onnx', { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
    const r = await s.run({ [s.inputNames[0]]: new ort.Tensor('float32', inp, [1, 3, N, N]) }), p = r[s.outputNames[0]].data;
    let lo = 1, hi = 0; for (let i = 0; i < T; i++) { if (p[i] < lo) lo = p[i]; if (p[i] > hi) hi = p[i]; } const m = new Float32Array(T); for (let i = 0; i < T; i++) m[i] = (p[i] - lo) / (hi - lo || 1);
    // мелкие обрывки в стороне от главного убираем
    const id = new Int32Array(T), st = [], ar = [0]; for (let i = 0; i < T; i++) if (!id[i] && m[i] > .4) { const k = ar.length; let n = 0; st.push(i); id[i] = k; while (st.length) { const j = st.pop(), jx = j % N; n++; for (const v of [jx ? j - 1 : -1, jx < N - 1 ? j + 1 : -1, j - N, j + N]) if (v >= 0 && v < T && !id[v] && m[v] > .4) { id[v] = k; st.push(v); } } ar.push(n); }
    const big = Math.max(...ar) * .03; for (let i = 0; i < T; i++) if (id[i] && ar[id[i]] < big) m[i] = 0; else if (!id[i]) m[i] *= .6;
    // край по самой картинке: коэффициенты считаем на маленькой, применяем к полной
    const R = 4, eps = 4e-4, mul = (a, b) => { const o = new Float32Array(T); for (let i = 0; i < T; i++) o[i] = a[i] * b[i]; return o; };
    const mg = box(g, R), mm = box(m, R), gm = box(mul(g, m), R), gg = box(mul(g, g), R), a = new Float32Array(T), b = new Float32Array(T);
    for (let i = 0; i < T; i++) { a[i] = (gm[i] - mg[i] * mm[i]) / (gg[i] - mg[i] * mg[i] + eps); b[i] = mm[i] - a[i] * mg[i]; } const A = box(a, R), B = box(b, R);
    const f = new OffscreenCanvas(w, h), y = f.getContext('2d', { willReadFrequently: true }); y.drawImage(bmp, 0, 0); const im = y.getImageData(0, 0, w, h), q = im.data; bmp.close();
    for (let j = 0; j < h; j++) {
      const v = Math.min(N - 1, Math.max(0, (j + .5) * N / h - .5)), v0 = v | 0, v1 = Math.min(N - 1, v0 + 1), fv = v - v0;
      for (let i = 0; i < w; i++) {
        const u = Math.min(N - 1, Math.max(0, (i + .5) * N / w - .5)), u0 = u | 0, u1 = Math.min(N - 1, u0 + 1), fu = u - u0, L = (k) => (k[v0 * N + u0] * (1 - fu) + k[v0 * N + u1] * fu) * (1 - fv) + (k[v1 * N + u0] * (1 - fu) + k[v1 * N + u1] * fu) * fv;
        const e = (j * w + i) * 4, l = (.299 * q[e] + .587 * q[e + 1] + .114 * q[e + 2]) / mx, k = Math.min(1, Math.max(0, (L(A) * l + L(B) - .3) / .42)); q[e + 3] = q[e + 3] * k * k * (3 - 2 * k); q[e] = q[e + 1] = q[e + 2] = 255;
      }
    }
    self.postMessage({ mask: new ImageData(q, w, h) }, [q.buffer]);
  } catch (e) { self.postMessage({ err: String(e?.message || e) }); }
};
