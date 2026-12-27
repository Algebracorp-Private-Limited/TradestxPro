#!/usr/bin/env bash
# Sets up (or updates) the TradestXPro quant engine on an AWS Lightsail Ubuntu instance.
# Guide: docs/operations/QUANT_ENGINE_LIGHTSAIL.md
#
#   sudo bash lightsail-setup.sh quant.tradestxpro.com
#
# What it does, every step safe to repeat:
#   1. a 2 GB swap file (numpy/scipy need headroom on small instances), security updates on
#   2. Docker, git and a host firewall allowing only SSH, HTTP and HTTPS
#   3. a copy of the public repository in /opt/tradestxpro (updated to the latest main on every run)
#   4. a service token in /etc/txp-quant/engine.env (root only), created once and never printed
#   5. the engine container (services/quant-engine/Dockerfile) on an internal network only, behind Caddy,
#      which obtains and renews the HTTPS certificate for the domain itself
#   6. a health check of the engine and, once DNS points here, of https://<domain>/v1/health
#
# It never asks for, reads or prints AWS, broker or Vercel credentials.
set -euo pipefail

DOMAIN="${1:-}"
REPO_URL="https://github.com/Algebracorp-Private-Limited/TradestxPro.git"
SRC=/opt/tradestxpro
CONF=/etc/txp-quant
RUN=/opt/txp-quant

die() { echo "ERROR: $*" >&2; exit 1; }
step() { echo; echo "==> $*"; }

[ "$(id -u)" -eq 0 ] || die "run with sudo: sudo bash $0 <domain>"
[[ "$DOMAIN" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$ ]] || die "give the engine's domain, e.g.: sudo bash $0 quant.tradestxpro.com"
# shellcheck source=/dev/null
. /etc/os-release
[ "${ID:-}" = "ubuntu" ] || die "this script expects Ubuntu (found ${ID:-unknown})"

step "Swap file"
if [ -z "$(swapon --show --noheadings)" ]; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile
  grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  echo "2 GB swap added"
else
  echo "swap already present"
fi

step "Packages (Docker, git, firewall, automatic security updates)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq docker.io docker-compose-v2 git ufw unattended-upgrades openssl curl >/dev/null
systemctl enable --now docker >/dev/null
dpkg-reconfigure -f noninteractive unattended-upgrades >/dev/null 2>&1 || true

step "Host firewall (SSH, HTTP, HTTPS only)"
ufw allow OpenSSH >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null
echo "open: 22, 80, 443"

step "Source code (latest main)"
if [ -d "$SRC/.git" ]; then
  git -C "$SRC" fetch -q --depth 1 origin main
  git -C "$SRC" reset -q --hard FETCH_HEAD
else
  git clone -q --depth 1 --branch main "$REPO_URL" "$SRC"
fi
echo "commit $(git -C "$SRC" rev-parse --short HEAD)"

step "Service token"
install -d -m 700 "$CONF"
if [ ! -s "$CONF/engine.env" ]; then
  umask 077
  echo "QUANT_ENGINE_TOKEN=$(openssl rand -base64 48 | tr -d '\n=' | tr '+/' '-_')" > "$CONF/engine.env"
  echo "created $CONF/engine.env (root only; not printed)"
else
  echo "kept the existing token"
fi
chmod 600 "$CONF/engine.env"

step "Engine and HTTPS proxy"
install -d -m 755 "$RUN"
cat > "$RUN/Caddyfile" <<EOF
$DOMAIN {
	encode gzip
	reverse_proxy engine:8080
}
EOF
cat > "$RUN/compose.yaml" <<EOF
name: txp-quant
services:
  engine:
    build: $SRC/services/quant-engine
    image: txp-quant-engine:latest
    env_file: $CONF/engine.env
    environment:
      QUANT_ENGINE_ENV: production
    restart: unless-stopped
    networks: [internal]
    # No published port: only Caddy reaches the engine.
  caddy:
    image: caddy:2
    restart: unless-stopped
    depends_on: [engine]
    ports: ["80:80", "443:443"]
    volumes:
      - $RUN/Caddyfile:/etc/caddy/Caddyfile:ro
      - caddy_data:/data
      - caddy_config:/config
    networks: [internal]
networks:
  internal: {}
volumes:
  caddy_data: {}
  caddy_config: {}
EOF
docker compose -f "$RUN/compose.yaml" up -d --build --remove-orphans
docker image prune -f >/dev/null

step "Health"
ok=0
for _ in $(seq 1 30); do
  if docker compose -f "$RUN/compose.yaml" exec -T engine python -c "import urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:8080/v1/health',timeout=2).status==200 else 1)" 2>/dev/null; then ok=1; break; fi
  sleep 2
done
[ "$ok" -eq 1 ] || die "the engine did not become healthy; see: sudo docker compose -f $RUN/compose.yaml logs engine"
echo "engine healthy inside the server"

PUBLIC_IP="$(curl -fsS --max-time 5 https://checkip.amazonaws.com 2>/dev/null || echo unknown)"
if curl -fsS --max-time 20 "https://$DOMAIN/v1/health" >/dev/null 2>&1; then
  echo "https://$DOMAIN/v1/health answers: HTTPS works"
else
  echo "https://$DOMAIN is not reachable yet. Check that:"
  echo "  - DNS has an A record: $DOMAIN -> $PUBLIC_IP (static IP), and it has spread (can take minutes)"
  echo "  - the Lightsail instance's Networking tab allows HTTPS (443) and HTTP (80)"
  echo "Then run this script again; Caddy fetches the certificate as soon as the domain points here."
fi

echo
echo "Done. Next (guide, step 5): show the token once with"
echo "  sudo cat $CONF/engine.env"
echo "and paste only the part after QUANT_ENGINE_TOKEN= into Vercel."
