// Собирает все русские фразы интерфейса в renderer/i18n/keys.json — их потом переводят в en.json и de.json.
// Ключ — сама русская фраза так, как она оказывается в одном текстовом узле или атрибуте;
// вставки ${…} превращаются в {0}, {1}. Запуск: node tools/i18n-extract.js
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const FILES = [
  'renderer/js/app.js', 'renderer/js/view.js', 'renderer/js/plus.js', 'renderer/js/sfx.js', 'renderer/js/talk.js', 'renderer/js/stick.js', 'renderer/js/stedit.js', 'renderer/js/eve.js', 'renderer/js/util.js', 'renderer/js/voice.js', 'renderer/js/audio.js', 'renderer/js/net.js',
  'renderer/js/sounds.js', 'renderer/index.html', 'mobile/src/zv-android.js', 'server/server.js', 'main.js',
];
const CYR = /[А-Яа-яЁё]/;
const M = '\u0001';
const keys = new Map(); // key -> Set(files)
const plurals = new Set();

function add(raw, file) {
  let k = raw.replace(/\s+/g, ' ').trim();
  if (!CYR.test(k)) return;
  let n = 0;
  k = k.replace(/\u0001+/g, () => `{${n++}}`);
  if (!CYR.test(k.replace(/\{\d+\}/g, ''))) return;
  if (!keys.has(k)) keys.set(k, new Set());
  keys.get(k).add(file);
}

// текст с разметкой: текстовые узлы и значения видимых атрибутов
function addHtml(flat, file) {
  if (!/<[a-zA-Z/!]/.test(flat)) {
    // кусок атрибутов без тега: data-x="…" title="…"
    if (/\b(title|placeholder|aria-label)\s*=\s*["']/.test(flat)) { for (const m of flat.matchAll(/(?:title|placeholder|aria-label|alt|label)\s*=\s*(["'])(.*?)\1/g)) add(m[2], file); return; }
    add(flat, file); return;
  }
  let i = 0, text = '';
  while (i < flat.length) {
    const c = flat[i];
    if (c === '<' && /[a-zA-Z/!]/.test(flat[i + 1] || '')) {
      add(text, file); text = '';
      let j = i + 1, q = null;
      let tag = '';
      for (; j < flat.length; j++) {
        const d = flat[j];
        if (q) { if (d === q) q = null; tag += d; continue; }
        if (d === '"' || d === "'") { q = d; tag += d; continue; }
        if (d === '>') break;
        tag += d;
      }
      for (const m of tag.matchAll(/(?:title|placeholder|aria-label|alt|label)\s*=\s*(["'])(.*?)\1/g)) add(m[2], file);
      i = j + 1;
      continue;
    }
    text += c; i++;
  }
  add(text, file);
}

// разбор JS: строки, шаблоны с вложенными выражениями, комментарии, регулярки
function scanJs(src, file) {
  let i = 0;
  let prev = ''; // последний значимый символ — чтобы отличить / деления от регулярки
  const out = [];
  function readString(q) {
    let s = '';
    i++;
    while (i < src.length && src[i] !== q) {
      if (src[i] === '\\') { const n = src[i + 1]; s += n === 'n' ? '\n' : n; i += 2; continue; }
      s += src[i++];
    }
    i++;
    return s;
  }
  function readTemplate() {
    // возвращает плоский текст с маркерами вместо ${…}; выражения разбираются отдельно
    let flat = '';
    i++;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { flat += src[i + 1]; i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        i += 2;
        const start = i;
        let depth = 1;
        while (i < src.length && depth) {
          const c = src[i];
          if (c === '`') { readTemplateInner(); continue; }
          if (c === '"' || c === "'") { readStringInner(c); continue; }
          if (c === '{') depth++;
          else if (c === '}') depth--;
          if (depth) i++;
        }
        const expr = src.slice(start, i);
        i++;
        scanJs(expr, file);
        flat += M;
        continue;
      }
      flat += src[i++];
    }
    i++;
    return flat;
  }
  function readTemplateInner() { // пропустить вложенный шаблон (его разберёт scanJs выражения)
    i++;
    while (i < src.length && src[i] !== '`') {
      if (src[i] === '\\') { i += 2; continue; }
      if (src[i] === '$' && src[i + 1] === '{') {
        i += 2; let depth = 1;
        while (i < src.length && depth) {
          const c = src[i];
          if (c === '`') { readTemplateInner(); continue; }
          if (c === '"' || c === "'") { readStringInner(c); continue; }
          if (c === '{') depth++; else if (c === '}') depth--;
          i++;
        }
        continue;
      }
      i++;
    }
    i++;
  }
  function readStringInner(q) { i++; while (i < src.length && src[i] !== q) { if (src[i] === '\\') i++; i++; } i++; }

  while (i < src.length) {
    const c = src[i];
    if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); i = e < 0 ? src.length : e + 2; continue; }
    if (c === '/' && (prev === '' || '(,=:[!&|?{};+-*%<>~^'.includes(prev) || /\b(return|typeof|case)$/.test(src.slice(Math.max(0, i - 8), i).trim()))) {
      // регулярка
      i++; let cls = false;
      while (i < src.length) { const d = src[i]; if (d === '\\') { i += 2; continue; } if (d === '[') cls = true; else if (d === ']') cls = false; else if (d === '/' && !cls) break; else if (d === '\n') break; i++; }
      i++; while (/[a-z]/i.test(src[i] || '')) i++;
      prev = ')';
      continue;
    }
    if (c === '"' || c === "'") { out.push(readString(c)); prev = '"'; continue; }
    if (c === '`') { out.push(readTemplate()); prev = '"'; continue; }
    if (!/\s/.test(c)) prev = c;
    i++;
  }
  for (const s of out) addHtml(s, file);
  // формы множественного числа: plural(n, 'один', 'два', 'пять')
  for (const m of src.matchAll(/plural\([^,]+,\s*'([^']+)',\s*'([^']+)',\s*'([^']+)'\)/g)) plurals.add(`${m[1]}|${m[2]}|${m[3]}`);
}

for (const f of FILES) {
  const src = fs.readFileSync(path.join(root, f), 'utf8');
  if (f.endsWith('.html')) {
    addHtml(src.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ''), f);
  } else scanJs(src, f);
}
// русские слова, которые не являются интерфейсом (журналы сервера и т. п.) отсекаются по файлам ниже
const list = [...keys.entries()].map(([k, fs2]) => ({ k, f: [...fs2] })).sort((a, b) => a.k.localeCompare(b.k, 'ru'));
fs.mkdirSync(path.join(root, 'renderer/i18n'), { recursive: true });
fs.writeFileSync(path.join(root, 'renderer/i18n/keys.json'), JSON.stringify({ keys: list.map((x) => x.k), plurals: [...plurals].sort() }, null, 1));
console.log('фраз:', list.length, 'с подстановками:', list.filter((x) => /\{\d\}/.test(x.k)).length, 'форм мн. числа:', plurals.size);
const byFile = {}; for (const x of list) for (const f of x.f) byFile[f] = (byFile[f] || 0) + 1; console.log(byFile);
