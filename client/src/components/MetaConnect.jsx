import React, { useState, useEffect } from 'react';
import { Facebook, Instagram, ShieldCheck, Lock, ExternalLink, RefreshCw, Unplug, CheckCircle, Smartphone } from 'lucide-react';
import api from '../api';

export default function MetaConnect() {
    const [billingData, setBillingData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [metaConnected, setMetaConnected] = useState(false);
    const [metaStatus, setMetaStatus] = useState({ status: 'active', expires_at: null });
    
    // Check URL for callback params
    useEffect(() => {
        const urlParams = new URLSearchParams(window.location.search);
        if (urlParams.get('meta_connected') === 'true') {
            setMetaConnected(true);
            window.history.replaceState({}, document.title, window.location.pathname);
        }
        loadStatus();
    }, []);

    const loadStatus = async () => {
        try {
            const { data } = await api.get('/api/billing/status');
            setBillingData(data);
            // Si el backend reporta meta_connected en el user (si expusimos el flag)
            // o si queremos chequear si tiene cuenta:
            // Por simplicidad en este MVP usaremos el flag del usuario si existe, 
            // sino confiaremos en el state.
            if (data.meta_status) {
                setMetaStatus({
                    status: data.meta_status.status || 'active',
                    expires_at: data.meta_status.token_expires_at
                });
            }
        } catch (err) {
            console.error('Error cargando billing en MetaConnect', err);
        } finally {
            setLoading(false);
        }
    };

    const handleConnectOAuth = async () => {
        try {
            const { data } = await api.get('/meta/auth/url');
            if (data.url) {
                window.location.href = data.url;
            }
        } catch (err) {
            alert('Error iniciando conexión con Meta.');
        }
    };

    const handleDisconnect = async () => {
        if (!window.confirm('¿Seguro que deseas desconectar Meta? Tus bots dejarán de funcionar en Cloud API.')) return;
        try {
            await api.delete('/meta/auth/disconnect');
            setMetaConnected(false);
            window.location.reload();
        } catch (err) {
            alert('Error desconectando Meta.');
        }
    };

    if (loading) return <div className="p-8 text-center text-slate-400">Cargando módulos empresariales...</div>;

    const isEnterprise = billingData?.plan?.toLowerCase() === 'enterprise' || billingData?.plan?.toLowerCase() === 'superadmin';

    // Paso 1: No tiene plan Enterprise
    if (!isEnterprise) {
        return (
            <div className="max-w-4xl mx-auto p-6">
                <div className="bg-slate-900 border border-slate-700 rounded-2xl p-8 text-center relative overflow-hidden flex flex-col items-center">
                    <div className="absolute top-0 right-0 p-8 opacity-5">
                        <ShieldCheck size={150} />
                    </div>
                    
                    <div className="w-16 h-16 bg-slate-800 rounded-full flex items-center justify-center mb-4 z-10 border border-slate-700 shadow-xl">
                        <Lock className="text-slate-400" size={24} />
                    </div>
                    
                    <h3 className="text-xl font-bold text-white mb-2 z-10">Módulo Enterprise Requerido</h3>
                    <p className="text-slate-400 max-w-md mx-auto mb-8 z-10">
                        La conexión oficial a WhatsApp Cloud API y el soporte para Instagram Direct están reservados para clientes Enterprise.
                    </p>

                    <button 
                        className="bg-indigo-600 hover:bg-indigo-500 text-white font-bold py-3 px-8 rounded-xl z-10 transition-all flex items-center gap-2"
                        onClick={() => alert("Contacta a soporte para actualizar a plan Enterprise personalizado.")}
                    >
                        <ShieldCheck size={18} /> Contactar Ventas
                    </button>
                </div>
            </div>
        );
    }

    // Pasos 3 a 5: Ya pasó por OAuth
    if (metaConnected) {
        const daysRemaining = metaStatus.expires_at 
            ? Math.ceil((new Date(metaStatus.expires_at) - new Date()) / (1000 * 60 * 60 * 24))
            : 59;

        return (
            <div className="max-w-4xl mx-auto p-6">
                <h2 className="text-2xl font-black text-white mb-6 flex items-center gap-2">
                    <Facebook className="text-blue-500" />
                    Meta Business Center
                </h2>

                {metaStatus.status === 'needs_reauth' && (
                    <div className="bg-yellow-500/20 border border-yellow-500/50 p-4 rounded-xl mb-6 flex flex-col sm:flex-row items-center justify-between gap-4">
                        <div className="flex items-start gap-3">
                            <AlertTriangle className="text-yellow-500 mt-1 flex-shrink-0" />
                            <div>
                                <h4 className="font-bold text-yellow-500">Autenticación Requerida</h4>
                                <p className="text-sm text-yellow-400/80">⚠️ Tu conexión con Meta necesita renovarse. Hacé click para reconectar sin perder tu configuración.</p>
                            </div>
                        </div>
                        <button 
                            onClick={handleConnectOAuth}
                            className="bg-yellow-500 hover:bg-yellow-400 text-black font-bold py-2 px-4 rounded-lg whitespace-nowrap"
                        >
                            Reconectar Meta
                        </button>
                    </div>
                )}

                {metaStatus.status !== 'needs_reauth' && daysRemaining <= 7 && (
                    <div className="bg-blue-500/10 border border-blue-500/30 p-4 rounded-xl mb-6 flex items-start gap-3">
                        <RefreshCw className="text-blue-400 mt-1 flex-shrink-0" size={20} />
                        <div>
                            <h4 className="font-bold text-blue-400">Renovación Automática Pendiente</h4>
                            <p className="text-sm text-blue-300/80">Tu conexión se renovará automáticamente en los próximos {daysRemaining} días. No tenés que hacer nada.</p>
                        </div>
                    </div>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    {/* WABA Seleccionado */}
                    <div className="bg-slate-800 border border-emerald-900/50 p-6 rounded-xl relative overflow-hidden">
                        <div className="flex items-center gap-3 mb-4">
                            <div className="p-2 bg-emerald-900/50 rounded-lg">
                                <Smartphone className="text-emerald-400" size={20} />
                            </div>
                            <div>
                                <h3 className="font-bold text-white">WhatsApp Oficial</h3>
                                <p className="text-xs text-emerald-400 font-bold">ACTIVO EN LA NUBE</p>
                            </div>
                        </div>
                        <p className="text-sm text-slate-400 mb-6">
                            Tus mensajes se están ruteando a través de la API oficial de Meta sin riesgo de baneo.
                        </p>
                        <button className="w-full bg-slate-900 hover:bg-slate-700 text-slate-300 font-bold py-2 rounded-lg flex items-center justify-center gap-2 transition-colors border border-slate-700">
                            Cambiar Número
                        </button>
                    </div>

                    {/* Instagram DM */}
                    <div className="bg-slate-800 border border-pink-900/50 p-6 rounded-xl">
                        <div className="flex items-center gap-3 mb-4">
                            <div className="p-2 bg-pink-900/50 rounded-lg">
                                <Instagram className="text-pink-400" size={20} />
                            </div>
                            <div>
                                <h3 className="font-bold text-white">Instagram Direct</h3>
                                <p className="text-xs text-pink-400 font-bold">ACTIVO</p>
                            </div>
                        </div>
                        <p className="text-sm text-slate-400 mb-6">
                            El bot responderá a los DMs de Instagram automáticamente respetando la ventana de 24hs.
                        </p>
                        <button className="w-full bg-slate-900 hover:bg-slate-700 text-slate-300 font-bold py-2 rounded-lg flex items-center justify-center gap-2 transition-colors border border-slate-700">
                            Gestionar Cuenta
                        </button>
                    </div>
                </div>

                <div className="mt-8 bg-slate-900 border border-slate-700 p-6 rounded-xl flex items-center justify-between">
                    <div>
                        <h4 className="font-bold text-white mb-1">Estado del Token WABA</h4>
                        <p className="text-xs text-slate-400">Válido por los próximos {daysRemaining} días.</p>
                    </div>
                    <div className="flex gap-3">
                        <button className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-lg font-bold text-sm flex items-center gap-2 border border-slate-600 transition-colors">
                            <RefreshCw size={16} /> Renovar
                        </button>
                        <button onClick={handleDisconnect} className="px-4 py-2 bg-red-900/30 hover:bg-red-900/50 text-red-400 rounded-lg font-bold text-sm flex items-center gap-2 border border-red-900 transition-colors">
                            <Unplug size={16} /> Desconectar Meta
                        </button>
                    </div>
                </div>
            </div>
        );
    }

    // Paso 2: Plan Enterprise listo para conectar
    return (
        <div className="max-w-4xl mx-auto p-6">
            <h2 className="text-2xl font-black text-white mb-6">Conectar Meta Cloud API</h2>
            
            <div className="bg-slate-800 border border-blue-900/50 rounded-2xl p-8 flex flex-col md:flex-row items-center gap-8">
                <div className="flex-1 space-y-4">
                    <h3 className="text-xl font-bold text-white flex items-center gap-2">
                        <CheckCircle className="text-emerald-500" /> Beneficios Enterprise
                    </h3>
                    <ul className="space-y-3 text-slate-300 text-sm">
                        <li className="flex items-start gap-2">
                            <div className="mt-1 w-1.5 h-1.5 rounded-full bg-blue-500 flex-shrink-0"></div>
                            <p><strong>Cero baneos:</strong> API oficial avalada por Meta.</p>
                        </li>
                        <li className="flex items-start gap-2">
                            <div className="mt-1 w-1.5 h-1.5 rounded-full bg-blue-500 flex-shrink-0"></div>
                            <p><strong>Instagram DMs:</strong> Unifica WhatsApp e Instagram en el mismo cerebro de IA.</p>
                        </li>
                        <li className="flex items-start gap-2">
                            <div className="mt-1 w-1.5 h-1.5 rounded-full bg-blue-500 flex-shrink-0"></div>
                            <p><strong>Plantillas Masivas:</strong> Envío de campañas proactivas aprobadas.</p>
                        </li>
                    </ul>
                </div>

                <div className="w-full md:w-auto flex flex-col items-center p-6 bg-slate-900 rounded-xl border border-slate-700">
                    <Facebook size={48} className="text-blue-500 mb-4" />
                    <button 
                        onClick={handleConnectOAuth}
                        className="bg-blue-600 hover:bg-blue-500 text-white font-bold py-3 px-8 rounded-xl shadow-lg transition-all flex items-center gap-2 whitespace-nowrap"
                    >
                        Conectar con Facebook
                    </button>
                    <p className="text-xs text-slate-500 mt-4 text-center max-w-[200px]">
                        Serás redirigido a Facebook para otorgar permisos a ALEX IO.
                    </p>
                </div>
            </div>
        </div>
    );
}
