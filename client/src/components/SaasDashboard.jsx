import React, { useState, useEffect } from 'react';
import UsoDeMensajes from './UsoDeMensajes';
import { 
  LayoutDashboard, 
  Bot, 
  MessageSquare, 
  Settings, 
  Zap, 
  Shield, 
  Users, 
  BarChart3, 
  LogOut, 
  Plus, 
  MoreVertical,
  Activity,
  CreditCard,
  Target,
  RefreshCw,
  AlertCircle,
  Trash2,
  Send,
  Cloud,
  Book,
  TrendingUp,
  QrCode,
  Sun,
  Moon,
  Cpu,
  Bell,
  ShieldAlert,
  Calendar,
  PhoneCall,
  GraduationCap
} from 'lucide-react';
import EnterpriseAnalytics from './EnterpriseAnalytics';
import BillingTab from './BillingTab';
import ConfigTab from './ConfigTab';
import EnterpriseWizard from './EnterpriseWizard';
import OnboardingFlow from './OnboardingFlow';
import CrmProTab from './CrmProTab';
import TeamTab from './TeamTab';
import InclusiveInsights from './dashboard/InclusiveInsights';
import MyConnectors from './dashboard/MyConnectors';
import AgentActivity from './dashboard/AgentActivity';
import SettingsTab from './SettingsTab';
import LiveChat from './LiveChat';
import BroadcastCampaign from './BroadcastCampaign';
import DialerCampaign from './DialerCampaign';
import KnowledgeBase from './KnowledgeBase';
import WhatsAppConnect from './WhatsAppConnect';
import ManychatConnect from './ManychatConnect';
import ChannelHub from './ChannelHub';
import CustomerSupport from './CustomerSupport';
import AppointmentsTab from './AppointmentsTab';
import CoursesTab from './CoursesTab';
import WelcomeSlidesModal from './WelcomeSlidesModal';

const getAuthHeaders = () => {
  const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
  return {
    'Content-Type': 'application/json',
    ...(token ? { 'Authorization': `Bearer ${token}` } : {})
  };
};

import { LanguageSelector } from './ui/LanguageSelector';
import { ThemeToggle } from './ui/ThemeToggle';
import NotificationBell from './NotificationBell';
import { NavItem } from './ui/EnterpriseUI';
import { supabase } from '../supabaseClient';
import { useTranslation } from 'react-i18next';
import { syncDocumentLanguage } from '../i18n/syncDocumentLanguage';

import apiClient from '../api/apiClient';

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
    transition:'width 0.2s ease',
    overflow:'hidden',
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
    flex:1, padding:'10px 0', overflowY:'auto',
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
    transition:'margin-left 0.2s ease',
  },
  header: {
    background:'var(--bg-surface)',
    borderBottom:'1px solid var(--border)',
    padding:'13px 28px',
    display:'flex', alignItems:'center', justifyContent:'space-between',
    boxShadow:'var(--shadow-xs)',
    position:'sticky', top:0, zIndex:40,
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

// 2 sep 2026: "Plan Closer" -- tenants que solo conectan su propia línea
// de WhatsApp y mandan campañas (ver server/middleware/auth.js's
// enrichWithCloserMode()). Ven el menú COMPLETO a propósito (para que
// conozcan y recomienden el resto del producto) pero solo estas 4
// pestañas muestran contenido real -- el resto cae en <ClosedFeatureLock>.
const CLOSER_ALLOWED_TABS = ['dashboard', 'channels', 'campaigns', 'support'];

const ClosedFeatureLock = ({ label }) => (
  <div className="p-8 flex items-center justify-center min-h-[60vh]">
    <div className="max-w-md text-center bg-[var(--bg-card)] border border-[var(--border)] rounded-[2rem] p-10">
      <div className="w-16 h-16 mx-auto mb-5 rounded-2xl bg-[var(--bg-secondary)] flex items-center justify-center text-[var(--text-secondary)]">
        <Shield size={28} />
      </div>
      <h2 className="text-lg font-black text-[var(--text-primary)] uppercase tracking-wide mb-2">
        {label} — Módulo Bloqueado
      </h2>
      <p className="text-sm text-[var(--text-secondary)] leading-relaxed">
        Tu plan incluye Conectar Canales y Campañas. Este módulo es parte
        de ALEX IO completo — hablá con tu contacto de ventas si querés
        desbloquearlo.
      </p>
    </div>
  </div>
);

const SaasDashboard = ({ isTeamMember = false, isCloserMode = false }) => {
  const { t, i18n } = useTranslation();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [showWizard, setShowWizard] = useState(false);
  const [bots, setBots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedBotId, setSelectedBotId] = useState(null);
  const [theme, setTheme] = useState(document.documentElement.getAttribute('data-theme') || 'onyx');
  const [lang, setLang] = useState(i18n.language || 'es');
  const [userEmail, setUserEmail] = useState('');

  // Persistent config drafts — survives tab navigation
  const [configDrafts, setConfigDrafts] = useState(() => {
    try {
      const saved = localStorage.getItem('alex_config_drafts');
      return saved ? JSON.parse(saved) : {};
    } catch { return {}; }
  });

  // Save drafts to localStorage whenever they change
  useEffect(() => {
    try {
      localStorage.setItem('alex_config_drafts', JSON.stringify(configDrafts));
    } catch {}
  }, [configDrafts]);

  const getConfigDraft = (botId) => {
    if (!botId) return {};
    const bot = bots.find(b => (b.instance_id || b.id) === botId);
    return { ...bot, ...(configDrafts[botId] || {}) };
  };

  const updateConfigDraft = (botId, updater) => {
    setConfigDrafts(prev => {
      const currentDraft = { ...(prev[botId] || {}) };
      const newValues = typeof updater === 'function' ? updater(currentDraft) : updater;
      return { ...prev, [botId]: { ...currentDraft, ...newValues } };
    });
  };

  const [whiteLabelBrand, setWhiteLabelBrand] = useState(null);

  useEffect(() => {
    const email = localStorage.getItem('alex_io_email') || 'Operador Master';
    setUserEmail(email);

    // Apply White Label Branding from JWT if present
    const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
    if (token) {
      try {
        const payload = JSON.parse(atob(token.split('.')[1]));
        if (payload.managedByPartner) {
          setWhiteLabelBrand(payload.managedByPartner);
          const { brand_color } = payload.managedByPartner;
          if (brand_color) {
            document.documentElement.style.setProperty('--brand-color', brand_color);
            document.documentElement.style.setProperty('--accent-color', brand_color);
            document.documentElement.style.setProperty('--primary', brand_color);
          }
        }
      } catch (e) {
        console.warn('Could not parse token for branding:', e.message);
      }
    }
  }, []);

  const handleLogout = () => {
    localStorage.clear();
    sessionStorage.clear();
    window.location.href = '/login';
  };

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
  }, [theme]);

  const toggleTheme = () => setTheme(prev => prev === 'onyx' ? 'silver' : 'onyx');

  const handleLanguageChange = (newLang) => {
    i18n.changeLanguage(newLang);
    syncDocumentLanguage(newLang);
  };

  // Multi-usuario por tenant (ver CLAUDE.md): un miembro de equipo
  // invitado (isTeamMember) opera el dashboard igual que el dueño, salvo
  // Facturación (control financiero) y "Equipo" (solo el dueño invita/
  // revoca) -- ambos filtrados server-side vía requireTenantOwner, esto
  // acá es solo para no mostrar un ítem que de todos modos daría 403.
  const sidebarItems = [
    { id: 'dashboard', label: t('nav.dashboard'), icon: LayoutDashboard },
    { id: 'livechat', label: t('nav.livechat'), icon: MessageSquare },
    { id: 'config', label: '1. Inicializar Bot', icon: Bot },
    { id: 'knowledge', label: '2. Entrenar (RAG)', icon: Book },
    { id: 'channels', label: '3. Conectar Canales', icon: QrCode },
    { id: 'leads', label: t('nav.crm'), icon: Target },
    { id: 'campaigns', label: t('nav.campaigns'), icon: Send },
    { id: 'dialer', label: 'Dialer (Ventas/Cobranzas)', icon: PhoneCall },
    { id: 'appointments', label: '4. Agenda de Citas', icon: Calendar },
    { id: 'courses', label: 'Cursos y Capacitaciones', icon: GraduationCap },
    { id: 'intelligence', label: t('nav.analytics'), icon: BarChart3 },
    { id: 'agent-activity', label: 'Actividad de mis Agentes IA', icon: Activity },
    ...(isTeamMember ? [] : [
      { id: 'team', label: 'Equipo', icon: Users },
      { id: 'billing', label: t('nav.billing'), icon: CreditCard },
    ]),
    { id: 'support', label: 'Atención al Cliente', icon: ShieldAlert },
  ];

  useEffect(() => {
    fetchBots();
  }, []);

  const [connectionStatus, setConnectionStatus] = useState('offline');

  useEffect(() => {
    const checkHealth = async () => {
      try {
        // 4 agosto 2026: era un fetch('/api/status') relativo, inconsistente
        // con el resto del archivo (que usa apiClient, ya resuelve la base
        // URL real del backend vía getPreferredApiBase()/VITE_API_URL).
        await apiClient.get('/api/status');
        setConnectionStatus('online');
      } catch {
        setConnectionStatus('offline');
      }
    };
    checkHealth();
    const interval = setInterval(checkHealth, 30000);
    return () => clearInterval(interval);
  }, []);

  const fetchBots = async () => {
    try {
      setLoading(true);
      setError(null);
      const { data } = await apiClient.get('/api/saas/bots', { retry: 3 });
      const botsList = (data.bots || data || []).filter(b => b && (b.instance_id || b.id) !== 'null');
      setBots(botsList);
      if (botsList.length > 0 && (!selectedBotId || selectedBotId === 'null')) {
        setSelectedBotId(botsList[0].instance_id || botsList[0].id);
      }
    } catch (err) {
      console.error('Error fetching bots:', err);
      setError("Error de conexión con el centro de comando.");
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteBot = async (botId) => {
    if (!window.confirm('¿Estás seguro? Se borrará la configuración.')) return;
    try {
      await apiClient.delete(`/api/saas/bots/${botId}`);
      setBots(bots.filter(b => (b.instance_id || b.id) !== botId));
    } catch (e) {
      alert('Error al eliminar: ' + e.message);
    }
  };

  const renderContent = () => {
    if (isCloserMode && !CLOSER_ALLOWED_TABS.includes(activeTab)) {
      const lockedLabel = sidebarItems.find(i => i.id === activeTab)?.label || 'Este módulo';
      return <ClosedFeatureLock label={lockedLabel} />;
    }
    switch (activeTab) {
      case 'support':
        return <CustomerSupport />;
      case 'intelligence':
        return <EnterpriseAnalytics />;
      case 'agent-activity':
        return <AgentActivity />;
      case 'knowledge':
        return <KnowledgeBase instanceId={selectedBotId} tenantId={localStorage.getItem('alex_io_tenant')} />;
      case 'leads':
        return <CrmProTab />;
      case 'team':
        return <TeamTab />;
      case 'billing':
        return <BillingTab />;
      case 'settings':
        return <SettingsTab />;
      case 'appointments':
        return <AppointmentsTab instanceId={selectedBotId} />;
      case 'courses':
        return <CoursesTab instanceId={selectedBotId} />;
      case 'channels':
        if (!selectedBotId || selectedBotId === 'null') return <NoBotSelected onAction={() => setShowWizard(true)} />;
        const botForChannel = bots.find(b => (b.instance_id || b.id) === selectedBotId);
        return <MyConnectors instanceId={selectedBotId} initialCompanyName={botForChannel?.name || botForChannel?.company_name} />;
      case 'livechat':
        if (!selectedBotId || selectedBotId === 'null') return <NoBotSelected onAction={() => setShowWizard(true)} />;
        return <LiveChat instanceId={selectedBotId} />;
      case 'campaigns':
        if (!selectedBotId || selectedBotId === 'null') return <NoBotSelected onAction={() => setShowWizard(true)} />;
        return <BroadcastCampaign instanceId={selectedBotId} />;
      case 'dialer':
        // Tenant-level (no depende de selectedBotId) -- reusa el número de
        // Telnyx Voice del tenant, no una sesión de WhatsApp puntual.
        return <DialerCampaign />;
      case 'config':
        if (!selectedBotId || selectedBotId === 'null') return <NoBotSelected onAction={() => setShowWizard(true)} />;
        const currentBot = bots.find(b => (b.instance_id || b.id) === selectedBotId);
        const draft = getConfigDraft(selectedBotId);
        return (
          <ConfigTab 
            selected={currentBot} 
            configDraft={draft} 
            connectionStatus={connectionStatus}
            setConfigDraft={(updater) => {
              const newValues = typeof updater === 'function' ? updater(draft) : updater;
              updateConfigDraft(selectedBotId, newValues);
            }}
            onSave={async () => {
              try {
                const saveDraft = getConfigDraft(selectedBotId);
                if (!saveDraft) return;

                const botId = saveDraft.instance_id || saveDraft.id || selectedBotId;
                await apiClient.put(`/api/saas/bots/${botId}`, {
                    name: saveDraft.name || saveDraft.company_name,
                    prompt: saveDraft.customPrompt,
                    voice_enabled: saveDraft.voiceEnabled,
                    voice: saveDraft.voice,
                    provider: saveDraft.provider,
                    industry: saveDraft.industry,
                    objective: saveDraft.objective,
                    target_language: saveDraft.target_language,
                    access_token: saveDraft.accessToken,
                    phone_number_id: saveDraft.phoneNumberId,
                    d360_api_key: saveDraft.d360ApiKey,
                    // 23 julio 2026: se sacaron tiktok_access_token/tiktok_seller_id,
                    // y 19 agosto 2026 discord_token, de este payload -- el backend
                    // (PUT /bots/:id) solo lee las variantes camelCase, así que estas
                    // claves snake_case nunca hicieron nada. TikTok y Discord reales
                    // se conectan desde el Centro de Canales (TikTokConnect/
                    // DiscordConnect -> /channel-credentials).
                    manychat_token: saveDraft.manychatToken,
                    hotLeadCriteria: saveDraft.hotLeadCriteria || null,
                    hubspotAccessToken: saveDraft.hubspotAccessToken,
                    ghlApiKey: saveDraft.ghlApiKey
                });

                // 17 julio 2026: fetchBots() no se esperaba antes de borrar el draft
                // local ni de mostrar el alert() -- alert() bloquea el hilo principal
                // del navegador (incluida la resolución de promesas pendientes), así
                // que el GET /bots con los datos frescos quedaba en pausa mientras el
                // usuario veía el mensaje de éxito. Al cerrar el alert, React recién
                // ahí pintaba el draft ya borrado usando el `bots` VIEJO (sin el token
                // recién guardado) -- el campo se veía vacío/revertido aunque el guardado
                // en el servidor sí había funcionado (confirmado con una prueba real
                // PUT+GET contra producción). Se espera fetchBots() ANTES de borrar el
                // draft y mostrar el alert, para que `bots` ya tenga el dato fresco.
                await fetchBots();
                setConfigDrafts(prev => {
                  const next = { ...prev };
                  delete next[selectedBotId];
                  return next;
                });
                alert('Configuración sincronizada exitosamente.');
              } catch (e) {
                alert('Error al guardar: ' + e.message);
                throw e; // 17 julio 2026: re-lanzar para que ConfigTab.jsx sepa
                // que el guardado falló y no muestre el ✓ de confirmación
                // como si hubiera funcionado.
              }
            }}
          />
        );
      case 'dashboard':
        const totalMessages = 12400; // Simulated for demo
        return (
          <div className="p-8 space-y-8 animate-in fade-in duration-700">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-6">
              <div>
                <div className="flex items-center gap-3 mb-2">
                    <span className="px-2 py-0.5 bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 rounded text-[9px] font-black uppercase tracking-widest">SRE_COMMAND_CENTER_V6.0</span>
                </div>
                <h1 className="text-4xl font-black text-[var(--text-primary)] tracking-tighter uppercase italic" style={{ fontFamily: 'var(--font-title)' }}>
                  {t('dashboard.title')} <span className="text-[var(--accent-gold)] drop-shadow-[0_0_15px_var(--accent-gold-glow)]">🔱</span>
                </h1>
                <p className="text-[var(--text-secondary)] mt-2 text-lg">{t('dashboard.subtitle')}</p>
              </div>
              <div className="flex gap-4">
                  <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-2xl px-6 py-4 shadow-xl">
                      <p className="text-[10px] font-black text-slate-500 uppercase tracking-[0.2em] mb-1">{t('dashboard.neuralLoad')}</p>
                      <div className="flex items-center gap-3">
                          <span className="text-2xl font-black text-[var(--text-primary)]">{(totalMessages / 1000).toFixed(1)}k</span>
                          <TrendingUp size={16} className="text-emerald-500" />
                      </div>
                  </div>
                  <button 
                    onClick={() => setShowWizard(true)}
                    className="flex items-center gap-3 px-8 py-4 bg-gradient-to-r from-[var(--accent-gold)] to-[var(--accent-gold-hover)] text-white rounded-2xl font-black uppercase tracking-widest transition-all shadow-2xl shadow-gold-600/30 active:scale-95 group border-none"
                  >
                    <Plus size={20} className="group-hover:rotate-90 transition-transform" />
                    {t('dashboard.initAgent')}
                  </button>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
                {[
                    { label: 'Precisión AI', value: '98.4%', icon: Zap, color: 'text-amber-400', sub: 'Cascade 3.0' },
                    { label: 'Latencia', value: '1.2s', icon: Activity, color: 'text-blue-400', sub: 'Edge' },
                    { label: 'Leads', value: '428', icon: Target, color: 'text-rose-400', sub: 'Intent' },
                    { label: 'Uptime', value: '100%', icon: Shield, color: 'text-emerald-400', sub: 'SRE' }
                ].map((stat, i) => (
                    <div key={i} className="p-5 rounded-[2rem] bg-[var(--bg-card)] border border-[var(--border)] hover:border-indigo-500/30 transition-all">
                        <div className="flex items-center gap-3 mb-3">
                            <div className={`p-2 rounded-xl bg-slate-800 ${stat.color}`}>
                                <stat.icon size={18} />
                            </div>
                            <span className="text-[10px] font-black text-[var(--text-secondary)] uppercase tracking-widest">{stat.label}</span>
                        </div>
                        <div className="text-2xl font-black text-[var(--text-primary)]">{stat.value}</div>
                    </div>
                ))}
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-8 mb-8 mt-4">
                <div className="md:col-span-1">
                    <InclusiveInsights />
                </div>
            </div>

            {loading ? (
              <div className="flex flex-col items-center justify-center py-20">
                <RefreshCw className="animate-spin text-indigo-500 mb-4" size={48} />
                <p className="text-[var(--text-secondary)] font-black uppercase tracking-widest text-xs">Sincronizando...</p>
              </div>
            ) : bots.length === 0 ? (
              <div className="text-center py-20 bg-[var(--bg-card)] rounded-[3rem] border border-[var(--border)]">
                <p className="text-[var(--text-secondary)] mb-6">{t('dashboard.noBots')}</p>
                <button onClick={() => setShowWizard(true)} className="px-8 py-3 bg-indigo-600 text-white rounded-xl font-bold">{t('dashboard.initAgent')}</button>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
                {bots.map((bot) => (
                  <div 
                    key={bot.id} 
                    onClick={() => setSelectedBotId(bot.instance_id || bot.id)}
                    className={`group bg-[var(--bg-card)] border-2 ${selectedBotId === (bot.instance_id || bot.id) ? 'border-indigo-500' : 'border-[var(--border)]'} rounded-[3rem] p-8 hover:border-indigo-500/40 transition-all cursor-pointer relative`}
                  >
                    <div className="flex justify-between items-start mb-8">
                      <div className="flex items-center gap-5">
                        <div className="w-16 h-16 rounded-[1.5rem] bg-[var(--bg-secondary)] flex items-center justify-center text-indigo-400 border border-[var(--border)]">
                          <Bot size={32} />
                        </div>
                        <div>
                          <h3 className="text-xl font-black text-[var(--text-primary)] tracking-tighter uppercase italic">{bot.name}</h3>
                          <span className="text-[10px] text-[var(--text-secondary)] uppercase font-bold tracking-widest">{bot.industry}</span>
                        </div>
                      </div>
                    </div>
                    <div className="flex gap-4">
                      <button onClick={() => setActiveTab('config')} className="flex-1 py-4 bg-indigo-600 text-white rounded-2xl text-[10px] font-black uppercase tracking-widest">{t('nav.manage')}</button>
                      <button onClick={() => handleDeleteBot(bot.id)} className="p-4 bg-[var(--bg-secondary)] text-[var(--text-secondary)] hover:text-rose-500 rounded-2xl border border-[var(--border)]"><Trash2 size={20} /></button>
                    </div>
                  </div>
                ))}
                {/* 23 agosto 2026: antes, la única forma de crear un bot
                    nuevo era el botón "Inicializar Agente" pegado arriba
                    del todo, junto a "Carga Neural Total" -- con 1+ bots
                    ya creados, scrollear hasta las tarjetas lo deja fuera
                    de vista y no queda ningún otro lugar visible para
                    agregar uno (confirmado con captura real de un tenant
                    real). Se agrega esta tarjeta al final de la grilla,
                    mismo lugar donde el usuario ya está mirando. */}
                <button
                  onClick={() => setShowWizard(true)}
                  className="flex flex-col items-center justify-center gap-4 bg-transparent border-2 border-dashed border-[var(--border)] rounded-[3rem] p-8 hover:border-indigo-500/60 hover:bg-[var(--bg-card)] transition-all min-h-[180px]"
                >
                  <div className="w-16 h-16 rounded-[1.5rem] bg-indigo-500/10 flex items-center justify-center text-indigo-400 border border-indigo-500/20">
                    <Plus size={32} />
                  </div>
                  <span className="text-sm font-black text-[var(--text-secondary)] uppercase tracking-widest">{t('dashboard.initAgent')}</span>
                </button>
              </div>
            )}
          </div>
        );
    }
  };

  const isCrmTab = activeTab === 'leads';

  return (
    <div style={LAYOUT.wrapper}>
      <WelcomeSlidesModal />
      {/* Sidebar */}
      <div style={{ ...LAYOUT.sidebar, width: isCrmTab ? 64 : 230 }}>
        {/* Logo */}
        <div style={LAYOUT.sidebarLogo}>
          <div style={LAYOUT.sidebarLogoMark}>🤖</div>
          {!isCrmTab && (
            <div style={LAYOUT.sidebarLogoText}>
              {whiteLabelBrand ? whiteLabelBrand.brandName : <>ALEX <span style={{ color: 'var(--accent)' }}>IO</span></>}
            </div>
          )}
        </div>

        {/* Navigation */}
        <div style={LAYOUT.sidebarNav}>
          {sidebarItems.map((item) => (
            <NavItem
              key={item.id}
              icon={<item.icon size={16} />}
              label={item.label}
              active={activeTab === item.id}
              onClick={() => setActiveTab(item.id)}
              collapsed={isCrmTab}
            />
          ))}
        </div>

        {/* Footer */}
        <div style={LAYOUT.sidebarFooter}>
          <div style={LAYOUT.avatar}>
            {userEmail?.charAt(0).toUpperCase()}
          </div>
          {!isCrmTab && (
          <div style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden' }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--sidebar-text-active)', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
              {userEmail?.split('@')[0]}
            </span>
            <span style={{ fontSize: 9, color: 'var(--sidebar-text)' }}>Master Operator</span>
          </div>
          )}
          <button
            onClick={handleLogout}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'var(--sidebar-text)',
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              padding: 4,
              borderRadius: 4,
              transition: 'color var(--t)',
            }}
            onMouseEnter={e => e.currentTarget.style.color = 'var(--danger)'}
            onMouseLeave={e => e.currentTarget.style.color = 'var(--sidebar-text)'}
            title={t('nav.logout')}
          >
            <LogOut size={16} />
          </button>
        </div>
      </div>

      {/* Content */}
      <div style={{ ...LAYOUT.content, marginLeft: isCrmTab ? 64 : 230 }}>
        {/* Header */}
        <header style={LAYOUT.header}>
          <h2 style={LAYOUT.headerTitle}>
            {sidebarItems.find(i => i.id === activeTab)?.label || 'Dashboard'}
          </h2>
          
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <NotificationBell onNavigate={(tab, instanceId) => {
              if (tab) setActiveTab(tab);
              if (instanceId) setSelectedBotId(instanceId);
            }} />
            <ThemeToggle />
            <LanguageSelector />
            
            {/* Bot Selector */}
            <div style={{
              display: 'flex',
              alignItems: 'center',
              gap: 8,
              background: 'var(--bg-surface)',
              padding: '6px 12px',
              borderRadius: 'var(--radius-md)',
              border: '1px solid var(--border)',
            }}>
              <Bot size={16} style={{ color: 'var(--accent)' }} />
              <select
                value={selectedBotId || ''}
                onChange={(e) => setSelectedBotId(e.target.value)}
                style={{
                  background: 'transparent',
                  border: 'none',
                  fontSize: 11,
                  fontWeight: 600,
                  color: 'var(--text-primary)',
                  outline: 'none',
                  cursor: 'pointer',
                  fontFamily: 'var(--font-sans)',
                }}
              >
                <option value="" style={{ background: 'var(--bg-surface)' }}>Seleccionar Agente...</option>
                {bots.map((b) => (
                  <option key={b.id} value={b.instance_id || b.id} style={{ background: 'var(--bg-surface)' }}>{b.name}</option>
                ))}
              </select>
              {/* 23 agosto 2026: "1. Inicializar Bot" en el sidebar en
                  realidad abre la edicion del bot ya seleccionado (case
                  'config' -> ConfigTab de selectedBotId), no crea uno
                  nuevo -- confirmado por captura real del usuario
                  ("si le doy a iniciar bot me trae el que ya tengo para
                  modificar"). Este "+" vive en el header persistente
                  (se renderiza en TODAS las pestañas, no solo Command
                  Center) para que siempre haya una forma inequívoca de
                  crear un bot nuevo sin depender de en qué pantalla o
                  scroll esté el usuario. */}
              <button
                onClick={() => setShowWizard(true)}
                title="Crear otro bot"
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 22,
                  height: 22,
                  borderRadius: '50%',
                  border: 'none',
                  background: 'var(--accent)',
                  color: '#fff',
                  cursor: 'pointer',
                  flexShrink: 0,
                }}
              >
                <Plus size={14} />
              </button>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main style={LAYOUT.mainPadding}>
            {/* 14 dic 2026: contador de mensajes visible desde el dashboard. */}
            <div className="mb-4"><UsoDeMensajes /></div>
          {renderContent()}
        </main>
      </div>

      {/* Wizard Modal */}
      {showWizard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6 bg-slate-950">
          <div className="absolute inset-0" onClick={() => setShowWizard(false)} />
          <div className="relative w-full max-w-4xl bg-[var(--bg-primary)] border border-[var(--border)] rounded-[3rem] shadow-2xl overflow-hidden animate-in zoom-in-95 duration-500">
            <div className="absolute top-8 right-8 z-20">
              <button 
                onClick={() => setShowWizard(false)}
                className="p-3 bg-slate-800 hover:bg-slate-700 rounded-full text-slate-500 transition-colors border border-[var(--border)]"
              >
                <Plus size={24} className="rotate-45" />
              </button>
            </div>
            <div className="max-h-[85vh] overflow-y-auto custom-scrollbar">
              <EnterpriseWizard 
                onSave={async (data) => {
                  try {
                    const payload = {
                      name: data.botName || 'Nuevo Bot',
                      prompt: data.systemPrompt || `Eres un asistente experto.`,
                      tone: data.tone || 'professional',
                      industry: data.industry || 'general',
                      objective: data.goal || 'assist customers',
                      voice_enabled: data.voiceEnabled === true,
                      voice: data.voice || 'onyx',
                      channel: data.provider || 'baileys',
                      target_language: data.targetLanguage || 'es',
                      accessToken: data.accessToken,
                      metaPhoneNumberId: data.metaPhoneNumberId,
                      d360ApiKey: data.d360ApiKey,
                      manychatToken: data.manychatToken,
                      identity: data.botName,
                      strategy: data.salesStyle || 'consultive'
                    };

                    const { data: result } = await apiClient.post('/api/saas/bots', payload);

                    setShowWizard(false); 
                    fetchBots();
                    alert(`Agente "${result.bot?.name || payload.name}" inicializado correctamente.`);
                  } catch (e) {
                    console.error('Error creating bot:', e);
                    const reason = e.response?.data?.reason;
                    const detail = e.response?.data?.details || e.response?.data?.error || e.message;
                    const code = e.response?.data?.code;
                    const status = e.response?.status;
                    const debugMessage = [
                      status ? `HTTP ${status}` : null,
                      code ? `code=${code}` : null,
                      reason ? `reason=${reason}` : null,
                      detail ? `details=${detail}` : null
                    ].filter(Boolean).join(' | ');
                    alert('Error al crear bot: ' + debugMessage);
                  }
                }}
                onCancel={() => setShowWizard(false)}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

const NoBotSelected = ({ onAction }) => (
  <div className="flex flex-col items-center justify-center h-[60vh] text-center p-10 animate-in fade-in zoom-in-95 duration-700">
    <div className="w-24 h-24 bg-indigo-500/10 rounded-[2.5rem] flex items-center justify-center mb-8 border border-indigo-500/20 shadow-2xl shadow-indigo-500/10">
      <Bot size={48} className="text-indigo-400" />
    </div>
    <h2 className="text-3xl font-black text-[var(--text-primary)] uppercase tracking-tighter mb-4">Módulo en espera de comando</h2>
    <p className="text-[var(--text-secondary)] max-w-md mx-auto mb-10 text-lg leading-relaxed">Este módulo requiere un agente activo para operar. Selecciona un cerebro en el menú superior o inicializa uno nuevo para continuar.</p>
    <button 
      onClick={onAction}
      className="px-10 py-5 bg-gradient-to-r from-indigo-600 to-indigo-500 hover:from-indigo-500 hover:to-indigo-400 text-white rounded-3xl font-black uppercase tracking-widest transition-all shadow-xl shadow-indigo-600/20 active:scale-95"
    >
      Desplegar Nuevo Agente
    </button>
  </div>
);

export default SaasDashboard;
