# ALEX IO — todo lo que falta

Estado al 8 de diciembre de 2026, **actualizado al 12 de diciembre**: los
ítems 1 y 4 ya se resolvieron del todo (`✅ HECHO`, con el commit); el 3, el 5
y el 6 tienen una parte hecha y otra que sigue abierta (marcados `🟡`). El
resto del documento es el original -- cada ítem dice qué falta, cómo se
comprueba y qué riesgo tiene.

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

## 2. Un mensaje real en español por WhatsApp (5 minutos)

**Qué falta:** confirmar que el bot contesta en español con el prompt actual, en
una conversación real, no en tests.

**Cómo se comprueba:** mandar cinco mensajes y mirar la respuesta:

1. "hola, ¿tenés stock?" → responde y no inventa stock.
2. "¿cuánto sale?" → si no sabe el precio, **no lo inventa**.
3. "quiero hablar con una persona" → deriva.
4. "ok" → no repite el saludo ni reinicia el guion.
5. Un audio de voz → transcribe y contesta (si está habilitado).

**Riesgo si no se hace:** alto. Es lo único que ve el cliente final.

## 3. Migrar las 3.113 filas a cifrado (30 minutos + el script) — ✅ HECHO (11 dic 2026, script; falta correrlo)

**`server/scripts/migrar-credenciales-a-cifrado.js`** + `server/tests/migrarCredencialesACifrado.test.js`,
commit `92e800c` (PR #11). Implementa las 6 reglas pedidas: `--seco` por
defecto, round-trip real antes de escribir, copia previa, por tandas,
idempotente. **El script existe y está probado con mocks -- correrlo de
verdad contra las 3.113 filas reales sigue pendiente** (primero en una base
de prueba, como dice la regla de abajo).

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

## 5. Que el bot no pida datos de contacto (1 hora) — **el más importante** — 🟡 regla+test HECHOS, falta la prueba real

**`tests/alexBrainTenantPrompt.test.js`** ya verifica que la regla está en el
prompt (`Nunca le pidas al cliente su teléfono, celular, WhatsApp o correo`).
**Lo que sigue pendiente**: las cinco conversaciones reales por WhatsApp (ver
ítem 2, es la misma prueba) para confirmar que el bot respeta la regla en
vivo, no solo en el texto del prompt.

El bot de un comercio le habla al **cliente final de ese comercio**. Si le pide el
teléfono o el correo "para pasarle al vendedor", hace dos cosas malas: **pide un
dato que ya tiene** (está en WhatsApp) y **hace que el cliente sienta que habla con
un robot de telemarketing**.

**Qué sigue abierto:** las cinco conversaciones reales donde se confirme que el
bot no pide contacto en vivo (la mitad automatizada -- que la regla esté en el
prompt -- ya la cubre el test).

**Riesgo si no se hace:** **alto y no es de software.** Pedir datos personales de
forma insistente en WhatsApp es la vía rápida a que el número del comercio quede
**bloqueado por la plataforma**, y el bloqueo **no se apela**. Perder el número es
perder el canal de venta.

## 6. Alerta de lead caliente con destinatario (15 minutos) — 🟡 parte 1 HECHA, faltan 2 y 3

**Qué se hizo:** `services/hotLeadAlertService.js` ya no marca
`hot_alerted = true` si no hay `webhook_url` ni `owner_email` configurados --
se reintenta cuando se configure un destinatario (ver `hayDestinatario` en el
código). Esto era lo más grave: antes, sin destinatario, la alerta se perdía
y el lead quedaba marcado para siempre, sin volver a saltar.

**Qué sigue abierto:**

1. Al guardar la configuración del comercio, avisar si un lead caliente va a quedar
   sin destinatario.
2. Dejar visible en el panel el lead caliente, no solo por correo.

**Cómo se comprueba:** comercio sin webhook y sin correo, lead que supera 60 →
**no** se marca `hot_alerted` y queda un registro; al configurar el correo, la
próxima evaluación avisa.

**Riesgo si no se hace:** medio. Un lead caliente es la venta que estaba por
cerrarse: si la alerta se pierde, se pierde la venta.

## 7. Gemini con crédito (5 minutos, requiere pagar)

**Qué falta:** la clave de Gemini existe, pero **sin crédito la IA no responde** y
el bot se queda sin cerebro (o cae al respaldo, según cómo esté configurado).

**Cómo se comprueba:** una respuesta del bot que requiera IA, con el proveedor
real, y el error 429 (sin cuota) ausente de los logs.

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
| **1** | **5. Prompt sin datos de contacto** | 1 h | **sí, por riesgo de ban** | 🟡 regla+test hechos, falta la prueba real |
| **2** | **3. Migración de credenciales** | 30 min + script | sí (seguridad) | 🟡 script hecho, falta correrlo contra las 3.113 filas reales |
| **3** | 7. Gemini con crédito | 5 min + pago | sí | abierto (depende del dueño) |
| **4** | 1. Test de `creds` | 2 min | no | ✅ hecho |
| **5** | 4. Test cruzado por HTTP | 1 h | no, pero es barato | ✅ hecho |
| **6** | 6. Alerta con destinatario | 15 min | no | 🟡 lo grave resuelto, faltan 2 avisos menores |
| **7** | 2. Prueba real por WhatsApp | 5 min | no, pero **es lo único que ve el cliente** | abierto (requiere conversación real) |
| **8** | 8. Solo-envío | 1 día | **no: fuera de alcance** | sin empezar (fuera de alcance) |

**Lo que de verdad queda para el 30/12**: correr la migración de credenciales
contra la base real (ítem 3), las cinco conversaciones reales por WhatsApp
(ítems 2 y 5, es la misma prueba), y el crédito de Gemini (ítem 7, pago del
dueño). Los 2 avisos menores que le faltan al ítem 6 no bloquean el 30/12. El
resto ya está resuelto o fuera de alcance.

## Lo que no se toca antes del 30/12

- **`send_only`**: función nueva, fuera de alcance.
- **Refactors del prompt** más allá de la regla de contacto.
- **Cambios en el esquema** de la base: con clientes reales, no.

## Lo que necesito para ejecutar

| Dato | Para qué |
|---|---|
| Crédito de Gemini | ítem 7 |
| Confirmación de que el número de prueba no es un cliente real | ítems 2 y 5 |
| Acceso a una base de prueba para la migración | ítem 3 -- el script ya existe, falta correrlo **primero ahí, antes** de producción |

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
