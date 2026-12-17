#!/bin/bash
# Действия владельца из «Управление сервером → Защита», выполняются от root.
# Сервер (пользователь zvonok) только кладёт слово-запрос в $DATA/sys-request; здесь — белый список.
set -uo pipefail
DATA=/var/lib/zvonok
REQ="$DATA/sys-request"
ACT="$(head -c 40 "$REQ" 2>/dev/null | tr -cd 'a-z0-9_')"
rm -f "$REQ"
export DEBIAN_FRONTEND=noninteractive
MSG=""
SSHD_DROP=/etc/ssh/sshd_config.d/00-zvonok.conf

ssh_reload() { sshd -t 2>/dev/null && (systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null); }
keys_count() { local n=0 f c; for f in /root/.ssh/authorized_keys /home/*/.ssh/authorized_keys; do [ -f "$f" ] || continue; c="$(grep -cE '^(ssh-|ecdsa-|sk-)' "$f" 2>/dev/null)"; n=$((n + ${c:-0})); done; echo "$n"; }

case "$ACT" in
  f2b_on)
    command -v fail2ban-client >/dev/null || apt-get -y -qq install fail2ban >/dev/null 2>&1
    cat > /etc/fail2ban/jail.d/zvonok.local <<'EOF'
[DEFAULT]
bantime = 1h
findtime = 10m
maxretry = 5
bantime.increment = true

[sshd]
enabled = true
backend = systemd
EOF
    systemctl enable --now fail2ban >/dev/null 2>&1; systemctl restart fail2ban >/dev/null 2>&1
    MSG="fail2ban включён" ;;
  f2b_off)
    systemctl disable --now fail2ban >/dev/null 2>&1; MSG="fail2ban выключен" ;;
  upd_on)
    printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
    systemctl enable --now unattended-upgrades >/dev/null 2>&1; MSG="обновления безопасности включены" ;;
  upd_off)
    printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "0";\n' > /etc/apt/apt.conf.d/20auto-upgrades
    MSG="обновления безопасности выключены" ;;
  fw_on)
    for r in 22/tcp 80/tcp 443/tcp 3478/tcp 3478/udp 49160:49400/udp; do ufw allow "$r" >/dev/null; done
    ufw --force enable >/dev/null; MSG="файрвол включён" ;;
  sshkey_on)
    # без ключа не включаем: иначе владелец потеряет доступ к серверу
    if [ "$(keys_count)" -lt 1 ]; then MSG="!на сервере нет ни одного SSH-ключа — вход по паролю оставлен"
    else printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\n' > "$SSHD_DROP"; ssh_reload; MSG="вход по паролю выключен"; fi ;;
  sshkey_off)
    rm -f "$SSHD_DROP"; ssh_reload; MSG="вход по паролю снова разрешён" ;;
  restart)
    echo "{\"msg\":\"перезапуск\",\"ts\":$(date +%s)}" > "$DATA/sys-last.json"; chown zvonok:zvonok "$DATA/sys-last.json"
    systemctl restart coturn zvonok; exit 0 ;;
  status|"") ;;
  *) MSG="!неизвестное действие" ;;
esac

on() { systemctl is-active --quiet "$1" && echo true || echo false; }
F2B=false; BANNED=0; TOTALB=0
if command -v fail2ban-client >/dev/null && systemctl is-active --quiet fail2ban; then
  F2B=true
  S="$(fail2ban-client status sshd 2>/dev/null)"
  BANNED="$(echo "$S" | awk -F: '/Currently banned/{gsub(/ /,"",$2);print $2}')"; BANNED="${BANNED:-0}"
  TOTALB="$(echo "$S" | awk -F: '/Total banned/{gsub(/ /,"",$2);print $2}')"; TOTALB="${TOTALB:-0}"
fi
UFW=false; ufw status 2>/dev/null | grep -q '^Status: active' && UFW=true
UPD=false; grep -qs 'Unattended-Upgrade "1"' /etc/apt/apt.conf.d/20auto-upgrades && UPD=true
PASSAUTH=true; [ "$(sshd -T 2>/dev/null | awk '/^passwordauthentication/{print $2}')" = "no" ] && PASSAUTH=false
REBOOT=false; [ -f /var/run/reboot-required ] && REBOOT=true
OS="$(. /etc/os-release 2>/dev/null; echo "${PRETTY_NAME:-Linux}" | tr -d '"\\')"
cat > "$DATA/sys-status.json" <<EOF
{"f2b":$F2B,"banned":$BANNED,"bannedTotal":$TOTALB,"ufw":$UFW,"updates":$UPD,"sshPassword":$PASSAUTH,"sshKeys":$(keys_count),"reboot":$REBOOT,"turn":$(on coturn),"os":"$OS","ts":$(date +%s)}
EOF
echo "{\"act\":\"$ACT\",\"msg\":\"$MSG\",\"ts\":$(date +%s)}" > "$DATA/sys-last.json"
chown zvonok:zvonok "$DATA/sys-status.json" "$DATA/sys-last.json"
