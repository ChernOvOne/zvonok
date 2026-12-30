'use strict';
// Мост между окном и главным процессом: только нужные приложению вызовы.
const { contextBridge, ipcRenderer } = require('electron');

const on = (ch, cb) => {
  const f = (_e, d) => cb(d);
  ipcRenderer.on(ch, f);
  return () => ipcRenderer.removeListener(ch, f);
};

contextBridge.exposeInMainWorld('zv', {
  cfgGet: () => ipcRenderer.invoke('cfg:get'),
  cfgSet: (patch) => ipcRenderer.invoke('cfg:set', patch),
  version: () => ipcRenderer.invoke('app:version'),
  openExternal: (url) => ipcRenderer.send('open:external', url),
  copy: (text) => ipcRenderer.send('clip:write', text),
  clipInvite: () => ipcRenderer.invoke('clip:invite'),
  takeInvite: () => ipcRenderer.invoke('invite:take'),
  installServer: async (opts, onLog) => {
    const off = on('srv:log', onLog);
    try { return await ipcRenderer.invoke('srv:install', opts); } finally { off(); }
  },
  onInvite: (cb) => on('invite', cb),
  screen: {
    sources: (type) => ipcRenderer.invoke('screen:sources', type),
    pick: (id, audio) => ipcRenderer.invoke('screen:pick', { id, audio }),
    self: () => ipcRenderer.invoke('screen:self'),
  },
  download: (url, name) => ipcRenderer.invoke('file:download', { url, name }),
  showFile: (p) => ipcRenderer.send('file:show', p),
  openFile: (p) => ipcRenderer.send('file:open', p),
  onDownload: (cb) => on('dl', cb),
  attention: () => ipcRenderer.send('win:attention'),
  idle: () => ipcRenderer.invoke('idle:get'),
  rc: {
    start: (sourceId, name) => ipcRenderer.invoke('rc:start', { sourceId, name }),
    stop: () => ipcRenderer.invoke('rc:stop'),
    input: (m) => ipcRenderer.send('rc:input', m),
    onAbort: (cb) => on('rc:abort', cb),
  },
  yt: { status: () => ipcRenderer.invoke('yt:status'), login: () => ipcRenderer.invoke('yt:login'), logout: () => ipcRenderer.invoke('yt:logout') },
  game: { now: () => ipcRenderer.invoke('game:now'), onChange: (cb) => on('game', cb), names: () => ipcRenderer.invoke('game:names'), running: () => ipcRenderer.invoke('game:running'), check: () => ipcRenderer.invoke('game:check') },
  // уведомление с кнопками: { id, title, body, actions }; ответ приходит в onNotify как { id, act } (−1 — нажали на само уведомление)
  notify: (d) => ipcRenderer.invoke('ntf:show', d),
  notifyClose: (id) => ipcRenderer.send('ntf:close', id),
  onNotify: (cb) => on('ntf', cb),
  draw: { add: (source, m) => ipcRenderer.send('draw:add', { source, m }), off: () => ipcRenderer.send('draw:off') },
  overlay: {
    set: (on, corner) => ipcRenderer.send('ovl:set', { on, corner }),
    data: (list) => ipcRenderer.send('ovl:data', list),
  },
  showWindow: () => ipcRenderer.send('win:show'),
  setUnread: (n) => ipcRenderer.send('win:unread', n),
  theme: (t) => ipcRenderer.send('win:theme', t),
  setInCall: (on) => ipcRenderer.send('win:incall', !!on),
  setAutostart: (v) => ipcRenderer.invoke('app:autostart', v),
  hotkeys: {
    set: (b) => ipcRenderer.invoke('hk:set', b),
    bind: () => ipcRenderer.invoke('hk:bind'),
    cancel: () => ipcRenderer.send('hk:cancel'),
  },
  onHotkey: (cb) => on('hk', cb),
  updates: {
    config: (base, key) => ipcRenderer.invoke('upd:config', { base, key }),
    check: () => ipcRenderer.invoke('upd:check'),
    install: () => ipcRenderer.send('upd:install'),
  },
  onUpdate: (cb) => on('upd', cb),
  test: {
    cfg: () => ipcRenderer.invoke('test:cfg'),
    report: (d) => ipcRenderer.send('test:report', d),
    shot: (file) => ipcRenderer.invoke('test:shot', file),
    gesture: (sel) => ipcRenderer.invoke('test:gesture', sel),
  },
});
