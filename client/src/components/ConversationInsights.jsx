import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { 
  X, Sparkles, Flame, Target, DollarSign, Calendar, Copy, Check, 
  AlertTriangle, CheckCircle, HelpCircle, ArrowRight, Zap, RefreshCw, BarChart2
} from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

export default function ConversationInsights({ lead, onClose, onRefreshLead }) {
  const [analysis, setAnalysis] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(false);

  const fetchAnalysis = async (forceAnalyze = false) => {
    setLoading(true);
    setError(null);
    try {
      if (forceAnalyze) {
        // 15 julio 2026: fetchJsonWithApiFallback devuelve { response, data },
        // no el body parseado directo -- acá se leía res.success/res.analysis
        // sobre el wrapper entero, que nunca los tiene, así que SIEMPRE caía
        // al error genérico aunque el análisis se generara bien.
        const { data: res } = await fetchJsonWithApiFallback('/api/saas/analyze-conversation', {
          method: 'POST',
          headers: getAuthHeaders(),
          body: JSON.stringify({ remoteJid: lead.remote_jid })
        });
        if (res.success && res.analysis) {
          setAnalysis(res.analysis);
          if (onRefreshLead) onRefreshLead();
        } else {
          throw new Error(res.error || 'No se pudo generar el análisis.');
        }
      } else {
        // Try fetching existing analysis first
        const { data: res } = await fetchJsonWithApiFallback('/api/saas/conversation-analyses', {
          headers: getAuthHeaders()
        });
        const existing = (res.analyses || []).find(a => a.remote_jid === lead.remote_jid);
        if (existing) {
          setAnalysis(existing.analysis);
        } else {
          // If none exists, run analysis
          await fetchAnalysis(true);
        }
      }
    } catch (err) {
      console.error('[Insights] Error fetching analysis:', err);
      setError(err.message || 'Error al obtener la analítica predictiva.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (lead?.remote_jid) {
      fetchAnalysis(false);
    }
  }, [lead]);

  const handleCopy = (text) => {
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getTempColor = (temp) => {
    switch (temp?.toLowerCase()) {
      case 'hot': return 'text-red-400 bg-red-500/10 border-red-500/20';
      case 'warm': return 'text-amber-400 bg-amber-500/10 border-amber-500/20';
      default: return 'text-blue-400 bg-blue-500/10 border-blue-500/20';
    }
  };

  const getResultLabel = (res) => {
    switch (res) {
      case 'sale_closed': return 'Venta Cerrada 🎉';
      case 'lost': return 'Perdido ❌';
      case 'follow_up_needed': return 'Seguimiento Requerido ⏳';
      case 'qualified': return 'Calificado 🎯';
      default: return res || 'Desconocido';
    }
  };

  const getFunnelLabel = (stage) => {
    switch (stage) {
      case 'greeting': return 'Saludo Inicial';
      case 'qualification': return 'Calificación / Preguntas';
      case 'product_presentation': return 'Presentación del Producto';
      case 'price_reveal': return 'Revelación del Precio';
      case 'closing': return 'Cierre de Venta';
      case 'payment': return 'Intento de Pago';
      default: return 'Ninguno / Completado';
    }
  };

  return (
    <motion.div 
      initial={{ opacity: 0, x: 100 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: 100 }}
      className="fixed top-0 right-0 h-screen w-full max-w-xl bg-slate-950 border-l border-white/10 shadow-2xl z-50 overflow-y-auto flex flex-col"
    >
      {/* Header */}
      <div className="p-6 border-b border-white/5 bg-white/5 flex items-center justify-between sticky top-0 z-10">
        <div>
          <div className="flex items-center gap-2">
            <span className="px-2 py-0.5 bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 rounded text-[9px] font-black uppercase tracking-widest flex items-center gap-1">
              <Sparkles size={10} /> IA Predictiva
            </span>
            {analysis?.priority_follow_up && (
              <span className="px-2 py-0.5 bg-red-500/20 text-red-400 border border-red-500/30 rounded text-[9px] font-black uppercase tracking-widest flex items-center gap-1 animate-pulse">
                🔥 Prioridad Alta
              </span>
            )}
          </div>
          <h2 className="text-xl font-black text-white mt-1">Insights del Lead</h2>
          <p className="text-slate-500 text-xs mt-1 font-mono">+{lead.phone || lead.remote_jid?.split('@')[0]}</p>
        </div>
        <div className="flex items-center gap-2">
          <button 
            onClick={() => fetchAnalysis(true)} 
            disabled={loading}
            className="p-2 rounded-xl bg-white/5 border border-white/10 text-slate-400 hover:text-white transition-all disabled:opacity-50"
            title="Recalcular análisis"
            aria-label="Recalcular análisis"
          >
            <RefreshCw size={16} className={loading ? 'animate-spin' : ''} />
          </button>
          <button
            onClick={onClose}
            aria-label="Cerrar"
            className="p-2 rounded-xl bg-white/5 border border-white/10 text-slate-400 hover:text-white transition-all"
          >
            <X size={16} />
          </button>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 p-6 space-y-6">
        {loading && !analysis && (
          <div className="flex flex-col items-center justify-center py-20 text-center space-y-4">
            <RefreshCw className="animate-spin text-indigo-500" size={36} />
            <p className="text-xs font-black text-slate-400 uppercase tracking-widest">Ejecutando algoritmos predictivos...</p>
          </div>
        )}

        {error && (
          <div className="p-4 rounded-xl bg-red-500/10 border border-red-500/20 flex gap-3 text-red-400">
            <AlertTriangle className="shrink-0" size={18} />
            <div>
              <h4 className="font-bold text-sm">Error en el análisis</h4>
              <p className="text-xs mt-1 text-slate-400">{error}</p>
            </div>
          </div>
        )}

        {analysis && (
          <div className="space-y-6 animate-in fade-in duration-500">
            {/* Key Scores Grid */}
            <div className="grid grid-cols-2 gap-4">
              <div className="p-5 rounded-2xl bg-white/5 border border-white/5 flex flex-col justify-between">
                <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                  <Flame size={12} className="text-red-400" /> Temperatura
                </div>
                <div className="mt-4 flex items-end justify-between">
                  <span className={`px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider border ${getTempColor(analysis.lead_temperature)}`}>
                    {analysis.lead_temperature || 'Desconocida'}
                  </span>
                  <span className="text-[9px] font-mono text-slate-500">Intento {analysis.purchase_intent_score || 0}/10</span>
                </div>
              </div>

              <div className="p-5 rounded-2xl bg-white/5 border border-white/5 flex flex-col justify-between">
                <div className="text-[10px] font-black text-slate-400 uppercase tracking-widest flex items-center gap-1.5">
                  <Target size={12} className="text-indigo-400" /> Probabilidad Cierre
                </div>
                <div className="mt-4 flex items-baseline gap-2">
                  <span className="text-3xl font-black text-white">{analysis.predicted_close_probability || 0}%</span>
                  <span className="text-[9px] font-black text-emerald-400 uppercase tracking-widest">{getResultLabel(analysis.conversation_result)}</span>
                </div>
              </div>
            </div>

            {/* recommendations */}
            <div className="p-6 rounded-2xl bg-gradient-to-r from-indigo-900/40 to-slate-900 border border-indigo-500/20 space-y-4">
              <div className="flex items-center gap-2">
                <Zap size={16} className="text-amber-400 animate-pulse" />
                <h3 className="text-xs font-black text-indigo-300 uppercase tracking-widest">Siguiente Acción Recomendada</h3>
              </div>
              <div className="text-xs font-semibold text-slate-300 bg-black/40 p-3.5 rounded-xl border border-white/5 relative group">
                <p className="italic">"{analysis.recommendations?.next_action_message}"</p>
                <button 
                  onClick={() => handleCopy(analysis.recommendations?.next_action_message)}
                  className="absolute top-3 right-3 p-1.5 bg-white/5 hover:bg-indigo-500 hover:text-white rounded-lg text-slate-400 transition-all opacity-0 group-hover:opacity-100"
                  title="Copiar mensaje"
                >
                  {copied ? <Check size={12} /> : <Copy size={12} />}
                </button>
              </div>
              <div className="flex justify-between items-center text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                <span>Acción: <strong className="text-white">{analysis.recommendations?.next_action || 'ninguna'}</strong></span>
                {copied && <span className="text-emerald-400 lowercase font-mono">copiado!</span>}
              </div>
            </div>

            {/* Objections section */}
            <div className="space-y-4">
              <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                <AlertTriangle size={14} className="text-amber-500" /> Objeciones y Fricción
              </h3>
              {(!analysis.objections || analysis.objections.length === 0) ? (
                <div className="p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-xs text-emerald-400 flex items-center gap-2">
                  <CheckCircle size={14} /> No se detectaron objeciones en la conversación.
                </div>
              ) : (
                <div className="space-y-3">
                  {analysis.objections.map((obj, i) => (
                    <div key={i} className="p-4 rounded-xl bg-white/5 border border-white/5 space-y-3">
                      <div className="flex justify-between items-center">
                        <span className="px-2 py-0.5 bg-amber-500/10 border border-amber-500/20 text-amber-400 rounded text-[9px] font-black uppercase tracking-wider">
                          Tipo: {obj.type || 'Fricción'}
                        </span>
                        <span className="text-[9px] font-mono text-slate-500">Bot: {obj.how_bot_handled}</span>
                      </div>
                      <p className="text-xs italic text-slate-300 bg-white/5 p-2.5 rounded-lg">"{obj.quote}"</p>
                      {obj.suggested_rebuttal && (
                        <div className="bg-indigo-500/10 border border-indigo-500/20 p-3 rounded-lg flex items-start gap-3">
                          <Zap size={14} className="text-indigo-400 shrink-0 mt-0.5" />
                          <div>
                            <span className="text-[9px] font-black text-indigo-300 uppercase tracking-wider">Rebatir con:</span>
                            <p className="text-xs text-slate-300 mt-1">{obj.suggested_rebuttal}</p>
                            <button 
                              onClick={() => handleCopy(obj.suggested_rebuttal)}
                              className="mt-2 text-[10px] font-bold text-indigo-400 hover:text-white uppercase tracking-wider flex items-center gap-1 transition-colors"
                            >
                              <Copy size={10} /> Copiar rebuttal
                            </button>
                          </div>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Funnel Details */}
            <div className="space-y-4">
              <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                <BarChart2 size={14} className="text-indigo-400" /> Diagnóstico del Funnel
              </h3>
              <div className="p-4 rounded-xl bg-white/5 border border-white/5 space-y-3">
                <div className="flex justify-between items-center text-xs">
                  <span className="text-slate-400">Punto de salida (Abandono):</span>
                  <span className="font-bold text-white bg-red-500/10 border border-red-500/20 px-2 py-0.5 rounded text-[10px] uppercase font-mono">
                    {getFunnelLabel(analysis.funnel?.abandonment_stage)}
                  </span>
                </div>
                {analysis.funnel?.main_friction_point && (
                  <div className="text-xs">
                    <span className="text-slate-400 block mb-1">Causa principal:</span>
                    <p className="text-slate-300 font-medium">{analysis.funnel.main_friction_point}</p>
                  </div>
                )}
                {analysis.funnel?.friction_signals?.length > 0 && (
                  <div className="text-xs space-y-1">
                    <span className="text-slate-400">Señales detectadas:</span>
                    <div className="flex flex-wrap gap-1.5 mt-1">
                      {analysis.funnel.friction_signals.map((sig, idx) => (
                        <span key={idx} className="px-2 py-0.5 bg-slate-800 text-slate-400 rounded text-[9px] font-mono">
                          {sig}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Business/Client Signals */}
            <div className="space-y-4">
              <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                <HelpCircle size={14} className="text-blue-400" /> Señales del Lead
              </h3>
              <div className="p-5 rounded-xl bg-white/5 border border-white/5 grid grid-cols-2 gap-4 text-xs">
                <div>
                  <span className="text-slate-500 block">Urgencia:</span>
                  <span className={`font-bold ${analysis.client_signals?.urgency_detected ? 'text-red-400' : 'text-slate-300'}`}>
                    {analysis.client_signals?.urgency_detected ? 'Sí' : 'No'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Presupuesto estimado:</span>
                  <span className="font-bold text-white uppercase">{analysis.client_signals?.budget_signals || 'desconocido'}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Toma decisiones:</span>
                  <span className="font-bold text-white">
                    {analysis.client_signals?.decision_maker === true ? 'Sí' : analysis.client_signals?.decision_maker === false ? 'No' : 'Desconocido'}
                  </span>
                </div>
                <div>
                  <span className="text-slate-500 block">Plazo de Compra:</span>
                  <span className="font-bold text-white uppercase">{analysis.client_signals?.buying_timeline || 'desconocido'}</span>
                </div>
                {analysis.client_signals?.competitor_mentioned && (
                  <div className="col-span-2 border-t border-white/5 pt-3">
                    <span className="text-slate-500 block">Competidor mencionado:</span>
                    <span className="font-bold text-amber-400">{analysis.client_signals.competitor_mentioned}</span>
                  </div>
                )}
              </div>
            </div>

            {/* Performance of Bot */}
            <div className="space-y-4">
              <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest flex items-center gap-2">
                <CheckCircle size={14} className="text-emerald-400" /> Rendimiento del Bot
              </h3>
              <div className="p-4 rounded-xl bg-white/5 border border-white/5 space-y-3 text-xs">
                <div className="flex justify-between items-center">
                  <span className="text-slate-400">Calidad respuesta:</span>
                  <span className="font-bold text-white uppercase">{analysis.bot_performance?.response_quality || 'buena'}</span>
                </div>
                {analysis.bot_performance?.best_moment && (
                  <div>
                    <span className="text-slate-500 block mb-1">Mejor momento:</span>
                    <p className="text-slate-300 italic">"{analysis.bot_performance.best_moment}"</p>
                  </div>
                )}
                {analysis.bot_performance?.missed_opportunities?.length > 0 && (
                  <div className="space-y-1">
                    <span className="text-slate-500 block">Oportunidades perdidas:</span>
                    <ul className="list-disc list-inside text-slate-400 space-y-1">
                      {analysis.bot_performance.missed_opportunities.map((opp, idx) => (
                        <li key={idx} className="leading-relaxed">{opp}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </div>

            {/* Ad Optimization & Guion */}
            <div className="space-y-4">
              <h3 className="text-xs font-black text-slate-400 uppercase tracking-widest">Recomendaciones de Sistema</h3>
              <div className="p-4 rounded-xl bg-white/5 border border-white/5 space-y-4 text-xs">
                {analysis.recommendations?.ad_optimization && (
                  <div>
                    <span className="text-indigo-300 font-bold block mb-1">Optimización de Anuncio / Landing:</span>
                    <p className="text-slate-300">{analysis.recommendations.ad_optimization}</p>
                  </div>
                )}
                {analysis.recommendations?.script_improvement && (
                  <div className="border-t border-white/5 pt-3">
                    <span className="text-indigo-300 font-bold block mb-1">Ajuste de Guion para el Bot:</span>
                    <p className="text-slate-300">{analysis.recommendations.script_improvement}</p>
                  </div>
                )}
              </div>
            </div>

          </div>
        )}
      </div>
    </motion.div>
  );
}
