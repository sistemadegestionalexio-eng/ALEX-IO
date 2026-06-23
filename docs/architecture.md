# Arquitectura Técnica y Multi-Tenencia — ALEX IO

Este documento describe la arquitectura multitenant (SaaS), el modelo de partners, la lógica de resolución de marca blanca, el flujo de autenticación seguro, la persistencia de sesiones de WhatsApp, la estructura de base de datos y la recolección de telemetría de ALEX IO.

---

## 1. Arquitectura Multi-Tenant (SaaS)

ALEX IO es una plataforma multi-tenant diseñada para permitir a múltiples empresas (clientes/tenants) conectar y desplegar agentes inteligentes de IA en WhatsApp, Telegram, Discord, Instagram y WebChat de forma aislada.

* **Usuario (User/Tenant):** Cada cliente tiene un perfil de autenticación en Supabase Auth y su registro correspondiente en la tabla `public.users`.
* **Aislamiento de Datos:** La base de datos Supabase implementa Row Level Security (RLS) en todas las tablas críticas. El campo `tenant_id` asegura que los usuarios solo puedan interactuar con la información perteneciente a su cuenta. En el backend, el helper `getTenantDb` encapsula y fuerza este aislamiento en cada consulta.
* **Instancias de Bot:** Cada bot (sesión activa) se almacena en la tabla `public.whatsapp_sessions` referenciada por su `tenant_id` y su `instance_id`.

---

## 2. Persistencia de Sesión de WhatsApp (Baileys)

El módulo de WhatsApp utiliza `@whiskeysockets/baileys` para establecer conexión con los servidores de Meta. Para garantizar la escalabilidad en la nube (donde el almacenamiento en disco es efímero), la persistencia del estado de conexión se realiza en Supabase:

* **useSupabaseAuthState:** Sustituye el almacenamiento de archivos JSON locales. Cada evento de actualización de credenciales (`creds.update`) se serializa y guarda en la columna `credentials_encrypted` en la tabla `whatsapp_sessions`.
* **restoreSessions():** Ejecutado automáticamente cuando el servidor del backend se inicia. Recupera todas las sesiones activas (`status = 'online'`) de la base de datos y reconecta los sockets en segundo plano de forma invisible para los tenants.
* **tenantIsolation.js:** Aísla la ejecución de cada socket WebSocket en memoria. Si un bot sufre un error crítico o se cae, se intercepta el fallo para que no afecte a las demás sesiones de otros tenants.

---

## 3. Flujo de Mensajes e Intercepción Conversacional

El procesamiento de mensajería se realiza a través de un enrutador unificado:

```
[ Canal Externo (WA, TG, Discord) ]
               │
               ▼ (Webhook / API)
      [ Webhook Router ] (Normaliza payload y firma)
               │
               ▼
      [ messageRouter.js ] (Orquesta el enrutamiento)
               │
               ├───> [ Interceptor: Opt-Out ] ──> (Registra desuscripciones)
               │
               ├───> [ Interceptor: Citas ] ────> [ conversationalBookingService.js ] (Máquina de Estados de Reserva)
               │
               ├───> [ instanceLoader.js ] (Carga prompt, variables y credenciales)
               │
               ├───> [ alexBrain.js ] (Genera respuesta usando el LLM adecuado)
               │
               ▼
[ Adaptador de Canal (Inbound) ] ───> [ Respuesta al Cliente Final ]
```

### Motor de Reservas y Agenda
El módulo de citas orquesta consultas de horarios laborales y turnos activos mediante `availabilityService.js` para evitar traslapes. El bot conversacional guía al cliente final por estados persistentes en Supabase (`appointment_booking_states`), registrando los resultados en el CRM (`leads`) y programando avisos automáticos en `appointment_reminders` procesados en segundo plano.

---

## 4. Marca Blanca (White Label) y Partners

El sistema de partners se divide en tres niveles comerciales en la tabla `public.partners`:
1. **Afiliado (`affiliate`):** Promociona mediante un link de afiliación y gana comisiones. La interfaz sigue siendo ALEX IO.
2. **Agencia (`agency`):** Permite administrar sub-cuentas, pero mantiene la marca original.
3. **Reseller / Marca Blanca (`reseller`):** Tiene configurada la bandera `is_white_label = true`. Puede personalizar logotipo, colores de acento, tipografías y asociar un dominio personalizado (`custom_domain`). Sus clientes acceden al dashboard bajo su propio dominio de forma nativa.

### Aprovisionamiento SSL y Email Branding
* **Cloudflare SSL for SaaS:** Cuando un partner guarda su `custom_domain` en el panel de marca blanca, el backend llama de forma automática al servicio `cloudflareSslService.js` para agregar el Custom Hostname y aprovisionar el certificado SSL Let's Encrypt de forma automática.
* **Email Branding Middleware:** El helper `whiteLabelService.js` detecta la configuración del partner y adapta dinámicamente el remitente (`fromName`), firma, logo y colores de los correos transaccionales y de alertas CRM despachados por Resend.

---

## 5. Telemetría y Auditoría Superadmin

Para garantizar un estándar Enterprise en rendimiento y seguridad, la plataforma integra:
* **Tenant Telemetry Daily:** La actividad de cada bot (mensajes respondidos, latencias y costos de tokens de IA reportados por `aiCostTracker.js`) se acumula en memoria dentro de `observability.js` y es vaciada (`flush`) diariamente a la tabla `tenant_telemetry_daily` mediante un job cron para habilitar analíticas reales e inmutables en el frontend.
* **Logs de Auditoría Superadmin (`admin_audit_logs`):** Cualquier acción administrativa crítica (cambio de planes de tenants, purga de bots, asignación manual de créditos o reseteo masivo de contraseñas) escribe un registro inmutable que incluye el email del administrador, acción, tenant afectado y metadatos detallados de la operación.
