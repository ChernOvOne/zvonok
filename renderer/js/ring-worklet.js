// «Сохранить момент»: помнит последнюю минуту разговора по кругу. Живёт в звуковом потоке, интерфейс не трогает.
// 24 кГц, моно, 16 бит — это 2,9 МБ памяти; старое само затирается новым и никуда не отправляется.
class Ring extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.b = new Int16Array(Math.round(sampleRate * (o.processorOptions?.sec || 60)));
    this.w = 0; this.n = 0;
    this.port.onmessage = (e) => {
      if (e.data === 'end') { this.end = true; return; }
      const want = Math.min(this.n, Math.round(sampleRate * e.data)), out = new Int16Array(want), from = (this.w - want + this.b.length) % this.b.length, a = Math.min(want, this.b.length - from);
      out.set(this.b.subarray(from, from + a)); out.set(this.b.subarray(0, want - a), a);
      this.port.postMessage(out, [out.buffer]);
    };
  }
  process(inp) {
    const c = inp[0]?.[0], n = c ? c.length : 128;
    for (let i = 0; i < n; i++) { const v = c ? c[i] : 0; this.b[this.w] = v > 1 ? 32767 : v < -1 ? -32768 : v * 32767; if (++this.w === this.b.length) this.w = 0; }
    if (this.n < this.b.length) this.n = Math.min(this.b.length, this.n + n);
    return !this.end;
  }
}
registerProcessor('zv-ring', Ring);
