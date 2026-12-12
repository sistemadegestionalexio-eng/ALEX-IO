-- 87_YCLOUD_BYO_MODE.sql
-- 12 dic 2026 (decisión del dueño, docs/PENDIENTES-ALEXIO.md punto 0):
-- YCloud pasa a BYO por defecto -- cada comercio trae su propia cuenta y
-- paga su propio consumo. La cuenta de la plataforma (hoy la única que
-- existe, YCLOUD_API_KEY global) queda solo para Enterprise/a medida/
-- marca blanca, con saldo prepago.
--
-- `ycloud_mode`: 'propia' | 'plataforma'. NULL = comportamiento de hoy
-- (plataforma, clave global) -- así los comercios que ya existen no se
-- tocan el día del deploy (punto 6 del plan). Nuevos comercios se crean
-- con 'propia' explícito desde el código, no desde un default de columna,
-- para que el valor quede siempre intencional en vez de heredado.
--
-- `ycloud_webhook_token`: identificador opaco y público (va en la URL del
-- webhook que cada comercio pega en SU PROPIA cuenta de YCloud), NO es un
-- secreto -- la verificación real de la firma usa `webhookSecret`, guardado
-- cifrado dentro de `credentials_encrypted` junto con la apiKey propia
-- (mismo patrón que ya usan los demás conectores, ver
-- routes/admin/connectorDiagnostics.js:411-419). Único por fila para poder
-- resolver el comercio por el token ANTES de verificar la firma (fail-
-- closed: token desconocido -> 404 sin siquiera mirar la firma).
--
-- 100% aditivo -- no borra ni modifica filas existentes.

ALTER TABLE public.whatsapp_sessions ADD COLUMN IF NOT EXISTS ycloud_mode TEXT;
ALTER TABLE public.whatsapp_sessions ADD COLUMN IF NOT EXISTS ycloud_webhook_token TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_sessions_ycloud_webhook_token
    ON public.whatsapp_sessions(ycloud_webhook_token)
    WHERE ycloud_webhook_token IS NOT NULL;
