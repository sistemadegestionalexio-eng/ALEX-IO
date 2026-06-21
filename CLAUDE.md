# ALEX IO - Guía de Desarrollo y Arquitectura

Este documento contiene notas técnicas y flujos internos de la plataforma para referencia de desarrollo.

## Flujo de Conexión de WhatsApp Web (Baileys)

El módulo de WhatsApp (SaaS) utiliza `@whiskeysockets/baileys` para establecer la conexión mediante WebSockets con los servidores de Meta. Para que el sistema sea estable, escalable (Multi-Tenant) y resistente a reinicios del servidor, se ha implementado un flujo de persistencia en Supabase.

### 1. Inicialización y Persistencia de Sesión (`useSupabaseAuthState`)
En lugar de guardar las credenciales (claves criptográficas, pre-keys, etc.) en archivos locales JSON (que se pierden o corrompen en despliegues en la nube), usamos un adaptador personalizado: `server/services/useSupabaseAuthState.js`.
- **Escritura:** Cada vez que Baileys emite un evento de actualización de estado (`creds.update`), el adaptador guarda el JSON serializado directamente en la tabla `whatsapp_sessions` de Supabase, en la columna de credenciales de esa instancia en particular.
- **Lectura:** Al intentar conectar una instancia, el adaptador lee las credenciales desde la base de datos y reconstruye el estado de autenticación en memoria.

### 2. Recuperación Automática (`restoreSessions`)
Dado que ALEX IO es un entorno Multi-Tenant (SaaS), cuando el servidor (Node.js) se reinicia por una actualización o una falla técnica, no podemos esperar a que cada cliente vuelva a escanear un código QR.

- La función `restoreSessions()` (en `server/services/whatsappSaas.js`) se ejecuta automáticamente cuando el backend levanta.
- **Paso 1:** Consulta en la tabla `whatsapp_sessions` todas las instancias que tengan el status `online`.
- **Paso 2:** Para cada instancia, invoca `startBotInstance(tenantId, instanceId)` de manera asíncrona pero controlada.
- **Paso 3:** La instancia utiliza `useSupabaseAuthState` para descargar sus credenciales de la base de datos, omitiendo el escaneo del QR y restaurando la conexión WebSocket inmediatamente de forma "invisible" para el cliente.

### 3. Manejo de Desconexiones
Si una instancia se desconecta, el manejador de eventos `connection.update` evalúa el `DisconnectReason`.
- Si es `loggedOut` (el usuario cerró sesión en su teléfono), se borran las credenciales de Supabase y el estado pasa a `disconnected`, requiriendo un nuevo QR.
- Si es por fallos de red (`connectionClosed`, `connectionLost`), el sistema intenta reconectar automáticamente con backoff exponencial.

*Fin de la documentación técnica de Baileys.*

## Development Commands
* Run Backend (`cd server`): `npm run dev`
* Run Frontend (`cd client`): `npm run dev`
* Environment: Use `.env` file for API keys, DB URL, and other configuration variables.

## White Label — Cómo funciona

- Partner con is_white_label=true puede gestionar marca propia (nombre, logo, colores)
- Tenants con managed_by_partner_id → ven /whitelabel en vez de /dashboard
- Guard de ruta en App.jsx impide cruce manual entre dashboards
- Distinto del sistema de afiliados (comisiones) — son features independientes
- custom_domain preparado en SQL para futura Opción 3 (dominios personalizados)

## Incidente de seguridad — 10 de junio 2026
Bot de prueba creado vía endpoint `/save-bot` sin autenticación, antes del fix aplicado ese mismo día. 0 actividad real, sin riesgo confirmado para clientes. Limpiado de la base de datos el 21 de junio 2026.
