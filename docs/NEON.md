# Replicar la base de ALEX IO contra Neon

Estado al 12 de diciembre de 2026. **Opción A escrita, pero NUNCA ejecutada
contra una base real.** El dueño preguntó directamente si esto se había
corrido alguna vez: no hay ninguna evidencia de que sí (sin commit previo,
`NEON_URL` no aparece en ningún otro lado del repo, sin logs). Un script de
replicación sin probar es peor que no tenerlo -- da la sensación de que hay
respaldo cuando no se sabe si funciona. **No activar `neon-sync.timer` sin
antes correr `neon-sync.sh` a mano, una vez, contra una base de prueba.**

`scripts/neon-sync.sh`
+ `scripts/neon-sync.service`/`.timer` + `scripts/setup-neon-sync-cron.sh`, mismo
patrón que el backup independiente ya existente (`scripts/backup-supabase.sh`,
Fase 0.5 de `DISASTER_RECOVERY_PROTOCOL.md`): corre como systemd timer en el
droplet, nunca en el proceso de la app. Todas las noches: `pg_dump` de
`SUPABASE_DB_URL` (`--schema=public`) → `pg_restore` a `NEON_URL` → verifica
`leads`/`conversations`/`messages` (conteo + hash de los ids — son UUID, no se
puede usar `sum(id)`) → si no coincide, avisa por `ONCALL_WEBHOOK_URL` (mismo
webhook que `server/utils/pager.js`) → el `.dump` se cifra y sube además a
DigitalOcean Spaces (prefijo propio `neon-sync-backups/`, retención de 30 días,
independiente de los 90 días del backup de desastre existente).

**No cambia nada de lo que ya advertía este documento**: `SUPABASE_URL` sigue
sin tocarse, no existe `DATABASE_URL`, y la copia de Neon sigue siendo solo
para recuperar datos o reportear — nunca para levantar la app.

**Variables de entorno nuevas** (en `/etc/alexio-neon-sync.env` del droplet,
ver `scripts/setup-neon-sync-cron.sh`): `NEON_URL` es la única realmente nueva.
`SUPABASE_DB_URL`, `BACKUP_ENCRYPTION_KEY`, `DO_SPACES_*` y `ONCALL_WEBHOOK_URL`
son las mismas credenciales que ya existen para el backup independiente.

Falta por hacer, fuera de este cambio: crear el proyecto en Neon (misma versión
mayor de Postgres que Supabase) y cargar `NEON_URL` — es tarea del dueño. La
restauración de prueba mensual sigue siendo manual (`restore-supabase-backup.sh`
sirve también para probar un `.dump` de `neon-sync-backups/`).

---

## Lo primero, porque cambia todo el plan

**ALEX IO no se conecta a Postgres.** Se conecta a **Supabase por su API REST**
(`@supabase/supabase-js`), con `SUPABASE_URL` y una service key. **No existe
`DATABASE_URL` en el proyecto.**

De ahí sale la conclusión que hay que entender antes de empezar:

> **Una copia de los datos en Neon sirve para respaldar y para reportar. NO sirve
> para levantar ALEX IO si Supabase se cae.**

Porque la aplicación no habla Postgres: habla la API de Supabase, que además de
tablas da autenticación, permisos (RLS), almacenamiento de archivos y el endpoint
REST. Un `pg_dump` restaurado en Neon tiene **los datos**, no **la plataforma**.

**Lo que sí resuelve Neon:** tener los datos en un lugar propio, conhistorial,
para (a) recuperar algo que se borró, (b) hacer reportes pesados sin cargar
producción, (c) no depender de un solo proveedor para la copia.

## Las tres opciones

| Opción | Qué da | RPO (cuánto se puede perder) | Complejidad |
|---|---|---|---|
| **A. Volcado nocturno a Neon** | copia completa, verificada | hasta 24 h | **baja** |
| **B. Replicación lógica a Neon** | copia casi en vivo | segundos | **alta**, con trampas |
| **C. Neon como base principal** | — | — | **no aplica a ALEX IO** |

**C no aplica**: habría que reescribir todas las consultas del proyecto, que hoy
son llamadas a la API de Supabase. Es un proyecto aparte, no una tarea.

### Recomendación para el 30/12: **A**

Volcado nocturno con verificación. Cubre lo que hace falta (recuperar datos, tener
copia propia) y **no agrega una pieza que se pueda romper sola** justo antes de
salir a vender.

**B se hace después**, si algún día hace falta un RPO de segundos. Abajo está todo
lo que hay que resolver antes.

---

## Opción A — volcado nocturno a Neon

### Paso 1: la conexión a Supabase

En Supabase → **Settings → Database → Connection string**. Hay que usar la
**conexión directa** (`db.<proyecto>.supabase.co:5432`), **no la del pooler**.
El pooler (puerto 6543) no permite `pg_dump` con consistencia.

Guardar la contraseña **en el gestor de secretos**, no en un archivo del repo.

### Paso 2: la base en Neon

1. Crear el proyecto en Neon. **La misma versión mayor de Postgres que Supabase**
   (hoy 15 o 16: verificarlo en el panel de Supabase). Restaurar un dump de 16 en
   un 15 falla.
2. Crear la base `alexio_replica` y un rol dueño.
3. Guardar la cadena de conexión.

### Paso 3: el volcado

Cada noche, desde una máquina con `pg_dump` (o un cron en Render):

```bash
pg_dump "$SUPABASE_DIRECT_URL" \
  --no-owner --no-privileges --clean --if-exists \
  --schema=public \
  -Fc -f alexio_$(date +%F).dump

pg_restore --no-owner --no-privileges --clean --if-exists \
  -d "$NEON_URL" alexio_$(date +%F).dump
```

- **`--schema=public`**: es donde están las tablas de la aplicación. El esquema
  `auth` de Supabase **no se replica** (ver la sección de trampas).
- `--clean --if-exists`: deja la copia igual al original, sin arrastrar filas
  borradas. **Sin esto, la copia crece y muestra datos que ya no existen.**
- Guardar además el `.dump` **fuera de Neon** (un bucket): Neon es una copia, no
  el respaldo del respaldo.

### Paso 4: verificación automática (esto es lo que la convierte en respaldo)

Un respaldo que no se verifica no es un respaldo. Después de restaurar:

1. **Conteo de filas por tabla** en Supabase y en Neon. Tienen que coincidir.
2. **Suma de control** de dos o tres tablas grandes (por ejemplo
   `sum(id)` y `count(*)` de `leads`, `conversations`, `messages`).
3. Si algo no coincide, **falla ruidosamente**: un correo o un mensaje al panel,
   no un `warning` en un log que nadie lee.

**Frecuencia:** mismo cron, después del restore. Sin esto, el día que haga falta
la copia, se descubre que llevaba un mes vacía.

### Paso 5: retención

- Neon: solo el estado del día (se sobreescribe).
- Bucket: **30 días** de `.dump`. Es el historial de verdad.
- **Una restauración de prueba por mes**: borrar una fila de prueba en el original,
  recuperarla del dump, verificar.

---

## Opción B — replicación lógica (casi en vivo)

Solo si hace falta un RPO de segundos. **Cuatro cosas tienen que estar bien o no
funciona:**

1. **Supabase con replicación lógica habilitada** (Settings → Database → Logical
   Replication), y la conexión **directa**, no el pooler.
2. **Neon como suscriptor**: `CREATE SUBSCRIPTION ... CONNECTION '<supabase>'`.
   Neon tiene que ser Postgres de la **misma versión mayor o superior**.
3. **Neon no puede suspenderse.** Si el compute se apaga por inactividad, el
   suscriptor se desconecta y la replicación se atrasa o se corta. Hay que
   **desactivar el auto-suspend** (o ponerlo en horas) en el panel de Neon.
   **Verificar que el plan contratado lo permita: es el punto que más veces rompe
   esto.**
4. **Los cambios de esquema no se replican.** La replicación lógica copia filas,
   no `ALTER TABLE`. Cada migración hay que **aplicarla también en Neon**, o el
   suscriptor se rompe en el primer cambio de columna.

**Y dos que se olvidan:**

- **Las secuencias no se replican.** Si algún día Neon pasa a ser principal, los
  `nextval` arrancan de cero y chocan con los ids existentes. Hay que
  resincronizarlas a mano.
- **Las tablas nuevas no se replican solas**: hay que agregarlas a la publicación.

### Cómo se comprueba que replica

1. Insertar una fila marcada en el original.
2. Esperar 5 segundos.
3. Verla en Neon.
4. Mirar `pg_stat_subscription` en Neon: `last_msg_receipt_time` no debe crecer más
   de unos segundos.

---

## Trampas de Supabase que hay que conocer

| Qué | Por qué importa |
|---|---|
| **El esquema `auth`** | Los usuarios viven ahí. **No se replica** con `--schema=public`. Si el día de mañana hace falta reconstruir el login, los usuarios **no están** en Neon |
| **RLS y políticas** | Viajan con el dump (`pg_dump` las incluye), pero **sin Supabase no se aplican**: no hay `auth.uid()`. En Neon los datos quedan sin control de acceso → **la base de Neon es tan sensible como la de producción** |
| **Extensiones** | `pgcrypto`, `pgjwt`, `pg_stat_statements`… Un restore puede fallar si Neon no las tiene. Se crean antes: `create extension if not exists ...` |
| **Storage** | **Los archivos no se copian** con la base. Si los clientes subieron imágenes o audios, eso vive en Supabase Storage y **necesita su propio respaldo** |
| **El pooler** | `pg_dump` contra el pooler da errores raros o timeouts. Siempre la conexión directa |

## Lo que hay que decidir antes de empezar

| Pregunta | Por qué |
|---|---|
| ¿Plan de Neon? | define si se puede evitar el auto-suspend (opción B) |
| ¿Versión de Postgres de Supabase? | restaurar 16 en 15 falla |
| ¿Dónde corre el cron? | Render (si hay un worker) o una máquina propia; **no** en el mismo dyno que la app |
| ¿A quién le llega la alerta si la verificación falla? | un respaldo que falla en silencio no existe |

## Lo que **no** hay que hacer

- **No** apuntar `SUPABASE_URL` a Neon. No es compatible: la API de Supabase no
  existe en Neon.
- **No** copiar el esquema `auth` sin plan: los usuarios no van a poder entrar
  igual, y el dump se rompe por dependencias.
- **No** usar la copia de Neon para escribir. Es una copia: si se escribe ahí, se
  pierde en el próximo restore.
