import React from 'react';
import { Smartphone, Instagram, RefreshCw, Unplug, Clock } from 'lucide-react';
import api from '../../api';
import MetaConnect from '../MetaConnect';

export default function EnterpriseMeta({ tenants }) {
    // Filtrar solo tenants enterprise o los que tienen meta conectado
    // 22 agosto 2026: t.plan viene tal cual está en users.plan -- SuperAdmin
    // lo guarda en MAYÚSCULA a propósito (superadmin.js /set-plan), así que
    // comparar contra 'enterprise' en minúscula nunca matcheaba y este panel
    // solo mostraba tenants con meta_connected, ocultando a los Enterprise
    // reales que todavía no habían conectado Meta -- justo lo que este panel
    // debería mostrar. Mismo bug/fix ya aplicado hoy en BillingTab.jsx y
    // WebBotConnect.jsx.
    const enterpriseTenants = tenants.filter(t => String(t.plan || '').toLowerCase() === 'enterprise' || t.meta_connected);

    const handleForceRefresh = async (tenantId) => {
        if (!window.confirm('¿Forzar renovación de token para este tenant?')) return;
        // Simulacion, requiere endpoint
        alert('Señal enviada al worker');
    };

    const handleDisconnect = async (tenantId) => {
        if (!window.confirm('¿Desconectar Meta para este cliente? Sus bots oficiales se apagarán.')) return;
        // Simulacion, requiere endpoint
        alert('Meta desconectado');
    };

    return (
        <div className="space-y-6">
            <h2 className="text-xl font-bold text-white mb-4">Gestión Enterprise / Meta Cloud</h2>

            {/* 22 julio 2026: conexión real de TU PROPIA cuenta de Meta (para
                pruebas/demo), sin tener que loguearte como un tenant común en
                /dashboard -- reusa el mismo MetaConnect.jsx ya verificado de
                punta a punta, con un instanceId fijo propio del SuperAdmin. */}
            <div className="bg-slate-900 border border-blue-900/40 rounded-xl p-2">
                <h3 className="text-sm font-bold text-slate-300 px-4 pt-3 pb-1">
                    Tu cuenta de Meta (demo / pruebas internas)
                </h3>
                {/* forceEnterprise: esta pantalla ya está gateada por ser
                    SuperAdmin-only -- no depender de /api/billing/status
                    de vuelta para decidir si mostrarse (ver comentario en
                    MetaConnect.jsx). */}
                <MetaConnect instanceId="alexio_demo_meta" companyName="ALEX IO (Demo)" forceEnterprise />
            </div>

            <div className="bg-slate-900 border border-slate-700 rounded-xl overflow-hidden">
                <table className="w-full text-left text-sm text-slate-400">
                    <thead className="bg-slate-800/80 text-slate-300">
                        <tr>
                            <th className="px-4 py-3">Tenant ID</th>
                            <th className="px-4 py-3">Plan</th>
                            <th className="px-4 py-3">Estado WhatsApp</th>
                            <th className="px-4 py-3">Estado IG</th>
                            <th className="px-4 py-3 text-right">Acciones</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                        {enterpriseTenants.map(t => (
                            <tr key={t.tenant_id} className="hover:bg-slate-800/30">
                                <td className="px-4 py-3 font-mono text-xs text-white">{t.tenant_id}</td>
                                <td className="px-4 py-3 uppercase text-xs font-bold text-amber-500">{t.plan}</td>
                                <td className="px-4 py-3">
                                    {t.meta_connected ? (
                                        <span className="flex items-center gap-1 text-emerald-400"><Smartphone size={14}/> Conectado</span>
                                    ) : (
                                        <span className="text-slate-600">Inactivo</span>
                                    )}
                                </td>
                                <td className="px-4 py-3">
                                    {t.instagram_connected ? (
                                        <span className="flex items-center gap-1 text-pink-400"><Instagram size={14}/> Conectado</span>
                                    ) : (
                                        <span className="text-slate-600">Inactivo</span>
                                    )}
                                </td>
                                <td className="px-4 py-3 flex justify-end gap-2">
                                    <button 
                                        onClick={() => handleForceRefresh(t.tenant_id)}
                                        className="p-1.5 bg-slate-800 hover:bg-slate-700 text-sky-400 rounded transition-colors"
                                        title="Renovar Token"
                                    >
                                        <RefreshCw size={14} />
                                    </button>
                                    <button 
                                        onClick={() => handleDisconnect(t.tenant_id)}
                                        className="p-1.5 bg-slate-800 hover:bg-slate-700 text-red-400 rounded transition-colors"
                                        title="Desconectar Meta"
                                    >
                                        <Unplug size={14} />
                                    </button>
                                </td>
                            </tr>
                        ))}
                        {enterpriseTenants.length === 0 && (
                            <tr>
                                <td colSpan="5" className="px-4 py-8 text-center text-slate-500">
                                    No hay clientes Enterprise con Meta configurado.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
