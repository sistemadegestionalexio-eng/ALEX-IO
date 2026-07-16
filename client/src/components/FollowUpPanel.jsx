import React, { useState, useEffect } from 'react';
import { Zap, ZapOff, Clock, Check, X, RefreshCw, Mail, Lock, Brain, Save } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

const ITEM_TYPE_LABELS = {
    post_consult_checkin: 'Seguimiento post-consulta',
    churn_intent: 'Riesgo de baja',
};

export default function FollowUpPanel() {
    const [purchased, setPurchased] = useState(null); // null = todavía no se sabe
    const [enabled, setEnabled] = useState(false);
    const [loadingStatus, setLoadingStatus] = useState(true);
    const [togglingStatus, setTogglingStatus] = useState(false);
    const [queue, setQueue] = useState([]);
    const [loadingQueue, setLoadingQueue] = useState(true);
    const [resolvingId, setResolvingId] = useState(null);
    const [prompt, setPrompt] = useState('');
    const [savedPrompt, setSavedPrompt] = useState('');
    const [savingPrompt, setSavingPrompt] = useState(false);

    const loadStatus = async () => {
        setLoadingStatus(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/followup/status');
            if (response.ok) {
                setPurchased(!!data.purchased);
                setEnabled(!!data.enabled);
                setPrompt(data.prompt || '');
                setSavedPrompt(data.prompt || '');
            }
        } catch (e) {
            console.error('[FollowUpPanel] Error loading status:', e);
        } finally {
            setLoadingStatus(false);
        }
    };

    const handleSavePrompt = async () => {
        setSavingPrompt(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/followup/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ prompt })
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo guardar');
            setSavedPrompt(prompt);
        } catch (e) {
            alert(e.message || 'No se pudo guardar el prompt del agente');
        } finally {
            setSavingPrompt(false);
        }
    };

    const loadQueue = async () => {
        setLoadingQueue(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/followup/queue?status=pending');
            if (response.ok) setQueue(data.queue || []);
        } catch (e) {
            console.error('[FollowUpPanel] Error loading queue:', e);
        } finally {
            setLoadingQueue(false);
        }
    };

    useEffect(() => {
        loadStatus();
    }, []);

    // Solo se pide la cola una vez que sabemos que el tenant tiene el addon
    // -- si no lo tiene, /queue devuelve 403 y no hay nada que mostrar.
    useEffect(() => {
        if (purchased) loadQueue();
        else setLoadingQueue(false);
    }, [purchased]);

    const handleToggle = async () => {
        const next = !enabled;
        setTogglingStatus(true);
        setEnabled(next); // optimistic
        try {
            const { response } = await fetchJsonWithApiFallback('/api/saas/followup/toggle', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ enabled: next })
            });
            if (!response.ok) throw new Error('toggle failed');
        } catch (e) {
            setEnabled(!next); // rollback
            alert('No se pudo cambiar el estado del agente de seguimiento');
        } finally {
            setTogglingStatus(false);
        }
    };

    const handleResolve = async (id, action) => {
        setResolvingId(id);
        try {
            const { response, data } = await fetchJsonWithApiFallback(`/api/saas/followup/queue/${id}/${action}`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo procesar');
            setQueue(prev => prev.filter(item => item.id !== id));
        } catch (e) {
            alert(e.message || 'No se pudo procesar el pedido');
        } finally {
            setResolvingId(null);
        }
    };

    if (loadingStatus) {
        return (
            <div className="rounded-3xl bg-slate-900 border border-white/5 shadow-2xl p-10 text-center">
                <RefreshCw className="animate-spin text-indigo-500 mx-auto" size={24} />
            </div>
        );
    }

    if (!purchased) {
        return (
            <div className="rounded-3xl bg-slate-900 border border-white/5 shadow-2xl overflow-hidden opacity-80">
                <div className="p-6 flex items-center gap-4">
                    <div className="p-3 rounded-2xl bg-white/5 text-slate-500">
                        <Lock size={20} />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h2 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em]">Agente de Seguimiento</h2>
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest bg-white/5 text-slate-500 border border-white/10">Bloqueado</span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">
                            Addon pago. Disponible según tu plan o contactá a soporte para activación.
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="rounded-3xl bg-slate-900 border border-white/5 shadow-2xl overflow-hidden">
            <div className="p-6 border-b border-white/5 bg-white/5 flex flex-col md:flex-row justify-between gap-4">
                <div className="flex items-center gap-3">
                    <h2 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em]">Agente de Seguimiento</h2>
                    <button
                        onClick={handleToggle}
                        disabled={togglingStatus}
                        className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all disabled:opacity-50 ${enabled ? 'bg-emerald-900/40 text-emerald-400 border border-emerald-500/30' : 'bg-slate-800 text-slate-500 border border-slate-700'}`}
                    >
                        {enabled ? <Zap size={14} /> : <ZapOff size={14} />}
                        {enabled ? 'Activado' : 'Desactivado'}
                    </button>
                </div>
                <button
                    onClick={() => { loadQueue(); }}
                    className="flex items-center gap-2 text-[10px] font-black text-slate-500 hover:text-white uppercase tracking-widest transition-all"
                >
                    <RefreshCw size={12} className={loadingQueue ? 'animate-spin' : ''} /> Actualizar
                </button>
            </div>

            <div className="p-6 border-b border-white/5">
                <div className="flex items-center gap-2 mb-3">
                    <Brain size={14} className="text-indigo-400" />
                    <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">El Cerebro (tono y reglas del agente)</h3>
                </div>
                <p className="text-[10px] text-slate-500 mb-3">
                    Instrucciones adicionales de tono y estilo para los mensajes que redacta el agente. Se suman a las reglas fijas de formato (largo máximo, no inventar datos) -- no las reemplazan.
                </p>
                <textarea
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    rows={4}
                    maxLength={2000}
                    placeholder="Ej: Usá un tono cercano y familiar, tuteá siempre, evitá emojis de dinero..."
                    className="w-full bg-black/20 border border-white/10 rounded-2xl px-4 py-3 text-xs text-white placeholder:text-slate-600 focus:outline-none focus:border-indigo-500 transition-all resize-none"
                />
                <div className="flex justify-end mt-2">
                    <button
                        onClick={handleSavePrompt}
                        disabled={savingPrompt || prompt === savedPrompt}
                        className="flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-black uppercase tracking-widest transition-all disabled:opacity-40"
                    >
                        <Save size={12} className={savingPrompt ? 'animate-pulse' : ''} />
                        {savingPrompt ? 'Guardando...' : 'Guardar'}
                    </button>
                </div>
            </div>

            <div className="p-6">
                <div className="flex items-center gap-2 mb-4">
                    <Mail size={14} className="text-amber-400" />
                    <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Pendientes de aprobación ({queue.length})</h3>
                </div>

                {loadingQueue ? (
                    <p className="text-xs text-slate-500 text-center py-8">Cargando...</p>
                ) : queue.length === 0 ? (
                    <p className="text-xs text-slate-500 italic text-center py-8">No hay mensajes esperando aprobación.</p>
                ) : (
                    <div className="space-y-3">
                        {queue.map(item => (
                            <div key={item.id} className="p-4 rounded-2xl bg-black/20 border border-white/5 flex flex-col md:flex-row md:items-center justify-between gap-3">
                                <div className="flex-1 min-w-0">
                                    <div className="flex items-center gap-2 mb-1">
                                        <span className="text-[9px] font-black text-amber-400 uppercase tracking-widest">
                                            {ITEM_TYPE_LABELS[item.item_type] || item.item_type}
                                        </span>
                                        <span className="text-[10px] text-slate-500">
                                            {item.leads?.name || item.phone}
                                        </span>
                                    </div>
                                    <p className="text-xs text-slate-300 truncate">
                                        {item.draft_message || `[template: ${item.template_name}]`}
                                    </p>
                                    <div className="flex items-center gap-1 mt-1 text-[9px] text-slate-600">
                                        <Clock size={10} />
                                        Expira {new Date(item.expires_at).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                    </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    <button
                                        onClick={() => handleResolve(item.id, 'approve')}
                                        disabled={resolvingId === item.id}
                                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-900/40 text-emerald-400 border border-emerald-500/30 text-[10px] font-black uppercase tracking-widest hover:bg-emerald-900/60 transition-all disabled:opacity-50"
                                    >
                                        <Check size={12} /> Aprobar
                                    </button>
                                    <button
                                        onClick={() => handleResolve(item.id, 'reject')}
                                        disabled={resolvingId === item.id}
                                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-900/40 text-red-400 border border-red-500/30 text-[10px] font-black uppercase tracking-widest hover:bg-red-900/60 transition-all disabled:opacity-50"
                                    >
                                        <X size={12} /> Rechazar
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
