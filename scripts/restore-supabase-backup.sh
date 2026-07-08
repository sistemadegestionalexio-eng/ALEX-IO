#!/usr/bin/env bash
#
# Restaura un backup independiente generado por backup-supabase.sh.
# Usar para el simulacro trimestral (DISASTER_RECOVERY_PROTOCOL.md, Fase 0.6)
# o en el escenario real de cisne negro combinado (Fase 2, "Supabase también
# comprometido/perdido").
#
# Uso:
#   ./restore-supabase-backup.sh <nombre-del-archivo-en-el-bucket> <connection-string-destino>
#
# Ejemplo:
#   ./restore-supabase-backup.sh supabase-backups/supabase-2026-07-08T10-00-00Z.dump.gpg \
#       "postgresql://postgres:pass@db.nuevoproyecto.supabase.co:5432/postgres"
#
# Variables de entorno requeridas: las mismas de backup-supabase.sh
# (DO_SPACES_KEY, DO_SPACES_SECRET, DO_SPACES_BUCKET, DO_SPACES_REGION,
# BACKUP_ENCRYPTION_KEY) más el proyecto Supabase de destino ya creado
# con el esquema aplicado (server/sql/control_center_schema.sql).

set -euo pipefail

REMOTE_KEY="${1:?Uso: $0 <key-en-el-bucket> <connection-string-destino>}"
TARGET_DB_URL="${2:?Uso: $0 <key-en-el-bucket> <connection-string-destino>}"

: "${BACKUP_ENCRYPTION_KEY:?Falta BACKUP_ENCRYPTION_KEY}"
: "${DO_SPACES_KEY:?Falta DO_SPACES_KEY}"
: "${DO_SPACES_SECRET:?Falta DO_SPACES_SECRET}"
: "${DO_SPACES_BUCKET:?Falta DO_SPACES_BUCKET}"
: "${DO_SPACES_REGION:?Falta DO_SPACES_REGION}"

WORKDIR="$(mktemp -d)"
ENCRYPTED_FILE="$WORKDIR/backup.dump.gpg"
DUMP_FILE="$WORKDIR/backup.dump"
ENDPOINT="https://${DO_SPACES_REGION}.digitaloceanspaces.com"

cleanup() { rm -rf "$WORKDIR"; }
trap cleanup EXIT

echo "[restore] Descargando $REMOTE_KEY desde DigitalOcean Spaces..."
AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
aws s3 cp "s3://${DO_SPACES_BUCKET}/${REMOTE_KEY}" "$ENCRYPTED_FILE" --endpoint-url "$ENDPOINT"

echo "[restore] Descifrando..."
gpg --batch --yes --passphrase "$BACKUP_ENCRYPTION_KEY" --decrypt \
    -o "$DUMP_FILE" "$ENCRYPTED_FILE"
rm -f "$ENCRYPTED_FILE"

echo "[restore] ⚠️  A punto de restaurar sobre: $TARGET_DB_URL"
echo "[restore] Esto puede sobreescribir datos existentes en el destino."
read -r -p "[restore] Escribí RESTAURAR para confirmar: " CONFIRM
if [ "$CONFIRM" != "RESTAURAR" ]; then
    echo "[restore] Cancelado por el operador."
    exit 1
fi

echo "[restore] Restaurando con pg_restore..."
pg_restore --clean --if-exists --no-owner --no-privileges \
    --dbname="$TARGET_DB_URL" "$DUMP_FILE"

echo "[restore] ✅ Restauración completa. Verificar manualmente:"
echo "  - SELECT count(*) FROM whatsapp_sessions;"
echo "  - SELECT count(*) FROM whatsapp_auth_state;  -- confirma que las sesiones de WhatsApp llegaron"
echo "  - SELECT tablename, rowsecurity FROM pg_tables WHERE schemaname='public'; -- confirma que RLS sigue activo"
