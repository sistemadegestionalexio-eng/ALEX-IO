import { useState, useEffect, useCallback } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Users, Bot, Activity, CreditCard, AlertTriangle,
  CheckCircle, XCircle, Clock, RefreshCw, Shield,
  TrendingUp, Zap, ChevronDown, ChevronUp, Search,
  Ban, Crown, BarChart2, Wifi, WifiOff, Loader2
} from "lucide-react";
import PaymentConfig from './PaymentConfig';

// ─── API helper ───────────────────────────────────────────────
const apiFetch = async (path, opts = {}) => {
  const token = localStorage.getItem('alex_io_token') || localStorage.getItem('auth_token') || sessionStorage.getItem('auth_token');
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

// ─── Sub-components ───────────────────────────────────────────
const StatusPill = ({ status }) => {
  const map = {
    active:    { label: 'Activo',     cls: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30' },
    cancelled: { label: 'Cancelado',  cls: 'bg-rose-500/15 text-rose-400 border-rose-500/30' },
    expired:   { label: 'Vencido',    cls: 'bg-amber-500/15 text-amber-400 border-amber-500/30' },
    suspended: { label: 'Suspendido', cls: 'bg-rose-700/20 text-rose-300 border-rose-700/30' },
  };
  const s = map[status] || { label: status, cls: 'bg-slate-700 text-slate-400 border-slate-600' };
  return (
    <span className={`text-[10px] font-bold uppercase tracking-widest px-2 py-0.5 rounded-full border ${s.cls}`}>
      {s.label}
    </span>
  );
};

const PlanBadge = ({ plan }) => {
  const map = {
    free:       { label: 'Free',       cls: 'text-slate-400' },
    starter:    { label: 'Starter',    cls: 'text-sky-400' },
    pro:        { label: 'Pro',        cls: 'text-violet-400' },
    enterprise: { label: 'Enterprise', cls: 'text-amber-400' },
  };
  const p = map[plan] || { label: plan, cls: 'text-slate-400' };
  return <span className={`text-[11px] font-black uppercase tracking-wider ${p.cls}`}>{p.label}</span>;
};

const BotHealthDot = ({ status }) => {
  const map = {
    ONLINE:      'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]',
    CONNECTING:  'bg-amber-400 animate-pulse',
    OFFLINE:     'bg-slate-600',
    DISCONNECTED:'bg-slate-600',
  };
  return <span className={`inline-block w-2 h-2 rounded-full ${map[status?.toUpperCase()] || map.OFFLINE}`} />;
};

const UsageBar = ({ used, limit }) => {
  const pct = limit > 0 ? Math.min((used / limit) * 100, 100) : 0;
  const color = pct > 90 ? 'bg-rose-500' : pct > 70 ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <div className="flex items-center gap-2">
      <div className="flex-1 h-1.5 bg-slate-700 rounded-full overflow-hidden">
        <div className={`h-full rounded-full transition-all ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[10px] text-slate-500 tabular-nums w-16 text-right">
        {used.toLocaleString()}/{limit.toLocaleString()}
      </span>
    </div>
  );
};

// ─── Tenant Row ───────────────────────────────────────────────
const TenantRow = ({ tenant, onAction, botHealth }) => {
  const [expanded, setExpanded] = useState(false);
  const [acting, setActing] = useState(false);

  const daysLeft = tenant.subscription_ends_at
    ? Math.ceil((new Date(tenant.subscription_ends_at) - Date.now()) / 86400000)
    : null;

  const handleAction = async (action, value) => {
    setActing(true);
    try { await onAction(tenant.id, action, value); }
    finally { setActing(false); }
  };

  const tenantBots = botHealth.filter(b => b.tenant_id === tenant.id);

  return (
    <motion.div
      layout
      className="border border-slate-800 rounded-2xl overflow-hidden bg-slate-900/60 hover:border-slate-700 transition-colors"
    >
      {/* Main row */}
      <div
        className="flex items-center gap-4 px-5 py-4 cursor-pointer"
        onClick={() => setExpanded(e => !e)}
      >
        {/* Avatar */}
        <div className="w-9 h-9 rounded-xl bg-slate-800 flex items-center justify-center text-slate-400 font-black text-sm flex-shrink-0">
          {(tenant.company_name || tenant.email || '?')[0].toUpperCase()}
        </div>

        {/* Identity */}
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm font-bold text-white truncate">
              {tenant.company_name || tenant.full_name || '—'}
            </span>
            <PlanBadge plan={tenant.plan} />
            <StatusPill status={tenant.subscription_status} />
            {daysLeft !== null && daysLeft <= 7 && (
              <span className="text-[10px] text-amber-400 font-bold">
                {daysLeft <= 0 ? 'VENCIDO' : `${daysLeft}d restantes`}
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-500 truncate mt-0.5">{tenant.email}</div>
        </div>

        {/* Bot health summary */}
        <div className="hidden md:flex items-center gap-1.5 flex-shrink-0">
          {tenantBots.length === 0 ? (
            <span className="text-[11px] text-slate-600">sin bots</span>
          ) : tenantBots.map(b => (
            <div key={b.instance_id} className="flex items-center gap-1" title={`${b.name}: ${b.status}`}>
              <BotHealthDot status={b.status} />
            </div>
          ))}
        </div>

        {/* Usage */}
        <div className="hidden lg:block w-36 flex-shrink-0">
          <UsageBar used={tenant.monthly_messages_used || 0} limit={tenant.monthly_message_limit || 100} />
        </div>

        {/* Last login */}
        <div className="hidden xl:block text-[11px] text-slate-600 flex-shrink-0 w-24 text-right">
          {tenant.last_login_at
            ? new Date(tenant.last_login_at).toLocaleDateString('es', { day: '2-digit', month: 'short' })
            : 'nunca'}
        </div>

        {/* Expand icon */}
        <div className="text-slate-600 flex-shrink-0">
          {expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
        </div>
      </div>

      {/* Expanded detail */}
      <AnimatePresence>
        {expanded && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="overflow-hidden"
          >
            <div className="border-t border-slate-800 px-5 py-4 grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* Bots detail */}
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-600 mb-3">Bots</div>
                {tenantBots.length === 0 ? (
                  <p className="text-xs text-slate-600">Sin bots configurados.</p>
                ) : tenantBots.map(b => (
                  <div key={b.instance_id} className="flex items-center gap-2 mb-2">
                    <BotHealthDot status={b.status} />
                    <span className="text-xs text-slate-300 flex-1">{b.name}</span>
                    <span className="text-[10px] text-slate-600 font-mono truncate max-w-[120px]">{b.instance_id}</span>
                    <span className="text-[10px] text-slate-500">{b.status || 'OFFLINE'}</span>
                  </div>
                ))}
              </div>

              {/* Plan & usage */}
              <div>
                <div className="text-[10px] font-bold uppercase tracking-widest text-slate-600 mb-3">Plan & Uso</div>
                <div className="space-y-2 text-xs text-slate-400">
                  <div className="flex justify-between">
                    <span>Plan</span>
                    <PlanBadge plan={tenant.plan} />
                  </div>
                  <div className="flex justify-between">
                    <span>Status</span>
                    <StatusPill status={tenant.subscription_status} />
                  </div>
                  <div className="flex justify-between">
                    <span>Vence</span>
                    <span className="text-slate-300">
                      {tenant.subscription_ends_at
                        ? new Date(tenant.subscription_ends_at).toLocaleDateString('es')
                        : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span>Mensajes este mes</span>
                    <span className="text-slate-300">{(tenant.monthly_messages_used || 0).toLocaleString()} / {(tenant.monthly_message_limit || 100).toLocaleString()}</span>
                  </div>
                  <div className="flex justify-between">
                    <span>Registro</span>
                    <span className="text-slate-300">
                      {tenant.created_at ? new Date(tenant.created_at).toLocaleDateString('es') : '—'}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="border-t border-slate-800 px-5 py-3 flex flex-wrap gap-2">
              {/* Change plan */}
              {['free','starter','pro','enterprise'].map(p => (
                <button
                  key={p}
                  disabled={acting || tenant.plan === p}
                  onClick={() => handleAction('set_plan', p)}
                  className={`text-[10px] font-bold uppercase tracking-widest px-3 py-1.5 rounded-lg border transition-colors
                    ${tenant.plan === p
                      ? 'border-slate-700 text-slate-600 cursor-default'
                      : 'border-slate-700 text-slate-400 hover:border-violet-500 hover:text-violet-400'}`}
                >
                  {p}
                </button>
              ))}

              <div className="flex-1" />

              {/* Suspend / reactivate */}
              {tenant.subscription_status === 'suspended' ? (
                <button
                  disabled={acting}
                  onClick={() => handleAction('set_status', 'active')}
                  className="text-[10px] font-bold uppercase tracking-widest px-3 py-1.5 rounded-lg border border-emerald-700 text-emerald-400 hover:bg-emerald-900/30 transition-colors flex items-center gap-1.5"
                >
                  <CheckCircle size={12} /> Reactivar
                </button>
              ) : (
                <button
                  disabled={acting}
                  onClick={() => handleAction('set_status', 'suspended')}
                  className="text-[10px] font-bold uppercase tracking-widest px-3 py-1.5 rounded-lg border border-rose-800 text-rose-400 hover:bg-rose-900/30 transition-colors flex items-center gap-1.5"
                >
                  <Ban size={12} /> Suspender
                </button>
              )}

              {acting && <Loader2 size={14} className="animate-spin text-slate-500 self-center" />}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
};

// ─── Main Component ───────────────────────────────────────────
export default function SuperAdminDashboard() {
  const [tenants, setTenants]     = useState([]);
  const [botHealth, setBotHealth] = useState([]);
  const [stats, setStats]         = useState(null);
  const [loading, setLoading]     = useState(true);
  const [error, setError]         = useState(null);
  const [search, setSearch]       = useState('');
  const [filterPlan, setFilterPlan]     = useState('all');
  const [filterStatus, setFilterStatus] = useState('all');
  const [lastRefresh, setLastRefresh]   = useState(null);
  const [activeTab, setActiveTab]       = useState('tenants');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [td, bd, sd] = await Promise.all([
        apiFetch('/api/superadmin/tenants'),
        apiFetch('/api/superadmin/bots-health'),
        apiFetch('/api/superadmin/stats'),
      ]);
      setTenants(td.tenants || []);
      setBotHealth(bd.bots || []);
      setStats(sd.stats || null);
      setLastRefresh(new Date());
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const handleAction = async (tenantId, action, value) => {
    await apiFetch('/api/superadmin/tenant-action', {
      method: 'POST',
      body: JSON.stringify({ tenantId, action, value })
    });
    await load();
  };

  const filtered = tenants.filter(t => {
    const q = search.toLowerCase();
    const matchSearch = !q
      || (t.email || '').toLowerCase().includes(q)
      || (t.company_name || '').toLowerCase().includes(q)
      || (t.full_name || '').toLowerCase().includes(q);
    const matchPlan   = filterPlan === 'all' || t.plan === filterPlan;
    const matchStatus = filterStatus === 'all' || t.subscription_status === filterStatus;
    return matchSearch && matchPlan && matchStatus;
  });

  // ── Stat cards ──
  const statCards = stats ? [
    { icon: Users,     label: 'Tenants',         value: stats.total_tenants,    color: 'text-sky-400' },
    { icon: Bot,       label: 'Bots activos',     value: stats.bots_online,      color: 'text-emerald-400' },
    { icon: Activity,  label: 'Msgs hoy',         value: stats.messages_today?.toLocaleString() || '—', color: 'text-violet-400' },
    { icon: AlertTriangle, label: 'Vencidos/Susp',value: stats.at_risk,          color: 'text-rose-400' },
    { icon: TrendingUp,label: 'Pro/Enterprise',   value: stats.paid_tenants,     color: 'text-amber-400' },
  ] : [];

  return (
    <div className="min-h-screen bg-[#080c14] text-white font-mono">
      {/* Header */}
      <div className="border-b border-slate-800 bg-slate-900/50 backdrop-blur px-6 py-4 flex items-center gap-4 sticky top-0 z-20">
        <div className="flex items-center gap-2">
          <Shield size={18} className="text-amber-400" />
          <span className="text-sm font-black uppercase tracking-widest text-amber-400">SuperAdmin</span>
        </div>
        {/* Tab Navigation */}
        <div className="flex items-center gap-1 ml-6">
          {[
            { id: 'tenants', label: 'Tenants', icon: Users },
            { id: 'payments', label: 'Pagos', icon: CreditCard },
          ].map(tab => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest px-3 py-1.5 rounded-lg transition-colors ${
                activeTab === tab.id
                  ? 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              <tab.icon size={12} /> {tab.label}
            </button>
          ))}
        </div>
        <div className="flex-1" />
        {lastRefresh && (
          <span className="text-[10px] text-slate-600">
            Actualizado {lastRefresh.toLocaleTimeString('es')}
          </span>
        )}
        <button
          onClick={load}
          disabled={loading}
          className="p-2 rounded-lg border border-slate-700 text-slate-500 hover:text-slate-300 hover:border-slate-500 transition-colors"
        >
          <RefreshCw size={14} className={loading ? 'animate-spin' : ''} />
        </button>
      </div>

      <div className="max-w-7xl mx-auto px-4 py-8 space-y-8">
        {/* Error */}
        {error && (
          <div className="bg-rose-900/20 border border-rose-800 rounded-xl px-4 py-3 text-rose-400 text-sm flex items-center gap-2">
            <XCircle size={16} /> {error}
          </div>
        )}

        {/* Stat cards */}
        {!loading && stats && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            {statCards.map((s, i) => (
              <motion.div
                key={s.label}
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.06 }}
                className="bg-slate-900/60 border border-slate-800 rounded-2xl px-4 py-4"
              >
                <s.icon size={16} className={`${s.color} mb-2`} />
                <div className={`text-2xl font-black tabular-nums ${s.color}`}>{s.value ?? '—'}</div>
                <div className="text-[10px] text-slate-600 uppercase tracking-widest mt-1">{s.label}</div>
              </motion.div>
            ))}
          </div>
        )}

        {/* Tab Content */}
        {activeTab === 'payments' ? (
          <PaymentConfig />
        ) : (<>

        {/* Filters */}
        <div className="flex flex-wrap gap-3 items-center">
          <div className="relative flex-1 min-w-[200px]">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-600" />
            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Buscar tenant, email..."
              className="w-full bg-slate-900 border border-slate-700 rounded-xl pl-8 pr-4 py-2 text-sm text-slate-300 placeholder-slate-600 focus:outline-none focus:border-slate-500"
            />
          </div>
          <select
            value={filterPlan}
            onChange={e => setFilterPlan(e.target.value)}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-400 focus:outline-none"
          >
            <option value="all">Todos los planes</option>
            {['free','starter','pro','enterprise'].map(p => (
              <option key={p} value={p}>{p}</option>
            ))}
          </select>
          <select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className="bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-sm text-slate-400 focus:outline-none"
          >
            <option value="all">Todos los status</option>
            {['active','cancelled','expired','suspended'].map(s => (
              <option key={s} value={s}>{s}</option>
            ))}
          </select>
          <span className="text-[11px] text-slate-600">
            {filtered.length} / {tenants.length} tenants
          </span>
        </div>

        {/* Tenant list */}
        {loading ? (
          <div className="flex items-center justify-center py-24">
            <Loader2 size={32} className="animate-spin text-slate-600" />
          </div>
        ) : filtered.length === 0 ? (
          <div className="text-center py-20 text-slate-600 text-sm">
            Sin resultados para los filtros aplicados.
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map(t => (
              <TenantRow
                key={t.id}
                tenant={t}
                botHealth={botHealth}
                onAction={handleAction}
              />
            ))}
          </div>
        )}
        </>)}
      </div>
    </div>
  );
}
