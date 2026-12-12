#!/usr/bin/env bash
#
# ⚠️ SIN PROBAR (12 dic 2026): neon-sync.sh nunca se corrió contra una base
# real. Antes de habilitar este timer, correlo a mano una vez
# (systemctl start neon-sync.service, después journalctl -u neon-sync.service)
# contra una base de prueba y confirmar que pg_dump/pg_restore/verificación
# funcionan de punta a punta.
#
# Instala el volcado nocturno a Neon como systemd timer en un droplet de
# DigitalOcean. Correr UNA VEZ en el droplet, como root o con sudo.
# Ver docs/NEON.md (Opción A) y DISASTER_RECOVERY_PROTOCOL.md, Fase 0.5
# (mismo droplet que ya corre alexio-backup.timer).
#
# Uso: sudo ./scripts/setup-neon-sync-cron.sh
# Asume que el repo ya está clonado en /opt/alexio (ajustar REPO_DIR si no).

set -euo pipefail

REPO_DIR="${REPO_DIR:-/opt/alexio}"
ENV_FILE="/etc/alexio-neon-sync.env"

if [ "$EUID" -ne 0 ]; then
    echo "Correr como root (sudo ./scripts/setup-neon-sync-cron.sh)"
    exit 1
fi

echo "[setup] Instalando dependencias (pg_dump/pg_restore, gpg, aws cli, node)..."
apt-get update
apt-get install -y postgresql-client gnupg awscli nodejs

echo "[setup] Copiando unidades de systemd..."
cp "$REPO_DIR/scripts/neon-sync.service" /etc/systemd/system/neon-sync.service
cp "$REPO_DIR/scripts/neon-sync.timer" /etc/systemd/system/neon-sync.timer

if [ ! -f "$ENV_FILE" ]; then
    echo "[setup] Creando plantilla de $ENV_FILE (completar a mano, NUNCA committear este archivo)..."
    cat > "$ENV_FILE" <<'TEMPLATE'
# Completar con los valores reales. Este archivo NO va al repo.
# chmod 600 aplicado automáticamente por este script.
# SUPABASE_DB_URL, BACKUP_ENCRYPTION_KEY, DO_SPACES_* y ONCALL_WEBHOOK_URL
# pueden copiarse de /etc/alexio-backup.env si ya está configurado --
# son las mismas credenciales, este timer solo agrega NEON_URL.
SUPABASE_DB_URL=
NEON_URL=
BACKUP_ENCRYPTION_KEY=
DO_SPACES_KEY=
DO_SPACES_SECRET=
DO_SPACES_BUCKET=
DO_SPACES_REGION=
ONCALL_WEBHOOK_URL=
PAGER_PROVIDER=slack
NEON_SYNC_RETENTION_DAYS=30
TEMPLATE
    chmod 600 "$ENV_FILE"
    echo "[setup] ⚠️  Editá $ENV_FILE con los valores reales antes de activar el timer:"
    echo "    sudo nano $ENV_FILE"
else
    echo "[setup] $ENV_FILE ya existe, no se sobreescribe."
fi

chmod +x "$REPO_DIR/scripts/neon-sync.sh"

echo "[setup] Recargando systemd y habilitando el timer..."
systemctl daemon-reload
systemctl enable --now neon-sync.timer

echo "[setup] ✅ Listo. Verificar con:"
echo "    systemctl status neon-sync.timer"
echo "    systemctl list-timers neon-sync.timer"
echo "[setup] Para probarlo ahora mismo sin esperar a las 09:00 UTC:"
echo "    sudo systemctl start neon-sync.service"
echo "    journalctl -u neon-sync.service -f"
