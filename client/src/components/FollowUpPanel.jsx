import React, { useState, useEffect } from 'react';
import { Zap, ZapOff, Clock, Check, X, RefreshCw, Mail, Lock, Brain, Save, Timer, ChevronDown, ChevronRight, Settings, MessageCircle } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

const ITEM_TYPE_LABELS = {
    post_consult_checkin: 'Seguimiento post-consulta',
    churn_intent: 'Riesgo de baja',
};

// Grupos + labels de cada regla parametrizable (2 agosto 2026 -- antes
// hardcodeadas globalmente, ver CLAUDE.md sección 90/91). `key` tiene que
// coincidir exacto con OVERRIDABLE_RULE_KEYS en followUpAgentService.js.
const RULE_GROUPS = [
    {
        title: 'Leads',
        rules: [
            { key: 'COLD_LEAD_DAYS', label: 'Lead frío tras', unit: 'días sin escribir' },
            { key: 'HOT_STALLED_DAYS', label: 'Lead caliente estancado tras', unit: 'días' },
            { key: 'WARM_NURTURE_DAYS', label: 'Nutrir lead tibio tras', unit: 'días' },
            { key: 'REACTIVATION_INACTIVE_DAYS', label: 'Reactivar cliente convertido tras', unit: 'días inactivo' },
            { key: 'FOLLOWUP_COOLDOWN_DAYS', label: 'No repetir seguimiento al mismo lead antes de', unit: 'días' },
            { key: 'MAX_FOLLOWUP_COUNT', label: 'Máximo de seguimientos por lead', unit: 'intentos' },
        ]
    },
    {
        title: 'Turnos',
        rules: [
            { key: 'APPOINTMENT_UNCONFIRMED_HOURS_BEFORE', label: 'Avisar turno sin confirmar', unit: 'horas antes' },
            { key: 'STALE_HUMAN_ESCALATION_HOURS', label: 'Escalar a humano tras', unit: 'horas sin respuesta' },
        ]
    },
    {
        title: 'Post-venta',
        rules: [
            { key: 'CROSS_SELL_DELAY_HOURS', label: 'Ofrecer cross-sell tras', unit: 'horas del turno' },
            { key: 'REVIEW_REQUEST_DELAY_HOURS', label: 'Pedir reseña tras', unit: 'horas del turno' },
            { key: 'RENEWAL_REMINDER_DAYS_BEFORE', label: 'Avisar renovación con', unit: 'días de anticipación' },
            { key: 'RENEWAL_REMINDER_COOLDOWN_DAYS', label: 'No repetir aviso de renovación antes de', unit: 'días' },
            { key: 'BIRTHDAY_COOLDOWN_DAYS', label: 'No repetir saludo de cumpleaños antes de', unit: 'días' },
        ]
    },
    {
        title: 'Interno / sensible',
        rules: [
            { key: 'DAILY_SUMMARY_MIN_GAP_HOURS', label: 'Resumen diario, mínimo cada', unit: 'horas' },
            { key: 'CHURN_ALERT_COOLDOWN_DAYS', label: 'No re-alertar riesgo de baja antes de', unit: 'días' },
            { key: 'POST_CONSULT_CHECKIN_DELAY_HOURS', label: 'Encolar check-in post-consulta tras', unit: 'horas del turno' },
            { key: 'APPROVAL_QUEUE_EXPIRY_HOURS', label: 'Vencer pedido de aprobación tras', unit: 'horas sin respuesta' },
        ]
    }
];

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
    const [rules, setRules] = useState({});
    const [savedRules, setSavedRules] = useState({});
    const [defaultRules, setDefaultRules] = useState({});
    const [savingRules, setSavingRules] = useState(false);
    // Asistente de WhatsApp para el dueño (10 sep 2026) -- CORE, sin addon,
    // visible sin importar `purchased` (a diferencia del resto del panel).
    const [ownerPhone, setOwnerPhone] = useState('');
    const [savedOwnerPhone, setSavedOwnerPhone] = useState('');
    const [savingOwnerPhone, setSavingOwnerPhone] = useState(false);
    // Rediseño enterprise del CRM (ver plan) -- pedido explícito del
    // dueño: este panel "ocupa todo el crm", tiene que quedar compacto.
    // Colapsado por default: solo el header (toggle + contador de
    // pendientes) se ve siempre; el resto se expande a demanda.
    const [expanded, setExpanded] = useState(false);
    const [openGroup, setOpenGroup] = useState(null);

    const loadStatus = async () => {
        setLoadingStatus(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/followup/status');
            if (response.ok) {
                setPurchased(!!data.purchased);
                setEnabled(!!data.enabled);
                setPrompt(data.prompt || '');
                setSavedPrompt(data.prompt || '');
                setRules(data.rules || {});
                setSavedRules(data.rules || {});
                setDefaultRules(data.defaultRules || {});
                setOwnerPhone(data.ownerAdminPhone || '');
                setSavedOwnerPhone(data.ownerAdminPhone || '');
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

    const handleSaveOwnerPhone = async () => {
        setSavingOwnerPhone(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/followup/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ ownerAdminPhone: ownerPhone })
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo guardar');
            setOwnerPhone(data.ownerAdminPhone || '');
            setSavedOwnerPhone(data.ownerAdminPhone || '');
        } catch (e) {
            alert(e.message || 'No se pudo guardar tu número de WhatsApp');
        } finally {
            setSavingOwnerPhone(false);
        }
    };

    const rulesAreDirty = JSON.stringify(rules) !== JSON.stringify(savedRules);

    const handleRuleChange = (key, value) => {
        setRules(prev => ({ ...prev, [key]: value === '' ? '' : Number(value) }));
    };

    const handleSaveRules = async () => {
        setSavingRules(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/followup/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ rules })
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo guardar');
            setSavedRules(rules);
        } catch (e) {
            alert(e.message || 'No se pudieron guardar los tiempos del agente');
        } finally {
            setSavingRules(false);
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
            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 text-center">
                <RefreshCw className="animate-spin text-[#F97316] mx-auto" size={20} />
            </div>
        );
    }

    // Asistente de WhatsApp para el dueño -- CORE, sin addon, se muestra
    // siempre (sea que el tenant tenga o no el Agente de Seguimiento
    // comprado), por eso vive FUERA del gate de `purchased` de abajo.
    const ownerPhoneCard = (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4">
            <div className="flex items-center gap-2 mb-2">
                <MessageCircle size={13} className="text-[#F97316]" />
                <h3 className="text-[11px] font-bold text-slate-500">Notificarme por WhatsApp</h3>
            </div>
            <p className="text-[10px] text-slate-400 mb-2">
                Cargá tu número y ALEX IO te manda por WhatsApp las mismas alertas que hoy recibís por email (lead caliente, resumen diario, bot desconectado) -- y podés escribirle a ese mismo número para preguntar cosas de tu negocio ("resumen", "leads calientes", "¿está conectado mi bot?"). Requiere tener un bot de WhatsApp (Baileys) conectado. Podés cargar más de un número separándolos con coma -- todos reciben las alertas, pero solo el que te escribe activa el asistente.
            </p>
            <div className="flex items-center gap-2">
                <input
                    type="tel"
                    value={ownerPhone}
                    onChange={(e) => setOwnerPhone(e.target.value)}
                    placeholder="Ej: 5491122334455, 5491199887766"
                    className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#F97316] transition-all"
                />
                <button
                    onClick={handleSaveOwnerPhone}
                    disabled={savingOwnerPhone || ownerPhone === savedOwnerPhone}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg bg-[#F97316] hover:bg-orange-600 text-white text-[10px] font-semibold transition-all disabled:opacity-40 shrink-0"
                >
                    <Save size={11} className={savingOwnerPhone ? 'animate-pulse' : ''} />
                    {savingOwnerPhone ? 'Guardando...' : 'Guardar'}
                </button>
            </div>
        </div>
    );

    if (!purchased) {
        return (
            <div className="space-y-3">
                {ownerPhoneCard}
                <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden opacity-80">
                    <div className="p-4 flex items-center gap-4">
                        <div className="p-2.5 rounded-xl bg-slate-100 text-slate-400">
                            <Lock size={18} />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h2 className="text-xs font-bold text-slate-500">Agente de Seguimiento</h2>
                                <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">Bloqueado</span>
                            </div>
                            <p className="text-xs text-slate-400 mt-1">
                                Addon pago. Disponible según tu plan o contactá a soporte para activación.
                            </p>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-3">
        {ownerPhoneCard}
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 flex flex-col md:flex-row justify-between gap-3">
                <div className="flex items-center gap-3">
                    <h2 className="text-xs font-bold text-slate-500">Agente de Seguimiento</h2>
                    <button
                        onClick={handleToggle}
                        disabled={togglingStatus}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-semibold transition-all disabled:opacity-50 ${enabled ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500 border border-slate-200'}`}
                    >
                        {enabled ? <Zap size={12} /> : <ZapOff size={12} />}
                        {enabled ? 'Activado' : 'Desactivado'}
                    </button>
                    {queue.length > 0 && (
                        <span className="flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                            <Mail size={11} /> {queue.length} pendiente{queue.length === 1 ? '' : 's'}
                        </span>
                    )}
                </div>
                <button
                    onClick={() => setExpanded(v => !v)}
                    className="flex items-center gap-1.5 text-xs font-semibold text-slate-500 hover:text-[#F97316] transition-all"
                >
                    <Settings size={13} />
                    {expanded ? 'Ocultar configuración' : 'Configurar'}
                    {expanded ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
                </button>
            </div>

            {expanded && (
                <>
                    <div className="p-4 border-t border-slate-100">
                        <div className="flex items-center gap-2 mb-2">
                            <Brain size={13} className="text-[#F97316]" />
                            <h3 className="text-[11px] font-bold text-slate-500">El Cerebro (tono y reglas del agente)</h3>
                        </div>
                        <p className="text-[10px] text-slate-400 mb-2">
                            Instrucciones adicionales de tono y estilo para los mensajes que redacta el agente. Se suman a las reglas fijas de formato (largo máximo, no inventar datos) -- no las reemplazan.
                        </p>
                        <textarea
                            value={prompt}
                            onChange={(e) => setPrompt(e.target.value)}
                            rows={3}
                            maxLength={2000}
                            placeholder="Ej: Usá un tono cercano y familiar, tuteá siempre, evitá emojis de dinero..."
                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#F97316] transition-all resize-none"
                        />
                        <div className="flex justify-end mt-2">
                            <button
                                onClick={handleSavePrompt}
                                disabled={savingPrompt || prompt === savedPrompt}
                                className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F97316] hover:bg-orange-600 text-white text-[10px] font-semibold transition-all disabled:opacity-40"
                            >
                                <Save size={11} className={savingPrompt ? 'animate-pulse' : ''} />
                                {savingPrompt ? 'Guardando...' : 'Guardar'}
                            </button>
                        </div>
                    </div>

                    <div className="p-4 border-t border-slate-100">
                        <div className="flex items-center gap-2 mb-1">
                            <Timer size={13} className="text-[#F97316]" />
                            <h3 className="text-[11px] font-bold text-slate-500">Tiempos del agente</h3>
                        </div>
                        <p className="text-[10px] text-slate-400 mb-3">
                            Dejá un campo vacío para usar el valor por defecto (entre paréntesis).
                        </p>
                        <div className="space-y-2">
                            {RULE_GROUPS.map(group => {
                                const isOpen = openGroup === group.title;
                                return (
                                    <div key={group.title} className="border border-slate-200 rounded-xl overflow-hidden">
                                        <button
                                            onClick={() => setOpenGroup(isOpen ? null : group.title)}
                                            className="w-full flex items-center justify-between px-3 py-2 bg-slate-50 hover:bg-slate-100 transition-all"
                                        >
                                            <span className="text-[10px] font-bold text-slate-500">{group.title}</span>
                                            {isOpen ? <ChevronDown size={13} className="text-slate-400" /> : <ChevronRight size={13} className="text-slate-400" />}
                                        </button>
                                        {isOpen && (
                                            <div className="p-3 grid grid-cols-1 md:grid-cols-2 gap-2">
                                                {group.rules.map(({ key, label, unit }) => (
                                                    <div key={key} className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-lg px-3 py-2">
                                                        <span className="text-[10px] text-slate-500 flex-1">{label}</span>
                                                        <input
                                                            type="number"
                                                            min="1"
                                                            value={rules[key] ?? ''}
                                                            onChange={(e) => handleRuleChange(key, e.target.value)}
                                                            placeholder={String(defaultRules[key] ?? '')}
                                                            className="w-16 bg-white border border-slate-200 rounded-lg px-2 py-1 text-xs text-[#0F172A] text-center focus:outline-none focus:border-[#F97316] transition-all"
                                                        />
                                                        <span className="text-[9px] text-slate-400 w-24 shrink-0">{unit}</span>
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                        <div className="flex justify-end mt-3">
                            <button
                                onClick={handleSaveRules}
                                disabled={savingRules || !rulesAreDirty}
                                className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F97316] hover:bg-orange-600 text-white text-[10px] font-semibold transition-all disabled:opacity-40"
                            >
                                <Save size={11} className={savingRules ? 'animate-pulse' : ''} />
                                {savingRules ? 'Guardando...' : 'Guardar tiempos'}
                            </button>
                        </div>
                    </div>

                    <div className="p-4 border-t border-slate-100">
                        <div className="flex items-center justify-between mb-3">
                            <div className="flex items-center gap-2">
                                <Mail size={13} className="text-amber-500" />
                                <h3 className="text-[11px] font-bold text-slate-500">Pendientes de aprobación ({queue.length})</h3>
                            </div>
                            <button
                                onClick={() => { loadQueue(); }}
                                className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-400 hover:text-[#0F172A] transition-all"
                            >
                                <RefreshCw size={11} className={loadingQueue ? 'animate-spin' : ''} /> Actualizar
                            </button>
                        </div>

                        {loadingQueue ? (
                            <p className="text-xs text-slate-400 text-center py-6">Cargando...</p>
                        ) : queue.length === 0 ? (
                            <p className="text-xs text-slate-400 italic text-center py-6">No hay mensajes esperando aprobación.</p>
                        ) : (
                            <div className="space-y-2">
                                {queue.map(item => (
                                    <div key={item.id} className="p-3 rounded-xl bg-slate-50 border border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                                        <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-2 mb-1">
                                                <span className="text-[9px] font-bold text-amber-600">
                                                    {ITEM_TYPE_LABELS[item.item_type] || item.item_type}
                                                </span>
                                                <span className="text-[10px] text-slate-400">
                                                    {item.leads?.name || item.phone}
                                                </span>
                                            </div>
                                            <p className="text-xs text-slate-600 truncate">
                                                {item.draft_message || `[template: ${item.template_name}]`}
                                            </p>
                                            <div className="flex items-center gap-1 mt-1 text-[9px] text-slate-400">
                                                <Clock size={10} />
                                                Expira {new Date(item.expires_at).toLocaleString([], { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}
                                            </div>
                                        </div>
                                        <div className="flex items-center gap-2 shrink-0">
                                            <button
                                                onClick={() => handleResolve(item.id, 'approve')}
                                                disabled={resolvingId === item.id}
                                                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-semibold hover:bg-emerald-100 transition-all disabled:opacity-50"
                                            >
                                                <Check size={12} /> Aprobar
                                            </button>
                                            <button
                                                onClick={() => handleResolve(item.id, 'reject')}
                                                disabled={resolvingId === item.id}
                                                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-red-50 text-red-600 border border-red-200 text-[10px] font-semibold hover:bg-red-100 transition-all disabled:opacity-50"
                                            >
                                                <X size={12} /> Rechazar
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                </>
            )}
        </div>
        </div>
    );
}
