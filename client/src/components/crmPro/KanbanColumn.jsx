import React from 'react';
import LeadCard from './LeadCard';

// Una columna del tablero Kanban (zona de drop + lista de tarjetas).
//
// Extraído de CrmProTab.jsx (refactor de estructura, sin cambio de
// comportamiento) -- ver CLAUDE.md.
export default function KanbanColumn({
  column,
  leads,
  isDragOver,
  draggingLeadId,
  onDragOver,
  onDragLeave,
  onDrop,
  isMedicalTenant,
  onLeadDragStart,
  onLeadDragEnd,
  onOpenConversation,
  onOpenInsights,
  onStageChange,
  onToggleMedicalFlag,
  onReviewAccessibility,
  onEscalateToHuman,
  onToggleFollowUpOptOut,
  columns,
  channelLabels,
}) {
  return (
    <div
      onDragOver={(e) => { e.preventDefault(); onDragOver(column.id); }}
      onDragLeave={() => onDragLeave(column.id)}
      onDrop={(e) => onDrop(e, column.id)}
      className={`rounded-2xl border transition-colors ${isDragOver ? 'border-[#F97316] bg-orange-50/40' : 'border-slate-200 bg-slate-50/60'} min-h-[200px]`}
    >
      <div className="p-3 flex items-center justify-between border-b border-slate-200">
        <div className="flex items-center gap-2">
          <span className={`w-2 h-2 rounded-full ${column.accent}`} />
          <span className="text-xs font-bold text-[#0F172A]">{column.label}</span>
        </div>
        <span className="text-[10px] font-semibold text-slate-400">{leads.length}</span>
      </div>
      <div className="p-2 space-y-2">
        {leads.map(lead => (
          <LeadCard
            key={lead.id}
            lead={lead}
            isMedicalTenant={isMedicalTenant}
            isDragging={draggingLeadId === lead.id}
            onDragStart={onLeadDragStart}
            onDragEnd={onLeadDragEnd}
            onOpenConversation={onOpenConversation}
            onOpenInsights={onOpenInsights}
            onStageChange={onStageChange}
            onToggleMedicalFlag={onToggleMedicalFlag}
            onReviewAccessibility={onReviewAccessibility}
            onEscalateToHuman={onEscalateToHuman}
            onToggleFollowUpOptOut={onToggleFollowUpOptOut}
            columns={columns}
            channelLabels={channelLabels}
          />
        ))}
        {leads.length === 0 && (
          <div className="py-8 text-center text-[10px] text-slate-300 italic">Sin leads acá</div>
        )}
      </div>
    </div>
  );
}
