import React, { useState } from 'react';
import api from '../../api';

const TenantManager = ({ tenants, workers, fetchTenants }) => {
    const [search, setSearch] = useState('');
    const [editingTenant, setEditingTenant] = useState(null);

    const filtered = tenants.filter(t => 
        (t.nombre || '').toLowerCase().includes(search.toLowerCase()) || 
        (t.email || '').toLowerCase().includes(search.toLowerCase())
    );

    const handleSave = async (e) => {
        e.preventDefault();
        try {
            await api.patch(`/api/admin/tenants/${editingTenant.tenant_id}`, editingTenant);
            await fetchTenants();
            setEditingTenant(null);
            alert('Cliente actualizado');
        } catch (err) {
            alert('Error al guardar: ' + (err.response?.data?.error || err.message));
        }
    };

    const toggleStatus = async (tenant, currentStatus) => {
        const newStatus = currentStatus === 'active' ? 'blocked' : 'active';
        if (!confirm(`¿Seguro que quieres cambiar el estado a ${newStatus}?`)) return;
        try {
            await api.patch(`/api/admin/tenants/${tenant.tenant_id}`, { status: newStatus });
            await fetchTenants();
        } catch (err) {
            alert('Error al cambiar estado');
        }
    };

    const handleResetBots = async (tenant) => {
        if (!confirm(`¿Resetear TODOS los bots de WhatsApp de ${tenant.email}?\n\nEsto borra y recrea cada bot del canal WhatsApp (conserva nombre/prompt/voz) -- el cliente va a tener que volver a escanear el QR de cada uno. No toca bots de otros canales (Instagram, Meta, voz).\n\nUsar solo si un bot quedó trabado sin generar QR y no hay otra forma de arreglarlo.`)) return;

        try {
            const { data } = await api.post(`/api/superadmin/tenants/${tenant.tenant_id}/bots/reset-all`);
            const resetCount = (data.reset || []).filter(r => r.status === 'reset').length;
            const errorCount = (data.reset || []).filter(r => r.status === 'error').length;
            alert(`Listo: ${resetCount} bot(s) reseteado(s)${errorCount ? `, ${errorCount} con error (revisar consola)` : ''}.\nEl cliente debe entrar a "3. Conectar Canales" de cada uno y escanear el QR nuevo.`);
            if (errorCount) console.warn('[ResetBots] errores:', data.reset.filter(r => r.status === 'error'));
        } catch (err) {
            alert('Error al resetear bots: ' + (err.response?.data?.error || err.message));
        }
    };

    const handleDelete = async (tenant) => {
        const confirmName = prompt(`⚠️ PELIGRO: Vas a ELIMINAR permanentemente a ${tenant.email}.\nEsto borrará todos sus bots, configuraciones y usuarios.\n\nEscribe "ELIMINAR" para confirmar:`);
        if (confirmName !== 'ELIMINAR') {
            if (confirmName !== null) alert('Operación cancelada. El texto no coincide.');
            return;
        }

        try {
            await api.delete(`/api/admin/tenants/${tenant.tenant_id}`);
            alert('Cliente eliminado correctamente.');
            await fetchTenants();
        } catch (err) {
            alert('Error al eliminar cliente: ' + (err.response?.data?.error || err.message));
        }
    };

    return (
        <div className="bg-slate-800 rounded-lg border border-slate-700 p-6">
            <div className="flex justify-between items-center mb-4">
                <h3 className="text-lg font-bold text-white">Gestión de Clientes</h3>
                <input 
                    type="text" 
                    placeholder="Buscar cliente..." 
                    className="bg-slate-900 border border-slate-700 text-white px-3 py-1.5 rounded text-sm w-64"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                />
            </div>

            <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-slate-300">
                    <thead className="bg-slate-900 text-slate-400">
                        <tr>
                            <th className="px-4 py-2">Cliente</th>
                            <th className="px-4 py-2">Plan</th>
                            <th className="px-4 py-2">Worker</th>
                            <th className="px-4 py-2">Mensajes</th>
                            <th className="px-4 py-2">Créditos Dif.</th>
                            <th className="px-4 py-2">Estado</th>
                            <th className="px-4 py-2 text-right">Acciones</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-700">
                        {filtered.map(t => (
                            <tr key={t.tenant_id} className="hover:bg-slate-750">
                                <td className="px-4 py-2 font-medium text-white">
                                    {t.nombre || 'Sin nombre'}<br/>
                                    <span className="text-xs text-slate-500 font-normal">{t.email}</span>
                                </td>
                                <td className="px-4 py-2 text-xs font-bold text-blue-400">{t.plan?.toUpperCase()}</td>
                                <td className="px-4 py-2 text-xs">{t.worker_id}</td>
                                <td className="px-4 py-2">{t.monthly_message_limit === null ? 'Ilimitado' : t.monthly_message_limit}</td>
                                <td className="px-4 py-2">{t.campaign_credits_balance || 0}</td>
                                <td className="px-4 py-2">
                                    <span className={`px-2 py-0.5 rounded text-xs font-medium ${t.status === 'active' ? 'bg-emerald-900/50 text-emerald-400' : 'bg-red-900/50 text-red-400'}`}>
                                        {t.status || 'active'}
                                    </span>
                                </td>
                                <td className="px-4 py-2 text-right space-x-2">
                                    <button onClick={() => toggleStatus(t, t.status || 'active')} className="text-xs px-2 py-1 bg-slate-700 hover:bg-slate-600 rounded text-white">
                                        {t.status === 'active' ? 'Bloquear' : 'Activar'}
                                    </button>
                                    <button onClick={() => setEditingTenant({...t})} className="text-xs px-2 py-1 bg-blue-600 hover:bg-blue-500 rounded text-white">
                                        Editar
                                    </button>
                                    <button onClick={() => handleResetBots(t)} className="text-xs px-2 py-1 bg-amber-700 hover:bg-amber-600 rounded text-white" title="Borra y recrea todos los bots de WhatsApp de este cliente -- usar si un bot quedó trabado sin generar QR">
                                        Resetear WhatsApp
                                    </button>
                                    <button onClick={() => handleDelete(t)} className="text-xs px-2 py-1 bg-red-700 hover:bg-red-600 rounded text-white" title="Eliminar Cliente">
                                        Eliminar
                                    </button>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>

            {/* MODAL DE EDICIÓN */}
            {editingTenant && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
                    <div className="bg-slate-800 p-6 rounded-lg border border-slate-700 w-full max-w-md">
                        <h3 className="text-xl font-bold text-white mb-4">Editar {editingTenant.nombre}</h3>
                        <form onSubmit={handleSave} className="space-y-4">
                            <div>
                                <label className="block text-sm text-slate-400 mb-1">Plan</label>
                                <select 
                                    value={editingTenant.plan || 'FREE'} 
                                    onChange={(e) => setEditingTenant({...editingTenant, plan: e.target.value})}
                                    className="w-full bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                                >
                                    <option value="FREE">FREE</option>
                                    <option value="STARTER">STARTER ($39)</option>
                                    <option value="PRO">PRO ($147)</option>
                                    <option value="ENTERPRISE">ENTERPRISE ($297)</option>
                                </select>
                            </div>
                            
                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-sm text-slate-400 mb-1">Límite Mensajes</label>
                                    <input 
                                        type="number" 
                                        value={editingTenant.monthly_message_limit || 0} 
                                        onChange={(e) => setEditingTenant({...editingTenant, monthly_message_limit: parseInt(e.target.value)})}
                                        className="w-full bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm text-slate-400 mb-1">Créditos Difusión</label>
                                    <input 
                                        type="number" 
                                        value={editingTenant.campaign_credits_balance || 0} 
                                        onChange={(e) => setEditingTenant({...editingTenant, campaign_credits_balance: parseInt(e.target.value)})}
                                        className="w-full bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="block text-sm text-slate-400 mb-1">Worker Asignado</label>
                                <select 
                                    value={editingTenant.worker_id || ''} 
                                    onChange={(e) => setEditingTenant({...editingTenant, worker_id: e.target.value})}
                                    className="w-full bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                                >
                                    <option value="">Seleccionar...</option>
                                    {workers.map(w => (
                                        <option key={w.id} value={w.id}>{w.id} - ({w.bots_asignados}/{w.max_bots})</option>
                                    ))}
                                </select>
                                <p className="text-xs text-yellow-500 mt-1">⚠️ Si cambias el worker, el cliente deberá escanear el QR nuevamente.</p>
                            </div>

                            <div className="flex justify-end gap-2 mt-6">
                                <button type="button" onClick={() => setEditingTenant(null)} className="px-4 py-2 bg-slate-700 text-white rounded hover:bg-slate-600">Cancelar</button>
                                <button type="submit" className="px-4 py-2 bg-emerald-600 text-white rounded hover:bg-emerald-500 font-bold">Guardar Cambios</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
};

export default TenantManager;
