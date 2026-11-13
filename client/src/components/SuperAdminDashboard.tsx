import React, { useState, useEffect, useCallback } from 'react';
import { Shield, Users, Server, Activity, DollarSign, Megaphone, Loader2, Settings, Search } from 'lucide-react';
import { ThemeToggle } from './ui/ThemeToggle';
import { LanguageSelector } from './ui/LanguageSelector';
import { NavItem } from './ui/EnterpriseUI';

const LAYOUT = {
  wrapper: {
    display:'flex', minHeight:'100vh',
    fontFamily:'var(--font-sans)',
    background:'var(--bg-base)',
    color:'var(--text-primary)',
  },
  sidebar: {
    width:230,
    minHeight:'100vh',
    background:'var(--sidebar-bg)',
    display:'flex', flexDirection:'column',
    position:'fixed', top:0, left:0, bottom:0,
    zIndex:50,
    borderRight:'1px solid var(--sidebar-border)',
  },
  sidebarLogo: {
    padding:'20px 16px 16px',
    borderBottom:'1px solid var(--sidebar-border)',
    display:'flex', alignItems:'center', gap:10,
  },
  sidebarLogoMark: {
    width:30, height:30, borderRadius:8,
    background:'var(--accent)',
    display:'flex', alignItems:'center', justifyContent:'center',
    color:'white', fontSize:15, fontWeight:800, flexShrink:0,
  },
  sidebarLogoText: {
    color:'var(--sidebar-text-active)',
    fontSize:14, fontWeight:800, letterSpacing:'-0.3px',
  },
  sidebarNav: {
    flex:1, padding:'10px 0', overflowY:'auto' as const,
  },
  sidebarFooter: {
    padding:'14px 16px',
    borderTop:'1px solid var(--sidebar-border)',
    display:'flex', alignItems:'center', gap:10,
  },
  avatar: {
    width:30, height:30, borderRadius:'50%',
    background:'var(--accent)',
    display:'flex', alignItems:'center', justifyContent:'center',
    color:'white', fontSize:12, fontWeight:700, flexShrink:0,
  },
  content: {
    flex:1, marginLeft:230,
    display:'flex', flexDirection:'column', minHeight:'100vh',
  },
  header: {
    background:'var(--bg-surface)',
    borderBottom:'1px solid var(--border)',
    padding:'13px 28px',
    display:'flex', alignItems:'center', justifyContent:'space-between',
    boxShadow:'var(--shadow-xs)',
    position:'sticky' as const, top:0, zIndex:40,
  },
  headerTitle: {
    fontSize:15, fontWeight:800,
    color:'var(--text-primary)', margin:0, letterSpacing:'-0.3px',
  },
  statsGrid: {
    display:'grid',
    gridTemplateColumns:'repeat(4, minmax(0,1fr))',
    gap:12,
  },
  mainPadding: {
    padding:'20px 28px',
  },
};
import api from '../api';

// Nuevos componentes modulares
import MetricsOverview from './superadmin/MetricsOverview';
import BillingAdmin from './superadmin/BillingAdmin';
import ControlCenter from './superadmin/ControlCenter';
import WorkerManager from './superadmin/WorkerManager';
import TenantManager from './superadmin/TenantManager';
import AccountManager from './superadmin/AccountManager';
import BotStatus from './superadmin/BotStatus';
import AICostTracker from './superadmin/AICostTracker';
import CampaignAudit from './superadmin/CampaignAudit';
import EnterpriseMeta from './superadmin/EnterpriseMeta';
import SystemHealth from './superadmin/SystemHealth';
import PartnerManager from './superadmin/PartnerManager';
import ConnectorManager from './superadmin/ConnectorManager';
import GlobalConnectorConfig from './superadmin/GlobalConnectorConfig';
import WhiteLabelManager from './superadmin/WhiteLabelManager';
import SandalphonPanel from './superadmin/SandalphonPanel';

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
    { id: 'strategic_accounts', label: '🎯 Cuentas Estratégicas', icon: Users },
    { id: 'partners',       label: '🤝 Partners / Agencias', icon: Users },
    { id: 'whitelabel',     label: '🏢 White Label',     icon: Users },
    { id: 'bots',           label: 'Bots en Vivo',       icon: Activity },
    { id: 'costs',          label: 'Costos IA',          icon: DollarSign },
    { id: 'campaigns',      label: 'Campañas',           icon: Megaphone },
    { id: 'meta',           label: 'Enterprise / Meta',  icon: Shield },
    { id: 'connectors',     label: '🔌 Conectores Tenants', icon: Activity },
    { id: 'global_connectors', label: '🛡️ Conectores Globales', icon: Shield },
    { id: 'sandalphon',     label: '🔎 Prospección (Sandalphon)', icon: Search },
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
    <div style={LAYOUT.wrapper}>
      {/* Sidebar */}
      <div style={LAYOUT.sidebar}>
        {/* Logo */}
        <div style={LAYOUT.sidebarLogo}>
          <div style={LAYOUT.sidebarLogoMark}>🛡️</div>
          <div style={LAYOUT.sidebarLogoText}>
            SUPER<span style={{ color: 'var(--accent)' }}>ADMIN</span>
          </div>
        </div>

        {/* Navigation */}
        <div style={LAYOUT.sidebarNav}>
          {navItems.map((item) => {
            const Icon = item.icon;
            let badge = undefined;
            if (item.id === 'campaigns') {
              const pending = campaigns.filter(c => c.status === 'pending').length;
              if (pending > 0) badge = String(pending);
            }
            return (
              <NavItem
                key={item.id}
                icon={<Icon size={16} />}
                label={item.label}
                active={activeTab === item.id}
                onClick={() => setActiveTab(item.id)}
                badge={badge}
              />
            );
          })}
        </div>

        {/* Footer */}
        <div style={LAYOUT.sidebarFooter}>
          <div style={LAYOUT.avatar}>S</div>
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--sidebar-text-active)', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
              Super Operator
            </span>
            <span style={{ fontSize: 9, color: 'var(--sidebar-text)' }}>OS v5.0</span>
          </div>
        </div>
      </div>

      {/* Content */}
      <div style={LAYOUT.content}>
        {/* Header */}
        <header style={LAYOUT.header}>
          <h2 style={LAYOUT.headerTitle}>
            {navItems.find(i => i.id === activeTab)?.label || 'SuperAdmin Dashboard'}
          </h2>
          
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <ThemeToggle />
            <LanguageSelector />
          </div>
        </header>

        {/* Main Content */}
        <main style={LAYOUT.mainPadding}>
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
            {activeTab === 'strategic_accounts' && <AccountManager tenants={tenants} />}
            {activeTab === 'partners'       && <PartnerManager />}
            {activeTab === 'whitelabel'     && <WhiteLabelManager />}
            {activeTab === 'bots'           && <BotStatus sessions={sessions} fetchSessions={fetchSessions} />}
            {activeTab === 'costs'          && <AICostTracker aiCosts={aiCosts} />}
            {activeTab === 'campaigns'      && <CampaignAudit campaigns={campaigns} fetchCampaigns={fetchCampaigns} />}
            {activeTab === 'meta'           && <EnterpriseMeta tenants={tenants} />}
            {activeTab === 'connectors'     && <ConnectorManager />}
            {activeTab === 'global_connectors' && <GlobalConnectorConfig />}
            {activeTab === 'sandalphon'      && <SandalphonPanel />}
            {activeTab === 'health'         && <SystemHealth />}
          </div>
        </main>
      </div>
    </div>
  );
}
