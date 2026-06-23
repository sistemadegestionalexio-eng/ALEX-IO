# Arquitectura Técnica y Multi-Tenencia — ALEX IO

Este documento describe la arquitectura multitenant (SaaS), el modelo de partners, la lógica de resolución de marca blanca, el flujo de autenticación seguro, la persistencia de sesiones de WhatsApp y la estructura de la base de datos de ALEX IO.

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

## 3. Flujo de Mensajes (Outbound & Inbound)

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
               ├───> [ instanceLoader.js ] (Carga prompt, variables y credenciales)
               │
               ├───> [ alexBrain.js ] (Genera respuesta usando el LLM adecuado)
               │
               ▼
[ Adaptador de Canal (Inbound) ] ───> [ Respuesta al Cliente Final ]
```

---

## 4. Marca Blanca (White Label) y Partners

El sistema de partners se divide en tres niveles comerciales en la tabla `public.partners`:
1. **Afiliado (`affiliate`):** Promociona mediante un link de afiliación y gana comisiones. La interfaz sigue siendo ALEX IO.
2. **Agencia (`agency`):** Permite administrar sub-cuentas, pero mantiene la marca original.
3. **Reseller / Marca Blanca (`reseller`):** Tiene configurada la bandera `is_white_label = true`. Puede personalizar logotipo, colores de acento, tipografías y asociar un dominio personalizado (`custom_domain`). Sus clientes acceden a un panel personalizado `/whitelabel` sin mención alguna a ALEX IO.

### Resolución de Branding:
El backend cuenta con el endpoint público `/api/saas/white-label-config` que determina qué branding cargar basándose en:
- El Host de la petición (si coincide con un `custom_domain` activo).
- El parámetro de consulta `?agency=slug` en la URL de registro.

---

## 5. Seguridad y Autenticación

El backend implementa múltiples capas de protección:
- **Tokens JWT:** Validación híbrida. Admite tokens JWT emitidos localmente por el backend (usando `JWT_SECRET`) y tokens OAuth/Auth nativos de Supabase.
- **Bypass de Desarrollo:** El token de bypass administrativo (`SUPERADMIN_BYPASS_TOKEN`) está restringido y deshabilitado por código cuando `NODE_ENV === 'production'`.
- **Enriquecimiento de Claims:** El middleware `auth.js` inyecta en cada request el `tenant_id` y las credenciales de Marca Blanca (`whiteLabelBrand`), sirviendo como fuente de verdad del servidor.
- **Rate Limiting:** Capas combinadas en Nginx (límites por IP) y Redis (locks distribuidos e idempotencia de broadcasts).
