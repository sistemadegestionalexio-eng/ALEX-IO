import { safeCurrency } from '../utils/format';
import React, { useState, useEffect } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Target, TrendingUp, Users, Search, Filter, MessageSquare, Phone, Calendar, MoreVertical, Star, ChevronRight, ArrowUpRight, ArrowDownRight, UserPlus, Zap, RefreshCw, CheckCircle2, Circle, BellOff, Bell, Sparkles, X } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';
import { supabase } from '../supabaseClient';
import ConversationInsights from './ConversationInsights';
import FollowUpPanel from './FollowUpPanel';

const STAGES = [
  { id: 'new', label: 'Nuevos', color: 'bg-blue-500' },
  { id: 'qualified', label: 'Calificados', color: 'bg-purple-500' },
  { id: 'engaged', label: 'En Conversación', color: 'bg-amber-500' },
  { id: 'converted', label: 'Cerrados', color: 'bg-emerald-500' }
];

// Tilde manual por lead — solo visible para tenants de rubro médico/clínica
// (ver PromptWizard.jsx: opción de tipo de negocio 'Clínica/Salud'). Marca
// que ESE paciente puntual necesita el modo accesible completo de ALEX IO
// (mensajes cortos, alto contraste, botones sí/no, texto siempre en vez de
// notas de voz — ver services/inclusiveProfileService.js), para cuando la
// auto-detección por patrones de escritura no lo agarra solo. El
// consultorio no necesita diagnosticar la causa específica (sordera, edad,
// etc.) -- un solo tilde genérico activa todo. 16 julio 2026: antes solo
// bloqueaba el audio (perfil 'deaf_or_hard_of_hearing'), ahora activa el
// modo accesible completo ('senior_dual') a pedido del dueño.
const MEDICAL_TAG = 'Necesita_Accesibilidad';
const isMedicalIndustry = (industry = '') =>
  /medic|clinic|salud/i.test(industry || '');

export default function CrmProTab() {
  const [leads, setLeads] = useState([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selectedLeadForInsights, setSelectedLeadForInsights] = useState(null);
  const [isMedicalTenant, setIsMedicalTenant] = useState(false);
  // 17 julio 2026: informe general (agregado de TODOS los leads, no uno
  // por uno como el rayo ⚡ de la fila) -- pedido explícito del dueño tras
  // ver que el Insights por lead funciona bien. Reusa
  // GET /api/saas/conversation-analyses/report (ya existía, servido por
  // conversationAnalysisService.getWeeklyReport() -- ya se usaba en
  // EnterpriseAnalytics.jsx, solo faltaba un acceso directo desde acá).
  const [showGeneralReport, setShowGeneralReport] = useState(false);
  const [generalReport, setGeneralReport] = useState(null);
  const [loadingReport, setLoadingReport] = useState(false);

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
      // 1. Guardar el tag (así el checkbox refleja el estado sin joins extra)
      await fetchJsonWithApiFallback(`/api/crm/leads/${lead.id}/tag`, {
        method: flagged ? 'DELETE' : 'POST',
        headers: getAuthHeaders(),
        body: JSON.stringify({ tag: MEDICAL_TAG })
      });
      // 2. Activar/desactivar de verdad el modo accesible para ese paciente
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

    // Realtime listener for NEW clients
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
        // Play notification sound
        try {
          const audio = new Audio('https://assets.mixkit.co/active_storage/sfx/2869/2869-preview.mp3');
          audio.volume = 0.5;
          audio.play().catch(e => console.log('Audio autoplay blocked', e));
        } catch (e) {}

        // Show visual alert
        setNewLeadAlert(newLead);
        setTimeout(() => setNewLeadAlert(null), 5000);

        // Update table immediately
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
    try {
      const res = await fetchJsonWithApiFallback(`/api/crm/leads/${leadId}/stage`, {
        method: 'PATCH',
        headers: getAuthHeaders(),
        body: JSON.stringify({ stage: newStage })
      });
      if (res.response.ok) {
        setLeads(prev => prev.map(l => l.id === leadId ? { ...l, stage: newStage } : l));
      }
    } catch (err) {
      console.error('Error updating stage:', err);
    }
  };


  const stats = [
    { label: 'Leads Totales', value: leads.length.toString(), change: '+0%', icon: Users, color: 'text-blue-400' },
    { label: 'Tasa de Conversión', value: '18.4%', change: '+0%', icon: Target, color: 'text-emerald-400' },
    { label: 'Valor Estimado', value: safeCurrency((leads?.length || 0) * 150), change: '+0%', icon: TrendingUp, color: 'text-amber-400' }
  ];

  return (
    <div className="p-8 space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div className="flex justify-between items-end">
        <div>
            <h1 className="text-4xl font-black text-white tracking-tight">CRM PRO Pipeline</h1>
            <p className="text-slate-500 mt-2">Gestión inteligente de leads calificados por IA.</p>
        </div>
        <button className="flex items-center gap-2 px-6 py-3 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold text-xs uppercase tracking-widest transition-all">
            <UserPlus size={16} /> Añadir Lead Manual
        </button>
      </div>

      {/* Stats Header */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {stats.map((stat, i) => (
          <div key={i} className="p-6 rounded-2xl bg-slate-900 border border-white/5 shadow-xl relative overflow-hidden group">
            <div className="absolute top-0 right-0 p-4 opacity-5 group-hover:scale-110 transition-all">
                <stat.icon size={80} />
            </div>
            <div className="flex items-center gap-3 mb-4">
              <div className={`p-2 rounded-lg bg-white/5 ${stat.color}`}>
                <stat.icon size={20} />
              </div>
              <span className="text-xs font-bold text-slate-500 uppercase tracking-widest">{stat.label}</span>
            </div>
            <div className="flex items-end justify-between">
              <h3 className="text-3xl font-black text-white">{stat.value}</h3>
              <span className={`text-[10px] font-bold px-2 py-1 rounded-full bg-white/5 ${stat.change.startsWith('+') ? 'text-emerald-400' : 'text-red-400'}`}>
                {stat.change}
              </span>
            </div>
          </div>
        ))}
      </div>

      {/* New Lead Alert Toast */}
      <AnimatePresence>
        {newLeadAlert && (
          <motion.div 
            initial={{ opacity: 0, y: -50 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -50 }}
            className="fixed top-10 right-10 bg-gradient-to-r from-emerald-600 to-teal-500 text-white p-6 rounded-2xl shadow-2xl z-50 flex items-center gap-4 border border-emerald-400"
          >
            <div className="bg-white/20 p-3 rounded-full animate-pulse">
              <UserPlus size={24} />
            </div>
            <div>
              <h4 className="font-black text-lg uppercase tracking-wider">¡Nuevo Cliente Detectado!</h4>
              <p className="text-sm font-medium">{newLeadAlert.name || 'Desconocido'} (+{newLeadAlert.phone}) ha iniciado un chat.</p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Agente de Seguimiento -- activar/desactivar y aprobar/rechazar mensajes sensibles */}
      <FollowUpPanel />

      {/* Main Pipeline Area */}
      <div className="rounded-3xl bg-slate-900 border border-white/5 shadow-2xl overflow-hidden">
        <div className="p-6 border-b border-white/5 bg-white/5 flex flex-col md:flex-row justify-between gap-4">
          <div className="flex items-center gap-6">
            <h2 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em]">Listado de Oportunidades</h2>
            <div className="flex gap-2">
              {['all', 'hot', 'warm', 'cold'].map(t => (
                <button
                  key={t}
                  onClick={() => setFilter(t)}
                  className={`px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest transition-all ${filter === t ? 'bg-indigo-500 text-white shadow-lg shadow-indigo-500/20' : 'bg-white/5 text-slate-400 hover:bg-white/10'}`}
                >
                  {t}
                </button>
              ))}
            </div>
            <button
              onClick={fetchGeneralReport}
              title="Informe general de todos los leads (últimos 7 días)"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest bg-amber-500/10 text-amber-400 border border-amber-500/20 hover:bg-amber-500/20 transition-all"
            >
              <Sparkles size={12} /> Informe
            </button>
          </div>
          <div className="relative">
            <Search size={14} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" />
            <input 
              type="text" 
              placeholder="Buscar por nombre o teléfono..." 
              className="pl-10 pr-4 py-2.5 bg-black/40 border border-white/10 rounded-xl text-xs text-white focus:outline-none focus:border-indigo-500 transition-all w-full md:w-64"
              value={search}
              onChange={e => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-black/20 text-left">
                <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Lead / Contacto</th>
                <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Estado AI</th>
                <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Lead Score</th>
                <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Último Mensaje</th>
                {isMedicalTenant && (
                  <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Accesibilidad</th>
                )}
                <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {loading ? (
                <tr>
                  <td colSpan={isMedicalTenant ? 6 : 5} className="px-6 py-20 text-center">
                    <RefreshCw className="animate-spin text-indigo-500 mx-auto mb-4" size={32} />
                    <p className="text-slate-500 font-black uppercase tracking-widest text-[10px]">Sincronizando Leads...</p>
                  </td>
                </tr>
              ) : leads.length === 0 ? (
                <tr>
                  <td colSpan={isMedicalTenant ? 6 : 5} className="px-6 py-20 text-center text-slate-500 italic text-sm">
                    No se encontraron leads en la base de datos.
                  </td>
                </tr>
              ) : leads.map((lead, idx) => (
                <tr key={idx} className="group hover:bg-white/5 transition-all">
                  <td className="px-6 py-5">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white font-black text-xs">
                        {(lead.name || 'C').split(' ').map(n => n[0]).join('')}
                      </div>
                      <div>
                        <div className="text-sm font-bold text-white">{lead.name || 'Lead Anónimo'}</div>
                        <div className="text-[10px] text-slate-500 font-mono">+{lead.phone}</div>
                        {lead.last_followup_at && (
                          <div className="text-[9px] text-indigo-400 mt-0.5" title={new Date(lead.last_followup_at).toLocaleString()}>
                            📨 Seguimiento x{lead.followup_count || 1}
                          </div>
                        )}
                        {lead.accessibility_profile_type && lead.accessibility_profile_type !== 'standard' && !lead.accessibility_manually_set && (
                          <div className="flex items-center gap-1.5 mt-1" title="Alex Inclusive detectó automáticamente por patrones de escritura que este lead podría necesitar el modo accesible">
                            <span className="text-[9px] text-amber-400">
                              🔎 Posible accesibilidad ({Math.round((lead.accessibility_confidence || 0) * 100)}%)
                            </span>
                            <button
                              onClick={() => handleReviewAccessibility(lead, 'confirm')}
                              className="text-[9px] text-emerald-400 hover:text-emerald-300 font-black uppercase"
                              title="Confirmar: activar el modo accesible para este lead"
                            >
                              Confirmar
                            </button>
                            <button
                              onClick={() => handleReviewAccessibility(lead, 'reject')}
                              className="text-[9px] text-slate-500 hover:text-slate-300 font-black uppercase"
                              title="Descartar: este lead no necesita el modo accesible"
                            >
                              Descartar
                            </button>
                          </div>
                        )}
                        {lead.accessibility_profile_type === 'senior_dual' && lead.accessibility_manually_set && (
                          <div className="text-[9px] text-emerald-500 mt-0.5">
                            ♿ Accesibilidad confirmada
                          </div>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-5">
                    <div className="flex items-center gap-2">
                        <div className={`w-2 h-2 rounded-full ${STAGES.find(s => s.id === (lead.stage || 'new'))?.color || 'bg-slate-500'}`} />
                        <select 
                          value={lead.stage || 'new'}
                          onChange={(e) => handleStageChange(lead.id, e.target.value)}
                          className="bg-transparent text-[10px] font-black text-white uppercase tracking-wider focus:outline-none cursor-pointer hover:text-indigo-400 transition-colors"
                        >
                          {STAGES.map(s => (
                            <option key={s.id} value={s.id} className="bg-slate-900 text-white">
                              {s.label}
                            </option>
                          ))}
                        </select>
                    </div>
                  </td>
                  <td className="px-6 py-5">
                    <div className="flex items-center gap-3">
                        <div className="flex-1 h-1.5 bg-white/5 rounded-full overflow-hidden min-w-[80px]">
                            <motion.div 
                                initial={{ width: 0 }}
                                animate={{ width: `${lead.score || (lead.temp === 'HOT' ? 90 : lead.temp === 'WARM' ? 50 : 20)}%` }}
                                className={`h-full ${(lead.score || 0) > 80 || lead.temp === 'HOT' ? 'bg-emerald-500' : (lead.score || 0) > 50 || lead.temp === 'WARM' ? 'bg-amber-500' : 'bg-red-500'}`}
                            />
                        </div>
                        <span className="text-xs font-mono font-black text-white">{lead.score || (lead.temp === 'HOT' ? 90 : lead.temp === 'WARM' ? 50 : 20)}</span>
                    </div>
                  </td>
                  <td className="px-6 py-5">
                    <div className="max-w-[200px]">
                        <div className="text-[11px] text-slate-300 truncate font-medium">"{lead.lastMsg || 'Sin mensajes registrados'}"</div>
                        <div className="text-[9px] text-slate-600 mt-1 uppercase font-black">{lead.time || 'Reciente'}</div>
                    </div>
                  </td>
                  {isMedicalTenant && (
                    <td className="px-6 py-5">
                      <button
                        onClick={() => toggleMedicalFlag(lead)}
                        title="Marcar que este paciente necesita el modo accesible completo de ALEX IO (mensajes cortos, alto contraste, sin notas de voz)"
                        aria-label="Marcar que este paciente necesita el modo accesible completo de ALEX IO (mensajes cortos, alto contraste, sin notas de voz)"
                        className="transition-colors"
                      >
                        {(lead.tags || []).includes(MEDICAL_TAG)
                          ? <CheckCircle2 size={20} className="text-emerald-500" />
                          : <Circle size={20} className="text-slate-600 hover:text-slate-400" />}
                      </button>
                    </td>
                  )}
                  <td className="px-6 py-5">
                    <div className="flex items-center gap-2">
                        <button aria-label="Enviar mensaje" className="p-2 rounded-lg bg-white/5 text-slate-400 hover:text-white hover:bg-indigo-500 transition-all">
                            <MessageSquare size={16} />
                        </button>
                        <button
                          onClick={() => setSelectedLeadForInsights(lead)}
                          className="p-2 rounded-lg bg-white/5 text-slate-400 hover:text-white hover:bg-indigo-500 transition-all"
                          title="Ver Insights Predictivos"
                        >
                            <Zap size={16} className="text-amber-500" />
                        </button>
                        <button
                          onClick={() => handleToggleFollowUpOptOut(lead)}
                          className={`p-2 rounded-lg transition-all ${lead.followup_opt_out ? 'bg-amber-500/10 text-amber-400 hover:bg-amber-500/20' : 'bg-white/5 text-slate-400 hover:text-white hover:bg-indigo-500'}`}
                          title={lead.followup_opt_out ? 'Reactivar seguimientos automáticos para este lead' : 'Silenciar seguimientos automáticos para este lead'}
                          aria-label={lead.followup_opt_out ? 'Reactivar seguimientos automáticos para este lead' : 'Silenciar seguimientos automáticos para este lead'}
                        >
                            {lead.followup_opt_out ? <BellOff size={16} /> : <Bell size={16} />}
                        </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="p-6 bg-white/5 border-t border-white/5 flex justify-between items-center">
            <p className="text-[10px] text-slate-500 font-mono uppercase">Neural Lead Tracking Active • 99.9% Recall</p>
            <button className="text-[10px] font-black text-indigo-400 hover:text-white uppercase tracking-[0.2em] transition-all">Exportar Datos (.csv)</button>
        </div>
      </div>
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
            className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4"
            onClick={() => setShowGeneralReport(false)}
          >
            <motion.div
              initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }}
              onClick={e => e.stopPropagation()}
              className="bg-slate-900 border border-white/10 rounded-3xl shadow-2xl w-full max-w-2xl max-h-[85vh] overflow-y-auto p-6 space-y-6"
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="text-amber-400" size={20} />
                  <h3 className="text-sm font-black text-white uppercase tracking-widest">Informe General — Últimos 7 días</h3>
                </div>
                <button onClick={() => setShowGeneralReport(false)} aria-label="Cerrar informe general" className="text-slate-500 hover:text-white transition-colors">
                  <X size={18} />
                </button>
              </div>

              {loadingReport ? (
                <div className="flex items-center justify-center py-12">
                  <RefreshCw className="animate-spin text-amber-500" size={28} />
                </div>
              ) : !generalReport || generalReport.total === 0 ? (
                <p className="text-xs text-slate-500 italic text-center py-8">Todavía no hay suficientes conversaciones analizadas en los últimos 7 días.</p>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="p-4 rounded-xl bg-white/5 border border-white/5">
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest block">Chats Analizados</span>
                      <span className="text-2xl font-black text-white mt-1 block">{generalReport.total}</span>
                    </div>
                    <div className="p-4 rounded-xl bg-white/5 border border-white/5">
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest block">Prob. Promedio de Cierre</span>
                      <span className="text-2xl font-black text-emerald-400 mt-1 block">{generalReport.avgCloseProbability}%</span>
                    </div>
                    <div className="p-4 rounded-xl bg-white/5 border border-white/5">
                      <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest block">Temperatura</span>
                      <div className="flex gap-3 mt-1.5 text-xs font-bold font-mono">
                        <span className="text-red-400">🔥 {generalReport.temperatureDistribution?.hot || 0}</span>
                        <span className="text-amber-400">⚡ {generalReport.temperatureDistribution?.warm || 0}</span>
                        <span className="text-blue-400">❄️ {generalReport.temperatureDistribution?.cold || 0}</span>
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div className="p-4 rounded-xl bg-white/5 border border-white/5 space-y-3">
                      <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Qué preguntan / objeciones más comunes</h4>
                      {Object.keys(generalReport.topObjections || {}).length === 0 ? (
                        <p className="text-xs text-slate-500 italic">No se registraron objeciones en este periodo.</p>
                      ) : (
                        <div className="space-y-2">
                          {Object.entries(generalReport.topObjections).map(([type, count], idx) => (
                            <div key={idx} className="flex justify-between items-center text-xs">
                              <span className="text-slate-300 font-medium capitalize">{type === 'price' ? 'precio' : type === 'trust' ? 'confianza' : type === 'shipping' ? 'envío' : type === 'timing' ? 'tiempo' : type}</span>
                              <span className="px-2 py-0.5 bg-slate-800 text-white rounded font-mono font-bold">{count}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>

                    <div className="p-4 rounded-xl bg-white/5 border border-white/5 space-y-3">
                      <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Dónde se pierden los clientes</h4>
                      {Object.keys(generalReport.funnelDropouts || {}).length === 0 ? (
                        <p className="text-xs text-slate-500 italic">No hay datos de abandono disponibles.</p>
                      ) : (
                        <div className="space-y-2">
                          {Object.entries(generalReport.funnelDropouts).map(([stage, count], idx) => (
                            <div key={idx} className="flex justify-between items-center text-xs">
                              <span className="text-slate-300 font-medium capitalize">
                                {stage === 'greeting' ? 'Saludo' : stage === 'price_reveal' ? 'Revelación de Precio' : stage === 'closing' ? 'Cierre de Venta' : stage === 'qualification' ? 'Calificación' : stage === 'product_presentation' ? 'Presentación de Producto' : stage}
                              </span>
                              <span className="px-2 py-0.5 bg-red-500/10 text-red-400 rounded font-mono font-bold border border-red-500/20">{count}</span>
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
