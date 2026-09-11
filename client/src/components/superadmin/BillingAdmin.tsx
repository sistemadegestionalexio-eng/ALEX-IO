import React, { useState, useEffect } from 'react';
import { DollarSign, TrendingUp, AlertCircle, CheckCircle, Clock, RefreshCw, ChevronDown, ChevronUp, CreditCard, Zap } from 'lucide-react';
import api from '../../api';
import { safeLocaleNumber } from '../../utils/format';

// Mayúscula -- ver server/utils/planResolver.js (13 julio 2026): el plan
// real de un tenant siempre se normaliza a mayúscula al leerlo.
const PLAN_COLORS = {
    PRO:        'text-indigo-400 bg-indigo-900/30',
    ENTERPRISE: 'text-amber-400 bg-amber-900/30',
    STARTER:    'text-blue-400 bg-blue-900/30',
    FREE:       'text-slate-400 bg-slate-800'
};

const STATUS_COLORS = {
    active:       'text-emerald-400',
    grace_period: 'text-amber-400',
    expired:      'text-red-400',
    cancelled:    'text-slate-400',
    suspended:    'text-red-500'
};

const STATUS_ICONS = {
    active:       <CheckCircle size={14} />,
    grace_period: <Clock size={14} />,
    expired:      <AlertCircle size={14} />,
    cancelled:    <AlertCircle size={14} />,
    suspended:    <AlertCircle size={14} />
};

export default function BillingAdmin() {
    const [data,       setData]       = useState<any>(null);
    const [loading,    setLoading]    = useState(true);
    const [error,      setError]      = useState('');
    const [expanded,   setExpanded]   = useState<string | null>(null);
    const [actionMsg,  setActionMsg]  = useState('');
    const [filter,     setFilter]     = useState('all');
    const [search,     setSearch]     = useState('');
    const [partners,   setPartners]   = useState<any[]>([]);
    // 1 sep 2026: partner elegido a mano por fila (venta por transferencia
    // bancaria, sin link de afiliado real de por medio) -- ver
    // server/routes/superadmin.js's /set-plan, campo referralPartnerId.
    const [referralByTenant, setReferralByTenant] = useState<Record<string, string>>({});

    const fetchData = async () => {
        setLoading(true);
        setError('');
        try {
            const res = await api.get('/api/superadmin/billing-overview');
            setData(res.data);
        } catch (e: any) {
            setError(e.response?.data?.error || 'Error cargando datos de billing');
        } finally {
            setLoading(false);
        }
    };

    const fetchPartners = async () => {
        try {
            const res = await api.get('/api/superadmin/partners');
            setPartners((res.data?.partners || []).filter((p: any) => p.status === 'active'));
        } catch (e) {
            // no bloqueante -- si falla, el selector queda vacío pero el resto del panel sigue funcionando
        }
    };

    useEffect(() => { fetchData(); fetchPartners(); }, []);

    const setPlan = async (tenantId: string, plan: string, months = 1) => {
        try {
            const referralPartnerId = referralByTenant[tenantId] || undefined;
            await api.post('/api/superadmin/set-plan', { tenantId, plan, months, referralPartnerId });
            setActionMsg(referralPartnerId
                ? `✅ Plan ${plan} activado -- comisión de afiliado generada`
                : `✅ Plan ${plan} activado correctamente`);
            await fetchData();
            setTimeout(() => setActionMsg(''), 3000);
        } catch (e: any) {
            setActionMsg('❌ Error: ' + (e.response?.data?.error || e.message));
        }
    };

    // 11 sep 2026: toggle real de Campañas de Growth por tenant -- el resto
    // de los addons (Seguimiento, Voz, Telnyx, Grupos de WhatsApp, Dialer)
    // no necesitan esto: Seguimiento ya lo activa el propio tenant desde su
    // dashboard, y los demás ya vienen incluidos solo con estar en
    // Enterprise (addonAccess.js's hasAddon(), sin acción manual).
    const toggleCampaigns = async (tenantId: string, enabled: boolean) => {
        try {
            await api.post('/api/superadmin/set-addon', { tenantId, addon: 'campaigns_purchased', enabled });
            setActionMsg(`✅ Campañas de Growth ${enabled ? 'activadas' : 'desactivadas'}`);
            await fetchData();
            setTimeout(() => setActionMsg(''), 3000);
        } catch (e: any) {
            setActionMsg('❌ Error: ' + (e.response?.data?.error || e.message));
        }
    };

    const addCredits = async (tenantId: string, credits: number) => {
        try {
            await api.post('/api/superadmin/add-credits', { tenantId, credits });
            setActionMsg(`✅ ${credits} créditos agregados`);
            await fetchData();
            setTimeout(() => setActionMsg(''), 3000);
        } catch (e: any) {
            setActionMsg('❌ Error: ' + (e.response?.data?.error || e.message));
        }
    };

    if (loading) return (
        <div className="flex items-center justify-center py-20">
            <RefreshCw className="animate-spin text-amber-500" size={32} />
        </div>
    );

    if (error) return (
        <div className="p-6 text-center text-red-400">{error}</div>
    );

    const tenants = data?.tenants || [];
    const stats   = data?.stats   || {};

    const filtered = tenants.filter((t: any) => {
        // .toUpperCase() porque public.users.plan puede tener filas viejas
        // en minúscula (de antes del fix del 13 julio 2026) mezcladas con
        // las nuevas en mayúscula -- comparar sin normalizar dejaría
        // tenants viejos afuera de estos filtros.
        const planUpper = (t?.plan || 'FREE').toUpperCase();
        const matchFilter = filter === 'all' ? true
            : filter === 'paid'    ? ['PRO', 'ENTERPRISE'].includes(planUpper)
            : filter === 'at_risk' ? ['grace_period', 'expired'].includes(t?.subscription_status)
            : filter === 'free'    ? ['FREE', 'STARTER'].includes(planUpper)
            : true;
        const matchSearch = !search ||
            (t.email || '').toLowerCase().includes(search.toLowerCase()) ||
            (t.company_name || '').toLowerCase().includes(search.toLowerCase());
        return matchFilter && matchSearch;
    });

    return (
        <div className="space-y-6">

            {/* Stats Cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                    { label: 'MRR',          value: `$${stats.mrr_usd || 0}`,  icon: DollarSign, color: 'text-emerald-400' },
                    { label: 'Clientes Pago', value: stats.paid || 0,           icon: CreditCard, color: 'text-indigo-400' },
                    { label: 'En Riesgo',    value: (stats.grace || 0) + (stats.expired || 0), icon: AlertCircle, color: 'text-amber-400' },
                    { label: 'Total',        value: stats.total || 0,           icon: TrendingUp, color: 'text-slate-400' }
                ].map((s, i) => (
                    <div key={i} className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                        <div className={`flex items-center gap-2 mb-2 ${s.color}`}>
                            <s.icon size={16} />
                            <span className="text-xs font-bold uppercase tracking-widest text-slate-500">{s.label}</span>
                        </div>
                        <div className={`text-2xl font-black ${s.color}`}>{s.value}</div>
                    </div>
                ))}
            </div>

            {/* Action Message */}
            {actionMsg && (
                <div className={`p-3 rounded-lg text-sm font-bold ${actionMsg.startsWith('✅') ? 'bg-emerald-900/30 text-emerald-400' : 'bg-red-900/30 text-red-400'}`}>
                    {actionMsg}
                </div>
            )}

            {/* Filters */}
            <div className="flex flex-wrap gap-2 items-center">
                {['all', 'paid', 'at_risk', 'free'].map(f => (
                    <button key={f} onClick={() => setFilter(f)}
                        className={`px-3 py-1.5 rounded-full text-[10px] font-black uppercase tracking-widest transition-all
                            ${filter === f ? 'bg-amber-500 text-black' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}>
                        {f === 'all' ? 'Todos' : f === 'paid' ? 'Pagos' : f === 'at_risk' ? '⚠️ En Riesgo' : 'Free'}
                    </button>
                ))}
                <input
                    type="text"
                    placeholder="Buscar email o empresa..."
                    value={search}
                    onChange={e => setSearch(e.target.value)}
                    className="ml-auto px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-amber-500 w-48"
                />
                <button onClick={fetchData} aria-label="Actualizar" className="p-1.5 bg-slate-800 rounded-lg text-slate-400 hover:text-white">
                    <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                </button>
            </div>

            {/* Tenant Billing Table */}
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
                <table className="w-full">
                    <thead className="bg-black/30">
                        <tr>
                            {['Cliente', 'Plan', 'Estado', 'Uso Mensajes', 'Créditos', 'Último Pago', 'Acciones'].map(h => (
                                <th key={h} className="px-4 py-3 text-left text-[10px] font-black text-slate-500 uppercase tracking-widest">{h}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                        {filtered.map((t: any) => (
                            <React.Fragment key={t.id}>
                                <tr className="hover:bg-white/5 transition-all cursor-pointer"
                                    onClick={() => setExpanded(expanded === t.id ? null : t.id)}>
                                    <td className="px-4 py-3">
                                        <div className="text-sm font-bold text-white truncate max-w-[160px]">
                                            {t.company_name || t.email?.split('@')[0]}
                                        </div>
                                        <div className="text-[10px] text-slate-500 truncate max-w-[160px]">{t.email}</div>
                                    </td>
                                    <td className="px-4 py-3">
                                        <span className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${PLAN_COLORS[(t.plan || 'FREE').toUpperCase()] || PLAN_COLORS.FREE}`}>
                                            {(t.plan || 'FREE').toUpperCase()}
                                        </span>
                                    </td>
                                    <td className="px-4 py-3">
                                        <div className={`flex items-center gap-1 text-[10px] font-bold ${STATUS_COLORS[t?.subscription_status] || 'text-slate-400'}`}>
                                            {STATUS_ICONS[t?.subscription_status]}
                                            {t?.subscription_status || 'active'}
                                        </div>
                                    </td>
                                    <td className="px-4 py-3">
                                        <div className="flex items-center gap-2">
                                            <div className="w-20 h-1.5 bg-slate-700 rounded-full overflow-hidden">
                                                <div
                                                    className={`h-full rounded-full ${(t.usage_pct || 0) > 90 ? 'bg-red-500' : (t.usage_pct || 0) > 70 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                                    style={{ width: `${Math.min(t.usage_pct || 0, 100)}%` }}
                                                />
                                            </div>
                                            <span className="text-[10px] text-slate-400 font-mono">
                                                {safeLocaleNumber(t.monthly_messages_used || 0)}/{safeLocaleNumber(t.monthly_message_limit || 0)}
                                            </span>
                                        </div>
                                    </td>
                                    <td className="px-4 py-3">
                                        <div className="flex items-center gap-1 text-xs text-slate-300">
                                            <Zap size={12} className="text-amber-400" />
                                            {safeLocaleNumber(t.campaign_credits_balance || 0)}
                                        </div>
                                    </td>
                                    <td className="px-4 py-3">
                                        <div className="text-[10px] text-slate-400">
                                            {t.last_payment_at
                                                ? new Date(t.last_payment_at).toLocaleDateString('es-AR')
                                                : '—'}
                                        </div>
                                        {t.payment_provider && (
                                            <div className="text-[9px] text-slate-600 uppercase">{t.payment_provider}</div>
                                        )}
                                    </td>
                                    <td className="px-4 py-3">
                                        <div className="flex items-center gap-1">
                                            {expanded === t.id
                                                ? <ChevronUp size={14} className="text-amber-400" />
                                                : <ChevronDown size={14} className="text-slate-400" />}
                                        </div>
                                    </td>
                                </tr>

                                {/* Expanded row */}
                                {expanded === t.id && (
                                    <tr className="bg-slate-950">
                                        <td colSpan={7} className="px-6 py-4">
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">

                                                {/* Plan management */}
                                                <div>
                                                    <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3">Cambiar Plan</h4>
                                                    <div className="flex flex-wrap gap-2">
                                                        {['FREE', 'STARTER', 'PRO', 'ENTERPRISE'].map(p => (
                                                            <button key={p}
                                                                onClick={() => setPlan(t.id, p)}
                                                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all
                                                                    ${(t.plan || 'FREE').toUpperCase() === p
                                                                        ? 'bg-amber-500 text-black'
                                                                        : 'bg-slate-800 text-slate-300 hover:bg-slate-700'}`}>
                                                                {p.charAt(0) + p.slice(1).toLowerCase()}
                                                            </button>
                                                        ))}
                                                    </div>
                                                    <div className="mt-3 flex items-center gap-2">
                                                        <button onClick={() => setPlan(t.id, t.plan, 1)}
                                                            className="px-3 py-1.5 bg-indigo-800 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg">
                                                            +1 mes
                                                        </button>
                                                        <button onClick={() => setPlan(t.id, t.plan, 3)}
                                                            className="px-3 py-1.5 bg-indigo-800 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg">
                                                            +3 meses
                                                        </button>
                                                        <button onClick={() => setPlan(t.id, t.plan, 12)}
                                                            className="px-3 py-1.5 bg-indigo-800 hover:bg-indigo-700 text-white text-xs font-bold rounded-lg">
                                                            +12 meses
                                                        </button>
                                                    </div>

                                                    {/* Addon: Campañas de Growth -- único addon con toggle manual acá.
                                                        Seguimiento lo activa el propio tenant desde su dashboard;
                                                        Voz/Telnyx/Grupos de WhatsApp/Dialer ya vienen incluidos solo
                                                        con estar en Enterprise (hasAddon(), sin acción manual). */}
                                                    <div className="mt-4">
                                                        <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">
                                                            Campañas de Growth
                                                        </label>
                                                        {(t.plan || 'FREE').toUpperCase() === 'ENTERPRISE' ? (
                                                            <span className="text-xs text-amber-400">✓ Incluido en Enterprise</span>
                                                        ) : (
                                                            <button
                                                                onClick={() => toggleCampaigns(t.id, !t.campaigns_purchased)}
                                                                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all
                                                                    ${t.campaigns_purchased
                                                                        ? 'bg-emerald-900 text-emerald-300 hover:bg-emerald-800'
                                                                        : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}>
                                                                {t.campaigns_purchased ? '✓ Activado — click para desactivar' : 'Desactivado — click para activar'}
                                                            </button>
                                                        )}
                                                    </div>

                                                    {/* Alta manual por transferencia -- comisión de afiliado a mano */}
                                                    <div className="mt-4">
                                                        <label className="block text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">
                                                            ¿Viene de un afiliado? (opcional)
                                                        </label>
                                                        <select
                                                            value={referralByTenant[t.id] || ''}
                                                            onChange={e => setReferralByTenant(prev => ({ ...prev, [t.id]: e.target.value }))}
                                                            className="w-full px-3 py-1.5 bg-slate-800 border border-slate-700 rounded-lg text-xs text-white focus:outline-none focus:border-amber-500"
                                                        >
                                                            <option value="">— Venta directa, sin afiliado —</option>
                                                            {partners.map((p: any) => (
                                                                <option key={p.id} value={p.id}>
                                                                    {p.company_name || p.referral_code} ({p.commission_rate}%)
                                                                </option>
                                                            ))}
                                                        </select>
                                                        {referralByTenant[t.id] && (
                                                            <p className="text-[10px] text-amber-400 mt-1">
                                                                Al cambiar el plan de este cliente se le generará una comisión real a este afiliado.
                                                            </p>
                                                        )}
                                                    </div>

                                                    {/* Contacto dejado en el paywall del Plan Closer (sección 128) */}
                                                    {(t.closer?.closer_contact_phone || t.closer?.closer_contact_email) && (
                                                        <div className="mt-4 p-3 bg-slate-800/60 border border-slate-700 rounded-lg">
                                                            <h4 className="text-[10px] font-black text-slate-400 uppercase tracking-widest mb-1">Contacto Closer</h4>
                                                            {t.closer.closer_contact_phone && <p className="text-xs text-slate-300">📞 {t.closer.closer_contact_phone}</p>}
                                                            {t.closer.closer_contact_email && <p className="text-xs text-slate-300">✉️ {t.closer.closer_contact_email}</p>}
                                                            <p className="text-[10px] text-slate-500 mt-1">
                                                                {t.closer.closer_free_leads_used || 0}/2000 leads gratis usados
                                                                {t.closer.closer_paid_campaign_credits > 0 ? ` · ${t.closer.closer_paid_campaign_credits} pase(s) pago(s)` : ''}
                                                            </p>
                                                        </div>
                                                    )}
                                                </div>

                                                {/* Credits */}
                                                <div>
                                                    <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3">
                                                        Créditos de Campaña — Balance actual: {safeLocaleNumber(t.campaign_credits_balance || 0)}
                                                    </h4>
                                                    <div className="flex flex-wrap gap-2">
                                                        {[100, 500, 1000, 5000].map(c => (
                                                            <button key={c}
                                                                onClick={() => addCredits(t.id, c)}
                                                                className="px-3 py-1.5 bg-emerald-900 hover:bg-emerald-800 text-emerald-300 text-xs font-bold rounded-lg">
                                                                +{safeLocaleNumber(c)}
                                                            </button>
                                                        ))}
                                                    </div>
                                                </div>

                                                {/* Recent payments */}
                                                {t.recent_payments?.length > 0 && (
                                                    <div className="md:col-span-2">
                                                        <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-2">Últimos Pagos</h4>
                                                        <div className="space-y-1">
                                                            {t.recent_payments.map((p: any, i: number) => (
                                                                <div key={i} className="flex items-center gap-4 text-xs text-slate-400 bg-slate-900 px-3 py-2 rounded-lg">
                                                                    <span className="text-emerald-400 font-bold">${p.amount_usd}</span>
                                                                    <span className="uppercase text-slate-500">{p.provider}</span>
                                                                    <span>{p.type}</span>
                                                                    <span className="ml-auto">{new Date(p.created_at).toLocaleDateString('es-AR')}</span>
                                                                </div>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                )}
                            </React.Fragment>
                        ))}
                    </tbody>
                </table>
                {filtered.length === 0 && (
                    <div className="py-12 text-center text-slate-500 text-sm">No hay clientes que coincidan</div>
                )}
            </div>
        </div>
    );
}
