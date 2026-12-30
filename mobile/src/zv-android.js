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

  // уведомления с кнопками: «Собрать в игру». Кнопка открывает приложение и сразу отвечает
  const acts = new Map(), actL = new Set(), actTypes = new Map();
  LN.addListener('localNotificationActionPerformed', (a) => {
    for (const [id, n] of acts) if (n === a.notification.id) { acts.delete(id); const act = a.actionId === 'tap' ? -1 : parseInt(a.actionId, 10); actL.forEach((f) => f({ id, act: Number.isFinite(act) ? act : -1 })); return; }
  });
  async function notify({ id, title, body, actions = [] }) {
    notifyClose(id); const n = ++nid, key = actions.join('|'); acts.set(id, n);
    if (key && !actTypes.has(key)) { actTypes.set(key, 'zv' + actTypes.size); await LN.registerActionTypes({ types: [...actTypes].map(([k, t]) => ({ id: t, actions: k.split('|').map((x, i) => ({ id: String(i), title: x })) })) }).catch(() => {}); }
    await LN.schedule({ notifications: [{ id: n, title: String(title), body: String(body || ''), smallIcon: 'ic_stat_zv', autoCancel: true, ...(key ? { actionTypeId: actTypes.get(key) } : {}) }] }).catch(() => {});
    return true;
  }
  function notifyClose(id) { const n = acts.get(id); if (!n) return; acts.delete(id); LN.cancel({ notifications: [{ id: n }] }).catch(() => {}); LN.removeDeliveredNotifications?.({ notifications: [{ id: n }] })?.catch?.(() => {}); }

  // ---------- показ экрана: система отдаёт сжатые кадры, здесь они становятся дорожкой для разговора ----------
  const scr = window.zvScreen; let shr = null;
  if (scr) { scr.onmessage = (e) => { if (shr && e.data instanceof ArrayBuffer) shr.take(e.data); }; scr.postMessage('ready'); }
  Nat.addListener('screenEnd', () => { const s = shr; if (!s) return; stopShare(); s.end(); });
  function stopShare() { const s = shr; shr = null; if (!s) return; s.close(); Nat.screenStop().catch(() => {}); }
  async function startShare(o, end) {
    stopShare();
    const Gen = window.MediaStreamTrackGenerator, tracks = []; let vw = null, aw = null, cv = null, cg = null, conf = '', wait = true, dec = null;
    if (Gen) { const t = new Gen({ kind: 'video' }); vw = t.writable.getWriter(); tracks.push(t); } else { cv = document.createElement('canvas'); cg = cv.getContext('2d'); cv.width = 720; cv.height = 1280; tracks.push(cv.captureStream(o.fps).getVideoTracks()[0]); }
    if (o.audio && Gen && window.AudioData) { const t = new Gen({ kind: 'audio' }); aw = t.writable.getWriter(); tracks.push(t); }
    const frame = (f) => { if (vw) { vw.write(f).catch(() => f.close()); return; } if (cv.width !== f.displayWidth || cv.height !== f.displayHeight) { cv.width = f.displayWidth; cv.height = f.displayHeight; } cg.drawImage(f, 0, 0); f.close(); };
    const mk = () => { conf = ''; wait = true; dec = new VideoDecoder({ output: frame, error: (e) => { console.warn('экран', e); if (shr === me) { mk(); scr.postMessage('key'); } } }); };
    // профиль и уровень H.264 — три байта после заголовка SPS в начале опорного кадра
    const codecOf = (b) => { for (let i = 0; i < Math.min(b.length - 8, 200); i++) if (!b[i] && !b[i + 1] && b[i + 2] === 1 && (b[i + 3] & 31) === 7) return 'avc1.' + [b[i + 4], b[i + 5], b[i + 6]].map((x) => x.toString(16).padStart(2, '0')).join(''); return ''; };
    const me = {
      n: 0, end,
      take(buf) {
        const kind = new Uint8Array(buf, 0, 1)[0], ts = Number(new DataView(buf).getBigInt64(8)), b = new Uint8Array(buf, 16);
        if (kind === 3) { if (aw) aw.write(new AudioData({ format: 's16', sampleRate: 48000, numberOfChannels: 2, numberOfFrames: b.length / 4, timestamp: ts, data: b })).catch(() => {}); return; }
        const key = kind === 1; me.n++;
        if (key) { const c = codecOf(b); if (c && c !== conf) { conf = c; dec.configure({ codec: c, optimizeForLatency: true }); } wait = !conf; }
        if (wait) return;
        // страница не успевает — ждём следующий опорный кадр, а не копим задержку
        if (!key && dec.decodeQueueSize > 12) { wait = true; scr.postMessage('key'); return; }
        dec.decode(new EncodedVideoChunk({ type: key ? 'key' : 'delta', timestamp: ts, data: b }));
      },
      close() { try { dec.close(); } catch { /* */ } for (const t of tracks) t.stop(); },
    };
    mk(); shr = me;
    try { await Nat.screenStart({ side: o.side, fps: o.fps, kbps: o.kbps * 2, audio: !!aw }); } catch (e) { if (shr === me) shr = null; me.close(); throw new Error(e?.code === 'DENIED' ? 'denied' : e?.message || 'screen'); }
    return new MediaStream(tracks);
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
    onHotkey: (cb) => { Nat.addListener('quiet', () => cb({ action: 'quiet', down: true, toggle: true })); return noop; },
    quiet: (on) => Nat.setState({ quiet: !!on }).catch(noop),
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
    // мелодию звонка играет система: громкость звонка, беззвучный режим, «Не беспокоить»
    ringNative: {
      play: async ({ buf, file, sys, vol }) => {
        let b64; if (buf) b64 = await new Promise((ok) => { const r = new FileReader(); r.onload = () => ok(String(r.result).split(',')[1]); r.readAsDataURL(new Blob([buf])); });
        return Nat.ringPlay({ vol, ...(b64 ? { b64 } : file ? { file } : { sys: !!sys }) }).catch(noop);
      },
      stop: () => Nat.ringStop().catch(noop),
    },
    eventReminders,
    audioRoute: (route) => Nat.audioRoute({ route }).catch(() => ({})),
    theme: (t) => { Nat.bars({ color: t.color, light: !!t.light }).catch(noop); },
    onBack: (fn) => { backFn = fn; },
    notify, notifyClose, onNotify: (cb) => { actL.add(cb); return () => actL.delete(cb); },
    phoneShare: { ok: () => !!(scr && window.VideoDecoder), sound: () => !!(window.MediaStreamTrackGenerator && window.AudioData) && +(/Android (\d+)/.exec(navigator.userAgent)?.[1] || 0) >= 10, start: startShare, stop: stopShare, frames: () => shr?.n || 0 },
  };
  // тексты системных уведомлений — на языке интерфейса
  // словари подключаются ниже по странице — тексты отдаём, когда она загрузилась
  document.addEventListener('DOMContentLoaded', () => {
  const tr = globalThis.ZV_LANG?.tr || ((x) => x);
  Nat.setTexts?.({
    chOnline: tr('Rumpus в сети'), chOnlineDesc: tr('Значок, пока Rumpus работает в фоне'), onTitle: tr('Rumpus в сети'),
    scrTitle: tr('Вы показываете экран'), scrStop: tr('Остановить показ'), quietOn: tr('Тише всех'), quietOff: tr('Вернуть громкость'),
    onText: tr('Звонки и сообщения будут приходить'), callTitle: tr('Идёт разговор'), callText: tr('Нажмите, чтобы вернуться в Rumpus'),
    chCalls: tr('Входящие звонки'), ringVideo: tr('Видеозвонок в Rumpus'), ringVoice: tr('Звонит вам в Rumpus'),
  }).catch(noop);
  });
  const bg = load().app?.background !== false;
  Nat.setState({ online: bg }).catch(noop);
  if (ZvNotification._perm !== 'granted') setTimeout(() => LN.requestPermissions().catch(noop), 1500);
})();
