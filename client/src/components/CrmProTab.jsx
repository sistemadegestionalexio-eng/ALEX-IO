import { safeCurrency } from '../utils/format';
import React, { useState, useEffect, useMemo } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Target, TrendingUp, Users, Search, MessageSquare, MessageCircle, Phone, PhoneCall, Mail, Facebook, Instagram, Smartphone, UserCheck, CheckCircle2, Circle, BellOff, Bell, Sparkles, X, Snowflake, Flame, ThermometerSun, Pencil, Save as SaveIcon, Download, Send } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';
import { supabase } from '../supabaseClient';
import ConversationInsights from './ConversationInsights';
import FollowUpPanel from './FollowUpPanel';
import { getChannelIcon, getChannelLabel } from '../utils/channelIcons';

// Rediseño enterprise del CRM (ver plan: C:\Users\Admin2\.claude\plans\
// elegant-pondering-babbage.md) -- tablero Kanban de 5 columnas, mapeadas
// al enum real leads.stage (new/qualified/engaged/converted/lost). Todo
// lead entra a "Bandeja de entrada" sin importar el canal; se mueve por
// reclasificación automática de la IA (leadProcessor.js) o arrastrando
// la tarjeta a mano -- la mano del dueño siempre gana
// (leads.stage_manually_set, ver migración 35).
const COLUMNS = [
  { id: 'new',       label: 'Bandeja de entrada', accent: 'bg-slate-400' },
  { id: 'qualified', label: 'Contactados',        accent: 'bg-blue-500' },
  { id: 'lost',      label: 'Fríos',              accent: 'bg-red-400' },
  { id: 'engaged',   label: 'Calientes',          accent: 'bg-emerald-500' },
  { id: 'converted', label: 'Agendó llamada',     accent: 'bg-[#F97316]' },
];
const VALID_STAGE_IDS = COLUMNS.map(c => c.id);

// Tilde manual por lead — solo visible para tenants de rubro médico/clínica
// (ver PromptWizard.jsx: opción de tipo de negocio 'Clínica/Salud'). Marca
// que ESE paciente puntual necesita el modo accesible completo de ALEX IO
// (mensajes cortos, alto contraste, botones sí/no, texto siempre en vez de
// notas de voz — ver services/inclusiveProfileService.js), para cuando la
// auto-detección por patrones de escritura no lo agarra solo. El
// consultorio no necesita diagnosticar la causa específica (sordera, edad,
// etc.) -- un solo tilde genérico activa todo.
const MEDICAL_TAG = 'Necesita_Accesibilidad';
const isMedicalIndustry = (industry = '') =>
  /medic|clinic|salud/i.test(industry || '');

const TEMP_BADGE = {
  HOT:  { label: 'Caliente', className: 'bg-emerald-50 text-emerald-700 border-emerald-200', icon: Flame },
  WARM: { label: 'Tibio',    className: 'bg-amber-50 text-amber-700 border-amber-200', icon: ThermometerSun },
  COLD: { label: 'Frío',     className: 'bg-slate-100 text-slate-500 border-slate-200', icon: Snowflake },
};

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
  // "Valor Estimado" -- antes era leads.length * 150 (número inventado,
  // sin relación con ningún dato real -- encontrado por el dueño mirando
  // su CRM real). Ahora: (leads en "Agendó llamada") × precio real
  // promedio configurado por el propio tenant (business_settings.
  // avg_deal_value, migración 36) -- reusa el endpoint de settings ya
  // usado por AppointmentsTab.jsx para currency/timezone.
  const [avgDealValue, setAvgDealValue] = useState(null);
  const [loadingDealValue, setLoadingDealValue] = useState(true);
  const [editingDealValue, setEditingDealValue] = useState(false);
  const [dealValueInput, setDealValueInput] = useState('');
  const [savingDealValue, setSavingDealValue] = useState(false);

  const fetchAvgDealValue = async () => {
    setLoadingDealValue(true);
    try {
      const { data } = await fetchJsonWithApiFallback('/api/saas/appointments/settings', {
        headers: getAuthHeaders()
      });
      const val = data?.settings?.avg_deal_value;
      setAvgDealValue(val === null || val === undefined ? null : Number(val));
    } catch (e) {
      console.error('Error fetching avg deal value:', e.message);
    } finally {
      setLoadingDealValue(false);
    }
  };

  const handleSaveDealValue = async () => {
    setSavingDealValue(true);
    try {
      const res = await fetchJsonWithApiFallback('/api/saas/appointments/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ avg_deal_value: dealValueInput })
      });
      if (!res.response.ok) throw new Error(res.data?.error || 'No se pudo guardar');
      setAvgDealValue(dealValueInput === '' ? null : Number(dealValueInput));
      setEditingDealValue(false);
    } catch (err) {
      alert('No se pudo guardar el valor promedio por cliente: ' + err.message);
    } finally {
      setSavingDealValue(false);
    }
  };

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
    fetchAvgDealValue();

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

  // Filtros reales (antes eran decorativos -- ver plan, punto 4): por
  // temperatura (chips), por nombre/teléfono/email (buscador) y por fecha
  // (último mensaje), aplicados ANTES de agrupar por columna.
  // 19 oct 2026: agregado el filtro de fecha, a pedido del dueño -- usa
  // last_message_at (el mismo campo ya usado en la exportación CSV, "cuándo
  // habló por última vez"), no created_at. Con el filtro activo, un lead sin
  // last_message_at se excluye (no hay forma de confirmar que cae en rango).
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
    const stageLabel = (id) => COLUMNS.find(c => c.id === id)?.label || id;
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

        {/* Valor Estimado -- (leads en "Agendó llamada") × precio real
            promedio configurado por el propio tenant. Nunca muestra un
            número inventado: si todavía no está configurado, pide el
            dato en vez de estimar solo. */}
        <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-3">
              <div className="p-2 rounded-lg bg-orange-50 text-[#F97316]">
                <TrendingUp size={18} />
              </div>
              <span className="text-xs font-semibold text-slate-500">Valor Estimado</span>
            </div>
            {!editingDealValue && !loadingDealValue && (
              <button
                onClick={() => { setDealValueInput(avgDealValue ?? ''); setEditingDealValue(true); }}
                title="Configurar precio promedio por cliente"
                aria-label="Configurar precio promedio por cliente"
                className="text-slate-400 hover:text-[#F97316] transition-colors"
              >
                <Pencil size={14} />
              </button>
            )}
          </div>
          {loadingDealValue ? (
            <h3 className="text-sm text-slate-400">Cargando...</h3>
          ) : editingDealValue ? (
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="0"
                step="0.01"
                autoFocus
                value={dealValueInput}
                onChange={(e) => setDealValueInput(e.target.value)}
                placeholder="Precio promedio por cliente"
                className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-sm text-[#0F172A] focus:outline-none focus:border-[#F97316]"
              />
              <button
                onClick={handleSaveDealValue}
                disabled={savingDealValue}
                title="Guardar"
                aria-label="Guardar precio promedio por cliente"
                className="p-2 rounded-lg bg-[#F97316] text-white hover:bg-orange-600 transition-all disabled:opacity-40 shrink-0"
              >
                <SaveIcon size={14} className={savingDealValue ? 'animate-pulse' : ''} />
              </button>
            </div>
          ) : avgDealValue === null ? (
            <button
              onClick={() => { setDealValueInput(''); setEditingDealValue(true); }}
              className="text-xs text-[#F97316] font-semibold hover:underline"
            >
              Configurar precio promedio por cliente →
            </button>
          ) : (
            <h3 className="text-2xl font-extrabold text-[#0F172A]">
              {safeCurrency(leadsByStage.converted.length * avgDealValue)}
            </h3>
          )}
        </div>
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
      <div className="flex flex-col md:flex-row justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          {['all', 'hot', 'warm', 'cold'].map(t => (
            <button
              key={t}
              onClick={() => setTempFilter(t)}
              className={`px-3 py-1.5 rounded-full text-xs font-semibold capitalize transition-all ${tempFilter === t ? 'bg-[#F97316] text-white' : 'bg-white text-slate-500 border border-slate-200 hover:border-slate-300'}`}
            >
              {t === 'all' ? 'Todos' : t === 'hot' ? 'Calientes' : t === 'warm' ? 'Tibios' : 'Fríos'}
            </button>
          ))}
          <button
            onClick={fetchGeneralReport}
            title="Informe general de todos los leads (últimos 7 días)"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 transition-all"
          >
            <Sparkles size={12} /> Informe
          </button>
          <button
            onClick={handleExportCSV}
            disabled={filteredLeads.length === 0}
            title="Exportar nombre, teléfono, email y estado de los leads visibles a un CSV"
            className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-white text-slate-600 border border-slate-200 hover:border-slate-300 transition-all disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Download size={12} /> Exportar CSV
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* 19 oct 2026: filtro por fecha (último mensaje), a pedido del
              dueño -- se combina con temperatura/buscador en filteredLeads. */}
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Desde</label>
            <input
              type="date"
              value={dateFrom}
              max={dateTo || undefined}
              onChange={e => setDateFrom(e.target.value)}
              className="text-xs text-[#0F172A] focus:outline-none bg-transparent"
            />
          </div>
          <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5">
            <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Hasta</label>
            <input
              type="date"
              value={dateTo}
              min={dateFrom || undefined}
              onChange={e => setDateTo(e.target.value)}
              className="text-xs text-[#0F172A] focus:outline-none bg-transparent"
            />
          </div>
          {(dateFrom || dateTo) && (
            <button
              onClick={() => { setDateFrom(''); setDateTo(''); }}
              title="Limpiar filtro de fecha"
              className="flex items-center gap-1 px-2 py-1.5 rounded-full text-xs font-semibold text-slate-400 hover:text-slate-600 transition-all"
            >
              <X size={12} /> Fechas
            </button>
          )}
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Buscar por nombre, teléfono o email..."
              className="pl-9 pr-4 py-2 bg-white border border-slate-200 rounded-xl text-sm text-[#0F172A] focus:outline-none focus:border-[#F97316] transition-all w-full md:w-64"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>
      </div>

      {/* Tablero Kanban -- 5 columnas, drag & drop */}
      {loading ? (
        <div className="py-20 text-center text-slate-400 text-sm">Sincronizando leads...</div>
      ) : leads.length === 0 ? (
        <div className="py-20 text-center text-slate-400 text-sm italic">No se encontraron leads en la base de datos.</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-5 gap-4 items-start">
          {COLUMNS.map(col => (
            <div
              key={col.id}
              onDragOver={(e) => { e.preventDefault(); setDragOverColumn(col.id); }}
              onDragLeave={() => setDragOverColumn(prev => prev === col.id ? null : prev)}
              onDrop={(e) => handleDrop(e, col.id)}
              className={`rounded-2xl border transition-colors ${dragOverColumn === col.id ? 'border-[#F97316] bg-orange-50/40' : 'border-slate-200 bg-slate-50/60'} min-h-[200px]`}
            >
              <div className="p-3 flex items-center justify-between border-b border-slate-200">
                <div className="flex items-center gap-2">
                  <span className={`w-2 h-2 rounded-full ${col.accent}`} />
                  <span className="text-xs font-bold text-[#0F172A]">{col.label}</span>
                </div>
                <span className="text-[10px] font-semibold text-slate-400">{leadsByStage[col.id].length}</span>
              </div>
              <div className="p-2 space-y-2">
                {leadsByStage[col.id].map(lead => (
                  <motion.div
                    layout
                    key={lead.id}
                    draggable
                    onDragStart={(e) => { e.dataTransfer.setData('text/plain', lead.id); setDraggingLeadId(lead.id); }}
                    onDragEnd={() => { setDraggingLeadId(null); setDragOverColumn(null); }}
                    onDoubleClick={() => setConversationLead(lead)}
                    title="Doble click para ver la conversación y contactar al lead"
                    className={`p-3 rounded-xl bg-white border border-slate-200 shadow-sm cursor-grab active:cursor-grabbing hover:shadow-md transition-shadow ${draggingLeadId === lead.id ? 'opacity-40' : ''}`}
                  >
                    <div className="flex items-start gap-2">
                      <div className="w-8 h-8 shrink-0 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center font-bold text-[10px]">
                        {(lead.name || 'C').split(' ').map(n => n[0]).join('').slice(0, 2)}
                      </div>
                      <div className="min-w-0 flex-1">
                        <span className="text-sm font-bold text-[#0F172A] truncate block">{lead.name || 'Lead Anónimo'}</span>
                        <div className="text-[10px] text-slate-400 font-mono">{lead.phone ? `+${lead.phone}` : 'Sin teléfono identificado'}</div>
                        {lead.email && <div className="text-[10px] text-slate-400 truncate">{lead.email}</div>}
                      </div>
                    </div>

                    {(() => {
                      const badge = TEMP_BADGE[lead.temperature] || TEMP_BADGE.COLD;
                      const BadgeIcon = badge.icon;
                      return (
                        <div className={`mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold ${badge.className}`}>
                          <BadgeIcon size={10} /> {badge.label} · {lead.score ?? 0}
                        </div>
                      );
                    })()}

                    <p className="mt-2 text-xs text-slate-500 line-clamp-2">"{lead.lastMsg || 'Sin mensajes registrados'}"</p>

                    {lead.last_followup_at && (
                      <div className="mt-1 text-[9px] text-blue-500">📨 Seguimiento x{lead.followup_count || 1}</div>
                    )}

                    {lead.accessibility_profile_type && lead.accessibility_profile_type !== 'standard' && !lead.accessibility_manually_set && (
                      <div className="flex items-center gap-1.5 mt-1.5" title="Alex Inclusive detectó automáticamente por patrones de escritura que este lead podría necesitar el modo accesible">
                        <span className="text-[9px] text-amber-600">🔎 Posible accesibilidad ({Math.round((lead.accessibility_confidence || 0) * 100)}%)</span>
                      </div>
                    )}
                    {lead.accessibility_profile_type && lead.accessibility_profile_type !== 'standard' && !lead.accessibility_manually_set && (
                      <div className="flex items-center gap-2 mt-1">
                        <button onClick={() => handleReviewAccessibility(lead, 'confirm')} className="text-[9px] text-emerald-600 hover:text-emerald-700 font-bold">Confirmar</button>
                        <button onClick={() => handleReviewAccessibility(lead, 'reject')} className="text-[9px] text-slate-400 hover:text-slate-600 font-bold">Descartar</button>
                      </div>
                    )}
                    {lead.accessibility_profile_type === 'senior_dual' && lead.accessibility_manually_set && (
                      <div className="text-[9px] text-emerald-600 mt-1">♿ Accesibilidad confirmada</div>
                    )}

                    {isMedicalTenant && (
                      <button
                        onClick={() => toggleMedicalFlag(lead)}
                        title="Marcar que este paciente necesita el modo accesible completo de ALEX IO"
                        aria-label="Marcar que este paciente necesita el modo accesible completo de ALEX IO"
                        className="mt-1.5 flex items-center gap-1 text-[9px] text-slate-500 hover:text-slate-700"
                      >
                        {(lead.tags || []).includes(MEDICAL_TAG)
                          ? <CheckCircle2 size={14} className="text-emerald-500" />
                          : <Circle size={14} className="text-slate-300" />}
                        Accesibilidad
                      </button>
                    )}

                    <div className="flex items-center justify-between gap-2 mt-2.5 pt-2 border-t border-slate-100">
                      <span title={`Llegó por ${getChannelLabel(lead.channel)}`} className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 shrink-0">
                        {getChannelIcon(lead.channel, 12)} {getChannelLabel(lead.channel)}
                      </span>
                      <select
                        value={lead.stage || 'new'}
                        onChange={(e) => handleStageChange(lead.id, e.target.value)}
                        title="Mover a otra columna a mano -- por ejemplo, si vos lo contactaste manualmente"
                        aria-label="Mover lead a otra columna manualmente"
                        className="text-[10px] font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-1 focus:outline-none focus:border-[#F97316] max-w-[110px]"
                      >
                        {COLUMNS.map(c => (
                          <option key={c.id} value={c.id}>{c.label}</option>
                        ))}
                      </select>
                    </div>

                    <div className="flex items-center gap-1 mt-1.5 pt-2 border-t border-slate-100">
                      <button
                        onClick={() => setConversationLead(lead)}
                        title="Leer conversación / reclasificar"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-[#F97316] hover:bg-orange-50 transition-all"
                      >
                        <MessageSquare size={14} />
                      </button>
                      <button
                        onClick={() => setSelectedLeadForInsights(lead)}
                        title="Ver Insights Predictivos"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-amber-600 hover:bg-amber-50 transition-all"
                      >
                        <Sparkles size={14} />
                      </button>
                      <a
                        href={lead.phone ? `tel:+${lead.phone}` : undefined}
                        title="Llamar"
                        aria-label="Llamar al lead"
                        className={`p-1.5 rounded-lg transition-all ${lead.phone ? 'text-slate-400 hover:text-emerald-600 hover:bg-emerald-50' : 'text-slate-200 pointer-events-none'}`}
                      >
                        <Phone size={14} />
                      </a>
                      <button
                        onClick={() => handleEscalateToHuman(lead)}
                        title="Escalar a un humano (pausa el bot en esta conversación)"
                        aria-label="Escalar a un humano"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-all"
                      >
                        <UserCheck size={14} />
                      </button>
                      <button
                        onClick={() => handleToggleFollowUpOptOut(lead)}
                        title={lead.followup_opt_out ? 'Reactivar seguimientos automáticos' : 'Silenciar seguimientos automáticos'}
                        aria-label={lead.followup_opt_out ? 'Reactivar seguimientos automáticos' : 'Silenciar seguimientos automáticos'}
                        className={`p-1.5 rounded-lg transition-all ${lead.followup_opt_out ? 'text-amber-500 hover:bg-amber-50' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'}`}
                      >
                        {lead.followup_opt_out ? <BellOff size={14} /> : <Bell size={14} />}
                      </button>
                    </div>
                  </motion.div>
                ))}
                {leadsByStage[col.id].length === 0 && (
                  <div className="py-8 text-center text-[10px] text-slate-300 italic">Sin leads acá</div>
                )}
              </div>
            </div>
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
          <motion.div
            initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4"
            onClick={() => setShowGeneralReport(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }}
              onClick={e => e.stopPropagation()}
              className="bg-white border border-slate-200 rounded-3xl shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto p-6 space-y-6"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="text-amber-500" size={20} />
                  <h3 className="text-sm font-bold text-[#0F172A]">Informe General — Últimos 7 días</h3>
                </div>
                <button onClick={() => setShowGeneralReport(false)} aria-label="Cerrar informe general" className="text-slate-400 hover:text-[#0F172A] transition-colors">
                  <X size={18} />
                </button>
              </div>

              {loadingReport ? (
                <div className="py-12 text-center text-slate-400 text-sm">Cargando...</div>
              ) : !generalReport || generalReport.total === 0 ? (
                <p className="text-xs text-slate-400 italic text-center py-8">Todavía no hay suficientes conversaciones analizadas en los últimos 7 días.</p>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] font-semibold text-slate-500 block">Chats Analizados</span>
                      <span className="text-2xl font-extrabold text-[#0F172A] mt-1 block">{generalReport.total}</span>
                    </div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] font-semibold text-slate-500 block">Prob. Promedio de Cierre</span>
                      <span className="text-2xl font-extrabold text-emerald-600 mt-1 block">{generalReport.avgCloseProbability}%</span>
                    </div>
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                      <span className="text-[10px] font-semibold text-slate-500 block">Temperatura</span>
                      <div className="flex gap-3 mt-1.5 text-xs font-bold font-mono">
                        <span className="text-red-500">🔥 {generalReport.temperatureDistribution?.hot || 0}</span>
                        <span className="text-amber-500">⚡ {generalReport.temperatureDistribution?.warm || 0}</span>
                        <span className="text-blue-500">❄️ {generalReport.temperatureDistribution?.cold || 0}</span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                      <h4 className="text-[10px] font-semibold text-slate-500">Qué preguntan / objeciones más comunes</h4>
                      {Object.keys(generalReport.topObjections || {}).length === 0 ? (
                        <p className="text-xs text-slate-400 italic">No se registraron objeciones en este periodo.</p>
                      ) : (
                        <div className="space-y-2">
                          {Object.entries(generalReport.topObjections).map(([type, count], idx) => (
                            <div key={idx} className="flex justify-between items-center text-xs">
                              <span className="text-slate-600 font-medium capitalize">{type === 'price' ? 'precio' : type === 'trust' ? 'confianza' : type === 'shipping' ? 'envío' : type === 'timing' ? 'tiempo' : type}</span>
                              <span className="px-2 py-0.5 bg-white border border-slate-200 text-[#0F172A] rounded font-mono font-bold">{count}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                      <h4 className="text-[10px] font-semibold text-slate-500">Dónde se pierden los clientes</h4>
                      {Object.keys(generalReport.funnelDropouts || {}).length === 0 ? (
                        <p className="text-xs text-slate-400 italic">No hay datos de abandono disponibles.</p>
                      ) : (
                        <div className="space-y-2">
                          {Object.entries(generalReport.funnelDropouts).map(([stage, count], idx) => (
                            <div key={idx} className="flex justify-between items-center text-xs">
                              <span className="text-slate-600 font-medium capitalize">
                                {stage === 'greeting' ? 'Saludo' : stage === 'price_reveal' ? 'Revelación de Precio' : stage === 'closing' ? 'Cierre de Venta' : stage === 'qualification' ? 'Calificación' : stage === 'product_presentation' ? 'Presentación de Producto' : stage}
                              </span>
                              <span className="px-2 py-0.5 bg-red-50 text-red-600 rounded font-mono font-bold border border-red-200">{count}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

// Panel lateral de lectura de conversación real + reclasificación manual
// de temperatura -- reusa el mismo endpoint que ya usa Live Chat
// (GET /api/saas/messages?instance_id=X&remote_jid=Y), sin construir un
// endpoint nuevo. Arregla la queja "no se puede leer los mensajes" (antes
// el botón de mensaje no tenía onClick).
function ConversationDrawer({ lead, onClose, onSetTemperature }) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [composeChannel, setComposeChannel] = useState(null);
  const [composeText, setComposeText] = useState('');
  const [composeSending, setComposeSending] = useState(false);
  const [composeError, setComposeError] = useState(null);

  const leadChannel = String(lead.channel || '').toLowerCase();
  const hasConversation = !!(lead.instance_id && lead.remote_jid);

  const openCompose = (channel) => {
    setComposeChannel(channel);
    setComposeText('');
    setComposeError(null);
  };

  const handleSendQuickMessage = async () => {
    if (!composeText.trim() || !hasConversation) return;
    setComposeSending(true);
    setComposeError(null);
    try {
      const res = await fetchJsonWithApiFallback('/api/saas/messages/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ instanceId: lead.instance_id, remoteJid: lead.remote_jid, text: composeText.trim() })
      });
      if (!res.response.ok) throw new Error(res.data?.error || 'No se pudo enviar el mensaje');
      setComposeChannel(null);
      setComposeText('');
    } catch (err) {
      setComposeError(err.message);
    } finally {
      setComposeSending(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        if (!lead.instance_id || !lead.remote_jid) {
          setMessages([]);
          return;
        }
        const { data } = await fetchJsonWithApiFallback(
          `/api/saas/messages?instance_id=${encodeURIComponent(lead.instance_id)}&remote_jid=${encodeURIComponent(lead.remote_jid)}&limit=100`,
          { headers: getAuthHeaders() }
        );
        // El endpoint devuelve más reciente primero -- se invierte para
        // mostrar la conversación en orden cronológico (más viejo arriba).
        const raw = data.messages || data || [];
        if (!cancelled) setMessages([...raw].reverse());
      } catch (e) {
        console.error('Error cargando conversación:', e.message);
        if (!cancelled) setMessages([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [lead.id]);

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 bg-black/40 z-50 flex items-center justify-end"
      onClick={onClose}
    >
      <motion.div
        initial={{ x: 400, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 400, opacity: 0 }}
        onClick={e => e.stopPropagation()}
        className="bg-white border-l border-slate-200 shadow-2xl h-full w-full max-w-md flex flex-col"
      >
        <div className="p-5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#0F172A]">{lead.name || 'Lead Anónimo'}</h3>
            <p className="text-xs text-slate-400 font-mono">{lead.phone ? `+${lead.phone}` : 'Sin teléfono identificado'}</p>
            {lead.email && <p className="text-xs text-slate-400">{lead.email}</p>}
          </div>
          <button onClick={onClose} aria-label="Cerrar conversación" className="text-slate-400 hover:text-[#0F172A]">
            <X size={18} />
          </button>
        </div>

        <div className="p-4 border-b border-slate-200">
          <p className="text-[10px] font-semibold text-slate-500 mb-2">Reclasificar manualmente</p>
          <div className="flex gap-2">
            <button onClick={() => onSetTemperature(lead, 'COLD')} className="flex-1 px-2 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-all">❄️ Frío</button>
            <button onClick={() => onSetTemperature(lead, 'WARM')} className="flex-1 px-2 py-1.5 rounded-lg text-xs font-semibold bg-amber-50 text-amber-700 hover:bg-amber-100 transition-all">⚡ Tibio</button>
            <button onClick={() => onSetTemperature(lead, 'HOT')} className="flex-1 px-2 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-all">🔥 Caliente</button>
          </div>
        </div>

        <div className="p-4 border-b border-slate-200">
          <p className="text-[10px] font-semibold text-slate-500 mb-2">Contactar por</p>
          <div className="flex gap-1.5">
            <a
              href={lead.phone ? `https://wa.me/${lead.phone}` : undefined}
              target="_blank" rel="noreferrer"
              title={lead.phone ? 'Abrir WhatsApp' : 'Sin teléfono identificado'}
              aria-label="Contactar por WhatsApp"
              className={`flex-1 flex items-center justify-center p-2 rounded-lg transition-all ${lead.phone ? 'text-emerald-600 bg-emerald-50 hover:bg-emerald-100' : 'text-slate-200 pointer-events-none bg-slate-50'}`}
            >
              <MessageCircle size={16} />
            </a>
            <a
              href={lead.email ? `mailto:${lead.email}` : undefined}
              title={lead.email ? 'Enviar email' : 'Sin email identificado'}
              aria-label="Contactar por email"
              className={`flex-1 flex items-center justify-center p-2 rounded-lg transition-all ${lead.email ? 'text-blue-600 bg-blue-50 hover:bg-blue-100' : 'text-slate-200 pointer-events-none bg-slate-50'}`}
            >
              <Mail size={16} />
            </a>
            <button
              onClick={() => leadChannel === 'instagram' && openCompose('instagram')}
              title={leadChannel === 'instagram' ? 'Mandar un mensaje por Instagram' : 'Este lead no llegó por Instagram'}
              aria-label="Contactar por Instagram"
              disabled={leadChannel !== 'instagram'}
              className={`flex-1 flex items-center justify-center p-2 rounded-lg transition-all ${leadChannel === 'instagram' ? 'text-pink-600 bg-pink-50 hover:bg-pink-100' : 'text-slate-200 bg-slate-50 cursor-not-allowed'}`}
            >
              <Instagram size={16} />
            </button>
            <button
              onClick={() => leadChannel === 'messenger' && openCompose('messenger')}
              title={leadChannel === 'messenger' ? 'Mandar un mensaje por Facebook' : 'Este lead no llegó por Facebook'}
              aria-label="Contactar por Facebook"
              disabled={leadChannel !== 'messenger'}
              className={`flex-1 flex items-center justify-center p-2 rounded-lg transition-all ${leadChannel === 'messenger' ? 'text-blue-700 bg-blue-50 hover:bg-blue-100' : 'text-slate-200 bg-slate-50 cursor-not-allowed'}`}
            >
              <Facebook size={16} />
            </button>
            <button
              onClick={() => leadChannel === 'tiktok' && openCompose('tiktok')}
              title={leadChannel === 'tiktok' ? 'Mandar un mensaje por TikTok' : 'Este lead no llegó por TikTok'}
              aria-label="Contactar por TikTok"
              disabled={leadChannel !== 'tiktok'}
              className={`flex-1 flex items-center justify-center p-2 rounded-lg transition-all ${leadChannel === 'tiktok' ? 'text-slate-800 bg-slate-100 hover:bg-slate-200' : 'text-slate-200 bg-slate-50 cursor-not-allowed'}`}
            >
              <Smartphone size={16} />
            </button>
            <button
              disabled
              title="Llamada saliente por IA -- próximamente"
              aria-label="Telnyx -- próximamente"
              className="flex-1 flex items-center justify-center p-2 rounded-lg text-slate-200 bg-slate-50 cursor-not-allowed"
            >
              <PhoneCall size={16} />
            </button>
          </div>

          {composeChannel && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-100">
              <p className="text-[10px] font-semibold text-slate-500 mb-1.5">Mensaje por {getChannelLabel(composeChannel)}</p>
              <textarea
                value={composeText}
                onChange={(e) => setComposeText(e.target.value)}
                placeholder="Escribí el mensaje..."
                rows={3}
                className="w-full text-xs border border-slate-200 rounded-lg p-2 focus:outline-none focus:border-[#F97316] resize-none"
              />
              {composeError && <p className="text-[10px] text-red-500 mt-1">{composeError}</p>}
              <div className="flex gap-2 mt-1.5">
                <button
                  onClick={handleSendQuickMessage}
                  disabled={composeSending || !composeText.trim()}
                  className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-semibold bg-[#F97316] text-white hover:bg-orange-600 disabled:opacity-50 transition-all"
                >
                  <Send size={12} /> {composeSending ? 'Enviando...' : 'Enviar'}
                </button>
                <button
                  onClick={() => setComposeChannel(null)}
                  className="px-2 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-100 transition-all"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loading ? (
            <div className="text-center text-slate-400 text-sm py-8">Cargando conversación...</div>
          ) : messages.length === 0 ? (
            <div className="text-center text-slate-400 text-sm py-8 italic">Sin mensajes registrados para esta conversación.</div>
          ) : (
            messages.map((m, i) => (
              <div key={m.id || i} className={`flex ${m.direction === 'OUTBOUND' || m.direction === 'outbound' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[80%] px-3 py-2 rounded-2xl text-xs ${m.direction === 'OUTBOUND' || m.direction === 'outbound' ? 'bg-[#F97316] text-white' : 'bg-slate-100 text-[#0F172A]'}`}>
                  {m.content}
                </div>
              </div>
            ))
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
