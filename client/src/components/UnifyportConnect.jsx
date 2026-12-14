import React, { useEffect, useState, useCallback } from 'react';
import QRCode from 'react-qr-code';
import { getAuthHeaders } from '../api';

// 14 dic 2026: conexión de TikTok vía UnifyPort (QR). El conector de TikTok
// oficial (TikTokConnect.jsx) usa la API de TikTok Business, que exige
// revisión de app. UnifyPort vincula la cuenta existente del cliente por QR y
// no pide revisión: es el camino que funciona hoy.
//
// La sesión de UnifyPort puede caerse: cuando el backend la marca
// `requiere_reauth`, el aviso de acá pide volver a escanear.
const BASE = '/api/saas/unifyport';

async function pedir(ruta, opciones = {}) {
    const resp = await fetch(`${BASE}${ruta}`, {
        ...opciones,
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders(), ...(opciones.headers || {}) },
    });
    const datos = await resp.json().catch(() => ({}));
    if (!resp.ok) throw new Error(datos.error || `Error ${resp.status}`);
    return datos;
}

export default function UnifyportConnect({ instanceId, provider = 'tiktok', nombre = 'TikTok' }) {
    const [cuenta, setCuenta] = useState(null);
    const [cargando, setCargando] = useState(true);
    const [ocupado, setOcupado] = useState(false);
    const [qr, setQr] = useState(null);
    const [estado, setEstado] = useState(null);
    const [error, setError] = useState(null);

    const cargar = useCallback(async () => {
        setCargando(true);
        try {
            const datos = await pedir('');
            const lista = datos.cuentas || [];
            const mia = lista.find((c) => !instanceId || c.instance_id === instanceId) || lista[0] || null;
            setCuenta(mia);
        } catch (e) {
            setError(e.message);
        } finally {
            setCargando(false);
        }
    }, [instanceId]);

    useEffect(() => { cargar(); }, [cargar]);

    const iniciarQr = async (accountId) => {
        const r = await pedir(`/${accountId}/qr/start`, { method: 'POST', body: '{}' });
        const auth = r.auth || {};
        const payload = auth.auth_payload || auth;
        const codigo = payload.qr_code || payload.qr || auth.qr_code || null;
        setQr(codigo);
        setEstado(payload.status || auth.status || 'awaiting_qr_scan');
    };

    const conectar = async () => {
        setError(null); setOcupado(true);
        try {
            if (cuenta) {
                await iniciarQr(cuenta.account_id);
            } else {
                const r = await pedir('', {
                    method: 'POST',
                    body: JSON.stringify({ nombre: `${nombre} ${new Date().toLocaleDateString('es-AR')}`, instanceId, provider }),
                });
                await iniciarQr(r.accountId);
            }
        } catch (e) {
            setError(e.message);
        } finally {
            setOcupado(false);
        }
    };

    const verificar = async () => {
        if (!cuenta) return;
        setError(null);
        try {
            const r = await pedir(`/${cuenta.account_id}/qr/check`, { method: 'POST', body: '{}' });
            const auth = r.auth || {};
            setEstado(auth.status || null);
            if (auth.status === 'authorized') {
                setQr(null);
                await cargar();
            }
        } catch (e) {
            setError(e.message);
        }
    };

    const desconectar = async () => {
        if (!cuenta) return;
        setOcupado(true); setError(null);
        try {
            await pedir(`/${cuenta.account_id}`, { method: 'DELETE' });
            setCuenta(null); setQr(null); setEstado(null);
        } catch (e) {
            setError(e.message);
        } finally {
            setOcupado(false);
        }
    };

    const conectada = cuenta && cuenta.status === 'authorized';
    const necesitaReauth = cuenta && (cuenta.requiere_reauth || cuenta.status === 'auth_failed');

    return (
        <div className="bg-slate-900 border border-slate-700 rounded-xl p-4 text-sm text-slate-200 space-y-3">
            <div>
                <p className="text-xs font-black uppercase tracking-widest text-blue-400">{nombre} vía UnifyPort</p>
                <p className="text-xs text-slate-400 mt-1">
                    Vinculá tu cuenta escaneando un QR (UnifyPort). No requiere revisión de la plataforma.
                </p>
            </div>

            {cargando && <p className="text-xs text-slate-400">Cargando estado...</p>}

            {!cargando && conectada && !qr && (
                <div className="flex items-center justify-between gap-2 bg-emerald-500/10 border border-emerald-500/20 rounded-lg p-3">
                    <span className="text-xs text-emerald-300">TikTok conectado</span>
                    <button onClick={desconectar} disabled={ocupado} className="text-xs text-red-300 hover:text-red-200 underline">
                        Desconectar
                    </button>
                </div>
            )}

            {necesitaReauth && (
                <div className="bg-amber-500/10 border border-amber-500/20 rounded-lg p-3">
                    <p className="text-xs text-amber-300">La sesión de TikTok se cayó. Volvé a escanear el QR para reconectar.</p>
                </div>
            )}

            {qr && (
                <div className="flex flex-col items-center gap-2 p-3 bg-white rounded-xl">
                    <QRCode value={qr} size={180} />
                    <p className="text-[11px] text-slate-700">
                        Abrí TikTok → Perfil → Configuración → <b>Dispositivos vinculados</b> y escaneá.
                    </p>
                </div>
            )}

            {qr && (
                <button onClick={verificar} className="w-full py-2 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white">
                    Ya escaneé
                </button>
            )}

            {!qr && !conectada && (
                <button onClick={conectar} disabled={ocupado} className="w-full py-2 rounded-lg text-xs font-bold bg-blue-600 hover:bg-blue-500 text-white disabled:opacity-50">
                    {ocupado ? 'Conectando...' : necesitaReauth ? `Reconectar ${nombre} con QR` : `Conectar ${nombre} con QR`}
                </button>
            )}

            {estado && !conectada && <p className="text-[11px] text-slate-400">Estado: {estado}</p>}
            {error && <p className="text-xs text-red-300">{error}</p>}
        </div>
    );
}
