import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Target, Users, Settings } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';
import { supabase } from '../supabaseClient';
import ConversationInsights from './ConversationInsights';
import FollowUpPanel from './FollowUpPanel';
import { COLUMNS, VALID_STAGE_IDS, MEDICAL_TAG, isMedicalIndustry } from './crmPro/constants';
import KanbanColumn from './crmPro/KanbanColumn';
import FilterBar from './crmPro/FilterBar';
import DealValueCard from './crmPro/DealValueCard';
import GeneralReportModal from './crmPro/GeneralReportModal';
import ConversationDrawer from './crmPro/ConversationDrawer';
import CrmLabelsSettingsModal from './crmPro/CrmLabelsSettingsModal';

// Canales que el CRM efectivamente puede detectar hoy (ver
// crmProService.js::inferChannelFromInstanceId + whatsapp_sessions.provider)
// -- no se incluyen line/discord/kakao/qq porque channelIcons.jsx los
// soporta a nivel de ícono pero ALEX IO no tiene ninguna integración real
// contra ellos todavía, mostrar un campo para renombrarlos sería confuso.
const CRM_CHANNEL_KEYS = [
  { id: 'whatsapp', label: 'WhatsApp' },
  { id: 'messenger', label: 'Messenger' },
  { id: 'instagram', label: 'Instagram' },
  { id: 'webchat', label: 'Web' },
  { id: 'telegram', label: 'Telegram' },
  { id: 'tiktok', label: 'TikTok' },
  { id: 'dialer', label: 'Llamada' },
];

// Rediseño enterprise del CRM (ver plan: C:\Users\Admin2\.claude\plans\
// elegant-pondering-babbage.md) -- tablero Kanban de 5 columnas, mapeadas
// al enum real leads.stage (new/qualified/engaged/converted/lost). Todo
// lead entra a "Bandeja de entrada" sin importar el canal; se mueve por
// reclasificación automática de la IA (leadProcessor.js) o arrastrando
// la tarjeta a mano -- la mano del dueño siempre gana
// (leads.stage_manually_set, ver migración 35).
//
// Refactor de estructura (21 octubre 2026, lote de archivos monolíticos,
// ver CLAUDE.md): partido en sub-componentes bajo ./crmPro/ -- este
// archivo queda como el orquestador de estado (leads cargados, filtros
// activos, drag & drop, qué lead está en el drawer). Cero cambio de
// comportamiento respecto a la versión anterior.
export default function CrmProTab() {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(false);
  const [tempFilter, setTempFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [selectedLeadForInsights, setSelectedLeadForInsights] = useState(null);
  const [isMedicalTenant, setIsMedicalTenant] = useState(false);
  const [showGeneralReport, setShowGeneralReport] = useState(false);
  const [generalReport, setGeneralReport] = useState(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [conversationLead, setConversationLead] = useState(null);
  const [dragOverColumn, setDragOverColumn] = useState(null);
  const [draggingLeadId, setDraggingLeadId] = useState(null);
  const [crmLabels, setCrmLabels] = useState({ columns: {}, channels: {} });
  const [showLabelsSettings, setShowLabelsSettings] = useState(false);

  const fetchCrmLabels = async () => {
    try {
      const { data } = await fetchJsonWithApiFallback('/api/crm/labels', {
        headers: getAuthHeaders()
      });
      setCrmLabels({ columns: data.columns || {}, channels: data.channels || {} });
    } catch (err) {
      console.error('Error fetching CRM labels:', err);
    }
  };

  // Columnas con el nombre que el tenant eligió (o el de siempre si nunca
  // lo personalizó) -- id/accent nunca cambian, son lógica real ligada a
  // leads.stage.
  const displayColumns = useMemo(
    () => COLUMNS.map(c => ({ ...c, label: crmLabels.columns[c.id] || c.label })),
    [crmLabels.columns]
  );

  const fetchGeneralReport = async () => {
    setShowGeneralReport(true);
    setLoadingReport(true);
    try {
      const { data } = await fetchJsonWithApiFallback('/api/saas/conversation-analyses/report', {
        headers: getAuthHeaders()
      });
      setGeneralReport(data.report || null);
    } catch (e) {
      console.error('Error cargando informe general:', e.message);
      setGeneralReport(null);
    } finally {
      setLoadingReport(false);
    }
  };

  const fetchLeads = async () => {
    setLoading(true);
    try {
      const { data } = await fetchJsonWithApiFallback('/api/crm/leads', {
        headers: getAuthHeaders()
      });
      setLeads(data.leads || []);
    } catch (err) {
      console.error('Error fetching leads:', err);
    } finally {
      setLoading(false);
    }
  };

  const fetchTenantIndustry = async () => {
    try {
      const { data } = await fetchJsonWithApiFallback('/api/saas/bots', {
        headers: getAuthHeaders()
      });
      const bots = data.bots || data || [];
      setIsMedicalTenant(bots.some(b => isMedicalIndustry(b.industry)));
    } catch (err) {
      console.error('Error fetching bot industry:', err);
    }
  };

  const toggleMedicalFlag = async (lead) => {
    const flagged = (lead.tags || []).includes(MEDICAL_TAG);
    const enabling = !flagged;
    try {
      await fetchJsonWithApiFallback(`/api/crm/leads/${lead.id}/tag`, {
        method: flagged ? 'DELETE' : 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ tag: MEDICAL_TAG })
      });
      await fetchJsonWithApiFallback(`/api/crm/leads/${lead.id}/accessibility`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ enabled: enabling })
      });
      setLeads(prev => prev.map(l => l.id === lead.id
        ? { ...l, tags: flagged ? (l.tags || []).filter(t => t !== MEDICAL_TAG) : [...(l.tags || []), MEDICAL_TAG] }
        : l));
    } catch (err) {
      console.error('Error toggling medical flag:', err);
      alert('No se pudo actualizar el estado de accesibilidad: ' + err.message);
    }
  };

  const [newLeadAlert, setNewLeadAlert] = useState(null);

  useEffect(() => {
    fetchLeads();
    fetchTenantIndustry();
    fetchCrmLabels();

    const tenantId = localStorage.getItem('alex_io_tenant') || '';
    if (!tenantId || !supabase) return;

    const channel = supabase.channel('public:leads_crm')
      .on('postgres_changes', {
        event: 'INSERT',
        schema: 'public',
        table: 'leads',
        filter: `tenant_id=eq.${tenantId}`
      }, (payload) => {
        const newLead = payload.new;
        try {
          const audio = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3');
          audio.volume = 0.5;
          audio.play().catch(e => console.log('Audio autoplay blocked', e));
        } catch (e) {}

        setNewLeadAlert(newLead);
        setTimeout(() => setNewLeadAlert(null), 5000);
        setLeads(prev => [newLead, ...prev]);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  const handleReviewAccessibility = async (lead, action) => {
    try {
      const res = await fetchJsonWithApiFallback(`/api/crm/leads/${lead.id}/accessibility-review`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ action })
      });
      if (!res.response.ok) throw new Error(res.data?.error || 'No se pudo actualizar');
      setLeads(prev => prev.map(l => l.id === lead.id
        ? { ...l, accessibility_manually_set: true, accessibility_profile_type: action === 'reject' ? 'standard' : l.accessibility_profile_type }
        : l));
    } catch (err) {
      console.error('Error reviewing accessibility detection:', err);
      alert('No se pudo actualizar la detección de accesibilidad: ' + err.message);
    }
  };

  const handleToggleFollowUpOptOut = async (lead) => {
    const nextOptedOut = !lead.followup_opt_out;
    try {
      const res = await fetchJsonWithApiFallback(`/api/crm/leads/${lead.id}/opt_out`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ opted_out: nextOptedOut })
      });
      if (!res.response.ok) throw new Error(res.data?.error || 'No se pudo actualizar');
      setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, followup_opt_out: nextOptedOut } : l));
    } catch (err) {
      console.error('Error toggling followup opt-out:', err);
      alert('No se pudo actualizar el silenciado de seguimientos: ' + err.message);
    }
  };

  const handleStageChange = async (leadId, newStage) => {
    // Optimista: mueve la tarjeta ya mismo, revierte si el PATCH falla.
    const prevLeads = leads;
    setLeads(prev => prev.map(l => l.id === leadId ? { ...l, stage: newStage, stage_manually_set: true } : l));
    try {
      const res = await fetchJsonWithApiFallback(`/api/crm/leads/${leadId}/stage`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ stage: newStage })
      });
      if (!res.response.ok) throw new Error(res.data?.error || 'No se pudo mover el lead');
    } catch (err) {
      console.error('Error updating stage:', err);
      setLeads(prevLeads);
    }
  };

  const handleSetTemperature = async (lead, temperature) => {
    const prevLeads = leads;
    setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, temperature } : l));
    try {
      const res = await fetchJsonWithApiFallback(`/api/crm/leads/${lead.id}/temperature`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ temperature })
      });
      if (!res.response.ok) throw new Error(res.data?.error || 'No se pudo reclasificar');
    } catch (err) {
      console.error('Error setting temperature:', err);
      setLeads(prevLeads);
      alert('No se pudo reclasificar el lead: ' + err.message);
    }
  };

  const handleEscalateToHuman = async (lead) => {
    if (!lead.instance_id || !lead.remote_jid) {
      alert('Este lead no tiene una conversación real asociada todavía.');
      return;
    }
    try {
      const res = await fetchJsonWithApiFallback(`/api/saas/instance/${lead.instance_id}/pause`, {
        method: 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ remoteJid: lead.remote_jid, paused: true })
      });
      if (!res.response.ok) throw new Error(res.data?.error || 'No se pudo escalar');
      alert('Bot pausado para esta conversación — un humano puede responder ahora por Live Chat.');
    } catch (err) {
      console.error('Error escalating to human:', err);
      alert('No se pudo escalar a un humano: ' + err.message);
    }
  };

  const filteredLeads = useMemo(() => {
    const term = search.trim().toLowerCase();
    const fromTime = dateFrom ? new Date(`${dateFrom}T00:00:00`).getTime() : null;
    const toTime = dateTo ? new Date(`${dateTo}T23:59:59.999`).getTime() : null;
    return leads.filter(l => {
      if (tempFilter !== 'all' && (l.temperature || '').toLowerCase() !== tempFilter) return false;
      if (term && !(`${l.name || ''} ${l.phone || ''} ${l.email || ''}`.toLowerCase().includes(term))) return false;
      if (fromTime !== null || toTime !== null) {
        const t = l.last_message_at ? new Date(l.last_message_at).getTime() : NaN;
        if (Number.isNaN(t)) return false;
        if (fromTime !== null && t < fromTime) return false;
        if (toTime !== null && t > toTime) return false;
      }
      return true;
    });
  }, [leads, tempFilter, search, dateFrom, dateTo]);

  const leadsByStage = useMemo(() => {
    const grouped = Object.fromEntries(COLUMNS.map(c => [c.id, []]));
    for (const lead of filteredLeads) {
      const stage = VALID_STAGE_IDS.includes(lead.stage) ? lead.stage : 'new';
      grouped[stage].push(lead);
    }
    return grouped;
  }, [filteredLeads]);

  // 10 agosto 2026: el dueño preguntó cómo "rescatar" el nombre/teléfono/
  // email que el bot ya captura -- confirmado que el email nunca se
  // mostraba en ningún lado de esta pantalla (se guardaba en la base sin
  // forma real de verlo) y no existía ninguna forma de exportar la lista.
  // Exporta los leads YA filtrados (respeta el buscador y el filtro de
  // temperatura activos), 100% client-side, sin pegarle a ningún endpoint
  // nuevo -- los datos ya están cargados en `leads`.
  const handleExportCSV = () => {
    const csvEscape = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const headers = ['Nombre', 'Teléfono', 'Email', 'Temperatura', 'Score', 'Etapa', 'Canal', 'Último mensaje'];
    const stageLabel = (id) => displayColumns.find(c => c.id === id)?.label || id;
    const rows = filteredLeads.map(l => [
      l.name || 'desconocido',
      l.phone ? `+${l.phone}` : '',
      l.email || '',
      l.temperature || '',
      l.score ?? '',
      stageLabel(VALID_STAGE_IDS.includes(l.stage) ? l.stage : 'new'),
      l.channel || '',
      l.last_message_at || '',
    ]);
    const csv = [headers, ...rows].map(row => row.map(csvEscape).join(',')).join('\n');
    const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `leads_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const stats = [
    { label: 'Leads Totales', value: leads.length.toString(), icon: Users },
    { label: 'Tasa de Conversión', value: leads.length ? `${((leadsByStage.converted.length / leads.length) * 100).toFixed(1)}%` : '0.0%', icon: Target }
  ];

  const handleDrop = (e, columnId) => {
    e.preventDefault();
    setDragOverColumn(null);
    const leadId = e.dataTransfer.getData('text/plain');
    setDraggingLeadId(null);
    if (!leadId) return;
    const lead = leads.find(l => l.id === leadId);
    if (!lead || lead.stage === columnId) return;
    handleStageChange(leadId, columnId);
  };

  return (
    <div className="p-8 space-y-6 bg-[#F8FAFC] min-h-full animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex justify-between items-end">
        <div>
            <h1 className="text-3xl font-extrabold text-[#0F172A] tracking-tight">CRM Pro Pipeline</h1>
            <p className="text-slate-500 mt-1 text-sm">Gestión inteligente de leads calificados por IA.</p>
        </div>
        <button
          onClick={() => setShowLabelsSettings(true)}
          title="Personalizar los nombres de las columnas y los canales"
          className="flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-slate-500 bg-white border border-slate-200 hover:bg-slate-50 transition-all"
        >
          <Settings size={14} /> Personalizar nombres
        </button>
      </div>

      {/* Stats Header */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {stats.map((stat, i) => (
          <div key={i} className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm">
            <div className="flex items-center gap-3 mb-3">
              <div className="p-2 rounded-lg bg-orange-50 text-[#F97316]">
                <stat.icon size={18} />
              </div>
              <span className="text-xs font-semibold text-slate-500">{stat.label}</span>
            </div>
            <h3 className="text-2xl font-extrabold text-[#0F172A]">{stat.value}</h3>
          </div>
        ))}

        <DealValueCard convertedCount={leadsByStage.converted.length} />
      </div>

      {/* New Lead Alert Toast */}
      <AnimatePresence>
        {newLeadAlert && (
          <motion.div
            initial={{ opacity: 0, y: -50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -50 }}
            className="fixed top-10 right-10 bg-emerald-600 text-white p-5 rounded-2xl shadow-2xl z-50 flex items-center gap-4"
          >
            <div className="bg-white/20 p-3 rounded-full animate-pulse">
              <Users size={22} />
            </div>
            <div>
              <h4 className="font-bold text-sm">¡Nuevo cliente detectado!</h4>
              <p className="text-sm">{newLeadAlert.name || 'Desconocido'} ({newLeadAlert.phone ? `+${newLeadAlert.phone}` : 'sin teléfono identificado'}) ha iniciado un chat.</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Agente de Seguimiento -- colapsado por default (ver FollowUpPanel.jsx) */}
      <FollowUpPanel />

      {/* Filtros + búsqueda + informe */}
      <FilterBar
        tempFilter={tempFilter}
        onTempFilterChange={setTempFilter}
        onShowReport={fetchGeneralReport}
        onExportCSV={handleExportCSV}
        exportDisabled={filteredLeads.length === 0}
        dateFrom={dateFrom}
        dateTo={dateTo}
        onDateFromChange={setDateFrom}
        onDateToChange={setDateTo}
        onClearDates={() => { setDateFrom(''); setDateTo(''); }}
        search={search}
        onSearchChange={setSearch}
      />

      {/* Tablero Kanban -- 5 columnas, drag & drop */}
      {loading ? (
        <div className="py-20 text-center text-slate-400 text-sm">Sincronizando leads...</div>
      ) : leads.length === 0 ? (
        <div className="py-20 text-center text-slate-400 text-sm italic">No se encontraron leads en la base de datos.</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-start">
          {displayColumns.map(col => (
            <KanbanColumn
              key={col.id}
              column={col}
              leads={leadsByStage[col.id]}
              isDragOver={dragOverColumn === col.id}
              draggingLeadId={draggingLeadId}
              onDragOver={(colId) => setDragOverColumn(colId)}
              onDragLeave={(colId) => setDragOverColumn(prev => prev === colId ? null : prev)}
              onDrop={handleDrop}
              isMedicalTenant={isMedicalTenant}
              onLeadDragStart={(leadId) => setDraggingLeadId(leadId)}
              onLeadDragEnd={() => { setDraggingLeadId(null); setDragOverColumn(null); }}
              onOpenConversation={setConversationLead}
              onOpenInsights={setSelectedLeadForInsights}
              onStageChange={handleStageChange}
              onToggleMedicalFlag={toggleMedicalFlag}
              onReviewAccessibility={handleReviewAccessibility}
              onEscalateToHuman={handleEscalateToHuman}
              onToggleFollowUpOptOut={handleToggleFollowUpOptOut}
              columns={displayColumns}
              channelLabels={crmLabels.channels}
            />
          ))}
        </div>
      )}

      <p className="text-[10px] text-slate-400 text-right">Arrastrá una tarjeta a otra columna para reclasificarla a mano.</p>

      {/* Panel de conversación + reclasificación manual de temperatura */}
      <AnimatePresence>
        {conversationLead && (
          <ConversationDrawer
            lead={conversationLead}
            onClose={() => setConversationLead(null)}
            onSetTemperature={handleSetTemperature}
            channelLabels={crmLabels.channels}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showLabelsSettings && (
          <CrmLabelsSettingsModal
            onClose={() => setShowLabelsSettings(false)}
            columnDefs={COLUMNS}
            channelKeys={CRM_CHANNEL_KEYS}
            labels={crmLabels}
            onSaved={setCrmLabels}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {selectedLeadForInsights && (
          <ConversationInsights
            lead={selectedLeadForInsights}
            onClose={() => setSelectedLeadForInsights(null)}
            onRefreshLead={fetchLeads}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showGeneralReport && (
          <GeneralReportModal
            onClose={() => setShowGeneralReport(false)}
            loading={loadingReport}
            report={generalReport}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
