import React, { useState, useEffect } from 'react';
import { Plus, Trash2, X, Users, Mail, Clock, CheckCircle2 } from 'lucide-react';
import apiClient from '../api/apiClient';

const STATUS_BADGE = {
    pending: { label: 'Invitación pendiente', className: 'bg-amber-50 text-amber-700 border-amber-200' },
    active:  { label: 'Activo',               className: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    revoked: { label: 'Revocado',             className: 'bg-slate-100 text-slate-500 border-slate-200' },
};

export default function TeamTab() {
    const [members, setMembers] = useState([]);
    const [loading, setLoading] = useState(true);
    const [showInviteForm, setShowInviteForm] = useState(false);
    const [inviteEmail, setInviteEmail] = useState('');
    const [inviting, setInviting] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        fetchMembers();
    }, []);

    const fetchMembers = async () => {
        setLoading(true);
        try {
            const { data } = await apiClient.get('/api/saas/team');
            setMembers(data.members || []);
        } catch (err) {
            console.error('Failed to fetch team members:', err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleInvite = async (e) => {
        e.preventDefault();
        setError('');
        setInviting(true);
        try {
            await apiClient.post('/api/saas/team/invite', { email: inviteEmail });
            setInviteEmail('');
            setShowInviteForm(false);
            fetchMembers();
        } catch (err) {
            setError(err.response?.data?.error || err.message || 'Error al invitar.');
        } finally {
            setInviting(false);
        }
    };

    const handleRevoke = async (id) => {
        if (!window.confirm('¿Revocar el acceso de esta persona? Va a dejar de poder ingresar al dashboard.')) return;
        try {
            await apiClient.delete(`/api/saas/team/${id}`);
            fetchMembers();
        } catch (err) {
            alert('Error al revocar: ' + (err.response?.data?.error || err.message));
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center p-12 text-slate-400">
                <div className="w-6 h-6 border-2 border-slate-200 border-t-[#F97316] rounded-full animate-spin mr-3" />
                Cargando equipo...
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                <div>
                    <h3 className="text-xl font-bold text-[#0F172A] flex items-center gap-2">
                        <Users className="text-[#F97316]" />
                        Equipo
                    </h3>
                    <p className="text-slate-500 text-sm mt-1">Invitá a otras personas a operar este negocio (Live Chat, CRM, Agenda, Campañas) sin compartir tu contraseña. No van a poder ver Facturación ni invitar a nadie más.</p>
                </div>
                {!showInviteForm && (
                    <button
                        onClick={() => setShowInviteForm(true)}
                        className="px-4 py-2.5 bg-[#F97316] hover:bg-orange-600 text-white rounded-xl flex items-center gap-2 font-semibold transition-all shrink-0"
                    >
                        <Plus size={16} /> Invitar
                    </button>
                )}
            </div>

            {showInviteForm && (
                <form onSubmit={handleInvite} className="bg-white border border-slate-200 shadow-sm p-6 rounded-3xl space-y-4">
                    <div className="flex justify-between items-center">
                        <h4 className="font-bold text-[#0F172A]">Invitar a alguien al equipo</h4>
                        <button type="button" onClick={() => { setShowInviteForm(false); setError(''); }} aria-label="Cerrar formulario de invitación" className="text-slate-400 hover:text-[#0F172A]"><X size={18} /></button>
                    </div>
                    <div>
                        <label className="text-xs font-semibold text-slate-500 block mb-2">Email</label>
                        <input
                            type="email"
                            required
                            value={inviteEmail}
                            onChange={e => setInviteEmail(e.target.value)}
                            placeholder="empleado@ejemplo.com"
                            className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                        />
                    </div>
                    {error && <p className="text-sm text-red-600">{error}</p>}
                    <button type="submit" disabled={inviting} className="px-5 py-3 bg-[#F97316] hover:bg-orange-600 text-white rounded-xl font-semibold transition-colors disabled:opacity-50">
                        {inviting ? 'Enviando...' : 'Enviar invitación'}
                    </button>
                </form>
            )}

            <div className="space-y-3">
                {members.map(m => {
                    const badge = STATUS_BADGE[m.status] || STATUS_BADGE.pending;
                    return (
                        <div key={m.id} className="bg-white border border-slate-200 shadow-sm p-5 rounded-2xl flex items-center justify-between">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-500 flex items-center justify-center">
                                    <Mail size={16} />
                                </div>
                                <div>
                                    <p className="text-sm font-bold text-[#0F172A]">{m.email}</p>
                                    <div className="flex items-center gap-1.5 text-xs text-slate-400 mt-0.5">
                                        <Clock size={12} />
                                        {m.status === 'active' && m.accepted_at
                                            ? `Se unió el ${new Date(m.accepted_at).toLocaleDateString()}`
                                            : `Invitado el ${new Date(m.invited_at).toLocaleDateString()}`}
                                    </div>
                                </div>
                            </div>
                            <div className="flex items-center gap-3">
                                <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full border text-xs font-semibold ${badge.className}`}>
                                    {m.status === 'active' && <CheckCircle2 size={12} />}
                                    {badge.label}
                                </span>
                                {m.status !== 'revoked' && (
                                    <button
                                        onClick={() => handleRevoke(m.id)}
                                        className="p-2 hover:bg-red-50 rounded-lg text-slate-400 hover:text-red-600 transition-colors"
                                        title="Revocar acceso"
                                    >
                                        <Trash2 size={16} />
                                    </button>
                                )}
                            </div>
                        </div>
                    );
                })}
                {members.length === 0 && (
                    <div className="text-center py-12 text-slate-400 italic bg-white rounded-2xl border border-slate-200">
                        Todavía no invitaste a nadie a tu equipo.
                    </div>
                )}
            </div>
        </div>
    );
}
