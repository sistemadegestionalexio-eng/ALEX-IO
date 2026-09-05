-- 49_CLOSER_MODE.sql
-- 2 septiembre 2026
--
-- "Plan Closer": tenants que solo usan ALEX IO para conectar su propia
-- línea de WhatsApp (Baileys) y mandar campañas masivas con su propia
-- base de contactos (mismo motor ya construido de Campañas de Growth,
-- sección 122 de CLAUDE.md) -- sin acceso funcional al resto del
-- producto (CRM, RAG, Live Chat, Agenda, Analítica, Equipo, Facturación).
--
-- A diferencia de los otros addons (followup_agent_purchased,
-- campaigns_purchased, etc.), esta columna NO gatea una funcionalidad
-- nueva -- activa un modo de dashboard restringido (ver
-- middleware/auth.js's enrichWithCloserMode() y
-- SaasDashboard.jsx's CLOSER_ALLOWED_TABS): el closer ve el menú
-- completo (para que conozca todo lo que ofrece ALEX IO y lo recomiende)
-- pero cada pestaña salvo "Conectar Canales" y "Campañas" muestra una
-- pantalla de bloqueo en vez del contenido real.
--
-- Se prende a mano por SuperAdmin (mismo endpoint genérico
-- POST /api/superadmin/set-addon ya usado para el resto de los addons --
-- ver VALID_ADDONS en routes/superadmin.js), hasta que exista un flujo
-- de autoservicio para este paquete.

ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS closer_mode_enabled BOOLEAN DEFAULT false;
