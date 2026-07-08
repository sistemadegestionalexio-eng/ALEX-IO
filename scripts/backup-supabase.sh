#!/usr/bin/env bash
#
# Backup independiente de Supabase — fuera de la infraestructura de Supabase.
# Ver DISASTER_RECOVERY_PROTOCOL.md, Fase 0.5.
#
# Protege contra el escenario que PITR (que vive DENTRO de Supabase) no
# cubre: cuenta de Supabase comprometida/borrada, o el proveedor mismo
# caído a nivel cuenta. Este dump se guarda en un storage totalmente
# distinto (DigitalOcean Spaces), disparado desde GitHub Actions —
# ninguna de las dos cosas depende de que Supabase o nuestros propios
# droplets estén funcionando.
#
# Variables de entorno requeridas (nunca hardcodeadas, nunca committeadas):
#   SUPABASE_DB_URL        - connection string directa de Postgres
#                            (Supabase Dashboard -> Settings -> Database
#                            -> Connection string -> URI, modo "Session"
#                            o "Direct connection")
#   BACKUP_ENCRYPTION_KEY   - passphrase fuerte para cifrar el dump
#                            (generar con: openssl rand -base64 32)
#   DO_SPACES_KEY           - access key de DigitalOcean Spaces
#   DO_SPACES_SECRET        - secret key de DigitalOcean Spaces
#   DO_SPACES_BUCKET        - nombre del bucket (crear uno dedicado a backups)
#   DO_SPACES_REGION        - ej. nyc3, sfo3, ams3
#   BACKUP_RETENTION_DAYS   - opcional, default 90

set -euo pipefail

: "${SUPABASE_DB_URL:?Falta SUPABASE_DB_URL}"
: "${BACKUP_ENCRYPTION_KEY:?Falta BACKUP_ENCRYPTION_KEY}"
: "${DO_SPACES_KEY:?Falta DO_SPACES_KEY}"
: "${DO_SPACES_SECRET:?Falta DO_SPACES_SECRET}"
: "${DO_SPACES_BUCKET:?Falta DO_SPACES_BUCKET}"
: "${DO_SPACES_REGION:?Falta DO_SPACES_REGION}"

RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-90}"
TIMESTAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
WORKDIR="$(mktemp -d)"
DUMP_FILE="$WORKDIR/supabase-${TIMESTAMP}.dump"
ENCRYPTED_FILE="${DUMP_FILE}.gpg"
ENDPOINT="https://${DO_SPACES_REGION}.digitaloceanspaces.com"
REMOTE_PATH="s3://${DO_SPACES_BUCKET}/supabase-backups/supabase-${TIMESTAMP}.dump.gpg"

cleanup() {
    # Nunca dejar el dump sin cifrar en disco, pase lo que pase.
    rm -rf "$WORKDIR"
}
trap cleanup EXIT

echo "[backup] Dumpeando Supabase (formato custom, comprimido)..."
pg_dump "$SUPABASE_DB_URL" --format=custom --no-owner --no-privileges --file="$DUMP_FILE"

DUMP_SIZE=$(du -h "$DUMP_FILE" | cut -f1)
echo "[backup] Dump generado: $DUMP_SIZE"

echo "[backup] Cifrando con AES-256..."
gpg --batch --yes --passphrase "$BACKUP_ENCRYPTION_KEY" --symmetric --cipher-algo AES256 \
    -o "$ENCRYPTED_FILE" "$DUMP_FILE"
rm -f "$DUMP_FILE"

echo "[backup] Subiendo a DigitalOcean Spaces ($REMOTE_PATH)..."
AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" \
AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
aws s3 cp "$ENCRYPTED_FILE" "$REMOTE_PATH" --endpoint-url "$ENDPOINT"

echo "[backup] Verificando que el objeto subido existe y tiene tamaño > 0..."
REMOTE_SIZE=$(AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
    aws s3api head-object --endpoint-url "$ENDPOINT" \
    --bucket "$DO_SPACES_BUCKET" --key "supabase-backups/supabase-${TIMESTAMP}.dump.gpg" \
    --query 'ContentLength' --output text)

if [ -z "$REMOTE_SIZE" ] || [ "$REMOTE_SIZE" -eq 0 ]; then
    echo "[backup] ERROR: el objeto subido no existe o tiene tamaño 0. Backup considerado FALLIDO."
    exit 1
fi
echo "[backup] Confirmado en remoto: $REMOTE_SIZE bytes."

echo "[backup] Limpiando backups con más de $RETENTION_DAYS días..."
CUTOFF_EPOCH=$(date -u -d "-${RETENTION_DAYS} days" +%s 2>/dev/null || date -u -v-"${RETENTION_DAYS}"d +%s)

AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
aws s3api list-objects-v2 --endpoint-url "$ENDPOINT" --bucket "$DO_SPACES_BUCKET" \
    --prefix "supabase-backups/" --query 'Contents[].{Key:Key,Modified:LastModified}' --output json \
| node -e "
const data = JSON.parse(require('fs').readFileSync(0, 'utf8')) || [];
const cutoff = new Date($CUTOFF_EPOCH * 1000);
for (const obj of data) {
    if (new Date(obj.Modified) < cutoff) console.log(obj.Key);
}
" | while read -r OLD_KEY; do
    if [ -n "$OLD_KEY" ]; then
        echo "[backup] Borrando backup viejo: $OLD_KEY"
        AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
        aws s3 rm "s3://${DO_SPACES_BUCKET}/${OLD_KEY}" --endpoint-url "$ENDPOINT"
    fi
done

echo "[backup] ✅ Backup independiente completado: supabase-${TIMESTAMP}.dump.gpg"
