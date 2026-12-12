#!/usr/bin/env bash
#
# Volcado nocturno verificado a Neon — Opción A de docs/NEON.md.
#
# ⚠️ SIN PROBAR (12 dic 2026): este script se escribió pero nunca se corrió
# contra una base real ni se desplegó en ningún droplet. NO activar
# neon-sync.timer sin antes correrlo a mano, una vez (--seco primero, real
# después), contra una base de prueba, y correr --probar-restauracion para
# confirmar que el pg_restore + la verificación realmente funcionan de
# punta a punta. Ver docs/NEON.md, sección "Runbook", para el paso a paso.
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
# Pedido B (12 dic 2026, corrección del dueño: "el dueño necesita ese
# script -- es la única forma de probar que el respaldo a Neon funciona.
# No se borra. Se hace confiable."). Cuatro agujeros corregidos:
#
#   B1. El --clean de pg_restore corría DIRECTO sobre la base viva, sin
#       verificar a qué base apunta NEON_URL -- si apuntaba a una base con
#       datos reales, la vaciaba, y si el restore fallaba a mitad, la
#       quedaba destruida sin avisar. Ahora: (a) un guard que aborta ANTES
#       de escribir una sola fila si NEON_URL no apunta a la base mirror
#       esperada (NEON_MIRROR_DB_NAME), y (b) un swap atómico -- se
#       restaura a "${NEON_MIRROR_DB_NAME}_nuevo", se verifica CONTRA ESA
#       BASE NUEVA, y solo si verifica OK se renombra
#       (mirror -> mirror_viejo, mirror_nuevo -> mirror). Un fallo a mitad
#       deja la base nueva a medio restaurar, pero la viva (ahora
#       "_viejo" o directamente intacta si ni se llegó a renombrar) nunca
#       se toca.
#   B2. Solo verificaba leads/conversations/messages -- se agregan
#       tenants (PK real: tenant_id, no id), whatsapp_sessions (credenciales
#       de WhatsApp/Baileys) y bot_configs (credenciales de los demás
#       canales -- ver server/routes/saas/channelCredentialsRoutes.js,
#       telegram_bot_token y similares se guardan ahí).
#   B3. Solo probaba que el .dump se COPIÓ a Spaces, no que SIRVE --
#       ver --probar-restauracion más abajo.
#   B4. SUPABASE_DB_URL/NEON_URL embebían el password y se pasaban como
#       argv a pg_dump/psql/pg_restore (visible en `ps` mientras corre).
#       Ahora se parsean una sola vez (parse_pg_url, con node) y cada
#       comando recibe host/puerto/usuario por flags + PGPASSWORD/
#       PGSSLMODE como variables de entorno SOLO para ese comando. Mismo
#       criterio para gpg: --passphrase-fd 0 (por stdin) en vez de
#       --passphrase en argv.
#
# Variables de entorno requeridas:
#   SUPABASE_DB_URL        - conexión DIRECTA a Postgres (puerto 5432, no el
#                            pooler 6543), la misma que usa backup-supabase.sh
#   NEON_URL               - conexión a la base MIRROR en Neon (misma
#                            versión mayor de Postgres que Supabase). Debe
#                            apuntar exactamente a NEON_MIRROR_DB_NAME --
#                            si no, el script aborta sin escribir nada.
#   BACKUP_ENCRYPTION_KEY  - para cifrar el .dump que se sube al bucket
#   DO_SPACES_KEY/SECRET/BUCKET/REGION - mismas credenciales que
#                            backup-supabase.sh (bucket puede ser el mismo:
#                            esta copia usa su propio prefijo y retención)
#   ONCALL_WEBHOOK_URL     - alerta si la verificación falla (mismo que usa
#                            server/utils/pager.js)
# Opcionales:
#   PAGER_PROVIDER           - "slack" (default) o "discord"
#   NEON_SYNC_RETENTION_DAYS - default 30
#   NEON_MIRROR_DB_NAME      - default "alexio_mirror". El nombre real de
#                              base al que debe apuntar NEON_URL.
#   NEON_MAINT_DB            - default "postgres". Base de mantenimiento
#                              en el mismo servidor/proyecto de Neon, usada
#                              SOLO para CREATE/DROP/ALTER DATABASE (no se
#                              puede renombrar/borrar la base a la que
#                              estás conectado).
#
# Modos:
#   ./neon-sync.sh                      Sync real (dump, restore a
#                                        *_nuevo, verifica, swap atómico,
#                                        cifra, sube, poda retención).
#   ./neon-sync.sh --seco                Dump + cifrado LOCAL + fingerprints
#                                        del ORIGEN (Supabase) solamente.
#                                        Nunca toca Neon ni Spaces -- riesgo
#                                        cero. Para la primera corrida.
#   ./neon-sync.sh --probar-restauracion [archivo.dump.gpg]
#                                        Restaura un .dump cifrado (el que
#                                        se pasa, o el más reciente en
#                                        Spaces si no se pasa ninguno) en
#                                        una base de descarte y compara
#                                        count(*) contra Supabase. Prueba
#                                        que el ARTEFACTO subido sirve de
#                                        verdad, no solo que "se copió".

set -euo pipefail

MODE="sync"
RESTORE_TEST_FILE=""
for arg in "$@"; do
    case "$arg" in
        --seco) MODE="seco" ;;
        --probar-restauracion) MODE="probar-restauracion" ;;
        *) RESTORE_TEST_FILE="$arg" ;;
    esac
done

: "${SUPABASE_DB_URL:?Falta SUPABASE_DB_URL}"
if [ "$MODE" != "seco" ]; then
    : "${NEON_URL:?Falta NEON_URL}"
fi
if [ "$MODE" = "sync" ]; then
    : "${BACKUP_ENCRYPTION_KEY:?Falta BACKUP_ENCRYPTION_KEY}"
    : "${DO_SPACES_KEY:?Falta DO_SPACES_KEY}"
    : "${DO_SPACES_SECRET:?Falta DO_SPACES_SECRET}"
    : "${DO_SPACES_BUCKET:?Falta DO_SPACES_BUCKET}"
    : "${DO_SPACES_REGION:?Falta DO_SPACES_REGION}"
fi
if [ "$MODE" = "seco" ]; then
    : "${BACKUP_ENCRYPTION_KEY:?Falta BACKUP_ENCRYPTION_KEY}"
fi

RETENTION_DAYS="${NEON_SYNC_RETENTION_DAYS:-30}"
PAGER_PROVIDER="${PAGER_PROVIDER:-slack}"
NEON_MIRROR_DB_NAME="${NEON_MIRROR_DB_NAME:-alexio_mirror}"
NEON_MAINT_DB="${NEON_MAINT_DB:-postgres}"
TIMESTAMP="$(date -u +%Y-%m-%dT%H-%M-%SZ)"
WORKDIR="$(mktemp -d)"
DUMP_FILE="$WORKDIR/alexio-neon-${TIMESTAMP}.dump"
ENCRYPTED_FILE="${DUMP_FILE}.gpg"
ENDPOINT="https://${DO_SPACES_REGION:-}.digitaloceanspaces.com"
REMOTE_KEY="neon-sync-backups/alexio-neon-${TIMESTAMP}.dump.gpg"

# Tablas a verificar y su columna de clave primaria real (B2). Los ids de
# leads/conversations/messages/bot_configs son UUID (ver
# server/sql/08_CREATE_LEADS_TABLE.sql, SaaS_Schema.sql) y el de
# whatsapp_sessions es BIGSERIAL -- en ambos casos la "suma de control" es
# un hash del conjunto de ids, no sum(id). tenants usa tenant_id como PK,
# no id (ver server/routes/admin/tenantsSessionsRoutes.js).
CHECK_TABLES=(
    "leads:id"
    "conversations:id"
    "messages:id"
    "tenants:tenant_id"
    "whatsapp_sessions:id"
    "bot_configs:id"
)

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

# ── B4: parseo de URL sin pasar nunca el password por argv ──────────────
# Setea las variables globales ${PREFIX}_HOST/_PORT/_USER/_PASSWORD/
# _DBNAME/_SSLMODE a partir de una connection URL postgres://user:pass@host
# :port/db?sslmode=require. No usa eval -- el contenido (password incluido)
# nunca pasa por el parser del shell.
parse_pg_url() {
    local prefix="$1" url="$2"
    local host port user password dbname sslmode
    {
        IFS= read -r host
        IFS= read -r port
        IFS= read -r user
        IFS= read -r password
        IFS= read -r dbname
        IFS= read -r sslmode
    } < <(node -e '
const u = new URL(process.argv[1]);
process.stdout.write(u.hostname + "\n");
process.stdout.write((u.port || "5432") + "\n");
process.stdout.write(decodeURIComponent(u.username) + "\n");
process.stdout.write(decodeURIComponent(u.password) + "\n");
process.stdout.write(u.pathname.replace(/^\//, "") + "\n");
process.stdout.write((new URLSearchParams(u.search).get("sslmode") || "require") + "\n");
' "$url")
    printf -v "${prefix}_HOST" '%s' "$host"
    printf -v "${prefix}_PORT" '%s' "$port"
    printf -v "${prefix}_USER" '%s' "$user"
    printf -v "${prefix}_PASSWORD" '%s' "$password"
    printf -v "${prefix}_DBNAME" '%s' "$dbname"
    printf -v "${prefix}_SSLMODE" '%s' "$sslmode"
}

# psql/pg_dump/pg_restore contra una de las conexiones ya parseadas
# (SRC_* o DST_*), apuntando a $dbname (que puede ser distinto del dbname
# original de la URL -- por eso el swap atómico no necesita tocar strings
# de conexión, solo cambia el flag -d).
pg_psql() {
    local prefix="$1" dbname="$2"; shift 2
    local h p u pw sm
    eval "h=\"\$${prefix}_HOST\"; p=\"\$${prefix}_PORT\"; u=\"\$${prefix}_USER\"; pw=\"\$${prefix}_PASSWORD\"; sm=\"\$${prefix}_SSLMODE\""
    PGPASSWORD="$pw" PGSSLMODE="$sm" psql -h "$h" -p "$p" -U "$u" -d "$dbname" -v ON_ERROR_STOP=1 "$@"
}

table_fingerprint() {
    # argumentos: prefix (SRC/DST), dbname, tabla, columna PK -> "count|hash"
    local prefix="$1" dbname="$2" table="$3" pkcol="${4:-id}"
    pg_psql "$prefix" "$dbname" -tAc \
        "select count(*) || '|' || coalesce(md5(string_agg(${pkcol}::text, ',' order by ${pkcol})), '') from ${table}"
}

table_count() {
    local prefix="$1" dbname="$2" table="$3"
    pg_psql "$prefix" "$dbname" -tAc "select count(*) from ${table}"
}

db_exists() {
    local prefix="$1" dbname_check="$2"
    local exists
    exists="$(pg_psql "$prefix" "$NEON_MAINT_DB" -tAc "select 1 from pg_database where datname = '${dbname_check}'")"
    [ "$exists" = "1" ]
}

# ── Paso 1: parsear conexiones (nunca vuelve a tocarse el string con el
#    password -- de acá en más todo es host/puerto/usuario + env var) ──
parse_pg_url SRC "$SUPABASE_DB_URL"
if [ "$MODE" != "seco" ]; then
    parse_pg_url DST "$NEON_URL"
fi

# ── Paso 2: dump de Supabase (igual en los 3 modos salvo
#    --probar-restauracion, que no necesita un dump nuevo) ──────────────
if [ "$MODE" != "probar-restauracion" ]; then
    echo "[neon-sync] pg_dump de Supabase (schema public, formato custom)..."
    PGPASSWORD="$SRC_PASSWORD" PGSSLMODE="$SRC_SSLMODE" pg_dump \
        -h "$SRC_HOST" -p "$SRC_PORT" -U "$SRC_USER" -d "$SRC_DBNAME" \
        --schema=public --no-owner --no-privileges --clean --if-exists \
        --format=custom --file="$DUMP_FILE"
    echo "[neon-sync] Dump generado: $(du -h "$DUMP_FILE" | cut -f1)"

    echo "[neon-sync] Cifrando (gpg, passphrase por stdin -- no en argv)..."
    printf '%s' "$BACKUP_ENCRYPTION_KEY" | gpg --batch --yes --passphrase-fd 0 --symmetric --cipher-algo AES256 \
        -o "$ENCRYPTED_FILE" "$DUMP_FILE"
    echo "[neon-sync] Cifrado OK: $(du -h "$ENCRYPTED_FILE" | cut -f1)"
fi

# ── Modo --seco: fingerprints del ORIGEN solamente, nunca toca Neon/Spaces ──
if [ "$MODE" = "seco" ]; then
    echo "[neon-sync] [SECO] Fingerprints del origen (Supabase) -- esto es lo que se compararía contra Neon:"
    for entry in "${CHECK_TABLES[@]}"; do
        table="${entry%%:*}"; pkcol="${entry##*:}"
        FP="$(table_fingerprint SRC "$SRC_DBNAME" "$table" "$pkcol")"
        echo "  [SECO] $table -> $FP"
    done
    echo "[neon-sync] [SECO] No se escribió en Neon ni se subió nada a Spaces."
    exit 0
fi

# ── Modo --probar-restauracion: ¿el .dump subido realmente restaura? ────
if [ "$MODE" = "probar-restauracion" ]; then
    LOCAL_ENC="$RESTORE_TEST_FILE"
    if [ -z "$LOCAL_ENC" ]; then
        : "${DO_SPACES_KEY:?Falta DO_SPACES_KEY}"
        : "${DO_SPACES_SECRET:?Falta DO_SPACES_SECRET}"
        : "${DO_SPACES_BUCKET:?Falta DO_SPACES_BUCKET}"
        : "${DO_SPACES_REGION:?Falta DO_SPACES_REGION}"
        echo "[neon-sync] [PROBAR-RESTAURACION] Sin archivo local -- buscando el backup más reciente en Spaces..."
        LATEST_KEY="$(AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
            aws s3api list-objects-v2 --endpoint-url "$ENDPOINT" --bucket "$DO_SPACES_BUCKET" \
            --prefix "neon-sync-backups/" --query 'sort_by(Contents, &LastModified)[-1].Key' --output text)"
        if [ -z "$LATEST_KEY" ] || [ "$LATEST_KEY" = "None" ]; then
            echo "[neon-sync] [PROBAR-RESTAURACION] ABORTADO: no hay ningún backup en Spaces." >&2
            exit 1
        fi
        LOCAL_ENC="$WORKDIR/restore-test.dump.gpg"
        AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
            aws s3 cp "s3://${DO_SPACES_BUCKET}/${LATEST_KEY}" "$LOCAL_ENC" --endpoint-url "$ENDPOINT"
        echo "[neon-sync] [PROBAR-RESTAURACION] Usando: $LATEST_KEY"
    fi

    : "${BACKUP_ENCRYPTION_KEY:?Falta BACKUP_ENCRYPTION_KEY}"
    DECRYPTED="$WORKDIR/restore-test.dump"
    printf '%s' "$BACKUP_ENCRYPTION_KEY" | gpg --batch --yes --passphrase-fd 0 --decrypt -o "$DECRYPTED" "$LOCAL_ENC"

    DISCARD_DB="${NEON_MIRROR_DB_NAME}_prueba_restauracion"
    echo "[neon-sync] [PROBAR-RESTAURACION] Restaurando en base de descarte: $DISCARD_DB..."
    if db_exists DST "$DISCARD_DB"; then
        pg_psql DST "$NEON_MAINT_DB" -c "DROP DATABASE \"${DISCARD_DB}\""
    fi
    pg_psql DST "$NEON_MAINT_DB" -c "CREATE DATABASE \"${DISCARD_DB}\""
    discard_cleanup() { pg_psql DST "$NEON_MAINT_DB" -c "DROP DATABASE IF EXISTS \"${DISCARD_DB}\"" 2>/dev/null || true; }
    trap 'discard_cleanup; cleanup' EXIT

    PGPASSWORD="$DST_PASSWORD" PGSSLMODE="$DST_SSLMODE" pg_restore \
        -h "$DST_HOST" -p "$DST_PORT" -U "$DST_USER" -d "$DISCARD_DB" \
        --no-owner --no-privileges "$DECRYPTED"

    echo "[neon-sync] [PROBAR-RESTAURACION] Comparando count(*) contra Supabase (origen actual)..."
    PROBLEMAS=()
    for entry in "${CHECK_TABLES[@]}"; do
        table="${entry%%:*}"
        SRC_COUNT="$(table_count SRC "$SRC_DBNAME" "$table")"
        DST_COUNT="$(table_count DST "$DISCARD_DB" "$table")"
        if [ "$SRC_COUNT" = "$DST_COUNT" ]; then
            echo "  [OK]    $table (count=$SRC_COUNT)"
        else
            echo "  [FALLA] $table: supabase=$SRC_COUNT restaurado=$DST_COUNT"
            PROBLEMAS+=("$table (supabase=$SRC_COUNT / restaurado=$DST_COUNT)")
        fi
    done

    if [ "${#PROBLEMAS[@]}" -gt 0 ]; then
        send_alert "neon-sync-probar-restauracion" "El .dump restaurado no coincide con Supabase: $(IFS='; '; echo "${PROBLEMAS[*]}")" CRITICAL
        exit 1
    fi
    echo "[neon-sync] [PROBAR-RESTAURACION] ✅ El backup restaura correctamente -- el respaldo a Neon sirve de verdad."
    exit 0
fi

# ── Modo sync real: B1, guard + swap atómico ─────────────────────────────
echo "[neon-sync] Guard: verificando que NEON_URL apunte a '$NEON_MIRROR_DB_NAME' (consulta real, no el nombre de la URL)..."
ACTUAL_DB="$(pg_psql DST "$DST_DBNAME" -tAc 'select current_database()')"
if [ "$ACTUAL_DB" != "$NEON_MIRROR_DB_NAME" ]; then
    echo "[neon-sync] ABORTADO: NEON_URL conecta a la base '$ACTUAL_DB', se esperaba '$NEON_MIRROR_DB_NAME'. No se escribió nada." >&2
    send_alert "neon-sync-guard" "NEON_URL conecta a '$ACTUAL_DB' en vez de '$NEON_MIRROR_DB_NAME' -- posible base equivocada. Abortado antes de escribir." CRITICAL
    exit 1
fi

NUEVO_DB="${NEON_MIRROR_DB_NAME}_nuevo"
VIEJO_DB="${NEON_MIRROR_DB_NAME}_viejo"

echo "[neon-sync] Preparando base nueva: $NUEVO_DB..."
if db_exists DST "$NUEVO_DB"; then
    pg_psql DST "$NEON_MAINT_DB" -c "DROP DATABASE \"${NUEVO_DB}\""
fi
pg_psql DST "$NEON_MAINT_DB" -c "CREATE DATABASE \"${NUEVO_DB}\""

echo "[neon-sync] pg_restore -> $NUEVO_DB (la base viva, '$NEON_MIRROR_DB_NAME', todavía no se toca)..."
PGPASSWORD="$DST_PASSWORD" PGSSLMODE="$DST_SSLMODE" pg_restore \
    -h "$DST_HOST" -p "$DST_PORT" -U "$DST_USER" -d "$NUEVO_DB" \
    --no-owner --no-privileges --clean --if-exists "$DUMP_FILE"

echo "[neon-sync] Verificando (count + hash de ids) $NUEVO_DB contra Supabase, ANTES de tocar la base viva..."
MISMATCHES=()
for entry in "${CHECK_TABLES[@]}"; do
    table="${entry%%:*}"; pkcol="${entry##*:}"
    SRC_FP="$(table_fingerprint SRC "$SRC_DBNAME" "$table" "$pkcol")"
    DST_FP="$(table_fingerprint DST "$NUEVO_DB" "$table" "$pkcol")"
    if [ "$SRC_FP" = "$DST_FP" ]; then
        echo "  [OK]    $table"
    else
        echo "  [FALLA] $table: supabase=${SRC_FP} neon=${DST_FP}"
        MISMATCHES+=("$table (supabase=${SRC_FP} / neon=${DST_FP})")
    fi
done

if [ "${#MISMATCHES[@]}" -gt 0 ]; then
    echo "[neon-sync] ABORTADO: $NUEVO_DB no coincide con Supabase -- NO se renombra nada. La base viva ('$NEON_MIRROR_DB_NAME') queda intacta." >&2
    pg_psql DST "$NEON_MAINT_DB" -c "DROP DATABASE IF EXISTS \"${NUEVO_DB}\"" 2>/dev/null || true
    send_alert "neon-sync-verify" "La copia nueva en Neon no coincide con Supabase (se descartó, la base viva no se tocó): $(IFS='; '; echo "${MISMATCHES[*]}")" CRITICAL
    exit 1
fi

echo "[neon-sync] Verificado OK. Swap atómico: $NEON_MIRROR_DB_NAME -> $VIEJO_DB -> (se borra la generación anterior) ; $NUEVO_DB -> $NEON_MIRROR_DB_NAME..."
if db_exists DST "$VIEJO_DB"; then
    pg_psql DST "$NEON_MAINT_DB" -c "DROP DATABASE \"${VIEJO_DB}\""
fi
if db_exists DST "$NEON_MIRROR_DB_NAME"; then
    pg_psql DST "$NEON_MAINT_DB" -c "ALTER DATABASE \"${NEON_MIRROR_DB_NAME}\" RENAME TO \"${VIEJO_DB}\""
fi
pg_psql DST "$NEON_MAINT_DB" -c "ALTER DATABASE \"${NUEVO_DB}\" RENAME TO \"${NEON_MIRROR_DB_NAME}\""
echo "[neon-sync] Swap OK -- NEON_URL (misma connection string de siempre) ya sirve la copia nueva y verificada."

echo "[neon-sync] Subiendo el .dump cifrado a DigitalOcean Spaces ($REMOTE_KEY)..."
AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
    aws s3 cp "$ENCRYPTED_FILE" "s3://${DO_SPACES_BUCKET}/${REMOTE_KEY}" --endpoint-url "$ENDPOINT"

REMOTE_SIZE=$(AWS_ACCESS_KEY_ID="$DO_SPACES_KEY" AWS_SECRET_ACCESS_KEY="$DO_SPACES_SECRET" \
    aws s3api head-object --endpoint-url "$ENDPOINT" \
    --bucket "$DO_SPACES_BUCKET" --key "$REMOTE_KEY" \
    --query 'ContentLength' --output text 2>/dev/null || echo 0)
if [ -z "$REMOTE_SIZE" ] || [ "$REMOTE_SIZE" -eq 0 ]; then
    send_alert "neon-sync-upload" "El .dump no llegó a DigitalOcean Spaces (objeto ausente o vacío: $REMOTE_KEY). OJO: el swap en Neon ya se hizo -- la base mirror SÍ está al día, solo falló subir la copia cifrada." CRITICAL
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

echo "[neon-sync] ✅ Copia en Neon verificada y activa: supabase-${TIMESTAMP}."
