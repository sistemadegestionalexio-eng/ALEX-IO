import React, { useState } from 'react';
import { X, Building, Briefcase, Mail, Key, Globe } from 'lucide-react';
import api from '../../api';

export default function CreatePartnerModal({ onClose, onSuccess, defaultType = 'reseller' }) {
    // Form state
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [companyName, setCompanyName] = useState('');
    const [website, setWebsite] = useState('');
    const [type, setType] = useState(defaultType);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [error, setError] = useState('');

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');
        
        if (!email || !password) {
            return setError('El email y contraseña son obligatorios.');
        }
        if (!companyName) {
            return setError('El nombre de la empresa es obligatorio.');
        }
        if (type === 'reseller' && !website) {
            return setError('El sitio web es obligatorio para Marca Blanca.');
        }

        setIsSubmitting(true);
        try {
            await api.post('/api/superadmin/partners/create-full', {
                email,
                password,
                company_name: companyName,
                website: type === 'reseller' ? website : null,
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
                    <button onClick={onClose} aria-label="Cerrar" className="text-slate-400 hover:text-white transition-colors">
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
                        
                        {/* Datos del Usuario */}
                        <div className="space-y-4">
                            <label className="text-xs font-semibold text-slate-300 uppercase tracking-wider block">
                                1. Credenciales de Acceso
                            </label>

                            <div>
                                <label className="block text-sm text-slate-400 mb-1">Email del Partner</label>
                                <div className="relative">
                                    <Mail className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
                                    <input 
                                        type="email" 
                                        required
                                        value={email}
                                        onChange={e => setEmail(e.target.value)}
                                        placeholder="Ej: partner@agencia.com"
                                        className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-10 pr-3 py-2.5 text-white focus:outline-none focus:border-emerald-500"
                                    />
                                </div>
                            </div>

                            <div>
                                <label className="block text-sm text-slate-400 mb-1">Contraseña Temporal</label>
                                <div className="relative">
                                    <Key className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
                                    <input 
                                        type="password" 
                                        required
                                        value={password}
                                        onChange={e => setPassword(e.target.value)}
                                        placeholder="Ej: Temp1234!"
                                        className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-10 pr-3 py-2.5 text-white focus:outline-none focus:border-emerald-500"
                                    />
                                </div>
                            </div>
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
                                <p className="text-xs text-slate-500 mt-1.5">
                                    Nota: Elegí la opción <strong>Reseller</strong> si la agencia va a revender con su propio logo y colores. La opción <strong>Agencia</strong> es solo para gestión de clientes sin personalización visual.
                                </p>
                            </div>

                            {type === 'reseller' && (
                                <div>
                                    <label className="block text-sm text-slate-400 mb-1">Sitio Web (Dominio Personalizado)</label>
                                    <div className="relative">
                                        <Globe className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
                                        <input 
                                            type="text" 
                                            required
                                            value={website}
                                            onChange={e => setWebsite(e.target.value)}
                                            placeholder="Ej: tu-agencia.com"
                                            className="w-full bg-slate-900 border border-slate-700 rounded-lg pl-10 pr-3 py-2.5 text-white focus:outline-none focus:border-emerald-500"
                                        />
                                    </div>
                                    <p className="text-xs text-slate-500 mt-1">Se usará para el panel de Marca Blanca.</p>
                                </div>
                            )}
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
                        disabled={isSubmitting || !email || !password || !companyName || (type === 'reseller' && !website)}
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
