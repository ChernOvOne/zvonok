// Проверка переподключения (renderer/js/net.js): зависшее подключение, внезапно замолчавшая сеть, смена сети.
// Сеть, которая «глотает» ответы (так бывает с VPN), изображает сервер, который принимает соединение и молчит.
// node tools/net-test.mjs
import http from 'node:http';
import { createRequire } from 'node:module';
import { Net } from '../renderer/js/net.js';
const { WebSocketServer } = createRequire(new URL('../server/server.js', import.meta.url))('ws');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function stand() {
  const s = { hang: false, mute: false, tries: 0, hellos: 0, socks: new Set() };
  const srv = http.createServer();
  const wss = new WebSocketServer({ noServer: true });
  srv.on('upgrade', (req, sock, head) => {
    s.tries++; s.path = req.url; s.socks.add(sock); sock.on('error', () => {});
    if (s.hang) return; // запрос дошёл, ответа нет
    wss.handleUpgrade(req, sock, head, (ws) => {
      const deaf = () => s.mute === true || ws.dead;
      ws.on('message', (raw) => {
        if (deaf()) return;
        const m = JSON.parse(raw);
        if (m.t === 'hello') { s.hellos++; ws.send('{"t":"welcome"}'); }
        if (m.t === 'ping') ws.send('{"t":"pong"}');
      });
      s.last = ws;
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  s.port = srv.address().port; s.path = null;
  s.net = new Net();
  s.log = []; s.net.on('status', (st) => s.log.push(st));
  s.go = () => s.net.connect({ host: '127.0.0.1', port: s.port, tls: false }, () => ({ id: 'x' }));
  s.until = async (st, ms) => { const t = Date.now(); while (Date.now() - t < ms) { if (s.net.state === st) return (Date.now() - t) / 1000; await sleep(25); } return null; };
  s.end = () => { s.net.close(true); for (const k of s.socks) k.destroy(); srv.close(); };
  return s;
}

const T = {
  'подключение зависло, сеть вернулась: само подключается за 20 с': async (s) => {
    s.hang = true; s.go(); await sleep(3000); s.hang = false;
    const t = await s.until('online', 20e3); return [t !== null, t];
  },
  'подключение зависло, пришло событие о смене сети: сразу': async (s) => {
    s.hang = true; s.go(); await sleep(2000); s.hang = false;
    s.net.check?.(); const t = await s.until('online', 3000); return [t !== null, t];
  },
  'связь была и оборвалась молча, событие о смене сети: до 7 с': async (s) => {
    s.go(); await s.until('online', 3000); s.last.dead = true;
    s.net.check?.(); const n = s.hellos; const a = Date.now();
    while (s.hellos === n && Date.now() - a < 7000) await sleep(25);
    return [s.hellos > n && await s.until('online', 1000) !== null, (Date.now() - a) / 1000];
  },
  'связь оборвалась молча, никто не подсказал: до 40 с': async (s) => {
    s.go(); await s.until('online', 3000); s.last.dead = true; const n = s.hellos; const a = Date.now();
    while (s.hellos === n && Date.now() - a < 40e3) await sleep(50);
    return [s.hellos > n, (Date.now() - a) / 1000];
  },
  'здоровую связь проверки не рвут': async (s) => {
    s.go(); await s.until('online', 3000);
    for (let i = 0; i < 8; i++) { s.net.check?.(); await sleep(i % 2 ? 100 : 5500); }
    await sleep(12e3); return [s.tries === 1 && s.net.state === 'online', s.tries];
  },
  'зависшее подключение, ожив позже, не становится вторым устройством': async (s) => {
    s.hang = true; s.go(); await sleep(1500); s.hang = false; s.net.check?.();
    await s.until('online', 5000); await sleep(3000); return [s.hellos === 1 && s.net.state === 'online', s.hellos];
  },
  'неверный код: проверка сети не подключает заново': async (s) => {
    s.go(); await s.until('online', 3000); s.last.close(4003, 'bad'); await s.until('badpass', 2000);
    const n = s.tries; s.net.check?.(); await sleep(1500); return [s.tries === n && s.net.state === 'badpass', s.net.state];
  },
  'после «выйти» проверка сети не подключает': async (s) => {
    s.go(); await s.until('online', 3000); s.net.close(); const n = s.tries; s.net.check?.(); await sleep(1500); return [s.tries === n, s.tries];
  },
  'сервер лежит: совет один раз и не сразу': async (s) => {
    let stuck = 0; s.net.on('stuck', () => stuck++); s.net.connect({ host: '127.0.0.1', port: 1, tls: false }, () => ({}));
    await sleep(10e3); const early = stuck; await sleep(25e3); return [early === 0 && stuck === 1, `${early} → ${stuck}`];
  },
  'основной молчит: через запасной за 4 с, и дальше тоже': async (s) => {
    const dead = await stand(); dead.hang = true; const sp = { h: '127.0.0.1', p: s.port, tls: false, f: '', id: 'abcdefghijkl' };
    s.net.connect({ host: '127.0.0.1', port: dead.port, tls: false, spare: sp }, () => ({ id: 'x' })); const t = await s.until('online', 5000);
    const r = [t !== null && t < 4 && s.path === '/s/abcdefghijkl/ws' && s.net.base.endsWith('/s/abcdefghijkl'), `${t} ${s.path}`]; dead.end(); return r;
  },
  'основной отказал: запасной сразу; ожил — после обрыва назад': async (s) => {
    const main = await stand(); const sp = { h: '127.0.0.1', p: main.port, tls: false, f: '', id: 'abcdefghijkl' };
    s.net.connect({ host: '127.0.0.1', port: 1, tls: false, spare: sp }, () => ({ id: 'x' })); const t = await s.until('online', 3000), via = main.path;
    s.net.server.port = s.port; main.last.close(); await sleep(200); const t2 = await s.until('online', 3000); const r = [t !== null && via === '/s/abcdefghijkl/ws' && t2 !== null && s.path === '/ws' && s.net.way === 0 && main.hellos === 1, `${t} ${via} → ${t2} ${s.path}`]; main.end(); return r;
  },
  'основной здоров: запасной не трогаем': async (s) => {
    const sp = await stand(); s.net.connect({ host: '127.0.0.1', port: s.port, tls: false, spare: { h: '127.0.0.1', p: sp.port, tls: false, f: '', id: 'abcdefghijkl' } }, () => ({ id: 'x' }));
    await s.until('online', 3000); await sleep(4000); const r = [sp.tries === 0 && s.hellos === 1, `${sp.tries} ${s.hellos}`]; sp.end(); return r;
  },
};
let bad = 0;
await Promise.all(Object.entries(T).map(async ([name, fn]) => {
  const s = await stand(); let r;
  try { r = await fn(s); } catch (e) { r = [false, e.message]; }
  s.end(); if (!r[0]) bad++;
  console.log(r[0] ? 'ok  ' : 'НЕТ ', name, '·', r[1]);
}));
console.log(bad ? `не прошло: ${bad}` : 'все прошли');
process.exit(bad ? 1 : 0);
