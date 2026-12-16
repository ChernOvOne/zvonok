// Сборка Android-версии: интерфейс из renderer + мост zv-android.js → www → APK.
//   node build.mjs          — собрать подписанный APK (dist/Zvonok-<версия>.apk)
//   node build.mjs --debug  — отладочную сборку
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(here, '..');
const www = path.join(here, 'www');
const ver = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const debug = process.argv.includes('--debug');

fs.rmSync(www, { recursive: true, force: true });
fs.cpSync(path.join(root, 'renderer'), www, { recursive: true });
fs.copyFileSync(path.join(here, 'node_modules/@capacitor/core/dist/capacitor.js'), path.join(www, 'capacitor.js'));
fs.copyFileSync(path.join(here, 'src/zv-android.js'), path.join(www, 'zv-android.js'));
fs.copyFileSync(path.join(here, 'src/mobile.css'), path.join(www, 'mobile.css'));

let html = fs.readFileSync(path.join(www, 'index.html'), 'utf8');
const must = (a, b) => { if (!html.includes(a)) throw new Error('нет в index.html: ' + a); html = html.replace(a, b); };
must('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">');
must('<link rel="stylesheet" href="styles.css">', '<link rel="stylesheet" href="styles.css">\n<link rel="stylesheet" href="mobile.css">\n<script src="capacitor.js"></script>\n<script src="zv-android.js"></script>');
must('<body>', '<body class="mobile">');
fs.writeFileSync(path.join(www, 'index.html'), html);

const run = (cmd, cwd = here) => execSync(cmd, { cwd, stdio: 'inherit', env: { ...process.env, JAVA_HOME: process.env.JAVA_HOME || 'C:/Program Files/Android/Android Studio/jbr' } });
run('npx cap sync android');
run(`.\\gradlew.bat ${debug ? 'assembleDebug' : 'assembleRelease'} -q`, path.join(here, 'android'));
const out = path.join(here, 'android/app/build/outputs/apk', debug ? 'debug/app-debug.apk' : 'release/app-release.apk');
const dest = path.join(root, 'dist', `Zvonok-${ver}${debug ? '-debug' : ''}.apk`);
fs.mkdirSync(path.dirname(dest), { recursive: true });
fs.copyFileSync(out, dest);
console.log('APK:', dest, Math.round(fs.statSync(dest).size / 1048576 * 10) / 10, 'МБ');
