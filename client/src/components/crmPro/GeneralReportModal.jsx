import React from 'react';
import { motion } from 'framer-motion';
import { Sparkles, X } from 'lucide-react';

// Modal de "Informe General -- Últimos 7 días": agrega
// conversation_analyses de todos los leads del tenant (objeciones más
// comunes, dónde se pierden los clientes en el funnel, distribución de
// temperatura).
//
// Extraído de CrmProTab.jsx (refactor de estructura, sin cambio de
// comportamiento) -- ver CLAUDE.md.
export default function GeneralReportModal({ onClose, loading, report }) {
  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4"
      onClick={onClose}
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
          <button onClick={onClose} aria-label="Cerrar informe general" className="text-slate-400 hover:text-[#0F172A] transition-colors">
            <X size={18} />
          </button>
        </div>

        {loading ? (
          <div className="py-12 text-center text-slate-400 text-sm">Cargando...</div>
        ) : !report || report.total === 0 ? (
          <p className="text-xs text-slate-400 italic text-center py-8">Todavía no hay suficientes conversaciones analizadas en los últimos 7 días.</p>
        ) : (
          <>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-semibold text-slate-500 block">Chats Analizados</span>
                <span className="text-2xl font-extrabold text-[#0F172A] mt-1 block">{report.total}</span>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-semibold text-slate-500 block">Prob. Promedio de Cierre</span>
                <span className="text-2xl font-extrabold text-emerald-600 mt-1 block">{report.avgCloseProbability}%</span>
              </div>
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-semibold text-slate-500 block">Temperatura</span>
                <div className="flex gap-3 mt-1.5 text-xs font-bold font-mono">
                  <span className="text-red-500">🔥 {report.temperatureDistribution?.hot || 0}</span>
                  <span className="text-amber-500">⚡ {report.temperatureDistribution?.warm || 0}</span>
                  <span className="text-blue-500">❄️ {report.temperatureDistribution?.cold || 0}</span>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
                <h4 className="text-[10px] font-semibold text-slate-500">Qué preguntan / objeciones más comunes</h4>
                {Object.keys(report.topObjections || {}).length === 0 ? (
                  <p className="text-xs text-slate-400 italic">No se registraron objeciones en este periodo.</p>
                ) : (
                  <div className="space-y-2">
                    {Object.entries(report.topObjections).map(([type, count], idx) => (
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
                {Object.keys(report.funnelDropouts || {}).length === 0 ? (
                  <p className="text-xs text-slate-400 italic">No hay datos de abandono disponibles.</p>
                ) : (
                  <div className="space-y-2">
                    {Object.entries(report.funnelDropouts).map(([stage, count], idx) => (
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
  );
}
