// RAG / knowledge-base routes for a bot instance, extracted from
// whatsappSaas.js (refactor: task #35, no behavior change — pure
// cut/paste/rewire). Mounted under /api/saas by whatsappSaas.js's composed
// router, same relative paths as before.
const express = require('express');
const router = express.Router();
const multer = require('multer');
// 13 dic 2026: sin limits, una carga grande podia agotar la memoria del
// proceso (multer en memoria). Mismo criterio que marketingAssets (8 MB).
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

const { supabase, supabaseAdmin } = require('../../services/supabaseClient');
const ragService = require('../../services/ragService');
const { extractTextFromPDF } = require('../../services/pdfService');
const { verifyInstanceOwnership } = require('../../services/whatsapp/instanceOwnership');

// 22 agosto 2026 (informe técnico RAG): este archivo se extrajo de
// whatsappSaas.js en el refactor de julio (sección 71), después de la
// primera ronda de saneado de errores crudos (sección 89/115) -- quedó
// afuera de esa auditoría. Mismo patrón ya aplicado en los otros 8
// archivos: no filtrar detalle de implementación/schema a un usuario ya
// autenticado en producción.
const isProd = process.env.NODE_ENV === 'production';
const safeError = (err, fallback = 'Error interno del servidor') => isProd ? fallback : (err?.message || fallback);

router.get('/knowledge/:instanceId', async (req, res) => {
    const { instanceId } = req.params;
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(403).json({ error: 'Autorización requerida' });
    if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
        return res.status(404).json({ error: 'Bot no encontrado' });
    }

    try {
        const docs = await ragService.listDocuments(tenantId, instanceId);
        res.json({ success: true, documents: docs });
    } catch (err) {
        console.error('❌ Error fetching knowledge docs:', err.message);
        res.status(500).json({ error: 'Error del servidor' });
    }
});

router.post('/knowledge/:instanceId/upload', upload.single('file'), async (req, res) => {
    const { instanceId } = req.params;
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(403).json({ error: 'Autorización requerida' });
    if (!req.file) return res.status(400).json({ error: 'No se envió un archivo válido' });
    if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
        return res.status(404).json({ error: 'Bot no encontrado' });
    }

    try {
        const fileBuffer = req.file.buffer;
        const originalName = req.file.originalname;
        let textContent = '';

        if (originalName.toLowerCase().endsWith('.pdf')) {
            textContent = await extractTextFromPDF(fileBuffer);
        } else if (originalName.toLowerCase().endsWith('.txt')) {
            textContent = fileBuffer.toString('utf-8');
        } else {
            return res.status(400).json({ error: 'Formato no soportado. Usa .pdf o .txt' });
        }

        if (!textContent.trim()) return res.status(400).json({ error: 'El archivo está vacío o no se pudo extraer texto' });

        const result = await ragService.ingestDocument(tenantId, instanceId, originalName, textContent);
        res.json({ success: true, ...result });

    } catch (err) {
        console.error('❌ Error processing document upload:', err);
        res.status(500).json({ error: `Error procesando el archivo: ${safeError(err, 'error desconocido')}` });
    }
});

// --- MEDIA UPLOAD FOR BROADCAST ---
router.post('/upload-media', upload.single('file'), async (req, res) => {
    try {
        const tenantId = req.tenant?.id;
        if (!tenantId) return res.status(403).json({ error: 'Autorización requerida' });
        if (!req.file) return res.status(400).json({ error: 'No se envió un archivo' });

        const file = req.file;
        const fileExt = file.originalname.split('.').pop();
        const fileName = `${tenantId}_${Date.now()}.${fileExt}`;
        const filePath = `broadcast/${fileName}`;
        const storageClient = supabaseAdmin || supabase;

        if (!storageClient) {
            return res.status(500).json({ error: 'Supabase Storage no está configurado en el servidor.' });
        }

        // Ensure 'media' bucket exists (fire-and-forget, non-blocking check)
        storageClient.storage.createBucket('media', { public: true }).catch(() => { });

        const { data, error } = await storageClient.storage
            .from('media')
            .upload(filePath, file.buffer, {
                contentType: file.mimetype,
                upsert: true
            });

        if (error) {
            console.error('❌ Supabase Upload Error:', error);
            return res.status(500).json({ error: `Error de almacenamiento: ${safeError(error)}` });
        }

        const { data: { publicUrl } } = storageClient.storage
            .from('media')
            .getPublicUrl(filePath);

        res.json({ success: true, url: publicUrl });
    } catch (err) {
        console.error('❌ Error uploading to Supabase Storage:', err.message);
        res.status(500).json({ error: 'Error al subir archivo a la nube.' });
    }
});

router.delete('/knowledge/:instanceId/:documentName', async (req, res) => {
    const { instanceId, documentName } = req.params;
    const tenantId = req.tenant?.id;
    if (!tenantId) return res.status(403).json({ error: 'Autorización requerida' });
    if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
        return res.status(404).json({ error: 'Bot no encontrado' });
    }

    try {
        const success = await ragService.deleteDocument(tenantId, instanceId, documentName);
        if (success) {
            res.json({ success: true, message: 'Documento borrado' });
        } else {
            res.status(500).json({ error: 'No se pudo eliminar de la base de datos' });
        }
    } catch (err) {
        res.status(500).json({ error: 'Error en el servidor al eliminar' });
    }
});

module.exports = router;
