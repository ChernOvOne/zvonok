// Rumpus — итоги вечера: карточка, которую сервер кладёт в чат, когда все разошлись.
// Кто сколько был (полоски по времени), во что играли, что смотрели, сохранённые моменты.
import { icon } from './icons.js';
import * as U from './util.js';

const esc = U.esc;
const SHOW = 8; // столько людей видно сразу, остальные — по кнопке

export function createEve(A) {
  const name = (a, b) => { const h = new Date((a + b) / 2).getHours(); return h >= 17 ? 'Итоги вечера' : h < 6 ? 'Итоги ночи' : h < 12 ? 'Итоги утра' : 'Итоги дня'; };
  const dur = (s) => { const m = Math.max(1, Math.round(s / 60)), h = Math.floor(m / 60); return !h ? `${m} мин` : m % 60 ? `${h} ч ${m % 60} мин` : `${h} ч`; };
  /** Одной строкой — для карточки комнаты и ответа: e — [начало, конец, секунд, людей]. */
  const line = (e) => `<span>${name(e[0], e[1])}</span>: <span>${dur(e[2])}</span>`;
  const nt = (s) => `<span data-nt>${esc(s)}</span>`;
  function html(m) {
    const e = m.eve, T = Math.max(1, (e.b - e.a) / 1000), one = (id) => e.who.find((x) => x.id === id)?.n || '';
    const pc = (x) => Math.max(0, Math.min(100, (x / T) * 100)).toFixed(2);
    const row = (w, i) => `<button type="button" class="ekr${i >= SHOW ? ' ekx' : ''}" data-who="${esc(w.id)}">${A.avatar({ id: w.id, name: w.n, color: w.c }, 24)}<b data-nt>${esc(w.n)}</b><span class="ekb">${w.p.map(([x, y]) => `<i style="left:${pc(x)}%;width:${pc(Math.max(y - x, T * 0.008))}%"></i>`).join('')}</span><span class="ekt">${dur(w.s)}</span></button>`;
    const facts = [];
    const add = (ic, t, v) => facts.push(`${icon(ic, 15)}<span class="ekk">${t}</span><span class="ekv">${v}</span>`);
    if (e.g?.length) add('game', 'Играли', e.g.map((g) => `<span>${nt(g.n)} <small>${dur(g.s)}</small></span>`).join(''));
    if (e.w?.length) add('tv', 'Смотрели', e.w.map(nt).join(''));
    if (e.x?.length) add('screen', 'Показывали экран', nt(e.x.map(one).filter(Boolean).join(', ')));
    if (e.v) add('mic', 'Больше всех говорит', `<span>${nt(one(e.v[0]))} <small>${dur(e.v[1] / 1000)}</small></span>`);
    if (e.k) add('wave', 'Звуковая панель', `<span>${nt(one(e.k[0]))} <small>${e.k[1]} ${U.plural(e.k[1], 'раз', 'раза', 'раз')}</small></span>`);
    if (e.m) add('chat', 'В чате', `<span>${e.m} ${U.plural(e.m, 'сообщение', 'сообщения', 'сообщений')}</span>${e.ph ? `<span>${e.ph} фото</span>` : ''}`);
    const more = e.who.length - SHOW, mom = A.room(e.r) ? e.mom || [] : [];
    return `<div class="ekc"><div class="ekh"><span class="ekn">${name(e.a, e.b)}</span>${e.rn ? `<span class="ekn el" data-nt>${esc(e.rn)}</span>` : ''}</div>
      <div class="ekd">${dur(e.s)}</div>
      <div class="eks">${e.wn} ${U.plural(e.wn, 'человек', 'человека', 'человек')}${e.max > 2 && e.max < e.wn ? ` · <span>одновременно до ${e.max}</span>` : ''}</div>
      <div class="ekl">${e.who.map(row).join('')}<div class="eka"><time>${U.fmtTime(e.a)}</time><time>${U.fmtTime(e.b)}</time></div></div>
      ${more > 0 ? `<button type="button" class="ekm" data-evall>Показать ещё ${more}</button>` : ''}
      ${facts.length ? `<div class="ekf">${facts.map((f) => `<div>${f}</div>`).join('')}</div>` : ''}
      ${mom.length ? `<div class="ekq">${mom.map(([id, ts]) => `<button type="button" data-evgo="${esc(id)}" data-room="${esc(e.r)}" title="Послушать сохранённый момент">${icon('clock', 13)}<span>Момент ${U.fmtTime(ts)}</span></button>`).join('')}</div>` : ''}</div>`;
  }
  /** Нажатия внутри карточки. Возвращает true, если нажали на неё. */
  function click(e) {
    const all = e.target.closest('[data-evall]'); if (all) { all.closest('.ekc').classList.add('all'); all.remove(); return true; }
    const go = e.target.closest('[data-evgo]'); if (go) { A.goMsg(go.dataset.room, go.dataset.evgo); return true; }
    return false;
  }
  return { html, line, click, name };
}
