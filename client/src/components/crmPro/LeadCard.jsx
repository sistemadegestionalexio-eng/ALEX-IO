import React from 'react';
import { motion } from 'framer-motion';
import { MessageSquare, Phone, UserCheck, CheckCircle2, Circle, BellOff, Bell, Sparkles } from 'lucide-react';
import { getChannelIcon, getChannelLabel } from '../../utils/channelIcons';
import { COLUMNS, MEDICAL_TAG, TEMP_BADGE } from './constants';

// Tarjeta individual de lead en el tablero Kanban -- draggable, con doble
// click para abrir la conversación real y los accesos rápidos (insights,
// llamar, escalar a humano, silenciar seguimiento, accesibilidad).
//
// Extraído de CrmProTab.jsx (refactor de estructura, sin cambio de
// comportamiento) -- ver CLAUDE.md.
export default function LeadCard({
  lead,
  isMedicalTenant,
  isDragging,
  onDragStart,
  onDragEnd,
  onOpenConversation,
  onOpenInsights,
  onStageChange,
  onToggleMedicalFlag,
  onReviewAccessibility,
  onEscalateToHuman,
  onToggleFollowUpOptOut,
  // columns/channelLabels: nombres ya personalizados por el tenant (ver
  // GET /api/crm/labels) -- default a los textos de siempre si no vienen,
  // así los tests/usos existentes que no pasan estas props no cambian.
  columns = COLUMNS,
  channelLabels,
}) {
  const badge = TEMP_BADGE[lead.temperature] || TEMP_BADGE.COLD;
  const BadgeIcon = badge.icon;

  return (
    <motion.div
      layout
      draggable
      onDragStart={(e) => { e.dataTransfer.setData('text/plain', lead.id); onDragStart(lead.id); }}
      onDragEnd={onDragEnd}
      onDoubleClick={() => onOpenConversation(lead)}
      title="Doble click para ver la conversación y contactar al lead"
      className={`p-3 rounded-xl bg-white border border-slate-200 shadow-sm cursor-grab active:cursor-grabbing hover:shadow-md transition-shadow ${isDragging ? 'opacity-40' : ''}`}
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

      <div className="mt-2 flex items-center gap-1.5 flex-wrap">
        <div className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold ${badge.className}`}>
          <BadgeIcon size={10} /> {badge.label} · {lead.score ?? 0}
        </div>
        {lead.hot_alerted && (
          <div
            title="Este lead superó el umbral de Lead Caliente (score >= 60) y ya se avisó a alguien del negocio"
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-semibold bg-red-50 text-red-700 border-red-200 animate-pulse"
          >
            🔥 Lead caliente
          </div>
        )}
      </div>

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
          <button onClick={() => onReviewAccessibility(lead, 'confirm')} className="text-[9px] text-emerald-600 hover:text-emerald-700 font-bold">Confirmar</button>
          <button onClick={() => onReviewAccessibility(lead, 'reject')} className="text-[9px] text-slate-400 hover:text-slate-600 font-bold">Descartar</button>
        </div>
      )}
      {lead.accessibility_profile_type === 'senior_dual' && lead.accessibility_manually_set && (
        <div className="text-[9px] text-emerald-600 mt-1">♿ Accesibilidad confirmada</div>
      )}

      {isMedicalTenant && (
        <button
          onClick={() => onToggleMedicalFlag(lead)}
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
        <span title={`Llegó por ${getChannelLabel(lead.channel, channelLabels)}`} className="flex items-center gap-1 text-[10px] font-semibold text-slate-500 shrink-0">
          {getChannelIcon(lead.channel, 12)} {getChannelLabel(lead.channel, channelLabels)}
        </span>
        <select
          value={lead.stage || 'new'}
          onChange={(e) => onStageChange(lead.id, e.target.value)}
          title="Mover a otra columna a mano -- por ejemplo, si vos lo contactaste manualmente"
          aria-label="Mover lead a otra columna manualmente"
          className="text-[10px] font-semibold text-slate-600 bg-slate-50 border border-slate-200 rounded-lg px-1.5 py-1 focus:outline-none focus:border-[#F97316] max-w-[110px]"
        >
          {columns.map(c => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
        </select>
      </div>

      <div className="flex items-center gap-1 mt-1.5 pt-2 border-t border-slate-100">
        <button
          onClick={() => onOpenConversation(lead)}
          title="Leer conversación / reclasificar"
          className="p-1.5 rounded-lg text-slate-400 hover:text-[#F97316] hover:bg-orange-50 transition-all"
        >
          <MessageSquare size={14} />
        </button>
        <button
          onClick={() => onOpenInsights(lead)}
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
          onClick={() => onEscalateToHuman(lead)}
          title="Escalar a un humano (pausa el bot en esta conversación)"
          aria-label="Escalar a un humano"
          className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 hover:bg-blue-50 transition-all"
        >
          <UserCheck size={14} />
        </button>
        <button
          onClick={() => onToggleFollowUpOptOut(lead)}
          title={lead.followup_opt_out ? 'Reactivar seguimientos automáticos' : 'Silenciar seguimientos automáticos'}
          aria-label={lead.followup_opt_out ? 'Reactivar seguimientos automáticos' : 'Silenciar seguimientos automáticos'}
          className={`p-1.5 rounded-lg transition-all ${lead.followup_opt_out ? 'text-amber-500 hover:bg-amber-50' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'}`}
        >
          {lead.followup_opt_out ? <BellOff size={14} /> : <Bell size={14} />}
        </button>
      </div>
    </motion.div>
  );
}
