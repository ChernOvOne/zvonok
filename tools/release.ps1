# Выпуск новой версии Rumpus:
#   1) поднимите "version" в package.json (например 0.1.1)
#   2) powershell -File tools/release.ps1 -Notes "Что нового"
# Скрипт соберёт установщик, создаст релиз на GitHub и положит обновление на сервер.
# Приложения у всех обновятся сами в течение двух часов (или сразу по кнопке «Проверить сейчас»).
param([string]$Notes = '', [string]$Server = 'zvonok', [switch]$NoBuild, [switch]$NoServer)
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
Set-Location $root
$env:Path += ';C:\Program Files\GitHub CLI'
$v = (Get-Content package.json -Raw -Encoding UTF8 | ConvertFrom-Json).version
$tag = "v$v"
Write-Host "Версия $v" -ForegroundColor Cyan

$ErrorActionPreference = 'Continue'
gh release view $tag --json tagName *> $null
$exists = ($LASTEXITCODE -eq 0)
$ErrorActionPreference = 'Stop'
if ($exists) { throw "Релиз $tag уже есть. Поднимите version в package.json." }

if (-not $NoBuild) {
  Remove-Item dist -Recurse -Force -EA 0
  $env:CSC_IDENTITY_AUTO_DISCOVERY = 'false'
  npx electron-builder --win nsis --x64
  if ($LASTEXITCODE) { throw 'Сборка не удалась' }
  # Android: тот же интерфейс в APK (нужны Android SDK и ключ подписи в ~/.zvonok)
  node mobile\build.mjs
  if ($LASTEXITCODE) { throw 'Сборка APK не удалась' }
}
$exe = "dist\Rumpus-Setup-$v.exe"
$apk = "dist\Rumpus-$v.apk"
[IO.File]::WriteAllText("$root\dist\android.json", "{`"version`":`"$v`",`"file`":`"Rumpus-$v.apk`"}", [Text.UTF8Encoding]::new($false))
$files = @($exe, "$exe.blockmap", 'dist\latest.yml', $apk)
foreach ($f in $files) { if (-not (Test-Path $f)) { throw "Нет файла $f" } }

# GitHub: релиз с установщиком (ссылка для друзей + запасной источник обновлений)
if (-not $Notes) { $Notes = "Rumpus $v" }
$notesFile = Join-Path $env:TEMP "zv-notes-$v.md"
[IO.File]::WriteAllText($notesFile, "$Notes`n`n**Установка на Windows:** скачайте ``Rumpus-Setup-$v.exe`` ниже и запустите.`n**На Android:** скачайте ``Rumpus-$v.apk`` на телефоне и откройте (разрешите установку из браузера).`nУже установленные приложения обновятся сами.`n", [Text.UTF8Encoding]::new($false))
git tag -f $tag | Out-Null
$ErrorActionPreference = 'Continue'
git push -f origin $tag *> $null
gh release create $tag @files --title "Rumpus $v" --notes-file $notesFile --latest
if ($LASTEXITCODE) { throw 'Не удалось создать релиз на GitHub' }

# Сервер: основной источник обновлений
if (-not $NoServer) {
  ssh -o BatchMode=yes $Server 'mkdir -p /tmp/zv-upd && rm -f /tmp/zv-upd/*'
  scp -q -o BatchMode=yes @files 'dist\android.json' "${Server}:/tmp/zv-upd/"
  if ($LASTEXITCODE) { throw 'Файлы не загрузились на сервер' }
  $put = @'
set -e
D=/var/lib/zvonok/update
mkdir -p $D
mv /tmp/zv-upd/* $D/
chown -R zvonok:zvonok $D
cd $D && ls -t Rumpus-Setup-*.exe Zvonok-Setup-*.exe 2>/dev/null | tail -n +3 | while read f; do rm -f "$f" "$f.blockmap"; done
ls -t Rumpus-*.apk Zvonok-*.apk 2>/dev/null | tail -n +3 | xargs -r rm -f
ls -la $D | tail -n +2
'@
  # git на Windows может выдать файл с CRLF, а bash на сервере понимает только LF
  ssh -o BatchMode=yes $Server ($put -replace "`r", '')
  if ($LASTEXITCODE) { throw 'На GitHub релиз есть, а на сервер файлы не разложились: /tmp/zv-upd' }
}
Write-Host "Готово: https://github.com/ChernOvOne/zvonok/releases/tag/$tag" -ForegroundColor Green
