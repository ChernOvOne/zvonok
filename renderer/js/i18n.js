// Языки интерфейса: русский (исходный), английский, немецкий.
// Интерфейс пишется по-русски, а этот слой подменяет готовый текст на странице: каждый текстовый узел
// и подписи (title, placeholder, aria-label) ищутся в словаре. Фразы со вставками ({0}) — по шаблонам.
// Сообщения людей, имена и код не трогаем. Словари — i18n/en.js и i18n/de.js (собирает tools/i18n-build.js).
(function () {
  const LANGS = ['ru', 'en', 'de'];
  const CYR = /[А-Яа-яЁё]/;
  function detect() {
    const l = String((navigator.languages && navigator.languages[0]) || navigator.language || 'en').toLowerCase().slice(0, 2);
    if (['ru', 'uk', 'be', 'kk', 'ky', 'uz', 'tg', 'hy', 'az'].includes(l)) return 'ru';
    return l === 'de' ? 'de' : 'en';
  }
  let pref = 'auto';
  try { pref = localStorage.getItem('zvLang') || 'auto'; } catch { /* */ }
  const lang = LANGS.includes(pref) ? pref : detect();
  document.documentElement.lang = lang;

  const dict = lang === 'ru' ? null : (globalThis.ZV_I18N || {})[lang];
  const exact = new Map();
  const pats = [];
  if (dict) {
    for (const [k, v] of Object.entries(dict.t || {})) {
      if (!v) continue;
      if (!/\{\d+\}/.test(k)) { exact.set(k, v); continue; }
      // «Пригласить на «{0}»» → /^Пригласить на «(.*?)»$/
      const order = [];
      const re = '^' + k.split(/(\{\d+\})/).map((p) => {
        const m = /^\{(\d+)\}$/.exec(p);
        if (m) { order.push(+m[1]); return '([\\s\\S]*?)'; }
        return p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      }).join('') + '$';
      pats.push({ re: new RegExp(re), order, v, weight: k.replace(/\{\d+\}/g, '').length });
    }
    pats.sort((a, b) => b.weight - a.weight);
  }
  const cache = new Map();
  function lookup(core, depth) {
    const e = exact.get(core);
    if (e !== undefined) return e;
    if (depth > 2) return null;
    for (const p of pats) {
      const m = p.re.exec(core);
      if (!m) continue;
      const vals = {};
      p.order.forEach((idx, i) => { const raw = m[i + 1]; vals[idx] = CYR.test(raw) ? (lookup(raw.trim(), depth + 1) ?? raw) : raw; });
      return p.v.replace(/\{(\d+)\}/g, (_, i) => vals[i] ?? '');
    }
    // склеенные из кусков строки: «0 мс · напрямую», «Петя (вы)» — переводим по частям
    const parts = core.split(/( · | — |, )/);
    if (parts.length > 1) {
      let changed = false;
      const out = parts.map((x, i) => { if (i % 2 || !CYR.test(x)) return x; const t = lookup(x.trim(), depth + 1); if (t != null) { changed = true; return t; } return x; });
      if (changed) return out.join('');
    }
    const me = /^(.*\S)\s+\((вы|вами)\)$/.exec(core);
    if (me) { const you = exact.get('(вы)') || '(you)'; return (lookup(me[1], depth + 1) ?? me[1]) + ' ' + you; }
    return null;
  }
  // перевести строку; если перевода нет — вернуть как есть
  function tr(s) {
    if (!dict || !s || !CYR.test(s)) return s;
    const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(s);
    const core = m[2].replace(/\s+/g, ' ');
    let r = cache.get(core);
    if (r === undefined) { r = lookup(core, 0); cache.set(core, r); }
    return r == null ? s : m[1] + r + m[3];
  }
  // формы множественного числа: plural(n, 'участник', 'участника', 'участников')
  function plural(n, one, few, many) {
    const f = dict && dict.plurals && dict.plurals[`${one}|${few}|${many}`];
    if (f) return Math.abs(n) === 1 ? f[0] : f[1];
    const a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return many;
    if (b > 1 && b < 5) return few;
    if (b === 1) return one;
    return many;
  }

  const SKIP = '.poll-q, .poll-o span, .evt b, .res > div > span, .menu-head b, .asset b, .mt, .mh b, .reply-q, .fwd b, code, pre, textarea, script, style, [data-nt]';
  const SKIP_ATTR = '.mt, .mh b, .reply-q, [data-nt]'; // подсказку в поле ввода переводим, текст в нём — нет
  const ATTRS = ['title', 'placeholder', 'aria-label', 'alt'];
  function skip(el) { return !!el && !!el.closest(SKIP) && !el.closest('.edited'); }
  function trText(n) {
    if (!CYR.test(n.data) || skip(n.parentElement)) return;
    const v = tr(n.data);
    if (v !== n.data) n.data = v;
  }
  function trAttrs(el) {
    if (el.closest(SKIP_ATTR)) return;
    for (const a of ATTRS) {
      const v = el.getAttribute(a);
      if (v && CYR.test(v)) { const t = tr(v); if (t !== v) el.setAttribute(a, t); }
    }
  }
  function walk(root) {
    if (root.nodeType === 3) { trText(root); return; }
    if (root.nodeType !== 1) return;
    trAttrs(root);
    if (skip(root)) return;
    const it = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let n;
    while ((n = it.nextNode())) {
      if (n.nodeType === 3) trText(n);
      else trAttrs(n);
    }
  }
  if (dict) {
    const mo = new MutationObserver((list) => {
      for (const r of list) {
        if (r.type === 'characterData') trText(r.target);
        else if (r.type === 'attributes') trAttrs(r.target);
        else for (const n of r.addedNodes) walk(n);
      }
    });
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
    document.addEventListener('DOMContentLoaded', () => walk(document.body));
    // системные уведомления тоже на нужном языке
    const N = window.Notification;
    if (N) {
      const TN = function (title, opts) { return new N(tr(title), opts && opts.body ? { ...opts, body: tr(opts.body) } : opts); };
      TN.prototype = N.prototype;
      Object.defineProperty(TN, 'permission', { get: () => N.permission });
      TN.requestPermission = N.requestPermission.bind(N);
      window.Notification = TN;
    }
    const setTitle = Object.getOwnPropertyDescriptor(Document.prototype, 'title');
    Object.defineProperty(document, 'title', { get: () => setTitle.get.call(document), set: (v) => setTitle.set.call(document, tr(v)) });
  }
  const locale = { ru: 'ru-RU', en: 'en-GB', de: 'de-DE' }[lang];
  globalThis.ZV_LANG = { lang, pref, tr, plural, locale, set(v) { try { localStorage.setItem('zvLang', v); } catch { /* */ } } };
})();
