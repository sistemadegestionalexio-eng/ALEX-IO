import React, { useState, useEffect } from 'react';
import { Layers, CheckCircle, XCircle, Search, Save, AlertCircle } from 'lucide-react';

const API = import.meta.env.VITE_API_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';

export default function WhiteLabelManager() {
    const [partners, setPartners] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [search, setSearch] = useState('');

    useEffect(() => {
        fetchPartners();
    }, []);

    const fetchPartners = async () => {
        setLoading(true);
        try {
            const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
            const res = await fetch(`${API}/api/superadmin/white-label-partners`, {
                headers: { Authorization: `Bearer ${token}` }
            });
            if (!res.ok) throw new Error('Error al cargar partners WL');
            const data = await res.json();
            setPartners(data);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const toggleWhiteLabel = async (id, currentStatus) => {
        if (!window.confirm(`¿Estás seguro de querer ${currentStatus ? 'DESACTIVAR' : 'ACTIVAR'} White Label para este partner?`)) return;
        
        try {
            const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
            const res = await fetch(`${API}/api/superadmin/white-label-partners/${id}`, {
                method: 'PATCH',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`
                },
                body: JSON.stringify({ is_white_label: !currentStatus })
            });
            if (!res.ok) throw new Error('Error al actualizar el estado WL');
            
            setPartners(partners.map(p => p.id === id ? { ...p, is_white_label: !currentStatus } : p));
        } catch (err) {
            alert(err.message);
        }
    };

    const filteredPartners = partners.filter(p => 
        p.user_id.toLowerCase().includes(search.toLowerCase()) ||
        (p.white_label_brand_name && p.white_label_brand_name.toLowerCase().includes(search.toLowerCase()))
    );

    return (
        <div className="space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                    <h2 className="text-xl font-bold text-white flex items-center gap-2">
                        <Layers className="text-emerald-500" />
                        Gestión de Marca Blanca (White Label)
                    </h2>
                    <p className="text-slate-400 text-sm">Habilita a los Partners para que revenda bajo su propia marca.</p>
                </div>
                
                <div className="relative">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={18} />
                    <input 
                        type="text"
                        placeholder="Buscar partner..."
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        className="pl-10 pr-4 py-2 bg-slate-900 border border-slate-700 rounded-lg text-white text-sm focus:outline-none focus:border-emerald-500 w-full md:w-64"
                    />
                </div>
            </div>

            {error && (
                <div className="p-4 bg-red-500/10 border border-red-500/30 rounded-lg flex items-center gap-3 text-red-400">
                    <AlertCircle size={20} />
                    <p>{error}</p>
                </div>
            )}

            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm text-slate-300">
                        <thead className="bg-slate-800/50 text-xs uppercase text-slate-400">
                            <tr>
                                <th className="px-6 py-4 font-medium">Partner ID</th>
                                <th className="px-6 py-4 font-medium">Marca</th>
                                <th className="px-6 py-4 font-medium">Dominio</th>
                                <th className="px-6 py-4 font-medium">Clientes Activos</th>
                                <th className="px-6 py-4 font-medium text-center">Estado WL</th>
                                <th className="px-6 py-4 font-medium text-right">Acciones</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/50">
                            {loading ? (
                                <tr>
                                    <td colSpan="6" className="px-6 py-8 text-center text-slate-500">
                                        <div className="flex items-center justify-center gap-2">
                                            <div className="w-5 h-5 border-2 border-slate-500 border-t-emerald-500 rounded-full animate-spin" />
                                            Cargando partners...
                                        </div>
                                    </td>
                                </tr>
                            ) : filteredPartners.length === 0 ? (
                                <tr>
                                    <td colSpan="6" className="px-6 py-8 text-center text-slate-500">
                                        No se encontraron partners.
                                    </td>
                                </tr>
                            ) : (
                                filteredPartners.map((p) => (
                                    <tr key={p.id} className="hover:bg-slate-800/30 transition-colors">
                                        <td className="px-6 py-4 font-mono text-xs">{p.user_id}</td>
                                        <td className="px-6 py-4">
                                            <div className="flex items-center gap-3">
                                                {p.white_label_logo_url ? (
                                                    <img src={p.white_label_logo_url} alt="logo" className="h-6 w-6 object-contain bg-slate-800 rounded" />
                                                ) : (
                                                    <div className="h-6 w-6 rounded bg-slate-800 flex items-center justify-center text-xs font-bold text-slate-500">?</div>
                                                )}
                                                <div>
                                                    <div className="font-semibold text-white">{p.white_label_brand_name || 'Sin configurar'}</div>
                                                    <div className="flex items-center gap-1 text-xs mt-1">
                                                        <div className="w-3 h-3 rounded-full" style={{ backgroundColor: p.white_label_primary_color }} />
                                                        <div className="w-3 h-3 rounded-full" style={{ backgroundColor: p.white_label_secondary_color }} />
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        <td className="px-6 py-4 text-emerald-400 font-medium">
                                            {p.custom_domain || '—'}
                                        </td>
                                        <td className="px-6 py-4 text-center font-bold text-white">
                                            {p.users?.[0]?.count || 0}
                                        </td>
                                        <td className="px-6 py-4 text-center">
                                            {p.is_white_label ? (
                                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-emerald-500/10 text-emerald-400 border border-emerald-500/20">
                                                    <CheckCircle size={12} /> Habilitado
                                                </span>
                                            ) : (
                                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-slate-500/10 text-slate-400 border border-slate-500/20">
                                                    <XCircle size={12} /> Inactivo
                                                </span>
                                            )}
                                        </td>
                                        <td className="px-6 py-4 text-right">
                                            <button
                                                onClick={() => toggleWhiteLabel(p.id, p.is_white_label)}
                                                className={`px-3 py-1.5 rounded text-xs font-semibold transition-colors ${
                                                    p.is_white_label 
                                                        ? 'bg-red-500/10 text-red-400 hover:bg-red-500/20' 
                                                        : 'bg-emerald-500/10 text-emerald-400 hover:bg-emerald-500/20'
                                                }`}
                                            >
                                                {p.is_white_label ? 'Revocar WL' : 'Activar WL'}
                                            </button>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
