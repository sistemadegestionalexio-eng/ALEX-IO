import React from 'react';
import api from '../../api';
import { safeDateTime } from '../../utils/format';

const CampaignAudit = ({ campaigns, fetchCampaigns }) => {
    
    const handleAction = async (id, status) => {
        if (!confirm(`¿Seguro que quieres marcar esta campaña como ${status}?`)) return;
        try {
            await api.patch(`/admin/campaigns/${id}`, { status });
            await fetchCampaigns();
        } catch (err) {
            alert('Error al actualizar campaña: ' + (err.response?.data?.error || err.message));
        }
    };

    return (
        <div className="bg-slate-800 rounded-lg border border-slate-700 p-6">
            <h3 className="text-lg font-bold text-white mb-4">Auditoría de Difusión (Campañas)</h3>
            
            <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-slate-300">
                    <thead className="bg-slate-900 text-slate-400">
                        <tr>
                            <th className="px-4 py-2">Fecha</th>
                            <th className="px-4 py-2">Cliente</th>
                            <th className="px-4 py-2 text-center">Destinatarios</th>
                            <th className="px-4 py-2 text-center">Créditos</th>
                            <th className="px-4 py-2 text-center">Estado</th>
                            <th className="px-4 py-2 text-right">Acciones</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-700">
                        {campaigns.map(c => {
                            let statusBadge = '';
                            if (c.status === 'pending') statusBadge = 'bg-yellow-900/50 text-yellow-400';
                            else if (c.status === 'approved' || c.status === 'sent') statusBadge = 'bg-emerald-900/50 text-emerald-400';
                            else statusBadge = 'bg-red-900/50 text-red-400';

                            return (
                                <tr key={c.id} className="hover:bg-slate-750">
                                    <td className="px-4 py-2 text-xs">{safeDateTime(c.created_at)}</td>
                                    <td className="px-4 py-2 font-medium text-white">{c.tenants?.nombre || c.tenant_id}</td>
                                    <td className="px-4 py-2 text-center text-blue-300 font-bold">{c.recipients_count}</td>
                                    <td className="px-4 py-2 text-center">{c.credits_used}</td>
                                    <td className="px-4 py-2 text-center">
                                        <span className={`px-2 py-0.5 rounded text-xs font-bold ${statusBadge}`}>
                                            {c.status?.toUpperCase()}
                                        </span>
                                    </td>
                                    <td className="px-4 py-2 text-right space-x-2">
                                        {c.status === 'pending' && (
                                            <>
                                                <button onClick={() => handleAction(c.id, 'blocked')} className="text-xs px-2 py-1 bg-red-900/80 hover:bg-red-800 rounded text-red-200">
                                                    Bloquear
                                                </button>
                                                <button onClick={() => handleAction(c.id, 'approved')} className="text-xs px-2 py-1 bg-emerald-600 hover:bg-emerald-500 rounded text-white font-bold">
                                                    Aprobar
                                                </button>
                                            </>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                        {campaigns.length === 0 && (
                            <tr><td colSpan="6" className="text-center py-6 text-slate-500">No hay campañas registradas.</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default CampaignAudit;
