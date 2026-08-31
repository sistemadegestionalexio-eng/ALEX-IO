-- 31 agosto 2026: bug real de producción confirmado con evidencia (conversación
-- real del tenant "Dueño Whatspp", número 68401733042238@lid) -- la columna
-- audio_first tenía DEFAULT false, y el código de detección automática
-- (server/services/inclusiveProfileService.js) nunca la seteaba
-- explícitamente para un perfil "standard" (un cliente cualquiera, sin
-- ninguna necesidad real de accesibilidad). Resultado: cualquier cliente
-- normal, en cualquier tenant, que cruzara el umbral de mensajes analizados
-- quedaba con audio_first=false PARA SIEMPRE -- apagando la nota de voz sin
-- ninguna razón real, confirmado en vivo: un cliente mandó un audio real,
-- Whisper lo transcribió bien, pero el log mostró "AI Result: true Audio:
-- false" -- el flag nunca llegó a intentar generar el audio de respuesta.
--
-- Fix de 2 partes:
-- 1. Cambiar el DEFAULT de la columna a true -- cualquier fila NUEVA que no
--    especifique audio_first (ej. profile_type='standard' antes del fix de
--    código en inclusiveProfileService.js) ya no hereda el bug.
-- 2. Backfill de las filas YA afectadas en producción -- son clientes reales
--    que hoy tienen la voz apagada sin motivo. Solo se tocan perfiles
--    'standard' (nunca 'senior_dual'/'deaf_or_hard_of_hearing'/
--    'speech_difficulty', donde audio_first=false es intencional) Y
--    manually_set=false (nunca pisar una decisión manual explícita del
--    tenant, ej. el tilde de accesibilidad del CRM, sección 44 de CLAUDE.md).

ALTER TABLE user_accessibility_profiles
    ALTER COLUMN audio_first SET DEFAULT true;

UPDATE user_accessibility_profiles
SET audio_first = true
WHERE profile_type = 'standard'
  AND manually_set = false
  AND audio_first = false;
