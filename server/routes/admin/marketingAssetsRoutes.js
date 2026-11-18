// server/routes/admin/marketingAssetsRoutes.js
// Extraído de adminRoutes.js (refactor de estructura, sin cambio de
// comportamiento) -- catálogo de imágenes de oferta para partners.
// Montado dentro de adminRoutes.js, que ya aplica authenticateTenant +
// requireRole('SUPERADMIN') + el chequeo de Supabase antes de delegar
// acá -- este archivo no repite esas guards.
const express = require('express');
const router = express.Router();
const multer = require('multer');
// 17 nov 2026 (A3): sin whitelist, el upload aceptaba cualquier
// MIME/extensión (incluido .html/.svg/.php) a un bucket público. Solo
// imágenes reales, y la extensión del archivo guardado sale del MIME
// verificado, nunca del nombre que mandó el cliente.
//
// 18 nov 2026 (A3, corrección de verdict): ese "MIME verificado" era
// file.mimetype -- lo que DECLARA el cliente en el header, no lo que el
// archivo realmente es. Un .html renombrado con Content-Type: image/png
// pasaba este filtro igual. La verificación real (magic bytes) va en el
// handler del POST, sobre el buffer ya en memoria (ver más abajo) --
// fileFilter corre ANTES de que multer termine de leer el archivo, así
// que file.buffer todavía no existe en este punto (con cualquier storage
// engine). Este filtro queda solo como rechazo barato y temprano por
// Content-Type obviamente no-imagen; no es el límite de seguridad real.
const ALLOWED_IMAGE_MIME_TO_EXT = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
    'image/gif': 'gif'
};
// SVG queda afuera a propósito: file-type no lo detecta de forma
// confiable por magic bytes (es texto/XML) y puede llevar <script>.
const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 8 * 1024 * 1024 },
    fileFilter: (req, file, cb) => {
        if (!ALLOWED_IMAGE_MIME_TO_EXT[file.mimetype]) {
            const err = new Error('Formato no permitido. Solo JPG, PNG, WEBP o GIF.');
            err.status = 400;
            return cb(err);
        }
        cb(null, true);
    }
});

// `file-type` es ESM-only (require() falla) -- se carga una sola vez con
// import() dinámico y se reusa el promise cacheado, no se reimporta en
// cada request.
let fileTypeFromBufferPromise = null;
function getFileTypeFromBuffer() {
    if (!fileTypeFromBufferPromise) {
        fileTypeFromBufferPromise = import('file-type').then(mod => mod.fileTypeFromBuffer);
    }
    return fileTypeFromBufferPromise;
}
const crypto = require('crypto');
const { supabaseAdmin } = require('../../services/supabaseClient');

const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

// Mismo helper de auditoría que superadmin.js's logAdminAction() -- no
// exportado desde ahí, así que se replica acá (3 líneas) en vez de crear
// un módulo compartido solo para esto.
//
// 18 nov 2026 (A19): mismo bug que la copia de _shared.js -- el catch
// nunca podía correr porque .insert() resuelve con {error} en vez de
// rechazar. Se sigue sin tirar (la acción real de SuperAdmin ya pasó,
// un fallo de auditoría no debe bloquearla), pero ahora se detecta y se
// loguea con detalle real.
async function logAdminAction(req, action, targetTenantId = null, metadata = {}) {
    try {
        const adminEmail = req.tenant?.email || req.auth?.email || 'unknown_admin';
        const { error } = await supabaseAdmin.from('admin_audit_logs').insert({
            admin_email: adminEmail, action,
            target_tenant_id: targetTenantId ? String(targetTenantId) : null,
            metadata, created_at: new Date().toISOString()
        });
        if (error) throw error;
    } catch (e) {
        console.error('[AdminRoutes] Audit log failed:', {
            message: e?.message, code: e?.code, details: e?.details, hint: e?.hint, stack: e?.stack,
            action, targetTenantId
        });
    }
}

// ============================================================
// MATERIALES DE MARKETING PARA PARTNERS (11 sep 2026)
// ============================================================
// Catálogo de imágenes de oferta que SOLO el SuperAdmin sube (decisión
// explícita del dueño -- control de marca, no cada partner por su cuenta).
// Cada partner las ve desde su dashboard (GET /api/partners/marketing-assets)
// con SU propio link ya insertado en el texto para copiar -- esto no toca
// el motor de atribución (referral_code), que ya funciona sin cambios.
router.get('/', async (req, res) => {
    try {
        const { data, error } = await supabaseAdmin
            .from('marketing_assets')
            .select('*')
            .order('created_at', { ascending: false });
        if (error) throw error;
        res.json({ assets: data || [] });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.post('/', upload.single('image'), async (req, res) => {
    try {
        const { title, captionTemplate } = req.body || {};
        if (!title || !captionTemplate) {
            return res.status(400).json({ error: 'title y captionTemplate son requeridos' });
        }
        if (!req.file) return res.status(400).json({ error: 'No se envió una imagen' });

        // 18 nov 2026 (A3, corrección de verdict): la extensión y el
        // Content-Type con que se guarda salen del tipo DETECTADO por
        // magic bytes sobre el buffer real, nunca de lo que declaró el
        // cliente (file.mimetype) ni del nombre original. Si file-type no
        // reconoce el contenido, o lo reconoce como algo fuera de la
        // whitelist (jpeg/png/webp/gif), se rechaza -- contenido, no nombre.
        const fileTypeFromBuffer = await getFileTypeFromBuffer();
        const detected = await fileTypeFromBuffer(req.file.buffer);
        const fileExt = detected && ALLOWED_IMAGE_MIME_TO_EXT[detected.mime];
        if (!fileExt) {
            return res.status(400).json({ error: 'Formato no permitido. El contenido del archivo no es JPG, PNG, WEBP o GIF.' });
        }
        const filePath = `marketing/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${fileExt}`;

        await supabaseAdmin.storage.createBucket('media', { public: true }).catch(() => {});
        const { error: uploadErr } = await supabaseAdmin.storage
            .from('media')
            .upload(filePath, req.file.buffer, { contentType: detected.mime, upsert: true });
        if (uploadErr) throw uploadErr;

        const { data: { publicUrl } } = supabaseAdmin.storage.from('media').getPublicUrl(filePath);

        const { data: inserted, error: insertErr } = await supabaseAdmin
            .from('marketing_assets')
            .insert({ title, image_url: publicUrl, caption_template: captionTemplate, created_by: req.tenant?.email || null })
            .select('*')
            .single();
        if (insertErr) throw insertErr;

        await logAdminAction(req, 'create_marketing_asset', null, { title, assetId: inserted.id });
        res.json({ success: true, asset: inserted });
    } catch (err) {
        res.status(500).json({ error: safeError(err, 'No se pudo subir la imagen') });
    }
});

router.patch('/:id', async (req, res) => {
    try {
        const { title, captionTemplate, active } = req.body || {};
        const patch = {};
        if (title !== undefined) patch.title = title;
        if (captionTemplate !== undefined) patch.caption_template = captionTemplate;
        if (active !== undefined) patch.active = !!active;

        const { error } = await supabaseAdmin.from('marketing_assets').update(patch).eq('id', req.params.id);
        if (error) throw error;

        await logAdminAction(req, 'update_marketing_asset', null, { assetId: req.params.id, patch });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

router.delete('/:id', async (req, res) => {
    try {
        const { error } = await supabaseAdmin.from('marketing_assets').delete().eq('id', req.params.id);
        if (error) throw error;
        await logAdminAction(req, 'delete_marketing_asset', null, { assetId: req.params.id });
        res.json({ success: true });
    } catch (err) {
        res.status(500).json({ error: safeError(err) });
    }
});

module.exports = router;
