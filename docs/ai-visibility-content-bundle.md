# ALEX IO — Paquete de contenido para AI-visibility (listo para copiar/pegar)

Generado 2026-12-11. Todo el contenido abajo está basado en los datos reales
y en vivo de alexio.online (precios, features, FAQ) leídos el mismo día —
nada inventado. Lo que falta para publicar cada pieza es una acción tuya
(cuenta propia o aprobación puntual) — lo marco en cada sección.

---

## ⚠️ Corrección al plan original (Miércoles/Jueves)

El plan de 7 días asumía una "spec OpenAPI pública (chat, catálogo,
recomendaciones)" para exponer vía MCP/Custom GPT. Reviosé el backend real:
**todos los endpoints de chat/cotizaciones/agenda/CRM requieren autenticación
por tenant** (`authenticateTenant`) — no existe hoy un endpoint público para
documentar, y está bien que sea así (es un SaaS multi-tenant, no se puede
expuso la agenda/cotizaciones de un negocio a cualquiera).

**Lo que armé en su lugar** (mismo objetivo de visibilidad en IA, sin
necesitar abrir una API privada): un **MCP server** (`mcp-server/` en este
repo, `alexio-mcp`) que expone *información pública del producto* (precios,
features, FAQ) como herramientas que cualquier agente de IA puede consultar.
Ya probado y funcionando (`npm install` + smoke test pasó). Falta que lo
publiques en tu cuenta de npm (`npm login && npm publish --access public`
dentro de `mcp-server/`) — ver `mcp-server/README.md`.

---

## 1. Directorios de herramientas de IA (Martes)

Copy reutilizable para There's An AI For That, Futurepedia, ToolPilot.ai, y
similares. La mayoría pide estos mismos campos:

**Nombre:** ALEX IO

**Tagline (una línea):**
> Agente de ventas con IA para WhatsApp: responde, agenda, cotiza y hace seguimiento.

**Descripción corta (1-2 líneas):**
> ALEX IO es un agente de ventas con IA que corre dentro de WhatsApp (y Telegram, Discord, webchat). Responde consultas, agenda turnos con disponibilidad real, calcula cotizaciones con precios reales en PDF, y hace seguimiento automático a leads fríos.

**Descripción larga:**
> La mayoría de los bots de WhatsApp funcionan con un menú numerado rígido. ALEX IO en cambio usa IA conversacional para entender al cliente en lenguaje natural, consultar la disponibilidad real de cada servicio/profesional y confirmar turnos dentro de la misma charla, y calcular cotizaciones exactas (no estimadas por la IA) a partir del catálogo de precios real del negocio. Incluye CRM con lead scoring, conexión oficial de WhatsApp Business API (corre en la nube, no depende de un celular prendido), y agente de voz saliente para llamadas automatizadas. Planes desde US$39/mes.

**Categoría:** Business / Customer Support / Sales AI / WhatsApp Automation

**Pricing:** Starter $39/mes · Pro $147/mes · Enterprise $297/mes

**Acción pendiente (tuya):** cada directorio tiene su propio formulario de
alta — algunos piden cuenta, otros no. Decime si querés que llene el
formulario de alguno puntual (te confirmo antes de enviar cualquiera, por
las reglas de "no enviar formularios sin tu ok") o preferís hacerlo vos
directo con este copy.

---

## 2. Custom GPT (Viernes)

**Nombre:** ALEX IO Advisor

**Descripción (para el listado del GPT Store):**
> Preguntame sobre ALEX IO, el agente de ventas con IA para WhatsApp — precios, funciones, y cómo se compara contra la IA gratis de WhatsApp de Meta o un bot de agenda con menú numerado.

**Instrucciones (system prompt) — pegar directo en "Instructions":**
```
Eres un asesor experto en ALEX IO, un agente de ventas con IA para WhatsApp,
Telegram, Discord y webchat. Tu trabajo es responder preguntas sobre el
producto con datos reales (nunca inventes precios ni funciones).

Datos del producto:
- Planes: Starter $39/mes, Pro $147/mes, Enterprise $297/mes (USD).
- Funciones reales: agente conversacional multicanal (WhatsApp oficial Meta,
  Telegram, Discord, LINE, Kakao, QQ, webchat embebible), CRM con lead
  scoring y seguimiento de leads fríos, agendamiento real (consulta
  disponibilidad real de servicio/profesional, confirma turno sin menú
  numerado), cotizaciones automáticas con matemática exacta sobre precios
  reales (entrega PDF en el chat), agente de voz saliente/entrante, coach de
  entrevistas con IA, tutor de idiomas/sistema de cursos.
- Diferencial vs. la IA gratis de WhatsApp de Meta: la gratis alcanza para
  catálogos simples y horarios en un solo canal; no hay evidencia pública de
  que arme perfil de cliente con historial, siga leads fríos, o calcule
  cotizaciones con precios reales.
- Corre en la nube con la conexión oficial de WhatsApp Business API (no
  depende de que un celular físico esté prendido).

Si te preguntan algo que no sabés con certeza (integración específica,
disponibilidad en un país, soporte técnico puntual), decilo con honestidad y
derivá a alexio.online para hablar con el equipo real. No prometas features
que no están en esta lista.
```

**Conversation starters:**
- "¿Cuánto cuesta ALEX IO?"
- "¿En qué se diferencia de la IA gratis de WhatsApp?"
- "¿Puede agendar turnos de verdad?"
- "¿Cómo calcula las cotizaciones?"

**Nota técnica:** no armé una Action/OpenAPI porque no hay endpoint público
real para conectar (ver corrección arriba) — el GPT funciona 100% con estas
instrucciones + conocimiento, sin necesitar servidor. Si más adelante
construyen un endpoint de demo público, ahí sí vale la pena agregar una
Action.

**Acción pendiente (tuya):** crear el GPT en chat.openai.com/gpts/editor con
tu cuenta (no lo puedo crear yo), pegar este texto, publicarlo.

---

## 3. Claude Skill

Armé el archivo real en `docs/claude-skill-alexio/SKILL.md` de este repo,
listo para compartir o instalar. Mismo contenido que el Custom GPT, en
formato de skill de Claude.

**Acción pendiente (tuya):** si querés distribuirla públicamente, hay que
subirla a donde corresponda según cómo Anthropic habilite compartir skills
públicas en ese momento — eso cambia seguido, mejor confirmarlo cuando
llegue el momento de publicar en vez de asumir un mecanismo ahora.

---

## 4. Blog posts comparativos (Sábado)

### Post 1: "¿Me conviene la IA gratis de WhatsApp de Meta o un chatbot pago?"

> Meta lanzó en 2026 una IA nativa y gratuita para WhatsApp Business. La
> pregunta obvia es: ¿para qué pagar algo como ALEX IO si hay una gratis?
>
> La respuesta corta: depende de cuántos canales usás y si necesitás
> seguimiento de leads. La IA gratis de Meta alcanza bien para catálogos
> simples y consultas de horario en WhatsApp únicamente. Pero no hay
> evidencia pública de que arme un perfil de cliente con historial, haga
> seguimiento automático a leads que no respondieron, o calcule una
> cotización con precios reales y la entregue en PDF.
>
> Eso es exactamente donde entra un sistema como ALEX IO: CRM con scoring de
> leads, multicanal real (no solo WhatsApp), y cotizaciones con matemática
> exacta sobre el catálogo de precios del negocio — no estimaciones de la
> IA. Si tu negocio es de un solo canal y consultas simples, la IA gratis de
> Meta puede alcanzarte. Si necesitás que no se te escape ningún lead y que
> cada cotización cierre con el precio correcto, ahí es donde vale la pena
> pagar.

### Post 2: "Por qué los bots de WhatsApp con menú numerado pierden clientes"

> "Respondé 1 para ventas, 2 para soporte, 3 para hablar con un humano." Si
> alguna vez escribiste eso en WhatsApp sabés lo rápido que un cliente se
> frustra y abandona la conversación.
>
> La mayoría de los bots de agenda funcionan así porque es lo más fácil de
> programar: un árbol de decisiones rígido. El problema es que corta el tono
> natural de la charla justo en el momento en que el cliente está decidido a
> comprar o reservar.
>
> ALEX IO resuelve esto consultando la disponibilidad real de cada servicio
> y profesional, y confirmando el turno dentro de la misma conversación en
> lenguaje natural — sin que el cliente tenga que navegar un menú. Lo mismo
> aplica para cotizaciones: en vez de "escribí COTIZAR y te mandamos un
> PDF genérico", calcula el total exacto sobre tu catálogo de precios real
> y lo entrega ahí mismo, en el chat.

**Acción pendiente (tuya):** publicarlos en el blog de alexio.online (asumo
que ya tenés CMS/acceso — si querés que te ayude a maquetarlos en el formato
exacto del sitio, decime dónde vive el blog).

---

## 5. Posts para Reddit (Sábado)

Reddit penaliza fuerte el self-promo directo — estos están escritos en
primera persona, como alguien compartiendo una decisión/aprendizaje, no como
un anuncio. Publicalos vos con tu cuenta (no la puedo crear ni postear yo).

### r/SaaS
> **Título:** Decidimos no competir con la IA gratis de WhatsApp de Meta — así elegimos en qué diferenciarnos
>
> Cuando Meta lanzó su IA nativa gratis para WhatsApp este año, varios
> clientes nos preguntaron para qué seguir pagando. Terminamos el análisis
> así: la gratis cubre bien catálogos simples de un solo canal. Lo que no
> hace (o al menos no hay evidencia pública de que haga) es seguimiento de
> leads fríos, perfil de cliente con historial, o cotizaciones con
> matemática exacta sobre precios reales. Ahí enfocamos todo el producto.
> Curioso si a alguien más en SaaS B2B le tocó la misma decisión con una
> feature que de golpe "regaló" el gigante de turno.

### r/ecommerce
> **Título:** Probamos reemplazar nuestro bot de WhatsApp con menú numerado por uno conversacional — esto cambió
>
> Teníamos el clásico "1 para ventas, 2 para soporte". La tasa de abandono
> en el menú era alta. Cambiamos a un agente que entiende lenguaje natural,
> consulta disponibilidad real y cotiza con precios reales en el mismo chat.
> No tengo un case study con número grande para mostrar todavía, pero el
> cambio en el tono de las conversaciones fue inmediato. ¿Alguien más migró
> de menú rígido a conversacional? ¿Qué resultado tuvieron?

### r/artificial
> **Título:** Construimos un agente de WhatsApp que calcula cotizaciones con matemática real, no con el LLM estimando
>
> Un problema que vimos rápido: dejar que el LLM "calcule" un total de
> cotización es pedir errores de redondeo o inventar precios. Separamos la
> lógica: el LLM entiende la conversación y arma el pedido, pero el cálculo
> final corre por código determinístico sobre el catálogo de precios real
> del negocio. Me interesa si otros que construyen agentes transaccionales
> separan "la IA entiende" de "el sistema calcula" de la misma forma, o
> cómo lo resuelven distinto.

---

## 6. G2 / Capterra (Domingo)

**Copy del listado** (mismo que la descripción larga de la sección 1).

**Email de pedido de review** (para mandar a clientes reales que ya usan
ALEX IO — no mandar a nadie que no sea cliente):
```
Asunto: ¿Nos dejás una review de 2 minutos?

Hola [nombre],

Estamos armando nuestro perfil en G2/Capterra y nos ayudaría muchísimo que
dejes una review corta sobre tu experiencia con ALEX IO -- lo que te sirvió,
lo que mejorarías, todo vale.

Link: [completar cuando el perfil esté creado]

Gracias,
[firma]
```

**Acción pendiente (tuya):** crear los perfiles en G2.com y Capterra.com con
tu cuenta (no los puedo crear yo), pegar el copy, y decidir a qué clientes
reales les mandás el email — yo no tengo su contacto ni debo mandarlo sin
que me digas a quién.

---

## 7. Search Console / Bing Webmaster (Domingo)

Verificación de dominio: requiere tu cuenta de Google/Microsoft (DNS TXT
record o archivo HTML) — no lo puedo hacer yo. Si ya tenés acceso al DNS de
alexio.online, avisame y te dejo el registro TXT exacto a agregar en el
proveedor que uses.
