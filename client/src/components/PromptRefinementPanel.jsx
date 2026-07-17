import React, { useState, useEffect } from 'react';
import { Zap, ZapOff, Clock, Check, X, RefreshCw, Brain, ChevronDown, ChevronUp } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

const CONFIDENCE_LABELS = { high: 'Alta confianza', medium: 'Confianza media', low: 'Baja confianza' };

// 17 julio 2026 (Fase B, CLAUDE.md sección 52/53): a diferencia de
// FollowUpPanel.jsx (addon pago, gateado por hasAddon), esto es una
// feature del core -- sin card de "Bloqueado", sin chequeo de compra. Es
// per-BOT, no per-tenant, por eso recibe instanceId como prop en vez de
// leer un status global.
export default function PromptRefinementPanel({ instanceId }) {
    const [enabled, setEnabled] = useState(false);
    const [pending, setPending] = useState(null);
    const [loading, setLoading] = useState(true);
    const [toggling, setToggling] = useState(false);
    const [resolving, setResolving] = useState(false);
    const [expanded, setExpanded] = useState(false);

    const loadStatus = async () => {
        if (!instanceId) { setLoading(false); return; }
        setLoading(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback(`/api/saas/prompt-refinement/${instanceId}/status`);
            if (response.ok) {
                setEnabled(!!data.enabled);
                setPending(data.pending || null);
            }
        } catch (e) {
            console.error('[PromptRefinementPanel] Error loading status:', e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadStatus();
        setExpanded(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [instanceId]);

    const handleToggle = async () => {
        const next = !enabled;
        setToggling(true);
        setEnabled(next); // optimistic
        try {
            const { response } = await fetchJsonWithApiFallback(`/api/saas/prompt-refinement/${instanceId}/toggle`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ enabled: next })
            });
            if (!response.ok) throw new Error('toggle failed');
        } catch (e) {
            setEnabled(!next); // rollback
            alert('No se pudo cambiar el estado del refinamiento de prompt');
        } finally {
            setToggling(false);
        }
    };

    const handleResolve = async (action) => {
        if (!pending) return;
        setResolving(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback(`/api/saas/prompt-refinement/queue/${pending.id}/${action}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo procesar');
            setPending(null);
        } catch (e) {
            alert(e.message || 'No se pudo procesar la sugerencia');
        } finally {
            setResolving(false);
        }
    };

    if (!instanceId) return null;

    if (loading) {
        return (
            <div className="rounded-3xl bg-slate-900 border border-white/5 shadow-2xl p-10 text-center">
                <RefreshCw className="animate-spin text-indigo-500 mx-auto" size={24} />
            </div>
        );
    }

    return (
        <div className="rounded-3xl bg-slate-900 border border-white/5 shadow-2xl overflow-hidden">
            <div className="p-6 border-b border-white/5 bg-white/5 flex flex-col md:flex-row justify-between gap-4">
                <div className="flex items-center gap-3">
                    <Brain size={16} className="text-indigo-400" />
                    <h2 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em]">Refinamiento Automático de Prompt</h2>
                    <button
                        onClick={handleToggle}
                        disabled={toggling}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all disabled:opacity-50 ${enabled ? 'bg-emerald-900/40 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-500 border border-slate-700'}`}
                    >
                        {enabled ? <Zap size={14} /> : <ZapOff size={14} />}
                        {enabled ? 'Activado' : 'Desactivado'}
                    </button>
                </div>
                <button
                    onClick={loadStatus}
                    className="flex items-center gap-2 text-[10px] font-black text-slate-500 hover:text-white uppercase tracking-widest transition-all"
                >
                    <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Actualizar
                </button>
            </div>

            <div className="p-6">
                <p className="text-[10px] text-slate-500 mb-4">
                    Analiza las conversaciones reales de este bot y, si aparece un patrón recurrente, sugiere una mejora al prompt -- nunca se aplica sola, siempre pedimos tu aprobación primero.
                </p>

                {!pending ? (
                    <p className="text-xs text-slate-500 italic text-center py-6">
                        {enabled ? 'Sin sugerencias pendientes por ahora.' : 'Activá el refinamiento para que empecemos a analizar las conversaciones de este bot.'}
                    </p>
                ) : (
                    <div className="p-4 rounded-2xl bg-black/20 border border-white/5 space-y-3">
                        <div className="flex items-center justify-between flex-wrap gap-2">
                            <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border ${pending.confidence === 'high' ? 'bg-emerald-900/40 text-emerald-400 border-emerald-500/30' : 'bg-amber-900/40 text-amber-400 border-amber-500/30'}`}>
                                {CONFIDENCE_LABELS[pending.confidence] || pending.confidence}
                            </span>
                            <div className="flex items-center gap-1 text-[9px] text-slate-600">
                                <Clock size={10} />
                                Expira {new Date(pending.expires_at).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                            </div>
                        </div>

                        {pending.rationale && (
                            <p className="text-xs text-slate-300">{pending.rationale}</p>
                        )}

                        <button
                            onClick={() => setExpanded(!expanded)}
                            className="flex items-center gap-1 text-[10px] font-black text-indigo-400 hover:text-indigo-300 uppercase tracking-widest"
                        >
                            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
                            {expanded ? 'Ocultar comparación' : 'Ver prompt actual vs sugerido'}
                        </button>

                        {expanded && (
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mt-2">
                                <div>
                                    <p className="text-[9px] font-black text-slate-500 uppercase tracking-widest mb-1">Actual</p>
                                    <pre className="text-[10px] text-slate-400 whitespace-pre-wrap bg-black/30 rounded-xl p-3 max-h-64 overflow-auto font-mono">{pending.current_prompt}</pre>
                                </div>
                                <div>
                                    <p className="text-[9px] font-black text-indigo-400 uppercase tracking-widest mb-1">Sugerido</p>
                                    <pre className="text-[10px] text-slate-200 whitespace-pre-wrap bg-black/30 rounded-xl p-3 max-h-64 overflow-auto font-mono">{pending.suggested_prompt}</pre>
                                </div>
                            </div>
                        )}

                        <div className="flex items-center gap-2 pt-1">
                            <button
                                onClick={() => handleResolve('approve')}
                                disabled={resolving}
                                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-900/40 text-emerald-400 border border-emerald-500/30 text-[10px] font-black uppercase tracking-widest hover:bg-emerald-900/60 transition-all disabled:opacity-50"
                            >
                                <Check size={12} /> Aprobar y aplicar
                            </button>
                            <button
                                onClick={() => handleResolve('reject')}
                                disabled={resolving}
                                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-900/40 text-red-400 border border-red-500/30 text-[10px] font-black uppercase tracking-widest hover:bg-red-900/60 transition-all disabled:opacity-50"
                            >
                                <X size={12} /> Rechazar
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
