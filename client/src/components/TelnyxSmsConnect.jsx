import React, { useState, useEffect } from 'react';
import { MessageSquare, PhoneOff, Lock, RefreshCw } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

// 21 agosto 2026: reemplaza la activación de 1 click decorativa que tenía
// Telnyx en el Centro de Canales (GlobalChannelActivate, pensada para
// deep link/QR de bots compartidos como Telegram/LINE -- no tiene sentido
// para un número real de SMS/WhatsApp). Mismo patrón visual y de addon
// que VoiceAgentPanel.jsx, pero sin selección de voz/idioma.
//
// Distinto de TelnyxConnect.jsx (componente pre-existente, nunca montado
// en ninguna pantalla): ese es "traé tu propia cuenta de Telnyx" por bot
// (API key/número propios, POST /api/saas/bots/:id/credentials). Este es
// "ALEX IO te compra un número real" por tenant, addon pago -- la opción
// que se decidió construir esta sesión. Quedan como 2 archivos separados
// a propósito -- unificarlos en una sola pantalla con pestañas Simple/
// Avanzado es una decisión de UX pendiente, no tomada acá.
export default function TelnyxSmsConnect() {
    const [purchased, setPurchased] = useState(null); // null = todavía no se sabe
    const [provisioned, setProvisioned] = useState(false);
    const [active, setActive] = useState(false);
    const [phoneNumber, setPhoneNumber] = useState(null);
    const [loadingStatus, setLoadingStatus] = useState(true);
    const [activating, setActivating] = useState(false);
    const [deactivating, setDeactivating] = useState(false);

    const loadStatus = async () => {
        setLoadingStatus(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/telnyx-sms/status');
            if (response.ok) {
                setPurchased(!!data.purchased);
                setProvisioned(!!data.provisioned);
                setActive(!!data.active);
                setPhoneNumber(data.phoneNumber || null);
            }
        } catch (e) {
            console.error('[TelnyxSmsConnect] Error loading status:', e);
        } finally {
            setLoadingStatus(false);
        }
    };

    useEffect(() => {
        loadStatus();
    }, []);

    const handleActivate = async () => {
        // Comprar un número real tiene costo real de cuenta -- solo se
        // pide confirmación explícita cuando todavía no hay uno asignado
        // (reactivar uno ya pagado no dispara este aviso).
        if (!provisioned && !window.confirm('Esto compra un número de teléfono real para SMS/WhatsApp -- tiene un costo real. ¿Confirmás activar Telnyx?')) {
            return;
        }
        setActivating(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/telnyx-sms/activate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({})
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo activar');
            setProvisioned(true);
            setActive(true);
            setPhoneNumber(data.phoneNumber || null);
        } catch (e) {
            alert(e.message || 'No se pudo activar Telnyx');
        } finally {
            setActivating(false);
        }
    };

    const handleDeactivate = async () => {
        setDeactivating(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/telnyx-sms/deactivate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo desactivar');
            setActive(false);
        } catch (e) {
            alert(e.message || 'No se pudo desactivar Telnyx');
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
                <div className="p-6 flex items-center gap-4">
                    <div className="p-2.5 rounded-xl bg-slate-100 text-slate-400">
                        <Lock size={18} />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h2 className="text-sm font-bold text-slate-700">SMS / Telnyx</h2>
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">Bloqueado</span>
                        </div>
                        <p className="text-xs text-slate-400 mt-1">
                            Addon pago -- compra un número real de teléfono para SMS/WhatsApp. Contactá a soporte para activarlo en tu plan.
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-6 flex flex-col md:flex-row justify-between gap-3">
                <div className="flex items-center gap-3">
                    <h2 className="text-sm font-bold text-slate-700">SMS / Telnyx</h2>
                    {provisioned && (
                        <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-semibold ${active ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500 border border-slate-200'}`}>
                            {active ? <MessageSquare size={12} /> : <PhoneOff size={12} />}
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
                        {activating ? 'Activando...' : 'Comprar número y activar'}
                    </button>
                )}
            </div>

            {provisioned && (
                <div className="px-6 pb-6 -mt-1">
                    <p className="text-[11px] text-slate-500">
                        Número real asignado: <span className="font-mono font-semibold text-slate-700">{phoneNumber}</span>
                    </p>
                    {!active && (
                        <p className="text-[10px] text-slate-400 mt-1">
                            Pausado -- los mensajes a este número no se van a atender hasta que lo reactives.
                        </p>
                    )}
                </div>
            )}
        </div>
    );
}
