# ALEX IO — todo lo que falta

Estado al 8 de diciembre de 2026, **actualizado al 12 de diciembre**: ítems 1,
2, 4, 5 y 7 ya resueltos del todo (`✅ HECHO`); el 6 quedó resuelto por
completo con esta misma actualización. **Solo el ítem 3 sigue realmente
abierto**: el dueño aprobó correr la migración de credenciales. La clave que
hace falta (`SUPABASE_SERVICE_ROLE_KEY`) **ya existe, configurada en
Render** -- lo que falta es correr el script desde ahí, no conseguir la
clave (ver el ítem). El resto del documento es el original -- cada ítem dice
qué falta, cómo se comprueba y qué riesgo tiene.

El objetivo es que ALEX IO **salga a vender** con el resto de VibeCloud el 30/12.

---

## Lo que ya está, para no volver a mirarlo

- **Exportación de clientes a CSV**: hecho por el otro chat.
- **Cifrado de credenciales**: existe (`utils/encryptionHelper`), y las sesiones
  guardan `credentials_encrypted`. Cuatro servicios lo descifran así:
  `JSON.parse(decrypt(session.credentials_encrypted))`.
- **Alertas de lead caliente**: existen (`hotLeadAlertService.js`, dispara con
  `score >= 60` y `hot_alerted` para no repetir), con webhook y respaldo por
  correo (`ownerNotifyService`).
- **70 archivos de test** en el servidor.

---

## 1. El tipo de `creds` (2 minutos) — ✅ HECHO (11 dic 2026)

**`tests/encryptionHelper.test.js`**, commit `5a23e39`. Deja fijo el camino
real (`encrypt` → `JSON.parse(decrypt(...))`) y verifica que el resultado sea
un objeto con las claves intactas, incluida una estructura anidada.

**Qué se verificó:** `creds` es un **objeto**, no un string. Siempre se asigna con
`JSON.parse(decrypt(...))`:

```
connectorDiagnostics.js:520     creds = JSON.parse(decrypt(session.credentials_encrypted));
ghlOAuth.js:108                 currentCreds = JSON.parse(decrypt(ownedSession.credentials_encrypted));
leadsAndBroadcast.js:76         creds = JSON.parse(decrypt(s.credentials_encrypted));
```

**Qué se hizo:** `tests/encryptionHelper.test.js` (commit `5a23e39`) cifra un
objeto conocido, lo lee por el mismo camino que el código real y verifica que
las claves estén, estructuras anidadas incluidas.

**Riesgo si no se hace:** bajo, pero es el tipo de cosa que se rompe una sola vez
y cuesta un día encontrar.

## 2. Un mensaje real en español por WhatsApp (5 minutos) — ✅ HECHO Y APROBADO (12 dic 2026, por el dueño)

**Qué se hizo:** el dueño probó las cinco conversaciones reales por WhatsApp y
las aprobó. Esto también cierra la mitad manual del ítem 5 (misma prueba).

**Riesgo si no se hace:** alto. Es lo único que ve el cliente final.

## 3. Migrar las 3.113 filas a cifrado (30 minutos + el script) — ⛔ APROBADO, BLOQUEADO (12 dic 2026)

**`server/scripts/migrar-credenciales-a-cifrado.js`** + `server/tests/migrarCredencialesACifrado.test.js`,
commit `92e800c` (PR #11). Implementa las 6 reglas pedidas: `--seco` por
defecto, round-trip real antes de escribir, copia previa, por tandas,
idempotente.

**El dueño aprobó correrla de verdad (12 dic 2026).** El script usa el
cliente de Supabase (`@supabase/supabase-js`) y necesita `SUPABASE_URL` +
`SUPABASE_SERVICE_ROLE_KEY` en el entorno. **La clave ya existe -- está
configurada en Render, donde corre el servidor real.** El entorno de este
repo local/sandbox no tiene acceso a las variables de entorno de Render (solo
tiene `SUPABASE_DB_URL` directo a Postgres, usado por `neon-sync.sh`, y la
clave pública/anon del frontend) -- por eso no se pudo correr desde acá.

**Cómo correrla**: desde la pestaña Shell del servicio en el dashboard de
Render (ahí las variables de entorno reales ya están cargadas):

```bash
cd server
node scripts/migrar-credenciales-a-cifrado.js             # --seco primero, mirar los números
node scripts/migrar-credenciales-a-cifrado.js --aplicar    # recién después de confirmar que el seco se ve bien
```

**Qué hay que escribir:**

1. Contar antes: cuántas filas tienen credenciales en claro y cuántas cifradas.
2. **Dry-run**: recorrer, cifrar en memoria, descifrar de vuelta y comparar. Si una
   sola no vuelve igual, abortar sin escribir.
3. **Copia previa** de la tabla (o de las filas afectadas) en un archivo, antes de
   escribir nada.
4. Escribir por tandas, con el conteo al final.
5. **Re-ejecutable**: correrlo dos veces no debe cifrar dos veces (lo ya cifrado se
   detecta y se saltea).

**Cómo se comprueba:** después de correrlo, el conteo de "en claro" da **0**, el de
"cifradas" da el total, y el bot sigue contestando en una conversación real.

**Riesgo si no se hace:** alto y silencioso. Una fila mal cifrada **pierde la
sesión de WhatsApp de ese comercio**, y no hay forma de recuperarla: hay que volver
a vincular el número.

**Regla:** con dinero o clientes reales de por medio, esto se corre **primero en
una base de prueba**, no en producción.

## 4. Test cruzado por HTTP entre dos comercios (1 hora) — ✅ HECHO

**`tests/crossTenantHttpBoundary.test.js`**. Round-trip HTTP real contra
endpoints de lectura por `:id`: pedir el recurso de otro tenant da 404, nunca
sus datos ni un 200 vacío.

**Qué se probó**, con sesión real del comercio A contra datos del comercio B:

**Endpoints mínimos:**

| Endpoint | Esperado con el id de otro comercio |
|---|---|
| `GET /api/leads/:id` | 404 |
| `PATCH /api/leads/:id` | 404 |
| `GET /api/conversations/:id` | 404 |
| `POST /api/instances/:id/messages` | 403 o 404 |
| `GET /api/analytics?...` | solo datos de A |

**Cómo se comprueba:** ningún 200 con datos de B, y **tampoco un 200 vacío** (eso
puede significar que la consulta no filtró).

**Riesgo si no se hace:** medio-alto. Es el tipo de error que se descubre cuando un
cliente ve los leads de otro.

## 5. Que el bot no pida datos de contacto (1 hora) — **el más importante** — ✅ HECHO Y APROBADO (12 dic 2026)

**`tests/alexBrainTenantPrompt.test.js`** verifica que la regla está en el
prompt (`Nunca le pidas al cliente su teléfono, celular, WhatsApp o correo`).
Las cinco conversaciones reales por WhatsApp (ítem 2) ya se probaron y el
dueño las aprobó -- confirmado en vivo, no solo en el texto del prompt.

El bot de un comercio le habla al **cliente final de ese comercio**. Si le pide el
teléfono o el correo "para pasarle al vendedor", hace dos cosas malas: **pide un
dato que ya tiene** (está en WhatsApp) y **hace que el cliente sienta que habla con
un robot de telemarketing**.

**Riesgo si no se hace:** **alto y no es de software.** Pedir datos personales de
forma insistente en WhatsApp es la vía rápida a que el número del comercio quede
**bloqueado por la plataforma**, y el bloqueo **no se apela**. Perder el número es
perder el canal de venta.

## 6. Alerta de lead caliente con destinatario (15 minutos) — ✅ HECHO (12 dic 2026)

**Qué se hizo:**

1. `services/hotLeadAlertService.js` ya no marca `hot_alerted = true` si no
   hay `webhook_url` ni `owner_email` configurados -- se reintenta cuando se
   configure un destinatario (ver `hayDestinatario` en el código). Esto era
   lo más grave: antes, la alerta se perdía y el lead quedaba marcado para
   siempre, sin volver a saltar.
2. `POST /saas/channels/:channel/activate` (`channelOverviewRoutes.js`) avisa
   en la respuesta si el canal queda activado sin destinatario -- es la única
   "configuración del comercio" real que puede dejarlo así (no existe un
   formulario separado para `owner_email`/`webhook_url`: se setean solos en
   los flujos de conexión por OAuth).
3. `LeadCard.jsx` (panel del CRM) muestra un badge 🔥 "Lead caliente" cuando
   `hot_alerted` es verdadero -- antes solo se sabía por correo/webhook.

**Cómo se comprueba:** comercio sin webhook y sin correo, lead que supera 60 →
**no** se marca `hot_alerted` y queda un registro; al configurar el correo, la
próxima evaluación avisa.

**Riesgo si no se hace:** medio. Un lead caliente es la venta que estaba por
cerrarse: si la alerta se pierde, se pierde la venta.

## 7. Gemini con crédito (5 minutos, requiere pagar) — ✅ HECHO (12 dic 2026, aprobado por el dueño)

**Qué se hizo:** el dueño cargó crédito. Sin verificación de código posible
desde acá -- es un dato de la cuenta de Gemini, no algo que se vea en el
repo.

**Riesgo si no se hace:** alto. El bot deja de contestar bien **el día que más
gente le escribe**.

## 8. Modo solo-envío (1 día)

**Qué falta:** la función **no existe**: `send_only` no aparece en el código. Es una
función nueva, no un arreglo.

**Para qué sirve:** que el comercio use ALEX IO **solo para mandar** mensajes
(campañas, avisos) sin que el bot conteste las respuestas. Sirve para comercios que
ya tienen a una persona atendiendo y solo quieren la herramienta de envío.

**Qué hay que definir antes de escribir código:**

1. ¿El bot sigue leyendo los mensajes entrantes? (para métricas, sí; para
   contestar, no)
2. ¿Qué ve el cliente? ¿Un aviso de que el número no recibe respuestas
   automáticas? **Debe verlo**: un número que no contesta nunca parece caído.
3. ¿Se puede activar por horario (solo-envío de 9 a 18)?
4. ¿Cómo se avisa al comercio de que tiene mensajes sin leer?

**Riesgo si no se hace:** bajo para el 30/12. **Es una función comercial, no un
bloqueo del lanzamiento.**

---

## El orden, y por qué

| Orden | Ítem | Tiempo | Bloquea el 30/12 | Estado (12 dic) |
|---|---|---|---|---|
| **1** | **5. Prompt sin datos de contacto** | 1 h | **sí, por riesgo de ban** | ✅ hecho y aprobado |
| **2** | **3. Migración de credenciales** | 30 min + script | sí (seguridad) | 🟡 aprobada -- falta correrla desde Render (ahí está la clave) |
| **3** | 7. Gemini con crédito | 5 min + pago | sí | ✅ hecho |
| **4** | 1. Test de `creds` | 2 min | no | ✅ hecho |
| **5** | 4. Test cruzado por HTTP | 1 h | no, pero es barato | ✅ hecho |
| **6** | 6. Alerta con destinatario | 15 min | no | ✅ hecho |
| **7** | 2. Prueba real por WhatsApp | 5 min | no, pero **es lo único que ve el cliente** | ✅ hecho y aprobado |
| **8** | 8. Solo-envío | 1 día | **no: fuera de alcance** | sin empezar (fuera de alcance) |

**Lo único que de verdad queda para el 30/12**: correr la migración de
credenciales (ítem 3) desde la Shell del servicio en Render, donde
`SUPABASE_SERVICE_ROLE_KEY` ya está configurada -- `--seco` primero,
`--aplicar` después de ver los números. Todo lo demás ya está resuelto o
fuera de alcance a propósito.

## Lo que no se toca antes del 30/12

- **`send_only`**: función nueva, fuera de alcance.
- **Refactors del prompt** más allá de la regla de contacto.
- **Cambios en el esquema** de la base: con clientes reales, no.

## Lo que necesito para ejecutar

| Dato | Para qué | Estado |
|---|---|---|
| Crédito de Gemini | ítem 7 | ✅ resuelto (12 dic 2026) |
| Confirmación de que el número de prueba no es un cliente real | ítems 2 y 5 | ✅ resuelto -- el dueño ya probó y aprobó |
| Correr el script desde la Shell de Render | ítem 3 -- el script ya existe, está aprobado para correr, y la clave ya está en Render | 🟡 falta ejecutarlo ahí |

---

## Pendiente abierto (12 dic 2026): sacar `--test-concurrency=1`

`package.json` (`server/`) corre los tests con `--test-concurrency=1` desde
el PR que arregló la suite flaky. Es una **muleta, no el arreglo real**: sin
el flag, la suite sigue flaky (verificado por el dueño: 1, 2 y 2 fallas en
tres corridas, con el conteo de tests variando entre 473 y 480 -- síntoma de
que `node --test` está perdiendo/matando un worker, no de un test roto). Con
el flag la suite es determinística pero tarda ~47s en vez de ~17s.

**Qué falta**: encontrar qué mata al worker cuando corre en paralelo (no es
el hang de NodeCache/node-cron que ya se arregló -- eso se confirmó
resuelto). Candidatos a investigar: contención de CPU/IO entre los ~19
procesos hijo corriendo a la vez en Windows, algún test que además de
mockear deja un handle real abierto, o un bug del test runner de Node en
Windows con muchos workers concurrentes. **Hasta que se resuelva, no sacar
el flag.**
