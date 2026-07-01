import React, { useState, useEffect, useCallback } from 'react';
import { Shield, Users, Server, Activity, DollarSign, Megaphone, Loader2, Settings } from 'lucide-react';
import { ThemeToggle } from './ui/ThemeToggle';
import { LanguageSelector } from './ui/LanguageSelector';
import api from '../api';

// Nuevos componentes modulares
import MetricsOverview from './superadmin/MetricsOverview';
import BillingAdmin from './superadmin/BillingAdmin';
import ControlCenter from './superadmin/ControlCenter';
import WorkerManager from './superadmin/WorkerManager';
import TenantManager from './superadmin/TenantManager';
import BotStatus from './superadmin/BotStatus';
import AICostTracker from './superadmin/AICostTracker';
import CampaignAudit from './superadmin/CampaignAudit';
import EnterpriseMeta from './superadmin/EnterpriseMeta';
import SystemHealth from './superadmin/SystemHealth';
import PartnerManager from './superadmin/PartnerManager';
import WhiteLabelManager from './superadmin/WhiteLabelManager';
import ConnectorManager from './superadmin/ConnectorManager';
export default function SuperAdminDashboard() {
  const [activeTab, setActiveTab] = useState('metrics');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // Data states
  const [workers, setWorkers] = useState([]);
  const [tenants, setTenants] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [aiCosts, setAiCosts] = useState([]);
  const [campaigns, setCampaigns] = useState([]);

  // Fetch functions
  const fetchWorkers = async () => {
    try {
      const { data } = await api.get('/api/admin/workers');
      setWorkers(data.workers || data.data || []);
    } catch (err) {
      console.warn('[SuperAdmin] fetchWorkers failed:', err.message);
    }
  };

  const fetchTenants = async () => {
    try {
      const { data } = await api.get('/api/superadmin/tenants');
      setTenants(data.tenants || data.data || []);
    } catch (err) {
      console.warn('[SuperAdmin] fetchTenants failed:', err.message);
    }
  };

  const fetchSessions = async () => {
    try {
      const { data } = await api.get('/api/superadmin/bots-health');
      setSessions(data.bots || data.data || []);
    } catch (err) {
      console.warn('[SuperAdmin] fetchSessions failed:', err.message);
    }
  };

  const fetchAiCosts = async () => {
    try {
      const { data } = await api.get('/api/superadmin/ai-costs-detail');
      setAiCosts(data.costs || data.data || []);
    } catch (err) {
      console.warn('[SuperAdmin] fetchAiCosts failed:', err.message);
    }
  };

  const fetchCampaigns = async () => {
    try {
      const { data } = await api.get('/api/admin/campaigns');
      setCampaigns(data.campaigns || data.data || []);
    } catch (err) {
      console.warn('[SuperAdmin] fetchCampaigns failed:', err.message);
    }
  };

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      await Promise.all([
        fetchWorkers(),
        fetchTenants(),
        fetchSessions(),
        fetchAiCosts(),
        fetchCampaigns()
      ]);
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Error cargando datos del SuperAdmin');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // Sidebar navigation items
  const navItems = [
    { id: 'metrics',        label: 'Resumen',           icon: Activity },
    { id: 'billing',        label: '💰 Billing',         icon: DollarSign },
    { id: 'control_center', label: '🎛️ Control Center',  icon: Settings },
    { id: 'workers',        label: 'Infraestructura',    icon: Server },
    { id: 'tenants',        label: 'Clientes',           icon: Users },
    { id: 'partners',       label: '🤝 Partners / Agencias', icon: Users },
    { id: 'whitelabel',     label: '🏢 White Label',     icon: Users },
    { id: 'bots',           label: 'Bots en Vivo',       icon: Activity },
    { id: 'costs',          label: 'Costos IA',          icon: DollarSign },
    { id: 'campaigns',      label: 'Campañas',           icon: Megaphone },
    { id: 'meta',           label: 'Enterprise / Meta',  icon: Shield },
    { id: 'connectors',     label: '🔌 Conectores',       icon: Activity },
    { id: 'health',         label: 'Errores / Salud',    icon: Activity }
  ];

  if (loading && tenants.length === 0) {
    return (
      <div className="min-h-screen bg-[#080c14] flex items-center justify-center">
        <Loader2 size={40} className="animate-spin text-amber-500" />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#080c14] text-white flex flex-col md:flex-row">
      {/* Sidebar */}
      <aside className="w-full md:w-64 bg-slate-900 border-r border-slate-800 flex flex-col">
        <div className="p-6 border-b border-slate-800 flex items-center gap-3">
          <Shield size={24} className="text-amber-500" />
          <h1 className="text-xl font-black tracking-widest text-amber-500 uppercase">SuperAdmin</h1>
          <div className="ml-auto flex items-center gap-2 hidden md:flex">
            <ThemeToggle />
            <LanguageSelector />
          </div>
        </div>
        <nav className="flex-1 p-4 space-y-2 overflow-y-auto">
          {navItems.map(item => {
            const Icon = item.icon;
            const isActive = activeTab === item.id;
            
            // Notification badges (e.g., pending campaigns)
            let badge = null;
            if (item.id === 'campaigns') {
              const pending = campaigns.filter(c => c.status === 'pending').length;
              if (pending > 0) badge = <span className="bg-yellow-500 text-black text-[10px] px-1.5 py-0.5 rounded-full font-bold ml-auto">{pending}</span>;
            }

            return (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-lg text-sm font-bold tracking-wide transition-all ${
                  isActive 
                  ? 'bg-amber-500/10 text-amber-500 border border-amber-500/30' 
                  : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                }`}
              >
                <Icon size={18} />
                {item.label}
                {badge}
              </button>
            );
          })}
        </nav>
        <div className="p-4 border-t border-slate-800 text-xs text-slate-500 text-center">
          ALEX IO OS v5.0
        </div>
      </aside>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto p-8">
        {error && (
          <div className="bg-rose-900/50 border border-rose-800 text-rose-300 p-4 rounded-lg mb-6">
            <strong>Error:</strong> {error}
          </div>
        )}

        <div className="max-w-6xl mx-auto space-y-6">
          {activeTab === 'metrics'        && <MetricsOverview tenants={tenants} workers={workers} aiCosts={aiCosts} />}
          {activeTab === 'billing'        && <BillingAdmin />}
          {activeTab === 'control_center' && <ControlCenter />}
          {activeTab === 'workers'        && <WorkerManager workers={workers} fetchWorkers={fetchWorkers} />}
          {activeTab === 'tenants'        && <TenantManager tenants={tenants} workers={workers} fetchTenants={fetchTenants} />}
          {activeTab === 'partners'       && <PartnerManager />}
          {activeTab === 'whitelabel'     && <WhiteLabelManager />}
          {activeTab === 'bots'           && <BotStatus sessions={sessions} fetchSessions={fetchSessions} />}
          {activeTab === 'costs'          && <AICostTracker aiCosts={aiCosts} />}
          {activeTab === 'campaigns'      && <CampaignAudit campaigns={campaigns} fetchCampaigns={fetchCampaigns} />}
          {activeTab === 'meta'           && <EnterpriseMeta tenants={tenants} />}
          {activeTab === 'connectors'     && <ConnectorManager />}
          {activeTab === 'health'         && <SystemHealth />}
        </div>
      </main>
    </div>
  );
}
