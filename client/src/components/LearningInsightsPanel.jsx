import React, { useState, useEffect } from 'react';
import { Sparkles, RefreshCw, TrendingUp, TrendingDown, MessageSquare, Zap, X } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

const PATTERN_TYPE_LABELS = {
    winning_tactic: 'Táctica ganadora',
    losing_tactic: 'Táctica perdedora',
    objection_rebuttal: 'Respuesta a objeción',
    engagement_hook: 'Gancho de interés',
};

const OUTCOME_LABELS = {
    positive_engagement: 'Interés positivo',
    objection: 'Objeción',
    objection_resolved: 'Objeción resuelta',
    abandonment_risk: 'Riesgo de abandono',
    frustration: 'Frustración',
    escalation_request: 'Pidió humano',
    conversion_signal: 'Señal de cierre',
    neutral: 'Neutral',
};

// 20 julio 2026 -- "ALEX IO aprende de las respuestas de los clientes"
// (CLAUDE.md, feature nueva). Igual que PromptRefinementPanel.jsx: sin
// card de "Bloqueado", siempre activo (a pedido explícito del dueño --
// "hasta los médicos tienen que aprender todo el tiempo"), per-bot vía
// instanceId.
export default function LearningInsightsPanel({ instanceId }) {
    const [patterns, setPatterns] = useState([]);
    const [outcomeCounts, setOutcomeCounts] = useState({});
    const [totalOutcomes, setTotalOutcomes] = useState(0);
    const [loading, setLoading] = useState(true);

    const loadInsights = async () => {
        if (!instanceId) { setLoading(false); return; }
        setLoading(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback(`/api/saas/bots/${instanceId}/learning-insights`);
            if (response.ok) {
                setPatterns(data.patterns || []);
                setOutcomeCounts(data.outcomeCounts || {});
                setTotalOutcomes(data.totalOutcomesLast7Days || 0);
            }
        } catch (e) {
            console.error('[LearningInsightsPanel] Error loading insights:', e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadInsights();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [instanceId]);

    // 1 sep 2026 -- el aprendizaje continuo aplica patrones directo al
    // prompt en vivo sin ningún paso de aprobación; este es el único
    // punto donde el dueño puede sacar uno que salió mal antes de que 10
    // patrones mejores lo desplacen solos por desgaste.
    const discardPattern = async (patternId) => {
        setPatterns(prev => prev.filter(p => p.id !== patternId));
        try {
            const { response } = await fetchJsonWithApiFallback(`/api/saas/learned-patterns/${patternId}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }
            });
            if (!response.ok) loadInsights(); // algo falló -- volvemos a traer la lista real
        } catch (e) {
            console.error('[LearningInsightsPanel] Error descartando patrón:', e);
            loadInsights();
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
                    <Sparkles size={16} className="text-indigo-400" />
                    <h2 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em]">Lo que tu bot está aprendiendo</h2>
                </div>
                <button
                    onClick={loadInsights}
                    className="flex items-center gap-2 text-[10px] font-black text-slate-500 hover:text-white uppercase tracking-widest transition-all"
                >
                    <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Actualizar
                </button>
            </div>

            <div className="p-6">
                <p className="text-[10px] text-slate-500 mb-4">
                    Analiza cómo reaccionan tus clientes a cada respuesta del bot y aprende patrones reales -- siempre activo, no hace falta configurar nada.
                </p>

                {totalOutcomes > 0 && (
                    <div className="flex flex-wrap gap-2 mb-5">
                        {Object.entries(outcomeCounts).map(([outcome, count]) => (
                            <span key={outcome} className="px-2.5 py-1 rounded-full text-[9px] font-black uppercase tracking-widest bg-black/20 border border-white/5 text-slate-400">
                                {OUTCOME_LABELS[outcome] || outcome}: {count}
                            </span>
                        ))}
                    </div>
                )}

                {patterns.length === 0 ? (
                    <p className="text-xs text-slate-500 italic text-center py-6">
                        {totalOutcomes > 0
                            ? 'Todavía juntando datos suficientes para encontrar un patrón real.'
                            : 'Sin conversaciones recientes para analizar todavía.'}
                    </p>
                ) : (
                    <div className="space-y-3">
                        {patterns.map((pattern) => {
                            const isWinning = pattern.pattern_type === 'winning_tactic' || pattern.pattern_type === 'engagement_hook' || pattern.pattern_type === 'objection_rebuttal';
                            return (
                                <div key={pattern.id} className="p-4 rounded-2xl bg-black/20 border border-white/5 space-y-2">
                                    <div className="flex items-center justify-between flex-wrap gap-2">
                                        <span className={`flex items-center gap-1 px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border ${isWinning ? 'bg-emerald-900/40 text-emerald-400 border-emerald-500/30' : 'bg-amber-900/40 text-amber-400 border-amber-500/30'}`}>
                                            {isWinning ? <TrendingUp size={10} /> : <TrendingDown size={10} />}
                                            {PATTERN_TYPE_LABELS[pattern.pattern_type] || pattern.pattern_type}
                                        </span>
                                        <div className="flex items-center gap-2">
                                            <span className="flex items-center gap-1 text-[9px] text-slate-600">
                                                <Zap size={10} />
                                                {pattern.sample_count} ejemplo{pattern.sample_count === 1 ? '' : 's'} · {Math.round((pattern.success_rate || 0) * 100)}% confianza
                                            </span>
                                            <button
                                                onClick={() => discardPattern(pattern.id)}
                                                title="Descartar este patrón"
                                                className="text-slate-600 hover:text-red-400 transition-colors"
                                            >
                                                <X size={12} />
                                            </button>
                                        </div>
                                    </div>
                                    <p className="text-xs text-slate-300">{pattern.description}</p>
                                    {(pattern.example_bot_message || pattern.example_customer_reaction) && (
                                        <div className="flex items-start gap-2 pt-1 text-[10px] text-slate-500">
                                            <MessageSquare size={12} className="mt-0.5 shrink-0" />
                                            <div className="space-y-1">
                                                {pattern.example_bot_message && <p><span className="text-slate-600">Bot:</span> "{pattern.example_bot_message}"</p>}
                                                {pattern.example_customer_reaction && <p><span className="text-slate-600">Cliente:</span> "{pattern.example_customer_reaction}"</p>}
                                            </div>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
