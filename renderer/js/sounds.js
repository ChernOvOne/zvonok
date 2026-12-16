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
  undeaf() { this._play([[392, 0, 0.1, 'triangle', 0.2], [523.25, 0.07, 0.14, 'triangle', 0.2]]); }
  message() { this._play([[880, 0, 0.09, 'sine', 0.09], [1174.66, 0.06, 0.16, 'sine', 0.09]]); }
  error() { this._play([[220, 0, 0.16, 'square', 0.06]]); }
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
