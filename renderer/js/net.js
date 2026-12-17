// Связь с сервером: WebSocket с переподключением и проверкой «живости».
// На Android адрес-IP заменяется именем с настоящим сертификатом (zvMapHost задаёт мобильный мост).
const hostOf = (h) => (globalThis.zvMapHost ? globalThis.zvMapHost(h) : h);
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
    let lastSeen = performance.now();
    ws.onopen = () => ws.send(JSON.stringify({ t: 'hello', ...this.hello() }));
    ws.onmessage = (e) => {
      lastSeen = performance.now();
      let m;
      try { m = JSON.parse(e.data); } catch { return; }
      if (m.t === 'welcome') { this.retry = 0; this.everOnline = true; this._set('online'); }
      if (m.t === 'pong') this.rtt = Math.round(performance.now() - this.pingAt);
      if (m.t === 'error') this.lastError = m.code;
      this.emit(m.t, m);
    };
    ws.onclose = (e) => {
      clearInterval(this.pingTimer);
      if (this.ws !== ws) return;
      this.ws = null;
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
      if (ws.readyState !== 1) return;
      if (performance.now() - lastSeen > 45e3) { ws.close(); return; } // сервер молчит — переподключиться
      this.pingAt = performance.now();
      ws.send('{"t":"ping"}');
    }, 15e3);
  }
  _schedule() {
    const delay = Math.min(10e3, 700 * 2 ** this.retry++);
    this._set(this.everOnline ? 'reconnecting' : (this.retry > 2 ? 'unreachable' : 'connecting'));
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this._open(), delay);
  }
  reconnectNow() { if (this.state === 'online' || !this.server) return; clearTimeout(this.timer); this.retry = 0; if (this.ws) this.ws.close(); else this._open(); }
  send(obj) {
    if (this.ws && this.ws.readyState === 1 && this.state === 'online') { this.ws.send(JSON.stringify(obj)); return true; }
    return false;
  }
  close(silent) {
    this.stopped = true;
    clearTimeout(this.timer);
    clearInterval(this.pingTimer);
    const ws = this.ws; this.ws = null;
    if (ws) try { ws.close(); } catch { /* */ }
    if (!silent) this._set('offline');
  }
  _set(s) { if (this.state === s) return; this.state = s; this.emit('status', s); }
}
