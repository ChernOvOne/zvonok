#!/bin/bash
# Установка или обновление сервера «Созвон» на чистом Ubuntu 22.04/24.04.
#   sudo bash server/install.sh            — установить/обновить (IP определится сам)
#   sudo bash server/install.sh 1.2.3.4    — указать публичный IP вручную
#   sudo bash server/install.sh --invite   — показать ссылку-приглашение и ссылку владельца ещё раз
#   sudo bash server/install.sh --new-code — сменить пароль группы (старый код перестанет работать)
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Запустите от root: sudo bash $0"; exit 1; }
SRC="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP=/opt/zvonok
DATA=/var/lib/zvonok
ENVF=/etc/zvonok.env

# пароль группы: если его меняли из админки, он лежит в server.json
group_pass() {
  local p=""
  [ -f "$DATA/server.json" ] && p=$(node -e 'try{process.stdout.write(require(process.argv[1]).groupPass||"")}catch{}' "$DATA/server.json" 2>/dev/null || true)
  [ -n "$p" ] && echo "$p" || echo "$ZV_GROUP_PASS"
}
link() { echo "https://chernovone.github.io/zvonok/#ZV1.$(printf '%s' "$1" | base64 -w0 | tr '+/' '-_' | tr -d '=')"; }
invite() {
  # shellcheck disable=SC1090
  . "$ENVF"
  local fp pass
  fp="sha256/$(openssl x509 -in "$DATA/tls/cert.pem" -outform der | openssl dgst -sha256 -binary | base64)"
  pass=$(group_pass)
  echo
  echo "Ссылка-приглашение (отправьте друзьям, например в Telegram):"
  echo
  echo "  $(link "$(printf '{"h":"%s","p":%s,"f":"%s","k":"%s"}' "$ZV_PUBLIC_IP" "$ZV_PORT" "$fp" "$pass")")"
  echo
  echo "Ссылка владельца — откройте её у себя, и Созвон сделает вас админом сервера."
  echo "Никому её не отправляйте. Пригодится и после переустановки приложения:"
  echo
  echo "  $(link "$(printf '{"h":"%s","p":%s,"f":"%s","k":"%s","a":"%s"}' "$ZV_PUBLIC_IP" "$ZV_PORT" "$fp" "$pass" "$ZV_OWNER_KEY")")"
  echo
  echo "Или пароль владельца: $ZV_OWNER_KEY"
  echo "(в Созвоне: Настройки → Сервер и приглашение → Войти как владелец; там же его можно сменить на свой)"
  echo
}

case "${1:-}" in
  --invite) invite; exit 0 ;;
  --new-code)
    NEWP=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
    sed -i "s/^ZV_GROUP_PASS=.*/ZV_GROUP_PASS=$NEWP/" "$ENVF"
    [ -f "$DATA/server.json" ] && node -e 'const f=process.argv[1],s=require(f);delete s.groupPass;require("fs").writeFileSync(f,JSON.stringify(s,null,1))' "$DATA/server.json"
    systemctl restart zvonok; echo "Пароль группы сменён."; invite; exit 0 ;;
esac

IP="${1:-}"
if [ -z "$IP" ]; then
  IP=$(ip -4 route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<=NF;i++) if($i=="src") print $(i+1)}' | head -1)
fi
[[ "$IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || { echo "Не удалось определить IP, укажите: sudo bash $0 <IP>"; exit 1; }
case "$IP" in 10.*|192.168.*|172.1[6-9].*|172.2[0-9].*|172.3[01].*)
  echo "Внимание: $IP — внутренний адрес. Если у сервера есть внешний IP, укажите его: sudo bash $0 <внешний IP>";;
esac
echo "Публичный IP: $IP"

echo "Ставлю пакеты (пара минут)…"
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
apt_ update -qq
if ! command -v node >/dev/null || [ "$(node -v | cut -c2- | cut -d. -f1)" -lt 20 ]; then
  curl -fsSL --retry 5 --retry-delay 3 https://deb.nodesource.com/setup_22.x -o /tmp/nodesource.sh
  # этот сценарий сам зовёт apt и падает, если тот занят
  for i in $(seq 1 12); do bash /tmp/nodesource.sh >/tmp/nodesource.log 2>&1 && break; [ "$i" = 12 ] && { tail -3 /tmp/nodesource.log; exit 1; }; sleep 10; done
fi
apt_ -y -qq install nodejs coturn ufw openssl curl certbot unattended-upgrades >/dev/null

id zvonok >/dev/null 2>&1 || useradd --system --home "$DATA" --shell /usr/sbin/nologin zvonok
mkdir -p "$APP" "$DATA/tls"
cp "$SRC/server.js" "$SRC/spare.js" "$SRC/package.json" "$APP/"
install -m 755 -o root -g root "$SRC/sysadmin.sh" "$APP/sysadmin.sh"
(cd "$APP" && npm install --omit=dev --no-audit --no-fund --silent)

if [ ! -f "$ENVF" ]; then
  cat > "$ENVF" <<EOF
ZV_PORT=443
ZV_GROUP_PASS=$(openssl rand -base64 18 | tr -d '/+=' | cut -c1-20)
ZV_TURN_SECRET=$(openssl rand -hex 32)
ZV_PUBLIC_IP=$IP
ZV_DATA=$DATA
ZV_TLS_CERT=$DATA/tls/cert.pem
ZV_TLS_KEY=$DATA/tls/key.pem
ZV_MAX_FILE_MB=500
ZV_FILE_DAYS=30
ZV_MAX_STORAGE_GB=60
EOF
  chmod 600 "$ENVF"
else
  sed -i "s/^ZV_PUBLIC_IP=.*/ZV_PUBLIC_IP=$IP/" "$ENVF"
fi
grep -q '^ZV_OWNER_KEY=' "$ENVF" || echo "ZV_OWNER_KEY=$(openssl rand -hex 16)" >> "$ENVF"
# shellcheck disable=SC1090
. "$ENVF"

# самоподписанный сертификат; приложение проверяет именно его отпечаток из кода приглашения
if [ ! -f "$DATA/tls/cert.pem" ] || ! openssl x509 -in "$DATA/tls/cert.pem" -noout -ext subjectAltName 2>/dev/null | grep -q "IP Address:$IP"; then
  openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:prime256v1 -nodes -days 3650 \
    -subj "/CN=zvonok" -addext "subjectAltName=IP:$IP" \
    -keyout "$DATA/tls/key.pem" -out "$DATA/tls/cert.pem" 2>/dev/null
fi
chown -R zvonok:zvonok "$DATA"; chmod 700 "$DATA/tls"; chmod 600 "$DATA/tls/"*.pem

cat > /etc/systemd/system/zvonok.service <<'EOF'
[Unit]
Description=Zvonok group voice/chat server
After=network-online.target
Wants=network-online.target

[Service]
User=zvonok
EnvironmentFile=/etc/zvonok.env
WorkingDirectory=/opt/zvonok
ExecStart=/usr/bin/node /opt/zvonok/server.js
Restart=always
RestartSec=2
AmbientCapabilities=CAP_NET_BIND_SERVICE
CapabilityBoundingSet=CAP_NET_BIND_SERVICE
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
ReadWritePaths=/var/lib/zvonok
MemoryMax=400M

[Install]
WantedBy=multi-user.target
EOF

# ретранслятор голоса: временные пароли от сервера, во внутренние сети не пускает
cat > /etc/turnserver.conf <<EOF
listening-port=3478
external-ip=$IP
min-port=49160
max-port=50159
fingerprint
use-auth-secret
static-auth-secret=$ZV_TURN_SECRET
realm=zvonok
total-quota=900
user-quota=160
stale-nonce=600
no-tls
no-dtls
no-cli
no-multicast-peers
no-rfc5780
no-stun-backward-compatibility
response-origin-only-with-rfc5780
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.0.0.0-192.0.0.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=198.18.0.0-198.19.255.255
denied-peer-ip=224.0.0.0-255.255.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
syslog
simple-log
EOF
chmod 640 /etc/turnserver.conf; chgrp turnserver /etc/turnserver.conf 2>/dev/null || true
sed -i 's/^#\?TURNSERVER_ENABLED=.*/TURNSERVER_ENABLED=1/' /etc/default/coturn 2>/dev/null || true

# файрвол: SSH, приложение, ретранслятор
ufw default deny incoming >/dev/null
ufw default allow outgoing >/dev/null
for r in 22/tcp 80/tcp 443/tcp 3478/tcp 3478/udp 49160:50159/udp; do ufw allow "$r" >/dev/null; done
ufw --force enable >/dev/null

# настоящий сертификат для имени IP.sslip.io — нужен Android-версии (порт 80 только для проверки Let's Encrypt)
LEHOST="$(echo "$IP" | tr . -).sslip.io"
mkdir -p /etc/letsencrypt/renewal-hooks/deploy
cat > /etc/letsencrypt/renewal-hooks/deploy/zvonok.sh <<HOOK
#!/bin/sh
L=/etc/letsencrypt/live/$LEHOST
[ -f "\$L/fullchain.pem" ] || exit 0
install -o zvonok -g zvonok -m 600 "\$L/fullchain.pem" $DATA/tls/le-cert.pem
install -o zvonok -g zvonok -m 600 "\$L/privkey.pem" $DATA/tls/le-key.pem
HOOK
chmod 755 /etc/letsencrypt/renewal-hooks/deploy/zvonok.sh
if [ ! -f "/etc/letsencrypt/live/$LEHOST/fullchain.pem" ]; then
  certbot certonly --standalone -d "$LEHOST" --non-interactive --agree-tos --register-unsafely-without-email -q \
    || echo "Внимание: не удалось получить сертификат для $LEHOST — Android-версия не подключится (компьютерная работает)"
fi
/etc/letsencrypt/renewal-hooks/deploy/zvonok.sh
systemctl enable --now certbot.timer >/dev/null 2>&1 || true

# обновление сервера по кнопке из админки: сервер кладёт файл-запрос, systemd запускает get.sh от root
cat > /etc/systemd/system/zvonok-update.path <<EOF
[Path]
PathExists=$DATA/update-request

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/zvonok-update.service <<EOF
[Unit]
Description=Zvonok server self-update

[Service]
Type=oneshot
ExecStart=/bin/bash -c 'R=\$\$(cat $DATA/update-request 2>/dev/null); rm -f $DATA/update-request; [[ "\$\$R" =~ ^v[0-9.]+\$\$ ]] || R=main; curl -fsSL https://raw.githubusercontent.com/ChernOvOne/zvonok/\$\$R/server/get.sh | ZV_REF=\$\$R bash'
EOF

# защита и обслуживание из админки (fail2ban, вход по ключу и т. п.): белый список действий в sysadmin.sh
cat > /etc/systemd/system/zvonok-sys.path <<EOF
[Path]
PathExists=$DATA/sys-request

[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/zvonok-sys.service <<EOF
[Unit]
Description=Zvonok server maintenance

[Service]
Type=oneshot
ExecStart=$APP/sysadmin.sh
EOF

systemctl daemon-reload
systemctl enable --now zvonok-update.path >/dev/null 2>&1 || true
systemctl enable --now zvonok-sys.path >/dev/null 2>&1 || true
"$APP/sysadmin.sh" >/dev/null 2>&1 || true
systemctl enable coturn zvonok >/dev/null 2>&1
systemctl restart coturn zvonok
sleep 2
echo "Сервер: $(systemctl is-active zvonok), ретранслятор: $(systemctl is-active coturn)"
invite
