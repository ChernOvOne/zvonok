// Мелкие помощники: код приглашения, экранирование, форматирование текста, дат и размеров.

export function parseInvite(raw) {
  const txt = String(raw || '').trim().replace(/\s+/g, '');
  if (!txt) throw new Error('Вставьте ссылку-приглашение');
  const m = /ZV1\.[A-Za-z0-9_-]+/.exec(txt);
  if (!m) throw new Error('Это не приглашение в Созвон. Скопируйте ссылку целиком');
  let b = m[0].slice(4).replace(/-/g, '+').replace(/_/g, '/');
  while (b.length % 4) b += '=';
  let j;
  try {
    const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    j = JSON.parse(new TextDecoder().decode(bytes));
  } catch { throw new Error('Ссылка повреждена. Скопируйте её ещё раз целиком'); }
  if (!j || typeof j.h !== 'string' || !/^[A-Za-z0-9.:-]+$/.test(j.h) || typeof j.k !== 'string') throw new Error('Код повреждён');
  const srv = { host: j.h, port: Number(j.p) || 443, fp: typeof j.f === 'string' ? j.f : '', key: j.k, tls: j.s !== 0, owner: typeof j.a === 'string' ? j.a : '' };
  const r = j.b; if (r && /^[A-Za-z0-9.-]{1,120}$/.test(r.h) && /^[A-Za-z0-9_-]{12}$/.test(r.i) && r.p > 0 && r.p < 65536) srv.spare = { h: r.h, p: +r.p, tls: r.s !== 0, f: typeof r.f === 'string' ? r.f : '', id: r.i };
  srv.code = makeInvite(srv); // в code ключа владельца нет: эту ссылку показываем и копируем друзьям
  return srv;
}
const b64u = (str) => btoa(String.fromCharCode(...new TextEncoder().encode(str))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const unb64u = (s) => { let b = s.replace(/-/g, '+').replace(/_/g, '/'); while (b.length % 4) b += '='; return new TextDecoder().decode(Uint8Array.from(atob(b), (c) => c.charCodeAt(0))); };
// код приглашения без ключа владельца — его можно отдавать друзьям
export function makeInvite(srv, withOwner) {
  const j = { h: srv.host, p: srv.port, f: srv.fp, k: srv.key };
  if (srv.tls === false) j.s = 0;
  if (srv.spare) j.b = { h: srv.spare.h, p: srv.spare.p, f: srv.spare.f, i: srv.spare.id, ...(srv.spare.tls === false ? { s: 0 } : {}) }; // запасной сервер: войти можно, даже если основной лежит
  if (withOwner && srv.owner) j.a = srv.owner;
  return 'ZV1.' + b64u(JSON.stringify(j));
}
export const sameServer = (a, b) => !!a && !!b && a.host === b.host && Number(a.port) === Number(b.port);
// код профиля: перенос ника, серверов и прав на другое устройство или после переустановки
export function makeProfileCode(profile, servers) {
  return 'ZVP1.' + b64u(JSON.stringify({ id: profile.id, n: profile.name, c: profile.color,
    s: servers.map((e) => ({ n: e.name || '', c: makeInvite(e.srv, true), x: e.secret })) }));
}
export function parseProfileCode(raw) {
  const m = /ZVP1\.[A-Za-z0-9_-]+/.exec(String(raw || '').replace(/\s+/g, ''));
  if (!m) return null;
  let j;
  try { j = JSON.parse(unb64u(m[0].slice(5))); } catch { throw new Error('Код профиля повреждён. Скопируйте его целиком'); }
  if (!j || typeof j.id !== 'string' || !Array.isArray(j.s)) throw new Error('Код профиля повреждён');
  return { profile: { id: j.id, name: String(j.n || 'Без имени').slice(0, 32), color: j.c }, servers: j.s.map((x) => ({ name: x.n || '', srv: parseInvite(x.c), secret: x.x })) };
}

export const inviteLink = (code) => `https://chernovone.github.io/zvonok/#${code}`;

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// разметка как в Telegram: **жирный**, _курсив_, __подчёркнутый__, ~~зачёркнутый~~, ||спойлер||, `код`, > цитата
// at — упоминания, которые нашёл сервер: [{ id, n }]; me — свой номер, чтобы выделить обращение к себе
function inline(s, at, me) {
  const codes = [];
  let out = esc(s).replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0001${codes.length - 1}\u0001`; });
  out = out.replace(/(^|[\s(])(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, (_, p, u) => { codes.push(`\u0002${u}`); return `${p}\u0001${codes.length - 1}\u0001`; });
  if (at?.length) {
    const ns = [...at].sort((a, b) => b.n.length - a.n.length), re = new RegExp(`(^|[^\\p{L}\\p{N}_])@(${ns.map((x) => esc(x.n).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})(?![\\p{L}\\p{N}_])`, 'gu');
    out = out.replace(re, (all, p, n) => { const x = ns.filter((y) => esc(y.n) === n), hit = x.some((y) => y.id === '*' || y.id === me); if (!x.length) return all; codes.push(`\u0003<span class="at-n${hit ? ' me' : ''}"${x[0].id === '*' ? '' : ` data-who="${esc(x[0].id)}"`} data-nt>@${n}</span>`); return `${p}\u0001${codes.length - 1}\u0001`; });
  }
  out = out.replace(/\|\|([^|\n](?:[^\n]*?[^|\n])?)\|\|/g, '<span class="spoiler" tabindex="0" title="Спойлер — нажмите, чтобы показать"><span class="sp-in">$1</span></span>');
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  out = out.replace(/__([^_\n]+)__/g, '<u>$1</u>');
  out = out.replace(/~~([^~\n]+)~~/g, '<s>$1</s>');
  out = out.replace(/(^|[\s(>"«])_([^_\n]+)_(?=$|[\s).,!?:;<"»])/g, '$1<i>$2</i>');
  return out.replace(/\u0001(\d+)\u0001/g, (_, i) => {
    const c = codes[+i];
    if (c[0] === '\u0003') return c.slice(1);
    return c[0] === '\u0002' ? `<a href="${c.slice(1)}" data-ext>${c.slice(1)}</a>` : `<code>${c}</code>`;
  });
}
function blocks(p, at, me) {
  const out = []; let quote = [], text = [];
  const flushT = () => { if (text.length) { out.push(inline(text.join('\n'), at, me)); text = []; } };
  const flushQ = () => { if (quote.length) { out.push(`<blockquote>${inline(quote.join('\n'), at, me)}</blockquote>`); quote = []; } };
  for (const line of p.split('\n')) {
    const m = /^>\s?(.*)$/.exec(line);
    if (m) { flushT(); quote.push(m[1]); } else { flushQ(); text.push(line); }
  }
  flushT(); flushQ();
  return out.join('');
}
export function fmt(text, at, me) {
  const parts = String(text || '').split('```');
  return parts.map((p, i) => (i % 2 ? `<pre><code>${esc(p.replace(/^[\w-]*\n/, ''))}</code></pre>` : blocks(p, at, me))).join('');
}
/** Текст без разметки — для цитат и уведомлений. */
export const plain = (t) => String(t || '').replace(/\|\|[^|]*\|\|/g, '▒▒▒').replace(/\*\*|__|~~|`/g, '').replace(/^>\s?/gm, '');
export function fmtSeen(ts) {
  if (!ts) return 'не в сети';
  const d = Date.now() - ts;
  if (d < 60e3) return 'был(а) в сети только что';
  if (d < 3600e3) return `был(а) в сети ${Math.round(d / 60e3)} мин назад`;
  const t = new Date(ts).toLocaleTimeString(LOC(), { hour: '2-digit', minute: '2-digit' });
  if (dayKey(ts) === dayKey(Date.now())) return `был(а) в сети сегодня в ${t}`;
  if (dayKey(ts) === dayKey(Date.now() - 864e5)) return `был(а) в сети вчера в ${t}`;
  return `был(а) в сети ${new Date(ts).toLocaleDateString(LOC(), { day: 'numeric', month: 'long' })}`;
}

export const initials = (name) => {
  const w = String(name || '?').trim().split(/\s+/).filter(Boolean);
  return ((w[0]?.[0] || '?') + (w[1]?.[0] || '')).toUpperCase();
};

export function fmtSize(n) {
  if (n < 1024) return `${n} Б`;
  if (n < 1048576) return `${(n / 1024).toFixed(n < 10240 ? 1 : 0).replace('.', ',')} КБ`;
  if (n < 1073741824) return `${(n / 1048576).toFixed(1).replace('.', ',')} МБ`;
  return `${(n / 1073741824).toFixed(2).replace('.', ',')} ГБ`;
}

const MONTHS = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
export const fmtTime = (ts) => new Date(ts).toLocaleTimeString(LOC(), { hour: '2-digit', minute: '2-digit' });
export function dayKey(ts) { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; }
export function fmtDay(ts) {
  const d = new Date(ts); const now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (dayKey(ts) === dayKey(now)) return 'Сегодня';
  if (dayKey(ts) === dayKey(y)) return 'Вчера';
  if (LOC() !== 'ru-RU') return d.toLocaleDateString(LOC(), { day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) });
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : ''}`;
}

const LOC = () => globalThis.ZV_LANG?.locale || 'ru-RU';
export function plural(n, one, few, many) {
  if (globalThis.ZV_LANG) return globalThis.ZV_LANG.plural(n, one, few, many);
  const a = Math.abs(n) % 100, b = a % 10;
  if (a > 10 && a < 20) return many;
  if (b > 1 && b < 5) return few;
  if (b === 1) return one;
  return many;
}

export const uid = () => {
  const b = crypto.getRandomValues(new Uint8Array(12));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

export const COLORS = ['#46d17e', '#f0893b', '#6fb6ff', '#c8a2ff', '#ffd166', '#ff8fab', '#5ee0d1', '#ff7a6b'];

export function fileKind(mime, name) {
  if (/^image\/(png|jpeg|gif|webp|avif)$/.test(mime)) return 'image';
  if (/^video\/(mp4|webm)$/.test(mime)) return 'video';
  if (/^audio\//.test(mime)) return 'audio';
  return 'file';
}
export const ext = (name) => (String(name).match(/\.([A-Za-z0-9]{1,5})$/)?.[1] || 'FILE').toUpperCase().slice(0, 4);

export function debounce(fn, ms) { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; }
