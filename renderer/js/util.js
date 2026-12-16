// Мелкие помощники: код приглашения, экранирование, форматирование текста, дат и размеров.

export function parseInvite(raw) {
  const txt = String(raw || '').trim().replace(/\s+/g, '');
  if (!txt) throw new Error('Вставьте ссылку-приглашение');
  const m = /ZV1\.[A-Za-z0-9_-]+/.exec(txt);
  if (!m) throw new Error('Это не приглашение в Созвон. Скопируйте ссылку целиком');
  const code = m[0];
  let b = code.slice(4).replace(/-/g, '+').replace(/_/g, '/');
  while (b.length % 4) b += '=';
  let j;
  try {
    const bytes = Uint8Array.from(atob(b), (c) => c.charCodeAt(0));
    j = JSON.parse(new TextDecoder().decode(bytes));
  } catch { throw new Error('Ссылка повреждена. Скопируйте её ещё раз целиком'); }
  if (!j || typeof j.h !== 'string' || !/^[A-Za-z0-9.:-]+$/.test(j.h) || typeof j.k !== 'string') throw new Error('Код повреждён');
  return { host: j.h, port: Number(j.p) || 443, fp: typeof j.f === 'string' ? j.f : '', key: j.k, tls: j.s !== 0, code };
}

export const inviteLink = (code) => `https://chernovone.github.io/zvonok/#${code}`;

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function inline(s) {
  let out = esc(s);
  out = out.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  out = out.replace(/\*\*([^*\n]+)\*\*/g, '<b>$1</b>');
  out = out.replace(/(^|[\s(])(https?:\/\/[^\s<]+[^\s<.,;:!?)\]'"])/g, '$1<a href="$2" data-ext>$2</a>');
  return out;
}
export function fmt(text) {
  const parts = String(text || '').split('```');
  return parts.map((p, i) => (i % 2 ? `<pre><code>${esc(p.replace(/^[\w-]*\n/, ''))}</code></pre>` : inline(p))).join('');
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
export const fmtTime = (ts) => new Date(ts).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
export function dayKey(ts) { const d = new Date(ts); return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`; }
export function fmtDay(ts) {
  const d = new Date(ts); const now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (dayKey(ts) === dayKey(now)) return 'Сегодня';
  if (dayKey(ts) === dayKey(y)) return 'Вчера';
  return `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() !== now.getFullYear() ? ' ' + d.getFullYear() : ''}`;
}

export function plural(n, one, few, many) {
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
