#!/bin/bash
# Установка сервера «Созвон» одной командой:
#   curl -fsSL https://raw.githubusercontent.com/ChernOvOne/zvonok/main/server/get.sh | sudo bash
# Повторный запуск обновляет сервер до последней версии (пароли, история и файлы сохраняются).
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Запустите от root: ... | sudo bash"; exit 1; }
SRC=/opt/zvonok-src
export DEBIAN_FRONTEND=noninteractive
command -v git >/dev/null || { apt-get update -qq && apt-get install -y -qq git >/dev/null; }
if [ -d "$SRC/.git" ]; then
  git -C "$SRC" fetch -q --depth 1 origin main && git -C "$SRC" reset -q --hard origin/main
else
  git clone -q --depth 1 https://github.com/ChernOvOne/zvonok.git "$SRC"
fi
bash "$SRC/server/install.sh" "$@"
