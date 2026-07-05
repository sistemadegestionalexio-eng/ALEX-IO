/**
 * ControlCenter.tsx — Centro de Control Completo para SuperAdmin ALEX IO v5
 * 
 * Módulos:
 * 1. Monitor de Costos IA (por bot, tenant y worker)
 * 2. Gestión de Workers (crear, administrar, balancear tenants)
 * 3. Gestión de Planes (precios, descuentos, promociones)
 * 4. Sistema de Alertas
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
    Server, DollarSign, TrendingUp, AlertTriangle, 
    CheckCircle, RefreshCw, Plus, ArrowRightLeft,
    Tag, Gift, Zap, Activity, ChevronDown, ChevronUp,
    Bell, Settings, Users, Bot
} from 'lucide-react';
import api from '../../api';
import { safeLocaleNumber } from '../../utils/format';
import SupportTickets from './SupportTickets';

// ── Types ─────────────────────────────────────────────────────────────────────
interface Worker { id: string; name: string; url: string; max_bots: number; current_bots: number; status: string; cost_usd?: number; region?: string; }
interface TenantCost { tenant_id: string; email: string; plan: string; worker_id: string; cost_usd: number; tokens: number; messages: number; margin: number; }
interface Alert { id: string; type: string; tenant_id: string; message: string; created_at: string; }

// ── Constants ─────────────────────────────────────────────────────────────────
const PLAN_BASE_PRICES: Record<string, number> = { free: 0, starter: 39, pro: 147, enterprise: 297 };
const PLAN_LIMITS: Record<string, number>      = { free: 0, starter: 1500, pro: 15000, enterprise: 40000 };

// ── Main Component ────────────────────────────────────────────────────────────
export default function ControlCenter() {
    const [activeTab, setActiveTab] = useState<'costs' | 'workers' | 'plans' | 'alerts' | 'tickets'>('costs');
    const [loading, setLoading]     = useState(false);
    const [msg, setMsg]             = useState('');

    // Data
    const [costs,   setCosts]   = useState<TenantCost[]>([]);
    const [workers, setWorkers] = useState<Worker[]>([]);
    const [alerts,  setAlerts]  = useState<Alert[]>([]);
    const [plans,   setPlans]   = useState({
        starter:    { price: 39,  discount: 0, limit: 1500  },
        pro:        { price: 147, discount: 0, limit: 15000 },
        enterprise: { price: 297, discount: 0, limit: 40000 }
    });
    const [promos, setPromos]   = useState<any[]>([]);
    const [tickets, setTickets] = useState<any[]>([]);

    const showMsg = (m: string) => { setMsg(m); setTimeout(() => setMsg(''), 4000); };

    // ── Fetch data ────────────────────────────────────────────────────────────
    const fetchAll = useCallback(async () => {
        setLoading(true);
        try {
            const [costsRes, workersRes, alertsRes, ticketsRes] = await Promise.allSettled([
                api.get('/api/superadmin/ai-costs-detail'),
                api.get('/api/superadmin/workers'),
                api.get('/api/superadmin/alerts'),
                api.get('/api/superadmin/support-tickets'),
            ]);
            if (costsRes.status === 'fulfilled')   setCosts(costsRes.value.data.costs || []);
            if (workersRes.status === 'fulfilled')  setWorkers(workersRes.value.data.workers || []);
            if (alertsRes.status === 'fulfilled')   setAlerts(alertsRes.value.data.alerts || []);
            if (ticketsRes.status === 'fulfilled')  setTickets(ticketsRes.value.data.tickets || []);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { fetchAll(); }, [fetchAll]);

    const tabs = [
        { id: 'costs',   label: '💰 Costos IA',   badge: costs.filter(c => c.margin < 0).length },
        { id: 'workers', label: '🖥️ Workers',      badge: workers.filter(w => w.current_bots >= w.max_bots * 0.9).length },
        { id: 'plans',   label: '📋 Planes',       badge: 0 },
        { id: 'alerts',  label: '🔔 Alertas',      badge: alerts.length },
        { id: 'tickets', label: '🎫 Tickets',      badge: tickets.filter(t => t.status === 'open').length }
    ];

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex items-center justify-between">
                <div>
                    <h2 className="text-2xl font-black text-white tracking-tighter">🎛️ Control Center</h2>
                    <p className="text-slate-500 text-sm">Costos · Workers · Planes · Alertas</p>
                </div>
                <button onClick={fetchAll} disabled={loading}
                    className="flex items-center gap-2 px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-sm font-bold transition-all">
                    <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
                    Actualizar
                </button>
            </div>

            {/* Tabs */}
            <div className="flex gap-2 flex-wrap">
                {tabs.map(t => (
                    <button key={t.id} onClick={() => setActiveTab(t.id as any)}
                        className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition-all
                            ${activeTab === t.id ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}>
                        {t.label}
                        {t.badge > 0 && (
                            <span className="bg-red-500 text-white text-[10px] font-black px-1.5 py-0.5 rounded-full">{t.badge}</span>
                        )}
                    </button>
                ))}
            </div>

            {/* Global action message */}
            {msg && (
                <div className={`p-3 rounded-xl text-sm font-bold ${msg.startsWith('✅') ? 'bg-emerald-900/30 text-emerald-400 border border-emerald-800' : 'bg-red-900/30 text-red-400 border border-red-800'}`}>
                    {msg}
                </div>
            )}

            {/* Tab Content */}
            {activeTab === 'costs'   && <CostsTab   costs={costs}     workers={workers} showMsg={showMsg} />}
            {activeTab === 'workers' && <WorkersTab  workers={workers} costs={costs}     showMsg={showMsg} onRefresh={fetchAll} />}
            {activeTab === 'plans'   && <PlansTab    plans={plans}     setPlans={setPlans} promos={promos} setPromos={setPromos} showMsg={showMsg} />}
            {activeTab === 'alerts'  && <AlertsTab   alerts={alerts}   showMsg={showMsg} onRefresh={fetchAll} />}
            {activeTab === 'tickets' && <SupportTickets tickets={tickets} onRefresh={fetchAll} showMsg={showMsg} />}
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════════════
// TAB 1: COSTOS IA
// ══════════════════════════════════════════════════════════════════════════════
function CostsTab({ costs, workers, showMsg }: { costs: TenantCost[], workers: Worker[], showMsg: (m:string)=>void }) {
    const [filter, setFilter] = useState('all');
    const [expanded, setExpanded] = useState<string|null>(null);

    const totalCost    = costs.reduce((s, c) => s + (c.cost_usd || 0), 0);
    const totalRevenue = costs.reduce((s, c) => s + (PLAN_BASE_PRICES[c.plan] || 0), 0);
    const totalMargin  = totalRevenue - totalCost;
    const atRisk       = costs.filter(c => c.margin < 0);

    // Group by worker
    const byWorker: Record<string, {cost: number, tenants: number}> = {};
    for (const c of costs) {
        const wid = c.worker_id || 'sin_worker';
        if (!byWorker[wid]) byWorker[wid] = { cost: 0, tenants: 0 };
        byWorker[wid].cost    += c.cost_usd || 0;
        byWorker[wid].tenants += 1;
    }

    const filtered = filter === 'at_risk' ? costs.filter(c => c.margin < 0)
        : filter === 'profitable' ? costs.filter(c => c.margin > 0)
        : costs;

    return (
        <div className="space-y-6">
            {/* Summary cards */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {[
                    { label: 'Costo IA Total',  value: `$${totalCost.toFixed(2)}`,    color: 'text-red-400' },
                    { label: 'Revenue Total',   value: `$${totalRevenue}`,             color: 'text-emerald-400' },
                    { label: 'Margen Neto',     value: `$${totalMargin.toFixed(2)}`,   color: totalMargin > 0 ? 'text-emerald-400' : 'text-red-400' },
                    { label: 'En Riesgo',       value: atRisk.length,                  color: 'text-amber-400' }
                ].map((s, i) => (
                    <div key={i} className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                        <p className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1">{s.label}</p>
                        <p className={`text-2xl font-black ${s.color}`}>{s.value}</p>
                    </div>
                ))}
            </div>

            {/* Cost by worker */}
            {Object.keys(byWorker).length > 0 && (
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4">
                    <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest mb-3">💻 Costo por Worker</h4>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                        {Object.entries(byWorker).map(([wid, data]) => {
                            const worker = workers.find(w => w.id === wid);
                            return (
                                <div key={wid} className="bg-slate-800 rounded-lg p-3">
                                    <p className="text-xs font-bold text-white">{worker?.name || wid}</p>
                                    <p className="text-lg font-black text-red-400">${data.cost.toFixed(3)}</p>
                                    <p className="text-[10px] text-slate-500">{data.tenants} tenants</p>
                                </div>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Filter + Table */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden">
                <div className="p-4 border-b border-slate-800 flex gap-2">
                    {['all', 'at_risk', 'profitable'].map(f => (
                        <button key={f} onClick={() => setFilter(f)}
                            className={`px-3 py-1 rounded-lg text-[10px] font-black uppercase ${filter === f ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400'}`}>
                            {f === 'all' ? 'Todos' : f === 'at_risk' ? '⚠️ En Riesgo' : '✅ Rentables'}
                        </button>
                    ))}
                </div>
                <table className="w-full">
                    <thead className="bg-black/20">
                        <tr>
                            {['Tenant', 'Plan', 'Worker', 'Costo IA', 'Revenue', 'Margen', 'Tokens'].map(h => (
                                <th key={h} className="px-4 py-3 text-left text-[10px] font-black text-slate-500 uppercase">{h}</th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                        {filtered.map(c => {
                            const revenue = PLAN_BASE_PRICES[c.plan] || 0;
                            const margin  = revenue - (c.cost_usd || 0);
                            const worker  = workers.find(w => w.id === c.worker_id);
                            return (
                                <tr key={c.tenant_id} className={`hover:bg-white/5 ${margin < 0 ? 'bg-red-950/20' : ''}`}>
                                    <td className="px-4 py-3">
                                        <p className="text-sm font-bold text-white truncate max-w-[140px]">{c.email?.split('@')[0]}</p>
                                        <p className="text-[10px] text-slate-500 truncate">{c.email}</p>
                                    </td>
                                    <td className="px-4 py-3">
                                        <span className="text-xs font-bold text-indigo-400 uppercase">{c.plan}</span>
                                    </td>
                                    <td className="px-4 py-3">
                                        <span className="text-xs text-slate-400">{worker?.name || c.worker_id || '—'}</span>
                                    </td>
                                    <td className="px-4 py-3">
                                        <span className={`text-sm font-bold ${margin < 0 ? 'text-red-400' : 'text-slate-300'}`}>
                                            ${(c.cost_usd || 0).toFixed(4)}
                                        </span>
                                    </td>
                                    <td className="px-4 py-3">
                                        <span className="text-sm font-bold text-emerald-400">${revenue}</span>
                                    </td>
                                    <td className="px-4 py-3">
                                        <span className={`text-sm font-bold ${margin >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                            ${margin.toFixed(2)}
                                        </span>
                                    </td>
                                    <td className="px-4 py-3">
                                        <span className="text-xs text-slate-500 font-mono">{safeLocaleNumber(c.tokens || 0)}</span>
                                    </td>
                                </tr>
                            );
                        })}
                        {filtered.length === 0 && (
                            <tr><td colSpan={7} className="py-10 text-center text-slate-500 text-sm">Sin datos</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════════════
// TAB 2: WORKERS
// ══════════════════════════════════════════════════════════════════════════════
function WorkersTab({ workers, costs, showMsg, onRefresh }: any) {
    const [newWorker, setNewWorker] = useState({ id: '', name: '', url: '', max_bots: 20, region: 'us-east' });
    const [moveForm, setMoveForm]   = useState<{tenantId: string, fromWorker: string} | null>(null);
    const [targetWorker, setTarget] = useState('');
    const [saving, setSaving]       = useState(false);

    const addWorker = async (e: any) => {
        e.preventDefault();
        setSaving(true);
        try {
            await api.post('/api/superadmin/workers', newWorker);
            showMsg('✅ Worker creado correctamente');
            setNewWorker({ id: '', name: '', url: '', max_bots: 20, region: 'us-east' });
            await onRefresh();
        } catch (err: any) {
            showMsg('❌ Error: ' + (err.response?.data?.error || err.message));
        } finally { setSaving(false); }
    };

    const moveТenant = async () => {
        if (!moveForm || !targetWorker) return;
        try {
            await api.post('/api/superadmin/move-tenant', {
                tenantId:   moveForm.tenantId,
                fromWorker: moveForm.fromWorker,
                toWorker:   targetWorker
            });
            showMsg('✅ Tenant migrado correctamente');
            setMoveForm(null);
            setTarget('');
            await onRefresh();
        } catch (err: any) {
            showMsg('❌ Error: ' + (err.response?.data?.error || err.message));
        }
    };

    const updateWorkerStatus = async (id: string, status: string) => {
        try {
            await api.patch(`/api/superadmin/workers/${id}`, { status });
            showMsg(`✅ Worker ${id} → ${status}`);
            await onRefresh();
        } catch (err: any) {
            showMsg('❌ Error al actualizar worker');
        }
    };

    // Tenants per worker (from costs data)
    const tenantsByWorker: Record<string, string[]> = {};
    for (const c of costs) {
        const wid = c.worker_id || 'sin_worker';
        if (!tenantsByWorker[wid]) tenantsByWorker[wid] = [];
        tenantsByWorker[wid].push(c.email || c.tenant_id);
    }

    return (
        <div className="space-y-6">
            {/* Add Worker Form */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-6">
                <h3 className="text-sm font-black text-white uppercase tracking-widest mb-4">➕ Agregar Worker (Render Service)</h3>
                <form onSubmit={addWorker} className="grid grid-cols-2 md:grid-cols-3 gap-4">
                    {[
                        { label: 'ID Único',    key: 'id',       placeholder: 'worker-02',                        type: 'text' },
                        { label: 'Nombre',      key: 'name',     placeholder: 'alex-io-worker-02',               type: 'text' },
                        { label: 'URL Render',  key: 'url',      placeholder: 'https://worker-02.onrender.com',  type: 'url'  },
                        { label: 'Máx Bots',   key: 'max_bots', placeholder: '20',                              type: 'number' },
                        { label: 'Región',      key: 'region',   placeholder: 'us-east / eu-west',              type: 'text' },
                    ].map(f => (
                        <div key={f.key}>
                            <label className="block text-[10px] text-slate-500 uppercase tracking-widest mb-1">{f.label}</label>
                            <input required type={f.type} placeholder={f.placeholder}
                                value={(newWorker as any)[f.key]}
                                onChange={e => setNewWorker({...newWorker, [f.key]: f.type === 'number' ? parseInt(e.target.value) : e.target.value})}
                                className="w-full bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-indigo-500" />
                        </div>
                    ))}
                    <div className="flex items-end">
                        <button type="submit" disabled={saving}
                            className="w-full px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg font-bold text-sm disabled:opacity-50">
                            {saving ? 'Guardando...' : '+ Crear Worker'}
                        </button>
                    </div>
                </form>
            </div>

            {/* Workers Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {workers.map((w: Worker) => {
                    const pct      = Math.round((w.current_bots / w.max_bots) * 100);
                    const tenants  = tenantsByWorker[w.id] || [];
                    const isFull   = pct >= 90;
                    return (
                        <div key={w.id} className={`bg-slate-900 border rounded-xl p-5 ${isFull ? 'border-amber-800' : 'border-slate-800'}`}>
                            <div className="flex items-start justify-between mb-3">
                                <div>
                                    <h4 className="font-black text-white">{w.name}</h4>
                                    <a href={w.url} target="_blank" rel="noreferrer"
                                        className="text-[10px] text-indigo-400 hover:underline truncate block max-w-[200px]">{w.url}</a>
                                    {w.region && <span className="text-[10px] text-slate-500">{w.region}</span>}
                                </div>
                                <select value={w.status}
                                    onChange={e => updateWorkerStatus(w.id, e.target.value)}
                                    className={`text-[10px] font-black uppercase px-2 py-1 rounded-lg border bg-slate-800
                                        ${w.status === 'active' ? 'text-emerald-400 border-emerald-800' : w.status === 'full' ? 'text-amber-400 border-amber-800' : 'text-red-400 border-red-800'}`}>
                                    <option value="active">ACTIVE</option>
                                    <option value="full">FULL</option>
                                    <option value="maintenance">MAINTENANCE</option>
                                    <option value="offline">OFFLINE</option>
                                </select>
                            </div>

                            {/* Usage bar */}
                            <div className="mb-3">
                                <div className="flex justify-between text-[10px] text-slate-500 mb-1">
                                    <span>Capacidad</span>
                                    <span className={isFull ? 'text-amber-400 font-bold' : ''}>{w.current_bots}/{w.max_bots} bots ({pct}%)</span>
                                </div>
                                <div className="w-full bg-slate-800 rounded-full h-2">
                                    <div className={`h-2 rounded-full ${pct >= 90 ? 'bg-red-500' : pct >= 70 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                                        style={{ width: `${Math.min(pct, 100)}%` }} />
                                </div>
                            </div>

                            {/* Tenants list */}
                            {tenants.length > 0 && (
                                <div className="mb-3">
                                    <p className="text-[10px] text-slate-500 uppercase tracking-widest mb-1">Tenants ({tenants.length})</p>
                                    <div className="flex flex-wrap gap-1">
                                        {tenants.slice(0, 5).map((t, i) => (
                                            <span key={i} className="text-[9px] bg-slate-800 text-slate-400 px-2 py-0.5 rounded-full truncate max-w-[100px]">{t}</span>
                                        ))}
                                        {tenants.length > 5 && <span className="text-[9px] text-slate-500">+{tenants.length - 5} más</span>}
                                    </div>
                                </div>
                            )}

                            {/* Move tenant button */}
                            <button onClick={() => setMoveForm({ tenantId: '', fromWorker: w.id })}
                                className="flex items-center gap-1 text-[10px] text-indigo-400 hover:text-indigo-300 font-bold">
                                <ArrowRightLeft size={12} /> Mover tenant a otro worker
                            </button>
                        </div>
                    );
                })}
                {workers.length === 0 && (
                    <div className="col-span-2 py-12 text-center text-slate-500">No hay workers registrados</div>
                )}
            </div>

            {/* Move Tenant Modal */}
            {moveForm && (
                <div className="fixed inset-0 bg-black/80 flex items-center justify-center z-50 p-4">
                    <div className="bg-slate-900 rounded-2xl border border-slate-700 p-6 w-full max-w-md shadow-2xl">
                        <h3 className="text-lg font-black text-white mb-4">↔️ Mover Tenant de Worker</h3>
                        <div className="space-y-4">
                            <div>
                                <label className="block text-xs text-slate-400 mb-1 uppercase">Tenant ID o Email</label>
                                <input type="text" value={moveForm.tenantId}
                                    onChange={e => setMoveForm({...moveForm, tenantId: e.target.value})}
                                    placeholder="UUID o email del tenant"
                                    className="w-full bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-indigo-500" />
                            </div>
                            <div>
                                <label className="block text-xs text-slate-400 mb-1 uppercase">Worker Destino</label>
                                <select value={targetWorker} onChange={e => setTarget(e.target.value)}
                                    className="w-full bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-indigo-500">
                                    <option value="">Seleccioná un worker...</option>
                                    {workers.filter((w: Worker) => w.id !== moveForm.fromWorker).map((w: Worker) => (
                                        <option key={w.id} value={w.id}>{w.name} ({w.current_bots}/{w.max_bots})</option>
                                    ))}
                                </select>
                            </div>
                            <div className="flex justify-end gap-2">
                                <button onClick={() => setMoveForm(null)}
                                    className="px-4 py-2 bg-slate-700 text-white rounded-lg text-sm">Cancelar</button>
                                <button onClick={moveТenant} disabled={!moveForm.tenantId || !targetWorker}
                                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-sm font-bold disabled:opacity-50">
                                    Mover Tenant
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════════════
// TAB 3: PLANES Y PROMOCIONES
// ══════════════════════════════════════════════════════════════════════════════
function PlansTab({ plans, setPlans, promos, setPromos, showMsg }: any) {
    const [newPromo, setNewPromo] = useState({ tenantId: '', type: 'webchat_free', description: '', expires_days: 30 });
    const [saving, setSaving]     = useState(false);

    const PROMO_TYPES = [
        { value: 'webchat_free',     label: '🌐 Módulo WebChat Gratis' },
        { value: 'discount_50',      label: '💸 50% Descuento en plan' },
        { value: 'discount_100',     label: '🎁 Plan Gratis 1 mes' },
        { value: 'extra_credits',    label: '⚡ +1000 Créditos de Campaña' },
        { value: 'extra_messages',   label: '📨 +5000 Mensajes extra' },
        { value: 'custom',           label: '✏️ Personalizada' },
    ];

    const updatePlanPrice = async (planKey: string, field: string, value: number) => {
        const updated = { ...plans, [planKey]: { ...plans[planKey], [field]: value } };
        setPlans(updated);
        try {
            await api.post('/api/superadmin/update-plan-config', { plan: planKey, ...updated[planKey] });
            showMsg(`✅ Plan ${planKey} actualizado`);
        } catch (err: any) {
            showMsg('❌ Error al guardar plan');
        }
    };

    const applyPromo = async (e: any) => {
        e.preventDefault();
        setSaving(true);
        try {
            await api.post('/api/superadmin/apply-promo', newPromo);
            showMsg(`✅ Promoción "${newPromo.type}" aplicada a ${newPromo.tenantId}`);
            setPromos([...promos, { ...newPromo, applied_at: new Date().toISOString() }]);
            setNewPromo({ tenantId: '', type: 'webchat_free', description: '', expires_days: 30 });
        } catch (err: any) {
            showMsg('❌ Error: ' + (err.response?.data?.error || err.message));
        } finally { setSaving(false); }
    };

    return (
        <div className="space-y-6">
            {/* Plan Pricing */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-6">
                <h3 className="text-sm font-black text-white uppercase tracking-widest mb-4">💲 Precios de Planes</h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                    {Object.entries(plans).map(([key, plan]: any) => {
                        const basePrice     = PLAN_BASE_PRICES[key] || 0;
                        const effectivePrice = basePrice * (1 - (plan.discount / 100));
                        return (
                            <div key={key} className="bg-slate-800 rounded-xl p-4">
                                <h4 className="font-black text-white uppercase mb-3">{key}</h4>
                                <div className="space-y-3">
                                    <div>
                                        <label className="block text-[10px] text-slate-500 uppercase mb-1">Precio Base (USD/mes)</label>
                                        <input type="number" value={plan.price}
                                            onChange={e => updatePlanPrice(key, 'price', parseInt(e.target.value))}
                                            className="w-full bg-slate-900 border border-slate-700 text-white px-3 py-1.5 rounded-lg text-sm" />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] text-slate-500 uppercase mb-1">Descuento Global (%)</label>
                                        <input type="number" min="0" max="100" value={plan.discount}
                                            onChange={e => updatePlanPrice(key, 'discount', parseInt(e.target.value))}
                                            className="w-full bg-slate-900 border border-slate-700 text-amber-400 px-3 py-1.5 rounded-lg text-sm font-bold" />
                                    </div>
                                    <div>
                                        <label className="block text-[10px] text-slate-500 uppercase mb-1">Límite Mensajes</label>
                                        <input type="number" value={plan.limit}
                                            onChange={e => updatePlanPrice(key, 'limit', parseInt(e.target.value))}
                                            className="w-full bg-slate-900 border border-slate-700 text-white px-3 py-1.5 rounded-lg text-sm" />
                                    </div>
                                    <div className="pt-2 border-t border-slate-700">
                                        <p className="text-[10px] text-slate-500">Precio efectivo:</p>
                                        <p className="text-xl font-black text-emerald-400">${effectivePrice.toFixed(0)}/mes</p>
                                        {plan.discount > 0 && (
                                            <p className="text-[10px] text-amber-400">🏷️ {plan.discount}% OFF activo para todos</p>
                                        )}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            </div>

            {/* Apply Promotion */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl p-6">
                <h3 className="text-sm font-black text-white uppercase tracking-widest mb-4">🎁 Aplicar Promoción a Tenant</h3>
                <form onSubmit={applyPromo} className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                        <label className="block text-[10px] text-slate-500 uppercase mb-1">Tenant ID o Email</label>
                        <input required type="text" value={newPromo.tenantId}
                            onChange={e => setNewPromo({...newPromo, tenantId: e.target.value})}
                            placeholder="UUID o email del cliente"
                            className="w-full bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-indigo-500" />
                    </div>
                    <div>
                        <label className="block text-[10px] text-slate-500 uppercase mb-1">Tipo de Promoción</label>
                        <select required value={newPromo.type}
                            onChange={e => setNewPromo({...newPromo, type: e.target.value})}
                            className="w-full bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-indigo-500">
                            {PROMO_TYPES.map(p => <option key={p.value} value={p.value}>{p.label}</option>)}
                        </select>
                    </div>
                    <div>
                        <label className="block text-[10px] text-slate-500 uppercase mb-1">Descripción (interna)</label>
                        <input type="text" value={newPromo.description}
                            onChange={e => setNewPromo({...newPromo, description: e.target.value})}
                            placeholder="Promo Black Friday, cliente referido..."
                            className="w-full bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-indigo-500" />
                    </div>
                    <div>
                        <label className="block text-[10px] text-slate-500 uppercase mb-1">Válida por (días)</label>
                        <input type="number" value={newPromo.expires_days}
                            onChange={e => setNewPromo({...newPromo, expires_days: parseInt(e.target.value)})}
                            className="w-full bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-indigo-500" />
                    </div>
                    <div className="md:col-span-2 flex justify-end">
                        <button type="submit" disabled={saving}
                            className="px-6 py-2 bg-amber-600 hover:bg-amber-500 text-white rounded-lg font-bold text-sm disabled:opacity-50">
                            {saving ? 'Aplicando...' : '🎁 Aplicar Promoción'}
                        </button>
                    </div>
                </form>
            </div>

            {/* Recent promos */}
            {promos.length > 0 && (
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-6">
                    <h4 className="text-xs font-black text-slate-400 uppercase mb-3">Promociones Aplicadas</h4>
                    <div className="space-y-2">
                        {promos.map((p: any, i: number) => (
                            <div key={i} className="flex items-center gap-3 bg-slate-800 px-3 py-2 rounded-lg text-sm">
                                <span className="text-amber-400">🎁</span>
                                <span className="text-white font-bold">{p.tenantId}</span>
                                <span className="text-slate-400">{PROMO_TYPES.find(t => t.value === p.type)?.label || p.type}</span>
                                <span className="ml-auto text-[10px] text-slate-500">{new Date(p.applied_at).toLocaleDateString('es-AR')}</span>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

// ══════════════════════════════════════════════════════════════════════════════
// TAB 4: ALERTAS
// ══════════════════════════════════════════════════════════════════════════════
function AlertsTab({ alerts, showMsg, onRefresh }: any) {
    const resolveAlert = async (id: string) => {
        try {
            await api.patch(`/api/superadmin/alerts/${id}`, { resolved: true });
            showMsg('✅ Alerta resuelta');
            await onRefresh();
        } catch {
            showMsg('❌ Error al resolver alerta');
        }
    };

    const ALERT_COLORS: Record<string, string> = {
        cost_overrun:    'border-red-800 bg-red-950/20',
        limit_90pct:     'border-amber-800 bg-amber-950/20',
        limit_reached:   'border-red-800 bg-red-950/20',
        worker_full:     'border-orange-800 bg-orange-950/20',
        payment_failed:  'border-red-800 bg-red-950/20',
        bot_down:        'border-slate-700 bg-slate-900'
    };

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between">
                <h3 className="text-sm font-black text-white uppercase tracking-widest">🔔 Alertas Activas ({alerts.length})</h3>
            </div>

            {alerts.length === 0 ? (
                <div className="py-16 text-center">
                    <CheckCircle className="mx-auto text-emerald-500 mb-3" size={40} />
                    <p className="text-slate-400 font-bold">Todo en orden — sin alertas activas</p>
                </div>
            ) : (
                <div className="space-y-3">
                    {alerts.map((a: Alert) => (
                        <div key={a.id} className={`flex items-start gap-4 p-4 rounded-xl border ${ALERT_COLORS[a.type] || 'border-slate-700'}`}>
                            <AlertTriangle className="text-amber-400 flex-shrink-0 mt-0.5" size={18} />
                            <div className="flex-1">
                                <p className="text-sm font-bold text-white">{a.message}</p>
                                <p className="text-[10px] text-slate-500 mt-1">
                                    {a.type} · Tenant: {a.tenant_id} · {new Date(a.created_at).toLocaleString('es-AR')}
                                </p>
                            </div>
                            <button onClick={() => resolveAlert(a.id)}
                                className="text-[10px] px-3 py-1 bg-slate-700 hover:bg-slate-600 text-white rounded-lg font-bold flex-shrink-0">
                                Resolver
                            </button>
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
