-- ============================================================
-- 40_MESSAGES_PLATFORM_ID_AND_DELETION.sql
-- Tarea #190 (compliance de Meta App Review): manejo del borrado de
-- mensajes en Messenger/Instagram.
--
-- Meta NO documenta ningún campo de suscripción de webhook llamado
-- "message_deletions" (confirmado contra developers.facebook.com/docs/
-- messenger-platform/reference/webhook-events/ -- 19 campos reales
-- listados, ninguno de borrado). Lo que sí existe: cuando un usuario
-- borra un mensaje que ya mandó, Meta reenvía el mismo evento "messages"
-- ya suscripto (adminRoutes.js:762-763), pero con el objeto `message`
-- llevando `is_deleted: "true"` en vez de `text` -- mismo campo de
-- suscripción, forma distinta del payload.
--
-- Para poder borrar la copia guardada de ESE mensaje puntual hace falta
-- poder encontrarla -- `messages` nunca guardó el id real de la
-- plataforma (`mid`) hasta ahora. Esta columna se llena solo para
-- Messenger/Instagram INBOUND (ver services/messageRouter.js), que es lo
-- único que necesita este mecanismo.
-- Ejecutar en Supabase Dashboard -> SQL Editor.
-- ============================================================

ALTER TABLE public.messages ADD COLUMN IF NOT EXISTS platform_message_id TEXT;

-- Índice parcial (solo filas que sí tienen mid) -- acelera el UPDATE de
-- borrado sin gastar espacio en las filas de canales que no lo usan.
CREATE INDEX IF NOT EXISTS idx_messages_platform_message_id
    ON public.messages (instance_id, platform_message_id)
    WHERE platform_message_id IS NOT NULL;

-- ✅ DONE.
