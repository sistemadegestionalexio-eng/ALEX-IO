#!/usr/bin/env bash
# Protocolo Fénix -- Fase 0.2 / Fase 3: reconstruir un droplet perdido y
# reengancharlo al Load Balancer existente, sin comandos improvisados
# durante el incidente. Ver DISASTER_RECOVERY_PROTOCOL.md.
#
# Dos caminos, elegidos automáticamente según lo que haya disponible:
#   1. Rápido (1-3 min de boot): si existe un snapshot (DISASTER_RECOVERY_SNAPSHOT_ID),
#      lo usa como imagen -- ya tiene Docker + el repo + dependencias instaladas.
#   2. Lento (varios minutos, apt-get + build de imágenes Docker desde cero):
#      si no hay snapshot, arranca de Ubuntu base + el mismo cloud-init que
#      usa infra/main.tf (infra/cloud-init.yml.tpl), para no mantener dos
#      versiones de la lógica de bootstrap.
#
# Requiere: doctl instalado y autenticado (`doctl auth init`), y las mismas
# variables de entorno que pide infra/README.md para el .env de producción.
#
# Uso (chmod +x opcional -- también corre con `bash`, mismo patrón que
# el resto de scripts/*.sh de este repo):
#   DROPLET_ENV_FILE=/ruta/al/.env.production \
#   DO_SSH_KEY_IDS=12345678 \
#   bash scripts/disaster-recovery.sh
#
# Variables opcionales:
#   DISASTER_RECOVERY_SNAPSHOT_ID   -- ID del snapshot de DO (si existe, camino rápido)
#   DO_REGION                       -- default nyc3
#   DO_DROPLET_SIZE                 -- default s-2vcpu-4gb
#   REPO_URL                        -- default el repo de ALEX IO
#   REPO_BRANCH                     -- default main
#   WORKER_ID                       -- default worker-recovery-<timestamp>
#   LB_NAME                         -- default alexio-lb (nombre del LB en infra/main.tf)
#   HEALTH_TIMEOUT_SECONDS          -- default 300

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

: "${DROPLET_ENV_FILE:?Falta DROPLET_ENV_FILE -- ruta al .env de producción (leerlo del vault de la Fase 0.3, no de un archivo en texto plano si se puede evitar)}"
: "${DO_SSH_KEY_IDS:?Falta DO_SSH_KEY_IDS -- fingerprint o ID de la SSH key cargada en la cuenta de DigitalOcean}"

DO_REGION="${DO_REGION:-nyc3}"
DO_DROPLET_SIZE="${DO_DROPLET_SIZE:-s-2vcpu-4gb}"
REPO_URL="${REPO_URL:-https://github.com/alexiosystems-del/saas-alex.io-v5.git}"
REPO_BRANCH="${REPO_BRANCH:-main}"
WORKER_ID="${WORKER_ID:-worker-recovery-$(date +%s)}"
LB_NAME="${LB_NAME:-alexio-lb}"
HEALTH_TIMEOUT_SECONDS="${HEALTH_TIMEOUT_SECONDS:-300}"
DROPLET_NAME="alexio-recovery-$(date +%Y%m%d-%H%M%S)"

log() { echo "[disaster-recovery] $(date '+%H:%M:%S') $*"; }
fail() { echo "[disaster-recovery] ERROR: $*" >&2; exit 1; }

command -v doctl >/dev/null 2>&1 || fail "doctl no está instalado. https://docs.digitalocean.com/reference/doctl/how-to/install/"
doctl account get >/dev/null 2>&1 || fail "doctl no está autenticado. Correr: doctl auth init"
[ -f "$DROPLET_ENV_FILE" ] || fail "No existe DROPLET_ENV_FILE: $DROPLET_ENV_FILE"

log "Iniciando reconstrucción de droplet ($DROPLET_NAME, worker_id=$WORKER_ID)..."

# --- Elegir imagen: snapshot (rápido) o Ubuntu base + cloud-init (lento) ---
if [ -n "${DISASTER_RECOVERY_SNAPSHOT_ID:-}" ]; then
  IMAGE="$DISASTER_RECOVERY_SNAPSHOT_ID"
  log "Usando snapshot $IMAGE (camino rápido, ~1-3 min de boot)."
  USER_DATA_FILE=""
else
  IMAGE="ubuntu-22-04-x64"
  log "No hay DISASTER_RECOVERY_SNAPSHOT_ID -- usando Ubuntu base + cloud-init (más lento, varios minutos: instala Docker y buildea las imágenes desde cero)."

  CLOUD_INIT_TEMPLATE="$REPO_ROOT/infra/cloud-init.yml.tpl"
  [ -f "$CLOUD_INIT_TEMPLATE" ] || fail "No se encontró $CLOUD_INIT_TEMPLATE"

  ENV_B64="$(base64 -w0 "$DROPLET_ENV_FILE" 2>/dev/null || base64 "$DROPLET_ENV_FILE" | tr -d '\n')"

  USER_DATA_FILE="$(mktemp)"
  sed \
    -e "s#\${repo_url}#${REPO_URL}#g" \
    -e "s#\${repo_branch}#${REPO_BRANCH}#g" \
    -e "s#\${worker_id}#${WORKER_ID}#g" \
    -e "s#\${env_content}#${ENV_B64}#g" \
    "$CLOUD_INIT_TEMPLATE" > "$USER_DATA_FILE"
fi

# --- Crear el droplet ---
CREATE_ARGS=(
  compute droplet create "$DROPLET_NAME"
  --region "$DO_REGION"
  --size "$DO_DROPLET_SIZE"
  --image "$IMAGE"
  --ssh-keys "$DO_SSH_KEY_IDS"
  --tag-names "alexio,app,production,recovery"
  --wait
  --format ID --no-header
)
if [ -n "$USER_DATA_FILE" ]; then
  CREATE_ARGS+=(--user-data-file "$USER_DATA_FILE")
fi

log "Creando droplet en DigitalOcean..."
DROPLET_ID="$(doctl "${CREATE_ARGS[@]}")"
[ -n "$DROPLET_ID" ] || fail "doctl no devolvió un droplet ID"
log "Droplet creado: ID=$DROPLET_ID"

[ -n "${USER_DATA_FILE:-}" ] && rm -f "$USER_DATA_FILE"

DROPLET_IP="$(doctl compute droplet get "$DROPLET_ID" --format PublicIPv4 --no-header)"
[ -n "$DROPLET_IP" ] || fail "No se pudo obtener la IP pública del droplet $DROPLET_ID"
log "IP pública: $DROPLET_IP"

# --- Esperar a que /health responda (bootstrap del snapshot o del cloud-init) ---
log "Esperando /health en http://$DROPLET_IP:3000/health (timeout ${HEALTH_TIMEOUT_SECONDS}s)..."
DEADLINE=$((SECONDS + HEALTH_TIMEOUT_SECONDS))
until curl -fsS -m 5 "http://$DROPLET_IP:3000/health" >/dev/null 2>&1; do
  if [ "$SECONDS" -ge "$DEADLINE" ]; then
    fail "El droplet $DROPLET_ID ($DROPLET_IP) no respondió /health en ${HEALTH_TIMEOUT_SECONDS}s. Revisar manualmente por SSH antes de reintentar (no queda enganchado al Load Balancer)."
  fi
  sleep 5
done
log "/health OK."

# --- Enganchar al Load Balancer existente ---
LB_ID="$(doctl compute load-balancer list --format ID,Name --no-header | awk -v n="$LB_NAME" '$2==n {print $1}')"
if [ -z "$LB_ID" ]; then
  log "ADVERTENCIA: no se encontró un Load Balancer llamado '$LB_NAME'. El droplet quedó sano pero NO está sirviendo tráfico todavía."
  log "Si este es el único droplet disponible (pérdida total), hay que apuntar el DNS directo a $DROPLET_IP:"
  log "  node \"$REPO_ROOT/scripts/cloudflare-dns.js\" update api.alexio.online $DROPLET_IP"
else
  log "Enganchando droplet $DROPLET_ID al Load Balancer $LB_NAME ($LB_ID)..."
  doctl compute load-balancer add-droplets "$LB_ID" --droplet-ids "$DROPLET_ID"
  log "Hecho. El Load Balancer ya puede rutear tráfico a este droplet en cuanto pase su propio healthcheck (hasta ~30s más, según infra/main.tf)."
  log "Si el Load Balancer sigue con la misma IP de siempre, NO hace falta tocar el DNS (Fase 4, punto 2 del protocolo)."
fi

log "Reconstrucción completa: droplet=$DROPLET_ID ip=$DROPLET_IP worker_id=$WORKER_ID"
