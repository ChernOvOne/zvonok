// Микрофон: устройство → моно → шумодав → громкость и выравнивание → мягкий ограничитель пиков → шумовой порог → отправка.
// Выравнивание медленное (секунды): тихий микрофон подтягивается к обычной громкости, динамика внутри фразы сохраняется. Микрофон открыт, только пока он кому-то нужен (голос или настройки).
import { SpeexWorkletNode, RnnoiseWorkletNode, GtcrnWorkletNode, loadSpeex, loadRnnoise, loadGtcrn } from '../vendor/ns/index.js';

export const AUDIO_DEFAULTS = {
  inputId: 'default', outputId: 'default',
  gain: 1, master: 1,
  mode: 'vad', threshold: -52,
  ns: 'rnnoise', echo: true, agc: false, autoLevel: true,
  bitrate: 96, sounds: true, pttRelease: 200,
};

const ANDROID = /Android/i.test(navigator.userAgent);
const NS_BASE = new URL('../vendor/ns/', import.meta.url).href;
// выравнивание громкости голоса: громкие места речи приводятся к AUTO_TARGET дБ
const AUTO_TARGET = -15, AUTO_MAX = 24, AUTO_MIN = -10;

// линейно до 0.89 (−1 дБ), выше — плавное скругление: обычную речь не трогает, срезает только клиппинг
function softClipCurve() {
  const n = 2048, c = new Float32Array(n), knee = 0.89;
  for (let i = 0; i < n; i++) {
    const x = (i / (n - 1)) * 2 - 1, a = Math.abs(x);
    const y = a <= knee ? a : knee + (1 - knee) * Math.tanh((a - knee) / (1 - knee));
    c[i] = Math.sign(x) * y;
  }
  return c;
}

export class Mic {
  constructor() {
    this.opts = { ...AUDIO_DEFAULTS };
    this.users = new Set();
    this.listeners = new Map();
    this.level = -100;      // дБ после громкости (для шкалы)
    this.rawLevel = -100;   // дБ до обработки (для поиска проблем)
    this.open = false;
    this.speaking = false;
    this.muted = false;
    this.pttDown = false;
    this.pttUntil = 0;
    this.lastVoice = 0;
    this.lastSpeak = 0;
    this.silentSince = 0;
    this.problem = null;
    this.loaded = {};
    this.autoDb = 0;        // текущее автоусиление, дБ
    this.speechDb = null;   // уровень громких мест речи до автоусиления
    this.autoVoiced = 0;    // сколько кадров речи уже услышали (в начале подстраиваемся быстро)
    this.sent = -100;       // дБ того, что уходит собеседникам
  }
  on(t, fn) { if (!this.listeners.has(t)) this.listeners.set(t, new Set()); this.listeners.get(t).add(fn); }
  emit(t, d) { for (const fn of this.listeners.get(t) || []) fn(d); }

  _ensureCtx() {
    if (this.ctx) return;
    const ctx = this.ctx = new AudioContext({ sampleRate: 48000, latencyHint: 'interactive' });
    this.mono = ctx.createGain();
    this.mono.channelCount = 1; this.mono.channelCountMode = 'explicit'; this.mono.channelInterpretation = 'speakers';
    this.rawAn = ctx.createAnalyser(); this.rawAn.fftSize = 1024;
    this.preAn = ctx.createAnalyser(); this.preAn.fftSize = 1024;   // голос после шумодава, до громкости
    this.inGain = ctx.createGain(); this.inGain.gain.value = this.opts.gain;
    this.clip = ctx.createWaveShaper(); this.clip.curve = softClipCurve(); this.clip.oversample = '2x';
    this.an = ctx.createAnalyser(); this.an.fftSize = 1024;
    this.gate = ctx.createGain(); this.gate.gain.value = 0;
    this.dest = ctx.createMediaStreamDestination();
    this.mono.connect(this.rawAn);
    this.inGain.connect(this.clip);
    this.clip.connect(this.an);
    this.clip.connect(this.gate);
    this.gate.connect(this.dest);
    this.track = this.dest.stream.getAudioTracks()[0];
    this.buf = new Float32Array(1024);
    this.timer = setInterval(() => this._tick(), 20);
  }

  /** Микрофон нужен потребителю (voice | settings). Возвращает false, если открыть не удалось. */
  async use(who) {
    this._ensureCtx();
    this.users.add(who);
    if (this.ctx.state === 'suspended') await this.ctx.resume();
    if (!this.stream) {
      try { await this._openDevice(); } catch (e) { console.warn('mic', e); return false; }
    }
    return true;
  }
  unuse(who) {
    this.users.delete(who);
    if (this.users.size) return;
    this._closeDevice();
    this.ctx?.suspend();
  }

  async _openDevice() {
    const o = this.opts;
    // на телефоне эхоподавление всегда: на громкой связи без него собеседник слышит себя
    const c = { echoCancellation: o.echo || ANDROID, autoGainControl: o.agc, noiseSuppression: false, channelCount: 1, sampleRate: 48000 };
    if (o.inputId && o.inputId !== 'default') c.deviceId = { exact: o.inputId };
    let stream;
    try { stream = await navigator.mediaDevices.getUserMedia({ audio: c }); }
    catch (e) {
      if (!c.deviceId) { this._setProblem('nomic'); throw e; }
      delete c.deviceId; // выбранное устройство пропало — берём основное
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: c }); }
      catch (e2) { this._setProblem('nomic'); throw e2; }
    }
    this._closeDevice();
    this.stream = stream;
    const t = stream.getAudioTracks()[0];
    t.onended = () => { this._setProblem('nomic'); this.stream = null; };
    this.deviceLabel = t.label;
    this.source = this.ctx.createMediaStreamSource(stream);
    this.source.connect(this.mono);
    this.silentSince = 0;
    this.speechDb = null; this.autoVoiced = 0;   // другое устройство — уровень меряем заново
    this._setProblem(null);
    await this._wireNs();
  }
  _closeDevice() {
    if (this.source) { this.source.disconnect(); this.source = null; }
    if (this.stream) { for (const t of this.stream.getTracks()) { t.onended = null; t.stop(); } this.stream = null; }
  }

  async _wireNs() {
    try { this.mono.disconnect(this.nsNode || this.inGain); } catch { /* */ }
    if (this.nsNode) { try { this.nsNode.disconnect(); this.nsNode.destroy?.(); } catch { /* */ } this.nsNode = null; }
    const kind = this.opts.ns;
    if (kind === 'speex' || kind === 'rnnoise' || kind === 'gtcrn') {
      try { this.nsNode = await this._makeNs(kind); } catch (e) { console.warn('шумодав', kind, e); }
    }
    this.mono.connect(this.nsNode || this.inGain);
    if (this.nsNode) this.nsNode.connect(this.inGain);
    try { this.preSrc?.disconnect(this.preAn); } catch { /* */ }
    this.preSrc = this.nsNode || this.mono; this.preSrc.connect(this.preAn);
  }
  async _makeNs(kind) {
    if (!this.loaded[kind]) {
      let wasm;
      if (kind === 'speex') wasm = await loadSpeex({ url: NS_BASE + 'speex.wasm' });
      if (kind === 'rnnoise') wasm = await loadRnnoise({ url: NS_BASE + 'rnnoise.wasm', simdUrl: NS_BASE + 'rnnoise_simd.wasm' });
      if (kind === 'gtcrn') wasm = await loadGtcrn({ url: NS_BASE + 'gtcrn.wasm' });
      await this.ctx.audioWorklet.addModule(NS_BASE + `${kind}-worklet.js`);
      this.loaded[kind] = wasm;
    }
    const Cls = { speex: SpeexWorkletNode, rnnoise: RnnoiseWorkletNode, gtcrn: GtcrnWorkletNode }[kind];
    return new Cls(this.ctx, { maxChannels: 1, wasmBinary: this.loaded[kind] });
  }

  async setOpts(patch) {
    const prev = this.opts;
    this.opts = { ...prev, ...patch };
    if (this.inGain) this._applyGain();
    const reopen = ['inputId', 'echo', 'agc'].some((k) => k in patch && patch[k] !== prev[k]);
    if (this.users.size && reopen) { try { await this._openDevice(); } catch { /* статус уже выставлен */ } }
    else if (this.stream && 'ns' in patch && patch.ns !== prev.ns) await this._wireNs();
    if (this.testEl && 'outputId' in patch) this.testEl.setSinkId?.(this.opts.outputId === 'default' ? '' : this.opts.outputId)?.catch(() => {});
  }

  _applyGain() {
    const g = this.opts.gain * 10 ** ((this.opts.autoLevel ? this.autoDb : 0) / 20);
    if (Math.abs(g - (this._g ?? -1)) < 1e-3) return;
    this._g = g;
    this.inGain.gain.setTargetAtTime(g, this.ctx.currentTime, 0.03);
  }
  setMuted(m) { this.muted = m; }
  setPtt(down) {
    this.pttDown = down;
    if (!down) this.pttUntil = performance.now() + (this.opts.pttRelease || 0);
  }

  _db(an) {
    an.getFloatTimeDomainData(this.buf);
    let s = 0;
    for (let i = 0; i < this.buf.length; i++) s += this.buf[i] * this.buf[i];
    const rms = Math.sqrt(s / this.buf.length);
    return rms > 1e-7 ? 20 * Math.log10(rms) : -140;
  }
  _tick() {
    if (!this.ctx || this.ctx.state !== 'running') return;
    const now = performance.now();
    const out = this._db(this.an);
    const raw = this._db(this.rawAn);
    // уровень голоса с ручной громкостью, но без автовыравнивания: по нему работают порог и шкала в настройках
    const db = this._db(this.preAn) + 20 * Math.log10(Math.max(1e-4, this.opts.gain));
    this.level = db; this.rawLevel = raw; this.sent = out;

    // проблема: с устройства идёт цифровая тишина (выключен в Windows, отошёл кабель)
    if (this.stream) {
      if (raw < -110) { if (!this.silentSince) this.silentSince = now; } else this.silentSince = 0;
      const silent = this.silentSince && now - this.silentSince > 7000;
      if (silent && this.problem !== 'silent') this._setProblem('silent');
      if (!silent && this.problem === 'silent') this._setProblem(null);
    }

    let want;
    if (this.opts.mode === 'ptt') want = this.pttDown || now < this.pttUntil;
    else {
      if (db > this.opts.threshold) this.lastVoice = now;
      want = now - this.lastVoice < 380;
    }
    const open = want && !this.muted && !!this.stream;
    if (open !== this.open) {
      this.open = open;
      // быстрое открытие, плавное закрытие — без обрезанных слов и щелчков
      this.gate.gain.cancelScheduledValues(this.ctx.currentTime);
      this.gate.gain.setTargetAtTime(open ? 1 : 0, this.ctx.currentTime, open ? 0.004 : 0.06);
    }
    const voiced = open && db > Math.max(this.opts.threshold, -60);
    // выравнивание: следим за громкими местами речи и медленно подводим их к целевому уровню
    if (this.opts.autoLevel) {
      if (voiced) {
        this.speechDb = this.speechDb == null ? db : this.speechDb + (db - this.speechDb) * (db > this.speechDb ? 0.3 : 0.015);
        this.autoVoiced++;
      }
      const want = this.speechDb == null ? 0 : Math.min(AUTO_MAX, Math.max(AUTO_MIN, AUTO_TARGET - this.speechDb));
      // первые секунды речи подстраиваемся быстро, дальше — вверх 3 дБ/с, вниз 20 дБ/с
      const step = this.autoVoiced < 75 ? 0.5 : want > this.autoDb ? 0.06 : 0.4;
      this.autoDb += Math.max(-step, Math.min(step, want - this.autoDb));
    } else this.autoDb = 0;
    this._applyGain();
    if (voiced) this.lastSpeak = now;
    const speaking = open && now - this.lastSpeak < 250;
    if (speaking !== this.speaking) { this.speaking = speaking; this.emit('speaking', speaking); }
  }
  _setProblem(p) { if (this.problem === p) return; this.problem = p; this.emit('problem', p); }

  async startTest() {
    if (this.testEl) return;
    this.testEl = new Audio();
    this.testEl.srcObject = this.dest.stream;
    await this.testEl.setSinkId?.(this.opts.outputId === 'default' ? '' : this.opts.outputId)?.catch(() => {});
    await this.testEl.play().catch(() => {});
  }
  stopTest() { if (this.testEl) { this.testEl.pause(); this.testEl.srcObject = null; this.testEl = null; } }
}

export async function listDevices() {
  const all = await navigator.mediaDevices.enumerateDevices();
  const clean = (l) => l.replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '');
  const map = (kind) => all.filter((d) => d.kind === kind && d.deviceId && d.deviceId !== 'communications')
    .map((d) => ({ id: d.deviceId, label: d.deviceId === 'default' ? `${window.zv?.mobile ? 'Как в телефоне' : 'Как в Windows'}${d.label ? ' — ' + clean(d.label.replace(/^(По умолчанию|Default)\s*-\s*/i, '')) : ''}` : clean(d.label || 'Устройство') }));
  return { inputs: map('audioinput'), outputs: map('audiooutput') };
}
