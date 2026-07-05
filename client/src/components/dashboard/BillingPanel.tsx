import React, { useState, useEffect } from 'react';
import { CreditCard, Zap, CheckCircle, AlertTriangle, MessageSquare, Loader2 } from 'lucide-react';
import api from '../../api';

export default function BillingPanel() {
    const [billingData, setBillingData] = useState(null);
    const [loading, setLoading] = useState(true);
    const [provider, setProvider] = useState('astropay'); // 'astropay', 'mercadopago', 'paypal', 'binance'
    const [actionLoading, setActionLoading] = useState(false);

    useEffect(() => {
        loadBilling();
    }, []);

    const loadBilling = async () => {
        try {
            const { data } = await api.get('/api/billing/status');
            setBillingData(data);
        } catch (err) {
            console.error('Error cargando billing', err);
        } finally {
            setLoading(false);
        }
    };

    const handleCheckout = async (planType) => {
        setActionLoading(true);
        try {
            const endpoint = planType === 'credits' ? '/billing/buy-credits' : '/billing/create-checkout-session';
            const payload = planType === 'credits' 
                ? { credits: 1000, provider } 
                : { plan: planType, provider };
            
            const { data } = await api.post(endpoint, payload);
            if (data.url) {
                window.location.href = data.url;
            }
        } catch (err) {
            alert('Error iniciando el pago. Intenta nuevamente.');
        } finally {
            setActionLoading(false);
        }
    };

    if (loading) return <div className="flex justify-center p-12"><Loader2 className="animate-spin text-amber-500" /></div>;
    if (!billingData) return <div className="text-red-400 p-4">Error al cargar datos de facturación.</div>;

    const { plan, message_limit, campaign_credits, webchat_enabled, subscription, recent_payments } = billingData;
    const isPro = plan?.toLowerCase() === 'pro' || plan?.toLowerCase() === 'enterprise';

    return (
        <div className="space-y-8 max-w-5xl mx-auto p-6">
            <h2 className="text-2xl font-black text-white">Facturación y Créditos</h2>

            {/* Configuración de Pago Global */}
            <div className="bg-slate-800 p-4 rounded-xl border border-slate-700 flex items-center justify-between">
                <div>
                    <h3 className="font-bold text-white">Método de Pago Preferido</h3>
                    <p className="text-sm text-slate-400">Selecciona con qué pasarela procesar tus pagos.</p>
                </div>
                <div className="flex bg-slate-900 rounded-lg p-1 border border-slate-700">
                    <button 
                        onClick={() => setProvider('astropay')} 
                        className={`px-4 py-2 text-sm font-bold rounded-md transition-colors ${provider === 'astropay' ? 'bg-red-600 text-white' : 'text-slate-400 hover:text-white'}`}
                    >
                        AstroPay
                    </button>
                    <button 
                        onClick={() => setProvider('binance')} 
                        className={`px-4 py-2 text-sm font-bold rounded-md transition-colors ${provider === 'binance' ? 'bg-yellow-500 text-white' : 'text-slate-400 hover:text-white'}`}
                    >
                        Binance Pay
                    </button>
                    <button 
                        onClick={() => setProvider('paypal')} 
                        className={`px-4 py-2 text-sm font-bold rounded-md transition-colors ${provider === 'paypal' ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'}`}
                    >
                        PayPal
                    </button>
                    <button 
                        onClick={() => setProvider('mercadopago')} 
                        className={`px-4 py-2 text-sm font-bold rounded-md transition-colors ${provider === 'mercadopago' ? 'bg-sky-500 text-white' : 'text-slate-400 hover:text-white'}`}
                    >
                        MercadoPago
                    </button>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                
                {/* 1. Plan Principal */}
                <div className="bg-slate-900 border border-slate-700 rounded-2xl p-6 shadow-xl flex flex-col">
                    <div className="flex items-center gap-2 mb-2">
                        <Zap className="text-amber-400" size={20} />
                        <h3 className="text-sm font-bold text-slate-400 uppercase tracking-widest">Plan Actual</h3>
                    </div>
                    <div className="text-3xl font-black text-white capitalize mb-4">{plan}</div>
                    
                    <div className="space-y-4 mb-6 flex-1">
                        <div>
                            <div className="flex justify-between text-xs text-slate-400 mb-1">
                                <span>Mensajes Base (Límite)</span>
                                <span>{(message_limit ?? 0).toLocaleString()}</span>
                            </div>
                            <div className="h-2 w-full bg-slate-800 rounded-full overflow-hidden">
                                <div className="h-full bg-amber-500 w-1/3"></div> {/* Placeholder usage */}
                            </div>
                        </div>
                        {subscription && subscription.status === 'active' && (
                            <div className="text-xs text-emerald-400 flex items-center gap-1">
                                <CheckCircle size={12} /> Renueva el {new Date(subscription.current_period_end).toLocaleDateString()}
                            </div>
                        )}
                        {subscription && subscription.status === 'past_due' && (
                            <div className="text-xs text-red-400 flex items-center gap-1">
                                <AlertTriangle size={12} /> Pago pendiente (Aviso)
                            </div>
                        )}
                    </div>

                    {!isPro && (
                        <button 
                            disabled={actionLoading}
                            onClick={() => handleCheckout('pro')}
                            className="w-full py-3 bg-gradient-to-r from-violet-600 to-indigo-600 hover:from-violet-500 hover:to-indigo-500 text-white rounded-xl font-bold tracking-wide transition-all shadow-lg"
                        >
                            {actionLoading ? 'Procesando...' : 'Mejorar a PRO ($147/mes)'}
                        </button>
                    )}
                </div>

                {/* 2. Créditos de Campaña */}
                <div className="bg-slate-900 border border-emerald-900/50 rounded-2xl p-6 shadow-xl flex flex-col relative overflow-hidden">
                    <div className="absolute top-0 right-0 p-4 opacity-10">
                        <MessageSquare size={100} />
                    </div>
                    <div className="relative z-10 flex flex-col h-full">
                        <div className="flex items-center gap-2 mb-2">
                            <h3 className="text-sm font-bold text-emerald-500 uppercase tracking-widest">Créditos de Campaña</h3>
                        </div>
                        <div className="text-4xl font-black text-white mb-2">{(campaign_credits ?? 0).toLocaleString()}</div>
                        <p className="text-xs text-slate-400 mb-6 flex-1">
                            Saldo disponible para envíos masivos. No vencen nunca.
                        </p>
                        
                        <button 
                            disabled={actionLoading}
                            onClick={() => handleCheckout('credits')}
                            className="w-full py-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold tracking-wide transition-all shadow-lg"
                        >
                            {actionLoading ? 'Procesando...' : 'Comprar 1,000 Créditos ($49)'}
                        </button>
                    </div>
                </div>

                {/* 3. Add-on WebChat B2B */}
                <div className="bg-slate-900 border border-sky-900/50 rounded-2xl p-6 shadow-xl flex flex-col">
                    <div className="flex items-center gap-2 mb-2">
                        <h3 className="text-sm font-bold text-sky-400 uppercase tracking-widest">Módulo WebChat</h3>
                    </div>
                    <div className="mb-4">
                        {webchat_enabled ? (
                            <span className="px-3 py-1 bg-sky-900/50 text-sky-400 rounded-full text-xs font-bold border border-sky-800">ACTIVO</span>
                        ) : (
                            <span className="px-3 py-1 bg-slate-800 text-slate-500 rounded-full text-xs font-bold border border-slate-700">INACTIVO</span>
                        )}
                    </div>
                    <p className="text-xs text-slate-400 mb-6 flex-1">
                        Integra nuestro bot inteligente directamente en tu sitio web.
                    </p>
                    
                    {!webchat_enabled ? (
                        <button 
                            disabled={actionLoading}
                            onClick={() => handleCheckout('webchat_addon')}
                            className="w-full py-3 bg-sky-600 hover:bg-sky-500 text-white rounded-xl font-bold tracking-wide transition-all shadow-lg"
                        >
                            {actionLoading ? 'Procesando...' : 'Activar WebChat ($49/mes)'}
                        </button>
                    ) : (
                        <div className="text-center text-xs text-sky-400 p-3 bg-sky-900/20 rounded-xl border border-sky-800/50">
                            Módulo contratado correctamente.
                        </div>
                    )}
                </div>

            </div>

            {/* Historial de Pagos */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden mt-8">
                <div className="p-4 bg-slate-800/50 border-b border-slate-800">
                    <h3 className="font-bold text-white text-sm">Últimos Pagos</h3>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm text-slate-400">
                        <thead className="bg-slate-800/30 text-slate-500">
                            <tr>
                                <th className="px-4 py-3">Fecha</th>
                                <th className="px-4 py-3">Tipo</th>
                                <th className="px-4 py-3">Monto</th>
                                <th className="px-4 py-3">Método</th>
                                <th className="px-4 py-3">Estado</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/50">
                            {recent_payments.map(p => (
                                <tr key={p.id}>
                                    <td className="px-4 py-3 text-white">{new Date(p.created_at).toLocaleDateString()}</td>
                                    <td className="px-4 py-3 font-medium text-slate-300">
                                        {p.type === 'subscription' ? `Suscripción (${p.plan_activated})` : 
                                         p.type === 'campaign_credits' ? `Créditos (+${p.credits_added})` : 
                                         'WebChat Add-on'}
                                    </td>
                                    <td className="px-4 py-3 text-emerald-400 font-bold">${p.amount_usd}</td>
                                    <td className="px-4 py-3 capitalize">{p.provider}</td>
                                    <td className="px-4 py-3">
                                        <span className={`px-2 py-1 rounded text-xs ${p.status === 'completed' ? 'bg-emerald-900/50 text-emerald-400' : 'bg-slate-800 text-slate-500'}`}>
                                            {p.status}
                                        </span>
                                    </td>
                                </tr>
                            ))}
                            {recent_payments.length === 0 && (
                                <tr>
                                    <td colSpan="5" className="px-4 py-8 text-center text-slate-600">No hay pagos registrados.</td>
                                </tr>
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
