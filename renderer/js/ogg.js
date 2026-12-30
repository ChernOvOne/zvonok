// Звук разговора (16 бит, моно) → маленький файл Ogg Opus. Сжимает сам браузер (WebCodecs), здесь только упаковка.
const CRC = (() => { const t = new Uint32Array(256); for (let i = 0; i < 256; i++) { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1; t[i] = r >>> 0; } return t; })();
function page(serial, seq, gran, flags, packets) {
  const seg = []; let len = 0;
  for (const p of packets) { let n = p.length; len += n; while (n >= 255) { seg.push(255); n -= 255; } seg.push(n); }
  const b = new Uint8Array(27 + seg.length + len), v = new DataView(b.buffer);
  b.set([0x4f, 0x67, 0x67, 0x53, 0, flags]); v.setBigInt64(6, BigInt(gran), true); v.setUint32(14, serial, true); v.setUint32(18, seq, true); b[26] = seg.length; b.set(seg, 27);
  let o = 27 + seg.length; for (const p of packets) { b.set(p, o); o += p.length; }
  let c = 0; for (const x of b) c = ((c << 8) ^ CRC[((c >>> 24) ^ x) & 255]) >>> 0;
  v.setUint32(22, c, true); return b;
}
const te = new TextEncoder();
function head(rate, skip) { const b = new Uint8Array(19), v = new DataView(b.buffer); b.set(te.encode('OpusHead')); b[8] = 1; b[9] = 1; v.setUint16(10, skip, true); v.setUint32(12, rate, true); return b; }
function tags() { const n = te.encode('zvonok'), b = new Uint8Array(8 + 4 + n.length + 4), v = new DataView(b.buffer); b.set(te.encode('OpusTags')); v.setUint32(8, n.length, true); b.set(n, 12); return b; }

async function opus(pcm, rate, bitrate) {
  const cfg = { codec: 'opus', sampleRate: rate, numberOfChannels: 1, bitrate };
  if (!globalThis.AudioEncoder || !(await AudioEncoder.isConfigSupported(cfg).catch(() => null))?.supported) return null;
  const out = []; let bad = null, skip = 312;
  const enc = new AudioEncoder({ error: (e) => { bad = e; }, output: (c, meta) => {
    const d = meta?.decoderConfig?.description; if (d) { const x = new Uint8Array(d.buffer || d, d.byteOffset || 0); if (x.length >= 12) skip = x[10] | (x[11] << 8); }
    const b = new Uint8Array(c.byteLength); c.copyTo(b); out.push([b, Math.round((c.duration || 20000) * 0.048)]);
  } });
  enc.configure(cfg);
  for (let i = 0; i < pcm.length; i += rate) {
    const part = pcm.slice(i, i + rate), a = new AudioData({ format: 's16', sampleRate: rate, numberOfFrames: part.length, numberOfChannels: 1, timestamp: Math.round(i / rate * 1e6), data: part });
    enc.encode(a); a.close();
  }
  await enc.flush(); enc.close();
  if (bad || !out.length) return null;
  const serial = (Math.random() * 2 ** 32) >>> 0, total = skip + Math.round(pcm.length * 48000 / rate), pages = [page(serial, 0, 0, 2, [head(rate, skip)]), page(serial, 1, 0, 0, [tags()])];
  let gran = 0, seq = 2, pk = [], seg = 0;
  out.forEach(([b, d], i) => {
    pk.push(b); seg += Math.floor(b.length / 255) + 1; gran += d; const last = i === out.length - 1;
    if (last || pk.length >= 50 || seg > 200) { pages.push(page(serial, seq++, last ? Math.min(gran, total) : gran, last ? 4 : 0, pk)); pk = []; seg = 0; }
  });
  return new Blob(pages, { type: 'audio/ogg' });
}
function wav(pcm, rate) {
  const h = new DataView(new ArrayBuffer(44)), s = (o, t) => [...t].forEach((c, i) => h.setUint8(o + i, c.charCodeAt(0)));
  s(0, 'RIFF'); h.setUint32(4, 36 + pcm.byteLength, true); s(8, 'WAVEfmt '); h.setUint32(16, 16, true); h.setUint16(20, 1, true); h.setUint16(22, 1, true); h.setUint32(24, rate, true); h.setUint32(28, rate * 2, true); h.setUint16(32, 2, true); h.setUint16(34, 16, true); s(36, 'data'); h.setUint32(40, pcm.byteLength, true);
  return new Blob([h, pcm], { type: 'audio/wav' });
}
/** Возвращает { blob, ext }: Opus, а где браузер не умеет сжимать — обычный WAV. */
export async function pack(pcm, rate, bitrate = 40000) {
  const b = await opus(pcm, rate, bitrate).catch(() => null);
  return b ? { blob: b, ext: 'ogg' } : { blob: wav(pcm, rate), ext: 'wav' };
}
