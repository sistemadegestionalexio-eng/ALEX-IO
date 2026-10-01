import React, { useState, useEffect } from 'react';
import { Phone, PhoneOff, Lock, RefreshCw, Settings, Save } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

// Fase 2 ("Multi-tenant y activación") + Fase 3 parcial (selección de
// voz/idioma) del plan de voz en tiempo real (informe "ALEX IO Voz en
// Vivo", CLAUDE.md sección 108/109/111) -- mismo patrón visual y de addon
// que FollowUpPanel.jsx.
export default function VoiceAgentPanel() {
    const [purchased, setPurchased] = useState(null); // null = todavía no se sabe
    const [provisioned, setProvisioned] = useState(false);
    const [active, setActive] = useState(false);
    const [phoneNumber, setPhoneNumber] = useState(null);
    const [loadingStatus, setLoadingStatus] = useState(true);
    const [activating, setActivating] = useState(false);
    const [deactivating, setDeactivating] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [voice, setVoice] = useState('');
    const [language, setLanguage] = useState('');
    const [mode, setMode] = useState('generic');
    const [savingSettings, setSavingSettings] = useState(false);

    const loadStatus = async () => {
        setLoadingStatus(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/voice-agent/status');
            if (response.ok) {
                setPurchased(!!data.purchased);
                setProvisioned(!!data.provisioned);
                setActive(!!data.active);
                setPhoneNumber(data.phoneNumber || null);
                setVoice(data.voice || '');
                setLanguage(data.language || '');
                setMode(data.mode || 'generic');
            }
        } catch (e) {
            console.error('[VoiceAgentPanel] Error loading status:', e);
        } finally {
            setLoadingStatus(false);
        }
    };

    const handleSaveSettings = async () => {
        setSavingSettings(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/voice-agent/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ voice, language, mode })
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo guardar');
        } catch (e) {
            alert(e.message || 'No se pudo guardar la configuración de voz');
        } finally {
            setSavingSettings(false);
        }
    };

    useEffect(() => {
        loadStatus();
    }, []);

    const handleActivate = async () => {
        // Comprar un número real tiene costo real de cuenta -- solo se
        // pide confirmación explícita cuando todavía no hay uno asignado
        // (reactivar uno ya pagado no dispara este aviso).
        if (!provisioned && !window.confirm('Esto compra un número de teléfono real para recibir llamadas -- tiene un costo real. ¿Confirmás activar el Agente de Voz?')) {
            return;
        }
        setActivating(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/voice-agent/activate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({})
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo activar');
            setProvisioned(true);
            setActive(true);
            setPhoneNumber(data.phoneNumber || null);
        } catch (e) {
            alert(e.message || 'No se pudo activar el Agente de Voz');
        } finally {
            setActivating(false);
        }
    };

    const handleDeactivate = async () => {
        setDeactivating(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/voice-agent/deactivate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo desactivar');
            setActive(false);
        } catch (e) {
            alert(e.message || 'No se pudo desactivar el Agente de Voz');
        } finally {
            setDeactivating(false);
        }
    };

    if (loadingStatus) {
        return (
            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 text-center">
                <RefreshCw className="animate-spin text-[#F97316] mx-auto" size={20} />
            </div>
        );
    }

    if (!purchased) {
        return (
            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden opacity-80">
                <div className="p-4 flex items-center gap-4">
                    <div className="p-2.5 rounded-xl bg-slate-100 text-slate-400">
                        <Lock size={18} />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h2 className="text-xs font-bold text-slate-500">Agente de Voz (llamadas telefónicas)</h2>
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">Bloqueado</span>
                        </div>
                        <p className="text-xs text-slate-400 mt-1">
                            Addon pago. Disponible según tu plan o contactá a soporte para activación.
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 flex flex-col md:flex-row justify-between gap-3">
                <div className="flex items-center gap-3">
                    <h2 className="text-xs font-bold text-slate-500">Agente de Voz (llamadas telefónicas)</h2>
                    {provisioned && (
                        <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-semibold ${active ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500 border border-slate-200'}`}>
                            {active ? <Phone size={12} /> : <PhoneOff size={12} />}
                            {active ? 'Activo' : 'Pausado'}
                        </span>
                    )}
                </div>

                {provisioned ? (
                    <button
                        onClick={active ? handleDeactivate : handleActivate}
                        disabled={activating || deactivating}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-all disabled:opacity-50 ${active ? 'bg-slate-100 text-slate-600 hover:bg-slate-200' : 'bg-[#F97316] text-white hover:bg-[#EA6A0C]'}`}
                    >
                        {active ? (deactivating ? 'Pausando...' : 'Pausar') : (activating ? 'Reactivando...' : 'Reactivar')}
                    </button>
                ) : (
                    <button
                        onClick={handleActivate}
                        disabled={activating}
                        className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#F97316] text-white hover:bg-[#EA6A0C] transition-all disabled:opacity-50"
                    >
                        {activating ? 'Activando...' : 'Activar Agente de Voz'}
                    </button>
                )}
            </div>

            {provisioned && (
                <div className="px-4 pb-4 -mt-1">
                    <div className="flex items-center justify-between">
                        <p className="text-[11px] text-slate-500">
                            Número real asignado: <span className="font-mono font-semibold text-slate-700">{phoneNumber}</span>
                        </p>
                        <button
                            onClick={() => setExpanded((v) => !v)}
                            className="flex items-center gap-1 text-[11px] font-semibold text-slate-500 hover:text-[#F97316] transition-all"
                        >
                            <Settings size={12} />
                            {expanded ? 'Ocultar voz/idioma' : 'Configurar voz/idioma'}
                        </button>
                    </div>
                    {!active && (
                        <p className="text-[10px] text-slate-400 mt-1">
                            Pausado -- las llamadas a este número no se van a atender hasta que lo reactives.
                        </p>
                    )}

                    {expanded && (
                        <div className="mt-3 pt-3 border-t border-slate-100 grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="md:col-span-2">
                                <label className="block text-[10px] font-semibold text-slate-500 mb-1">Modo del agente</label>
                                <select
                                    value={mode}
                                    onChange={(e) => setMode(e.target.value)}
                                    className="w-full text-xs rounded-lg border border-slate-200 px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-[#F97316] bg-white"
                                >
                                    <option value="generic">Genérico (conversa con el prompt del bot)</option>
                                    <option value="tech_support">Soporte técnico (responde con tools + base de conocimiento)</option>
                                </select>
                                {mode === 'tech_support' && (
                                    <p className="text-[9px] text-slate-400 mt-1">
                                        El agente responde usando los documentos ya cargados en Base de Conocimiento de este bot, y puede transferir a un humano si no encuentra la respuesta.
                                    </p>
                                )}
                            </div>
                            <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-1">Voz (nombre exacto de Telnyx)</label>
                                <input
                                    type="text"
                                    value={voice}
                                    onChange={(e) => setVoice(e.target.value)}
                                    placeholder="Telnyx.Natural.abbie"
                                    className="w-full text-xs rounded-lg border border-slate-200 px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-[#F97316]"
                                />
                                <p className="text-[9px] text-slate-400 mt-1">Consultá los nombres válidos en la documentación de Telnyx -- vacío usa el default global.</p>
                            </div>
                            <div>
                                <label className="block text-[10px] font-semibold text-slate-500 mb-1">Idioma (código, ej. es / en)</label>
                                <input
                                    type="text"
                                    value={language}
                                    onChange={(e) => setLanguage(e.target.value)}
                                    placeholder="es"
                                    className="w-full text-xs rounded-lg border border-slate-200 px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-[#F97316]"
                                />
                            </div>
                            <div className="md:col-span-2">
                                <button
                                    onClick={handleSaveSettings}
                                    disabled={savingSettings}
                                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-white hover:bg-slate-700 transition-all disabled:opacity-50"
                                >
                                    <Save size={12} />
                                    {savingSettings ? 'Guardando...' : 'Guardar voz/idioma'}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
