const express = require('express');
const router = express.Router();
const { supabaseAdmin: supabase } = require('../../services/supabaseClient');
const ragService = require('../../services/ragService');
const multer = require('multer');
const pdfParse = require('pdf-parse');
const fs = require('fs');
const os = require('os');

// NOTE: These 3 routes (/knowledge/:instanceId GET/POST upload/DELETE) are
// currently UNREACHABLE in production. They are shadowed by the identical
// paths defined in routes/saas/knowledgeRoutes.js, which is mounted earlier
// in index.js via whatsappRouter (before saasRouter, whose own comment
// marks it as "Fallback for other saas routes"). This was discovered
// during the saas.js refactor and is intentionally NOT fixed here per the
// refactor's "pure structural move, no behavior change" directive — flagged
// in the final report for the coordinator to decide whether to address
// separately (e.g. by deleting this dead cluster or changing mount order).

const isDev = process.env.NODE_ENV !== 'production';
function safeError(error) {
  return isDev ? (error && error.message) : 'Error interno del servidor';
}

const upload = multer({ dest: os.tmpdir() });

async function verifyInstanceOwnership(instanceId, tenantId) {
  const { data, error } = await supabase
    .from('whatsapp_sessions')
    .select('instance_id')
    .eq('instance_id', instanceId)
    .eq('tenant_id', tenantId)
    .maybeSingle();
  if (error || !data) return false;
  return true;
}

// List documents
router.get('/knowledge/:instanceId', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { instanceId } = req.params;

    if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
        return res.status(404).json({ error: 'Bot no encontrado' });
    }

    const docs = await ragService.listDocuments(tenantId, instanceId);
    res.json({ success: true, documents: docs });
  } catch (error) {
    console.error('[RAG] Error listing docs:', error);
    res.status(500).json({ error: safeError(error) });
  }
});

// Upload document (PDF or TXT)
router.post('/knowledge/:instanceId/upload', upload.single('file'), async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { instanceId } = req.params;
    const file = req.file;

    if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
        if (file) fs.unlinkSync(file.path);
        return res.status(404).json({ error: 'Bot no encontrado' });
    }

    if (!file) return res.status(400).json({ error: 'No file uploaded' });

    let text = '';
    const documentName = file.originalname;

    if (file.mimetype === 'application/pdf') {
      const dataBuffer = fs.readFileSync(file.path);
      const pdfData = await pdfParse(dataBuffer);
      text = pdfData.text;
    } else if (file.mimetype === 'text/plain') {
      text = fs.readFileSync(file.path, 'utf8');
    } else {
      fs.unlinkSync(file.path);
      return res.status(400).json({ error: 'Formato no soportado. Usa PDF o TXT.' });
    }

    // Clean up temp file
    fs.unlinkSync(file.path);

    if (!text || text.trim().length === 0) {
      return res.status(400).json({ error: 'El archivo está vacío o no se pudo extraer texto.' });
    }

    const result = await ragService.ingestDocument(tenantId, instanceId, documentName, text);

    res.json({
      success: true,
      document: result.document,
      savedChunks: result.savedChunks
    });
  } catch (error) {
    console.error('[RAG] Error uploading doc:', error);
    res.status(500).json({ error: safeError(error) || 'Error procesando archivo' });
  }
});

// Delete document
router.delete('/knowledge/:instanceId/:documentName', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { instanceId, documentName } = req.params;

    if (!(await verifyInstanceOwnership(instanceId, tenantId))) {
        return res.status(404).json({ error: 'Bot no encontrado' });
    }

    const success = await ragService.deleteDocument(tenantId, instanceId, documentName);
    if (!success) throw new Error('No se pudo eliminar de la base de datos');

    res.json({ success: true });
  } catch (error) {
    console.error('[RAG] Error deleting doc:', error);
    res.status(500).json({ error: safeError(error) });
  }
});

module.exports = router;
