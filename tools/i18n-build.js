// Собирает словари renderer/i18n/<lang>.json в подключаемые скрипты renderer/i18n/<lang>.js
// и проверяет, что у каждой фразы есть перевод с теми же вставками {0}, {1}…
const fs = require('fs');
const path = require('path');
const dir = path.join(__dirname, '..', 'renderer', 'i18n');
const { keys, plurals = [] } = JSON.parse(fs.readFileSync(path.join(dir, 'keys.json'), 'utf8'));
let bad = 0;
for (const lang of ['en', 'de']) {
  const f = path.join(dir, `${lang}.json`);
  if (!fs.existsSync(f)) { console.log(lang, 'нет словаря'); continue; }
  const d = JSON.parse(fs.readFileSync(f, 'utf8'));
  // дополнения вручную: фразы, появившиеся после перевода, и составные подписи
  const extra = JSON.parse(fs.readFileSync(path.join(dir, 'extra.json'), 'utf8'))[lang] || {};
  Object.assign(d.t, extra);
  const miss = keys.filter((k) => !d.t[k]);
  const pl = plurals.filter((k) => !(d.plurals || {})[k]); if (pl.length) { bad++; console.log(lang, 'нет форм числа:', pl); }
  const ph = (s) => (s.match(/\{\d+\}/g) || []).sort().join();
  const wrong = Object.entries(d.t).filter(([k, v]) => ph(k) !== ph(v));
  if (miss.length || wrong.length) { bad++; console.log(lang, 'без перевода:', miss.length, miss.slice(0, process.env.ALL ? 999 : 5), 'вставки не совпадают:', wrong.slice(0, 5)); }
  fs.writeFileSync(path.join(dir, `${lang}.js`), `(globalThis.ZV_I18N = globalThis.ZV_I18N || {}).${lang} = ${JSON.stringify(d)};\n`);
  console.log(lang, 'фраз:', Object.keys(d.t).length);
}
process.exit(bad ? 1 : 0);
