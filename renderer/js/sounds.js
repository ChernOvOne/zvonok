// Звуки Rumpus: наборы из файлов snd/*.ogg, прежний синтезированный набор, свои файлы и мелодии звонка.
// Ссылка на звук — строка: «cut:join» (набор:событие), «b:horn» (звуковая панель), «own:номер» (свой файл),
// «ring_cut» (мелодия), «sys» (мелодия телефона), «off» (тишина).
// Запись звука в наборе: [файл, скорость, громкость, задержка] — пары «вкл/выкл» получаются из одного щелчка.
const pair = (t, a, b) => [[t, a, 1, 0], [t, b, 1, 0.09]];
export const SETS = {
  cut: { n: 'Срез', d: 'Мягкий удар и чистая нота', s: {
    join: [['cut_join']], leave: [['cut_leave']], otherJoin: [['cut_join', 1.335, 0.5]], otherLeave: [['cut_leave', 1.335, 0.5]], otherShare: [['cut_up', 0.8, 0.7], ['cut_msg', 0.75, 0.5, 0.12]],
    mute: [['cut_tick', 0.78]], unmute: [['cut_tick', 1.2]], deaf: pair('cut_tick', 0.85, 0.62), undeaf: pair('cut_tick', 0.85, 1.2), quiet: [['cut_down']], unquiet: [['cut_up']],
    camOn: [['cam_on']], camOff: [['cam_on', 0.75]], shareOn: [['cut_up', 0.8], ['cut_msg', 0.75, 0.7, 0.12]], shareOff: [['cut_msg', 0.75, 0.6], ['cut_down', 0.8, 1, 0.08]],
    whisper: [['cut_msg', 1.25, 0.6]], error: [['cut_error']], message: [['cut_msg']], mention: [['cut_mention']], gather: [['cut_gather']], ready: [['cut_mention', 0.75], ['cut_join', 1, 0.8, 0.35]], remind: [['cut_gather', 0.84]], ringback: [['cut_back']] } },
  glass: { n: 'Стекло', d: 'Тихие стеклянные ноты', s: {
    join: [['glass_join']], leave: [['glass_leave']], otherJoin: [['glass_join', 1.19, 0.5]], otherLeave: [['glass_leave', 1.19, 0.5]], otherShare: [['share_on', 1, 0.7]],
    mute: [['glass_tick', 0.8]], unmute: [['glass_tick', 1.2]], deaf: pair('glass_tick', 0.85, 0.65), undeaf: pair('glass_tick', 0.85, 1.2), quiet: pair('glass_tick', 1, 0.7), unquiet: pair('glass_tick', 0.7, 1),
    camOn: [['cam_on']], camOff: [['cam_on', 0.75]], shareOn: [['share_on', 1, 1.2]], shareOff: [['share_on', 0.75, 1]],
    whisper: [['glass_msg', 1.25, 0.6]], error: [['cut_error']], message: [['glass_msg']], mention: [['glass_mention']], gather: [['gather']], ready: [['glass_mention', 0.8]], remind: [['gather', 0.84]], ringback: [['cut_back', 1.19]] } },
  tac: { n: 'Тактика', d: 'Рация и тумблеры', s: {
    join: [['tac_join']], leave: [['tac_leave']], otherJoin: [['tac_join', 1.12, 0.5]], otherLeave: [['tac_leave', 1.12, 0.5]], otherShare: [['tac_on', 0.8, 0.7], ['tac_msg', 0.8, 0.5, 0.1]],
    mute: [['tac_off']], unmute: [['tac_on']], deaf: pair('tac_off', 1, 0.8), undeaf: pair('tac_on', 0.85, 1.1), quiet: [['tac_off', 0.7]], unquiet: [['tac_on', 0.8]],
    camOn: [['cam_on']], camOff: [['cam_on', 0.75]], shareOn: [['tac_on', 0.8], ['tac_msg', 0.8, 0.8, 0.1]], shareOff: [['tac_msg', 0.7, 0.6], ['tac_off', 0.8, 1, 0.1]],
    whisper: [['tac_msg', 1.25, 0.6]], error: [['tac_mention', 0.7]], message: [['tac_msg']], mention: [['tac_mention']], gather: [['gather']], ready: [['tac_mention', 0.85]], remind: [['gather', 0.84]], ringback: [['cut_back', 0.84]] } },
  wood: { n: 'Дерево', d: 'Калимба, тёплый и домашний', s: {
    join: [['wood_join']], leave: [['wood_leave']], otherJoin: [['wood_join', 1.19, 0.5]], otherLeave: [['wood_leave', 1.19, 0.5]], otherShare: [['wood_msg', 0.8, 0.6]],
    mute: [['wood_tick', 0.8]], unmute: [['wood_tick', 1.2]], deaf: pair('wood_tick', 0.85, 0.65), undeaf: pair('wood_tick', 0.85, 1.2), quiet: pair('wood_tick', 1, 0.7), unquiet: pair('wood_tick', 0.7, 1),
    camOn: [['cam_on']], camOff: [['cam_on', 0.75]], shareOn: [['wood_msg', 0.8]], shareOff: [['wood_msg', 0.6]],
    whisper: [['wood_msg', 1.25, 0.6]], error: [['cut_error']], message: [['wood_msg']], mention: [['wood_mention']], gather: [['cut_gather']], ready: [['wood_mention', 0.8]], remind: [['cut_gather', 0.84]], ringback: [['cut_back']] } },
  old: { n: 'Классика', d: 'Звуки, какими они были раньше', s: null },
};
// прежний набор: [частота, начало, длина, форма волны, громкость]
const OLD = {
  join: [[523.25, 0, 0.16], [783.99, 0.09, 0.26]],
  leave: [[659.25, 0, 0.14], [440, 0.09, 0.26]],
  otherJoin: [[659.25, 0, 0.12, 'sine', 0.11], [880, 0.07, 0.18, 'sine', 0.11]],
  otherLeave: [[587.33, 0, 0.12, 'sine', 0.11], [392, 0.07, 0.2, 'sine', 0.11]],
  mute: [[392, 0, 0.1, 'triangle', 0.2]],
  unmute: [[587.33, 0, 0.1, 'triangle', 0.2]],
  deaf: [[349.23, 0, 0.1, 'triangle', 0.2], [261.63, 0.07, 0.14, 'triangle', 0.2]],
  quiet: [[523.25, 0, 0.07, 'sine', 0.16], [392, 0.06, 0.1, 'sine', 0.13]],
  unquiet: [[392, 0, 0.07, 'sine', 0.13], [523.25, 0.06, 0.1, 'sine', 0.16]],
  undeaf: [[392, 0, 0.1, 'triangle', 0.2], [523.25, 0.07, 0.14, 'triangle', 0.2]],
  message: [[880, 0, 0.09, 'sine', 0.09], [1174.66, 0.06, 0.16, 'sine', 0.09]],
  mention: [[880, 0, 0.09, 'sine', 0.16], [1174.66, 0.08, 0.1, 'sine', 0.16], [1567.98, 0.17, 0.26, 'sine', 0.16]],
  gather: [[587.33, 0, 0.12, 'triangle', 0.2], [783.99, 0.13, 0.12, 'triangle', 0.2], [587.33, 0.3, 0.12, 'triangle', 0.2], [987.77, 0.43, 0.32, 'triangle', 0.2]],
  error: [[220, 0, 0.16, 'square', 0.06]],
  whisper: [[1318, 0, 1.2, 'sine', 0.06]],
  ringback: [[425, 0, 1.0, 'sine', 0.07]],
};
for (const [k, v] of Object.entries({camOn: 'unmute', camOff: 'mute', shareOn: 'unmute', shareOff: 'mute', otherShare: 'otherJoin', remind: 'gather', ready: 'mention'})) OLD[k] = OLD[v];
export const EVENTS = [
  ['В разговоре', [['join', 'Вы зашли'], ['leave', 'Вы вышли'], ['otherJoin', 'Друг зашёл'], ['otherLeave', 'Друг вышел'], ['mute', 'Микрофон выключен'], ['unmute', 'Микрофон включён'], ['deaf', 'Звук выключен'], ['undeaf', 'Звук включён'],
    ['quiet', 'Тише всех'], ['unquiet', 'Громкость вернулась'], ['camOn', 'Камера включена'], ['camOff', 'Камера выключена'], ['shareOn', 'Показ экрана включён'], ['shareOff', 'Показ экрана выключен'], ['otherShare', 'Друг показывает экран'], ['whisper', 'Вам шепчут'], ['error', 'Связь пропала']]],
  ['Вне разговора', [['message', 'Сообщение'], ['mention', 'Вас упомянули'], ['gather', 'Сбор в игру'], ['ready', 'Все в сборе'], ['remind', 'Событие начинается'], ['ringback', 'Ждём ответа на звонок']]],
];
export const RINGS = [['ring_cut', 'Срез', 'Струнный перебор с мягким басом'], ['ring_steps', 'Шаги', 'Медленная, задумчивая'], ['ring_pulse', 'Пульс', 'Ровный низкий ритм'], ['ring_deep', 'Глубина', 'Тёплый синтезатор'], ['ring_night', 'Ночь', 'Электропианино, лоу-фай'],
  ['ring_ops', 'Операция', 'Напряжённая, как в лобби перед боем'], ['ring_drive', 'Драйв', 'Синтвейв, ночной город'], ['ring_kalimba', 'Калимба', 'Простая тёплая мелодия'], ['ring_retro', 'Телефон', 'Старый дисковый аппарат'], ['ring_old', 'Классика', 'Прежний звонок']];
export const okRef = (r) => { const [k, e] = String(r || '').split(':'); return k === 'own' ? !!e : k === 'old' ? !!OLD[e] : k === 'b' ? /^[a-z]{2,16}$/.test(e || '') : !!SETS[k]?.s?.[e]; };
const MAX = { ev: 5, hi: 3.2 };

export class Sounds {
  /** enabled — выключатель в настройках, dead — полная тишина (проверочные стенды), cfg — выбор человека, own(id) — содержимое своего файла. */
  constructor() { this.enabled = true; this.dead = false; this.sink = ''; this.cfg = {}; this.own = async () => null; this.native = null; this.bufs = new Map(); this.live = new Set(); this.ringN = 0; }
  // 70 — громкость, на которой звуки сделаны; ползунок вверх даёт вдвое громче
  level(k = 'vol') { return ((this.cfg[k] ?? 70) / 100) ** 2 * 2; }
  _ctx() {
    if (!this.ctx) {
      this.ctx = new AudioContext();
      if (this.sink) this.ctx.setSinkId?.(this.sink).catch(() => {});
    }
    if (this.ctx.state === 'suspended') this.ctx.resume();
    return this.ctx;
  }
  setSink(id) { this.sink = !id || id === 'default' ? '' : id; this.ctx?.setSinkId?.(this.sink).catch(() => {}); }
  _play(notes, v = 0.5) {
    const c = this._ctx(); const t0 = c.currentTime + 0.02;
    for (const [f, st, d, type = 'sine', g = 0.18] of notes) {
      const o = c.createOscillator(), a = c.createGain();
      o.type = type; o.frequency.value = f;
      a.gain.setValueAtTime(0.0001, t0 + st);
      a.gain.linearRampToValueAtTime(g * v, t0 + st + 0.012);
      a.gain.exponentialRampToValueAtTime(0.0001, t0 + st + d);
      o.connect(a).connect(c.destination);
      o.start(t0 + st); o.stop(t0 + st + d + 0.05);
    }
  }
  /** Файл набора или свой — распакованный. Короткие остаются в памяти, мелодии нет. */
  async _buf(name) {
    if (this.bufs.has(name)) return this.bufs.get(name);
    const p = (async () => {
      const raw = name.startsWith('own:') ? await this.own(name.slice(4)) : await (await fetch(`snd/${name}.ogg`)).arrayBuffer();
      return raw ? this._ctx().decodeAudioData(raw.slice(0)) : null;
    })().catch((e) => { console.warn('sound', name, e); return null; });
    this.bufs.set(name, p);
    const b = await p; if (!b || b.duration > MAX.ev) this.bufs.delete(name);
    return b;
  }
  forget(id) { this.bufs.delete('own:' + id); }
  _src(b, { rate = 1, gain = 1, at = 0, max = 0, loop = false, ctx = this.ctx } = {}) {
    const s = ctx.createBufferSource(), g = ctx.createGain(), t = ctx.currentTime + 0.01 + at, d = b.duration / rate;
    s.buffer = b; s.playbackRate.value = rate; s.loop = loop; g.gain.value = gain; s.connect(g).connect(ctx.destination); s.start(t);
    if (max && d > max) { g.gain.setValueAtTime(gain, t + max - 0.25); g.gain.linearRampToValueAtTime(0, t + max); s.stop(t + max); }
    this.live.add(s); s.onended = () => this.live.delete(s);
    return { s, d: at + (max ? Math.min(d, max) : d) };
  }
  /** Проиграть звук по ссылке. Вернёт длину в секундах, 0 — такого звука нет. */
  async play(ref, { gain = 1, vol = 'vol', max = MAX.ev } = {}) {
    if (this.dead || !ref || ref === 'off') return 0;
    const [k, e] = String(ref).split(':'), v = this.level(vol) * gain;
    if (k === 'b') { this.board(e, Math.min(1, v * 0.5)); return 1.2; }
    if (k === 'old') { if (!OLD[e]) return 0; this._play(OLD[e], v * 0.5); return 0.6; }
    const l = k === 'own' || k.startsWith('ring_') ? [[ref]] : SETS[k]?.s?.[e]; if (!l) return 0;
    const bs = await Promise.all(l.map((x) => this._buf(x[0]))); if (bs.some((b) => !b)) return 0;
    this._ctx(); let d = 0;
    l.forEach((x, i) => { d = Math.max(d, this._src(bs[i], { rate: x[1] || 1, gain: (x[2] ?? 1) * v, at: x[3] || 0, max }).d); });
    return d;
  }
  hush() { for (const s of this.live) try { s.stop(); } catch { /* */ } this.live.clear(); }
  base(ev) { return `${SETS[this.cfg.set] ? this.cfg.set : 'cut'}:${ev}`; }
  ref(ev) { return this.cfg.ev?.[ev] || this.base(ev); }
  /** Событие: выбранный звук; если свой файл пропал — звук из набора. */
  async ev(ev) { if (!this.enabled || this.dead) return 0; const r = this.ref(ev); return (await this.play(r)) || (r === 'off' ? 0 : this.play(this.base(ev))); }
  /** Держать щелчки кнопок наготове: первое нажатие в разговоре звучит сразу. */
  warm() { if (!this.enabled || this.dead) return; for (const e of ['mute', 'unmute', 'deaf', 'undeaf', 'otherJoin', 'otherLeave']) { const r = this.ref(e); if (r.startsWith('own:')) this._buf(r); else { const [k, x] = r.split(':'); for (const f of SETS[k]?.s?.[x] || []) this._buf(f[0]); } } }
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
    const v = vol, n = (f, st, d, type, g) => [f, st, d, type, g * v], P = (l) => this._play(l, 1);
    if (this.dead) return;
    switch (name) {
      case 'horn': for (const f of [233, 294, 349]) P([n(f, 0, 0.35, 'sawtooth', 0.09), n(f, 0.45, 0.35, 'sawtooth', 0.09), n(f, 0.9, 0.9, 'sawtooth', 0.09)]); break;
      case 'drum': P([n(180, 0, 0.12, 'sine', 0.5), n(140, 0.18, 0.14, 'sine', 0.5)]); this._noise(0.42, 0.9, 0.35, 7000, 0.6, v); break;
      case 'clap': for (let i = 0; i < 14; i++) this._noise(i * 0.09 + Math.random() * 0.04, 0.12, 0.35, 1500 + Math.random() * 800, 1.2, v); break;
      case 'fail': [[392, 0], [370, 0.45], [349, 0.9]].forEach(([f, st]) => this._slide(st, 0.42, f, f * 0.97, 'sawtooth', 0.12, v)); this._slide(1.35, 1.1, 330, 290, 'sawtooth', 0.12, v); break;
      case 'win': P([n(523, 0, 0.14, 'square', 0.08), n(659, 0.13, 0.14, 'square', 0.08), n(784, 0.26, 0.14, 'square', 0.08), n(1047, 0.39, 0.5, 'square', 0.08)]); break;
      case 'bell': P([n(1318, 0, 1.4, 'sine', 0.2), n(2637, 0, 0.8, 'sine', 0.06), n(1975, 0.01, 1.0, 'sine', 0.05)]); break;
      case 'boing': this._slide(0, 0.5, 150, 600, 'sine', 0.3, v); this._slide(0.05, 0.45, 300, 1200, 'triangle', 0.08, v); break;
      case 'laser': this._slide(0, 0.35, 1800, 120, 'square', 0.1, v); break;
      case 'tada': P([n(523, 0, 0.12, 'triangle', 0.2), n(784, 0.12, 0.6, 'triangle', 0.2), n(659, 0.12, 0.6, 'triangle', 0.15), n(1047, 0.12, 0.6, 'triangle', 0.12)]); break;
      case 'knock': for (const st of [0, 0.16, 0.5]) P([n(160, st, 0.08, 'triangle', 0.6)]); break;
      default: break;
    }
  }
  /** Входящий звонок: мелодия по кругу, пока не ответят. native — на телефоне играет сама система: её громкость и беззвучный режим. */
  async ringtone(on, ref, inCall) {
    const id = ++this.ringN;
    this.ringS?.stop(); this.ringS = null; this.ringC?.close(); this.ringC = null; this.native?.stop();
    if (!on || this.dead) return;
    const cand = [ref, this.cfg.ring, 'ring_cut'].filter(Boolean); if (cand[0] === 'off') return;
    if (this.native && !inCall) {
      for (const r of cand) {
        const data = r === 'sys' ? { sys: true } : r.startsWith('own:') ? await this.own(r.slice(4)).then((b) => b && { buf: b }) : /^ring_/.test(r) ? { file: `snd/${r}.ogg` } : null;
        if (id !== this.ringN) return;
        if (data) return this.native.play({ ...data, vol: Math.min(1, this.level('rvol') / 2) });
      }
    }
    let b = null; for (const r of cand) if (r !== 'sys' && r !== 'off' && (b = await this._buf(r))) break;
    if (!b || id !== this.ringN) return;
    let ctx = this._ctx(); const o = this.cfg.ringOut;
    if (o && o !== (this.sink || 'default') && ctx.setSinkId) { ctx = this.ringC = new AudioContext(); await ctx.setSinkId(o === 'default' ? '' : o).catch(() => {}); if (id !== this.ringN) return; }
    this.ringS = this._src(b, { gain: this.level('rvol'), loop: true, ctx }).s;
  }
  /** Гудки у звонящего. */
  ringback(on) {
    clearTimeout(this.backT); const id = this.backN = (this.backN || 0) + 1;
    if (!on) return;
    const once = async () => { const d = await this.ev('ringback'); if (id === this.backN) this.backT = setTimeout(once, Math.max(3600, d * 1000 + 1800)); };
    once();
  }
}
for (const [, l] of EVENTS) for (const [e] of l) if (e !== 'ringback') Sounds.prototype[e] = function () { return this.ev(e); };
