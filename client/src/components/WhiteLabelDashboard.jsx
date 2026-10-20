import React, { useState, useEffect } from 'react';
import { 
  MessageSquare, Zap, Target, BookOpen, Users, 
  Settings, Bot, Link as LinkIcon, Menu, X, LogOut,
  HelpCircle, CreditCard, Activity
} from 'lucide-react';
import { supabase } from '../supabaseClient';
import { useNavigate } from 'react-router-dom';
import apiClient from '../api/apiClient';

// Import all the business logic components (same as SaasDashboard)
import EnterpriseWizard from './EnterpriseWizard';
import KnowledgeBase from './KnowledgeBase';
import LiveChat from './LiveChat';
import BroadcastCampaign from './BroadcastCampaign';
import CrmProTab from './CrmProTab';
import ChannelHub from './ChannelHub';
import ConfigTab from './ConfigTab';
import BillingTab from './BillingTab';
import CustomerSupport from './CustomerSupport';
import EnterpriseAnalytics from './EnterpriseAnalytics';

// Helper to fetch white label config
const API_URL = (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) ? window.location.origin : (import.meta.env.VITE_API_URL || '');
async function fetchWLConfig() {
    const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
    const res = await fetch(`${API_URL}/api/saas/white-label-config`, {
        headers: { Authorization: `Bearer ${token}` }
    });
    if (!res.ok) return null;
    return res.json();
}

const WhiteLabelDashboard = () => {
    const [activeTab, setActiveTab] = useState('init');
    const [sidebarOpen, setSidebarOpen] = useState(true);
    const [loading, setLoading] = useState(true);
    const [brand, setBrand] = useState({
        name: 'Workspace',
        logoUrl: '',
        primaryColor: '#3B82F6', // Blue
        secondaryColor: '#1E293B' // Slate
    });
    const navigate = useNavigate();

    // 21 agosto 2026: LiveChat/CrmProTab necesitan saber a qué bot/instancia
    // corresponde la conversación -- este dashboard nunca cargaba la lista
    // de bots del tenant, así que <LiveChat> se montaba sin instanceId y su
    // useEffect principal cortaba en seco (`if (!instanceId) return;`) --
    // el tab de Live Inbox nunca mostraba nada, para ninguna agencia.
    const [bots, setBots] = useState([]);
    const [selectedBotId, setSelectedBotId] = useState(null);

    useEffect(() => {
        const loadConfig = async () => {
            const data = await fetchWLConfig();
            if (data?.isWhiteLabel && data.brand) {
                setBrand({
                    name: data.brand.name || 'Workspace',
                    logoUrl: data.brand.logoUrl || '',
                    primaryColor: data.brand.primaryColor || '#3B82F6',
                    secondaryColor: data.brand.secondaryColor || '#1E293B'
                });
            }
            setLoading(false);
        };
        loadConfig();

        const loadBots = async () => {
            try {
                const { data } = await apiClient.get('/api/saas/bots', { retry: 3 });
                const botsList = (data.bots || data || []).filter(b => b && (b.instance_id || b.id) !== 'null');
                setBots(botsList);
                if (botsList.length > 0) {
                    setSelectedBotId(botsList[0].instance_id || botsList[0].id);
                }
            } catch (err) {
                console.error('Error fetching bots (White Label):', err);
            }
        };
        loadBots();
    }, []);

    const handleLogout = async () => {
        await supabase.auth.signOut();
        localStorage.clear();
        sessionStorage.clear();
        navigate('/login');
    };

    const navItems = [
        { id: 'analytics', label: 'Overview', icon: Activity },
        { id: 'init', label: 'AI Agents', icon: Bot },
        { id: 'rag', label: 'Knowledge Base', icon: BookOpen },
        { id: 'livechat', label: 'Live Inbox', icon: MessageSquare },
        { id: 'crm', label: 'CRM / Pipeline', icon: Users },
        { id: 'growth', label: 'Campaigns', icon: Target },
        { id: 'channels', label: 'Integrations', icon: LinkIcon },
        { id: 'config', label: 'Settings', icon: Settings },
        { id: 'billing', label: 'Billing', icon: CreditCard },
        { id: 'support', label: 'Help', icon: HelpCircle },
    ];

    if (loading) {
        return (
            <div className="flex h-screen items-center justify-center bg-gray-50">
                <div className="h-8 w-8 animate-spin rounded-full border-4 border-gray-300 border-t-blue-600"></div>
            </div>
        );
    }

    return (
        <div className="flex h-screen overflow-hidden bg-gray-50 font-sans text-gray-900">
            {/* Sidebar */}
            <aside 
                style={{ backgroundColor: brand.secondaryColor }}
                className={`flex flex-col transition-all duration-300 ${sidebarOpen ? 'w-64' : 'w-20'} text-white shadow-xl z-20`}
            >
                <div className="flex h-16 items-center justify-between px-4 border-b border-white/10">
                    {sidebarOpen ? (
                        <div className="flex items-center gap-3 overflow-hidden">
                            {brand.logoUrl ? (
                                <img src={brand.logoUrl} alt={brand.name} className="h-8 max-w-[120px] object-contain" />
                            ) : (
                                <div className="flex h-8 w-8 items-center justify-center rounded bg-white/20 font-bold">
                                    {brand.name.charAt(0).toUpperCase()}
                                </div>
                            )}
                            <span className="font-semibold truncate">{brand.name}</span>
                        </div>
                    ) : (
                        <div className="mx-auto flex h-8 w-8 items-center justify-center rounded bg-white/20 font-bold">
                            {brand.name.charAt(0).toUpperCase()}
                        </div>
                    )}
                </div>

                <div className="flex-1 overflow-y-auto py-4">
                    <nav className="space-y-1 px-2">
                        {navItems.map(item => (
                            <button
                                key={item.id}
                                onClick={() => setActiveTab(item.id)}
                                style={{
                                    backgroundColor: activeTab === item.id ? brand.primaryColor : 'transparent',
                                    color: activeTab === item.id ? '#ffffff' : 'rgba(255,255,255,0.7)'
                                }}
                                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg transition-colors hover:bg-white/10 ${sidebarOpen ? 'justify-start' : 'justify-center'}`}
                                title={!sidebarOpen ? item.label : undefined}
                            >
                                <item.icon size={20} className="shrink-0" />
                                {sidebarOpen && <span className="font-medium text-sm truncate">{item.label}</span>}
                            </button>
                        ))}
                    </nav>
                </div>

                <div className="p-4 border-t border-white/10">
                    <button
                        onClick={handleLogout}
                        aria-label="Cerrar sesión"
                        title={!sidebarOpen ? 'Cerrar sesión' : undefined}
                        className={`w-full flex items-center gap-3 px-3 py-2 text-white/70 hover:text-white hover:bg-white/10 rounded-lg transition-colors ${sidebarOpen ? 'justify-start' : 'justify-center'}`}
                    >
                        <LogOut size={20} />
                        {sidebarOpen && <span className="font-medium text-sm">Logout</span>}
                    </button>
                </div>
            </aside>

            {/* Main Content */}
            <main className="flex-1 flex flex-col h-screen overflow-hidden bg-white">
                {/* Topbar */}
                <header className="h-16 flex items-center justify-between px-6 border-b border-gray-200 bg-white">
                    <div className="flex items-center gap-4">
                        <button 
                            onClick={() => setSidebarOpen(!sidebarOpen)}
                            className="p-2 -ml-2 rounded-lg text-gray-500 hover:bg-gray-100 transition-colors"
                        >
                            <Menu size={20} />
                        </button>
                        <h1 className="text-xl font-semibold text-gray-800">
                            {navItems.find(i => i.id === activeTab)?.label}
                        </h1>
                    </div>
                    <div className="flex items-center gap-3">
                        {bots.length > 0 && activeTab === 'livechat' && (
                            <select
                                value={selectedBotId || ''}
                                onChange={(e) => setSelectedBotId(e.target.value)}
                                className="text-sm border border-gray-200 rounded-lg px-3 py-1.5 text-gray-700 bg-white focus:outline-none focus:border-gray-400"
                                title="Bot / instancia activa"
                            >
                                {bots.map(b => (
                                    <option key={b.instance_id || b.id} value={b.instance_id || b.id}>
                                        {b.name || b.company_name || (b.instance_id || b.id)}
                                    </option>
                                ))}
                            </select>
                        )}
                        <div className="h-8 w-8 rounded-full bg-gray-200 flex items-center justify-center text-sm font-medium text-gray-600">
                            Me
                        </div>
                    </div>
                </header>

                {/* Content Area */}
                <div className="flex-1 overflow-auto p-6 bg-gray-50/50">
                    <div className="max-w-7xl mx-auto h-full">
                        {/* Render corresponding component, passing primaryColor if needed to adapt sub-components */}
                        {activeTab === 'analytics' && <EnterpriseAnalytics />}
                        {activeTab === 'init' && <EnterpriseWizard />}
                        {activeTab === 'rag' && <KnowledgeBase />}
                        {activeTab === 'livechat' && (
                            selectedBotId
                                ? <LiveChat instanceId={selectedBotId} brandColor={brand.primaryColor} />
                                : <div className="text-center text-gray-400 mt-20">No hay ningún bot activo todavía para este cliente.</div>
                        )}
                        {activeTab === 'crm' && <CrmProTab />}
                        {activeTab === 'growth' && <BroadcastCampaign />}
                        {activeTab === 'channels' && <ChannelHub />}
                        {activeTab === 'config' && <ConfigTab />}
                        {activeTab === 'billing' && <BillingTab />}
                        {activeTab === 'support' && <CustomerSupport />}
                    </div>
                </div>
            </main>
        </div>
    );
};

export default WhiteLabelDashboard;
