/**
 * PaymentConfig.jsx
 * Sección de configuración de pagos en el SuperAdmin Dashboard
 * Uso: <PaymentConfig />
 */
import { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import {
    CreditCard, Globe, Bitcoin, CheckCircle, XCircle,
    Eye, EyeOff, Save, RefreshCw, Loader2, AlertTriangle,
    DollarSign, Building2, Zap
} from 'lucide-react';

const apiFetch = async (path, opts = {}) => {
    const token = localStorage.getItem('alex_io_token') || localStorage.getItem('auth_token');
    const res = await fetch(path, {
        ...opts,
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
            ...(opts.headers || {})
        }
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
};

const ProviderCard = ({ name, icon: Icon, color, enabled, mode, children }) => (
    <div className={`border rounded-2xl overflow-hidden ${enabled ? 'border-slate-700 bg-slate-900/60' : 'border-slate-800 bg-slate-900/30 opacity-60'}`}>
        <div className="flex items-center gap-3 px-5 py-4 border-b border-slate-800">
            <div className={`w-8 h-8 rounded-lg flex items-center justify-center ${color}`}>
                <Icon size={16} className="text-white" />
            </div>
            <div className="flex-1">
                <span className="text-sm font-bold text-white">{name}</span>
                {mode && <span className="ml-2 text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-400 border border-amber-500/30">{mode}</span>}
            </div>
            <div className={`flex items-center gap-1.5 text-[11px] font-bold ${enabled ? 'text-emerald-400' : 'text-slate-600'}`}>
                {enabled ? <CheckCircle size={13} /> : <XCircle size={13} />}
                {enabled ? 'ACTIVO' : 'INACTIVO'}
            </div>
        </div>
        <div className="px-5 py-4 space-y-3">{children}</div>
    </div>
);

const EnvField = ({ label, envKey, value, onChange, placeholder, secret = true }) => {
    const [show, setShow] = useState(false);
    return (
        <div className="space-y-1">
            <label className="text-[10px] font-bold uppercase tracking-widest text-slate-500">{label}</label>
            <div className="relative">
                <input
                    type={secret && !show ? 'password' : 'text'}
                    value={value}
                    onChange={e => onChange(envKey, e.target.value)}
                    placeholder={placeholder}
                    className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 font-mono placeholder-slate-700 focus:outline-none focus:border-slate-500 pr-8"
                />
                {secret && (
                    <button
                        type="button"
                        onClick={() => setShow(s => !s)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-400"
                    >
                        {show ? <EyeOff size={13} /> : <Eye size={13} />}
                    </button>
                )}
            </div>
        </div>
    );
};

const PLAN_DEFAULTS = {
    starter: { label: 'Starter', price_usd: 29, price_ars: 29000, max_messages: 5000, max_bots: 1 },
    pro:     { label: 'Pro',     price_usd: 49, price_ars: 49000, max_messages: 20000, max_bots: 5 },
    enterprise: { label: 'Enterprise', price_usd: 99, price_ars: 99000, max_messages: 999999, max_bots: 99 },
};

export default function PaymentConfig() {
    const [providers, setProviders] = useState(null);
    const [plans, setPlans] = useState(PLAN_DEFAULTS);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState(null);

    // Env vars state (only shown, not editable via API — must be set in Render)
    const [envVars, setEnvVars] = useState({
        ASTROPAY_CLIENT_ID: '',
        ASTROPAY_CLIENT_SECRET: '',
        BINANCE_API_KEY: '',
        BINANCE_API_SECRET: '',
        MERCADOPAGO_ACCESS_TOKEN: '',
        MERCADOPAGO_WEBHOOK_SECRET: '',
        PAYPAL_CLIENT_ID: '',
        PAYPAL_CLIENT_SECRET: '',
        PAYPAL_MODE: 'sandbox',
    });

    useEffect(() => {
        const load = async () => {
            setLoading(true);
            try {
                const data = await apiFetch('/api/payments/plans');
                setProviders(data.providers);
                if (data.plans) setPlans(data.plans);
            } catch (e) {
                setError(e.message);
            } finally {
                setLoading(false);
            }
        };
        load();
    }, []);

    const handleEnvChange = (key, val) => setEnvVars(prev => ({ ...prev, [key]: val }));

    const handleSavePlans = async () => {
        setSaving(true);
        try {
            await apiFetch('/api/superadmin/update-plans', {
                method: 'POST',
                body: JSON.stringify({ plans })
            });
            setSaved(true);
            setTimeout(() => setSaved(false), 3000);
        } catch (e) {
            setError('Para cambiar precios, actualiza las variables en Render y en Stripe Dashboard.');
        } finally {
            setSaving(false);
        }
    };

    if (loading) return (
        <div className="flex items-center justify-center py-20">
            <Loader2 size={28} className="animate-spin text-slate-600" />
        </div>
    );

    return (
        <div className="space-y-8">
            {/* Header */}
            <div className="flex items-center justify-between">
                <div>
                    <h2 className="text-lg font-black text-white tracking-tight">Configuración de Pagos</h2>
                    <p className="text-xs text-slate-500 mt-1">Estado de los proveedores y variables de entorno</p>
                </div>
            </div>

            {error && (
                <div className="bg-amber-900/20 border border-amber-700/40 rounded-xl px-4 py-3 text-amber-400 text-xs flex items-center gap-2">
                    <AlertTriangle size={14} /> {error}
                </div>
            )}

            {/* Provider Status */}
            <div className="grid grid-cols-1 gap-4">

                {/* AstroPay */}
                <ProviderCard
                    name="AstroPay"
                    icon={CreditCard}
                    color="bg-red-600"
                    enabled={providers?.astropay}
                >
                    <p className="text-[11px] text-slate-500">Billetera virtual y tarjetas. Muy popular para pagos alternativos en todo el mundo.</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <EnvField label="ASTROPAY_CLIENT_ID" envKey="ASTROPAY_CLIENT_ID" value={envVars.ASTROPAY_CLIENT_ID} onChange={handleEnvChange} placeholder="Client ID..." secret={false} />
                        <EnvField label="ASTROPAY_CLIENT_SECRET" envKey="ASTROPAY_CLIENT_SECRET" value={envVars.ASTROPAY_CLIENT_SECRET} onChange={handleEnvChange} placeholder="Client Secret..." />
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-3 text-[11px] text-slate-500 space-y-1">
                        <p>📌 Webhook URL para AstroPay: <code className="text-slate-400">/api/webhooks/astropay/webhook</code></p>
                    </div>
                </ProviderCard>

                {/* Binance Pay */}
                <ProviderCard
                    name="Binance Pay"
                    icon={Bitcoin}
                    color="bg-yellow-500"
                    enabled={providers?.binance}
                >
                    <p className="text-[11px] text-slate-500">Pagos instantáneos y sin comisiones con criptomonedas usando Binance.</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <EnvField label="BINANCE_API_KEY" envKey="BINANCE_API_KEY" value={envVars.BINANCE_API_KEY} onChange={handleEnvChange} placeholder="API Key..." secret={false} />
                        <EnvField label="BINANCE_API_SECRET" envKey="BINANCE_API_SECRET" value={envVars.BINANCE_API_SECRET} onChange={handleEnvChange} placeholder="API Secret..." />
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-3 text-[11px] text-slate-500">
                        <p>📌 Webhook URL: <code className="text-slate-400">/api/payments/binance/webhook</code></p>
                    </div>
                </ProviderCard>

                {/* MercadoPago */}
                <ProviderCard
                    name="MercadoPago"
                    icon={Globe}
                    color="bg-sky-500"
                    enabled={providers?.mercadopago}
                >
                    <p className="text-[11px] text-slate-500">Pagos en LATAM. Cuotas, transferencias, efectivo (Rapipago, Pago Fácil). Esencial para Argentina, México, Brasil.</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <EnvField label="MERCADOPAGO_ACCESS_TOKEN" envKey="MERCADOPAGO_ACCESS_TOKEN" value={envVars.MERCADOPAGO_ACCESS_TOKEN} onChange={handleEnvChange} placeholder="APP_USR-..." />
                        <EnvField label="MERCADOPAGO_WEBHOOK_SECRET (opcional)" envKey="MERCADOPAGO_WEBHOOK_SECRET" value={envVars.MERCADOPAGO_WEBHOOK_SECRET} onChange={handleEnvChange} placeholder="tu-secret..." />
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-3 text-[11px] text-slate-500">
                        <p>📌 Webhook URL: <code className="text-slate-400">/api/payments/mercadopago/webhook</code></p>
                    </div>
                </ProviderCard>

                {/* PayPal */}
                <ProviderCard
                    name="PayPal"
                    icon={Building2}
                    color="bg-blue-700"
                    enabled={providers?.paypal}
                    mode={providers?.paypal_mode}
                >
                    <p className="text-[11px] text-slate-500">Para clientes fuera de LATAM. Usa modo sandbox para pruebas, live para producción.</p>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <EnvField label="PAYPAL_CLIENT_ID" envKey="PAYPAL_CLIENT_ID" value={envVars.PAYPAL_CLIENT_ID} onChange={handleEnvChange} placeholder="AY..." secret={false} />
                        <EnvField label="PAYPAL_CLIENT_SECRET" envKey="PAYPAL_CLIENT_SECRET" value={envVars.PAYPAL_CLIENT_SECRET} onChange={handleEnvChange} placeholder="..." />
                        <div className="space-y-1">
                            <label className="text-[10px] font-bold uppercase tracking-widest text-slate-500">PAYPAL_MODE</label>
                            <select
                                value={envVars.PAYPAL_MODE}
                                onChange={e => handleEnvChange('PAYPAL_MODE', e.target.value)}
                                className="w-full bg-slate-950 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-300 focus:outline-none"
                            >
                                <option value="sandbox">Sandbox (Pruebas)</option>
                                <option value="live">Live (Producción)</option>
                            </select>
                        </div>
                    </div>
                    <div className="bg-slate-800/50 rounded-lg p-3 text-[11px] text-slate-500">
                        <p>📌 Webhook URL: <code className="text-slate-400">/api/payments/paypal/webhook</code></p>
                    </div>
                </ProviderCard>

                {/* Crypto */}
                <ProviderCard
                    name="Crypto (BTC / USDT / ETH)"
                    icon={Bitcoin}
                    color="bg-orange-600"
                    enabled={true}
                >
                    <p className="text-[11px] text-slate-500">Siempre activo. Configura las direcciones de billetera en <code className="text-slate-400">server/services/cryptoPaymentService.js</code> o via variables de entorno.</p>
                    <div className="bg-slate-800/50 rounded-lg p-3 text-[11px] text-slate-500 space-y-1">
                        <p>• <code className="text-slate-400">CRYPTO_BTC_ADDRESS</code></p>
                        <p>• <code className="text-slate-400">CRYPTO_USDT_ADDRESS</code></p>
                        <p>• <code className="text-slate-400">CRYPTO_ETH_ADDRESS</code></p>
                    </div>
                </ProviderCard>
            </div>

            {/* Plan Pricing Table */}
            <div className="border border-slate-800 rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-800 flex items-center gap-2">
                    <DollarSign size={15} className="text-amber-400" />
                    <span className="text-sm font-bold text-white">Precios por Plan</span>
                    <span className="text-[10px] text-slate-600 ml-2">(referencia — los precios reales se definen en Stripe/MercadoPago)</span>
                </div>
                <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                        <thead>
                            <tr className="border-b border-slate-800">
                                {['Plan', 'USD/mes', 'ARS/mes', 'Mensajes/mes', 'Bots'].map(h => (
                                    <th key={h} className="text-left px-5 py-3 text-[10px] font-bold uppercase tracking-widest text-slate-600">{h}</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {Object.entries(plans).map(([key, plan]) => (
                                <tr key={key} className="border-b border-slate-800/50 hover:bg-slate-800/20">
                                    <td className="px-5 py-3 font-bold text-white">{plan.label || key}</td>
                                    <td className="px-5 py-3 text-emerald-400 font-mono">${plan.price_usd}</td>
                                    <td className="px-5 py-3 text-sky-400 font-mono">${(plan.price_ars ?? 0).toLocaleString()}</td>
                                    <td className="px-5 py-3 text-slate-300 font-mono">{(plan.max_messages ?? 0).toLocaleString()}</td>
                                    <td className="px-5 py-3 text-slate-300 font-mono">{plan.max_bots}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Env vars info box */}
            <div className="bg-slate-900/60 border border-slate-800 rounded-2xl p-5">
                <div className="flex items-center gap-2 mb-3">
                    <Zap size={14} className="text-violet-400" />
                    <span className="text-xs font-bold text-white">Cómo aplicar cambios</span>
                </div>
                <p className="text-[11px] text-slate-500 leading-relaxed">
                    Las claves de API deben configurarse directamente en <strong className="text-slate-400">Render → Environment Variables</strong>.
                    Los campos de arriba son solo referencia visual. Después de guardar en Render, hacer click en
                    <strong className="text-slate-400"> "Save, rebuild and deploy"</strong> para que el servidor tome los nuevos valores.
                </p>
            </div>
        </div>
    );
}
