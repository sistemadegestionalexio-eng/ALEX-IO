#!/usr/bin/env bash
#
# Instala el backup independiente de Supabase como systemd timer en un
# droplet de DigitalOcean. Correr UNA VEZ en el droplet, como root o con
# sudo. Ver DISASTER_RECOVERY_PROTOCOL.md, Fase 0.5.
#
# Uso: sudo ./scripts/setup-backup-cron.sh
# Asume que el repo ya está clonado en /opt/alexio (ajustar REPO_DIR si no).

set -euo pipefail

REPO_DIR="${REPO_DIR:-/opt/alexio}"
ENV_FILE="/etc/alexio-backup.env"

if [ "$EUID" -ne 0 ]; then
    echo "Correr como root (sudo ./scripts/setup-backup-cron.sh)"
    exit 1
fi

echo "[setup] Instalando dependencias (pg_dump, gpg, aws cli)..."
apt-get update
apt-get install -y postgresql-client gnupg awscli

echo "[setup] Copiando unidades de systemd..."
cp "$REPO_DIR/scripts/alexio-backup.service" /etc/systemd/system/alexio-backup.service
cp "$REPO_DIR/scripts/alexio-backup.timer" /etc/systemd/system/alexio-backup.timer

if [ ! -f "$ENV_FILE" ]; then
    echo "[setup] Creando plantilla de $ENV_FILE (completar a mano, NUNCA committear este archivo)..."
    cat > "$ENV_FILE" <<'TEMPLATE'
# Completar con los valores reales. Este archivo NO va al repo.
# chmod 600 aplicado automáticamente por este script.
SUPABASE_DB_URL=
BACKUP_ENCRYPTION_KEY=
# Endpoint S3-compatible completo. Ejemplos:
#   Backblaze B2:      https://s3.us-west-002.backblazeb2.com
#   DigitalOcean Spaces: https://sfo3.digitaloceanspaces.com
BACKUP_S3_ENDPOINT=
BACKUP_S3_KEY=
BACKUP_S3_SECRET=
BACKUP_S3_BUCKET=
BACKUP_RETENTION_DAYS=90
TEMPLATE
    chmod 600 "$ENV_FILE"
    echo "[setup] ⚠️  Editá $ENV_FILE con los valores reales antes de activar el timer:"
    echo "    sudo nano $ENV_FILE"
else
    echo "[setup] $ENV_FILE ya existe, no se sobreescribe."
fi

chmod +x "$REPO_DIR/scripts/backup-supabase.sh" "$REPO_DIR/scripts/restore-supabase-backup.sh"

echo "[setup] Recargando systemd y habilitando el timer..."
systemctl daemon-reload
systemctl enable --now alexio-backup.timer

echo "[setup] ✅ Listo. Verificar con:"
echo "    systemctl status alexio-backup.timer"
echo "    systemctl list-timers alexio-backup.timer"
echo "[setup] Para probarlo ahora mismo sin esperar a las 08:00 UTC:"
echo "    sudo systemctl start alexio-backup.service"
echo "    journalctl -u alexio-backup.service -f"
