import React from 'react';
import { Search, Sparkles, Download, X } from 'lucide-react';

// Filtros reales (antes eran decorativos -- ver plan, punto 4): por
// temperatura (chips), por nombre/teléfono/email (buscador) y por fecha
// (último mensaje), aplicados ANTES de agrupar por columna. 19 oct 2026:
// agregado el filtro de fecha, a pedido del dueño -- usa last_message_at
// (el mismo campo ya usado en la exportación CSV, "cuándo habló por
// última vez"), no created_at.
//
// Extraído de CrmProTab.jsx (refactor de estructura, sin cambio de
// comportamiento) -- ver CLAUDE.md.
export default function FilterBar({
  tempFilter,
  onTempFilterChange,
  onShowReport,
  onExportCSV,
  exportDisabled,
  dateFrom,
  dateTo,
  onDateFromChange,
  onDateToChange,
  onClearDates,
  search,
  onSearchChange,
}) {
  return (
    <div className="flex flex-col md:flex-row justify-between gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {['all', 'hot', 'warm', 'cold'].map(t => (
          <button
            key={t}
            onClick={() => onTempFilterChange(t)}
            className={`px-3 py-1.5 rounded-full text-xs font-semibold capitalize transition-all ${tempFilter === t ? 'bg-[#F97316] text-white' : 'bg-white text-slate-500 border border-slate-200 hover:border-slate-300'}`}
          >
            {t === 'all' ? 'Todos' : t === 'hot' ? 'Calientes' : t === 'warm' ? 'Tibios' : 'Fríos'}
          </button>
        ))}
        <button
          onClick={onShowReport}
          title="Informe general de todos los leads (últimos 7 días)"
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200 hover:bg-amber-100 transition-all"
        >
          <Sparkles size={12} /> Informe
        </button>
        <button
          onClick={onExportCSV}
          disabled={exportDisabled}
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
            onChange={e => onDateFromChange(e.target.value)}
            className="text-xs text-[#0F172A] focus:outline-none bg-transparent"
          />
        </div>
        <div className="flex items-center gap-1.5 bg-white border border-slate-200 rounded-xl px-2.5 py-1.5">
          <label className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Hasta</label>
          <input
            type="date"
            value={dateTo}
            min={dateFrom || undefined}
            onChange={e => onDateToChange(e.target.value)}
            className="text-xs text-[#0F172A] focus:outline-none bg-transparent"
          />
        </div>
        {(dateFrom || dateTo) && (
          <button
            onClick={onClearDates}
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
            onChange={e => onSearchChange(e.target.value)}
          />
        </div>
      </div>
    </div>
  );
}
