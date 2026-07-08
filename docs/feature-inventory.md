# Inventario de Features — ALEX IO v5

Catálogo de todo lo que el producto hace hoy, en el código real (branch
`main`, commit `1f943d0`), organizado por rol de usuario y módulo. Este
documento es la base para armar el manual de usuario — no es el manual en
sí, es el inventario de qué hay que documentar y dónde vive en el código.

Fuente: auditoría de arquitectura completa (7-8 julio 2026) + relevamiento
de `client/src/components/`. Cada feature indica su estado real
(✅ funcional / ⚠️ parcial / 🔴 no disponible) para que el manual no
prometa algo que no funciona todavía.

---

## 1. Onboarding y arranque

- **Registro y login** (`Login.jsx`, `OnboardingFlow.jsx`) — alta de cuenta nueva, primer login.
- **Wizard de configuración del bot** (`PromptWizard.jsx`, dentro de `ConfigTab.jsx`) — 8 pasos: tipo de negocio, objetivo, tono, FAQs, criterio de lead caliente, límites, info del negocio, generación del prompt con IA. ✅ Funcional, cadena UI→backend verificada.
- **Enterprise Wizard** (`EnterpriseWizard.jsx`) — configuración más completa: identidad, estrategia, canales (Meta/Discord/TikTok/Manychat), voz, resumen. ✅ Funcional.
- **Meta Wizard** (`MetaWizard.jsx`) — alta de credenciales de WhatsApp Cloud API oficial de Meta. ✅ Funcional (código), pero la Business Verification de Meta está **denegada** — solo opera con usuarios de prueba hasta resolverlo.

## 2. Canales de mensajería (`ChannelHub.jsx` + conectores individuales)

| Canal | Componente cliente | Estado |
|---|---|---|
| WhatsApp (Baileys, QR) | `WhatsAppConnect.jsx` | ✅ Funcional |
| WhatsApp Cloud API (oficial Meta) | `MetaConnect.jsx` | ✅ Funcional en código, bloqueado por verificación de Meta |
| Telegram | `TelegramConnect.jsx` | ✅ Funcional |
| Discord | `DiscordConnect.jsx` | ✅ Funcional |
| LINE | `LineConnect.jsx` | ✅ Funcional |
| Kakao | `KakaoConnect.jsx` | ✅ Funcional en código, cuenta en proceso de verificación externa |
| QQ | `QQConnect.jsx` | ✅ Funcional en código, alta pendiente |
| Telnyx (SMS/Voz) | `TelnyxConnect.jsx` | 🔴 Bloqueado — cuenta sin verificar por problema de DNS/email |
| ManyChat | `ManychatConnect.jsx` | ✅ Funcional |
| TikTok (vía ManyChat) | `TikTokConnect.jsx` | 🔴 Pendiente |
| Dialog360 | `Dialog360Connect.jsx` | Presente en UI, no auditado a fondo en esta ronda |
| Email | `EmailConnect.jsx` | Presente en UI, no auditado a fondo en esta ronda |
| Web Bot (widget embebido) | `WebBotConnect.jsx`, `WebChatWidget.jsx`, `WhatsAppFloat.jsx` | ✅ Funcional |
| Instagram DM / Messenger | Ruteado vía `MetaConnect.jsx` | ⚠️ **Parcial** — el manual no debe prometerlo como 100% operativo; el handler de mensajes entrantes está incompleto. |

**Nota para el manual:** todos los canales del Grupo B (Telegram, LINE, Kakao, QQ, Telnyx) usan un modelo de "bot compartido con deep link" — el cliente no crea su propio bot, activa un link/QR que lo conecta al bot central con su `tenantId` embebido.

## 3. Configuración del bot (`ConfigTab.jsx`, `SettingsTab.jsx`, `ProvidersTab.jsx`, `ServicesTab.jsx`)

- Editar personalidad/prompt del bot (vía wizard o edición directa).
- Configurar proveedores de IA (Gemini/OpenAI/DeepSeek) — fallback automático si uno falla.
- Configurar límites de uso, horarios de atención, derivación a humano.
- Criterio de lead caliente personalizado por negocio (wizard, paso "hot lead").

## 4. CRM y Leads (`CRMTab.jsx`, `CrmProTab.jsx`)

- ✅ Listado de leads con score (0-100), temperatura (HOT/WARM/COLD), grado (A-F).
- ✅ Filtro por temperatura, tags, fecha.
- ✅ **Alerta de lead caliente** cuando el score cruza 60 — **se entrega solo por webhook configurado por el tenant, sin fallback por email/WhatsApp si el webhook falla** (esto debe quedar claro en el manual, no es una notificación push nativa).
- Integraciones externas: HubSpot, Copper, GoHighLevel (sincronización de tags de score).

## 5. Base de conocimiento / RAG (`KnowledgeBase.jsx`, `KnowledgeTab.jsx`)

- ✅ Subir documentos (PDF/TXT) para que el bot responda con esa información.
- ✅ Listar y borrar documentos propios.
- ✅ Aislamiento por tenant verificado (seguridad).

## 6. Memoria del cliente (`MemoryManager.jsx`)

- ✅ El bot recuerda datos relevantes de cada cliente entre conversaciones (memoria de largo plazo).
- Ver, listar y administrar memorias guardadas por número de contacto.

## 7. Citas y reservas (`AppointmentsTab.jsx`, `AppointmentManager.jsx`, `BookingWidget.jsx`)

- ✅ Agendamiento conversacional (el bot agenda citas por chat).
- ✅ Recordatorios automáticos (24h y 1h antes, configurable).
- ⚠️ **Timezone fijo a México** — el manual debe aclarar esta limitación hasta que se corrija.
- ⚠️ Cancelar una cita no limpia los recordatorios ya programados (recordatorio "huérfano" puede llegar igual) — pendiente de fix.

## 8. Campañas y broadcast (`BroadcastCampaign.jsx`, `components/campaigns/CampaignCostEstimator.tsx`)

- ✅ Envío masivo de mensajes con control de idempotencia (no duplica envíos).
- ✅ Opt-out automático (detecta por NLP cuando alguien pide no recibir más mensajes).
- Estimador de costo de campaña antes de enviar.

## 9. Chat en vivo / soporte (`LiveChat.jsx`, `CustomerSupport.jsx`)

- ✅ Panel de chat en vivo para que un humano tome la conversación del bot.
- ✅ Sistema de tickets de soporte con vista en SuperAdmin.

## 10. Analítica e insights (`ConversationInsights.jsx`, `EnterpriseAnalytics.jsx`, `dashboard/InclusiveInsights.jsx`)

- Métricas de conversación, uso de IA por proveedor, costos.
- ALEX Inclusive — métricas de accesibilidad/inclusión integradas en WhatsApp.

## 11. Facturación y planes (`BillingTab.jsx`, `dashboard/BillingPanel.tsx`, `PaymentConfig.jsx`, `PaymentSetup.jsx`, `PricingModal.jsx`)

- Planes: Starter ($39), Pro ($147), Enterprise ($297).
- ✅ Métodos de pago: AstroPay, MercadoPago, PayPal, Binance Pay.
- 🔴 Stripe removido intencionalmente — no ofrecerlo como opción en el manual.
- ⚠️ **Ningún método de pago probado end-to-end con transacción real todavía** — no prometer "pago garantizado" hasta confirmarlo.
- Ciclo de vida de suscripción automático: activa → periodo de gracia (3 días) → expirada/free, reset mensual de uso.

## 12. White Label / Agencias (`WhiteLabelDashboard.jsx`, `WhiteLabelSettings.jsx`, `PartnerDashboard.jsx`, `AgencySubPanel.jsx`)

- ✅ Marca blanca completa: logo, colores, dominio propio con SSL automático.
- ✅ Panel de partner: comisiones, referidos, sub-tenants gestionados.
- ✅ Programa de afiliados con códigos de descuento y tracking de clicks.
- Alta de agencia: 100% manual por SuperAdmin (no hay autoregistro de agencias).

## 13. Cumplimiento de datos (`DataCompliance.jsx`)

- Presente en UI — no auditado a fondo en esta ronda técnica.

## 14. Panel SuperAdmin (rol interno, no cliente final — `SuperAdminDashboard.tsx` + `components/superadmin/*`)

| Componente | Función |
|---|---|
| `ControlCenter.tsx` | Vista general de salud del sistema |
| `TenantManager.tsx` | Gestión de tenants (plan, estado, uso) |
| `BotStatus.tsx` / `SystemHealth.tsx` | Salud de bots y del sistema (latencia Supabase/Redis, bots activos) |
| `BillingAdmin.tsx` | Vista de facturación global |
| `ConnectorManager.tsx` / `GlobalConnectorConfig.jsx` | Configuración global de conectores (tokens que el cliente nunca ve) |
| `PartnerManager.tsx` / `WhiteLabelManager.tsx` | Gestión de agencias/partners |
| `WorkerManager.tsx` | Gestión de workers/capacidad |
| `AICostTracker.tsx` | Costos de IA por tenant |
| `CampaignAudit.tsx` | Auditoría de campañas enviadas |
| `SupportTickets.jsx` | Tickets de soporte |
| `EnterpriseMeta.tsx` / `enterprise/MetaTemplates.tsx` | Plantillas y config enterprise de Meta |
| `MetricsOverview.tsx` | Métricas globales |

**Nota:** el acceso a SuperAdmin se controla 100% del lado del servidor vía `SUPERADMIN_EMAILS` (no es un simple toggle de UI) — esto es relevante si el manual documenta cómo se otorgan permisos.

## 15. Idioma (i18n)

- ✅ 6 idiomas soportados: español, inglés, portugués, chino, francés, alemán — selector de idioma en el dashboard, sin necesidad de recargar la página.

---

## Qué NO incluir todavía en el manual (o incluir con advertencia explícita)

- Instagram DM / Messenger como canal 100% operativo (parcial).
- Pago end-to-end garantizado (sin prueba real todavía).
- Recordatorios de citas para negocios fuera de zona horaria de México (limitación conocida).
- Telnyx, Kakao, QQ, TikTok como canales ya activos para el cliente (bloqueados por verificación externa, no por código).

---

## Cómo usar este documento

Es el insumo para escribir el manual de usuario real (texto explicativo,
capturas, pasos numerados). El manual debería tener una sección por cada
número de este inventario (1 a 15), en lenguaje para el cliente final (no
técnico), y respetar las advertencias de la última sección para no prometer
funcionalidad que todavía no está lista.
