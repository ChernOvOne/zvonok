// Связь с сервером: WebSocket с переподключением и проверкой «живости».
// На Android адрес-IP заменяется именем с настоящим сертификатом (zvMapHost задаёт мобильный мост).
const hostOf = (h) => (globalThis.zvMapHost ? globalThis.zvMapHost(h) : h);
const CONNECT_MS = 12e3; // столько ждём, пока соединение откроется
const HELLO_MS = 25e3; // столько ждём первого ответа сервера (на слабой сети он идёт долго)
const QUIET_MS = 19e3; // столько ждём ответа на обычную проверку связи
const PROBE_MS = 5e3; // столько — на срочную, после смены сети
export class Net {
  constructor() {
    this.handlers = new Map();
    this.ws = null;
    this.state = 'offline';
    this.retry = 0;
    this.everOnline = false;
    this.rtt = null;
  }
  on(type, fn) {
    if (!this.handlers.has(type)) this.handlers.set(type, new Set());
    this.handlers.get(type).add(fn);
    return () => this.handlers.get(type).delete(fn);
  }
  emit(type, data) { for (const fn of this.handlers.get(type) || []) { try { fn(data); } catch (e) { console.error(type, e); } } }

  connect(server, hello) {
    this.close(true);
    this.server = server;
    this.hello = hello;
    this.stopped = false;
    this.retry = 0;
    this.everOnline = false;
    this.lostAt = 0; this.told = false;
    this._open();
  }
  get base() { const s = this.server; return `${s.tls === false ? 'http' : 'https'}://${hostOf(s.host)}:${s.port}`; }

  _open() {
    const s = this.server;
    const url = `${s.tls === false ? 'ws' : 'wss'}://${hostOf(s.host)}:${s.port}/ws`;
    this._set(this.everOnline ? 'reconnecting' : 'connecting');
    let ws;
    try { ws = new WebSocket(url); } catch { return this._schedule(); }
    this.ws = ws;
    this.seen = this.pingAt = performance.now();
    // Попытка может зависнуть навсегда (VPN или провайдер теряют ответы) — тогда бросаем её и начинаем новую
    this._limit(CONNECT_MS);
    ws.onopen = () => { this._limit(HELLO_MS); ws.send(JSON.stringify({ t: 'hello', ...this.hello() })); };
    ws.onmessage = (e) => {
      this.seen = performance.now();
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'welcome') { clearTimeout(this.limit); this.lostAt = 0; this.told = false; this.retry = 0; this.everOnline = true; this._set('online'); }
      if (m.t === 'pong') this.rtt = Math.round(performance.now() - this.pingAt);
      if (m.t === 'error') this.lastError = m.code;
      this.emit(m.t, m);
    };
    ws.onclose = (e) => {
      if (this.ws !== ws) return;
      this._drop();
      if (this.stopped) return;
      if (e.code === 4003) return this._set('badpass');
      if (e.code === 4005) return this._set('replaced');
      if (e.code === 4006) return this._set('id_taken');
      if (e.code === 4007) return this._set('banned');
      if (e.code === 4008) { this._set('kicked'); this.timer = setTimeout(() => this._open(), 5 * 60e3 + 2000); return; }
      if (e.code === 4029) { this._set('blocked'); this.timer = setTimeout(() => this._open(), 60e3); return; }
      this._schedule();
    };
    ws.onerror = () => {};
    this.pingTimer = setInterval(() => {
      if (ws.readyState !== 1 || this.state !== 'online') return;
      const now = performance.now();
      if (this.pingAt > this.seen) { if (now - this.pingAt > QUIET_MS) this._again(); return; } // сервер молчит
      if (now - this.pingAt > 14e3) this._ping();
    }, 5e3);
  }
  _ping() { this.pingAt = performance.now(); this.ws.send('{"t":"ping"}'); }
  _limit(ms) { clearTimeout(this.limit); this.limit = setTimeout(() => { this._drop(); this._schedule(); }, ms); }
  // забыть соединение совсем: даже если оно оживёт позже, второго входа не будет
  _drop() {
    clearInterval(this.pingTimer); clearTimeout(this.limit); clearTimeout(this.probe);
    const ws = this.ws; this.ws = null;
    if (!ws) return;
    ws.onopen = ws.onmessage = ws.onclose = null;
    try { ws.close(); } catch { /* */ }
  }
  _again() { clearTimeout(this.timer); this._drop(); this.retry = 0; this._open(); }
  _schedule() {
    const delay = Math.min(10e3, 700 * 2 ** this.retry++);
    this._set(this.everOnline ? 'reconnecting' : (this.retry > 2 ? 'unreachable' : 'connecting'));
    // короткий перезапуск сервера — не повод для советов, а долгое молчание — повод
    if (!this.lostAt) this.lostAt = performance.now();
    if (!this.told && performance.now() - this.lostAt > 20e3) { this.told = true; this.emit('stuck'); }
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this._open(), delay);
  }
  // Сеть сменилась или приложение вернулось на экран: проверить связь, а если её нет — подключаться сразу
  check() {
    if (this.stopped || !this.server) return;
    if (['connecting', 'reconnecting', 'unreachable'].includes(this.state)) return this._again();
    if (this.state !== 'online' || !this.ws || this.ws.readyState !== 1) return;
    const asked = performance.now();
    if (this.pingAt <= this.seen) this._ping(); // иначе уже спросили и ждём
    clearTimeout(this.probe);
    this.probe = setTimeout(() => { if (this.seen < asked) this._again(); }, PROBE_MS);
  }
  send(obj) {
    if (this.ws && this.ws.readyState === 1 && this.state === 'online') { this.ws.send(JSON.stringify(obj)); return true; }
    return false;
  }
  close(silent) {
    this.stopped = true;
    clearTimeout(this.timer);
    this._drop();
    if (!silent) this._set('offline');
  }
  _set(s) { if (this.state === s) return; this.state = s; this.emit('status', s); }
}
