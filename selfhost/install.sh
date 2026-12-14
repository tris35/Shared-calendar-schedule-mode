#!/bin/bash
# 一键安装（Ubuntu 22.04 / 24.04，例如 Oracle Cloud 免费服务器）
# 用法：curl -fsSL https://raw.githubusercontent.com/tris35/Shared-calendar-schedule-mode/main/selfhost/install.sh | bash
set -euo pipefail
REPO=https://github.com/tris35/Shared-calendar-schedule-mode.git
DIR="$HOME/calendar"
exec </dev/tty   # 用 curl | bash 执行时也能回答问题

echo "== 1/6 安装 Docker、git、自动安全更新 =="
sudo apt-get update -qq
sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git curl ca-certificates openssl unattended-upgrades iptables-persistent >/dev/null
command -v docker >/dev/null || curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
# 安全更新：每天自动装；需要重开机时，马来西亚时间早上 4:30 自动重开（Docker 会自己起来）
sudo tee /etc/apt/apt.conf.d/52calendar-auto-reboot >/dev/null <<'CONF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "20:30";
CONF
sudo systemctl enable --now unattended-upgrades >/dev/null 2>&1 || true

echo "== 2/6 打开网页需要的 80、443 端口（Oracle 的 Ubuntu 预设会挡） =="
for p in 443 80; do
  sudo iptables -C INPUT -p tcp --dport $p -j ACCEPT 2>/dev/null || sudo iptables -I INPUT 1 -p tcp --dport $p -j ACCEPT
done
command -v netfilter-persistent >/dev/null && sudo netfilter-persistent save >/dev/null || true

echo "== 3/6 下载程式 =="
if [ -d "$DIR/.git" ]; then git -C "$DIR" pull --ff-only -q; else git clone -q "$REPO" "$DIR"; fi
cd "$DIR/selfhost"
mkdir -p data/db data/photos data/backups data/caddy
sudo chown 1993:1993 data/photos   # 后端程式（deno 使用者）要能写入照片

echo "== 4/6 设定 =="
if [ ! -f .env ]; then
  cp .env.example .env
  ip=$(curl -fsS https://api.ipify.org || true)
  def="${ip//./-}.sslip.io"
  read -rp "服务器网址（直接按 Enter 用 $def）: " domain; domain=${domain:-$def}
  sed -i "s|^DOMAIN=.*|DOMAIN=$domain|; s|^DB_PASSWORD=.*|DB_PASSWORD=$(openssl rand -hex 24)|" .env
  echo "接下来的可以先按 Enter 跳过，以后再用 nano .env 补上"
  for k in GOOGLE_CLIENT_ID GOOGLE_CLIENT_SECRET GMAIL_USER GMAIL_APP_PASSWORD; do
    read -rp "$k: " v; [ -n "$v" ] && sed -i "s|^$k=.*|$k=$v|" .env
  done
  chmod 600 .env
fi

echo "== 5/6 每天自动更新（马来西亚时间早上 5 点） =="
echo "0 21 * * * $USER cd $DIR/selfhost && scripts/update.sh >> data/update.log 2>&1" | sudo tee /etc/cron.d/calendar-update >/dev/null

echo "== 6/6 启动 =="
read -rp "要从 Supabase 搬资料过来吗？(Y/n) " ans
if [[ "${ans:-Y}" =~ ^[Yy] ]]; then
  sg docker -c "scripts/migrate.sh"
else
  sg docker -c "docker compose up -d db && sleep 8 && scripts/apply-migrations.sh && docker compose up -d --build"
  echo "全新安装完成：https://$(grep ^DOMAIN= .env | cut -d= -f2)"
fi
