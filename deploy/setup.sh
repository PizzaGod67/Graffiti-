#!/usr/bin/env bash
# Spotbook setup for an Ubuntu/Debian server (e.g. a DigitalOcean Droplet).
#
#   sudo bash deploy/setup.sh                 # HTTPS at <your-ip>.sslip.io
#   sudo bash deploy/setup.sh spots.example.com   # HTTPS at your own domain
#
# Installs Node.js and Caddy, runs Spotbook as a service on 127.0.0.1:3000,
# and puts it behind HTTPS with a password. Safe to run again to update.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Please run with sudo:  sudo bash $0 $*"; exit 1; }
command -v apt-get >/dev/null || { echo "This script needs Ubuntu or Debian."; exit 1; }

SRC_DIR=$(cd "$(dirname "$0")/.." && pwd)
APP_DIR=/opt/spotbook
DATA_DIR=/var/lib/spotbook/data
PORT=3000
SITE_FILE=/etc/caddy/spotbook.caddy
CRED_FILE=/var/lib/spotbook/login.txt
DOMAIN="${1:-}"

say() { printf '\n\033[1;32m==> %s\033[0m\n' "$*"; }

say "Installing system packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
apt-get install -y curl ca-certificates gnupg rsync build-essential python3 openssl \
  debian-keyring debian-archive-keyring apt-transport-https

if [ -z "$DOMAIN" ]; then
  IP=$(curl -fsS4 --max-time 10 https://api.ipify.org || hostname -I | awk '{print $1}')
  DOMAIN="${IP//./-}.sslip.io"
fi

# Don't fight another web server for ports 80/443.
if command -v ss >/dev/null; then
  BUSY=$(ss -ltnpH '( sport = :80 or sport = :443 )' 2>/dev/null | grep -v caddy || true)
  if [ -n "$BUSY" ]; then
    echo "Ports 80/443 are already used by another program:"
    echo "$BUSY"
    echo "Spotbook's HTTPS setup needs them. Stop that program, or ask for help putting Spotbook behind it."
    exit 1
  fi
fi

if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  say "Installing Node.js 22"
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null; then
  say "Installing Caddy (automatic HTTPS)"
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y
  apt-get install -y caddy
fi

say "Installing Spotbook into $APP_DIR"
id spotbook >/dev/null 2>&1 || useradd --system --home /var/lib/spotbook --create-home --shell /usr/sbin/nologin spotbook
mkdir -p "$APP_DIR" "$DATA_DIR"
if [ "$SRC_DIR" != "$APP_DIR" ]; then
  rsync -a --delete --exclude node_modules --exclude data --exclude .git "$SRC_DIR/" "$APP_DIR/"
fi
cd "$APP_DIR"
npm ci --omit=dev --no-audit --no-fund
chown -R spotbook:spotbook /var/lib/spotbook

say "Creating the background service"
cat > /etc/systemd/system/spotbook.service <<EOF
[Unit]
Description=Spotbook
After=network.target

[Service]
User=spotbook
WorkingDirectory=$APP_DIR
Environment=NODE_ENV=production PORT=$PORT HOST=127.0.0.1 DATA_DIR=$DATA_DIR
ExecStart=$(command -v node) server.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable spotbook >/dev/null
systemctl restart spotbook

say "Setting up HTTPS and the password"
if [ ! -f "$CRED_FILE" ]; then
  PASS=$(openssl rand -base64 18 | tr -dc 'A-Za-z0-9' | head -c 14)
  printf 'username: spot\npassword: %s\n' "$PASS" > "$CRED_FILE"
  chmod 600 "$CRED_FILE"
  HASH=$(caddy hash-password --plaintext "$PASS")
else
  HASH=$(grep -o 'spot \S*' "$SITE_FILE" 2>/dev/null | awk '{print $2}' || true)
  if [ -z "$HASH" ]; then
    PASS=$(awk '/password:/ {print $2}' "$CRED_FILE")
    HASH=$(caddy hash-password --plaintext "$PASS")
  fi
fi
cat > "$SITE_FILE" <<EOF
$DOMAIN {
	encode gzip
	basic_auth {
		spot $HASH
	}
	request_body {
		max_size 200MB
	}
	reverse_proxy 127.0.0.1:$PORT
}
EOF
# Use our site file; replace Caddy's stock welcome page, keep anything else that's there.
if grep -q 'root \* /usr/share/caddy' /etc/caddy/Caddyfile 2>/dev/null || [ ! -s /etc/caddy/Caddyfile ]; then
  echo 'import spotbook.caddy' > /etc/caddy/Caddyfile
elif ! grep -q 'import spotbook.caddy' /etc/caddy/Caddyfile; then
  printf '\nimport spotbook.caddy\n' >> /etc/caddy/Caddyfile
fi
caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile >/dev/null
systemctl enable caddy >/dev/null
systemctl restart caddy

if command -v ufw >/dev/null && ufw status | grep -q 'Status: active'; then
  ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null
fi

sleep 2
systemctl is-active --quiet spotbook || { echo "Spotbook failed to start:"; journalctl -u spotbook -n 30 --no-pager; exit 1; }

say "Done!"
echo
echo "  Open on your phone:  https://$DOMAIN"
echo
sed 's/^/  /' "$CRED_FILE"
echo
echo "  (The HTTPS certificate can take a minute on first visit.)"
echo "  Your login is saved in $CRED_FILE — see it again with:  sudo cat $CRED_FILE"
echo "  Your spots and photos are stored in $DATA_DIR"
