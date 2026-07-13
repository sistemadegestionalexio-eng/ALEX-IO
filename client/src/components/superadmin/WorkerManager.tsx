import React, { useState } from 'react';
import api from '../../api';

const WorkerManager = ({ workers, fetchWorkers }) => {
    const [newWorker, setNewWorker] = useState({ id: '', name: '', url: '', max_bots: 20 });
    const [loading, setLoading] = useState(false);

    const handleAddWorker = async (e) => {
        e.preventDefault();
        setLoading(true);
        try {
            await api.post('/api/admin/workers', newWorker);
            await fetchWorkers();
            setNewWorker({ id: '', name: '', url: '', max_bots: 20 });
            alert('Worker añadido correctamente');
        } catch (err) {
            alert('Error al añadir worker: ' + (err.response?.data?.error || err.message));
        } finally {
            setLoading(false);
        }
    };

    const handleStatusChange = async (id, status) => {
        try {
            await api.patch(`/api/admin/workers/${id}`, { status });
            await fetchWorkers();
        } catch (err) {
            alert('Error al cambiar estado');
        }
    };

    return (
        <div className="space-y-6">
            <div className="bg-slate-800 p-6 rounded-lg border border-slate-700">
                <h3 className="text-lg font-bold text-white mb-4">Añadir Nueva Célula (Render Worker)</h3>
                <form onSubmit={handleAddWorker} className="flex flex-wrap gap-4 items-end">
                    <div>
                        <label className="block text-xs text-slate-400 mb-1">ID Único</label>
                        <input required type="text" placeholder="worker-02" value={newWorker.id} onChange={e => setNewWorker({...newWorker, id: e.target.value})} className="bg-slate-900 text-white px-3 py-2 rounded border border-slate-700" />
                    </div>
                    <div>
                        <label className="block text-xs text-slate-400 mb-1">Nombre</label>
                        <input required type="text" placeholder="alex-io-worker-02" value={newWorker.name} onChange={e => setNewWorker({...newWorker, name: e.target.value})} className="bg-slate-900 text-white px-3 py-2 rounded border border-slate-700" />
                    </div>
                    <div>
                        <label className="block text-xs text-slate-400 mb-1">URL Completa</label>
                        <input required type="url" placeholder="https://alex-io-worker-02.onrender.com" value={newWorker.url} onChange={e => setNewWorker({...newWorker, url: e.target.value})} className="bg-slate-900 text-white px-3 py-2 rounded border border-slate-700 w-64" />
                    </div>
                    <div>
                        <label className="block text-xs text-slate-400 mb-1">Máx Bots</label>
                        <input required type="number" value={newWorker.max_bots} onChange={e => setNewWorker({...newWorker, max_bots: parseInt(e.target.value)})} className="bg-slate-900 text-white px-3 py-2 rounded border border-slate-700 w-24" />
                    </div>
                    <button disabled={loading} type="submit" className="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded font-medium disabled:opacity-50">
                        {loading ? 'Guardando...' : 'Añadir Célula'}
                    </button>
                </form>
                <div className="mt-4 p-4 bg-blue-900/20 border border-blue-900 rounded-md text-sm text-blue-200">
                    <strong>Paso a paso para nuevo Render:</strong> 
                    1. Crear Web Service en Render usando `saas-alex.io-v5`. 
                    2. Configurar ENV vars: `DATABASE_URL`, `JWT_SECRET`, `OPENAI_API_KEY`, etc.
                    3. Pegar la URL resultante aquí y guardarlo.
                </div>
            </div>

            <div className="bg-slate-800 rounded-lg border border-slate-700 overflow-hidden">
                <table className="w-full text-left text-sm text-slate-300">
                    <thead className="bg-slate-900 text-slate-400">
                        <tr>
                            <th className="px-4 py-3">ID / Nombre</th>
                            <th className="px-4 py-3">URL</th>
                            <th className="px-4 py-3 text-center">Ocupación</th>
                            <th className="px-4 py-3">Estado</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-700">
                        {workers.map(w => (
                            <tr key={w.id} className="hover:bg-slate-750">
                                <td className="px-4 py-3 font-medium text-white">
                                    {w.id} <br/><span className="text-xs text-slate-500 font-normal">{w.name}</span>
                                </td>
                                <td className="px-4 py-3 text-xs text-blue-400"><a href={w.url} target="_blank" rel="noreferrer">{w.url}</a></td>
                                <td className="px-4 py-3 text-center">
                                    <div className="w-full bg-slate-700 rounded-full h-2.5 mb-1 max-w-[100px] mx-auto">
                                        <div className={`h-2.5 rounded-full ${w.bots_asignados >= w.max_bots ? 'bg-red-500' : 'bg-emerald-500'}`} style={{width: `${Math.min(100, (w.bots_asignados / w.max_bots) * 100)}%`}}></div>
                                    </div>
                                    <span className="text-xs">{w.bots_asignados} / {w.max_bots} bots</span>
                                </td>
                                <td className="px-4 py-3">
                                    <select 
                                        value={w.status}
                                        onChange={(e) => handleStatusChange(w.id, e.target.value)}
                                        className={`bg-slate-900 border border-slate-700 rounded px-2 py-1 text-xs font-bold ${w.status === 'active' ? 'text-emerald-400' : w.status === 'full' ? 'text-yellow-400' : 'text-red-400'}`}
                                    >
                                        <option value="active">ACTIVE</option>
                                        <option value="full">FULL</option>
                                        <option value="offline">OFFLINE</option>
                                    </select>
                                </td>
                            </tr>
                        ))}
                        {workers.length === 0 && (
                            <tr><td colSpan="4" className="text-center py-6 text-slate-500">No hay workers registrados.</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default WorkerManager;
