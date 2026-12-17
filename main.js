'use strict';
// Созвон — главный процесс Electron: окно, трей, доверие только сертификату своего сервера,
// глобальные клавиши (нажми-и-говори работает и в играх), загрузки, настройки.
const { app, BrowserWindow, ipcMain, session, shell, protocol, Menu, Tray, nativeImage, clipboard, desktopCapturer, powerMonitor, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;

const TEST = process.env.ZV_TEST ? JSON.parse(process.env.ZV_TEST) : null;
if (process.env.ZV_USERDATA) app.setPath('userData', process.env.ZV_USERDATA);
if (TEST && TEST.fakeMedia !== false) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
}
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,CalculateNativeWinOcclusion');
app.setAppUserModelId('ru.zvonok.app');

protocol.registerSchemesAsPrivileged([{
  scheme: 'app',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);

const ROOT = path.join(__dirname, 'renderer');
const ICON = path.join(ROOT, 'img', 'icon.png');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm', '.png': 'image/png', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.json': 'application/json',
};

let win = null;

// ---------- оверлей поверх игры: кто в комнате и кто говорит ----------
// Прозрачное окно без рамки, мышь проходит сквозь него. Работает в оконном и «полноэкранном оконном» режиме игр.
let ovl = null, ovlCorner = 'tl';
const OVL_HTML = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;overflow:hidden;font:600 13px "Segoe UI",system-ui,sans-serif;color:#fff}
#l{display:flex;flex-direction:column;gap:4px;padding:6px;align-items:flex-start}
body.r #l{align-items:flex-end}
.u{display:flex;align-items:center;gap:7px;padding:3px 10px 3px 3px;border-radius:99px;background:rgba(15,17,21,.62);opacity:.75;transition:opacity .12s}
.u.s{opacity:1;box-shadow:0 0 0 2px #46d17e}
.a{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:10px;color:#111}
.m{opacity:.7;font-size:11px}
</style><body><div id="l"></div><script>
function render(list, right){document.body.className=right?'r':'';document.getElementById('l').innerHTML=list.map(u=>'<div class="u'+(u.s?' s':'')+'"><span class="a" style="background:'+u.c+'">'+u.i+'</span><span></span>'+(u.m?'<span class="m">🔇</span>':'')+'</div>').join('');
[...document.querySelectorAll('.u')].forEach((el,i)=>el.children[1].textContent=list[i].n);}
</script>`;
function placeOverlay() {
  if (!ovl) return;
  const wa = screen.getPrimaryDisplay().workArea;
  const w = 260, h = 420;
  const x = ovlCorner.includes('r') ? wa.x + wa.width - w - 8 : wa.x + 8;
  const y = ovlCorner.includes('b') ? wa.y + wa.height - h - 8 : wa.y + 8;
  ovl.setBounds({ x, y, width: w, height: h });
}
// вход в YouTube для «Смотреть вместе»: с адресов VPN встроенный плеер просит подтвердить, что вы не бот.
// Окно входа Google в той же сессии — дальше плеер в приложении открывается от аккаунта. Пароль видит только Google.
let lw = null; // окно входа в YouTube
const LOGIN_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0';
const CHROME_UA = () => session.defaultSession.getUserAgent().replace(/\s*(Electron|zvonok|Созвон)\/\S+/gi, '');
async function ytSigned() {
  const c = await session.defaultSession.cookies.get({ domain: '.youtube.com' }).catch(() => []);
  return c.some((x) => x.name === 'LOGIN_INFO' || x.name === 'SAPISID');
}
function wireYouTube() {
  ipcMain.handle('yt:status', () => ytSigned());
  ipcMain.handle('yt:login', () => new Promise((resolve) => {
    if (lw && !lw.isDestroyed()) { lw.focus(); return resolve(false); }
    lw = new BrowserWindow({ parent: win, width: 480, height: 720, title: 'YouTube', autoHideMenuBar: true, backgroundColor: '#ffffff',
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
    lw.webContents.setUserAgent(LOGIN_UA); // Google не пускает встроенные браузеры с подписью Chromium
    lw.webContents.setWindowOpenHandler(({ url }) => { lw.loadURL(url); return { action: 'deny' }; });
    let done = false;
    const check = async (url) => {
      if (done || !/^https:\/\/(www|m)\.youtube\.com\//.test(url)) return;
      if (await ytSigned()) { done = true; resolve(true); setTimeout(() => lw && !lw.isDestroyed() && lw.close(), 300); }
    };
    lw.webContents.on('did-navigate', (_e, url) => check(url));
    lw.webContents.on('did-navigate-in-page', (_e, url) => check(url));
    lw.on('closed', async () => { lw = null; if (!done) resolve(await ytSigned()); });
    lw.loadURL('https://accounts.google.com/ServiceLogin?service=youtube&passive=true&continue=' + encodeURIComponent('https://www.youtube.com/signin?action_handle_signin=true&app=desktop&next=%2F'));
  }));
  ipcMain.handle('yt:logout', async () => {
    const ses = session.defaultSession;
    for (const d of ['.youtube.com', '.google.com', 'accounts.google.com', '.youtube-nocookie.com']) {
      for (const c of await ses.cookies.get({ domain: d }).catch(() => [])) {
        await ses.cookies.remove(`https://${c.domain.replace(/^\./, '')}${c.path}`, c.name).catch(() => {});
      }
    }
    return ytSigned();
  });
}
function wireOverlay() {
  ipcMain.on('ovl:set', (_e, { on, corner }) => {
    if (corner) ovlCorner = String(corner);
    if (!on) { if (ovl) { ovl.destroy(); ovl = null; } return; }
    if (!ovl) {
      ovl = new BrowserWindow({ width: 260, height: 420, frame: false, transparent: true, resizable: false, focusable: false, skipTaskbar: true, show: false, hasShadow: false,
        webPreferences: { contextIsolation: true, sandbox: true, javascript: true } });
      ovl.setAlwaysOnTop(true, 'screen-saver');
      ovl.setIgnoreMouseEvents(true);
      ovl.setVisibleOnAllWorkspaces(true);
      ovl.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(OVL_HTML));
      ovl.once('ready-to-show', () => ovl && ovl.showInactive());
    }
    placeOverlay();
  });
  ipcMain.on('ovl:data', (_e, list) => {
    if (!ovl || ovl.webContents.isLoading()) return;
    ovl.webContents.executeJavaScript(`render(${JSON.stringify(Array.isArray(list) ? list.slice(0, 15) : [])}, ${ovlCorner.includes('r')})`).catch(() => {});
  });
  ipcMain.handle('idle:get', () => powerMonitor.getSystemIdleTime());
}
let tray = null;
let quitting = false;

// ---------- настройки ----------
const cfgPath = () => path.join(app.getPath('userData'), 'config.json');
let cfg = {};
function loadCfg() {
  try { cfg = JSON.parse(fs.readFileSync(cfgPath(), 'utf8')); } catch { cfg = {}; }
  if (TEST && TEST.reset) cfg = {};
}
let saveTimer = null;
function saveCfgSoon() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveCfgNow, 400);
}
function saveCfgNow() {
  clearTimeout(saveTimer);
  try {
    fs.mkdirSync(path.dirname(cfgPath()), { recursive: true });
    fs.writeFileSync(cfgPath() + '.tmp', JSON.stringify(cfg, null, 1));
    fs.renameSync(cfgPath() + '.tmp', cfgPath());
  } catch (e) { console.error('config', e.message); }
}
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
// Установка своего сервера из приложения: заходим по SSH и запускаем тот же get.sh, что и в инструкции.
// Пароль живёт только в этом вызове; в конце вывода установщик печатает ссылку владельца.
function installServer({ host, user, password, port = 22 }, onLine) {
  const { Client } = require('ssh2');
  return new Promise((resolve) => {
    const c = new Client();
    let out = '', done = false, buf = '';
    const finish = (r) => { if (done) return; done = true; try { c.end(); } catch { /* */ } resolve(r); };
    const feed = (d) => {
      const t = d.toString('utf8'); out += t; buf += t;
      const lines = buf.split(/\r?\n/); buf = lines.pop();
      for (const l of lines) if (l.trim()) onLine(l.replace(/ZV1\.[A-Za-z0-9_-]{20,}/g, 'ZV1.…'));
    };
    const timer = setTimeout(() => finish({ ok: false, error: 'Установка идёт слишком долго (больше 20 минут). Проверьте сервер' }), 20 * 60e3);
    c.on('ready', () => {
      onLine('Подключился, запускаю установку…');
      const sudo = user === 'root' ? '' : 'sudo -S -p "" ';
      const cmd = `curl -fsSL https://raw.githubusercontent.com/ChernOvOne/zvonok/main/server/get.sh -o /tmp/zv-get.sh && ${sudo}bash /tmp/zv-get.sh ${/^\d+\.\d+\.\d+\.\d+$/.test(host) ? host : ''}`;
      c.exec(cmd, { pty: false }, (err, st) => {
        if (err) { clearTimeout(timer); return finish({ ok: false, error: 'Не удалось запустить установку: ' + err.message }); }
        if (sudo) st.write(password + '\n');
        st.on('data', feed); st.stderr.on('data', feed);
        st.on('close', (code) => {
          clearTimeout(timer);
          const links = [...out.matchAll(/ZV1\.[A-Za-z0-9_-]{20,}/g)].map((m) => m[0]);
          const owner = links.find((l) => { try { return !!JSON.parse(Buffer.from(l.slice(4), 'base64url').toString()).a; } catch { return false; } });
          if (owner) return finish({ ok: true, owner });
          const tail = out.trim().split('\n').slice(-3).join(' ').slice(0, 300);
          finish({ ok: false, error: `Установка не завершилась (код ${code}). ${tail}` });
        });
      });
    });
    c.on('error', (e) => {
      clearTimeout(timer);
      const msg = /authentication/i.test(e.message) ? 'Неверный логин или пароль от сервера'
        : /ENOTFOUND|EHOSTUNREACH|ETIMEDOUT|ECONNREFUSED|Timed out/i.test(e.message) ? 'Сервер не отвечает по SSH. Проверьте IP-адрес' : e.message;
      finish({ ok: false, error: msg });
    });
    c.connect({ host, port, username: user, password, readyTimeout: 20000, tryKeyboard: true });
    c.on('keyboard-interactive', (_n, _i, _l, prompts, cb) => cb(prompts.map(() => password)));
  });
}
function mergeCfg(patch) {
  for (const [k, v] of Object.entries(patch || {})) {
    if (v === null) delete cfg[k];
    else cfg[k] = isObj(v) && isObj(cfg[k]) ? { ...cfg[k], ...v } : v;
  }
  saveCfgSoon();
}

// ---------- окно ----------
function showWin() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show(); win.focus();
}
function saveBounds() {
  if (!win || win.isMinimized()) return;
  const b = win.getNormalBounds();
  cfg.window = { x: b.x, y: b.y, w: b.width, h: b.height, max: win.isMaximized() };
  saveCfgSoon();
}
function createWindow() {
  const b = cfg.window || {};
  win = new BrowserWindow({
    width: b.w || 1240, height: b.h || 800, x: b.x, y: b.y,
    minWidth: 900, minHeight: 580,
    backgroundColor: '#0f1115', show: false, title: 'Созвон', icon: ICON,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0f1115', symbolColor: '#a4aab6', height: 38 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, sandbox: true, nodeIntegration: false,
      backgroundThrottling: false, spellcheck: false,
    },
  });
  if (b.max) win.maximize();
  win.loadURL('app://zvonok/index.html');
  win.once('ready-to-show', () => {
    if (TEST && TEST.hidden) return;
    if (!process.argv.includes('--hidden')) win.show();
  });
  win.on('close', (e) => {
    saveBounds();
    if (!quitting && !TEST && (cfg.app || {}).tray !== false) { e.preventDefault(); win.hide(); }
  });
  win.on('resize', () => saveBoundsSoon());
  win.on('move', () => saveBoundsSoon());
  win.on('focus', () => win.flashFrame(false));
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('app://zvonok/')) e.preventDefault(); });
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12' && !app.isPackaged) win.webContents.toggleDevTools();
    if (input.type === 'keyDown' && input.control && input.shift && input.key.toLowerCase() === 'i' && !app.isPackaged) win.webContents.toggleDevTools();
  });
  if (TEST) {
    win.webContents.on('console-message', (e) => {
      if (e.level === 'warning' || e.level === 'error') console.log(`[${TEST.name || 'renderer'}] ${e.message}`);
    });
  }
}
let boundsTimer = null;
function saveBoundsSoon() { clearTimeout(boundsTimer); boundsTimer = setTimeout(saveBounds, 800); }

// язык меню в трее и системных окон — тот же, что в интерфейсе (renderer/i18n)
function T(s) {
  const pref = cfg.lang && cfg.lang !== 'auto' ? cfg.lang : null;
  const loc = String(app.getLocale() || 'en').slice(0, 2);
  const lang = pref || (['ru', 'uk', 'be', 'kk'].includes(loc) ? 'ru' : loc === 'de' ? 'de' : 'en');
  if (lang === 'ru') return s;
  try { if (!globalThis.ZV_I18N?.[lang]) require(path.join(ROOT, 'i18n', `${lang}.js`)); } catch { return s; }
  return globalThis.ZV_I18N?.[lang]?.t?.[s] || s;
}
function createTray() {
  if (!tray) { tray = new Tray(nativeImage.createFromPath(path.join(ROOT, 'img', 'tray.png'))); tray.on('click', showWin); }
  tray.setToolTip(T('Созвон'));
  const menu = Menu.buildFromTemplate([
    { label: T('Открыть Созвон'), click: showWin },
    { label: T('Микрофон вкл/выкл'), click: () => send('hk', { action: 'mute', down: true, toggle: true }) },
    { label: T('Звук вкл/выкл'), click: () => send('hk', { action: 'deaf', down: true, toggle: true }) },
    { type: 'separator' },
    { label: T('Выйти'), click: () => { quitting = true; app.quit(); } },
  ]);
  tray.setContextMenu(menu);
}
function send(ch, data) { if (win && !win.isDestroyed()) win.webContents.send(ch, data); }

// ---------- глобальные клавиши ----------
let hook = null;
let hookRunning = false;
let binds = {};
let bindResolve = null;
const held = new Set();
const KEY_NAMES = {
  Space: 'Пробел', Backquote: '` ~', CapsLock: 'Caps Lock', Ctrl: 'Левый Ctrl', CtrlRight: 'Правый Ctrl',
  Alt: 'Левый Alt', AltRight: 'Правый Alt', Shift: 'Левый Shift', ShiftRight: 'Правый Shift', Tab: 'Tab',
  Enter: 'Enter', Backspace: 'Backspace', Insert: 'Insert', Delete: 'Delete', Home: 'Home', End: 'End',
  PageUp: 'Page Up', PageDown: 'Page Down', ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→',
  Meta: 'Win', MetaRight: 'Правый Win',
};
function keyName(type, code) {
  if (type === 'mouse') return { 3: 'Колёсико мыши', 4: 'Мышь 4', 5: 'Мышь 5' }[code] || `Мышь ${code}`;
  const n = Object.entries(hook.UiohookKey).find(([, c]) => c === code)?.[0] || `Клавиша ${code}`;
  return KEY_NAMES[n] || n.replace(/^Numpad/, 'Num ');
}
function hookNeeded() { return !!bindResolve || Object.values(binds).some(Boolean); }
function updateHook() {
  try {
    if (!hook) {
      hook = require('uiohook-napi');
      hook.uIOhook.on('keydown', (e) => onDown('key', e.keycode));
      hook.uIOhook.on('keyup', (e) => onUp('key', e.keycode));
      hook.uIOhook.on('mousedown', (e) => onDown('mouse', e.button));
      hook.uIOhook.on('mouseup', (e) => onUp('mouse', e.button));
    }
    if (hookNeeded() && !hookRunning) { hook.uIOhook.start(); hookRunning = true; }
    if (!hookNeeded() && hookRunning) { hook.uIOhook.stop(); hookRunning = false; held.clear(); }
  } catch (e) { console.error('hotkeys', e.message); }
}
function onDown(type, code) {
  if (bindResolve) {
    if (type === 'mouse' && code <= 2) return; // левый/правый клик не назначаем
    const r = bindResolve; bindResolve = null;
    if (type === 'key' && code === hook.UiohookKey.Escape) r(null);
    else r({ type, code, name: keyName(type, code) });
    setTimeout(updateHook, 0);
    return;
  }
  for (const [action, b] of Object.entries(binds)) {
    if (b && b.type === type && b.code === code && !held.has(action)) {
      held.add(action); send('hk', { action, down: true });
    }
  }
}
function onUp(type, code) {
  for (const [action, b] of Object.entries(binds)) {
    if (b && b.type === type && b.code === code && held.has(action)) {
      held.delete(action); send('hk', { action, down: false });
    }
  }
}

// ---------- автообновление: сначала свой сервер, если недоступен — GitHub Releases ----------
const GITHUB_FEED = { provider: 'github', owner: 'ChernOvOne', repo: 'zvonok' };
let updater = null;
let updFeeds = [];
let updTimer = null;
let updBusy = false;
let updReady = null;
let updLast = null;
function updSend(d) { updLast = d; send('upd', d); }
// проверка источника не должна висеть бесконечно (медленный VPN, недоступный сервер)
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
const verNum = (v) => String(v || '0').split(/[.-]/).slice(0, 3).map((x) => parseInt(x, 10) || 0);
const verGt = (a, b) => { const x = verNum(a), y = verNum(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i]; return false; };
// спрашиваем все источники и берём самую новую версию; при равенстве — первый (свой сервер)
async function checkUpdates() {
  // по кнопке «Проверить» всегда отвечаем: уже скачано / уже качаю / нет обновлений
  if (!updater) return updSend({ state: 'none' });
  if (updReady) return updSend({ state: 'ready', version: updReady });
  if (updBusy) return send('upd', updLast || { state: 'checking' });
  updBusy = true;
  try {
    let best = null, answered = false;
    for (const feed of updFeeds) {
      try {
        updater.setFeedURL(feed.cfg);
        updater.requestHeaders = feed.headers || null;
        const r = await withTimeout(updater.checkForUpdates(), 25000);
        answered = true;
        const v = r && r.updateInfo && r.updateInfo.version;
        if (v && verGt(v, app.getVersion()) && (!best || verGt(v, best.version))) best = { feed, version: v };
      } catch (e) {
        console.error('update', feed.name, e && e.message);
      }
    }
    if (!best) return updSend({ state: answered ? 'none' : 'error' });
    updater.setFeedURL(best.feed.cfg);
    updater.requestHeaders = best.feed.headers || null;
    const r = await withTimeout(updater.checkForUpdates(), 25000);
    if (!r || !r.isUpdateAvailable) return updSend({ state: 'none' });
    updSend({ state: 'downloading', version: r.updateInfo.version, from: best.feed.name });
    await updater.downloadUpdate(); // дальше — событие update-downloaded
  } catch (e) {
    console.error('update', e && e.message);
    updSend({ state: 'error' });
  } finally { updBusy = false; }
}
function setupUpdater(base, key) {
  if (!app.isPackaged) return false;
  if (!updater) {
    updater = require('electron-updater').autoUpdater;
    updater.autoDownload = false;
    updater.autoInstallOnAppQuit = true;
    updater.disableDifferentialDownload = true;
    updater.allowDowngrade = false;
    updater.logger = null;
    updater.on('download-progress', (p) => updSend({ state: 'progress', pct: Math.round(p.percent) }));
    updater.on('update-downloaded', (i) => { updReady = i.version; updSend({ state: 'ready', version: i.version }); });
  }
  updFeeds = [];
  if (base && key) updFeeds.push({ name: 'server', cfg: { provider: 'generic', url: `${base}/update` }, headers: { 'x-zv-key': key } });
  updFeeds.push({ name: 'github', cfg: GITHUB_FEED, headers: null });
  setTimeout(checkUpdates, 5000);
  clearInterval(updTimer);
  updTimer = setInterval(checkUpdates, 2 * 3600e3);
  return true;
}
function installUpdate() {
  if (!updater || !updReady) return;
  quitting = true;
  try { if (hookRunning) hook.uIOhook.stop(); } catch { /* */ }
  saveCfgNow();
  updater.quitAndInstall(true, true); // тихая установка и перезапуск
}

// ---------- IPC ----------
const pendingDl = new Map();
let dlSeq = 0;
function wireIpc() {
  ipcMain.handle('cfg:get', () => cfg);
  ipcMain.handle('srv:install', (e, o) => installServer(o, (line) => { if (!e.sender.isDestroyed()) e.sender.send('srv:log', line); }));
  ipcMain.handle('cfg:set', (_e, patch) => { mergeCfg(patch); if (patch && 'lang' in patch && tray) createTray(); return true; });
  ipcMain.handle('app:version', () => app.getVersion());
  ipcMain.on('open:external', (_e, url) => { if (/^https?:\/\//i.test(String(url))) shell.openExternal(url); });
  ipcMain.on('win:show', showWin);
  ipcMain.on('win:attention', () => { if (win && !win.isFocused()) win.flashFrame(true); });
  ipcMain.on('win:unread', (_e, n) => {
    if (tray) tray.setToolTip(n ? `${T('Созвон')} — ${n}` : T('Созвон'));
  });
  ipcMain.on('clip:write', (_e, text) => clipboard.writeText(String(text)));
  // из буфера отдаём только код приглашения, остальное окну не нужно
  ipcMain.handle('clip:invite', () => (/ZVP?1\.[A-Za-z0-9_-]{20,}/.exec(clipboard.readText() || '') || [null])[0]);
  ipcMain.handle('screen:sources', async () => {
    const own = win ? win.getMediaSourceId() : '';
    const all = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: true });
    return all.filter((s) => s.id !== own && !s.thumbnail.isEmpty()).map((s) => ({
      id: s.id, name: s.name, screen: s.id.startsWith('screen:'),
      thumb: s.thumbnail.toDataURL(), icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : '',
    }));
  });
  ipcMain.handle('screen:self', () => (win && !win.isDestroyed() ? win.getMediaSourceId() : null));
  ipcMain.handle('screen:pick', (_e, p) => { screenPick = p && typeof p.id === 'string' ? { id: p.id, audio: !!p.audio } : null; return true; });
  ipcMain.handle('invite:take', () => { const c = pendingInvite; pendingInvite = null; return c; });
  ipcMain.handle('app:autostart', (_e, on) => {
    if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!on, args: ['--hidden'] });
    return app.getLoginItemSettings().openAtLogin;
  });
  ipcMain.handle('hk:set', (_e, b) => { binds = b || {}; held.clear(); updateHook(); return true; });
  ipcMain.handle('hk:bind', () => new Promise((resolve) => {
    if (bindResolve) bindResolve(null);
    bindResolve = resolve;
    updateHook();
    setTimeout(() => { if (bindResolve === resolve) { bindResolve = null; resolve(null); updateHook(); } }, 15000);
  }));
  ipcMain.on('hk:cancel', () => { if (bindResolve) { const r = bindResolve; bindResolve = null; r(null); updateHook(); } });
  ipcMain.handle('file:download', (_e, { url, name }) => {
    const id = ++dlSeq;
    pendingDl.set(url, { id, name: String(name || 'file') });
    win.webContents.downloadURL(url);
    return id;
  });
  ipcMain.on('file:show', (_e, p) => { if (p) shell.showItemInFolder(p); });
  ipcMain.on('file:open', (_e, p) => { if (p) shell.openPath(p); });

  ipcMain.handle('upd:config', (_e, d) => setupUpdater(d && d.base, d && d.key));
  ipcMain.handle('upd:check', () => { checkUpdates(); return true; });
  ipcMain.on('upd:install', installUpdate);

  ipcMain.handle('test:cfg', () => TEST);
  // нажатие «как пользователь»: полноэкранный режим разрешён только по настоящему жесту
  ipcMain.handle('test:gesture', (_e, sel) => TEST && win.webContents.executeJavaScript(`document.querySelector(${JSON.stringify(String(sel))})?.click()`, true));
  ipcMain.on('test:report', async (_e, data) => {
    if (TEST && TEST.out) await fsp.writeFile(TEST.out, JSON.stringify(data, null, 1));
    if (!TEST || !TEST.stay) { quitting = true; app.quit(); }
  });
  ipcMain.handle('test:shot', async (_e, file) => {
    if (!TEST) return false;
    const img = await win.webContents.capturePage();
    await fsp.writeFile(file, img.toPNG());
    if (ovl) await fsp.writeFile(file.replace(/\.png$/, '-ovl.png'), (await ovl.webContents.capturePage()).toPNG());
    return true;
  });
}

// ---------- ссылки-приглашения zvonok://join/ZV1.… ----------
const inviteFrom = (argv) => {
  for (const a of argv || []) {
    if (!/^zvonok:/i.test(String(a))) continue;
    const m = /ZVP?1\.[A-Za-z0-9_-]{20,}/.exec(String(a));
    if (m) return m[0];
  }
  return null;
};
let pendingInvite = TEST ? null : inviteFrom(process.argv);
let screenPick = null;

// ---------- запуск ----------
if (!app.requestSingleInstanceLock() && !TEST) {
  app.quit();
} else {
  if (!TEST) {
    if (app.isPackaged) app.setAsDefaultProtocolClient('zvonok');
    else app.setAsDefaultProtocolClient('zvonok', process.execPath, [path.resolve(__dirname)]);
  }
  app.on('second-instance', (_e, argv) => {
    showWin();
    const code = inviteFrom(argv);
    if (code) { pendingInvite = code; send('invite', code); }
  });
  app.whenReady().then(() => {
    loadCfg();
    const ses = session.defaultSession;

    // доверяем только сертификату своего сервера (отпечаток из кода приглашения);
    // то же правило — для сессии, через которую качаются обновления
    const verify = (req, cb) => {
      // любой из серверов в списке: отпечаток сертификата должен совпасть с тем, что в приглашении
      const all = [...(cfg.servers || []).map((e) => e.srv), cfg.server].filter(Boolean);
      const s = all.find((x) => x.fp && x.host === req.hostname);
      if (s) return cb(req.certificate.fingerprint === s.fp ? 0 : -2);
      cb(-3);
    };
    ses.setCertificateVerifyProc(verify);
    session.fromPartition('electron-updater', { cache: false }).setCertificateVerifyProc(verify);
    const allowed = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'speaker-selection', 'display-capture', 'fullscreen']);
    // трансляция экрана: источник выбирается в окне Созвона, сюда приходит готовый выбор
    ses.setDisplayMediaRequestHandler(async (_req, cb) => {
      const pick = screenPick; screenPick = null;
      try {
        if (!pick) return cb({});
        const all = await desktopCapturer.getSources({ types: ['screen', 'window'], thumbnailSize: { width: 0, height: 0 } });
        const src = all.find((s) => s.id === pick.id);
        if (!src) return cb({});
        cb(pick.audio ? { video: src, audio: 'loopback' } : { video: src });
      } catch { cb({}); }
    });
    ses.setPermissionRequestHandler((_wc, perm, cb, details) => {
      if (perm === 'media') return cb(!details.mediaTypes || details.mediaTypes.every((t) => t === 'audio' || t === 'video'));
      cb(allowed.has(perm));
    });
    ses.setPermissionCheckHandler((_wc, perm) => allowed.has(perm));
    // YouTube в «Смотреть вместе»: встроенный плеер требует адрес страницы, у приложения его нет
    ses.webRequest.onBeforeSendHeaders({ urls: ['https://*.youtube-nocookie.com/*', 'https://*.youtube.com/*', 'https://*.googlevideo.com/*', 'https://*.google.com/*', 'https://*.gstatic.com/*'] }, (d, cb) => {
      if (win && !win.isDestroyed() && d.webContentsId === win.webContents.id && !/google\.com|gstatic/.test(new URL(d.url).hostname)) d.requestHeaders.Referer = 'https://chernovone.github.io/';
      // окно входа: прикидываемся Firefox до конца — убираем подсказки Chromium
      if (lw && !lw.isDestroyed() && d.webContentsId === lw.webContents.id) for (const k of Object.keys(d.requestHeaders)) if (/^sec-ch-ua/i.test(k)) delete d.requestHeaders[k];
      cb({ requestHeaders: d.requestHeaders });
    });
    ses.on('will-download', (_e, item) => {
      const meta = pendingDl.get(item.getURL()) || { id: ++dlSeq, name: item.getFilename() };
      pendingDl.delete(item.getURL());
      item.setSaveDialogOptions({ title: T('Сохранить файл'), defaultPath: path.join(app.getPath('downloads'), meta.name) });
      item.on('updated', () => send('dl', { id: meta.id, name: meta.name, state: 'progress', got: item.getReceivedBytes(), total: item.getTotalBytes() }));
      item.once('done', (_ev, state) => send('dl', { id: meta.id, name: meta.name, state, path: item.getSavePath() }));
    });

    protocol.handle('app', async (req) => {
      const u = new URL(req.url);
      let p = decodeURIComponent(u.pathname);
      if (p === '/' || !p) p = '/index.html';
      const file = path.normalize(path.join(ROOT, p));
      if (!file.startsWith(ROOT + path.sep)) return new Response('forbidden', { status: 403 });
      try {
        const buf = await fsp.readFile(file);
        return new Response(buf, { headers: { 'content-type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream' } });
      } catch { return new Response('not found', { status: 404 }); }
    });

    Menu.setApplicationMenu(null);
    wireIpc();
    wireOverlay();
    wireYouTube();
    createWindow();
    if (!TEST) createTray();
  });
  app.on('before-quit', () => { quitting = true; saveBounds(); saveCfgNow(); if (hookRunning) try { hook.uIOhook.stop(); } catch { /* */ } });
  app.on('window-all-closed', () => app.quit());
}
