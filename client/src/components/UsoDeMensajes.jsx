import React, { useEffect, useState } from 'react';
import { Zap, DollarSign } from 'lucide-react';
import { fetchJsonWithApiFallback } from '../api';

// Contador de mensajes para el dashboard. Usa el mismo endpoint que
// BillingTab (`/api/billing/status`), así los números son los mismos que en
// Facturación: `used`/`limit` del plan y el contador de WhatsApp oficial
// (Meta cobra desde el 1 oct 2026 lo que pasa de 1.000 gratis/mes).
//
// 14 dic 2026: el contador existía sólo dentro de Facturación, y desde el
// dashboard no se veía. Este componente es autónomo: se monta donde haga falta
// y no depende de props.
export default function UsoDeMensajes() {
    const [status, setStatus] = useState(null);
    const [error, setError] = useState(null);

    useEffect(() => {
        let vivo = true;
        (async () => {
            try {
                const { data } = await fetchJsonWithApiFallback('/api/billing/status');
                if (vivo) setStatus(data || null);
            } catch (e) {
                if (vivo) setError('No pudimos leer el uso de mensajes.');
            }
        })();
        return () => { vivo = false; };
    }, []);

    if (error) return null; // nunca romper el dashboard por el contador
    if (!status) return null;

    const usado = Number(status.used || 0);
    const limite = status.limit;
    const pct = Math.min(Number(status.usage_pct || 0), 100);
    const oficial = Number(status.whatsapp_official_messages_used || 0);
    const topeOficial = Number(status.whatsapp_official_free_limit || 1000);

    return (
        <div className="bg-white/5 border border-white/10 rounded-2xl p-4">
            <div className="flex items-center justify-between mb-2">
                <span className="text-xs text-slate-400 flex items-center gap-1.5">
                    <Zap size={13} className="text-amber-500" /> Mensajes este mes
                </span>
                <span className="text-sm font-bold text-white">
                    {usado} / {limite === 999999 || !limite ? 'Ilimitado' : limite}
                </span>
            </div>
            <div className="w-full bg-slate-900 rounded-full h-2 overflow-hidden border border-white/10">
                <div className="bg-gradient-to-r from-amber-500 to-amber-600 h-full rounded-full transition-all"
                     style={{ width: `${pct}%` }} />
            </div>

            <div className="mt-3 flex items-center justify-between text-[11px] text-slate-500">
                <span className="flex items-center gap-1.5">
                    <DollarSign size={11} /> WhatsApp oficial
                </span>
                <span>
                    {oficial} mensajes <span className="text-slate-600">(1.000 gratis/mes)</span>
                </span>
            </div>
        </div>
    );
}
