-- 53_GROUP_CONTACTS_IMPORT_CONSENT.sql
-- 11 sep 2026
--
-- Importar como leads a los contactos de un grupo de WhatsApp del que el
-- tenant ya es miembro (pedido explícito: "es para convertir en leads a
-- grupos que ya estoy"). `groupMetadata(jid)` de Baileys devuelve la
-- lista completa de participantes sin importar si el bot es admin o
-- miembro común -- confirmado en la librería real, no en la API oficial
-- de Meta.
--
-- `contacts_import_consent_at`: se fija UNA vez, la primera vez que el
-- tenant tilda el checkbox de consentimiento en el panel -- después no
-- hace falta volver a tildarlo en cada importación de ese mismo grupo.
-- `contacts_last_imported_at`: se actualiza en cada corrida real, para
-- mostrar "última importación: hace X" en el panel.
--
-- Aditiva, segura de correr más de una vez.

ALTER TABLE whatsapp_group_settings
    ADD COLUMN IF NOT EXISTS contacts_import_consent_at TIMESTAMPTZ,
    ADD COLUMN IF NOT EXISTS contacts_last_imported_at TIMESTAMPTZ;
