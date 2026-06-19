import React, { useState, useEffect } from 'react';
import { X, Search, Building, Briefcase } from 'lucide-react';
import api from '../../api';

export default function CreatePartnerModal({ onClose, onSuccess, defaultType = 'reseller' }) {
    const [tenants, setTenants] = useState([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    
    // Form state
    const [selectedUserId, setSelectedUserId] = useState('');
    const [companyName, setCompanyName] = useState('');
    const [type, setType] = useState(defaultType);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState('');

    useEffect(() => {
        const fetchTenants = async () => {
            try {
                const { data } = await api.get('/api/superadmin/tenants');
                setTenants(data.tenants || []);
            } catch (err) {
                console.error('Error fetching tenants:', err);
                setError('Error al cargar la lista de usuarios.');
            } finally {
                setLoading(false);
            }
        };
        fetchTenants();
    }, []);

    const filteredTenants = tenants.filter(t => 
        (t.email && t.email.toLowerCase().includes(search.toLowerCase())) ||
        (t.full_name && t.full_name.toLowerCase().includes(search.toLowerCase()))
    );

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        
        if (!selectedUserId) {
            return setError('Debes seleccionar un usuario.');
        }
        if (!companyName) {
            return setError('El nombre de la empresa es obligatorio.');
        }

        setIsSubmitting(true);
        try {
            await api.post('/api/superadmin/partners/create', {
                user_id: selectedUserId,
                company_name: companyName,
                type: type
            });
            onSuccess();
        } catch (err) {
            setError(err.response?.data?.error || err.message || 'Error al crear el partner');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <div className="bg-slate-900 border border-slate-700 rounded-xl shadow-2xl w-full max-w-lg overflow-hidden flex flex-col max-h-[90vh]">
                <div className="flex items-center justify-between p-5 border-b border-slate-800">
                    <h3 className="text-lg font-bold text-white flex items-center gap-2">
                        <Building className="text-emerald-500" size={20} />
                        Dar de Alta Partner / Agencia
                    </h3>
                    <button onClick={onClose} className="text-slate-400 hover:text-white transition-colors">
                        <X size={20} />
                    </button>
                </div>

                <div className="p-5 overflow-y-auto flex-1">
                    {error && (
                        <div className="mb-4 p-3 bg-rose-500/10 border border-rose-500/20 text-rose-400 text-sm rounded-lg">
                            {error}
                        </div>
                    )}

                    <form id="createPartnerForm" onSubmit={handleSubmit} className="space-y-5">
                        
                        {/* Selector de Usuario */}
                        <div className="space-y-2">
                            <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider">
                                1. Selecciona el Usuario
                            </label>
                            
                            {loading ? (
                                <div className="text-sm text-slate-500 py-2">Cargando usuarios...</div>
                            ) : (
                                <div className="border border-slate-700 rounded-lg bg-slate-800/50 p-2">
                                    <div className="relative mb-2">
                                        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={14} />
                                        <input 
                                            type="text" 
                                            placeholder="Buscar por email o nombre..." 
                                            value={search}
                                            onChange={e => setSearch(e.target.value)}
                                            className="w-full bg-slate-900 border border-slate-700 rounded p-1.5 pl-9 text-sm text-white focus:outline-none focus:border-emerald-500"
                                        />
                                    </div>
                                    <div className="max-h-40 overflow-y-auto space-y-1 pr-1 custom-scrollbar">
                                        {filteredTenants.length === 0 ? (
                                            <div className="text-xs text-slate-500 text-center py-2">No se encontraron usuarios</div>
                                        ) : (
                                            filteredTenants.map(t => (
                                                <div 
                                                    key={t.id}
                                                    onClick={() => setSelectedUserId(t.id)}
                                                    className={`p-2 rounded cursor-pointer text-sm flex items-center justify-between border transition-colors ${
                                                        selectedUserId === t.id 
                                                            ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-400' 
                                                            : 'bg-slate-800 border-transparent text-slate-300 hover:bg-slate-700'
                                                    }`}
                                                >
                                                    <div className="truncate pr-2">
                                                        <div className="font-medium">{t.full_name || t.email.split('@')[0]}</div>
                                                        <div className="text-xs opacity-70 truncate">{t.email}</div>
                                                    </div>
                                                    {selectedUserId === t.id && <div className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />}
                                                </div>
                                            ))
                                        )}
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Datos de la Agencia */}
                        <div className="space-y-4 pt-2 border-t border-slate-800">
                            <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider block">
                                2. Configuración de Marca
                            </label>

                            <div>
                                <label className="block text-sm text-slate-400 mb-1">Nombre de la Agencia/Empresa</label>
                                <input 
                                    type="text" 
                                    required
                                    value={companyName}
                                    onChange={e => setCompanyName(e.target.value)}
                                    placeholder="Ej: Marketing Pro Agency"
                                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2.5 text-white focus:outline-none focus:border-emerald-500"
                                />
                                <p className="text-xs text-slate-500 mt-1">Este nombre generará el link mágico automáticamente.</p>
                            </div>

                            <div>
                                <label className="block text-sm text-slate-400 mb-1">Tipo de Partner</label>
                                <div className="relative">
                                    <Briefcase className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
                                    <select 
                                        value={type}
                                        onChange={e => setType(e.target.value)}
                                        className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-10 pr-3 py-2.5 text-white focus:outline-none focus:border-emerald-500 appearance-none"
                                    >
                                        <option value="reseller">Reseller (Marca Blanca Completa)</option>
                                        <option value="agency">Agencia (Gestiona clientes, sin Marca Blanca)</option>
                                        <option value="affiliate">Afiliado (Solo recibe comisiones por referidos)</option>
                                    </select>
                                </div>
                            </div>
                        </div>

                    </form>
                </div>

                <div className="p-5 border-t border-slate-800 bg-slate-900/50 flex justify-end gap-3 shrink-0">
                    <button 
                        type="button" 
                        onClick={onClose}
                        disabled={isSubmitting}
                        className="px-4 py-2 text-sm font-medium text-slate-300 bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors disabled:opacity-50"
                    >
                        Cancelar
                    </button>
                    <button 
                        type="submit" 
                        form="createPartnerForm"
                        disabled={isSubmitting || !selectedUserId || !companyName}
                        className="px-5 py-2 text-sm font-medium text-white bg-emerald-600 hover:bg-emerald-500 rounded-lg transition-colors disabled:opacity-50 flex items-center gap-2"
                    >
                        {isSubmitting ? (
                            <>
                                <div className="w-4 h-4 border-2 border-white/30 border-t-white rounded-full animate-spin" />
                                Creando...
                            </>
                        ) : 'Dar de Alta'}
                    </button>
                </div>
            </div>
        </div>
    );
}
