import React, { useState, useEffect, useRef } from 'react';
import { PhoneCall, Lock, Save, Phone, UploadCloud, DollarSign, Users, RefreshCw, Check, X, AlertTriangle } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

// Dialer saliente de IA (ventas y cobranzas) -- ver plan "Dialer saliente
// de IA" en elegant-pondering-babbage.md. Mismo esqueleto visual que
// BroadcastCampaign.jsx (candado de addon, tarjetas de resultado), pero
// más liviano: las campañas acá vienen de un CSV externo (leads con
// consentimiento / cuentas de cobranza), no del CRM interno.

function parseCsv(text) {
    const lines = text.trim().split('\n').filter(Boolean);
    if (lines.length < 2) return [];
    const headers = lines[0].split(',').map(h => h.trim().toLowerCase());
    return lines.slice(1).map(line => {
        const cells = line.split(',').map(c => c.trim());
        const row = {};
        headers.forEach((h, i) => { row[h] = cells[i] || ''; });
        return row;
    });
}

export default function DialerCampaign() {
    const [purchased, setPurchased] = useState(null);
    const [loadingStatus, setLoadingStatus] = useState(true);
    const [hasVoiceNumber, setHasVoiceNumber] = useState(false);
    const [phoneNumber, setPhoneNumber] = useState(null);

    const [salesPrompt, setSalesPrompt] = useState('');
    const [collectionsPrompt, setCollectionsPrompt] = useState('');
    const [transferPhoneNumber, setTransferPhoneNumber] = useState('');
    const [savedSettings, setSavedSettings] = useState({});
    const [savingSettings, setSavingSettings] = useState(false);

    const [mode, setMode] = useState('sales'); // 'sales' | 'collections'
    const [campaignId, setCampaignId] = useState('');
    const [csvRows, setCsvRows] = useState([]);
    const [csvFileName, setCsvFileName] = useState('');
    const [launching, setLaunching] = useState(false);
    const [launchResult, setLaunchResult] = useState(null);
    const csvInputRef = useRef(null);

    const [calls, setCalls] = useState([]);
    const [loadingCalls, setLoadingCalls] = useState(false);

    const loadStatus = async () => {
        setLoadingStatus(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/dialer/status');
            if (response.ok) {
                setPurchased(!!data.purchased);
                setHasVoiceNumber(!!data.hasVoiceNumber);
                setPhoneNumber(data.phoneNumber || null);
                setSalesPrompt(data.salesPrompt || '');
                setCollectionsPrompt(data.collectionsPrompt || '');
                setTransferPhoneNumber(data.transferPhoneNumber || '');
                setSavedSettings({ salesPrompt: data.salesPrompt || '', collectionsPrompt: data.collectionsPrompt || '', transferPhoneNumber: data.transferPhoneNumber || '' });
            }
        } catch (e) {
            console.error('[DialerCampaign] Error loading status:', e);
        } finally {
            setLoadingStatus(false);
        }
    };

    const loadCalls = async () => {
        setLoadingCalls(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/dialer/calls');
            if (response.ok) setCalls(data.calls || []);
        } catch (e) {
            console.error('[DialerCampaign] Error loading calls:', e);
        } finally {
            setLoadingCalls(false);
        }
    };

    useEffect(() => { loadStatus(); }, []);
    useEffect(() => { if (purchased) loadCalls(); else setLoadingCalls(false); }, [purchased]);

    const settingsDirty = salesPrompt !== savedSettings.salesPrompt
        || collectionsPrompt !== savedSettings.collectionsPrompt
        || transferPhoneNumber !== savedSettings.transferPhoneNumber;

    const handleSaveSettings = async () => {
        setSavingSettings(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/dialer/settings', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ salesPrompt, collectionsPrompt, transferPhoneNumber })
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo guardar');
            setSavedSettings({ salesPrompt, collectionsPrompt, transferPhoneNumber });
        } catch (e) {
            alert(e.message || 'No se pudieron guardar los guiones');
        } finally {
            setSavingSettings(false);
        }
    };

    const handleCsvFile = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        setCsvFileName(file.name);
        const reader = new FileReader();
        reader.onload = (ev) => setCsvRows(parseCsv(String(ev.target.result || '')));
        reader.readAsText(file);
    };

    const handleLaunch = async () => {
        if (!campaignId.trim()) { alert('Ponele un nombre a la campaña.'); return; }
        if (csvRows.length === 0) { alert('Subí un CSV con al menos una fila.'); return; }

        setLaunching(true);
        setLaunchResult(null);
        try {
            const endpoint = mode === 'sales' ? '/api/saas/dialer/campaigns/sales' : '/api/saas/dialer/campaigns/collections';
            const rows = mode === 'sales'
                ? csvRows.map(r => ({ phone: r.phone || r.telefono, name: r.name || r.nombre, consentSource: r.consent || r.consentimiento || r.consentsource }))
                : csvRows.map(r => ({ debtorName: r.name || r.nombre || r.debtorname, phone: r.phone || r.telefono, amountDue: r.amount || r.monto || r.amountdue, dueDate: r.duedate || r.vencimiento }));

            const { response, data } = await fetchJsonWithApiFallback(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ campaignId, rows })
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo lanzar la campaña');
            setLaunchResult(data);
            loadCalls();
        } catch (e) {
            alert(e.message || 'No se pudo lanzar la campaña');
        } finally {
            setLaunching(false);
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
                            <h2 className="text-xs font-bold text-slate-500">Dialer Saliente (Ventas / Cobranzas)</h2>
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">Bloqueado</span>
                        </div>
                        <p className="text-xs text-slate-400 mt-1">
                            Addon de plan superior. Contactá a soporte para activarlo.
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-3">
            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4">
                <div className="flex items-center gap-2 mb-3">
                    <PhoneCall size={14} className="text-[#F97316]" />
                    <h2 className="text-xs font-bold text-slate-500">Dialer Saliente -- Ventas / Cobranzas</h2>
                </div>

                {!hasVoiceNumber ? (
                    <div className="flex items-center gap-2 p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 text-xs mb-3">
                        <AlertTriangle size={14} />
                        Necesitás activar el Agente de Voz primero (te da tu número de Telnyx) -- el dialer reusa esa misma línea.
                    </div>
                ) : (
                    <div className="flex items-center gap-2 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs mb-3">
                        <Phone size={14} /> Llamando desde: <strong>{phoneNumber}</strong>
                    </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
                    <div>
                        <label className="text-[10px] font-bold text-slate-500 mb-1 block">Guion de ventas</label>
                        <textarea
                            value={salesPrompt}
                            onChange={(e) => setSalesPrompt(e.target.value)}
                            rows={4}
                            maxLength={4000}
                            placeholder="Instrucciones completas para la IA en la llamada de ventas: cómo se presenta, qué ofrece, cómo maneja objeciones, cuándo cierra..."
                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#F97316] transition-all resize-none"
                        />
                    </div>
                    <div>
                        <label className="text-[10px] font-bold text-slate-500 mb-1 block">Guion de cobranzas</label>
                        <textarea
                            value={collectionsPrompt}
                            onChange={(e) => setCollectionsPrompt(e.target.value)}
                            rows={4}
                            maxLength={4000}
                            placeholder="Instrucciones completas para la IA en la llamada de cobranza: cómo se presenta, cómo negocia un compromiso de pago, qué NO puede prometer/amenazar..."
                            className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#F97316] transition-all resize-none"
                        />
                    </div>
                </div>

                <div className="flex items-center gap-2 mb-3">
                    <label className="text-[10px] font-bold text-slate-500 shrink-0">Transferir a un humano (teléfono):</label>
                    <input
                        type="tel"
                        value={transferPhoneNumber}
                        onChange={(e) => setTransferPhoneNumber(e.target.value)}
                        placeholder="Ej: 5491122334455"
                        className="flex-1 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 text-xs text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#F97316] transition-all"
                    />
                </div>

                <div className="flex justify-end">
                    <button
                        onClick={handleSaveSettings}
                        disabled={savingSettings || !settingsDirty}
                        className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#F97316] hover:bg-orange-600 text-white text-[10px] font-semibold transition-all disabled:opacity-40"
                    >
                        <Save size={11} className={savingSettings ? 'animate-pulse' : ''} />
                        {savingSettings ? 'Guardando...' : 'Guardar guiones'}
                    </button>
                </div>

                <p className="text-[10px] text-slate-400 mt-2">
                    ⚠️ El dialer respeta horario permitido (8am-20hs hora local) y la lista de opt-out, pero <strong>no audita cumplimiento legal de cobranzas por jurisdicción</strong> -- consultá la normativa de tu país antes de usarlo para cobranzas reales.
                </p>
            </div>

            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4">
                <div className="flex items-center gap-2 mb-3">
                    <Users size={14} className="text-[#F97316]" />
                    <h3 className="text-[11px] font-bold text-slate-500">Nueva campaña</h3>
                </div>

                <div className="flex items-center gap-2 mb-3">
                    <button onClick={() => setMode('sales')} className={`px-3 py-1.5 rounded-lg text-[10px] font-semibold border transition-all ${mode === 'sales' ? 'bg-[#F97316] text-white border-[#F97316]' : 'bg-slate-50 text-slate-500 border-slate-200'}`}>Ventas</button>
                    <button onClick={() => setMode('collections')} className={`px-3 py-1.5 rounded-lg text-[10px] font-semibold border transition-all ${mode === 'collections' ? 'bg-[#F97316] text-white border-[#F97316]' : 'bg-slate-50 text-slate-500 border-slate-200'}`}>Cobranzas</button>
                </div>

                <input
                    type="text"
                    value={campaignId}
                    onChange={(e) => setCampaignId(e.target.value)}
                    placeholder="Nombre de la campaña (ej: lanzamiento-septiembre)"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#F97316] transition-all mb-2"
                />

                <p className="text-[10px] text-slate-400 mb-2">
                    {mode === 'sales'
                        ? 'CSV con columnas: phone, name, consent (de dónde salió el consentimiento -- ej. "formulario web 05/09/2026"). Sin consentimiento, esa fila se descarta.'
                        : 'CSV con columnas: phone, name, amount (monto adeudado), duedate (vencimiento, opcional).'}
                </p>

                <button
                    onClick={() => csvInputRef.current?.click()}
                    className="flex items-center gap-2 px-3 py-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[10px] font-semibold transition-all"
                >
                    <UploadCloud size={13} /> {csvFileName || 'Subir CSV'}
                </button>
                <input ref={csvInputRef} type="file" accept=".csv" className="hidden" onChange={handleCsvFile} />

                {csvRows.length > 0 && (
                    <p className="text-[10px] text-slate-500 mt-2">{csvRows.length} fila{csvRows.length === 1 ? '' : 's'} cargada{csvRows.length === 1 ? '' : 's'}.</p>
                )}

                <div className="flex justify-end mt-3">
                    <button
                        onClick={handleLaunch}
                        disabled={launching || !hasVoiceNumber || csvRows.length === 0}
                        className="flex items-center gap-2 px-4 py-2 rounded-lg bg-[#F97316] hover:bg-orange-600 text-white text-[10px] font-semibold transition-all disabled:opacity-40"
                    >
                        <PhoneCall size={12} className={launching ? 'animate-pulse' : ''} />
                        {launching ? 'Lanzando...' : 'Lanzar campaña'}
                    </button>
                </div>

                {launchResult && (
                    <div className="mt-3 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
                        {launchResult.enqueued}/{launchResult.total} llamadas encoladas.
                        {launchResult.errors?.length > 0 && (
                            <span className="text-amber-600"> {launchResult.errors.length} con error (ver consola).</span>
                        )}
                    </div>
                )}
            </div>

            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-4">
                <div className="flex items-center justify-between mb-3">
                    <div className="flex items-center gap-2">
                        <DollarSign size={14} className="text-[#F97316]" />
                        <h3 className="text-[11px] font-bold text-slate-500">Resultados recientes</h3>
                    </div>
                    <button onClick={loadCalls} className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-400 hover:text-[#0F172A] transition-all">
                        <RefreshCw size={11} className={loadingCalls ? 'animate-spin' : ''} /> Actualizar
                    </button>
                </div>

                {loadingCalls ? (
                    <p className="text-xs text-slate-400 text-center py-6">Cargando...</p>
                ) : calls.length === 0 ? (
                    <p className="text-xs text-slate-400 italic text-center py-6">Sin llamadas todavía.</p>
                ) : (
                    <div className="space-y-1.5 max-h-80 overflow-y-auto">
                        {calls.map(call => (
                            <div key={call.id} className="flex items-center justify-between gap-2 p-2.5 rounded-lg bg-slate-50 border border-slate-200 text-xs">
                                <div className="flex items-center gap-2 min-w-0">
                                    <span className="text-[9px] font-bold px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 shrink-0">{call.script_type === 'collections' ? '💰' : '📞'}</span>
                                    <span className="text-slate-600 truncate">{call.phone}</span>
                                    {call.transferred_to_human && <span className="text-[9px] text-blue-600 shrink-0">↪️ transferida</span>}
                                </div>
                                <span className={`text-[9px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${call.status === 'completed' ? 'bg-emerald-50 text-emerald-700' : call.status === 'failed' ? 'bg-red-50 text-red-600' : 'bg-slate-100 text-slate-500'}`}>
                                    {call.status}
                                </span>
                            </div>
                        ))}
                    </div>
                )}
            </div>
        </div>
    );
}
