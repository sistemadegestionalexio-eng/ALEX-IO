# 🚀 Plan de Expansión ALEX IO v5

Este documento consolida la arquitectura actual del sistema y los cambios pendientes para escalar la plataforma a nivel Enterprise.

---

## 🏗️ ARQUITECTURA ACTUAL (Producción v5)
Antes de avanzar con los cambios, este es el diagrama exacto de cómo funciona ALEX IO hoy en producción. Esta base es **estable y funcional**, por lo que cualquier cambio debe respetar estas capas:

### 1. Frontend (Cliente & SaaS)
- **Tecnología:** React + Vite + Tailwind CSS.
- **Landing Page (`alexio.online`):** Alojado externamente. Contiene el widget de WebChat (`WebChatWidget.jsx`) y el botón flotante (`WhatsAppFloat.jsx`) configurados con `instanceId` para ventas directas.
- **Dashboard SaaS:** Alojado en Render. Panel multi-tenant para que los clientes vinculen su QR (`WhatsAppConnect.jsx`), vean métricas y configuren su bot.
- **SuperAdmin:** Panel especial para gestionar clientes, revisar salud de bots y ver logs en tiempo real.

### 2. Backend (Node.js / Express)
- **Servidor:** Alojado en Render (`whatsapp-fullstack-ylsx`).
- **Core WhatsApp:** Basado en la librería `Baileys` (WebSockets). Gestiona múltiples instancias en memoria (Multi-Device).
- **Cerebro AI (`alexBrain.js` y Adapters):** Capa de inteligencia multi-modelo que intercepta mensajes, clasifica intenciones y genera respuestas. Está diseñada para soportar **Gemini, OpenAI, Claude, DeepSeek y MiniMax** a través de un patrón de adaptadores. Incluye un prompt estructurado en 5 fases (SPIN Selling + Rapport).
- **Middlewares (`messageLimit.js`):** Capa de seguridad que verifica las cuotas de mensajes en la Base de Datos antes de responder (bloqueando bots morosos o sin crédito).

### 3. Base de Datos (Supabase / PostgreSQL)
- **Multi-tenancy:** Toda la base de datos está segregada por `tenant_id`. Las políticas de seguridad (RLS) impiden que un cliente vea la data de otro.
- **Tablas Core:** `users` (gestión de créditos y planes), `whatsapp_sessions` (estado de conexión de bots), `messages` (historial de chat para memoria de la IA).

---

## 9. Plan de Disaster Recovery (Backups y Rollbacks)
**Objetivo:** Tener un "Botón de Pánico" para restaurar el sistema en 5 minutos si una actualización rompe la producción, asegurando que el código actual nunca se pierda.

### Tareas Pendientes:
- **Tags de Git (Snapshots):** Antes de tocar una sola línea de código, crear un "Tag" en Git (ej: `v5.0-estable`). Si la nueva versión falla, se ejecuta `git checkout v5.0-estable` y el sistema vuelve a la normalidad al instante.
- **Backups Locales (ZIP):** Exportar el código actual completo en un archivo `.zip` con fecha para tener una copia dura fuera de la nube.
- **Backups de Supabase:** Activar/Verificar el Point-in-Time Recovery (PITR) o los backups diarios automáticos en Supabase para restaurar datos si hay corrupciones.

---

## 1. Módulo de Campañas (Difusión Masiva)
**Objetivo:** Cobrar los envíos masivos por separado ($0.25 por envío) para no erosionar el margen de ganancia del plan Pro ($147/mes) debido a los costos de la API de Meta.

### Cambios Arquitectónicos Necesarios:
- **Base de Datos (Supabase):** Agregar columna `campaign_credits_balance` (INT) a la tabla `public.users`.
- **Backend (Middlewares):** Crear `campaignLimit.js` para interceptar envíos de campañas y verificar/descontar del `campaign_credits_balance`.
- **Frontend (SaaS Dashboard):** 
  - Mostrar saldo de "Créditos de Difusión".
  - Añadir botón de "Comprar Créditos" ($49 por 1,000 envíos).
  - Mostrar estimación de costo en el flujo de envío de campaña.
- **Pagos (Stripe/MercadoPago):** Configurar webhook para acreditar automáticamente los créditos tras una compra exitosa del pack.

---

## 2. Escalabilidad por Células (Render Multiplying Architecture)
**Objetivo:** Escalar de manera simple y robusta sin matar los WebSockets. Queda **ESTRICTAMENTE PROHIBIDO** usar instancias gratuitas de Render para Baileys, ya que al dormir matan las sesiones activas.

### Diseño de la Arquitectura (Sin Router ni Redis):
```text
Célula 1 (Render Starter $25) ───> 20 Bots Pro (Ingresos: $2,940/mes)
Célula 2 (Render Starter $25) ───> 20 Bots Pro (Ingresos: $2,940/mes)
Célula N (Render Starter $25) ───> 20 Bots Pro (Ingresos: $2,940/mes)
```

### Reglas de Ruteo:
- Cada servidor es una copia exacta e independiente del código (`whatsapp-fullstack-ylsx`).
- El SuperAdmin decide en qué URL de servidor (Célula) se da de alta un nuevo cliente.
- Supabase centraliza la Base de Datos para todos.
- El margen financiero ($2,940 ganancia vs $25 costo) permite esta arquitectura sin agregar la complejidad de Redis ni microservicios.

### Arquitectura en Base de Datos (Supabase SQL)
Para gestionar estas células (workers) desde el panel SuperAdmin, implementaremos este esquema:

```sql
-- 1. Tabla de workers (servidores Render)
CREATE TABLE public.workers (
  id          TEXT PRIMARY KEY,
  name        TEXT NOT NULL,
  url         TEXT NOT NULL,
  max_bots    INT DEFAULT 20,
  status      TEXT DEFAULT 'active',
  created_at  TIMESTAMPTZ DEFAULT NOW()
);

-- 2. Vincular tenants a su worker
ALTER TABLE public.tenants ADD COLUMN worker_id TEXT DEFAULT 'worker-01' REFERENCES public.workers(id);

-- 3. Cargar el worker actual de producción
INSERT INTO public.workers (id, name, url, max_bots, status)
VALUES ('worker-01', 'alex-io-worker-01', 'https://whatsapp-fullstack-ylsx.onrender.com', 20, 'active');

UPDATE public.tenants SET worker_id = 'worker-01';

-- 4. Vista de monitoreo para el Dashboard SuperAdmin
CREATE VIEW public.worker_capacity AS
SELECT w.id, w.name, w.url, w.max_bots, w.status,
  COUNT(t.tenant_id) AS bots_asignados,
  (w.max_bots - COUNT(t.tenant_id)) AS espacios_libres
FROM public.workers w
LEFT JOIN public.tenants t ON t.worker_id = w.id
GROUP BY w.id, w.name, w.url, w.max_bots, w.status;
```
*(Con esta vista, el SuperAdmin podrá ver instantáneamente en qué servidor Render le conviene crear el próximo cliente).*

---

## 3. Automatización de Pagos (SaaS Billing)
**Objetivo:** Eliminar la fricción manual en las actualizaciones de planes (Starter a Pro) y la compra de módulos (Campañas).

### Tareas Pendientes:
- **Webhooks:** Terminar la integración del webhook de Stripe/MercadoPago (`/api/webhooks/stripe`).
- **Base de Datos:** Al recibir el evento de pago exitoso, actualizar automáticamente `monthly_message_limit` o sumar saldo a `campaign_credits_balance` según corresponda.
- **Facturación:** Habilitar facturación recurrente para los clientes en plan Pro ($147/mes).

---

## 4. Integración Oficial Meta (Cloud API) e Instagram
**Objetivo:** Permitir a clientes Enterprise conectar WhatsApp Oficial e Instagram mediante el SDK de Facebook.

### Tareas Pendientes:
- **Seguridad (CSP):** Solucionar el bloqueo de Content Security Policy en `server/index.js` para permitir la carga asíncrona de `connect.facebook.net`.
- **Frontend:** Asegurar que `MetaConnect.jsx` funcione sin ser bloqueado por el navegador.
- **Verificación:** Validar el flujo Oauth completo para Meta Business Pages e Instagram Accounts.

---

## 5. Empoderamiento del SuperAdmin (Operación Autónoma)
**Objetivo:** Que el SuperAdmin (`visasytrabajos@gmail.com`) tenga control total para cambiar planes, asignar límites de mensajes y moderar campañas sin tocar la base de datos ni depender de soporte técnico.

### Tareas Pendientes:
- **Interfaz SuperAdmin:** Añadir modal de "Editar Tenant" en `SuperAdminDashboard.tsx` con dropdown de Planes (Starter, Pro, Enterprise) e input de Límites.
- **Control de Campañas:** Añadir pestaña de "Auditoría de Difusión" para autorizar o frenar campañas enviadas por los tenants.

---

## 6. Corrección Urgente de Copy Web (Riesgo Financiero)
**Objetivo:** Evitar pérdidas monetarias por prometer "conversaciones" en lugar de "mensajes". Meta cobra por conversación, por lo que 40,000 conversaciones generarían un costo de $520 USD frente a un ingreso de $297 USD.

### Tareas Pendientes:
- **Landing Page (`alexio.online`):** Cambiar en la tabla de precios la palabra "hasta 1.500 conversaciones" por "hasta 1.500 mensajes".
- **Landing Page (`alexio.online`):** Cambiar "hasta 15.000 conversaciones" por "hasta 15.000 mensajes".
- **Landing Page (`alexio.online`):** Cambiar "hasta 40.000 conversaciones" por "hasta 40.000 mensajes".

---

## 7. Plan de Contingencia (Entornos de Producción vs. Staging)
**Objetivo:** Garantizar que si se rompe algo mientras desarrollamos, los clientes en producción no se vean afectados. Trabajar con servidores y bots paralelos.

### Tareas Pendientes:
- **Entorno Staging:** Crear un servidor Render secundario (`alex-io-staging`) conectado a una base de datos de prueba. Todo código nuevo irá primero ahí.
- **Entorno Producción:** Dejar el servidor actual (`whatsapp-fullstack-ylsx`) bloqueado y solo hacer "deploys" cuando el staging haya sido probado exitosamente.
- **Aislamiento de Instancias:** Asegurar que si un tenant tiene un error fatal en tiempo de ejecución, el proceso (Node.js) lo atrape y no reinicie a los otros 10 clientes que están en el mismo servidor.

---

## 8. Consolidación y Limpieza de Código
**Objetivo:** Reducir la deuda técnica, unificar los esfuerzos en un solo repositorio oficial y eliminar scripts "basura" que complican el mantenimiento.

### Tareas Pendientes:
- **Unificación de Repositorios:** Definir `saas-alex.io-v5` como la ÚNICA fuente de la verdad (Source of Truth).
- **Backup:** Descargar como ZIP o archivar (archivar en GitHub) los repositorios viejos como `v4-repo`, `render-deploy` y `production` para que nadie se confunda al hacer push.
- **Limpieza Interna:** Borrar archivos basura como `check_genanni.js`, `fix_user.js`, `scratch_replace.js`, etc., moviendo todos los scripts SQL y herramientas a una carpeta limpia `/scripts_admin`.

---

## 10. Módulo B2B: WebChat Personalizado (Canal de Alta Rentabilidad)
**Objetivo:** Empaquetar el actual `WebChatWidget` para venderlo como un Add-on o módulo separado (ej. $49/mes extra). Al no pasar por WhatsApp, este canal tiene **cero costo de Meta API**, ofreciendo 100% de margen de ganancia.

### Tareas Pendientes:
- **Configuración Visual (Dashboard):** Crear una pestaña en el SaaS Dashboard para que el cliente configure su WebChat (color primario, mensaje de bienvenida, logo del bot).
- **Generador de Script:** Desarrollar la lógica para que el Dashboard le escupa al cliente un `<script>` HTML listo para copiar y pegar en su WordPress/Shopify (con su `instanceId` inyectado automáticamente).
- **Seguridad (CORS):** Asegurar que nuestro backend permita llamadas desde el dominio del cliente (whitelist dinámico de dominios en Express).
