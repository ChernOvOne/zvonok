# Сквозной тест: локальный сервер + два окна приложения с виртуальными микрофонами.
#   powershell -File tools/e2e.ps1 [-Invite <код>] [-Relay] [-Seconds 16]
# Без -Invite поднимает локальный сервер без TLS. Отчёты и скриншоты — в $env:TEMP\zv-e2e.
# Два теста сразу: разные -Port и -Name. -RootA <папка> — первое окно из другой копии кода (проверка со старой версией).
param([string]$Size = '', [string]$Invite = '', [switch]$Relay, [int]$Seconds = 16, [string]$Settings = '', [string]$Exe = '', [string]$Share = '', [switch]$Dm, [switch]$Call, [switch]$Video, [string]$CallTo = '', [switch]$Multi, [switch]$Owner, [switch]$SrvMenu, [string]$Dialog = '', [switch]$Showcase, [switch]$Group, [string]$Lang = '', [string]$Search = '', [string]$Features = '', [string]$MicFile = '', [string]$Audio = '', [string]$Scroll = '', [int]$Port = 8790, [string]$Name = 'zv-e2e', [string]$RootA = '', [switch]$Show, [string]$Ui = '')
$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$out = Join-Path $env:TEMP $Name
Remove-Item $out -Recurse -Force -EA 0; New-Item -ItemType Directory $out -Force | Out-Null
# собранная программа при первом уведомлении переписывает свой ярлык в «Пуске» на себя — после теста вернуть, как было
$lnks = 'Созвон', 'Rumpus' | ForEach-Object { "$env:APPDATA\Microsoft\Windows\Start Menu\Programs\$_.lnk" }; $had = @{}
if ($Exe) { foreach ($l in $lnks) { $had[$l] = Test-Path $l; if ($had[$l]) { Copy-Item $l "$out\$(Split-Path $l -Leaf)" } } }
$srv = $null
if (-not $Invite) {
  $env:ZV_PORT = "$Port"; $env:ZV_HOST = '127.0.0.1'; $env:ZV_GROUP_PASS = 'test-pass-123'; $env:ZV_DATA = "$out\data"; $env:ZV_OWNER_KEY = 'owner-key-test-123456'
  $srv = Start-Process node -ArgumentList "`"$root\server\server.js`"" -PassThru -NoNewWindow -RedirectStandardOutput "$out\server.log" -RedirectStandardError "$out\server.err"
  if ($Multi) {
    $env:ZV_PORT = '8792'; $env:ZV_DATA = "$out\data2"; $env:ZV_GROUP_PASS = 'test-pass-456'
    $srv2 = Start-Process node -ArgumentList "`"$root\server\server.js`"" -PassThru -NoNewWindow -RedirectStandardOutput "$out\server2.log" -RedirectStandardError "$out\server2.err"
    $j2 = '{"h":"127.0.0.1","p":8792,"s":0,"f":"","k":"test-pass-456"}'
    $Second = 'ZV1.' + ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($j2)).TrimEnd('=').Replace('+', '-').Replace('/', '_'))
  }
  Start-Sleep 1.5
  $json = if ($Owner) { '{"h":"127.0.0.1","p":' + $Port + ',"s":0,"f":"","k":"test-pass-123","a":"owner-key-test-123456"}' } else { '{"h":"127.0.0.1","p":' + $Port + ',"s":0,"f":"","k":"test-pass-123"}' }
  $Invite = 'ZV1.' + ([Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($json)).TrimEnd('=').Replace('+', '-').Replace('/', '_'))
}
$electron = if ($Exe) { $Exe } else { Join-Path $root 'node_modules\electron\dist\electron.exe' }
$appArg = if ($Exe) { '--zv-test' } else { "`"$root`"" }
if ($Lang) { $appArg = "--lang=$Lang $appArg" }
$procs = @()
$nA = if ($Lang) { 'Alex' } else { 'Вова' }; $nB = if ($Lang) { 'Max' } else { 'Петя' }
foreach ($u in @(@{ n = $nA; id = 'testAAAAAA01'; c = '#46d17e'; msg = 'Привет из автотеста' }, @{ n = $nB; id = 'testBBBBBB01'; c = '#6fb6ff'; msg = '' })) {
  $t = @{ invite = $Invite; name = $u.n; id = $u.id; color = $u.c; room = 'Общая'; join = $true; duration = $Seconds * 1000 + $(if ($u.id -eq 'testAAAAAA01') { 3000 } else { 0 }); reset = $true
    out = "$out\$($u.id).json"; shot = "$out\$($u.id).png"; relay = [bool]$Relay }
  if ($u.msg) { $t.msg = $u.msg }
  if ($Share -and $u.id -eq 'testAAAAAA01') { $t.share = $Share }
  if ($Dm -and $u.id -eq 'testAAAAAA01') { $t.dm = $nB; $t.voiceMsg = $true }
  if ($Dm -and $u.id -eq 'testAAAAAA01') { $t.rich = $true }
  if ($Call -and $u.id -eq 'testAAAAAA01') { $t.dm = $nB; $t.call = $true; $t.join = $false }
  if ($Call -and $u.id -eq 'testBBBBBB01') { $t.answer = $true; $t.join = $false }
  if ($Group -and $u.id -eq 'testAAAAAA01') { $t.groupCall = $nB; $t.join = $false }
  if ($Group -and $u.id -eq 'testBBBBBB01') { $t.answer = $true; $t.join = $false }
  if ($Video) { $t.video = $true }
  if ($Scroll) { $t.scroll = $Scroll }
  if ($MicFile) { $t.micFile = $MicFile }
  if ($Audio) { $t.audio = ($Audio | ConvertFrom-Json) }
  if ($CallTo -and $u.id -eq 'testAAAAAA01') { $t.dm = $CallTo; $t.call = $true; $t.join = $false }
  if ($Share -and $u.id -eq 'testBBBBBB01') { $t.watch = $true }
  if ($Settings -and $u.id -eq 'testAAAAAA01') { $t.settings = $Settings }
  if ($Multi) { $t.second = $Second }
  if ($Search -and $u.id -eq 'testAAAAAA01') { $t.search = $Search }
  if ($SrvMenu -and $u.id -eq 'testAAAAAA01') { $t.srvMenu = $true }
  if ($Dialog -and $u.id -eq 'testAAAAAA01') { $t.dialog = $Dialog }
  if ($Features) { $t.features = $Features; $t.boss = ($u.id -eq $(if ($RootA) { 'testBBBBBB01' } else { 'testAAAAAA01' })) }
  if ($Size) { $t.size = @([int]($Size -split 'x')[0], [int]($Size -split 'x')[1]) }
  if (-not $Show) { $t.pos = @(-4000, 100) } # окна за краем экрана, чтобы не мешать; показать — -Show
  if ($Ui) { $t.ui = ($Ui | ConvertFrom-Json) } # вид: '{"view":"list","look":"day"}'
  if ($Features -eq 'ytclip') { $t.fakeMedia = $false }
  if ($Showcase) { $t.showcase = $(if ($u.id -eq 'testAAAAAA01') { 'a' } else { 'b' }) }
  if ($Settings -eq 'picker' -and $u.id -eq 'testAAAAAA01') { $t.Remove('settings'); $t.picker = $true }
  $env:ZV_TEST = ($t | ConvertTo-Json -Compress)
  $env:ZV_USERDATA = "$out\profile-$($u.id)"
  $procs += Start-Process $electron -ArgumentList $(if ($RootA -and $u.id -eq 'testAAAAAA01') { "`"$RootA`"" } else { $appArg }) -PassThru -NoNewWindow -RedirectStandardOutput "$out\$($u.id).log" -RedirectStandardError "$out\$($u.id).err"
  Start-Sleep 1
}
Remove-Item Env:ZV_TEST, Env:ZV_USERDATA -EA 0
$deadline = (Get-Date).AddSeconds($Seconds + 40)
while ((Get-Date) -lt $deadline -and ($procs | ? { -not $_.HasExited })) { Start-Sleep 1 }
$procs | ? { -not $_.HasExited } | % { Stop-Process -Id $_.Id -Force }
if ($Exe) { foreach ($l in $lnks) { if ($had[$l]) { Copy-Item "$out\$(Split-Path $l -Leaf)" $l -Force } elseif (Test-Path $l) { Remove-Item $l } } }
if ($srv) { Stop-Process -Id $srv.Id -Force -EA 0 }
if ($srv2) { Stop-Process -Id $srv2.Id -Force -EA 0 }
foreach ($id in 'testAAAAAA01', 'testBBBBBB01') {
  "===== $id"
  if (Test-Path "$out\$id.json") { Get-Content "$out\$id.json" -Raw -Encoding UTF8 } else { 'НЕТ ОТЧЁТА' }
  $log = Get-Content "$out\$id.log", "$out\$id.err" -EA 0 -Encoding UTF8 | ? { $_ -and $_ -notmatch 'DevTools|GPU process|gpu_|Autofill|dbus' }
  if ($log) { '--- лог:'; $log | Select -First 25 }
}
"скриншоты: $out"
