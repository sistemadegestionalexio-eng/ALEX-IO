import React, { useState, useEffect } from 'react';
import api from '../../api';
import CreatePartnerModal from './CreatePartnerModal';

const PartnerManager = () => {
    const [partners, setPartners] = useState([]);
    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState(null);
    const [showCreateModal, setShowCreateModal] = useState(false);

    const fetchPartners = async () => {
        setLoading(true);
        try {
            const { data } = await api.get('/api/superadmin/partners');
            setPartners(data.partners || []);
        } catch (err) {
            console.error('Error fetching partners:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchPartners();
    }, []);

    const handleAction = async (partnerId, action, value) => {
        setActionLoading(partnerId);
        try {
            await api.post('/api/superadmin/partner-action', { partnerId, action, value });
            await fetchPartners();
        } catch (err) {
            alert('Error updating partner: ' + (err.response?.data?.error || err.message));
        } finally {
            setActionLoading(null);
        }
    };

    return (
        <div className="bg-slate-800 rounded-lg border border-slate-700 p-6">
            <div className="flex justify-between items-center mb-6">
                <div>
                    <h2 className="text-xl font-bold text-white">Gestión de Partners y Agencias</h2>
                    <p className="text-sm text-slate-400">Aprueba solicitudes y asigna roles de Marca Blanca (Reseller).</p>
                </div>
                <div className="flex gap-3">
                    <button onClick={() => setShowCreateModal(true)} className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 rounded text-white flex items-center gap-2 text-sm font-medium">
                        <span>+</span> Crear Partner
                    </button>
                    <button onClick={fetchPartners} className="px-4 py-2 bg-slate-700 hover:bg-slate-600 rounded text-white flex items-center gap-2 text-sm">
                        <span>↻</span> Actualizar
                    </button>
                </div>
            </div>

            {loading ? (
                <div className="text-center py-10 text-slate-400">Cargando partners...</div>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm text-slate-300">
                        <thead className="bg-slate-900 text-slate-400">
                            <tr>
                                <th className="px-4 py-3">Empresa / Nombre</th>
                                <th className="px-4 py-3">Email Pago</th>
                                <th className="px-4 py-3">Slug / Link</th>
                                <th className="px-4 py-3 text-center">Tipo (Rol)</th>
                                <th className="px-4 py-3 text-center">Estado</th>
                                <th className="px-4 py-3">Fecha Alta</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-700">
                            {partners.length === 0 ? (
                                <tr><td colSpan="6" className="text-center py-8 text-slate-500">No hay partners registrados.</td></tr>
                            ) : partners.map(p => (
                                <tr key={p.id} className="hover:bg-slate-750">
                                    <td className="px-4 py-3 font-medium text-white">{p.company_name}</td>
                                    <td className="px-4 py-3 text-xs">{p.payout_email}</td>
                                    <td className="px-4 py-3 text-xs font-mono text-amber-400">{p.referral_slug}</td>
                                    <td className="px-4 py-3 text-center">
                                        <select 
                                            value={p.type} 
                                            onChange={(e) => handleAction(p.id, 'set_type', e.target.value)}
                                            disabled={actionLoading === p.id}
                                            className="bg-slate-900 border border-slate-600 rounded px-2 py-1 text-xs text-white outline-none"
                                        >
                                            <option value="affiliate">Afiliado Normal</option>
                                            <option value="agency">Agencia</option>
                                            <option value="reseller">Reseller (Marca Blanca)</option>
                                        </select>
                                    </td>
                                    <td className="px-4 py-3 text-center">
                                        <select 
                                            value={p.status} 
                                            onChange={(e) => handleAction(p.id, 'set_status', e.target.value)}
                                            disabled={actionLoading === p.id}
                                            className={`bg-slate-900 border border-slate-600 rounded px-2 py-1 text-xs outline-none ${p.status === 'approved' ? 'text-emerald-400' : p.status === 'pending_approval' ? 'text-amber-400' : 'text-rose-400'}`}
                                        >
                                            <option value="pending_approval">Pendiente</option>
                                            <option value="approved">Aprobado</option>
                                            <option value="rejected">Rechazado</option>
                                            <option value="suspended">Suspendido</option>
                                        </select>
                                    </td>
                                    <td className="px-4 py-3 text-xs">{new Date(p.created_at).toLocaleDateString()}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}

            {showCreateModal && (
                <CreatePartnerModal 
                    onClose={() => setShowCreateModal(false)}
                    onSuccess={() => {
                        setShowCreateModal(false);
                        fetchPartners();
                    }}
                    defaultType="agency"
                />
            )}
        </div>
    );
};

export default PartnerManager;
