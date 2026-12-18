# 🦅 PROTOCOLO FÉNIX v2: Plan de Recuperación ante Desastres (ALEX IO)

**Clasificación:** Confidencial / Crítico
**Infraestructura objetivo:** DigitalOcean (reemplaza a Render como plataforma primaria — este documento asume la migración ya en curso, ver `docs/expansion-plan.md` sección A)
**RTO (Recovery Time Objective):** 45 minutos — **objetivo real, no aspiracional**, sostenido por la arquitectura descrita abajo, no por suerte ni por rapidez manual
**RPO (Recovery Point Objective):** ~1-5 minutos, vía PITR de Supabase (plan Team/Enterprise) — **corrige la versión anterior de este documento, que asumía 24hs por pensar solo en backups diarios**

**Última actualización:** 8 julio 2026. Reemplaza la versión anterior (asumía Render como primario y VPS como plan de emergencia).

---

## Por qué 45 minutos ahora es un número real, no una promesa

La versión anterior de este documento prometía 45 minutos para *cualquier* desastre, incluyendo la caída total combinada de proveedor de hosting + base de datos — eso no es realista con una arquitectura de un solo servidor. La diferencia acá es de fondo: **en vez de prometer que vamos a reaccionar rápido después de que todo se caiga, la arquitectura evita que "todo se caiga" para empezar.**

Los 45 minutos dependen de 3 piezas de preparación que hay que tener armadas **en tiempos de paz**, no inventadas durante el incidente:

1. **Redundancia real** — 2 droplets de DigitalOcean corriendo el mismo contenedor detrás de un DO Load Balancer. Si se cae uno, el otro sigue sirviendo tráfico — RTO de ese escenario: **prácticamente cero**, ni siquiera llega a ser un "incidente".
2. **Automatización, no pasos manuales** — un script único que reconstruye el droplet desde una imagen/snapshot ya armada, no "instalar Docker a mano por SSH mientras el cliente espera".
3. **TTL de DNS bajo desde ya** — si hay que cambiar dónde apunta el dominio, la propagación tarda minutos, no horas, porque el TTL ya está en 300s desde antes del incidente, no se baja durante la emergencia.

Sin estas 3 cosas hechas de antemano, el RTO real vuelve a ser de horas, sin importar cuántos documentos digan "45 minutos".

---

## 🔄 Política: worker comprometido, sospechoso o en una plataforma no confiable => se reemplaza, no se repara

**Decisión del dueño (16 dic 2026), para que cualquier encargado sepa qué hacer sin tener que preguntar:**

Si un worker queda comprometido (hackeado), en una plataforma en la que ya no confiamos (ej. suspendido/bloqueado por el proveedor), o simplemente corriendo código viejo sin forma clara de actualizarlo en caliente — **la respuesta estándar es tratarlo como si hubiera sido un hackeo real:**

1. **Ese worker queda apagado para siempre.** No se intenta revivirlo, no se le paga al proveedor para reactivarlo, no se confía en él de nuevo.
2. **Se crea un worker nuevo, con los parches/fixes aplicados, en infraestructura que controlamos** (hoy: DigitalOcean) — build desde `main` actualizado, nunca copiando el estado del worker viejo.
3. **Se sube y se verifica que esté sano de forma aislada antes de recibir tráfico real.**
4. **El archivo/evidencia del worker viejo (configs, dumps, etc.) no se borra hasta que el worker nuevo esté realmente activo y sirviendo tráfico real** — recién ahí se limpia, nunca antes (para tener algo a lo que volver si el nuevo falla).

Precedente real que generó esta política: el 16 dic 2026, Render suspendió todos los servicios Node de la cuenta por agotar el pool de 750hs gratis compartidas. En vez de pagar para reactivarlos, se los dio de baja definitivamente y se migró el tráfico a droplets nuevos de DigitalOcean con el código al día (ver log de la prueba de continuidad en 0.6, y la Fase 1 de la migración real abajo).

---

## 🛑 FASE 0: PREPARACIÓN (hacer esto ahora, no durante un incidente)

Esta fase es la que realmente determina si los 45 minutos son ciertos. Nada de lo de abajo es opcional si el objetivo de RTO es en serio.

### 0.1 — Redundancia (elimina la mayoría de los "desastres" antes de que existan)
- [ ] 2 droplets de DigitalOcean (mínimo), misma imagen, corriendo `docker-compose` de este repo.
- [ ] DO Load Balancer al frente, health check apuntando a `/health`.
- [x] Confirmar que ambos droplets leen la misma base de Supabase (sin estado local crítico — ya es así: las sesiones de Baileys viven en `whatsapp_auth_state` en Supabase, no en disco local, confirmado en `services/useSupabaseAuthState.js`).

**✅ Herramienta construida (11 julio 2026):** `infra/` — Terraform que
crea los 2+ droplets y el Load Balancer por código, no a mano en el
dashboard. Cada droplet se auto-bootstrapea al crearse vía cloud-init:
instala Docker, clona el repo, escribe el `.env` y levanta
`docker-compose up -d`. Detalle importante que este Terraform resuelve:
`docker-compose.yml` trae `WORKER_ID=worker-01` hardcodeado — si los N
droplets lo usaran tal cual, todos se registrarían como el mismo worker
y romperían el contador `current_bots` por worker
(`server/sql/control_center_schema.sql`, el mismo que se arregló en
`routes/superadmin.js` esta sesión). El Terraform genera un
`docker-compose.override.yml` por droplet con un `WORKER_ID` único
(`worker-01`, `worker-02`, ...), mismo patrón que ya usa el repo para
staging.

```bash
cd infra
terraform init
terraform apply \
  -var="do_token=$DO_TOKEN" \
  -var="ssh_key_ids=[\"<fingerprint-o-id-de-tu-ssh-key-en-DO>\"]" \
  -var="env_file_content=$(cat /ruta/al/.env.production)"

# Salida: load_balancer_ip -- este es el valor a apuntar en Cloudflare
# (node scripts/cloudflare-dns.js update api.alexio.online <load_balancer_ip>)
```

Pendiente manual: no requiere pasos manuales de servidor, solo cargar
la SSH key en la cuenta de DO una vez y decidir de dónde sale
`env_file_content` en la práctica (ideal: leerlo del vault de 0.3, no
de un archivo en el disco del operador).

### 0.2 — Imagen/snapshot lista para reconstruir en minutos
- [ ] Crear un DO Droplet Snapshot (o una DO Image) con Docker + el repo ya clonado + dependencias del sistema instaladas. Reconstruir desde snapshot tarda 1-3 minutos, no los 10+ minutos de instalar todo desde cero.

**✅ Herramienta construida (11 julio 2026):** `scripts/disaster-recovery.sh`
— automatiza exactamente lo que pedía este punto: `doctl compute droplet
create` (desde snapshot si `DISASTER_RECOVERY_SNAPSHOT_ID` está seteado,
o desde Ubuntu base + el mismo `infra/cloud-init.yml.tpl` que usa el
Terraform de 0.1 si no hay snapshot todavía) → esperar boot → verificar
`/health` con timeout → enganchar el droplet nuevo al Load Balancer
existente (`doctl compute load-balancer add-droplets`) → avisar si hace
falta tocar el DNS (solo si el LB mismo también se perdió). Nada de
comandos improvisados durante el incidente.

```bash
DROPLET_ENV_FILE=/ruta/al/.env.production \
DO_SSH_KEY_IDS=<id-de-la-ssh-key-en-DO> \
DISASTER_RECOVERY_SNAPSHOT_ID=<id-del-snapshot>  # opcional, camino rápido
bash scripts/disaster-recovery.sh
```

Pendiente: el snapshot en sí (`- [ ]` de arriba) todavía no existe —
requiere un droplet ya corriendo (de `infra/`, aplicado) para tomarle la
foto. Hasta entonces, el script usa el camino lento (Ubuntu base +
cloud-init), que funciona pero tarda varios minutos más, no 1-3.

### 0.3 — Secretos accesibles sin depender de una persona
- [ ] Los secretos de producción (`.env`) en un vault real (1Password, Bitwarden, o el propio secret manager de DigitalOcean/Doppler) — accesible por más de una persona del equipo, no solo "el dueño tiene el .env guardado en su compu".
- [ ] Confirmar que el vault tiene los 69 secretos reales que usa el código (ver herramienta abajo) — no la lista genérica de antes.

**✅ Herramienta construida (11 julio 2026):** `scripts/list-required-secrets.js`
— se descubrió que `server/.env.example` está desactualizado (le faltan
Stripe, PayPal, MercadoPago, Discord, Anthropic, DeepSeek, Cloudflare,
wallets cripto y más, todos usados de verdad en el código). En vez de
mantener a mano otra lista que se pudre igual, este script escanea
`process.env.X` en todo `server/**/*.js` y clasifica cada variable por
heurística de nombre (contiene `SECRET`/`TOKEN`/`KEY`/`PASSWORD`/`WALLET`
→ secreto real; `PORT`/`NODE_ENV`/flags/URLs públicas → config operativa,
no necesita vault). Correr antes de repoblar el vault, no confiar en una
corrida vieja:

```bash
node scripts/list-required-secrets.js
```

Al 11 de julio 2026: 69 secretos reales, 75 de config operativa, 7 sin
clasificar automáticamente (revisar a mano — cosas como IDs de precio de
Stripe o el username de un bot, donde no es obvio si tratarlos como
secreto). El sesgo del script es conservador: un par de public keys
(`DISCORD_PUBLIC_KEY`, `TELNYX_PUBLIC_KEY`) quedan marcadas como
"secreto" aunque no lo son estrictamente — guardarlas en el vault de
todos modos no genera ningún problema, así que no valía la pena afinar
la heurística para ese caso.

### 0.4 — DNS preparado
- [ ] Dominio en Cloudflare (ya es así según `docs/expansion-plan.md`).
- [ ] **TTL del registro A/CNAME bajado a 300s (5 min) desde ahora**, no durante el incidente — si el TTL está en el default de 1h+, un cambio de IP puede tardar horas en propagar para algunos usuarios/DNS cacheados.

**✅ Herramienta construida (8 julio 2026):** `scripts/cloudflare-dns.js`
— habla con la API de Cloudflare en vez de requerir tocar el dashboard a
mano, tanto para esta preparación como para el corte real de DNS en la
Fase 4 de un incidente.

```bash
# Requiere CLOUDFLARE_API_TOKEN (token con permiso "Edit zone DNS" para
# el dominio, generado en Cloudflare -> Perfil -> API Tokens) y
# CLOUDFLARE_DOMAIN=alexio.online como variables de entorno.

# 1. Ver el estado actual de todos los records
node scripts/cloudflare-dns.js list

# 2. Bajar el TTL del record que apunta al backend (el que puede cambiar
#    de IP en un incidente real) -- si el record está "proxied" (nube
#    naranja), el script avisa que no aplica, Cloudflare ya lo maneja solo
node scripts/cloudflare-dns.js lower-ttl api.alexio.online 300
```

Durante un incidente real (Fase 4), el mismo script corta el DNS sin
clickear nada bajo presión:
```bash
node scripts/cloudflare-dns.js update api.alexio.online <nueva-ip-del-droplet>
```

**🔑 Política (16 dic 2026): los records de `alexio.online` y
`www.alexio.online` van por IP (tipo A), nunca por nombre de proveedor
(tipo CNAME).**

Hallazgo del corte real a worker-03 de hoy: ambos records estaban como
CNAME apuntando a `whatsapp-fullstack-1-yjao.onrender.com` (el hostname
que Render asigna a ese servicio específico). Eso ata el dominio a un
proveedor concreto — para mover el tráfico a cualquier otro lado (otro
droplet, otro datacenter, otro proveedor) hay que depender de que ese
hostname exista y resuelva, en vez de simplemente apuntar a la IP que
sea. Se cambiaron los dos records de CNAME a **A** apuntando directo a
`142.93.90.64` (worker-03), con proxy de Cloudflare (nube naranja)
activado igual que antes. De ahora en adelante, cualquier migración de
worker (DigitalOcean, otro datacenter, lo que sea) solo requiere
actualizar la IP del record A — nunca crear un CNAME nuevo hacia el
hostname del proveedor de turno.

Nota relacionada: con la nube naranja de Cloudflare activada, el modo
SSL/TLS tiene que ser **"Flexible"** mientras el origen (el droplet) no
tenga certificado propio para el dominio pelado — si se sube a "Full"
sin certificado real en el origen, Cloudflare no puede conectar
(521/525). Pendiente: subir a "Full" con un Origin CA Certificate de
Cloudflare cuando haya tiempo, para cifrar también el tramo
Cloudflare↔droplet.

### 0.5 — Backup independiente, fuera de Supabase (defensa en profundidad real)
PITR vive *dentro* de la infraestructura de Supabase — no protege si la cuenta de Supabase es comprometida o el proyecto se pierde a nivel proveedor. Para ese escenario específico:

**✅ Construido (8 julio 2026, ajustado el mismo día):** `scripts/backup-supabase.sh`
hace `pg_dump` en formato custom, lo cifra con AES-256 (`gpg`, cifrado
simétrico) y lo sube a DigitalOcean Spaces. Borra automáticamente
backups con más de 90 días (configurable vía `BACKUP_RETENTION_DAYS`).
Script de restauración simétrico: `scripts/restore-supabase-backup.sh`
(pide confirmación explícita escribiendo "RESTAURAR" antes de tocar
cualquier base — no es automático a propósito, restaurar es una
operación destructiva).

**Dónde corre (cambiado el 8 julio 2026):** el plan original era GitHub
Actions (`.github/workflows/backup-supabase.yml`), pero la cuenta de
GitHub tenía un bloqueo de facturación ("recent account payments have
failed or your spending limit needs to be increased") que impedía correr
*cualquier* Action, no solo esta. En vez de depender de resolver eso, se
movió a un **systemd timer corriendo directo en el droplet de
DigitalOcean** (`scripts/alexio-backup.service` + `.timer` +
`scripts/setup-backup-cron.sh` para instalarlo). Diario a las 08:00 UTC.

⚠️ **Nota honesta sobre independencia:** corriendo en GitHub Actions, el
backup era independiente tanto de Supabase como de nuestra propia
infraestructura de cómputo — la defensa más fuerte posible. Corriendo en
el propio droplet de DigitalOcean, **ya no es independiente de
DigitalOcean** — si la cuenta de DO se compromete o se pierde a nivel
proveedor, el droplet Y el backup podrían perderse juntos. Sigue siendo
independiente de Supabase específicamente (el escenario original que
motivó este punto), pero no es la defensa en profundidad completa. Si en
algún momento se resuelve el tema de facturación de GitHub, volver a
GitHub Actions (el workflow queda documentado acá, se puede recrear) es
estrictamente más seguro que el cron en el droplet.

- [ ] **Pendiente de activar** — correr en el droplet, una sola vez:
  ```bash
  sudo REPO_DIR=/opt/alexio /opt/alexio/scripts/setup-backup-cron.sh
  sudo nano /etc/alexio-backup.env   # completar los 6 valores reales
  sudo systemctl start alexio-backup.service   # probarlo ya, sin esperar a las 08:00 UTC
  journalctl -u alexio-backup.service -f
  ```
  Valores necesarios en `/etc/alexio-backup.env` (mismos que se hubieran
  usado en GitHub Secrets — nunca en el repo, nunca en este documento):
  `SUPABASE_DB_URL`, `BACKUP_ENCRYPTION_KEY`, `DO_SPACES_KEY`,
  `DO_SPACES_SECRET`, `DO_SPACES_BUCKET`, `DO_SPACES_REGION`.
- [ ] Confirmar que ese dump se puede restaurar en un Supabase nuevo desde cero — probarlo con `restore-supabase-backup.sh` contra un proyecto descartable, no asumirlo.

### 0.6 — Simulacro trimestral
- [ ] Cada 3 meses: ejecutar el protocolo completo contra un entorno de prueba (droplet + proyecto Supabase descartables) y medir el tiempo real. Si tarda más de 45 minutos, esta fase 0 tiene algo mal hecho — corregir ahí, no bajar la promesa de RTO en silencio.

#### Log — 16 dic 2026: prueba de continuidad en worker-03 (no es el simulacro trimestral completo)

**Contexto:** Render tenía suspendidos `whatsapp-fullstack`, `saas-alex-io-v5` y `worker-feba` por agotamiento del pool de horas gratis (ver incidente del mismo día). Se aprovechó la ventana para probar si `worker-03` (DigitalOcean, capacidad adicional, no parte de un Load Balancer) podía actualizarse y volver a levantar sin afectar producción.

**Hallazgo previo al test:** los contenedores `alexio-backend`/`alexio-frontend` de worker-03 ya estaban detenidos desde el 13 dic (salida limpia, código viejo). No había repo git en `/opt/alexio` — el despliegue real es por imagen Docker pre-armada (`docker save` → `scp` → `docker load`), no `git pull`.

**Bug encontrado y corregido en el camino:** `Dockerfile.frontend` fallaba al buildear desde cero (`npm ci` no instalaba el binario nativo de Rollup para Alpine/musl — bug conocido de npm, [npm/cli#4828](https://github.com/npm/cli/issues/4828)). Cambiado a `npm install`. Este bug habría bloqueado cualquier build fresco del frontend, no solo este test.

**Procedimiento ejecutado:**
1. Build local de `alexio-backend`/`alexio-frontend` desde `main` (commit `6cd9eba`, incluye la desvinculación de Moltbook).
2. `docker save` → tarball de 228MB → `scp` a worker-03.
3. Completadas 12 variables de entorno nuevas que worker-03 no tenía (Jarbi, UniFyPort, Intent Compiler, Zernio OAuth, etc.) — sin tocar `WORKER_ID=worker-03` ni `PORT=3000`.
4. `docker load` + `docker compose up -d` (sin rebuild, usando la imagen ya cargada).

**Resultado:**
- `alexio-backend`: `Up (healthy)` — pasó el healthcheck real (`/health/ready`, verifica Supabase + Redis + cola).
- `alexio-frontend`: `Up`, responde 200 en el puerto 8080.
- Confirmado 0 referencias a Moltbook en el código corriendo.
- `alexio.online` (producción, servida vía Render/Cloudflare) respondió HTTP 200 antes, durante y después del proceso — cero impacto.

**Aclaración importante — esto NO fue el simulacro de failover automático descrito en 0.1:** worker-03 es capacidad adicional, no un segundo nodo detrás de un DO Load Balancer (ese Load Balancer con 2 droplets, descrito arriba, todavía no existe en la práctica — solo el Terraform en `infra/` que lo crearía). Lo que se probó y confirmó es: **worker-03 puede actualizarse a código actual y recuperarse sano sin tocar ni afectar producción.** El simulacro real de "cae un droplet y el otro sigue sirviendo tráfico sin intervención" requiere primero construir el Load Balancer de 0.1.

#### Log — 18 dic 2026: migración real a cuenta nueva de Render (simulacro no planeado, forzado por el agotamiento de horas gratis)

**Contexto:** la cuenta vieja de Render (`alexiosystems-del`) tiene el pool de 750h gratis agotado hasta el **1/1/27**. En vez de esperar, el dueño decidió abrir una cuenta nueva (`sistemadegestionalexio-eng`) con un repo nuevo (`github.com/sistemadegestionalexio-eng/ALEX-IO`) para no perder tiempo de producción, usando esto como simulacro real de recovery.

**Procedimiento ejecutado:**
1. Push de `main` (commit `6cd9eba`) al repo nuevo — bloqueado primero por permisos (repo privado, cuenta de GitHub distinta a la que uso yo); resuelto agregando `alexiosystems-del` como colaborador.
2. Dueño creó manualmente el servicio backend (`ALEX-IO`, Node) en la cuenta nueva de Render, apuntando al repo nuevo — **no vía el Blueprint `render.yaml`** (que además tiene la URL del backend viejo hardcodeada en el servicio estático; no se usó esta vez, pero queda pendiente corregirlo si se usa Blueprint a futuro).
3. Verificado el backend nuevo sano: `https://alex-io-6uoh.onrender.com/health` → `{"status":"ok","db":true}`.
4. **Decisión del dueño:** no migrar el sitio estático del frontend a la cuenta nueva todavía — el static site de la cuenta vieja (`whatsapp-fullstack-1`) sigue funcionando (los sitios estáticos de Render no consumen el pool de horas que se agotó, solo los web services). Se optó por repuntar sus 2 env vars (`VITE_API_URL`, `VITE_RENDER_BACKEND_URL`) al backend nuevo y dejar que Render rebuildee solo.
5. Verificado el bundle del frontend reconstruido: tiene horneado `alex-io-6uoh.onrender.com`, confirmando que ya le pega al backend nuevo.

**Resultado:** cadena completa (frontend en cuenta vieja → backend en cuenta nueva) funcionando, sin esperar al reset del 1/1/27. **Tiempo real del cambio de env vars + rebuild del static site: ~20 segundos** (confirmado por el dueño).

**Intent Compiler migrado el mismo día (18 dic 2026):** repo fuente ubicado (`alexiosystems-del/intent-compiler`, público — Render puede desplegar directo desde ahí sin reconectar cuenta de GitHub). Desplegado como servicio Docker nuevo en la cuenta nueva (`intent-compiler-p4n9.onrender.com`). Se generó un `INTENT_COMPILER_SERVICE_KEY` nuevo (compartido entre este servicio y el backend de ALEX IO) y se cargó en ambos lados. **Bug propio encontrado en el camino:** el archivo con la key generada vía `openssl rand -hex | tr -d '\n'` dejaba un `\r` (CR) suelto al final (típico al generar en Git Bash sobre Windows) — `tr -d '\n'` no lo limpia, solo el `\n`. Causó `401 unauthorized` dos rondas seguidas hasta diagnosticarlo con `xxd`. Fix: generar con `printf '%s' "$(openssl rand -hex N)"` en vez de pipear a `tr`. Verificado con una llamada real a `/v1/compile` — pipeline completo (extractor Claude Haiku → defaults → gatekeeper → dialecto) funcionando end-to-end.

**Pendiente de esta migración (no cerrado):**
- Sitio estático del frontend sigue en la cuenta vieja — migrarlo a la cuenta nueva cuando no haya presión de tiempo, para no depender de ninguna cuenta de Render vieja.
- `worker-feba` (Render, partner FEBA) sigue sin migrar.

---

## 🚨 FASE 1: DECLARACIÓN DE EMERGENCIA (Minuto 0 al 3)

1. **Confirmar que el Load Balancer + ambos droplets están realmente caídos** (si solo cayó uno, esto no es un incidente de Fase 2+ — el otro droplet ya está sirviendo tráfico sin intervención).
2. **Comunicación estándar** en canales de soporte: *"Estamos realizando un mantenimiento crítico de infraestructura. El servicio se reanudará en los próximos 45 minutos."*
3. Abrir el vault de secretos (paso 0.3) — no hay que "extraer un .env de un cajón", el acceso ya está preparado.

---

## 🗄️ FASE 2: RESTAURACIÓN DE BASE DE DATOS (Minuto 3 al 20)

**Escenario normal (corrupción de datos / borrado accidental / migración mala) — el más común:**
1. Supabase Dashboard → Database → Backups → Point in Time Recovery → elegir el timestamp justo antes del incidente.
2. Disparar la restauración. **Esto es lo que más tarda de todo el protocolo** — proporcional al tamaño de la base, calculado en el simulacro trimestral (0.6), no adivinado.
3. Mientras se restaura (es asíncrono), seguir con Fase 3 en paralelo si el droplet no fue el problema.
4. Al terminar: la tabla `whatsapp_auth_state` se restaura junto con todo lo demás — **las sesiones de WhatsApp no se pierden**, los clientes no tienen que reescanear el QR (a diferencia de lo que asumía la versión anterior de este documento, que pensaba en sesiones solo-en-disco).

**Escenario cisne negro real (Supabase también comprometido/perdido):**
1. Crear proyecto Supabase nuevo.
2. Correr `server/sql/control_center_schema.sql` para recrear el esquema.
3. Restaurar desde el dump independiente (paso 0.5) — **este escenario específico no entra en el objetivo de 45 minutos**, es honestamente un evento de varias horas por la cantidad de piezas a reconstruir desde cero. Ver nota al final.

---

## 🚀 FASE 3: RECONSTRUCCIÓN DEL SERVIDOR (Minuto 3 al 30, en paralelo con Fase 2)

Solo si ambos droplets están realmente perdidos (no solo uno):

1. `DROPLET_ENV_FILE=<.env actualizado del vault> DO_SSH_KEY_IDS=<id> bash scripts/disaster-recovery.sh` (ver 0.2) — crea el droplet, espera `/health`, y lo engancha al Load Balancer existente automáticamente. Si cambiaron las credenciales de Supabase por ser un proyecto nuevo, actualizar `DROPLET_ENV_FILE` antes de correrlo.
2. El script ya verifica `/health` internamente antes de terminar — si falla, no engancha el droplet al LB y avisa por qué.

---

## 🖥️ FASE 4: DNS Y VERIFICACIÓN (Minuto 30 al 40)

1. Si el droplet nuevo tiene una IP distinta: `node scripts/cloudflare-dns.js update api.alexio.online <nueva-ip>` (no entrar al dashboard a mano). Con el TTL ya en 300s (paso 0.4), la propagación real toma minutos, no horas.
2. Si se restauró en el mismo Load Balancer/IP (droplet de reemplazo detrás del mismo LB), **este paso no es necesario** — es la ventaja real de la redundancia de la Fase 0.
3. Verificar `/health` y `/health/ready` desde afuera (no localhost) antes de dar el incidente por cerrado.

---

## 🔌 FASE 5: VERIFICACIÓN DE CANALES (Minuto 40 al 45)

1. **WhatsApp (Baileys):** con `whatsapp_auth_state` restaurado desde Supabase, los bots deberían reconectar solos al arrancar el proceso — verificar en el panel SuperAdmin que los bots vuelven a estado `online` sin intervención manual.
2. **Webhooks de pago (Stripe/MercadoPago/PayPal/etc.):** si el dominio no cambió (solo la IP detrás de Cloudflare), **no hay que tocar nada** en los proveedores de pago.
3. **Webhooks omnicanal (Meta/Telegram/LINE):** mismo caso — si el dominio se mantuvo, no requieren cambios.
4. Confirmar con un mensaje de prueba real a uno de los bots antes de cerrar el incidente.

---

## Resumen honesto de tiempos por escenario

| Escenario | RTO real | Nota |
|---|---|---|
| Se cae 1 de los 2 droplets | ~0 min | El Load Balancer ya redirige, no es un incidente de este protocolo |
| Corrupción de datos / borrado accidental (Supabase con PITR, droplets intactos) | **20-30 min** | Dominado por el tiempo de restauración de PITR, no por nuestros pasos |
| Se pierden ambos droplets, Supabase intacto | **35-45 min** | Con Fase 0 hecha (snapshot + script + DNS bajo) — este es el escenario que el "45 minutos" describe honestamente |
| Cisne negro real: Supabase Y droplets comprometidos/perdidos juntos | **3-6 horas** | No entra en el objetivo de 45 min — depende de reconstruir todo desde el dump independiente (0.5). Ningún documento debería prometer 45 minutos para este caso específico; prometerlo sería la falsa sensación de seguridad que este documento buscaba evitar. |

---
*Fin del Protocolo Fénix v2. Revisar y re-probar cada trimestre (paso 0.6) — un RTO nunca probado no es un RTO real.*
