import React, { useState, useEffect, useCallback } from 'react';
import api from '../../api';

// ARM-Cuenta (Account Relationship Management) -- DISTINTO de ARM-Agente
// (TenantManager's "Resetear WhatsApp" / agent_action_log, que es
// auditoría de IA). Esto es gestión de cuentas clave de ventas B2B:
// contactos, riesgo de renovación/churn, plan de crecimiento, dueño
// interno asignado. Ver server/routes/superadmin/accountsRoutes.js.

const TIER_LABELS: Record<string, string> = {
    standard: 'Standard',
    key_account: 'Cuenta Clave',
    reseller: 'Revendedor',
    agency: 'Agencia'
};

const RISK_COLORS: Record<string, string> = {
    low: 'bg-emerald-900/50 text-emerald-400',
    medium: 'bg-amber-900/50 text-amber-400',
    high: 'bg-red-900/50 text-red-400'
};

const EMPTY_FORM = {
    tenant_id: '',
    account_tier: 'standard',
    renewal_date: '',
    churn_risk: 'low',
    churn_risk_notes: '',
    growth_plan: '',
    assigned_owner: ''
};

const AccountManager = ({ tenants }) => {
    const [accounts, setAccounts] = useState([]);
    const [loading, setLoading] = useState(true);
    const [showForm, setShowForm] = useState(false);
    const [editingAccount, setEditingAccount] = useState(null);
    const [form, setForm] = useState(EMPTY_FORM);
    const [notesFor, setNotesFor] = useState(null);
    const [notes, setNotes] = useState([]);
    const [newNote, setNewNote] = useState('');

    const fetchAccounts = useCallback(async () => {
        setLoading(true);
        try {
            const { data } = await api.get('/api/superadmin/accounts');
            setAccounts(data.accounts || []);
        } catch (err) {
            console.error('Error fetching strategic accounts:', err);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { fetchAccounts(); }, [fetchAccounts]);

    const isUrgentRenewal = (date) => {
        if (!date) return false;
        const diffDays = (new Date(date).getTime() - Date.now()) / 86400000;
        return diffDays <= 30;
    };

    const openCreateForm = () => {
        setEditingAccount(null);
        setForm(EMPTY_FORM);
        setShowForm(true);
    };

    const openEditForm = (account) => {
        setEditingAccount(account);
        setForm({
            tenant_id: account.tenant_id,
            account_tier: account.account_tier || 'standard',
            renewal_date: account.renewal_date || '',
            churn_risk: account.churn_risk || 'low',
            churn_risk_notes: account.churn_risk_notes || '',
            growth_plan: account.growth_plan || '',
            assigned_owner: account.assigned_owner || ''
        });
        setShowForm(true);
    };

    const handleSave = async (e) => {
        e.preventDefault();
        try {
            if (editingAccount) {
                await api.patch(`/api/superadmin/accounts/${editingAccount.id}`, form);
            } else {
                if (!form.tenant_id) return alert('Elegí un cliente');
                await api.post('/api/superadmin/accounts', form);
            }
            setShowForm(false);
            await fetchAccounts();
        } catch (err) {
            alert('Error al guardar: ' + (err.response?.data?.error || err.message));
        }
    };

    const handleDelete = async (account) => {
        if (!confirm(`¿Eliminar la cuenta estratégica de ${account.tenant_name || account.tenant_email}?`)) return;
        try {
            await api.delete(`/api/superadmin/accounts/${account.id}`);
            await fetchAccounts();
        } catch (err) {
            alert('Error al eliminar: ' + (err.response?.data?.error || err.message));
        }
    };

    const openNotes = async (account) => {
        setNotesFor(account);
        try {
            const { data } = await api.get(`/api/superadmin/accounts/${account.id}/notes`);
            setNotes(data.notes || []);
        } catch (err) {
            console.error('Error fetching notes:', err);
        }
    };

    const addNote = async () => {
        if (!newNote.trim() || !notesFor) return;
        try {
            await api.post(`/api/superadmin/accounts/${notesFor.id}/notes`, { note: newNote.trim() });
            setNewNote('');
            await openNotes(notesFor);
        } catch (err) {
            alert('Error al agregar nota: ' + (err.response?.data?.error || err.message));
        }
    };

    return (
        <div className="bg-slate-800 rounded-lg border border-slate-700 p-6">
            <div className="flex justify-between items-center mb-4">
                <h3 className="text-lg font-bold text-white">Cuentas Estratégicas</h3>
                <button onClick={openCreateForm} className="text-xs px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 rounded text-white font-medium">
                    + Nueva cuenta estratégica
                </button>
            </div>

            {loading ? (
                <div className="text-slate-400 text-sm py-8 text-center">Cargando cuentas...</div>
            ) : accounts.length === 0 ? (
                <div className="text-slate-400 text-sm py-8 text-center">Todavía no hay cuentas estratégicas registradas.</div>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm text-slate-300">
                        <thead className="bg-slate-900 text-slate-400">
                            <tr>
                                <th className="px-4 py-2">Cliente</th>
                                <th className="px-4 py-2">Tier</th>
                                <th className="px-4 py-2">Riesgo de churn</th>
                                <th className="px-4 py-2">Renovación</th>
                                <th className="px-4 py-2">Dueño</th>
                                <th className="px-4 py-2 text-right">Acciones</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-700">
                            {accounts.map(a => (
                                <tr key={a.id} className="hover:bg-slate-750">
                                    <td className="px-4 py-2 font-medium text-white">
                                        {a.tenant_name || 'Sin nombre'}<br />
                                        <span className="text-xs text-slate-500 font-normal">{a.tenant_email}</span>
                                    </td>
                                    <td className="px-4 py-2 text-xs font-bold text-blue-400">{TIER_LABELS[a.account_tier] || a.account_tier}</td>
                                    <td className="px-4 py-2">
                                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${RISK_COLORS[a.churn_risk] || RISK_COLORS.low}`}>
                                            {a.churn_risk}
                                        </span>
                                    </td>
                                    <td className={`px-4 py-2 text-xs ${isUrgentRenewal(a.renewal_date) ? 'text-red-400 font-bold' : ''}`}>
                                        {a.renewal_date || '—'}
                                    </td>
                                    <td className="px-4 py-2 text-xs">{a.assigned_owner || '—'}</td>
                                    <td className="px-4 py-2 text-right space-x-2">
                                        <button onClick={() => openNotes(a)} className="text-xs px-2 py-1 bg-slate-700 hover:bg-slate-600 rounded text-white">
                                            Notas
                                        </button>
                                        <button onClick={() => openEditForm(a)} className="text-xs px-2 py-1 bg-blue-600 hover:bg-blue-500 rounded text-white">
                                            Editar
                                        </button>
                                        <button onClick={() => handleDelete(a)} className="text-xs px-2 py-1 bg-red-700 hover:bg-red-600 rounded text-white">
                                            Eliminar
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {/* MODAL CREAR/EDITAR */}
            {showForm && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
                    <div className="bg-slate-800 p-6 rounded-lg border border-slate-700 w-full max-w-md">
                        <h3 className="text-xl font-bold text-white mb-4">
                            {editingAccount ? 'Editar cuenta estratégica' : 'Nueva cuenta estratégica'}
                        </h3>
                        <form onSubmit={handleSave} className="space-y-4">
                            {!editingAccount && (
                                <div>
                                    <label className="block text-sm text-slate-400 mb-1">Cliente</label>
                                    <select
                                        value={form.tenant_id}
                                        onChange={(e) => setForm({ ...form, tenant_id: e.target.value })}
                                        className="w-full bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                                    >
                                        <option value="">Seleccionar...</option>
                                        {(tenants || []).map(t => (
                                            <option key={t.tenant_id} value={t.tenant_id}>{t.nombre || t.email}</option>
                                        ))}
                                    </select>
                                </div>
                            )}

                            <div>
                                <label className="block text-sm text-slate-400 mb-1">Tier</label>
                                <select
                                    value={form.account_tier}
                                    onChange={(e) => setForm({ ...form, account_tier: e.target.value })}
                                    className="w-full bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                                >
                                    <option value="standard">Standard</option>
                                    <option value="key_account">Cuenta Clave</option>
                                    <option value="reseller">Revendedor</option>
                                    <option value="agency">Agencia</option>
                                </select>
                            </div>

                            <div className="grid grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-sm text-slate-400 mb-1">Fecha de renovación</label>
                                    <input
                                        type="date"
                                        value={form.renewal_date || ''}
                                        onChange={(e) => setForm({ ...form, renewal_date: e.target.value })}
                                        className="w-full bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                                    />
                                </div>
                                <div>
                                    <label className="block text-sm text-slate-400 mb-1">Riesgo de churn</label>
                                    <select
                                        value={form.churn_risk}
                                        onChange={(e) => setForm({ ...form, churn_risk: e.target.value })}
                                        className="w-full bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                                    >
                                        <option value="low">Bajo</option>
                                        <option value="medium">Medio</option>
                                        <option value="high">Alto</option>
                                    </select>
                                </div>
                            </div>

                            <div>
                                <label className="block text-sm text-slate-400 mb-1">Notas de riesgo de churn</label>
                                <textarea
                                    value={form.churn_risk_notes || ''}
                                    onChange={(e) => setForm({ ...form, churn_risk_notes: e.target.value })}
                                    className="w-full bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                                    rows={2}
                                />
                            </div>

                            <div>
                                <label className="block text-sm text-slate-400 mb-1">Plan de crecimiento</label>
                                <textarea
                                    value={form.growth_plan || ''}
                                    onChange={(e) => setForm({ ...form, growth_plan: e.target.value })}
                                    className="w-full bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                                    rows={2}
                                />
                            </div>

                            <div>
                                <label className="block text-sm text-slate-400 mb-1">Dueño asignado (CSM)</label>
                                <input
                                    type="text"
                                    value={form.assigned_owner || ''}
                                    onChange={(e) => setForm({ ...form, assigned_owner: e.target.value })}
                                    className="w-full bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                                />
                            </div>

                            <div className="flex justify-end gap-2 mt-6">
                                <button type="button" onClick={() => setShowForm(false)} className="px-4 py-2 bg-slate-700 text-white rounded hover:bg-slate-600">Cancelar</button>
                                <button type="submit" className="px-4 py-2 bg-emerald-600 text-white rounded hover:bg-emerald-500 font-bold">Guardar</button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* MODAL NOTAS */}
            {notesFor && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50">
                    <div className="bg-slate-800 p-6 rounded-lg border border-slate-700 w-full max-w-md">
                        <h3 className="text-xl font-bold text-white mb-4">Notas -- {notesFor.tenant_name || notesFor.tenant_email}</h3>
                        <div className="space-y-2 max-h-60 overflow-y-auto mb-4">
                            {notes.length === 0 && <p className="text-slate-500 text-sm">Sin notas todavía.</p>}
                            {notes.map(n => (
                                <div key={n.id} className="bg-slate-900 rounded p-2 text-sm text-slate-300">
                                    <p>{n.note}</p>
                                    <p className="text-xs text-slate-500 mt-1">{n.created_by || 'Admin'} · {new Date(n.created_at).toLocaleString()}</p>
                                </div>
                            ))}
                        </div>
                        <div className="flex gap-2">
                            <input
                                type="text"
                                value={newNote}
                                onChange={(e) => setNewNote(e.target.value)}
                                placeholder="Agregar una nota..."
                                className="flex-1 bg-slate-900 text-white px-3 py-2 rounded border border-slate-700"
                            />
                            <button onClick={addNote} className="px-4 py-2 bg-indigo-600 text-white rounded hover:bg-indigo-500">Agregar</button>
                        </div>
                        <div className="flex justify-end mt-4">
                            <button onClick={() => setNotesFor(null)} className="px-4 py-2 bg-slate-700 text-white rounded hover:bg-slate-600">Cerrar</button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

export default AccountManager;
