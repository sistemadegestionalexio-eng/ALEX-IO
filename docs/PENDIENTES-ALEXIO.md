# ALEX IO — todo lo que falta

Estado al 8 de diciembre de 2026, **actualizado al 12 de diciembre**: ítems 1,
2, 3, 4, 5, 6 y 7 ya resueltos del todo (`✅ HECHO`). El ítem 3 (migración de
credenciales) se corrió de verdad contra producción el 12 dic: 0 filas en
claro, nada que migrar. El resto del documento es el original -- cada ítem
dice qué falta, cómo se comprueba y qué riesgo tiene.

El objetivo es que ALEX IO **salga a vender** con el resto de VibeCloud el 30/12.

---

## 0. BLOQUEANTE DEL 30/12 — YCloud: que cada comercio traiga su cuenta

**Decisión del dueño (12 dic 2026):** el modo por defecto pasa a ser **BYO** (cada
comercio conecta su cuenta de YCloud y paga su consumo directo). La cuenta de la
plataforma **queda solo para planes muy altos**.

**Por qué es bloqueante:** hoy la API key es global (`server/services/ycloudAdapter.js:35`
y `server/routes/ycloudWebhook.js:18`), así que **todos los comercios gastan contra
la cuenta del dueño**. Con clientes de 60-70 USD al mes, el costo de WhatsApp se
come el margen, y el dueño lo paga por adelantado.

### Lo que hay que construir

1. ✅ **HECHO (12 dic 2026). `YCloudAdapter`**: acepta `apiKey`/`mode` por
   sesión (`services/ycloudAdapter.js`). En modo `propia`, nunca cae al
   global: si falta la clave, revienta en el constructor con un mensaje
   claro.
2. ✅ **HECHO (12 dic 2026). Credenciales por comercio** en
   `whatsapp_sessions.credentials_encrypted` (`{ apiKey, webhookSecret }`),
   mismo patrón que los otros conectores. `routes/saas/ycloudRoutes.js`
   (`POST /ycloud/bind`) genera y guarda el secreto/token la primera vez, y
   los mantiene si el comercio reconecta.
3. ✅ **HECHO (12 dic 2026). Webhook por comercio**: `POST
   /api/webhooks/ycloud/:tenantToken` (`routes/ycloudWebhook.js`). Resuelve
   el comercio por el token antes de verificar, con 404 si no existe (sin
   intentar la firma) y 401 si la firma no coincide con el secreto de ese
   comercio. **Sin confirmar contra una cuenta YCloud real todavía**: asume
   que una cuenta propia de YCloud permite configurar URL y secreto de
   webhook propios desde su panel -- falta una prueba de punta a punta
   antes de anunciarlo a comercios reales (ver el comentario en
   `ycloudRoutes.js`).
4. ✅ **HECHO (12 dic 2026). Columna `ycloud_mode`** = `propia` |
   `plataforma` (`sql/87_YCLOUD_BYO_MODE.sql`, aplicar manualmente en
   Supabase). El modo `plataforma` queda bloqueado en el servidor
   (`403 YCLOUD_PLATFORM_MODE_NOT_ALLOWED`) para cualquier tenant que no
   sea `ENTERPRISE` o marca blanca (`isWhiteLabelUser`) -- Starter/Pro no
   pueden elegirlo ni por error. **"Plan a medida" no tiene flag propio
   todavía**: si hace falta esa excepción puntual, se cambia `ycloud_mode`
   a mano en Supabase para ese tenant (mismo criterio que otras excepciones
   manuales del proyecto, ver A17 en la memoria).
5. 🟡 **Pantalla "Conectar mi YCloud" -- primera versión hecha (12 dic
   2026), falta probarla con una cuenta YCloud real.** El popup de
   Embedded Signup de Meta queda igual; antes de abrirlo, el comercio elige
   "lo maneja la plataforma" (solo visible si el plan califica) o "traigo
   mi propia cuenta" (default) y pega su API Key. Al conectar en modo
   propia, se le muestra la URL del webhook y el secreto para pegar en SU
   panel de YCloud (`client/src/components/YCloudConnect.jsx`).
6. ✅ **HECHO (12 dic 2026). Los comercios que ya existen quedan en
   `plataforma`**: `ycloud_mode` nulo (todas las filas de hoy) se trata
   como `plataforma` en el código -- no hace falta tocarles la fila el día
   del deploy.
7. ✅ **HECHO (12 dic 2026). Tests**: `tests/ycloudAdapterByoFailClosed.test.js`,
   `tests/ycloudWebhookTenantToken.test.js`, `tests/ycloudBindByoMode.test.js` --
   cubren exactamente los 5 casos pedidos. Suite completa: 501/501 verde.

**Pendiente real para terminar el punto 0**: `sql/87_YCLOUD_BYO_MODE.sql`
✅ aplicado en Supabase producción (12 dic 2026, confirmado por el dueño:
"Success. No rows returned"). Falta probar el flujo de punta a punta
con una cuenta de YCloud real para confirmar que admite webhook propio
(punto 3/5). El **saldo prepago** (decisión 2 de abajo) ✅ **construido
(12 dic 2026)** -- ver detalle abajo. `sql/88_YCLOUD_WALLET_PREPAGO.sql`
✅ aplicado en Supabase producción (12 dic 2026, confirmado por el dueño:
"Success. No rows returned"). Falta que el dueño fije
`YCLOUD_WALLET_COST_PER_MESSAGE_CENTS` (en Render) antes de poder
habilitar la wallet para el primer comercio real -- sin esa variable,
`ycloudWalletService.js` bloquea los mensajes de cualquier tenant que se
habilite (fail-closed intencional, es plata).

**Criterio de terminado:** un comercio nuevo carga su API key, manda un mensaje
**con su cuenta** y el panel le dice a quién le factura YCloud.

### Decisiones del dueño (12 dic 2026)

1. **El partner trae su propia cuenta de YCloud.** Va como `propia`, con su
   marca, y solo se le factura la plataforma -- su volumen (el más alto de
   todos) nunca pasa por la cuenta del dueño. Esto habilita terminar el punto
   3 (webhook por comercio) también para partners, sin el caso especial que
   quedaba pendiente.

2. ✅ **HECHO (12 dic 2026). El modo `plataforma` no se resuelve con una
   cuota fija: es prepago con saldo.** Las cuentas altas (Enterprise, a
   medida, marca blanca) depositan dinero por adelantado y el consumo de
   WhatsApp se descuenta de ese saldo mensaje por mensaje, no por una cuota
   mensual que se resetea. Construido:
   - `sql/88_YCLOUD_WALLET_PREPAGO.sql`: `users.ycloud_wallet_enabled`
     (default FALSE, **opt-in explícito**) + `users.ycloud_wallet_balance_cents`
     + tabla `ycloud_wallet_ledger` (auditoría de cada depósito/débito) +
     dos RPCs atómicas (`ycloud_wallet_debit`, `ycloud_wallet_deposit` --
     mismo patrón que `increment_messages_used`, para no perder un
     descuento entre dos mensajes concurrentes del mismo comercio).
   - `server/services/ycloudWalletService.js`: resuelve si aplica (solo
     `ycloud_mode='plataforma'` Y `ycloud_wallet_enabled=true` -- para
     cualquier otro caso no hace nada) y debita con fail-closed si no hay
     `YCLOUD_WALLET_COST_PER_MESSAGE_CENTS` configurado o si la RPC falla
     (es plata, no una feature más: ante la duda, bloquea).
   - Endpoints de SUPERADMIN (`routes/superadmin/billingRoutes.js`):
     `GET/POST /api/superadmin/ycloud-wallet/:tenantId` (ver saldo+ledger),
     `.../enable` (habilita la wallet -- rechaza si el tenant no está en
     modo `plataforma`), `.../deposit` (carga saldo a mano -- **no hay
     pasarela de pago conectada todavía**, decisión pendiente del dueño
     sobre automatizarlo).
   - `GET /api/saas/ycloud-wallet` (`routes/saas/ycloudRoutes.js`): el
     propio comercio consulta su saldo.
   - **Aviso antes de agotarse**: igual que el 80%/90% de
     `messageLimit.js`, pero con un umbral derivado del costo (menos de
     ~50 mensajes de margen) en vez de un número inventado -- ver
     `maybeWarnLowBalance` en `ycloudWalletService.js`.
   - **IMPORTANTE -- por qué es opt-in y no automático**: los comercios
     `plataforma` que ya existen hoy (Enterprise/marca blanca reales, con
     bots funcionando) tienen `ycloud_wallet_enabled=false` por default.
     Si el débito se aplicara solo porque corrió el SQL, se les cortaría el
     WhatsApp a comercios reales sin aviso. El dueño tiene que habilitar la
     wallet y cargar un saldo inicial, comercio por comercio, antes de que
     el cobro por mensaje empiece a regir para ese caso puntual.
   - **No inventado**: el costo real por mensaje (`YCLOUD_WALLET_COST_PER_MESSAGE_CENTS`)
     no está definido en ningún lado todavía -- es una decisión de negocio
     real (cuánto cobra YCloud + margen) que falta que el dueño fije antes
     de habilitar la wallet para el primer comercio real.

3. ✅ **HECHO (12 dic 2026). El hallazgo técnico de "solo cuenta
   entrantes" queda resuelto para la wallet, sin tocar el contador viejo.**
   El contador que ya existía (`server/middleware/messageLimit.js`, función
   `checkMessageLimit` → RPC `increment_messages_used`) sigue tal cual,
   solo cuenta entrantes, y sigue siendo el correcto para el límite mensual
   de los planes BYO (Starter/Pro) -- ese es un concepto distinto. Para el
   saldo prepago se construyó un contador **aparte**
   (`ycloudWalletService.debitForMessageIfEnabled`, llamado con
   `direction: 'inbound'` desde `routes/ycloudWebhook.js` y con
   `direction: 'outbound'` desde `services/messageRouter.js` antes de
   `adapter.sendMessage`) -- cubre ambas direcciones, como pidió el dueño,
   sin mezclarlo con `increment_messages_used`.

## 0b. Copy de los planes

**La decisión del 12 dic cambia el copy, y hay que decirlo claro: el plan Pro ya
NO incluye WhatsApp.** Con BYO, el consumo lo paga el comercio directo a YCloud.
El "WhatsApp incluido, una sola factura" pasa a ser el argumento de
**Enterprise, a medida y marca blanca** -- el partner también es BYO ahora
(decisión del 12 dic, ver arriba), así que no entra en este grupo.

**Starter y Pro (BYO), y partner (BYO):**

> **Conectá tu cuenta de WhatsApp y pagá el consumo directo, sin recargos
> nuestros.** La plataforma te la facturamos nosotros: mensajes sin recargo y sin
> límite de gasto por nuestra parte.

**Enterprise, a medida y marca blanca (cuenta de la plataforma, saldo prepago):**

> **WhatsApp incluido con saldo prepago: cargás crédito y se descuenta por
> mensaje, sin sorpresas de factura.** Nosotros gestionamos la cuenta y el
> número por vos. Te avisamos antes de que se agote para que recargues a
> tiempo.

**Antes del BYO existir**, ninguna de las dos se publica.

**Bug a arreglar antes de publicar:** hay **dos tablas de límites** distintas —
`messageLimit.js` (3.000 / 30.000 / 50.000) y `BillingTab.jsx` (1.500 / 15.000 /
40.000). El cliente ve un número y el sistema puede aplicar otro. Unificar en un
solo lugar.

## 0c. Pendiente: idioma del operador (para la expansión)

**Hoy el chat de entrada traduce siempre al español.** No es un bug: el selector
`Idioma del cliente` (`LiveChat.jsx:396`) define el idioma **del cliente** y se usa
solo en el **envío** (`:227`). El `'es'` fijo de `autoTranslate`/`handleTranslate`
es el idioma **del operador**.

**Cuándo se vuelve un problema:** cuando un partner o un comercio tiene
operadores que **no hablan español** (Brasil, EE. UU.). Ahí todo lo que entra se
traduce al español y el operador no lo lee.

**Qué hacer (30 min, sin tocar el backend):** un segundo selector "Mi idioma"
al lado del de cliente, guardado en `localStorage` (default `es`), y que
`autoTranslate`/`handleTranslate` usen ese valor en vez del literal `'es'`. El
endpoint ya recibe `targetLang`.

**Decisión del dueño (12 dic): se deja para después del 30/12.** El mercado de
salida es LatAm hispanohablante y el comportamiento actual es el correcto ahí.

## 0d. Estrategia de lanzamiento USA (12 dic) — con condiciones

**La idea del dueño:** usar **campañas + traductor gratis** como gancho para
mandar a influencers y agencias de marketing de EE. UU.; **las conversaciones se
pagan**.

**Dos correcciones, y son de plata y de riesgo:**

1. **Está invertido el costo.** Las **campañas** son lo caro: cada mensaje
   saliente se le paga a YCloud/Meta. Las **conversaciones** son lo barato: el
   mensaje entrante de un cliente y unos centavos de IA. Regalar lo caro y cobrar
   lo barato **se come el margen**. Propuesta: **conversaciones gratis con tope**
   (ej. 100) y **campañas de pago desde el minuto uno**.
2. **No se prospecta en frío por WhatsApp.** Una campaña masiva a una lista de
   EE. UU. sin opt-in termina en reportes y **ban del número**, y el ban **no se
   apela**. El canal que da de comer es el que se pierde. **Prospectar por
   email/LinkedIn**, y WhatsApp **solo con el que respondió**, 1 a 1, con el
   warm-up que ya tiene la cola.

**El gancho que sí le habla a una agencia de EE. UU.:** *"tu equipo atiende en
español, tus clientes escriben en inglés, y se entienden solos"*. Eso vende el
traductor como negocio, no como adorno.

## 0e. Prospección USA — assets de email y LinkedIn (12 dic)

**Pendiente de cruzar con la estrategia que armó Claude.** Hasta que se crucen,
esto es la pieza de contacto: a quién, por dónde y con qué texto.

**A quién:** agencias de marketing y creadores de EE. UU. **con equipo o clientes
hispanohablantes** (no "todas las agencias"). Ese es el filtro que hace que el
gancho del traductor tenga sentido.

**Por dónde:** **email y LinkedIn**. WhatsApp **solo después de que contesten**, 1
a 1. Nunca una lista.

**Oferta del gancho:** *primeras 100 conversaciones gratis*, campañas de pago
desde el minuto uno (ver `0d`).

**Email 1 — asunto A:** `Your team writes in Spanish. Your clients don't.`
**Asunto B:** `The bilingual WhatsApp inbox for agencies with LatAm clients`

> Hi {Name},
>
> If your agency runs Spanish and English WhatsApp threads — team in LatAm,
> clients in the US, or the other way around — every reply waits for someone to
> translate it first.
>
> ALEX IO connects your WhatsApp, answers in the customer's language and shows
> your team the message in theirs. Same inbox, no copy-paste.
>
> This month I'm giving the first 100 conversations free to a handful of
> agencies, so we can see it work on real threads.
>
> Want a 90-second video using your own WhatsApp? Reply "video" and I'll send it.
>
> — {Nombre}, ALEX IO

**Email 2 (a los 3 días) — una línea, una pregunta:**

> {Name}, quick one: does your team handle WhatsApp in both languages today, or
> does it all go through one person? — {Nombre}

**LinkedIn — nota de conexión (máx. 300 caracteres):**

> Hi {Name} — I work with agencies handling Spanish + English WhatsApp threads.
> I built a bilingual inbox that replies in the customer's language. Happy to
> send a 90-second demo if it's useful.

**LinkedIn — mensaje después de aceptar:**

> Thanks for connecting, {Name}. Two questions: does your team answer WhatsApp in
> both languages, and who does the translating today?
>
> If it's a real pain, I'll show you the inbox with your own thread — 5 minutes,
> no deck.

**WhatsApp (solo si contestó por email o LinkedIn):**

> {Name}, te paso el video acá como pediste. Si te sirve, te dejo las 100
> conversaciones de prueba y lo probás con un cliente real.

**Reglas de la prospección:** personalizar el primer renglón (nombre de la
agencia + un dato real), máximo 2 seguimientos, y **cero campañas masivas**: es la
diferencia entre prospectar y perder el número.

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

## 3. Migrar las filas en claro a cifrado — ✅ HECHO (12 dic 2026)

**`server/scripts/migrar-credenciales-a-cifrado.js`** + `server/tests/migrarCredencialesACifrado.test.js`,
commit `92e800c` (PR #11). Implementa las 6 reglas pedidas: `--seco` por
defecto, round-trip real antes de escribir, copia previa, por tandas,
idempotente.

**Bug encontrado y corregido (PR #21, 12 dic 2026):** el script nunca cargaba
`.env` (`require('dotenv').config()` faltaba, a diferencia de todos los demás
scripts de `server/scripts/`). Por eso tiraba "Faltan SUPABASE_URL o
SUPABASE_SERVICE_ROLE_KEY" incluso con las variables ya configuradas. Una
línea: `require('dotenv').config({ path: require('path').join(__dirname, '../.env') });`
como primera línea del archivo.

**Corrida real contra producción (12 dic 2026), con el OK del dueño**, usando
la `SUPABASE_SERVICE_ROLE_KEY` real de Render (confirmada contra
`db.euknjjnjcgdlksrcbkde.supabase.co`, el mismo proyecto que usa
`SUPABASE_DB_URL` en `.env.supabase-mgmt` y en `neon-sync.sh` -- se verificó
que coincide antes de confiar en el resultado):

```
[Migración] Supabase destino: https://euknjjnjcgdlksrcbkde.supabase.co
[Migración] modo: SECO (no escribe) · lote: 200

[Migración] filas leídas:         17
[Migración] con credenciales:     4
[Migración] ya cifradas (saltea): 4
[Migración] en claro (a migrar):  0
[Migración] Nada para migrar. Listo.
```

**No hizo falta `--aplicar`: ya no había filas en claro.** El número de
"~3.113 filas en claro" del título original quedó desactualizado -- la tabla
`whatsapp_sessions` hoy tiene 17 filas en total (probablemente por una
limpieza de datos de prueba posterior a cuando se escribió ese número), y las
4 que tienen credenciales ya estaban cifradas. No se tocó nada en producción
porque no había nada que tocar.

La clave real se usó solo en una corrida puntual desde este entorno (no
quedó guardada: el `server/.env` temporal se borró apenas terminó la
corrida; `server/.env` está en `.gitignore` de todas formas).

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
| **2** | **3. Migración de credenciales** | 30 min + script | sí (seguridad) | ✅ hecho -- 0 filas en claro, nada que migrar |
| **3** | 7. Gemini con crédito | 5 min + pago | sí | ✅ hecho |
| **4** | 1. Test de `creds` | 2 min | no | ✅ hecho |
| **5** | 4. Test cruzado por HTTP | 1 h | no, pero es barato | ✅ hecho |
| **6** | 6. Alerta con destinatario | 15 min | no | ✅ hecho |
| **7** | 2. Prueba real por WhatsApp | 5 min | no, pero **es lo único que ve el cliente** | ✅ hecho y aprobado |
| **8** | 8. Solo-envío | 1 día | **no: fuera de alcance** | sin empezar (fuera de alcance) |

**Ya no queda nada bloqueante de esta lista para el 30/12** -- el ítem 3 se
corrió de verdad (12 dic 2026) y no había filas en claro para migrar. Todo lo
demás ya está resuelto o fuera de alcance a propósito.

## Lo que no se toca antes del 30/12

- **`send_only`**: función nueva, fuera de alcance.
- **Refactors del prompt** más allá de la regla de contacto.
- **Cambios en el esquema** de la base: con clientes reales, no.

## Lo que necesito para ejecutar

| Dato | Para qué | Estado |
|---|---|---|
| Crédito de Gemini | ítem 7 | ✅ resuelto (12 dic 2026) |
| Confirmación de que el número de prueba no es un cliente real | ítems 2 y 5 | ✅ resuelto -- el dueño ya probó y aprobó |
| Correr el script de migración de credenciales | ítem 3 | ✅ resuelto (12 dic 2026) -- corrido en seco contra producción, 0 filas en claro, nada que aplicar |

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
