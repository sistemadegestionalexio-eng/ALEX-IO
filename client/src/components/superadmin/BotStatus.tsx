import React, { useState } from 'react';
import api from '../../api';
import { safeDateTime } from '../../utils/format';

const BotStatus = ({ sessions, fetchSessions }) => {
    const [reconnecting, setReconnecting] = useState(null);

    const handleBotAction = async (instanceId, action) => {
        if (action === 'delete' && !window.confirm(`¿Estás seguro de ELIMINAR el bot ${instanceId}? Esta acción es irreversible.`)) return;
        if (action === 'disconnect' && !window.confirm(`¿Desconectar el bot ${instanceId}?`)) return;

        setReconnecting(instanceId);
        try {
            await api.post(`/api/saas/superadmin/bot-action`, { instanceId, action });
            alert(`Acción '${action}' ejecutada con éxito.`);
            await fetchSessions();
        } catch (err) {
            alert('Error en la acción: ' + (err.response?.data?.error || err.message));
        } finally {
            setReconnecting(null);
        }
    };

    const handlePurge = async () => {
        if (!window.confirm('¿Estás seguro de purgar (eliminar) TODOS los bots con estado desconectado, error u offline?')) return;
        
        try {
            const { data } = await api.post('/api/superadmin/purge-bots');
            alert(data.message || 'Bots purgados exitosamente.');
            await fetchSessions();
        } catch (err) {
            alert('Error al purgar bots: ' + (err.response?.data?.error || err.message));
        }
    };

    return (
        <div className="bg-slate-800 rounded-lg border border-slate-700 p-6">
            <div className="flex justify-between items-center mb-4">
                <h3 className="text-lg font-bold text-white">Estado de Bots (Sesiones)</h3>
                <div className="flex gap-3">
                    <button onClick={handlePurge} className="text-sm px-3 py-1 bg-red-900/50 hover:bg-red-800 border border-red-700 rounded text-red-200 flex items-center gap-2 font-bold shadow shadow-red-900/20">
                        <span>🗑️</span> Purgar Bots Desconectados/Error
                    </button>
                    <button onClick={fetchSessions} className="text-sm px-3 py-1 bg-slate-700 hover:bg-slate-600 rounded text-white flex items-center gap-2">
                        <span>↻</span> Actualizar
                    </button>
                </div>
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
                                    <td className="px-4 py-2 font-medium text-white">{s.tenants?.nombre || s.tenant_id || "⚠️ Sin tenant asignado"}</td>
                                    <td className="px-4 py-2 text-xs font-mono">{s.instance_id}</td>
                                    <td className="px-4 py-2 text-xs text-blue-300">{s.worker_id || 'N/A'}</td>
                                    <td className="px-4 py-2 text-xs">{safeDateTime(s.last_seen)}</td>
                                    <td className="px-4 py-2 text-center">
                                        <span className={`px-2 py-1 rounded text-xs font-bold flex items-center justify-center gap-1 w-28 mx-auto ${statusColor} ${statusBg}`}>
                                            {dot} {s.status?.toUpperCase()}
                                        </span>
                                    </td>
                                    <td className="px-4 py-2 text-right">
                                        <div className="flex justify-end gap-2">
                                            <button 
                                                disabled={reconnecting === s.instance_id}
                                                onClick={() => handleBotAction(s.instance_id, 'reconnect')} 
                                                className="text-xs px-2 py-1 bg-emerald-700 hover:bg-emerald-600 rounded text-white disabled:opacity-50"
                                                title="Forzar Reconexión"
                                            >
                                                {reconnecting === s.instance_id ? '↻...' : 'Reconectar'}
                                            </button>
                                            <button 
                                                disabled={reconnecting === s.instance_id}
                                                onClick={() => handleBotAction(s.instance_id, 'disconnect')} 
                                                className="text-xs px-2 py-1 bg-yellow-700 hover:bg-yellow-600 rounded text-white disabled:opacity-50"
                                                title="Desconectar Bot"
                                            >
                                                Desconectar
                                            </button>
                                            <button 
                                                disabled={reconnecting === s.instance_id}
                                                onClick={() => handleBotAction(s.instance_id, 'delete')} 
                                                className="text-xs px-2 py-1 bg-red-700 hover:bg-red-600 rounded text-white disabled:opacity-50"
                                                title="Eliminar Bot Completamente"
                                            >
                                                Eliminar
                                            </button>
                                        </div>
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
