# Выпуск новой версии Созвона:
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
}
$exe = "dist\Zvonok-Setup-$v.exe"
$files = @($exe, "$exe.blockmap", 'dist\latest.yml')
foreach ($f in $files) { if (-not (Test-Path $f)) { throw "Нет файла $f" } }

# GitHub: релиз с установщиком (ссылка для друзей + запасной источник обновлений)
if (-not $Notes) { $Notes = "Созвон $v" }
$notesFile = Join-Path $env:TEMP "zv-notes-$v.md"
[IO.File]::WriteAllText($notesFile, "$Notes`n`n**Установка:** скачайте ``Zvonok-Setup-$v.exe`` ниже и запустите. Уже установленные приложения обновятся сами.`n", [Text.UTF8Encoding]::new($false))
git tag -f $tag | Out-Null
$ErrorActionPreference = 'Continue'
git push -f origin $tag *> $null
gh release create $tag @files --title "Созвон $v" --notes-file $notesFile --latest
if ($LASTEXITCODE) { throw 'Не удалось создать релиз на GitHub' }

# Сервер: основной источник обновлений
if (-not $NoServer) {
  ssh -o BatchMode=yes $Server 'mkdir -p /tmp/zv-upd && rm -f /tmp/zv-upd/*'
  scp -q -o BatchMode=yes @files "${Server}:/tmp/zv-upd/"
  ssh -o BatchMode=yes $Server @'
set -e
D=/var/lib/zvonok/update
mkdir -p $D
mv /tmp/zv-upd/* $D/
chown -R zvonok:zvonok $D
cd $D && ls -t Zvonok-Setup-*.exe 2>/dev/null | tail -n +3 | while read f; do rm -f "$f" "$f.blockmap"; done
ls -la $D | tail -n +2
'@
}
Write-Host "Готово: https://github.com/ChernOvOne/zvonok/releases/tag/$tag" -ForegroundColor Green
