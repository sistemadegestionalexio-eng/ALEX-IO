import React, { useState, useEffect } from 'react';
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
  Calendar
} from 'lucide-react';
import EnterpriseAnalytics from './EnterpriseAnalytics';
import BillingTab from './BillingTab';
import ConfigTab from './ConfigTab';
import EnterpriseWizard from './EnterpriseWizard';
import OnboardingFlow from './OnboardingFlow';
import CrmProTab from './CrmProTab';
import InclusiveInsights from './dashboard/InclusiveInsights';
import SettingsTab from './SettingsTab';
import LiveChat from './LiveChat';
import BroadcastCampaign from './BroadcastCampaign';
import KnowledgeBase from './KnowledgeBase';
import WhatsAppConnect from './WhatsAppConnect';
import ManychatConnect from './ManychatConnect';
import ChannelHub from './ChannelHub';
import CustomerSupport from './CustomerSupport';
import AppointmentsTab from './AppointmentsTab';
import { t, setLanguage, getCurrentLanguage, supportedLanguages } from '../i18n/translations';

const getAuthHeaders = () => {
  const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
  return {
    'Content-Type': 'application/json',
    ...(token ? { 'Authorization': `Bearer ${token}` } : {})
  };
};

import { LanguageSelector } from './ui/LanguageSelector';
import { ThemeToggle } from './ui/ThemeToggle';
import { supabase } from '../supabaseClient';
import { useTranslation } from 'react-i18next';

import apiClient from '../api/apiClient';

const SaasDashboard = () => {
  const { t } = useTranslation();
  const [activeTab, setActiveTab] = useState('dashboard');
  const [showWizard, setShowWizard] = useState(false);
  const [bots, setBots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedBotId, setSelectedBotId] = useState(null);
  const [theme, setTheme] = useState(document.documentElement.getAttribute('data-theme') || 'onyx');
  const [lang, setLang] = useState(getCurrentLanguage());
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
    setLanguage(newLang);
    setLang(newLang);
    window.location.reload(); // Reload to refresh all translations in the tree
  };

  const sidebarItems = [
    { id: 'dashboard', label: t('nav.dashboard'), icon: LayoutDashboard },
    { id: 'livechat', label: t('nav.livechat'), icon: MessageSquare },
    { id: 'config', label: '1. Inicializar Bot', icon: Bot },
    { id: 'knowledge', label: '2. Entrenar (RAG)', icon: Book },
    { id: 'channels', label: '3. Conectar Canales', icon: QrCode },
    { id: 'leads', label: t('nav.crm'), icon: Target },
    { id: 'campaigns', label: t('nav.campaigns'), icon: Send },
    { id: 'appointments', label: '4. Agenda de Citas', icon: Calendar },
    { id: 'intelligence', label: t('nav.analytics'), icon: BarChart3 },
    { id: 'billing', label: t('nav.billing'), icon: CreditCard },
    { id: 'support', label: 'Atención al Cliente', icon: ShieldAlert },
  ];

  useEffect(() => {
    fetchBots();
  }, []);

  const [connectionStatus, setConnectionStatus] = useState('offline');

  useEffect(() => {
    const checkHealth = async () => {
      try {
        const res = await fetch('/api/status');
        if (res.ok) setConnectionStatus('online');
        else setConnectionStatus('offline');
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
    switch (activeTab) {
      case 'support':
        return <CustomerSupport />;
      case 'intelligence':
        return <EnterpriseAnalytics />;
      case 'knowledge':
        return <KnowledgeBase instanceId={selectedBotId} tenantId={localStorage.getItem('alex_io_tenant')} />;
      case 'leads':
        return <CrmProTab />;
      case 'billing':
        return <BillingTab />;
      case 'settings':
        return <SettingsTab />;
      case 'appointments':
        return <AppointmentsTab instanceId={selectedBotId} />;
      case 'channels':
        if (!selectedBotId || selectedBotId === 'null') return <NoBotSelected onAction={() => setShowWizard(true)} />;
        const botForChannel = bots.find(b => (b.instance_id || b.id) === selectedBotId);
        return <ChannelHub instanceId={selectedBotId} initialCompanyName={botForChannel?.name || botForChannel?.company_name} />;
      case 'livechat':
        if (!selectedBotId || selectedBotId === 'null') return <NoBotSelected onAction={() => setShowWizard(true)} />;
        return <LiveChat instanceId={selectedBotId} />;
      case 'campaigns':
        if (!selectedBotId || selectedBotId === 'null') return <NoBotSelected onAction={() => setShowWizard(true)} />;
        return <BroadcastCampaign instanceId={selectedBotId} />;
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
                    discord_token: saveDraft.discordToken,
                    tiktok_access_token: saveDraft.tiktokAccessToken,
                    tiktok_seller_id: saveDraft.tiktokSellerId,
                    manychat_token: saveDraft.manychatToken
                });

                // Clear draft after successful save (use server data)
                setConfigDrafts(prev => {
                  const next = { ...prev };
                  delete next[selectedBotId];
                  return next;
                });
                fetchBots();
                alert('Configuración sincronizada exitosamente.');
              } catch (e) {
                alert('Error al guardar: ' + e.message);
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
                    <div key={i} className="p-5 rounded-[2rem] bg-[var(--bg-card)] border border-[var(--border)] backdrop-blur-xl hover:border-indigo-500/30 transition-all">
                        <div className="flex items-center gap-3 mb-3">
                            <div className={`p-2 rounded-xl bg-white/5 ${stat.color}`}>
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
              </div>
            )}
          </div>
        );
    }
  };

  return (
    <div className="flex h-screen bg-[var(--bg-primary)] text-[var(--text-primary)] overflow-hidden font-['Instrument_Sans']">
      <style>{`
        .glass-sidebar {
          background: var(--bg-card);
          backdrop-filter: blur(30px);
          border-right: 1px solid rgba(197, 160, 40, 0.1);
        }
        .active-nav-item {
          background: linear-gradient(90deg, rgba(197, 160, 40, 0.15) 0%, transparent 100%);
          border-left: 3px solid #C5A028;
          color: #E8C84A;
        }
        .gold-glow {
          box-shadow: 0 0 20px rgba(197, 160, 40, 0.15);
        }
      `}</style>

      {/* Sidebar */}
      <div className="w-72 glass-sidebar flex flex-col z-20">
        <div className="p-8 mb-4">
          {whiteLabelBrand ? (
            <div className="h-16 flex items-center justify-center border-b border-white/5 mb-8 relative" style={{ zIndex: 50 }}>
              {whiteLabelBrand.logo_url ? (
                <img src={whiteLabelBrand.logo_url} alt={whiteLabelBrand.brand_name} className="max-h-12 object-contain" />
              ) : (
                <span className="font-bold text-2xl text-white tracking-tight">{whiteLabelBrand.brand_name}</span>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-3 mb-10 group cursor-pointer">
              <div className="w-12 h-12 bg-[#FF6B00] rounded-2xl flex items-center justify-center shadow-lg shadow-orange-600/20 group-hover:scale-110 transition-transform">
                <Bot size={28} className="text-black" />
              </div>
              <div>
                <h2 className="text-2xl font-black tracking-tighter italic">
                  ALEX <span className="text-[#C5A028]">IO</span>
                </h2>
                <p className="text-[10px] text-[#C5A028] font-black uppercase tracking-[0.3em]">
                  Neural Command
                </p>
              </div>
            </div>
          )}

          <nav className="space-y-1">
            {sidebarItems.map((item) => (
              <button
                key={item.id}
                onClick={() => setActiveTab(item.id)}
                className={`w-full flex items-center gap-4 px-5 py-4 rounded-xl transition-all font-bold text-sm uppercase tracking-wider ${
                  activeTab === item.id 
                  ? 'active-nav-item' 
                  : 'text-slate-500 hover:text-white hover:bg-white/5'
                }`}
              >
                <item.icon size={20} />
                {item.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="mt-auto p-8">
          <button 
            onClick={handleLogout}
            className="w-full flex items-center gap-4 px-5 py-4 text-slate-500 hover:text-rose-400 hover:bg-rose-500/5 rounded-2xl transition-all font-bold text-sm uppercase tracking-widest group"
          >
            <LogOut size={18} />
            {t('nav.logout')}
          </button>
        </div>
      </div>

      {/* Main Content */}
      <main className="flex-1 overflow-y-auto bg-[var(--bg-primary)]">
        <div className="max-w-[1600px] mx-auto min-h-full p-10">
          <header className="flex justify-between items-center mb-12">
            <div>
              <h1 className="text-4xl font-black italic tracking-tighter flex items-center gap-4 text-[var(--text-primary)] uppercase">
                <Bot size={36} className="text-[#FF6B00]" />
                Neural Command Center
              </h1>
              <p className="text-slate-500 text-xs font-black uppercase tracking-[0.4em] mt-2 flex items-center gap-2">
                <div className="w-2 h-2 rounded-full bg-green-500 animate-pulse" />
                Despliegue Cognitivo v5.0 — Sistema Operativo Activo
              </p>
            </div>
            
            <div className="flex items-center gap-6">
              <ThemeToggle />
              <LanguageSelector />
              {/* Bot Selector */}
              {/* Bot Selector */}
              <div className="flex items-center gap-3 bg-[var(--bg-card)] px-5 py-3 rounded-2xl border border-[var(--border)] hover:border-[#C5A028]/30 transition-all">
                <Bot size={18} className="text-[#C5A028]" />
                <select
                  value={selectedBotId || ''}
                  onChange={(e) => setSelectedBotId(e.target.value)}
                  className="bg-transparent border-none text-[10px] font-black uppercase tracking-widest text-[var(--text-primary)] focus:ring-0 outline-none cursor-pointer"
                >
                  <option value="" className="bg-[var(--bg-primary)]">Seleccionar Agente...</option>
                  {bots.map((b) => (
                    <option key={b.id} value={b.instance_id || b.id} className="bg-[var(--bg-primary)]">{b.name}</option>
                  ))}
                </select>
              </div>
              
              {/* Language Selector */}
              <div className="flex items-center bg-[var(--bg-card)] px-4 py-3 rounded-2xl border border-[var(--border)] transition-all">
                <select
                  value={lang}
                  onChange={(e) => handleLanguageChange(e.target.value)}
                  className="bg-transparent border-none text-[10px] font-black uppercase tracking-widest text-[var(--text-primary)] focus:ring-0 outline-none cursor-pointer"
                >
                  {supportedLanguages.map(({code, name}) => (
                    <option key={code} value={code} className="bg-[var(--bg-primary)]">
                      {code.toUpperCase()} - {name.split(' ')[0]}
                    </option>
                  ))}
                </select>
              </div>

              {/* Theme Toggle */}
              <button 
                onClick={toggleTheme}
                className="p-3.5 bg-[var(--bg-card)] rounded-2xl border border-[var(--border)] hover:bg-[var(--bg-secondary)] transition-colors group"
                title={theme === 'onyx' ? 'Cambiar a Modo Día' : 'Cambiar a Modo Noche'}
              >
                {theme === 'onyx' ? (
                  <Sun size={22} className="text-slate-400 group-hover:text-amber-400" />
                ) : (
                  <Moon size={22} className="text-slate-400 group-hover:text-indigo-400" />
                )}
              </button>
              
              <button className="p-4 bg-[var(--bg-card)] rounded-2xl border border-[var(--border)] hover:bg-[var(--bg-secondary)] transition-colors relative group">
                <Bell size={22} className="text-[var(--text-secondary)] group-hover:text-[var(--text-primary)]" />
                <span className="absolute top-3 right-3 w-2.5 h-2.5 bg-[#C5A028] rounded-full gold-glow animate-pulse"></span>
              </button>
              
              <div className="flex items-center gap-5 bg-[var(--bg-card)] pl-2 pr-5 py-2 rounded-3xl border border-[var(--border)]">
                <div className="w-12 h-12 bg-gradient-to-br from-[#C5A028] to-[#E8C84A] rounded-2xl flex items-center justify-center font-black italic text-[#08080D] text-xl shadow-lg shadow-gold-500/20">
                  {userEmail?.charAt(0).toUpperCase()}
                </div>
                <div className="flex flex-col">
                  <span className="text-xs font-black tracking-widest uppercase truncate max-w-[140px] text-[var(--text-primary)]">
                    {userEmail?.split('@')[0]}
                  </span>
                  <span className="text-[9px] font-black text-[#C5A028] uppercase tracking-[0.2em]">Master Operator</span>
                </div>
              </div>
            </div>
          </header>

          <div className="animate-in fade-in slide-in-from-bottom-4 duration-700">
            {renderContent()}
          </div>
        </div>
      </main>

      {/* Wizard Modal */}
      {showWizard && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-6 backdrop-blur-md bg-black/40">
          <div className="absolute inset-0" onClick={() => setShowWizard(false)} />
          <div className="relative w-full max-w-4xl bg-[var(--bg-primary)] border border-[var(--border)] rounded-[3rem] shadow-2xl overflow-hidden animate-in zoom-in-95 duration-500">
            <div className="absolute top-8 right-8 z-20">
              <button 
                onClick={() => setShowWizard(false)}
                className="p-3 bg-white/5 hover:bg-white/10 rounded-full text-slate-500 transition-colors border border-[var(--border)]"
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
                      discordToken: data.discordToken,
                      tiktokAccessToken: data.tiktokAccessToken,
                      tiktokSellerId: data.tiktokSellerId,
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
