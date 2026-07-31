-- ============================================
-- ALEX IO V5: Whitelist de dominios para el widget WebChat público
-- ============================================
-- Decisión de la sección 62 de CLAUDE.md (auditoría de service_role):
-- POST /api/widget/message (el widget embebible real, ver
-- client/public/widget.js + WebChatConfig.tsx) es público y acepta
-- cualquier tenantId/instanceId del body -- si alguien copia el
-- <script data-tenant-id="..."> de un tenant y lo pega en OTRO sitio,
-- puede chatear gratis contra su bot, consumiendo su cuota de mensajes.
--
-- NULL/array vacío = sin restricción (comportamiento actual, default
-- para no romper a ningún tenant que ya tenga el widget embebido).
-- Si el tenant carga 1+ dominios, el widget solo responde si el
-- header Origin de la request coincide con alguno de ellos.

ALTER TABLE public.users
    ADD COLUMN IF NOT EXISTS webchat_allowed_origins TEXT[] DEFAULT NULL;
