import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Target, TrendingUp, Users, Search, MessageSquare, MoreVertical, RefreshCw } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

const STAGES = [
  { id: 'new',       label: 'Nuevos',          color: 'bg-blue-500' },
  { id: 'qualified', label: 'Calificados',      color: 'bg-purple-500' },
  { id: 'engaged',   label: 'En Conversación',  color: 'bg-amber-500' },
  { id: 'converted', label: 'Cerrados',         color: 'bg-emerald-500' }
];

const TEMP_COLOR = { HOT: 'text-red-400', WARM: 'text-amber-400', COLD: 'text-blue-400' };

export default function CRMTab() {
  const [leads,   setLeads]   = useState([]);
  const [stats,   setStats]   = useState({ hot: 0, warm: 0, cold: 0, conversionRate: '0.0' });
  const [loading, setLoading] = useState(false);
  const [error,   setError]   = useState(null);
  const [filter,  setFilter]  = useState('all');
  const [search,  setSearch]  = useState('');

  const fetchLeads = async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: 50 });
      if (filter !== 'all') params.append('stage', filter);
      if (search) params.append('search', search);

      // 15 julio 2026: fetchJsonWithApiFallback devuelve { response, data },
      // no el body parseado directo -- acá leía res.leads/res.stats sobre el
      // wrapper entero, que nunca los tiene (siempre quedaba vacío).
      const { data: res } = await fetchJsonWithApiFallback(`/api/crm/leads?${params}`, {
        headers: getAuthHeaders()
      });
      setLeads(res.leads || []);
      if (res.stats) setStats(res.stats);
    } catch (err) {
      setError('No se pudieron cargar los leads. Intenta de nuevo.');
      console.error('Error fetching leads:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { fetchLeads(); }, [filter]);

  const handleSearch = (e) => {
    if (e.key === 'Enter') fetchLeads();
    setSearch(e.target.value);
  };

  const statCards = [
    { label: 'Leads Totales',     value: leads.length.toString(), icon: Users,      color: 'text-blue-400' },
    { label: 'Tasa de Conversión', value: `${stats.conversionRate}%`, icon: Target, color: 'text-emerald-400' },
    { label: 'HOT / WARM / COLD', value: `${stats.hot} / ${stats.warm} / ${stats.cold}`, icon: TrendingUp, color: 'text-amber-400' }
  ];

  return (
    <div className="space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">

      {/* Stats */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {statCards.map((stat, i) => (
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
            <h3 className="text-3xl font-black text-white">{stat.value}</h3>
          </div>
        ))}
      </div>

      {/* Pipeline Table */}
      <div className="rounded-3xl bg-slate-900 border border-white/5 shadow-2xl overflow-hidden">
        <div className="p-6 border-b border-white/5 bg-white/5 flex flex-col md:flex-row justify-between gap-4">
          <div className="flex items-center gap-6">
            <h2 className="text-xl font-black text-white uppercase tracking-tighter">Pipeline de Ventas</h2>
            <div className="flex gap-2">
              {['all', 'new', 'qualified', 'engaged', 'converted'].map(t => (
                <button key={t} onClick={() => setFilter(t)}
                  className={`px-4 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest transition-all
                    ${filter === t ? 'bg-indigo-500 text-white shadow-lg shadow-indigo-500/20' : 'bg-white/5 text-slate-400 hover:bg-white/10'}`}>
                  {t === 'all' ? 'Todos' : STAGES.find(s => s.id === t)?.label || t}
                </button>
              ))}
            </div>
          </div>
          <div className="flex gap-2">
            <div className="relative">
              <Search size={14} className="absolute left-4 top-1/2 -translate-y-1/2 text-slate-500" />
              <input type="text" placeholder="Buscar..." value={search}
                onChange={e => setSearch(e.target.value)}
                onKeyDown={handleSearch}
                className="pl-10 pr-4 py-2.5 bg-black/40 border border-white/10 rounded-xl text-xs text-white focus:outline-none focus:border-indigo-500 transition-all w-48" />
            </div>
            <button onClick={fetchLeads} aria-label="Actualizar"
              className="p-2.5 rounded-xl bg-white/5 text-slate-400 hover:text-white hover:bg-indigo-500 transition-all">
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="bg-black/20 text-left">
                <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Lead</th>
                <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Temperatura</th>
                <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Score</th>
                <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Resumen</th>
                <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Etapa</th>
                <th className="px-6 py-4 text-[10px] font-black text-slate-500 uppercase tracking-widest">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {loading ? (
                <tr><td colSpan="6" className="px-6 py-20 text-center">
                  <RefreshCw className="animate-spin text-indigo-500 mx-auto mb-4" size={32} />
                  <p className="text-slate-500 font-black uppercase tracking-widest text-[10px]">Cargando leads...</p>
                </td></tr>
              ) : error ? (
                <tr><td colSpan="6" className="px-6 py-12 text-center text-red-400 text-sm">{error}</td></tr>
              ) : leads.length === 0 ? (
                <tr><td colSpan="6" className="px-6 py-20 text-center text-slate-500 italic text-sm">
                  No hay leads todavía. Los leads se detectan automáticamente cuando un contacto muestra interés.
                </td></tr>
              ) : leads.map((lead, idx) => (
                <tr key={lead.id || idx} className="group hover:bg-white/5 transition-all">
                  <td className="px-6 py-5">
                    <div className="flex items-center gap-3">
                      <div className="w-10 h-10 rounded-full bg-gradient-to-br from-indigo-500 to-purple-600 flex items-center justify-center text-white font-black text-xs">
                        {(lead.name || 'L').split(' ').map(n => n[0]).join('').toUpperCase()}
                      </div>
                      <div>
                        <div className="text-sm font-bold text-white">{lead.name || 'Lead Anónimo'}</div>
                        <div className="text-[10px] text-slate-500 font-mono">{lead.phone || lead.remote_jid?.split('@')[0]}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-6 py-5">
                    <span className={`text-[10px] font-black uppercase tracking-widest ${TEMP_COLOR[lead.temperature] || 'text-slate-400'}`}>
                      {lead.temperature || 'COLD'}
                    </span>
                  </td>
                  <td className="px-6 py-5">
                    <div className="flex items-center gap-3">
                      <div className="flex-1 h-1.5 bg-white/5 rounded-full overflow-hidden min-w-[60px]">
                        <motion.div
                          initial={{ width: 0 }}
                          animate={{ width: `${lead.score || 0}%` }}
                          className={`h-full ${(lead.score || 0) > 80 ? 'bg-emerald-500' : (lead.score || 0) > 50 ? 'bg-amber-500' : 'bg-red-500'}`}
                        />
                      </div>
                      <span className="text-xs font-mono font-black text-white">{lead.score || 0}</span>
                    </div>
                  </td>
                  <td className="px-6 py-5">
                    <div className="max-w-[220px] text-[11px] text-slate-300 truncate">{lead.summary || '—'}</div>
                  </td>
                  <td className="px-6 py-5">
                    <div className="flex items-center gap-2">
                      <div className={`w-2 h-2 rounded-full ${STAGES.find(s => s.id === lead.stage)?.color || 'bg-slate-500'}`} />
                      <span className="text-[10px] font-black text-white uppercase tracking-wider">
                        {STAGES.find(s => s.id === lead.stage)?.label || 'Nuevo'}
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-5">
                    <div className="flex items-center gap-2">
                      <button aria-label="Enviar mensaje" className="p-2 rounded-lg bg-white/5 text-slate-400 hover:text-white hover:bg-indigo-500 transition-all">
                        <MessageSquare size={16} />
                      </button>
                      <button aria-label="Más opciones" className="p-2 rounded-lg bg-white/5 text-slate-400 hover:text-white hover:bg-indigo-500 transition-all">
                        <MoreVertical size={16} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className="p-6 bg-white/5 border-t border-white/5 flex justify-between items-center">
          <p className="text-[10px] text-slate-500 font-mono uppercase">
            {leads.length} leads • Calificados por IA
          </p>
          <button className="text-[10px] font-black text-indigo-400 hover:text-white uppercase tracking-[0.2em] transition-all">
            Ver Pipeline Completo →
          </button>
        </div>
      </div>
    </div>
  );
}
