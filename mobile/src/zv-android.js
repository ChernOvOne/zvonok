// Мост для Android: та же window.zv, что даёт Electron, но на Capacitor и веб-API.
(function () {
  'use strict';
  const C = window.capacitorExports;
  const reg = (n) => C.registerPlugin(n);
  const App = reg('App'), LN = reg('LocalNotifications'), Nat = reg('ZvNative'), Clip = reg('Clipboard');
  const KEY = 'zv.cfg';
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
  // переход на чужой адрес Capacitor отдаёт системе (браузеру)
  const open = (url) => { location.href = url; };
  let version = '0.0.0';
  const ready = Nat.info().then((r) => { version = r.version || version; }).catch(() => {});

  // адрес-IP → имя с настоящим сертификатом (Android не принимает самоподписанные)
  window.zvMapHost = (h) => (/^\d{1,3}(\.\d{1,3}){3}$/.test(h) && !/^127\./.test(h) ? h.replace(/\./g, '-') + '.sslip.io' : h);

  // сеть сменилась (VPN, Wi-Fi, мобильный интернет) — страница сама проверит связь
  Nat.addListener('network', () => window.dispatchEvent(new Event('zv-net')));

  // ---------- уведомления через LocalNotifications ----------
  const clicks = new Map();
  let nid = 100;
  LN.addListener('localNotificationActionPerformed', (a) => {
    const fn = clicks.get(a.notification.id); clicks.delete(a.notification.id);
    if (fn) try { fn(); } catch { /* */ }
  });
  class ZvNotification {
    constructor(title, opts = {}) {
      this.id = ++nid; if (nid > 2e9) nid = 100;
      this.onclick = null;
      const self = this;
      clicks.set(this.id, () => self.onclick && self.onclick());
      LN.schedule({ notifications: [{ id: this.id, title: String(title), body: String(opts.body || ''), smallIcon: 'ic_stat_zv', autoCancel: true }] }).catch(() => {});
    }
    close() { LN.cancel({ notifications: [{ id: this.id }] }).catch(() => {}); }
    static get permission() { return ZvNotification._perm; }
    static requestPermission() {
      return LN.requestPermissions().then((r) => (ZvNotification._perm = r.display === 'granted' ? 'granted' : 'denied'));
    }
  }
  ZvNotification._perm = 'default';
  LN.checkPermissions().then((r) => { ZvNotification._perm = r.display === 'granted' ? 'granted' : r.display === 'denied' ? 'denied' : 'default'; }).catch(() => {});
  window.Notification = ZvNotification;
  // напоминания о событиях ставятся в будильник Android: придут, даже если приложение усыплено или закрыто
  const remindIds = () => { try { return JSON.parse(localStorage.getItem('zv-remind') || '[]'); } catch { return []; } };
  async function eventReminders(list) {
    const old = remindIds();
    if (old.length) await LN.cancel({ notifications: old.map((id) => ({ id })) }).catch(() => {});
    const now = Date.now();
    const n = list.filter((x) => x.at > now + 5e3).slice(0, 40).map((x) => ({
      id: x.id, title: String(x.title), body: String(x.body || ''), smallIcon: 'ic_stat_zv', autoCancel: true,
      schedule: { at: new Date(x.at), allowWhileIdle: true },
    }));
    localStorage.setItem('zv-remind', JSON.stringify(n.map((x) => x.id)));
    if (n.length) await LN.schedule({ notifications: n }).catch((e) => console.warn('напоминания', e));
  }

  // ---------- ссылки-приглашения ----------
  let pendingInvite = null;
  const inviteListeners = new Set();
  const codeFrom = (url) => { const m = /ZVP?1\.[A-Za-z0-9_-]+/.exec(decodeURIComponent(url || '')); return m ? m[0] : null; };
  const launched = App.getLaunchUrl().then((r) => { const c = codeFrom(r && r.url); if (c) pendingInvite = c; }).catch(() => {});
  App.addListener('appUrlOpen', (e) => { const c = codeFrom(e.url); if (!c) return; if (inviteListeners.size) inviteListeners.forEach((f) => f(c)); else pendingInvite = c; });

  // ---------- кнопка «Назад» ----------
  let backFn = null;
  App.addListener('backButton', () => { if (backFn && backFn()) return; Nat.minimize(); });

  // ---------- обновления: свой сервер и GitHub, качает браузер ----------
  const updL = new Set();
  const updSend = (d) => updL.forEach((f) => f(d));
  const verNum = (v) => String(v || '').replace(/^v/, '').split('.').map((x) => parseInt(x, 10) || 0);
  const newer = (a, b) => { const x = verNum(a), y = verNum(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
  let feed = null, found = null, updTimer = null;
  const tmo = (p, ms) => Promise.race([p, new Promise((_, r) => setTimeout(() => r(new Error('timeout')), ms))]);
  async function check(manual) {
    await ready;
    if (manual) updSend({ state: 'checking' });
    const cands = [];
    if (feed) {
      try {
        const r = await tmo(fetch(`${feed.base}/update/android.json?k=${encodeURIComponent(feed.key)}`, { cache: 'no-store' }), 20000);
        if (r.ok) { const j = await r.json(); if (j.version && j.file) cands.push({ version: j.version, url: `${feed.base}/update/${encodeURIComponent(j.file)}?k=${encodeURIComponent(feed.key)}` }); }
      } catch { /* */ }
    }
    try {
      const r = await tmo(fetch('https://api.github.com/repos/ChernOvOne/zvonok/releases/latest', { cache: 'no-store' }), 20000);
      if (r.ok) {
        const j = await r.json();
        const a = (j.assets || []).find((x) => /\.apk$/i.test(x.name));
        if (a) cands.push({ version: String(j.tag_name || '').replace(/^v/, ''), url: a.browser_download_url });
      }
    } catch { /* */ }
    const best = cands.filter((c) => newer(c.version, version)).sort((a, b) => (newer(a.version, b.version) ? -1 : 1))[0];
    if (best) { found = best; updSend({ state: 'available', version: best.version }); }
    else if (manual) updSend({ state: cands.length ? 'none' : 'error' });
  }

  const noop = () => {};
  window.zv = {
    mobile: true,
    cfgGet: async () => load(),
    cfgSet: async (patch) => { const c = { ...load(), ...patch }; localStorage.setItem(KEY, JSON.stringify(c)); return true; },
    version: async () => { await ready; return version; },
    openExternal: (url) => { if (/^https?:\/\//i.test(url)) open(url); },
    copy: (t) => { Clip.write({ string: String(t) }).catch(() => navigator.clipboard.writeText(String(t)).catch(noop)); },
    // приглашение из буфера (со страницы-приглашения его туда кладёт кнопка «Скачать»)
    clipInvite: async () => { try { const r = await Clip.read(); return codeFrom(r.value); } catch { return null; } },
    // код из ссылки, которой открыли приложение, забирается после показа экрана входа (как в Electron)
    takeInvite: async () => { await launched; const c = pendingInvite; pendingInvite = null; return c; },
    onInvite: (cb) => { inviteListeners.add(cb); return () => inviteListeners.delete(cb); },
    screen: { sources: async () => [], pick: async () => {} },
    download: async (url) => { open(url); },
    showFile: noop, openFile: noop, onDownload: () => noop,
    attention: noop, showWindow: noop, setUnread: noop,
    setAutostart: async () => false,
    hotkeys: { set: async () => {}, bind: async () => null, cancel: noop },
    onHotkey: () => noop,
    updates: {
      config: (base, key) => { feed = { base, key }; clearInterval(updTimer); setTimeout(() => check(false), 8000); updTimer = setInterval(() => check(false), 2 * 3600e3); },
      check: () => check(true),
      install: () => { if (found) open(found.url); },
    },
    onUpdate: (cb) => { updL.add(cb); return () => updL.delete(cb); },
    test: { cfg: async () => null, report: noop, shot: async () => {} },
    // только Android
    setBackground: (on) => Nat.setState({ online: !!on }).catch(noop),
    inCall: (on) => Nat.setState({ call: !!on }).catch(noop),
    ring: (name, video) => { if (document.hidden) Nat.incomingCall({ name, video: !!video }).catch(noop); },
    ringEnd: () => Nat.cancelCall().catch(noop),
    eventReminders,
    audioRoute: (route) => Nat.audioRoute({ route }).catch(() => ({})),
    theme: (t) => { Nat.bars({ color: t.color, light: !!t.light }).catch(noop); },
    onBack: (fn) => { backFn = fn; },
  };
  // тексты системных уведомлений — на языке интерфейса
  // словари подключаются ниже по странице — тексты отдаём, когда она загрузилась
  document.addEventListener('DOMContentLoaded', () => {
  const tr = globalThis.ZV_LANG?.tr || ((x) => x);
  Nat.setTexts?.({
    chOnline: tr('Созвон в сети'), chOnlineDesc: tr('Значок, пока Созвон работает в фоне'), onTitle: tr('Созвон в сети'),
    onText: tr('Звонки и сообщения будут приходить'), callTitle: tr('Идёт разговор'), callText: tr('Нажмите, чтобы вернуться в Созвон'),
    chCalls: tr('Входящие звонки'), ringVideo: tr('Видеозвонок в Созвоне'), ringVoice: tr('Звонит вам в Созвоне'),
  }).catch(noop);
  });
  const bg = load().app?.background !== false;
  Nat.setState({ online: bg }).catch(noop);
  if (ZvNotification._perm !== 'granted') setTimeout(() => LN.requestPermissions().catch(noop), 1500);
})();
