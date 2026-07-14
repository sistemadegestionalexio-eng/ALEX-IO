import React, { useState, useEffect, useCallback } from 'react';
import { Activity, Server, AlertTriangle, AlertOctagon, CheckCircle, RefreshCw, Cpu, Database } from 'lucide-react';
import api from '../../api';

export default function SystemHealth() {
    const [healthData, setHealthData] = useState(null);
    const [errorLogs, setErrorLogs] = useState([]);
    const [loading, setLoading] = useState(true);
    const [autoRefresh, setAutoRefresh] = useState(true);

    const loadData = useCallback(async () => {
        try {
            // Note: In real app, make sure to pass the ADMIN_HEALTH_TOKEN if required
            // Or proxy through /api/admin/health to inject token internally
            const [healthRes, errorsRes] = await Promise.all([
                api.get('/health/ready'),
                // Simulamos la carga de errores desde admin
                api.get('/api/admin/bot-errors').catch(() => ({ data: { data: [] } }))
            ]);
            
            setHealthData(healthRes.data);
            setErrorLogs(errorsRes.data?.data || []);
        } catch (err) {
            console.error('Error cargando system health:', err);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        loadData();
    }, [loadData]);

    useEffect(() => {
        let interval;
        if (autoRefresh) {
            interval = setInterval(loadData, 30000);
        }
        return () => clearInterval(interval);
    }, [autoRefresh, loadData]);

    const handleMarkResolved = async (id) => {
        try {
            await api.patch(`/api/admin/bot-errors/${id}`, { resolved: true });
            loadData();
        } catch (err) {
            alert('Error al marcar como resuelto');
        }
    };

    if (loading && !healthData) return <div className="p-8 text-center text-slate-400">Cargando métricas de salud...</div>;
    if (!healthData) return <div className="p-8 text-center text-red-400">No se pudo conectar al endpoint de salud.</div>;

    const { bots, memory, instances, uptime_seconds, checks, version } = healthData;
    const criticalUnresolved = errorLogs.filter(e => e.critical && !e.resolved).length;

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center mb-4">
                <div className="flex items-center gap-3">
                    <h2 className="text-2xl font-black text-white flex items-center gap-2">
                        <Activity className="text-amber-500" /> Salud del Sistema
                    </h2>
                    <span className="text-xs bg-slate-800 text-amber-400 font-mono px-2.5 py-1 rounded-md border border-amber-500/30 font-bold">
                        v{version || '5.0.0'}
                    </span>
                </div>
                <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 text-sm text-slate-400 cursor-pointer">
                        <input type="checkbox" checked={autoRefresh} onChange={(e) => setAutoRefresh(e.target.checked)} className="rounded bg-slate-800 border-slate-700 text-amber-500 focus:ring-amber-500" />
                        Auto-refresh (30s)
                    </label>
                    <button onClick={loadData} className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded transition-colors" title="Refrescar" aria-label="Refrescar">
                        <RefreshCw size={18} />
                    </button>
                </div>
            </div>

            {/* Tarjetas de Resumen */}
            <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
                <div className="bg-slate-900 border border-slate-700 p-4 rounded-xl flex items-center justify-between">
                    <div>
                        <p className="text-slate-400 text-xs font-bold uppercase mb-1">Uptime Worker</p>
                        <p className="text-lg font-black text-white">{Math.floor((uptime_seconds || 0) / 3600)}h {Math.floor(((uptime_seconds || 0) % 3600) / 60)}m</p>
                    </div>
                    <Server className="text-slate-500 opacity-50" size={26} />
                </div>
                
                <div className="bg-slate-900 border border-emerald-900/50 p-4 rounded-xl flex items-center justify-between">
                    <div>
                        <p className="text-emerald-400 text-xs font-bold uppercase mb-1">Bots Activos</p>
                        <p className="text-lg font-black text-white">{bots?.active || 0} / {bots?.total || 0}</p>
                    </div>
                    <CheckCircle className="text-emerald-500 opacity-50" size={26} />
                </div>

                <div className="bg-slate-900 border border-red-900/50 p-4 rounded-xl flex items-center justify-between relative overflow-hidden">
                    <div className="relative z-10">
                        <p className="text-red-400 text-xs font-bold uppercase mb-1">Alertas Críticas</p>
                        <p className="text-lg font-black text-white">{criticalUnresolved}</p>
                    </div>
                    <AlertOctagon className={`text-red-500 absolute right-3 top-1/2 -translate-y-1/2 opacity-50 ${criticalUnresolved > 0 ? 'animate-pulse' : ''}`} size={26} />
                </div>

                <div className="bg-slate-900 border border-slate-700 p-4 rounded-xl flex items-center justify-between">
                    <div>
                        <p className="text-slate-400 text-xs font-bold uppercase mb-1">Memoria (RSS)</p>
                        <p className="text-lg font-black text-white">{memory?.rss_mb || 0} MB</p>
                    </div>
                    <Cpu className="text-blue-500 opacity-50" size={26} />
                </div>

                <div className="bg-slate-900 border border-indigo-900/50 p-4 rounded-xl flex items-center justify-between">
                    <div>
                        <p className="text-indigo-400 text-xs font-bold uppercase mb-1">Supabase DB</p>
                        <p className="text-lg font-black text-white">{checks?.supabase?.latency_ms !== undefined ? `${checks.supabase.latency_ms} ms` : 'N/A'}</p>
                    </div>
                    <Database className="text-indigo-400 opacity-50" size={26} />
                </div>

                <div className="bg-slate-900 border border-amber-900/50 p-4 rounded-xl flex items-center justify-between">
                    <div>
                        <p className="text-amber-400 text-xs font-bold uppercase mb-1">Redis Cache</p>
                        <p className="text-lg font-black text-white">{checks?.redis?.latency_ms !== undefined ? `${checks.redis.latency_ms} ms` : checks?.redis?.status || 'N/A'}</p>
                    </div>
                    <Activity className="text-amber-400 opacity-50" size={26} />
                </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                {/* Instancias Aisladas */}
                <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                    <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center gap-2">
                        <Database size={16} className="text-blue-400" />
                        <h3 className="font-bold text-white text-sm">Aislamiento por Tenant</h3>
                    </div>
                    <div className="p-0 overflow-y-auto max-h-[400px]">
                        <table className="w-full text-left text-sm text-slate-400">
                            <thead className="bg-slate-800/30 text-slate-500 sticky top-0 backdrop-blur-sm">
                                <tr>
                                    <th className="px-4 py-2 font-bold">Tenant</th>
                                    <th className="px-4 py-2 font-bold">Estado</th>
                                    <th className="px-4 py-2 font-bold">Reinicios</th>
                                    <th className="px-4 py-2 font-bold">Uptime</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/50">
                                {Object.entries(instances || {}).map(([tenantId, data]) => (
                                    <tr key={tenantId}>
                                        <td className="px-4 py-3 font-mono text-xs text-white">{tenantId}</td>
                                        <td className="px-4 py-3">
                                            {data.status === 'active' && <span className="text-emerald-400 font-bold">Activo</span>}
                                            {data.status === 'crashed' && <span className="text-amber-400 font-bold animate-pulse">Crashed</span>}
                                            {data.status === 'suspended' && <span className="text-red-400 font-bold">Suspendido</span>}
                                        </td>
                                        <td className="px-4 py-3 text-slate-300">{data.restarts}</td>
                                        <td className="px-4 py-3 text-slate-500">{Math.floor(data.uptime / 60)}m</td>
                                    </tr>
                                ))}
                                {Object.keys(instances || {}).length === 0 && (
                                    <tr><td colSpan="4" className="p-4 text-center">No hay instancias registradas en el isolator.</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Logs de Errores */}
                <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden flex flex-col">
                    <div className="p-4 bg-slate-800/50 border-b border-slate-800 flex items-center gap-2">
                        <AlertTriangle size={16} className="text-amber-400" />
                        <h3 className="font-bold text-white text-sm">Logs de Errores Bot</h3>
                    </div>
                    <div className="p-0 overflow-y-auto max-h-[400px]">
                        <table className="w-full text-left text-sm text-slate-400">
                            <thead className="bg-slate-800/30 text-slate-500 sticky top-0 backdrop-blur-sm">
                                <tr>
                                    <th className="px-4 py-2 font-bold">Hora</th>
                                    <th className="px-4 py-2 font-bold">Error</th>
                                    <th className="px-4 py-2 font-bold text-right">Acción</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-800/50">
                                {errorLogs.map(log => (
                                    <tr key={log.id} className={!log.resolved && log.critical ? 'bg-red-900/10' : ''}>
                                        <td className="px-4 py-3 text-xs whitespace-nowrap">{new Date(log.created_at).toLocaleTimeString()}</td>
                                        <td className="px-4 py-3">
                                            <div className="text-white font-bold mb-1 truncate max-w-[200px]" title={log.error_message}>{log.error_message}</div>
                                            <div className="text-xs font-mono text-slate-500">{log.tenant_id}</div>
                                        </td>
                                        <td className="px-4 py-3 text-right">
                                            {!log.resolved ? (
                                                <button onClick={() => handleMarkResolved(log.id)} className="text-xs bg-slate-800 hover:bg-slate-700 text-slate-300 px-2 py-1 rounded">Resolver</button>
                                            ) : (
                                                <span className="text-emerald-500/50 text-xs"><CheckCircle size={14}/></span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                                {errorLogs.length === 0 && (
                                    <tr><td colSpan="3" className="p-4 text-center">No hay errores recientes registrados.</td></tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </div>
    );
}
