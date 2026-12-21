#!/usr/bin/env bash
# Installe Oqilo comme service systemd. À lancer en root, à côté du binaire oqilo-server.
set -euo pipefail

[ "$(id -u)" -eq 0 ] || { echo "Lancez ce script avec sudo." >&2; exit 1; }
cd "$(dirname "$0")"
[ -f oqilo-server ] || { echo "oqilo-server introuvable à côté de install.sh." >&2; exit 1; }

PORT="${PORT:-8075}"
DIR=/opt/oqilo

id oqilo >/dev/null 2>&1 || useradd --system --home "$DIR" --shell /usr/sbin/nologin oqilo
mkdir -p "$DIR"
install -m 755 oqilo-server "$DIR/oqilo-server"
chown -R oqilo:oqilo "$DIR"

# Le secret JWT est créé une seule fois, puis conservé aux mises à jour.
if [ ! -f /etc/oqilo.env ]; then
  umask 077
  cat > /etc/oqilo.env <<ENV
PORT=$PORT
DB_PATH=$DIR/oqilo.db
JWT_SECRET=$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 48)
REQUIRE_JWT_SECRET=true
ENV
fi

cat > /etc/systemd/system/oqilo.service <<UNIT
[Unit]
Description=Oqilo (listes de courses)
After=network-online.target
Wants=network-online.target

[Service]
User=oqilo
WorkingDirectory=$DIR
EnvironmentFile=/etc/oqilo.env
ExecStart=$DIR/oqilo-server
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
UNIT

systemctl daemon-reload
systemctl enable --now oqilo
systemctl restart oqilo
echo "Oqilo tourne sur le port $(grep ^PORT= /etc/oqilo.env | cut -d= -f2). Logs : journalctl -u oqilo -f"
