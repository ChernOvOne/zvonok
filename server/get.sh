#!/bin/bash
# Установка сервера «Rumpus» одной командой:
#   curl -fsSL https://raw.githubusercontent.com/ChernOvOne/zvonok/main/server/get.sh | sudo bash
# Повторный запуск обновляет сервер до последней версии (пароли, история и файлы сохраняются).
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Запустите от root: ... | sudo bash"; exit 1; }
SRC=/opt/zvonok-src
# ZV_REF=v0.5.0 — поставить конкретный выпуск (так делает автообновление), по умолчанию — main
REF="${ZV_REF:-main}"; [[ "$REF" =~ ^(main|v[0-9.]+)$ ]] || REF=main
export DEBIAN_FRONTEND=noninteractive
# Только что купленный VPS первые минуты обновляется сам и держит установщик пакетов — ждём и повторяем, а не падаем.
apt_() {
  local i err; err=$(mktemp)
  for i in $(seq 1 30); do
    if apt-get -o DPkg::Lock::Timeout=60 -o Acquire::Retries=3 "$@" 2>"$err"; then rm -f "$err"; return 0; fi
    # ошибка не из-за занятости и не из-за сети — повторять нет смысла
    grep -qiE 'lock|dpkg was interrupted|failed to fetch|temporary failure|could not (connect|resolve)|timed out|hash sum mismatch|unable to fetch' "$err" || break
    [ "$i" = 1 ] && echo "Сервер ещё занят своими обновлениями, жду (бывает до 5 минут)…" >&2
    grep -qi 'dpkg was interrupted' "$err" && dpkg --configure -a >/dev/null 2>&1 || true
    sleep 10
  done
  tail -3 "$err" >&2; rm -f "$err"; return 1
}
command -v git >/dev/null || { apt_ update -qq && apt_ install -y -qq git >/dev/null; }
if [ -d "$SRC/.git" ]; then
  git -C "$SRC" fetch -q --depth 1 origin "$REF" && git -C "$SRC" reset -q --hard FETCH_HEAD
else
  rm -rf "$SRC" # остатки прерванной установки
  for i in 1 2 3; do git clone -q --depth 1 --branch "$REF" https://github.com/ChernOvOne/zvonok.git "$SRC" && break; rm -rf "$SRC"; [ "$i" = 3 ] && { echo "GitHub не отвечает, попробуйте ещё раз через пару минут"; exit 1; }; sleep 5; done
fi
bash "$SRC/server/install.sh" "$@"
