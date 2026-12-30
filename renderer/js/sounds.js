// Короткие звуки интерфейса, синтезируются на лету (без файлов).
export class Sounds {
  constructor() { this.enabled = true; this.sink = ''; this.vol = 0.5; }
  _ctx() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      if (this.sink) this.ctx.setSinkId?.(this.sink).catch(() => {});
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }
  setSink(id) { this.sink = !id || id === 'default' ? '' : id; this.ctx?.setSinkId?.(this.sink).catch(() => {}); }
  _play(notes) {
    if (!this.enabled) return;
    const c = this._ctx(); const t0 = c.currentTime + 0.02;
    for (const [f, st, d, type = 'sine', g = 0.18] of notes) {
      const o = c.createOscillator(), a = c.createGain();
      o.type = type; o.frequency.value = f;
      a.gain.setValueAtTime(0.0001, t0 + st);
      a.gain.linearRampToValueAtTime(g * this.vol, t0 + st + 0.012);
      a.gain.exponentialRampToValueAtTime(0.0001, t0 + st + d);
      o.connect(a).connect(c.destination);
      o.start(t0 + st); o.stop(t0 + st + d + 0.05);
    }
  }
  join() { this._play([[523.25, 0, 0.16], [783.99, 0.09, 0.26]]); }
  leave() { this._play([[659.25, 0, 0.14], [440, 0.09, 0.26]]); }
  otherJoin() { this._play([[659.25, 0, 0.12, 'sine', 0.11], [880, 0.07, 0.18, 'sine', 0.11]]); }
  otherLeave() { this._play([[587.33, 0, 0.12, 'sine', 0.11], [392, 0.07, 0.2, 'sine', 0.11]]); }
  mute() { this._play([[392, 0, 0.1, 'triangle', 0.2]]); }
  unmute() { this._play([[587.33, 0, 0.1, 'triangle', 0.2]]); }
  deaf() { this._play([[349.23, 0, 0.1, 'triangle', 0.2], [261.63, 0.07, 0.14, 'triangle', 0.2]]); }
  quiet() { this._play([[523.25, 0, 0.07, 'sine', 0.16], [392, 0.06, 0.1, 'sine', 0.13]]); }
  unquiet() { this._play([[392, 0, 0.07, 'sine', 0.13], [523.25, 0.06, 0.1, 'sine', 0.16]]); }
  undeaf() { this._play([[392, 0, 0.1, 'triangle', 0.2], [523.25, 0.07, 0.14, 'triangle', 0.2]]); }
  message() { this._play([[880, 0, 0.09, 'sine', 0.09], [1174.66, 0.06, 0.16, 'sine', 0.09]]); }
  // вас упомянули: заметнее обычного сообщения, но не тревога
  mention() { this._play([[880, 0, 0.09, 'sine', 0.16], [1174.66, 0.08, 0.1, 'sine', 0.16], [1567.98, 0.17, 0.26, 'sine', 0.16]]); }
  // зовут в игру
  gather() { this._play([[587.33, 0, 0.12, 'triangle', 0.2], [783.99, 0.13, 0.12, 'triangle', 0.2], [587.33, 0.3, 0.12, 'triangle', 0.2], [987.77, 0.43, 0.32, 'triangle', 0.2]]); }
  error() { this._play([[220, 0, 0.16, 'square', 0.06]]); }
  // шум (тарелки, хлопки): полоса частот через фильтр
  _noise(st, d, g, freq = 6000, q = 0.7, vol = 1) {
    const c = this._ctx(); const t0 = c.currentTime + 0.02 + st;
    const len = Math.ceil(c.sampleRate * d);
    const buf = c.createBuffer(1, len, c.sampleRate); const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) ch[i] = Math.random() * 2 - 1;
    const src = c.createBufferSource(); src.buffer = buf;
    const f = c.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
    const a = c.createGain(); a.gain.setValueAtTime(g * vol, t0); a.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
    src.connect(f).connect(a).connect(c.destination); src.start(t0);
  }
  // скольжение тона (боинг, лазер, грустный тромбон)
  _slide(st, d, f1, f2, type = 'sine', g = 0.2, vol = 1) {
    const c = this._ctx(); const t0 = c.currentTime + 0.02 + st;
    const o = c.createOscillator(), a = c.createGain(); o.type = type;
    o.frequency.setValueAtTime(f1, t0); o.frequency.exponentialRampToValueAtTime(f2, t0 + d);
    a.gain.setValueAtTime(0.0001, t0); a.gain.linearRampToValueAtTime(g * vol, t0 + 0.02); a.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
    o.connect(a).connect(c.destination); o.start(t0); o.stop(t0 + d + 0.05);
  }
  /** Звуковая панель: встроенные звуки. vol — громкость 0..1 */
  board(name, vol = 0.6) {
    const v = vol, n = (f, st, d, type, g) => [f, st, d, type, g * v];
    const old = this.vol; this.vol = 1;
    const was = this.enabled; this.enabled = true;
    switch (name) {
      case 'horn': for (const f of [233, 294, 349]) this._play([n(f, 0, 0.35, 'sawtooth', 0.09), n(f, 0.45, 0.35, 'sawtooth', 0.09), n(f, 0.9, 0.9, 'sawtooth', 0.09)]); break;
      case 'drum': this._play([n(180, 0, 0.12, 'sine', 0.5), n(140, 0.18, 0.14, 'sine', 0.5)]); this._noise(0.42, 0.9, 0.35, 7000, 0.6, v); break;
      case 'clap': for (let i = 0; i < 14; i++) this._noise(i * 0.09 + Math.random() * 0.04, 0.12, 0.35, 1500 + Math.random() * 800, 1.2, v); break;
      case 'fail': [[392, 0], [370, 0.45], [349, 0.9]].forEach(([f, st]) => this._slide(st, 0.42, f, f * 0.97, 'sawtooth', 0.12, v)); this._slide(1.35, 1.1, 330, 290, 'sawtooth', 0.12, v); break;
      case 'win': this._play([n(523, 0, 0.14, 'square', 0.08), n(659, 0.13, 0.14, 'square', 0.08), n(784, 0.26, 0.14, 'square', 0.08), n(1047, 0.39, 0.5, 'square', 0.08)]); break;
      case 'bell': this._play([n(1318, 0, 1.4, 'sine', 0.2), n(2637, 0, 0.8, 'sine', 0.06), n(1975, 0.01, 1.0, 'sine', 0.05)]); break;
      case 'boing': this._slide(0, 0.5, 150, 600, 'sine', 0.3, v); this._slide(0.05, 0.45, 300, 1200, 'triangle', 0.08, v); break;
      case 'laser': this._slide(0, 0.35, 1800, 120, 'square', 0.1, v); break;
      case 'tada': this._play([n(523, 0, 0.12, 'triangle', 0.2), n(784, 0.12, 0.6, 'triangle', 0.2), n(659, 0.12, 0.6, 'triangle', 0.15), n(1047, 0.12, 0.6, 'triangle', 0.12)]); break;
      case 'knock': for (const st of [0, 0.16, 0.5]) this._play([n(160, st, 0.08, 'triangle', 0.6)]); break;
      default: break;
    }
    this.vol = old; this.enabled = was;
  }
  // входящий звонок: мелодия повторяется, пока не ответят
  ringtone(on) {
    clearInterval(this.ringT); this.ringT = null;
    if (!on) return;
    const once = () => this._play([[659.25, 0, 0.16, 'sine', 0.22], [783.99, 0.16, 0.16, 'sine', 0.22], [987.77, 0.32, 0.28, 'sine', 0.22],
      [659.25, 0.9, 0.16, 'sine', 0.22], [783.99, 1.06, 0.16, 'sine', 0.22], [987.77, 1.22, 0.28, 'sine', 0.22]]);
    once(); this.ringT = setInterval(once, 3000);
  }
  // гудки у звонящего
  ringback(on) {
    clearInterval(this.backT); this.backT = null;
    if (!on) return;
    const once = () => this._play([[425, 0, 1.0, 'sine', 0.07]]);
    once(); this.backT = setInterval(once, 4000);
  }
}
