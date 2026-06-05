import React, { useState } from 'react';
import api from '../../api';

const BotStatus = ({ sessions, fetchSessions }) => {
    const [reconnecting, setReconnecting] = useState(null);

    const handleReconnect = async (instanceId) => {
        setReconnecting(instanceId);
        try {
            await api.post(`/admin/reconnect/${instanceId}`);
            alert('Reconexión iniciada localmente.');
            await fetchSessions();
        } catch (err) {
            alert('Error al reconectar: ' + (err.response?.data?.error || err.message));
        } finally {
            setReconnecting(null);
        }
    };

    return (
        <div className="bg-slate-800 rounded-lg border border-slate-700 p-6">
            <div className="flex justify-between items-center mb-4">
                <h3 className="text-lg font-bold text-white">Estado de Bots (Sesiones)</h3>
                <button onClick={fetchSessions} className="text-sm px-3 py-1 bg-slate-700 hover:bg-slate-600 rounded text-white flex items-center gap-2">
                    <span>↻</span> Actualizar
                </button>
            </div>

            <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-slate-300">
                    <thead className="bg-slate-900 text-slate-400">
                        <tr>
                            <th className="px-4 py-2">Cliente</th>
                            <th className="px-4 py-2">Instance ID</th>
                            <th className="px-4 py-2">Worker</th>
                            <th className="px-4 py-2">Último Visto</th>
                            <th className="px-4 py-2 text-center">Estado</th>
                            <th className="px-4 py-2 text-right">Acciones</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-700">
                        {sessions.map(s => {
                            let statusColor = 'text-slate-400';
                            let statusBg = 'bg-slate-900';
                            let dot = '⚪';
                            
                            if (s.status === 'connected') {
                                statusColor = 'text-emerald-400';
                                statusBg = 'bg-emerald-900/30';
                                dot = '🟢';
                            } else if (s.status === 'disconnected') {
                                statusColor = 'text-red-400';
                                statusBg = 'bg-red-900/30';
                                dot = '🔴';
                            } else if (s.status === 'error') {
                                statusColor = 'text-yellow-400';
                                statusBg = 'bg-yellow-900/30';
                                dot = '🟡';
                            }

                            return (
                                <tr key={s.id} className="hover:bg-slate-750">
                                    <td className="px-4 py-2 font-medium text-white">{s.tenants?.nombre || s.tenant_id}</td>
                                    <td className="px-4 py-2 text-xs font-mono">{s.instance_id}</td>
                                    <td className="px-4 py-2 text-xs text-blue-300">{s.worker_id || 'N/A'}</td>
                                    <td className="px-4 py-2 text-xs">{new Date(s.last_seen).toLocaleString()}</td>
                                    <td className="px-4 py-2 text-center">
                                        <span className={`px-2 py-1 rounded text-xs font-bold flex items-center justify-center gap-1 w-28 mx-auto ${statusColor} ${statusBg}`}>
                                            {dot} {s.status?.toUpperCase()}
                                        </span>
                                    </td>
                                    <td className="px-4 py-2 text-right">
                                        <button 
                                            disabled={reconnecting === s.instance_id}
                                            onClick={() => handleReconnect(s.instance_id)} 
                                            className="text-xs px-2 py-1 bg-slate-700 hover:bg-slate-600 rounded text-white disabled:opacity-50"
                                        >
                                            {reconnecting === s.instance_id ? '↻...' : 'Forzar Reconexión'}
                                        </button>
                                    </td>
                                </tr>
                            );
                        })}
                        {sessions.length === 0 && (
                            <tr><td colSpan="6" className="text-center py-6 text-slate-500">No hay sesiones activas.</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default BotStatus;
