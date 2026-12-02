/**
 * ═══════════════════════════════════════════════════════════════
 * 🏢 ALEX IO — CRM PRO API Routes
 * ═══════════════════════════════════════════════════════════════
 */
const express = require('express');
const router = express.Router();
const crm = require('../services/crmProService');
const crmLabels = require('../services/crmLabelsService');

const isProd = process.env.NODE_ENV === 'production';
const safeMsg = (e, msg = 'Error interno') => isProd ? msg : (e.message || msg);

// GET /api/crm/leads?stage=new&search=juan&limit=50&offset=0
router.get('/leads', async (req, res) => {
  try {
    const tenantId = req.tenant.id;
    const { stage, search, limit, offset } = req.query;
    const result = await crm.getLeads(tenantId, {
      stage,
      search,
      limit:  parseInt(limit)  || 50,
      offset: parseInt(offset) || 0
    });
    res.json(result);
  } catch (e) {
    res.status(500).json({ error: safeMsg(e) });
  }
});

// GET /api/crm/leads/:id — Full detail with notes + activity
router.get('/leads/:id', async (req, res) => {
  try {
    const detail = await crm.getLeadDetail(req.params.id, req.tenant.id);
    res.json(detail);
  } catch (e) {
    res.status(404).json({ error: safeMsg(e, 'Lead no encontrado') });
  }
});

// POST /api/crm/leads — Create or update a lead
router.post('/leads', async (req, res) => {
  try {
    // SECURITY FIX (21 octubre 2026, auditoría externa Codex, hallazgo
    // crítico #2): antes expandía `...req.body` DESPUÉS de `tenant_id`,
    // así que un cliente autenticado podía mandar `{tenant_id: "<uuid
    // ajeno>", remote_jid: "..."}` y escribir/pisar un lead en el CRM de
    // OTRO tenant -- upsertLeadPro() usa tenant_id tanto para buscar el
    // lead existente como para el onConflict del upsert. Allowlist
    // explícita, exactamente los campos que la función acepta -- nunca
    // se vuelve a leer `tenant_id` del body.
    const { remote_jid, instance_id, name, email, phone, temperature, score, summary, tags, stage } = req.body || {};
    const lead = await crm.upsertLeadPro({
      tenant_id: req.tenant.id,
      remote_jid, instance_id, name, email, phone, temperature, score, summary, tags, stage
    });
    res.json({ success: true, lead });
  } catch (e) {
    res.status(500).json({ error: safeMsg(e) });
  }
});

// PATCH /api/crm/leads/:id/stage — Move lead through pipeline
router.patch('/leads/:id/stage', async (req, res) => {
  try {
    const { stage } = req.body;
    const lead = await crm.moveStage(req.params.id, stage, req.tenant.id);
    res.json({ success: true, lead });
  } catch (e) {
    res.status(400).json({ error: safeMsg(e) });
  }
});

// PATCH /api/crm/leads/:id/temperature — Reclasificación manual
// (COLD/WARM/HOT), ej. "convertir un lead tibio en caliente" a mano desde
// el Kanban en vez de esperar a que la IA lo recalcule con el próximo
// mensaje.
router.patch('/leads/:id/temperature', async (req, res) => {
  try {
    const { temperature } = req.body;
    const lead = await crm.setLeadTemperature(req.params.id, req.tenant.id, temperature);
    res.json({ success: true, lead });
  } catch (e) {
    res.status(400).json({ error: safeMsg(e) });
  }
});

// POST /api/crm/leads/:id/notes — Add a note
router.post('/leads/:id/notes', async (req, res) => {
  try {
    const { content } = req.body;
    if (!content) return res.status(400).json({ error: 'content requerido' });
    const note = await crm.addNote(req.params.id, req.tenant.id, content, req.tenant.id);
    res.json({ success: true, note });
  } catch (e) {
    res.status(500).json({ error: safeMsg(e) });
  }
});

// POST /api/crm/leads/:id/tag — Add a tag
router.post('/leads/:id/tag', async (req, res) => {
  try {
    const { tag } = req.body;
    if (!tag) return res.status(400).json({ error: 'tag requerido' });
    await crm.addTag(req.params.id, tag, req.tenant.id);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: safeMsg(e) });
  }
});

// DELETE /api/crm/leads/:id/tag — Remove a tag
router.delete('/leads/:id/tag', async (req, res) => {
  try {
    const { tag } = req.body;
    if (!tag) return res.status(400).json({ error: 'tag requerido' });
    await crm.removeTag(req.params.id, tag, req.tenant.id);
    res.json({ success: true });
  } catch (e) {
    res.status(500).json({ error: safeMsg(e) });
  }
});

// PATCH /api/crm/leads/:id/accessibility — Marcar/desmarcar que este lead
// necesita el modo accesible de ALEX IO (ver services/inclusiveProfileService.js)
router.patch('/leads/:id/accessibility', async (req, res) => {
  try {
    const { enabled } = req.body;
    await crm.setLeadAccessibilityFlag(req.params.id, req.tenant.id, !!enabled);
    res.json({ success: true });
  } catch (e) {
    res.status(400).json({ error: safeMsg(e) });
  }
});

// PATCH /api/crm/leads/:id/accessibility-review — confirmar o rechazar el
// perfil de accesibilidad que Alex Inclusive detectó automáticamente por
// patrones de escritura (body: { action: 'confirm' | 'reject' })
router.patch('/leads/:id/accessibility-review', async (req, res) => {
  try {
    const { action } = req.body;
    const profile = await crm.reviewDetectedAccessibility(req.params.id, req.tenant.id, action);
    res.json({ success: true, profile });
  } catch (e) {
    res.status(400).json({ error: safeMsg(e) });
  }
});

// PATCH /api/crm/leads/:id/opt_out — Silenciar/reactivar el Agente de
// Seguimiento para este lead puntual (ej. ya compró, no molestar más)
router.patch('/leads/:id/opt_out', async (req, res) => {
  try {
    const { opted_out } = req.body;
    const lead = await crm.setFollowupOptOut(req.params.id, req.tenant.id, !!opted_out);
    res.json({ success: true, lead });
  } catch (e) {
    res.status(400).json({ error: safeMsg(e, 'Lead no encontrado') });
  }
});

// 18 nov 2026 (CRM2): POST /leads/:id/assign vivía acá pero
// crm.assignLead() era un no-op ("la columna assigned_to no existe en
// la BD actualmente, no se asigna" -- comentario textual en
// crmProService.js) que respondía `success: true` igual. Eso es peor
// que no tener el endpoint: el dueño cree que asignó el lead a un
// vendedor y nadie lo atiende. Se elimina hasta implementarlo de
// verdad (columna `assigned_to` + validar que el usuario pertenece al
// tenant vía `team_members`) -- confirmado que ningún frontend lo
// llama hoy (grep en client/src sin resultados), así que no rompe nada
// visible. Ver justificación completa en el commit de CRM2.

// GET /api/crm/pipeline — Pipeline summary (count per stage)
router.get('/pipeline', async (req, res) => {
  try {
    const summary = await crm.getPipelineSummary(req.tenant.id);
    res.json({ success: true, pipeline: summary });
  } catch (e) {
    res.status(500).json({ error: safeMsg(e) });
  }
});

// GET /api/crm/labels — Nombres de columna del Kanban + nombres de canal
// que ve este tenant (defaults si nunca los personalizó). Ver
// sql/86_CRM_CUSTOM_LABELS.sql y crmLabelsService.js -- pedido explícito
// del dueño de que estos textos no vengan fijos en el código.
router.get('/labels', async (req, res) => {
  try {
    const labels = await crmLabels.getCrmLabels(req.tenant.id);
    res.json({ success: true, ...labels });
  } catch (e) {
    res.status(500).json({ error: safeMsg(e) });
  }
});

// POST /api/crm/labels — Guarda overrides parciales (body: { columns?, channels? })
router.post('/labels', async (req, res) => {
  try {
    const { columns, channels } = req.body || {};
    const labels = await crmLabels.setCrmLabels(req.tenant.id, { columns, channels });
    res.json({ success: true, ...labels });
  } catch (e) {
    res.status(500).json({ error: safeMsg(e) });
  }
});

module.exports = router;
