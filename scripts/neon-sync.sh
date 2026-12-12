#!/usr/bin/env bash
#
# Volcado nocturno verificado a Neon — Opción A de docs/NEON.md.
#
# ⚠️ SIN PROBAR (12 dic 2026): este script se escribió pero nunca se corrió
# contra una base real ni se desplegó en ningún droplet. NO activar
# neon-sync.timer sin antes correrlo a mano, una vez, contra una base de
# prueba, y confirmar que el pg_restore + la verificación realmente
# funcionan de punta a punta.
#
# IMPORTANTE (ver docs/NEON.md "Lo primero, porque cambia todo el plan"):
# ALEX IO habla con Supabase por su API REST, no por Postgres directo. Esta
# copia en Neon sirve para RECUPERAR DATOS o hacer REPORTES, nunca para
# levantar la app si Supabase se cae — no existe DATABASE_URL en el proyecto
# y SUPABASE_URL nunca debe apuntar a Neon.
#
# Corre aparte del proceso de la app (systemd timer, ver neon-sync.timer /
# setup-neon-sync-cron.sh), nunca en el mismo dyno/contenedor.
#
# Variables de entorno requeridas:
#   SUPABASE_DB_URL        - conexión DIRECTA a Postgres (puerto 5432, no el
#                            pooler 6543), la misma que usa backup-supabase.sh
#   NEON_URL               - conexión a la base en Neon (misma versión mayor
#                            de Postgres que Supabase)
#   BACKUP_ENCRYPTION_KEY  - para cifrar el .dump que se sube al bucket
#   DO_SPACES_KEY/SECRET/BUCKET/REGION - mismas credenciales que
#                            backup-supabase.sh (bucket puede ser el mismo:
#                            esta copia usa su propio prefijo y retención)
#   ONCALL_WEBHOOK_URL     - alerta si la verificación falla (mismo que usa
#                            server/utils/pager.js)
# Opcionales:
#   PAGER_PROVIDER         - "slack" (default) o "discord"
#   NEON_SYNC_RETENTION_DAYS - default 30

set -euo pipefail

: "${SUPABASE_DB_URL:?Falta SUPABASE_DB_URL}"
: "${NEON_URL:?Falta NEON_URL}"
: "${BACKUP_ENCRYPTION_KEY:?Falta BACKUP_ENCRYPTION_KEY}"
: "${DO_SPACES_KEY:?Falta DO_SPACES_KEY}"
: "${DO_SPACES_SECRET:?Falta DO_SPACES_SECRET}"
: "${DO_SPACES_BUCKET:?Falta DO_SPACES_BUCKET}"
: "${DO_SPACES_REGION:?Falta DO_SPACES_REGION}"

RETENTION_DAYS="${NEON_SYNC_RETENTION_DAYS:-30}"
PAGER_PROVIDER="${PAGER_PROVIDER:-slack}"
TIMESTAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
WORKDIR="$(mktemp -d)"
DUMP_FILE="$WORKDIR/alexio-neon-${TIMESTAMP}.dump"
ENCRYPTED_FILE="${DUMP_FILE}.gpg"
ENDPOINT="https://${DO_SPACES_REGION}.digitaloceanspaces.com"
REMOTE_KEY="neon-sync-backups/alexio-neon-${TIMESTAMP}.dump.gpg"

# Tablas grandes a verificar fila por fila (docs/NEON.md). Los ids son UUID
# (ver server/sql/08_CREATE_LEADS_TABLE.sql y SaaS_Schema.sql), así que la
# "suma de control" es un hash del conjunto de ids, no sum(id).
CHECK_TABLES=(leads conversations messages)

cleanup() {
    rm -rf "$WORKDIR"
}
trap cleanup EXIT

send_alert() {
    local type="$1" message="$2" severity="${3:-CRITICAL}"
    echo "[neon-sync] ALERTA ($severity) $type: $message" >&2
    if [ -z "${ONCALL_WEBHOOK_URL:-}" ] || [[ "$ONCALL_WEBHOOK_URL" != http* ]]; then
        echo "[neon-sync] ONCALL_WEBHOOK_URL no configurado -- no se pudo avisar." >&2
        return 0
    fi
    local emoji="🚨" text payload
    text="${emoji} *[ALEX IO - ${severity}]* ${type}
> ${message}"
    if [ "$PAGER_PROVIDER" = "discord" ]; then
        payload="$(node -e 'console.log(JSON.stringify({content: process.argv[1]}))' "$text")"
    else
        payload="$(node -e 'console.log(JSON.stringify({text: process.argv[1]}))' "$text")"
    fi
    curl -s -m 5 -X POST -H "Content-Type: application/json" -d "$payload" "$ONCALL_WEBHOOK_URL" >/dev/null || true
}

table_fingerprint() {
    # "count|hash" de una tabla por su conexión. Vacía -> "0|".
    local url="$1" table="$2"
    psql "$url" -v ON_ERROR_STOP=1 -tAc \
        "select count(*) || '|' || coalesce(md5(string_agg(id::text, ',' order by id)), '') from ${table}"
}

echo "[neon-sync] pg_dump de Supabase (schema public, formato custom)..."
pg_dump "$SUPABASE_DB_URL" --schema=public --no-owner --no-privileges --clean --if-exists \
    --format=custom --file="$DUMP_FILE"
echo "[neon-sync] Dump generado: $(du -h "$DUMP_FILE" | cut -f1)"

echo "[neon-sync] pg_restore -> Neon..."
pg_restore --no-owner --no-privileges --clean --if-exists --dbname="$NEON_URL" "$DUMP_FILE"

echo "[neon-sync] Verificando (count + hash de ids) en: ${CHECK_TABLES[*]}..."
MISMATCHES=()
for table in "${CHECK_TABLES[@]}"; do
    SRC="$(table_fingerprint "$SUPABASE_DB_URL" "$table")"
    DST="$(table_fingerprint "$NEON_URL" "$table")"
    if [ "$SRC" = "$DST" ]; then
        echo "  [OK]    $table"
    else
        echo "  [FALLA] $table: supabase=${SRC} neon=${DST}"
        MISMATCHES+=("$table (supabase=${SRC} / neon=${DST})")
    fi
done

echo "[neon-sync] Cifrando y subiendo el .dump a DigitalOcean Spaces ($REMOTE_KEY)..."
gpg --batch --yes --passphrase "$BACKUP_ENCRYPTION_KEY" --symmetric --cipher-algo AES256 \
    -o "$ENCRYPTED_FILE" "$DUMP_FILE"
AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
aws s3 cp "$ENCRYPTED_FILE" "s3://${DO_SPACES_BUCKET}/${REMOTE_KEY}" --endpoint-url "$ENDPOINT"

REMOTE_SIZE=$(AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
    aws s3api head-object --endpoint-url "$ENDPOINT" \
    --bucket "$DO_SPACES_BUCKET" --key "$REMOTE_KEY" \
    --query 'ContentLength' --output text 2>/dev/null || echo 0)
if [ -z "$REMOTE_SIZE" ] || [ "$REMOTE_SIZE" -eq 0 ]; then
    send_alert "neon-sync-upload" "El .dump no llegó a DigitalOcean Spaces (objeto ausente o vacío: $REMOTE_KEY)." CRITICAL
    exit 1
fi
echo "[neon-sync] Confirmado en remoto: $REMOTE_SIZE bytes."

echo "[neon-sync] Limpiando backups con más de $RETENTION_DAYS días en neon-sync-backups/..."
CUTOFF_EPOCH=$(date -u -d "-${RETENTION_DAYS} days" +%s 2>/dev/null || date -u -v-"${RETENTION_DAYS}"d +%s)
AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
aws s3api list-objects-v2 --endpoint-url "$ENDPOINT" --bucket "$DO_SPACES_BUCKET" \
    --prefix "neon-sync-backups/" --query 'Contents[].{Key:Key,Modified:LastModified}' --output json \
| node -e "
const data = JSON.parse(require('fs').readFileSync(0, 'utf8')) || [];
const cutoff = new Date($CUTOFF_EPOCH * 1000);
for (const obj of data) {
    if (new Date(obj.Modified) < cutoff) console.log(obj.Key);
}
" | while read -r OLD_KEY; do
    if [ -n "$OLD_KEY" ]; then
        echo "[neon-sync] Borrando backup viejo: $OLD_KEY"
        AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
        aws s3 rm "s3://${DO_SPACES_BUCKET}/${OLD_KEY}" --endpoint-url "$ENDPOINT"
    fi
done

if [ "${#MISMATCHES[@]}" -gt 0 ]; then
    send_alert "neon-sync-verify" "La copia en Neon no coincide con Supabase: $(IFS='; '; echo "${MISMATCHES[*]}")" CRITICAL
    exit 1
fi

echo "[neon-sync] ✅ Copia en Neon verificada: supabase-${TIMESTAMP}."
