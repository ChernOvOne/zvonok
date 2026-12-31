'use strict';
// Rumpus — главный процесс Electron: окно, трей, доверие только сертификату своего сервера,
// глобальные клавиши (нажми-и-говори работает и в играх), загрузки, настройки.
const { app, BrowserWindow, ipcMain, session, shell, protocol, Menu, Tray, nativeImage, clipboard, desktopCapturer, powerMonitor, screen, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = fs.promises;

const TEST = process.env.ZV_TEST ? JSON.parse(process.env.ZV_TEST) : null;
// до 0.10 программа называлась «Созвон»: вход и настройки остаются в прежней папке, чтобы после смены имени никто не входил заново
const OLD_DATA = path.join(app.getPath('appData'), '\u0421\u043e\u0437\u0432\u043e\u043d'); // «Созвон»; кодами, чтобы имя папки не попало в переводы
if (process.env.ZV_USERDATA) app.setPath('userData', process.env.ZV_USERDATA);
else if (fs.existsSync(path.join(OLD_DATA, 'config.json'))) app.setPath('userData', OLD_DATA);
if (TEST && TEST.fakeMedia !== false) {
  app.commandLine.appendSwitch('use-fake-device-for-media-stream');
  app.commandLine.appendSwitch('use-fake-ui-for-media-stream');
  if (TEST.micFile) app.commandLine.appendSwitch('use-file-for-fake-audio-capture', TEST.micFile); // свой звук вместо писка: замер громкости
}
app.commandLine.appendSwitch('disable-features', 'HardwareMediaKeyHandling,CalculateNativeWinOcclusion');
app.setAppUserModelId(app.isPackaged ? 'ru.zvonok.app' : 'ru.zvonok.app.dev'); // запуск из исходников — отдельная программа: иначе Windows отдаёт её значок и имя «Electron» установленному Rumpus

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
.u{display:flex;align-items:center;gap:7px;padding:3px 10px 3px 3px;border-radius:99px;background:rgba(15,17,21,.5);opacity:.45;transition:opacity .12s,background .12s}
.a{position:relative;width:22px;height:22px;border-radius:50%;display:grid;place-items:center;font-size:10px;color:#111;filter:saturate(.5);transition:box-shadow .12s,filter .12s}
.u.s{opacity:1;background:rgba(15,17,21,.72)}
.u.s .a{filter:none;box-shadow:0 0 0 2px #46d17e,0 0 8px #46d17e}
.u.s .n{color:#8ff0b3}
.x{display:none;width:12px;height:12px;color:#ff6b61}
.u.m .x{display:block}
</style><body><div id="l"></div><script>
const MIC='<svg class="x" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M2 2l20 20M9 9v3a3 3 0 0 0 5.1 2.1M15 9.3V5a3 3 0 0 0-5.9-.8M19 10v2a7 7 0 0 1-.9 3.4M5 10v2a7 7 0 0 0 12 4.9M12 19v3"/></svg>';
function render(list, right){document.body.className=right?'r':'';const l=document.getElementById('l');l.innerHTML=list.map(u=>'<div class="u'+(u.s?' s':'')+(u.m?' m':'')+'"><span class="a"></span><span class="n"></span>'+MIC+'</div>').join('');
[...l.children].forEach((el,i)=>{const a=el.children[0];a.style.background=list[i].c;a.textContent=list[i].i;el.children[1].textContent=list[i].n;});}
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
const CHROME_UA = () => session.defaultSession.getUserAgent().replace(/\s*(Electron|zvonok|Созвон|Rumpus)\/\S+/gi, '');
async function ytSigned() {
  const c = await session.defaultSession.cookies.get({ domain: '.youtube.com' }).catch(() => []);
  return c.some((x) => x.name === 'LOGIN_INFO' || x.name === 'SAPISID');
}
// ---------- удалённое управление: этот компьютер управляется собеседником ----------
// Помощник на C# (через PowerShell) нажимает клавиши и двигает мышь; рамка на экране показывает, что идёт управление.
const RC_SCAN = {
  Escape: [1], Digit1: [2], Digit2: [3], Digit3: [4], Digit4: [5], Digit5: [6], Digit6: [7], Digit7: [8], Digit8: [9], Digit9: [10], Digit0: [11], Minus: [12], Equal: [13], Backspace: [14], Tab: [15],
  KeyQ: [16], KeyW: [17], KeyE: [18], KeyR: [19], KeyT: [20], KeyY: [21], KeyU: [22], KeyI: [23], KeyO: [24], KeyP: [25], BracketLeft: [26], BracketRight: [27], Enter: [28], ControlLeft: [29],
  KeyA: [30], KeyS: [31], KeyD: [32], KeyF: [33], KeyG: [34], KeyH: [35], KeyJ: [36], KeyK: [37], KeyL: [38], Semicolon: [39], Quote: [40], Backquote: [41], ShiftLeft: [42], Backslash: [43],
  KeyZ: [44], KeyX: [45], KeyC: [46], KeyV: [47], KeyB: [48], KeyN: [49], KeyM: [50], Comma: [51], Period: [52], Slash: [53], ShiftRight: [54], NumpadMultiply: [55], AltLeft: [56], Space: [57], CapsLock: [58],
  F1: [59], F2: [60], F3: [61], F4: [62], F5: [63], F6: [64], F7: [65], F8: [66], F9: [67], F10: [68], NumLock: [69], ScrollLock: [70],
  Numpad7: [71], Numpad8: [72], Numpad9: [73], NumpadSubtract: [74], Numpad4: [75], Numpad5: [76], Numpad6: [77], NumpadAdd: [78], Numpad1: [79], Numpad2: [80], Numpad3: [81], Numpad0: [82], NumpadDecimal: [83],
  IntlBackslash: [86], F11: [87], F12: [88],
  NumpadEnter: [28, 1], ControlRight: [29, 1], NumpadDivide: [53, 1], PrintScreen: [55, 1], AltRight: [56, 1], Home: [71, 1], ArrowUp: [72, 1], PageUp: [73, 1], ArrowLeft: [75, 1], ArrowRight: [77, 1],
  End: [79, 1], ArrowDown: [80, 1], PageDown: [81, 1], Insert: [82, 1], Delete: [83, 1], MetaLeft: [91, 1], MetaRight: [92, 1], ContextMenu: [93, 1],
};
const RC_VK = { Pause: 0x13, MediaPlayPause: 0xB3, MediaTrackNext: 0xB0, MediaTrackPrevious: 0xB1, AudioVolumeUp: 0xAF, AudioVolumeDown: 0xAE, AudioVolumeMute: 0xAD };
let rcTestLog = [];
let rcProc = null, rcRect = null, rcFrame = null, rcOn = false, rcDown = new Set(), rcEsc = [];
function rcHelper() {
  if (rcProc && !rcProc.killed) return rcProc;
  const src = fs.readFileSync(path.join(__dirname, 'rc-input.cs'), 'utf8');
  const ps = `$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; Add-Type -TypeDefinition @'\n${src}\n'@; [ZvIn]::Run()`;
  rcProc = require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  let buf = '';
  rcProc.stdout.on('data', (d) => {
    buf += d.toString();
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
      if (line === 'ESC' && rcOn) {
        const now = Date.now(); rcEsc = rcEsc.filter((t) => now - t < 1500); rcEsc.push(now);
        if (rcEsc.length >= 3) { rcEsc = []; send('rc:abort', {}); rcStop(); }
      }
    }
  });
  rcProc.stderr.on('data', (d) => console.warn('[rc]', d.toString().slice(0, 300)));
  rcProc.on('exit', () => { rcProc = null; });
  return rcProc;
}
const rcWrite = (s) => { try { rcHelper().stdin.write(s + '\n'); } catch { /* */ } };
function rcReleaseAll() {
  for (const k of rcDown) { const [t, ...a] = k.split(':'); if (t === 'K') rcWrite(`K ${a[0]} ${a[1]} 0`); else if (t === 'B') rcWrite(`B ${a[0]} 0`); else if (t === 'V') rcWrite(`V ${a[0]} 0`); }
  rcDown.clear();
}
function rcStop() {
  rcReleaseAll();
  rcOn = false; rcRect = null;
  if (rcFrame && !rcFrame.isDestroyed()) rcFrame.close();
  rcFrame = null;
}
function wireRemote() {
  ipcMain.handle('rc:start', async (_e, { sourceId, name }) => {
    let disp = screen.getPrimaryDisplay();
    try {
      const all = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } });
      const src = all.find((x) => x.id === sourceId);
      const d = src && screen.getAllDisplays().find((x) => String(x.id) === String(src.display_id));
      if (d) disp = d;
    } catch { /* */ }
    const r = screen.dipToScreenRect(null, disp.bounds);
    rcRect = `${Math.round(r.x)} ${Math.round(r.y)} ${Math.round(r.width)} ${Math.round(r.height)}`;
    if (!TEST) rcHelper();
    rcOn = true; rcEsc = [];
    // рамка: видно, что компьютером управляют, и как это прекратить
    if (rcFrame && !rcFrame.isDestroyed()) rcFrame.close();
    rcFrame = new BrowserWindow({ ...disp.bounds, frame: false, transparent: true, resizable: false, movable: false, focusable: false, skipTaskbar: true, alwaysOnTop: true, hasShadow: false, show: false,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false } });
    rcFrame.setBounds(disp.bounds); // при создании Windows урезает окно до панели задач
    rcFrame.setAlwaysOnTop(true, 'screen-saver');
    rcFrame.setIgnoreMouseEvents(true);
    const who = String(name || '').replace(/[<>&"]/g, '').slice(0, 40);
    rcFrame.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html><body style="margin:0;height:100vh;box-sizing:border-box;border:3px solid #ff5a4e;font:600 13px system-ui,sans-serif;overflow:hidden">
      <div style="position:absolute;top:0;left:50%;transform:translateX(-50%);background:#ff5a4e;color:#fff;padding:4px 14px;border-radius:0 0 10px 10px">${T('Компьютером управляет')} ${who} · ${T('трижды Esc — прекратить')}</div></body></html>`));
    rcFrame.once('ready-to-show', () => rcFrame?.showInactive());
    return true;
  });
  ipcMain.handle('rc:stop', () => { rcStop(); return true; });
  ipcMain.on('rc:input', (_e, m) => {
    if (!rcOn || !m || typeof m !== 'object') return;
    if (TEST) { rcTestLog.push(m.t); if (rcTestLog.length % 20 === 1) console.log('[rc-test]', rcTestLog.length, m.t, JSON.stringify(m)); return; } // в тестах настоящую мышь не трогаем
    const n = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(+v || 0)));
    switch (m.t) {
      case 'm': if (rcRect) rcWrite(`M ${Math.max(0, Math.min(1, +m.x || 0)).toFixed(5)} ${Math.max(0, Math.min(1, +m.y || 0)).toFixed(5)} ${rcRect}`); break;
      case 'r': rcWrite(`R ${n(m.x, -2000, 2000)} ${n(m.y, -2000, 2000)}`); break;
      case 'b': { const b = n(m.b, 0, 2); rcWrite(`B ${b} ${m.d ? 1 : 0}`); if (m.d) rcDown.add(`B:${b}`); else rcDown.delete(`B:${b}`); break; }
      case 'w': rcWrite(`W ${n(m.y, -1200, 1200)} 0`); if (m.x) rcWrite(`W ${n(m.x, -1200, 1200)} 1`); break;
      case 'k': {
        const sc = RC_SCAN[m.c];
        if (sc) { rcWrite(`K ${sc[0]} ${sc[1] ? 1 : 0} ${m.d ? 1 : 0}`); if (m.d) rcDown.add(`K:${sc[0]}:${sc[1] ? 1 : 0}`); else rcDown.delete(`K:${sc[0]}:${sc[1] ? 1 : 0}`); }
        else if (RC_VK[m.c]) { rcWrite(`V ${RC_VK[m.c]} ${m.d ? 1 : 0}`); if (m.d) rcDown.add(`V:${RC_VK[m.c]}`); else rcDown.delete(`V:${RC_VK[m.c]}`); }
        break;
      }
      case 'u': if (typeof m.s === 'string' && m.s.length <= 500) rcWrite(`U ${Buffer.from(m.s, 'utf8').toString('base64')}`); break;
      case 'up': rcReleaseAll(); break; // управляющий ушёл со страницы — отпустить всё зажатое
    }
  });
  app.on('before-quit', () => { rcStop(); try { rcProc?.kill(); } catch { /* */ } });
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
// оверлей виден, только когда Rumpus не на переднем плане: свёрнут, спрятан в трей или вы в игре
function ovlSync() {
  if (!ovl || ovl.webContents.isLoading()) return;
  const front = win && win.isVisible() && !win.isMinimized() && win.isFocused();
  if (front) { if (ovl.isVisible()) ovl.hide(); } else if (!ovl.isVisible()) ovl.showInactive();
}
// ---------- «Играет в …»: смотрим, не запущена ли известная игра ----------
// Сравниваем названия процессов со списком games.js и своими играми человека — что ещё открыто на компьютере, никуда не уходит.
const { GAMES, NAMES: GAME_NAMES } = require('./games.js');
let gameNow = '';
// свои игры: [{ exe, name }]; пустое название — «эту программу игрой не считать»
const myGames = () => Object.fromEntries((Array.isArray(cfg.games) ? cfg.games : []).filter((g) => g && typeof g.exe === 'string').map((g) => [g.exe.toLowerCase(), String(g.name || '').slice(0, 40)]));
function wireGames() {
  if (process.platform !== 'win32') return;
  const check = () => {
    if (process.env.ZV_FAKE_GAME != null) { const g = process.env.ZV_FAKE_GAME; if (g !== gameNow) { gameNow = g; send('game', g); } return; }
    require('child_process').execFile('tasklist', ['/fo', 'csv', '/nh'], { windowsHide: true, maxBuffer: 8 << 20 }, (err, out) => {
      if (err) return;
      let g = '';
      const mine = myGames();
      for (const line of String(out).split(/\r?\n/)) {
        const exe = line.slice(1, line.indexOf('"', 1)).toLowerCase();
        const n = mine[exe] ?? GAMES[exe];
        if (n && mine[exe]) { g = n; break; } // своя игра главнее
        g = g || n || '';
      }
      if (g !== gameNow) { gameNow = g; send('game', g); }
    });
  };
  setInterval(check, 15000);
  setTimeout(check, 3000);
  ipcMain.handle('game:now', () => gameNow);
  ipcMain.handle('game:names', () => GAME_NAMES);
  ipcMain.handle('game:check', () => { check(); return true; });
  // открытые окна — чтобы выбрать свою игру из списка, а не искать файл
  ipcMain.handle('game:running', () => new Promise((resolve) => {
    const ps = "[Console]::OutputEncoding=[Text.Encoding]::UTF8; @(Get-Process | Where-Object { $_.MainWindowTitle } | ForEach-Object { [pscustomobject]@{ e = $_.ProcessName; t = $_.MainWindowTitle } }) | ConvertTo-Json -Compress";
    require('child_process').execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true, timeout: 15000, encoding: 'utf8' }, (err, out) => {
      let l = []; try { l = JSON.parse(out); } catch { /* пусто */ }
      const skip = /^(applicationframehost|textinputhost|explorer|systemsettings|zvonok|созвон|rumpus|electron)$/i, seen = new Set();
      resolve([].concat(l || []).filter((x) => x?.e && !skip.test(x.e) && !seen.has(x.e.toLowerCase()) && seen.add(x.e.toLowerCase())).map((x) => ({ exe: `${x.e}.exe`.toLowerCase(), title: String(x.t || '').slice(0, 80), name: GAMES[`${x.e}.exe`.toLowerCase()] || '' })));
    });
  }));
}
// ---------- уведомление с кнопками: «Собрать в игру» ----------
const liveNtf = new Map();
function wireNotify() {
  ipcMain.handle('ntf:show', (_e, { id, title, body, actions }) => {
    if (!Notification.isSupported()) return false;
    liveNtf.get(id)?.close();
    const n = new Notification({ title: String(title).slice(0, 100), body: String(body || '').slice(0, 300), icon: ICON, silent: true, actions: (actions || []).slice(0, 4).map((t) => ({ type: 'button', text: String(t).slice(0, 40) })) });
    const act = (i) => { liveNtf.delete(id); send('ntf', { id, act: i }); };
    n.on('click', () => act(-1));
    n.on('action', (d, i) => act(typeof d?.actionIndex === 'number' ? d.actionIndex : i ?? 0));
    n.on('close', () => { if (liveNtf.get(id) === n) liveNtf.delete(id); });
    liveNtf.set(id, n); n.show();
    return true;
  });
  ipcMain.on('ntf:close', (_e, id) => { liveNtf.get(id)?.close(); liveNtf.delete(id); });
}

// ---------- рисование на трансляции: зрители обводят место, ведущий видит это прямо поверх экрана ----------
// Прозрачное окно на весь показанный монитор, мышь проходит сквозь него. Живёт, пока видны штрихи.
let dw = null, dwKey = '', dwT = null;
const DRAW_HTML = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden;background:transparent}canvas{width:100vw;height:100vh;display:block}</style><canvas id="c"></canvas><script>${fs.readFileSync(path.join(ROOT, 'js', 'ink.js'), 'utf8').replace(/^export /gm, "")}
const ink = createInk(document.getElementById('c'));</script>`;
// где на экране показанное окно, спрашиваем у Windows маленьким помощником; он живёт, пока видны штрихи
const WR_CS = `using System; using System.Runtime.InteropServices;
public static class ZvWr {
  [StructLayout(LayoutKind.Sequential)] public struct R { public int l, t, r, b; }
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr h, int a, out R r, int s);
  [DllImport("user32.dll")] static extern bool IsIconic(IntPtr h);
  public static void Run() { string s; while ((s = Console.In.ReadLine()) != null) { R r; IntPtr h = (IntPtr)long.Parse(s); Console.Out.WriteLine(IsIconic(h) || DwmGetWindowAttribute(h, 9, out r, 16) != 0 ? "-" : r.l + " " + r.t + " " + (r.r - r.l) + " " + (r.b - r.t)); Console.Out.Flush(); } }
}`;
let wr = null, wrQ = [], wrT = null;
function winRect(hwnd) {
  if (!wr) {
    const ps = `$ProgressPreference='SilentlyContinue'; Add-Type -TypeDefinition @'\n${WR_CS}\n'@; [ZvWr]::Run()`;
    const p = wr = require('child_process').spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', Buffer.from(ps, 'utf16le').toString('base64')], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    let buf = '';
    p.stdout.on('data', (d) => {
      buf += d; let i;
      while ((i = buf.indexOf('\n')) >= 0) { const v = buf.slice(0, i).trim().split(' ').map(Number); buf = buf.slice(i + 1); wrQ.shift()?.(v.length === 4 && v[2] > 0 ? screen.screenToDipRect(null, { x: v[0], y: v[1], width: v[2], height: v[3] }) : null); }
    });
    p.stdin.on('error', () => {});
    const end = () => { if (wr !== p) return; wr = null; for (const f of wrQ.splice(0)) f(null); };
    p.on('error', end); p.on('exit', end);
  }
  return new Promise((r) => { wrQ.push(r); try { wr.stdin.write(hwnd + '\n'); } catch { /* помощник закрылся */ } });
}
let dwP = null;
async function drawWin(sourceId) {
  const hwnd = +(/^window:(\d+)/.exec(sourceId) || [])[1] || 0; let b;
  if (hwnd) b = await winRect(hwnd);
  else {
    const all = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }).catch(() => []), src = all.find((x) => x.id === sourceId);
    const d = ((src && screen.getAllDisplays().find((x) => String(x.id) === String(src.display_id))) || screen.getPrimaryDisplay()).bounds;
    b = { ...d, height: d.height - 1 }; // ровно во весь монитор Windows принял бы за полноэкранную программу
  }
  if (!b || dwKey !== sourceId) return null;
  const w = dw = new BrowserWindow({ ...b, frame: false, transparent: true, resizable: false, movable: false, focusable: false, skipTaskbar: true, show: false, hasShadow: false, enableLargerThanScreen: true,
    webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false } });
  w.setBounds(b); // при создании Windows урезает окно до панели задач
  w.setAlwaysOnTop(true, 'screen-saver'); w.setIgnoreMouseEvents(true); w.setContentProtection(true); // в саму трансляцию не попадает, иначе зрители видели бы рисунок дважды
  await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(DRAW_HTML));
  if (w.isDestroyed()) return null;
  w.showInactive();
  if (hwnd) {
    const follow = async () => { const r = await winRect(hwnd); if (w.isDestroyed()) return; if (!r) w.hide(); else { const o = w.getBounds(); if (o.x !== r.x || o.y !== r.y || o.width !== r.width || o.height !== r.height) w.setBounds(r); if (!w.isVisible()) w.showInactive(); } wrT = setTimeout(follow, 300); };
    wrT = setTimeout(follow, 300);
  }
  return w;
}
async function drawOn(sourceId, m) {
  if (dwKey !== sourceId) { drawOff(); dwKey = sourceId; dwP = drawWin(sourceId).catch(() => null); }
  clearTimeout(dwT); dwT = setTimeout(drawOff, 12000);
  const w = await dwP; // штрихи, пришедшие до открытия окна, дождутся его по порядку
  if (w && !w.isDestroyed()) w.webContents.executeJavaScript(`ink.add(${JSON.stringify(m)})`).catch(() => {});
}
function drawOff() {
  clearTimeout(dwT); clearTimeout(wrT); if (dw && !dw.isDestroyed()) dw.destroy(); dw = null; dwKey = ''; dwP = null;
  if (wr) { try { wr.stdin.end(); } catch { /* */ } }
}
function wireDraw() {
  ipcMain.on('draw:add', (_e, { source, m }) => {
    if (!m || typeof m !== 'object' || !/^(screen|window):\d+/.test(source)) return;
    const p = (Array.isArray(m.p) ? m.p : []).slice(0, 400).map((v) => Math.max(0, Math.min(1, +v || 0)));
    drawOn(String(source), { u: String(m.u || '').slice(0, 40), k: String(m.k || '').slice(0, 40), n: String(m.n || '').slice(0, 32), c: /^#[0-9a-f]{6}$/i.test(m.c) ? m.c : '#ff5a4e', p, x: m.x ? 1 : 0 });
  });
  ipcMain.on('draw:off', drawOff);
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
      ovl.once('ready-to-show', () => ovlSync());
    }
    placeOverlay();
    ovlSync();
  });
  ipcMain.on('ovl:data', (_e, list) => {
    if (!ovl || ovl.webContents.isLoading()) return;
    ovl.webContents.executeJavaScript(`render(${JSON.stringify(Array.isArray(list) ? list.slice(0, 15) : [])}, ${ovlCorner.includes('r')})`).catch(() => {});
  });
  ipcMain.handle('idle:get', () => powerMonitor.getSystemIdleTime());
}
let tray = null;
let inCall = false; // идёт голос — окно не прячем в трей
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
// Свежий VPS первые минуты загружается и обновляется сам. Если дело не в пароле — подождать и повторить, а не заставлять человека.
async function installServer(o, onLine) {
  let r = null;
  for (let i = 0; i < 3; i++) {
    if (i) { onLine(r.net ? 'Сервер пока не отвечает, пробую ещё раз через 15 секунд…' : 'Не вышло, пробую ещё раз через 15 секунд…'); await new Promise((f) => setTimeout(f, 15000)); }
    r = await installOnce(o, onLine);
    if (r.ok || r.stop) break;
  }
  return r;
}
function installOnce({ host, user, password, port = 22 }, onLine) {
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
    const timer = setTimeout(() => finish({ ok: false, stop: true, error: 'Установка идёт слишком долго (больше 20 минут). Проверьте сервер' }), 20 * 60e3);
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
      finish({ ok: false, error: msg, stop: /authentication|ENOTFOUND/i.test(e.message), net: true });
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
// цвет окна и кнопок Windows — из выбранной темы; запоминаем, чтобы при запуске окно сразу было нужного цвета
const themeOf = (t) => ({ color: /^#[0-9a-f]{3,8}$/i.test(t?.color) ? t.color : '#0b0c0f', symbol: /^#[0-9a-f]{3,8}$/i.test(t?.symbol) ? t.symbol : '#b9bec9', height: Math.min(80, Math.max(28, Math.round(+t?.height) || 48)), light: !!t?.light });
function setTheme(t) {
  cfg.theme = themeOf(t); saveCfgSoon();
  if (!win) return;
  win.setBackgroundColor(cfg.theme.color);
  try { win.setTitleBarOverlay({ color: '#00000000', symbolColor: cfg.theme.symbol, height: cfg.theme.height }); } catch { /* не Windows */ }
}
function createWindow() {
  const look = themeOf(cfg.theme);
  const b = TEST && TEST.size ? { w: TEST.size[0], h: TEST.size[1] } : cfg.window || {}; // в тестах — заданный размер окна
  win = new BrowserWindow({
    width: b.w || 1280, height: b.h || 820, x: b.x ?? TEST?.pos?.[0], y: b.y ?? TEST?.pos?.[1],
    minWidth: 260, minHeight: 180, // совсем маленькое окно показывает только людей и кнопки
    backgroundColor: look.color, show: false, title: 'Rumpus', icon: ICON,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: look.symbol, height: look.height },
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
    // во время звонка крестик сворачивает окно в панель задач, а не прячет в трей — звонок всегда на виду
    if (!quitting && !TEST && (cfg.app || {}).tray !== false) { e.preventDefault(); if (inCall) win.minimize(); else win.hide(); }
  });
  win.on('resize', () => saveBoundsSoon());
  win.on('move', () => saveBoundsSoon());
  win.on('focus', () => { win.flashFrame(false); ovlSync(); });
  for (const ev of ['blur', 'minimize', 'restore', 'hide', 'show']) win.on(ev, () => setTimeout(ovlSync, 50));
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
  tray.setToolTip(T('Rumpus'));
  const menu = Menu.buildFromTemplate([
    { label: T('Открыть Rumpus'), click: showWin },
    { label: T('Микрофон вкл/выкл'), click: () => send('hk', { action: 'mute', down: true, toggle: true }) },
    { label: T('Тише всех'), click: () => send('hk', { action: 'quiet', down: true, toggle: true }) },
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
  ipcMain.on('win:theme', (_e, t) => setTheme(t));
  ipcMain.on('win:incall', (_e, on) => { inCall = !!on; });
  ipcMain.on('win:unread', (_e, n) => {
    if (tray) tray.setToolTip(n ? `${T('Rumpus')} — ${n}` : T('Rumpus'));
  });
  ipcMain.on('clip:write', (_e, text) => clipboard.writeText(String(text)));
  // из буфера отдаём только код приглашения, остальное окну не нужно
  ipcMain.handle('clip:invite', () => (/ZVP?1\.[A-Za-z0-9_-]{20,}/.exec(clipboard.readText() || '') || [null])[0]);
  ipcMain.handle('screen:sources', async (_e, type) => {
    const own = win ? win.getMediaSourceId() : '';
    const all = await desktopCapturer.getSources({ types: type === 'screen' || type === 'window' ? [type] : ['screen', 'window'], thumbnailSize: { width: 320, height: 180 }, fetchWindowIcons: type !== 'screen' });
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

// ---------- ссылки-приглашения rumpus://join/ZV1.… (и прежние zvonok://) ----------
const inviteFrom = (argv) => {
  for (const a of argv || []) {
    if (!/^(rumpus|zvonok):/i.test(String(a))) continue;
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
    for (const p of ['rumpus', 'zvonok']) {
      if (app.isPackaged) app.setAsDefaultProtocolClient(p);
      else app.setAsDefaultProtocolClient(p, process.execPath, [path.resolve(__dirname)]);
    }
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
      const own = all.flatMap((x) => [x.fp && x.host === req.hostname && x.fp, x.spare?.f && x.spare.h === req.hostname && x.spare.f]).filter(Boolean); // и адрес запасного сервера
      if (own.length) return cb(own.includes(req.certificate.fingerprint) ? 0 : -2);
      cb(-3);
    };
    ses.setCertificateVerifyProc(verify);
    session.fromPartition('electron-updater', { cache: false }).setCertificateVerifyProc(verify);
    const allowed = new Set(['media', 'notifications', 'clipboard-sanitized-write', 'speaker-selection', 'display-capture', 'fullscreen']);
    // трансляция экрана: источник выбирается в окне Rumpus, сюда приходит готовый выбор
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
    wireGames();
    wireNotify();
    wireDraw();
    wireYouTube();
    wireRemote();
    createWindow();
    if (!TEST) createTray();
  });
  app.on('before-quit', () => { quitting = true; saveBounds(); saveCfgNow(); if (hookRunning) try { hook.uIOhook.stop(); } catch { /* */ } });
  app.on('window-all-closed', () => app.quit());
}
