# PROMPT 2 PARA ANTIGRAVITY — Billing Automático, Módulo de Campañas y Add-on WebChat B2B

---

## CONTEXTO DEL PROYECTO

Continuamos trabajando en **ALEX IO**, plataforma SaaS multi-tenant de bots de WhatsApp con IA.

**Stack:**
- Frontend: React + Vite + Tailwind CSS — Render
- Backend: Node.js + Express — servidor `whatsapp-fullstack-ylsx` en Render
- Base de datos: Supabase (PostgreSQL) con RLS por `tenant_id`
- Pagos: Stripe (principal) + MercadoPago (Latinoamérica)
- SuperAdmin: `visasytrabajos@gmail.com`

**Lo que ya existe (NO tocar):**
- `messageLimit.js` — middleware que verifica cuota de mensajes por tenant
- `SuperAdminDashboard.tsx` — panel de administración (ya construido en Prompt 1)
- Tablas: `users`, `tenants`, `workers`, `whatsapp_sessions`, `messages`, `campaign_logs`, `ai_costs`
- Columnas existentes en `users`: `monthly_message_limit`, `plan`, `tenant_id`

---

## ESTRUCTURA DE PLANES Y PRECIOS

```
Starter  → $39/mes  → 1,500 mensajes/mes   → solo Baileys
Pro      → $147/mes → 15,000 mensajes/mes  → solo Baileys
Enterprise → precio personalizado → 40,000 mensajes/mes → Meta Cloud API
```

**Módulos Adicionales (Add-ons independientes):**
1. **Créditos de Campañas:** $49 por 1,000 envíos (Pago único, los créditos no vencen).
2. **WebChat B2B (Widget Web):** $49/mes (Suscripción recurrente mensual). El cliente obtiene un código HTML para insertar el bot en su página web.

---

## BASE DE DATOS — CAMBIOS REQUERIDOS

Ejecutar este SQL en Supabase antes de cualquier desarrollo:

```sql
-- 1. Créditos de campaña y bandera de WebChat en la tabla de usuarios
ALTER TABLE public.users
ADD COLUMN IF NOT EXISTS campaign_credits_balance INT DEFAULT 0,
ADD COLUMN IF NOT EXISTS webchat_enabled BOOLEAN DEFAULT FALSE;

-- 2. Tabla de suscripciones activas
CREATE TABLE IF NOT EXISTS public.subscriptions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     TEXT NOT NULL REFERENCES public.tenants(tenant_id),
  user_id       UUID REFERENCES public.users(id),
  plan          TEXT NOT NULL,              -- 'starter' | 'pro' | 'enterprise'
  addon_webchat BOOLEAN DEFAULT FALSE,      -- Indica si tiene la suscripción al WebChat
  provider      TEXT NOT NULL,             -- 'stripe' | 'mercadopago'
  provider_sub_id TEXT,                    -- ID de suscripción en Stripe/MP
  status        TEXT DEFAULT 'active',     -- 'active' | 'cancelled' | 'past_due'
  current_period_start TIMESTAMPTZ,
  current_period_end   TIMESTAMPTZ,
  created_at    TIMESTAMPTZ DEFAULT NOW(),
  updated_at    TIMESTAMPTZ DEFAULT NOW()
);

-- 3. Tabla de transacciones / pagos
CREATE TABLE IF NOT EXISTS public.payments (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id     TEXT NOT NULL,
  user_id       UUID,
  provider      TEXT NOT NULL,             -- 'stripe' | 'mercadopago'
  provider_payment_id TEXT,               -- ID del pago en el proveedor
  type          TEXT NOT NULL,            -- 'subscription' | 'campaign_credits' | 'addon_webchat'
  amount_usd    DECIMAL(10,2),
  credits_added INT DEFAULT 0,            -- para compras de créditos de campaña
  plan_activated TEXT,                    -- plan activado si aplica
  status        TEXT DEFAULT 'completed', -- 'completed' | 'failed' | 'refunded'
  created_at    TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Índices para rendimiento
CREATE INDEX IF NOT EXISTS idx_subscriptions_tenant ON public.subscriptions(tenant_id);
CREATE INDEX IF NOT EXISTS idx_payments_tenant ON public.payments(tenant_id);
CREATE INDEX IF NOT EXISTS idx_campaign_logs_tenant_status ON public.campaign_logs(tenant_id, status);
```

---

## LO QUE DEBES CONSTRUIR

---

### MÓDULO 1 — Webhooks de Stripe

**Archivo:** `server/routes/stripeWebhook.js`
Endpoint: `POST /api/webhooks/stripe`

Este endpoint recibe eventos de Stripe y actualiza la base de datos.
- **`checkout.session.completed`**:
  - Si `metadata.type === 'subscription'`: Activar plan en `users` y `subscriptions`.
  - Si `metadata.type === 'campaign_credits'`: Sumar `metadata.credits` a `campaign_credits_balance` en `users`.
  - Si `metadata.type === 'addon_webchat'`: Hacer UPDATE a `users` seteando `webchat_enabled = true` y marcar `addon_webchat = true` en `subscriptions`.
- **`invoice.payment_succeeded`**: Renovar fechas en `subscriptions` y resetear `monthly_message_limit`.
- **`invoice.payment_failed`**: Poner status `past_due` (no bloquear bot, 3 días de gracia).
- **`customer.subscription.deleted`**: Si es el plan principal, degradar a 'starter'. Si es el WebChat, poner `webchat_enabled = false`.

*(Regla vital: Verificar siempre la firma con rawBody).*

---

### MÓDULO 2 — Webhooks de MercadoPago

**Archivo:** `server/routes/mercadopagoWebhook.js`
Endpoint: `POST /api/webhooks/mercadopago`

Notificaciones IPN.
- Manejar pagos únicos para **Créditos de Campaña**.
- Manejar `subscription_preapproval` para **Planes Mensuales** y para el **Add-on WebChat**.
- Siempre validar en MP antes de actualizar Supabase.

---

### MÓDULO 3 — Middlewares de Limitación (Campañas y WebChat)

**Archivo 3A:** `server/middlewares/campaignLimit.js`
Intercepta `POST /api/campaigns/*`. Verifica saldo en `users.campaign_credits_balance`, responde 402 si es insuficiente. Nunca descuenta hasta que el envío es exitoso.

**Archivo 3B:** `server/middlewares/webchatLimit.js`
Intercepta el tráfico entrante desde el Widget Web (`POST /api/webchat/send`). Verifica si `users.webchat_enabled === true`. Si no, responde 403 Forbidden para evitar abusos si incrustan el script sin pagar.

---

### MÓDULO 4 — Endpoints de Checkout

**Archivo:** `server/routes/billingRoutes.js`

- `POST /api/billing/create-checkout-session` (Pro, Enterprise, o Add-on WebChat - $49/mes)
- `POST /api/billing/buy-credits` (1000 créditos = $49 un solo pago)
- `GET /api/billing/subscription`
- `GET /api/billing/credits-balance`

---

### MÓDULO 5 — Frontend: Dashboard del Cliente (Facturación)

**Componente:** `components/dashboard/BillingPanel.tsx`

Mostrar:
- Plan actual + fecha renovación + mensajes usados vs límite.
- Saldo de créditos de campaña.
- **Estado del WebChat B2B:** Activo / Inactivo.
- Botones: "Mejorar a Pro", "Comprar 1,000 créditos ($49)", y **"Activar Módulo WebChat ($49/mes)"**.
- Selector de proveedor (Stripe / MercadoPago).
- Historial de los últimos 5 pagos.

---

### MÓDULO 6 — Frontend: Interfaz de Campañas y Configuración de WebChat

1. **Componente de Costos de Campaña (`components/campaigns/CampaignCostEstimator.tsx`):**
   Mostrar estimación de envíos vs saldo antes de disparar campañas.

2. **Componente de WebChat (`components/dashboard/WebChatConfig.tsx`):**
   Si `webchat_enabled === true`, mostrar un panel donde el cliente puede:
   - Configurar colores y mensaje de bienvenida.
   - Generar el `<script src="...">` personalizado con su `tenant_id` inyectado para copiar y pegar en su web.
   Si es `false`, mostrar un "Lock/Candado" con un llamado a la acción para suscribirse al módulo.

---

## ENTREGABLES ESPERADOS

1. Webhooks (`stripeWebhook.js` y `mercadopagoWebhook.js`).
2. Middlewares de límites (`campaignLimit.js` y `webchatLimit.js`).
3. Rutas de pagos (`billingRoutes.js`).
4. Paneles frontend (`BillingPanel.tsx`, `CampaignCostEstimator.tsx`, `WebChatConfig.tsx`).
5. Modificaciones SQL necesarias.
6. Archivo `.env.example` actualizado con las keys necesarias.
