import React, { useState, useEffect } from 'react';
import { Settings, Zap, MessageSquare, Clock, Shield, ChevronRight, ChevronLeft, Sparkles, Copy, Check, Play, HelpCircle, ExternalLink, Loader2, Volume2, Key, Globe as GlobeIcon, Users, BarChart3, Wifi, WifiOff, Star, ArrowRight, Facebook, Instagram, Music, Smartphone, Cloud, Eye, EyeOff, Bot, Mic, ShieldAlert, Wand2, RotateCcw, RefreshCw } from 'lucide-react';
import apiClient from '../api/apiClient';
import EnterpriseWizard from './EnterpriseWizard';
import MetaWizard from './MetaWizard';
import PromptWizard from './PromptWizard';
import PromptRefinementPanel from './PromptRefinementPanel';
import PromptVersionHistory from './PromptVersionHistory';
import LearningInsightsPanel from './LearningInsightsPanel';
import VoiceAgentPanel from './VoiceAgentPanel';
import WhatsAppGroupPanel from './WhatsAppGroupPanel';
import MetaConnect from './MetaConnect';
import EmailConnect from './EmailConnect';
import GhlConnect from './GhlConnect';
import YCloudConnect from './YCloudConnect';
import ApiKeysPanel from './ApiKeysPanel';

const CONFIG_TAB_VERSION = 'v2.1.0-STABLE';

// ─── Color Tokens ─
const makeTokens = (theme) => ({
    bg: theme?.bg || '#0f172a',
    surface: theme?.card || '#1e293b',
    surfaceHover: theme?.card ? (theme.bg === '#e2e8f0' ? '#f1f5f9' : '#334155') : '#334155',
    border: theme?.border || '#334155',
    borderActive: theme?.accent || '#6366f1',
    indigo: theme?.accent || '#6366f1',
    indigoHover: theme?.accentHover || '#818cf8',
    indigoDim: theme?.accentBg || 'rgba(99,102,241,0.12)',
    amber: '#f59e0b',
    amberDim: 'rgba(245,158,11,0.12)',
    green: '#22c55e',
    red: '#ef4444',
    text: theme?.text || '#e2e8f0',
    textMuted: theme?.textDim || '#94a3b8',
    textDim: theme?.textMuted || '#64748b',
});

// ─── Business Type Cards ───────────────────────────────────────
// 17 julio 2026: se sacan los 5 prompts hardcodeados (genéricos, sin
// preguntas reales, uno de los 3 sistemas de industria superpuestos que
// se detectaron en la investigación de la Fase A del rediseño del
// wizard). Cada tarjeta ahora abre PromptWizard directo en las preguntas
// de su industria real (businessTypeLabel matchea las opciones de
// PromptWizard.jsx) -- se mantiene el "un click" pero yendo al sistema
// real, no a un prompt fijo sin contexto del negocio.
const BUSINESS_TYPES = [
    { id: 'aesthetic', icon: '💎', title: 'Clínica de Estética', desc: 'Pre-calificación de pacientes, dudas de procedimientos, agendamiento', color: '#a855f7', businessTypeLabel: 'Belleza/Estética' },
    { id: 'dental', icon: '🦷', title: 'Odontología Premium', desc: 'Consultas, presupuestos, agendamiento de valoraciones', color: '#06b6d4', businessTypeLabel: 'Clínica/Salud' },
    { id: 'realestate', icon: '🏠', title: 'Agencia Inmobiliaria', desc: 'Pre-calificación de compradores, propiedades, visitas', color: '#f59e0b', businessTypeLabel: 'Inmobiliaria' },
    { id: 'medconsult', icon: '🩺', title: 'Consultorio Médico', desc: 'Agendamiento, pre-consulta, derivaciones', color: '#22c55e', businessTypeLabel: 'Clínica/Salud' },
    { id: 'professional', icon: '⚖️', title: 'Servicios Profesionales', desc: 'Abogados, contadores, asesores financieros', color: '#6366f1', businessTypeLabel: 'Servicios Profesionales' },
    { id: 'custom', icon: '⚙️', title: 'Personalizado', desc: 'Configura todo desde cero a tu medida', color: '#f59e0b', businessTypeLabel: '' },
];

export default function ConfigTab({ selected, configDraft, setConfigDraft, onSave, analytics, connectionStatus, theme }) {
    const C = makeTokens(theme);
    const [phase, setPhase] = useState('select'); // select | wizard | generating | advanced
    const [showPromptWizard, setShowPromptWizard] = useState(false);
    const [presetBusinessType, setPresetBusinessType] = useState('');
    const [copiedUrl, setCopiedUrl] = useState(false);
    const [copiedToken, setCopiedToken] = useState(false);
    const [showToken, setShowToken] = useState(false);
    // 17 julio 2026: confirmación visual explícita de guardado -- antes solo
    // había un alert() genérico ("Configuración sincronizada exitosamente"),
    // fácil de cerrar sin registrar, y el ✓ "Conectado" de cada campo (CRM)
    // solo aparece si ese campo específico quedó conectado, no confirma el
    // guardado en general. saveState da feedback inmediato en el botón mismo.
    const [saveState, setSaveState] = useState('idle'); // idle | saving | saved | error
    const [channelWizard, setChannelWizard] = useState('instagram');
    const [localPrompt, setLocalPrompt] = useState(configDraft.customPrompt || '');

    useEffect(() => {
        setLocalPrompt(configDraft.customPrompt || '');
    }, [configDraft.customPrompt]);

    useEffect(() => {
        const prompt = configDraft?.customPrompt || configDraft?.prompt || configDraft?.custom_prompt || '';
        if (prompt.length > 10 || selected?.instance_id || selected?.id) {
            setPhase('advanced');
        } else {
            setPhase('select');
        }
    }, [selected?.id, selected?.instance_id]);

    const handleDeploy = async () => {
        setSaveState('saving');
        try {
            await onSave();
            setSaveState('saved');
            setTimeout(() => setSaveState('idle'), 4000);
        } catch (e) {
            setSaveState('error');
            setTimeout(() => setSaveState('idle'), 4000);
        }
    };

    const renderSelect = () => (
        <div className="space-y-8 animate-in fade-in zoom-in-95 duration-500">
            <div className="text-center space-y-3">
                <h2 className="text-3xl font-black text-white tracking-tight">Kernel de Inteligencia</h2>
                <p className="text-slate-400 max-w-lg mx-auto">Selecciona una arquitectura base para tu agente o construye una desde cero con nuestro asistente guiado.</p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {BUSINESS_TYPES.map(type => (
                    <button key={type.id}
                        onClick={() => {
                            setPresetBusinessType(type.businessTypeLabel);
                            setShowPromptWizard(true);
                        }}
                        className="group relative p-6 rounded-3xl border transition-all hover:scale-[1.02] active:scale-[0.98] text-left overflow-hidden"
                        style={{ background: C.surface, borderColor: C.border }}>
                        <div className="absolute inset-0 bg-gradient-to-br opacity-0 group-hover:opacity-10 transition-opacity" style={{ from: type.color, to: 'transparent' }} />
                        <div className="text-3xl mb-4">{type.icon}</div>
                        <h4 className="font-bold text-white mb-2">{type.title}</h4>
                        <p className="text-xs text-slate-500 leading-relaxed">{type.desc}</p>
                        <div className="mt-4 flex items-center gap-2 text-[10px] font-bold uppercase tracking-widest" style={{ color: type.color }}>
                            Seleccionar <ArrowRight size={14} />
                        </div>
                    </button>
                ))}
            </div>

            <div className="p-8 bg-indigo-600/10 border border-indigo-500/20 rounded-[2.5rem] flex flex-col md:flex-row items-center gap-6">
                <div className="w-16 h-16 rounded-2xl bg-indigo-600 flex items-center justify-center text-white shrink-0 shadow-xl shadow-indigo-600/20">
                    <Sparkles size={32} />
                </div>
                <div className="flex-1 text-center md:text-left">
                    <h3 className="text-xl font-bold text-white mb-1">Asistente de Implementación IA</h3>
                    <p className="text-slate-400 text-sm">¿No sabes por dónde empezar? Deja que nuestra IA cree el prompt perfecto basado en 7 preguntas clave sobre tu negocio.</p>
                </div>
                <button 
                    onClick={() => setShowPromptWizard(true)}
                    className="px-8 py-4 bg-white text-indigo-600 rounded-2xl font-black uppercase tracking-widest text-xs hover:bg-indigo-50 transition-all shadow-xl"
                >
                    Iniciar Wizard
                </button>
            </div>
        </div>
    );

    const renderAdvanced = () => (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 animate-in fade-in duration-500">
            {/* Main Config Panel */}
            <div className="lg:col-span-2 space-y-5">
                {/* Bot Name + Voice */}
                <div className="rounded-2xl p-6" style={{ background: C.surface, border: `1px solid ${C.border}` }}>
                    <h3 className="font-bold text-sm mb-4 flex items-center gap-2" style={{ color: C.text }}>
                        <Bot size={16} style={{ color: C.indigo }} /> Identidad del Bot
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div>
                            <label className="block text-xs font-bold mb-1.5 uppercase tracking-wider text-slate-500">Nombre Público</label>
                            <input className="w-full rounded-xl p-3 text-sm focus:outline-none transition-all"
                                style={{ background: C.bg, border: `1px solid ${C.border}`, color: C.text }}
                                value={configDraft.name || ''} onChange={e => setConfigDraft(p => ({ ...p, name: e.target.value }))} />
                        </div>
                        <div>
                            <label className="block text-xs font-bold mb-1.5 uppercase tracking-wider text-slate-500">Idioma Nativo</label>
                            <select className="w-full rounded-xl p-3 text-sm focus:outline-none appearance-none"
                                style={{ background: C.bg, border: `1px solid ${C.border}`, color: C.text }}
                                value={configDraft.target_language || 'es'} onChange={e => setConfigDraft(p => ({ ...p, target_language: e.target.value }))}>
                                <option value="es">Español</option>
                                <option value="en">English</option>
                                <option value="fr">Français</option>
                                <option value="de">Deutsch</option>
                                <option value="zh">Mandarin</option>
                                <option value="hi">Hindi</option>
                                <option value="ar">Arabic</option>
                                <option value="pt">Português</option>
                                <option value="it">Italiano</option>
                                <option value="ja">日本語 / Japonés</option>
                                <option value="adaptive">Multi-idioma Adaptativo</option>
                            </select>
                        </div>
                        <div className="sm:col-span-2">
                            <label className="block text-xs font-bold mb-1.5 uppercase tracking-wider text-slate-500">Voz y Síntesis</label>
                            <div className="flex gap-2">
                                <select className="flex-1 rounded-xl p-3 text-sm focus:outline-none appearance-none"
                                    style={{ background: C.bg, border: `1px solid ${C.border}`, color: C.text }}
                                    value={configDraft.voice || 'onyx'} onChange={e => setConfigDraft(p => ({ ...p, voice: e.target.value }))}>
                                    <optgroup label="🎙️ OpenAI — Voces Naturales">
                                        <option value="alloy">Alloy — Neutral, versátil</option>
                                        <option value="ash">Ash — Masculina, suave</option>
                                        <option value="ballad">Ballad — Masculina, expresiva</option>
                                        <option value="coral">Coral — Femenina, cálida</option>
                                        <option value="echo">Echo — Masculina, profunda</option>
                                        <option value="fable">Fable — Narrativa, británica</option>
                                        <option value="nova">Nova — Femenina, joven</option>
                                        <option value="onyx">Onyx — Masculina, autoridad (Default)</option>
                                        <option value="sage">Sage — Femenina, profesional</option>
                                        <option value="shimmer">Shimmer — Femenina, energética</option>
                                        <option value="marin">Marin — Femenina, natural (nueva, mejor calidad)</option>
                                        <option value="cedar">Cedar — Masculina, cálida (nueva, mejor calidad)</option>
                                    </optgroup>
                                    <optgroup label="🔊 MiniMax — Voces HD Premium">
                                        <option value="minimax-male-qn-qingse">QingNian — Masculina joven</option>
                                        <option value="minimax-female-shaonv">ShaoNv — Femenina dulce</option>
                                        <option value="minimax-male-qn-jingying">JingYing — Masculina ejecutiva</option>
                                        <option value="minimax-female-yujie">YuJie — Femenina madura</option>
                                        <option value="minimax-presenter_male">Presenter — Masculina narrador</option>
                                        <option value="minimax-presenter_female">Presenter — Femenina narradora</option>
                                    </optgroup>
                                </select>
                                <button
                                    onClick={async () => {
                                        try {
                                            const { data } = await apiClient.post('/api/voice/preview', { 
                                                text: `Hola, soy ${configDraft.name || 'ALEX IO'}. ¿Cómo puedo ayudarte hoy?`,
                                                voice: configDraft.voice || 'onyx'
                                            });
                                            if (data.audioUrl) {
                                                const audio = new Audio(data.audioUrl);
                                                audio.play();
                                            }
                                        } catch (e) { console.error('Voice preview failed', e); }
                                    }}
                                    className="px-3 rounded-xl text-sm transition-all bg-slate-800 text-slate-400 hover:text-white hover:bg-indigo-600"
                                    title="Previsualizar voz"
                                >
                                    <Play size={14} />
                                </button>
                                <button
                                    onClick={() => setConfigDraft(p => ({ ...p, voiceEnabled: !p.voiceEnabled }))}
                                    className={`px-4 rounded-xl text-[10px] font-bold uppercase transition-all ${configDraft.voiceEnabled ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-500'}`}
                                >
                                    {configDraft.voiceEnabled ? 'ON' : 'OFF'}
                                </button>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Prompt Editor */}
                <div className="rounded-2xl p-6" style={{ background: C.surface, border: `1px solid ${C.border}` }}>
                    <div className="flex items-center justify-between mb-4">
                        <h3 className="font-bold text-sm flex items-center gap-2" style={{ color: C.text }}>
                            <MessageSquare size={16} style={{ color: C.indigo }} /> System Prompt (Instrucciones)
                        </h3>
                        <div className="flex gap-2">
                            {/* 22 agosto 2026: reemplaza el botón "Co-Piloto AI" (abría
                                PromptCopilot.jsx, un editor de diffs que el dueño pidió
                                sacar de acá -- "no sirve para nada") por el acceso directo
                                al Asistente de Prompt real (mismo PromptWizard ya usado en
                                el resto de este archivo vía "Regenerar Kernel" en el panel
                                lateral) -- era lo que el dueño esperaba encontrar acá. */}
                            <button onClick={() => setShowPromptWizard(true)}
                                className="text-[10px] font-bold px-3 py-1.5 rounded-lg bg-indigo-600/10 text-indigo-400 border border-indigo-500/20 hover:bg-indigo-600 hover:text-white transition-all flex items-center gap-1.5">
                                <Sparkles size={12} /> Asistente de Prompt
                            </button>
                            <button onClick={() => setPhase('select')}
                                className="text-[10px] font-bold px-3 py-1.5 rounded-lg bg-slate-800 text-slate-400 hover:text-white transition-all">
                                <RotateCcw size={12} className="inline mr-1" /> Reset
                            </button>
                        </div>
                    </div>
                    <textarea className="w-full rounded-xl p-4 text-sm resize-none h-64 focus:outline-none font-mono leading-relaxed"
                        style={{ background: C.bg, border: `1px solid ${C.border}`, color: C.text }}
                        value={localPrompt} 
                        onChange={e => setLocalPrompt(e.target.value)}
                        onBlur={() => setConfigDraft(p => ({ ...p, customPrompt: localPrompt }))}
                    />
                    <div className="mt-3 flex justify-between items-center">
                        <p className="text-[10px] text-slate-500 italic">Este prompt define la personalidad, límites y objetivos comerciales de tu bot.</p>
                        <span className="text-[10px] font-bold text-slate-600">{localPrompt.length} caracteres</span>
                    </div>
                </div>

                {/* WhatsApp Engine Hub - NIVEL DIOS */}
                <div className="rounded-2xl p-8 space-y-6" style={{ background: C.surface, border: `1px solid ${C.border}` }}>
                    <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4">
                        <div>
                            <h3 className="text-xl font-black text-white tracking-tight flex items-center gap-2">
                                <Zap size={22} className="text-amber-400 fill-amber-400/20" /> WhatsApp Engine Hub
                            </h3>
                            <p className="text-xs text-slate-500 mt-1">Seleccioná el motor de comunicación que impulsará tu bot.</p>
                        </div>
                        <div className="px-3 py-1.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-[10px] font-black text-emerald-400 uppercase tracking-widest flex items-center gap-2">
                            <div className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                            Multi-Engine Active
                        </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                        {/* Baileys Card */}
                        <button 
                            onClick={() => setConfigDraft(p => ({ ...p, provider: 'baileys' }))}
                            className={`group relative p-5 rounded-3xl border transition-all hover:scale-[1.02] active:scale-[0.98] text-left overflow-hidden ${configDraft.provider === 'baileys' ? 'ring-2 ring-indigo-500 ring-offset-4 ring-offset-slate-900 shadow-2xl' : ''}`}
                            style={{ background: configDraft.provider === 'baileys' ? 'linear-gradient(135deg, #312e81 0%, #1e1b4b 100%)' : C.bg, borderColor: configDraft.provider === 'baileys' ? '#6366f1' : C.border }}>
                            <div className="flex justify-between items-start mb-4">
                                <div className={`p-3 rounded-2xl ${configDraft.provider === 'baileys' ? 'bg-indigo-500 text-white' : 'bg-slate-800 text-slate-400'}`}>
                                    <Smartphone size={20} />
                                </div>
                                <span className="text-[9px] font-black px-2 py-1 rounded-md bg-slate-800 text-slate-500 uppercase tracking-tighter">Community</span>
                            </div>
                            <h4 className="font-bold text-white mb-1">Baileys (QR)</h4>
                            <p className="text-[10px] text-slate-500 leading-tight mb-4">Conexión directa vía código QR. 100% Gratis sin costos de Meta.</p>
                            <ul className="space-y-1.5 mb-2">
                                {['Zero Costs', 'High Speed', 'Easy Scan'].map(feat => (
                                    <li key={feat} className="flex items-center gap-1.5 text-[9px] font-bold text-slate-400">
                                        <Check size={10} className="text-emerald-500" /> {feat}
                                    </li>
                                ))}
                            </ul>
                        </button>

                        {/* Meta Cloud Card */}
                        <button 
                            onClick={() => setConfigDraft(p => ({ ...p, provider: 'meta' }))}
                            className={`group relative p-5 rounded-3xl border transition-all hover:scale-[1.02] active:scale-[0.98] text-left overflow-hidden ${configDraft.provider === 'meta' ? 'ring-2 ring-blue-500 ring-offset-4 ring-offset-slate-900 shadow-2xl' : ''}`}
                            style={{ background: configDraft.provider === 'meta' ? 'linear-gradient(135deg, #1e3a8a 0%, #172554 100%)' : C.bg, borderColor: configDraft.provider === 'meta' ? '#3b82f6' : C.border }}>
                            <div className="flex justify-between items-start mb-4">
                                <div className={`p-3 rounded-2xl ${configDraft.provider === 'meta' ? 'bg-blue-600 text-white' : 'bg-slate-800 text-slate-400'}`}>
                                    <Cloud size={20} />
                                </div>
                                <span className="text-[9px] font-black px-2 py-1 rounded-md bg-blue-500/20 text-blue-400 uppercase tracking-tighter">Official</span>
                            </div>
                            <h4 className="font-bold text-white mb-1">Meta Cloud API</h4>
                            <p className="text-[10px] text-slate-500 leading-tight mb-4">La solución oficial de Meta. Estable, escalable y profesional.</p>
                            <ul className="space-y-1.5 mb-2">
                                {['Unlimited Scale', 'Stable Webhooks', 'Official Support'].map(feat => (
                                    <li key={feat} className="flex items-center gap-1.5 text-[9px] font-bold text-slate-400">
                                        <Check size={10} className="text-blue-400" /> {feat}
                                    </li>
                                ))}
                            </ul>
                        </button>

                        {/* 360Dialog Card */}
                        <button 
                            onClick={() => setConfigDraft(p => ({ ...p, provider: '360dialog' }))}
                            className={`group relative p-5 rounded-3xl border transition-all hover:scale-[1.02] active:scale-[0.98] text-left overflow-hidden ${configDraft.provider === '360dialog' ? 'ring-2 ring-emerald-500 ring-offset-4 ring-offset-slate-900 shadow-2xl' : ''}`}
                            style={{ background: configDraft.provider === '360dialog' ? 'linear-gradient(135deg, #064e3b 0%, #022c22 100%)' : C.bg, borderColor: configDraft.provider === '360dialog' ? '#10b981' : C.border }}>
                            <div className="flex justify-between items-start mb-4">
                                <div className={`p-3 rounded-2xl ${configDraft.provider === '360dialog' ? 'bg-emerald-600 text-white' : 'bg-slate-800 text-slate-400'}`}>
                                    <GlobeIcon size={20} />
                                </div>
                                <span className="text-[9px] font-black px-2 py-1 rounded-md bg-emerald-500/20 text-emerald-400 uppercase tracking-tighter">Premium BSP</span>
                            </div>
                            <h4 className="font-bold text-white mb-1">360Dialog Pro</h4>
                            <p className="text-[10px] text-slate-500 leading-tight mb-4">El BSP #1 para integración con bots. Máxima fiabilidad europea.</p>
                            <ul className="space-y-1.5 mb-2">
                                {['Low Latency', 'High Uptime', 'GDPR Ready'].map(feat => (
                                    <li key={feat} className="flex items-center gap-1.5 text-[9px] font-bold text-slate-400">
                                        <Check size={10} className="text-emerald-400" /> {feat}
                                    </li>
                                ))}
                            </ul>
                        </button>

                        {/* YCloud Card -- WhatsApp Business App Coexistence, sin
                            Business Verification de Meta, gratis (ver YCloudConnect.jsx) */}
                        <button
                            onClick={() => setConfigDraft(p => ({ ...p, provider: 'ycloud' }))}
                            className={`group relative p-5 rounded-3xl border transition-all hover:scale-[1.02] active:scale-[0.98] text-left overflow-hidden ${configDraft.provider === 'ycloud' ? 'ring-2 ring-green-500 ring-offset-4 ring-offset-slate-900 shadow-2xl' : ''}`}
                            style={{ background: configDraft.provider === 'ycloud' ? 'linear-gradient(135deg, #14532d 0%, #052e16 100%)' : C.bg, borderColor: configDraft.provider === 'ycloud' ? '#22c55e' : C.border }}>
                            <div className="flex justify-between items-start mb-4">
                                <div className={`p-3 rounded-2xl ${configDraft.provider === 'ycloud' ? 'bg-green-600 text-white' : 'bg-slate-800 text-slate-400'}`}>
                                    <Smartphone size={20} />
                                </div>
                                <span className="text-[9px] font-black px-2 py-1 rounded-md bg-green-500/20 text-green-400 uppercase tracking-tighter">Free · No Verify</span>
                            </div>
                            <h4 className="font-bold text-white mb-1">YCloud</h4>
                            <p className="text-[10px] text-slate-500 leading-tight mb-4">Tu WhatsApp Business App real, vía QR. Sin verificación de Meta.</p>
                            <ul className="space-y-1.5 mb-2">
                                {['Zero Verification', 'Real WABA', 'No Ban Risk'].map(feat => (
                                    <li key={feat} className="flex items-center gap-1.5 text-[9px] font-bold text-slate-400">
                                        <Check size={10} className="text-green-400" /> {feat}
                                    </li>
                                ))}
                            </ul>
                        </button>
                    </div>

                {/* Dynamic Config Fields */}
                <div>
                    {configDraft.provider === 'meta' && (
                        <div className="pt-4 border-t border-white/5">
                            <div className="flex justify-between items-center mb-4">
                                <p className="text-xs font-bold text-blue-400 uppercase tracking-widest">Meta Cloud Configuration</p>
                                <button onClick={() => setPhase('meta_wizard')} className="text-[10px] font-black text-white px-3 py-1.5 bg-blue-600 rounded-lg hover:bg-blue-500 transition-all">Launch Meta Wizard</button>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Access Token</label>
                                    <input type="password" value={configDraft.access_token || configDraft.accessToken || ''} onChange={e => setConfigDraft(p => ({ ...p, accessToken: e.target.value }))} className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none focus:border-blue-500 transition-all font-mono" placeholder="EAAXXXX..." />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Phone Number ID</label>
                                    <input type="text" value={configDraft.phone_number_id || configDraft.phoneNumberId || ''} onChange={e => setConfigDraft(p => ({ ...p, phoneNumberId: e.target.value }))} className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none focus:border-blue-500 transition-all" placeholder="105xxxxxxx" />
                                </div>
                            </div>
                        </div>
                    )}

                    {configDraft.provider === '360dialog' && (
                        <div className="pt-4 border-t border-white/5">
                            <p className="text-xs font-bold text-emerald-400 uppercase tracking-widest mb-4">360Dialog Pro Configuration</p>
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                <div className="md:col-span-2">
                                    <label className="block text-[10px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">D360 API Key</label>
                                    <input type="password" value={configDraft.d360_api_key || configDraft.d360ApiKey || ''} onChange={e => setConfigDraft(p => ({ ...p, d360ApiKey: e.target.value }))} className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none focus:border-emerald-500 transition-all font-mono" placeholder="Your 360Dialog API Key..." />
                                </div>
                                <div>
                                    <label className="block text-[10px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Base URL (WABA)</label>
                                    <select value={configDraft.d360Url || 'https://waba.360dialog.io'} onChange={e => setConfigDraft(p => ({ ...p, d360Url: e.target.value }))} className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-xs text-white focus:outline-none appearance-none">
                                        <option value="https://waba.360dialog.io">Standard (waba.360dialog.io)</option>
                                        <option value="https://waba-v2.360dialog.io">v2 Performance (Global)</option>
                                    </select>
                                </div>
                            </div>
                        </div>
                    )}

                    {configDraft.provider === 'ycloud' && (
                        <div className="pt-4 border-t border-white/5">
                            <p className="text-xs font-bold text-green-400 uppercase tracking-widest mb-4">YCloud -- WhatsApp Business App</p>
                            <div className="bg-black/40 border border-white/10 rounded-2xl p-4">
                                <YCloudConnect
                                    instanceId={selected?.instance_id || selected?.id}
                                    companyName={configDraft.name || ''}
                                    onConnected={() => {}}
                                />
                            </div>
                        </div>
                    )}

                    <div className="pt-8 border-t border-white/5 mt-4">
                        <label className="block text-[10px] font-black text-slate-500 uppercase tracking-[0.2em] mb-4">Centro Omnicanal</label>
                        
                        {!(selected?.instance_id || selected?.id) ? (
                            <div className="p-6 border border-amber-500/20 bg-amber-500/10 rounded-2xl text-center">
                                <p className="text-amber-400 text-xs font-bold uppercase tracking-wider mb-2">Requiere Despliegue Inicial</p>
                                <p className="text-slate-400 text-sm">Para conectar Meta (Facebook/IG) o Email Inteligente, primero debes completar y desplegar la configuración básica del bot.</p>
                            </div>
                        ) : (
                            <div className="grid grid-cols-1 gap-6">
                                {/* 30 agosto 2026: eran 2 columnas (lg:grid-cols-2) con
                                    min-w-0 en cada celda -- eso evita que las COLUMNAS del
                                    grid se pisen (confirmado con getBoundingClientRect: 0px
                                    de overlap entre columnas), pero no alcanza: MetaConnect
                                    tiene ADENTRO su propio panel "Beneficios + Conectar con
                                    Facebook" en flex md:flex-row (pensado como panel
                                    standalone de ancho completo, ver MetaConnect.jsx), y ese
                                    box interno necesita ~250px que no entran en una columna
                                    de ~320px -- se desborda por overflow visual (sin
                                    overflow-hidden ni min-width:0 en sus hijos) y se pinta
                                    por detrás de EmailConnect al lado. Confirmado en vivo
                                    contra producción real (captura del dueño) pese al fix
                                    anterior. En vez de forzar a MetaConnect a achicarse por
                                    debajo de lo que necesita, se apila 1 columna -- cada
                                    componente recibe su ancho completo esperado. */}
                                <MetaConnect instanceId={selected?.instance_id || selected?.id} companyName={configDraft.name || ''} />
                                <EmailConnect companyName={configDraft.name || ''} />
                            </div>
                        )}
                        
                        {/* CRM PRO Connectors */}
                        <div className="mt-8 pt-6 border-t border-white/5">
                             <p className="text-[10px] text-indigo-400 uppercase font-black tracking-widest mb-4 flex items-center gap-2">
                                <Users size={14} /> Conectores CRM PRO
                             </p>
                             <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-indigo-500/5 p-6 rounded-2xl border border-indigo-500/20">
                                <div>
                                    <label className="flex items-center gap-2 text-[10px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">
                                        HubSpot Access Token
                                        {configDraft.hubspotConnected && configDraft.hubspotAccessToken === undefined && (
                                            <span className="text-green-400 normal-case font-black">✓ Conectado</span>
                                        )}
                                    </label>
                                    <input
                                        type="password"
                                        value={configDraft.hubspotAccessToken ?? ''}
                                        onChange={e => setConfigDraft(p => ({ ...p, hubspotAccessToken: e.target.value }))}
                                        className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-indigo-500 transition-all text-xs font-mono"
                                        placeholder={configDraft.hubspotConnected ? '•••••••• (dejalo vacío para no modificarlo)' : 'pat-na1-xxxx...'}
                                        autoComplete="new-password"
                                        data-1p-ignore="true"
                                        data-lpignore="true"
                                        data-bwignore="true"
                                    />
                                    <div className="flex items-center justify-between mt-1">
                                        <p className="text-[9px] text-slate-500">Sincronización bidireccional automática. El token nunca se vuelve a mostrar, solo si está conectado.</p>
                                        {configDraft.hubspotConnected && (
                                            <button type="button" onClick={() => setConfigDraft(p => ({ ...p, hubspotAccessToken: null }))} className="text-[9px] text-red-400 hover:text-red-300 shrink-0 ml-2">
                                                {configDraft.hubspotAccessToken === null ? 'Se desconectará al guardar' : 'Desconectar'}
                                            </button>
                                        )}
                                    </div>
                                </div>
                                <div>
                                    <label className="flex items-center gap-2 text-[10px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">
                                        GoHighLevel API Key (v1, legacy)
                                        {configDraft.ghlConnected && configDraft.ghlVersion === 'v1' && configDraft.ghlApiKey === undefined && (
                                            <span className="text-green-400 normal-case font-black">✓ Conectado</span>
                                        )}
                                    </label>
                                    <input
                                        type="password"
                                        value={configDraft.ghlApiKey ?? ''}
                                        onChange={e => setConfigDraft(p => ({ ...p, ghlApiKey: e.target.value }))}
                                        className="w-full bg-black/40 border border-white/10 rounded-xl px-4 py-3 text-white focus:outline-none focus:border-indigo-500 transition-all text-xs font-mono"
                                        placeholder={configDraft.ghlVersion === 'v1' ? '•••••••• (dejalo vacío para no modificarlo)' : 'GHL no genera más keys v1 para cuentas nuevas...'}
                                        autoComplete="new-password"
                                        data-1p-ignore="true"
                                        data-lpignore="true"
                                        data-bwignore="true"
                                    />
                                    <div className="flex items-center justify-between mt-1">
                                        <p className="text-[9px] text-slate-500">GHL dio de baja las keys v1 para cuentas nuevas -- usá la conexión OAuth de abajo.</p>
                                        {configDraft.ghlVersion === 'v1' && (
                                            <button type="button" onClick={() => setConfigDraft(p => ({ ...p, ghlApiKey: null }))} className="text-[9px] text-red-400 hover:text-red-300 shrink-0 ml-2">
                                                {configDraft.ghlApiKey === null ? 'Se desconectará al guardar' : 'Desconectar'}
                                            </button>
                                        )}
                                    </div>
                                </div>
                                <div className="md:col-span-2">
                                    <GhlConnect
                                        instanceId={selected?.instance_id || selected?.id}
                                        connected={configDraft.ghlConnected && configDraft.ghlVersion === 'v2'}
                                    />
                                </div>
                             </div>
                        </div>

                        {/* 19 agosto 2026: se sacó la sección "Integraciones Adicionales
                            (Devs)" -- su único campo (Discord Bot Token) tenía el mismo
                            bug snake_case/camelCase ya arreglado para TikTok (sección
                            23 julio): el payload mandaba discord_token, el backend solo
                            lee camelCase, y aunque llegara nunca seteaba
                            external_mapping_key, así que el ruteo de webhooks jamás
                            funcionaba por este camino. Discord se conecta de verdad
                            desde el Centro de Canales (ChannelHub -> DiscordConnect,
                            bot compartido + guildId o bot propio con
                            applicationId/botToken/publicKey). */}

                        {/* 7 nov 2026: API de cuenta completa por tenant -- el backend
                            (routes/saas/apiKeysRoutes.js) ya estaba terminado y auditado,
                            pero no tenía ninguna pantalla propia. */}
                        <div className="mt-8 pt-6 border-t border-white/5">
                            <ApiKeysPanel />
                        </div>
                    </div>
                </div>

                {/* MODO DIOS: SRE Hardening Status */}
                <div className="bg-slate-900 border-2 border-indigo-500/20 rounded-[2.5rem] p-8 relative overflow-hidden group">
                  <div className="absolute top-0 right-0 p-6 opacity-10 group-hover:scale-110 transition-transform">
                      <Shield size={120} className="text-indigo-400" />
                  </div>
                  
                  <div className="relative z-10">
                    <div className="grid grid-cols-3 gap-3 mb-6">
                        {[
                            { label: 'AI Cascade', status: 'Active', icon: Zap, color: 'text-amber-400' },
                            { label: 'Multi-Engine', status: 'Synced', icon: RefreshCw, color: 'text-blue-400' },
                            { label: 'Memory Grid', status: 'Secure', icon: Bot, color: 'text-purple-400' }
                        ].map((item, i) => (
                            <div key={i} className="p-3 rounded-2xl bg-slate-950 border border-white/5">
                                <div className="flex items-center gap-2 mb-1.5">
                                    <item.icon size={12} className={item.color} />
                                    <span className="text-[8px] font-bold text-slate-500 uppercase tracking-wider">{item.label}</span>
                                </div>
                                <div className="flex justify-between items-center">
                                    <span className="text-[10px] font-black text-white">{item.status}</span>
                                    <div className={`w-1 h-1 rounded-full ${item.color.replace('text', 'bg')} animate-pulse`} />
                                </div>
                            </div>
                        ))}
                    </div>

                    <button onClick={handleDeploy}
                        disabled={saveState === 'saving'}
                        className={`w-full mt-6 py-4 rounded-2xl font-black text-xs uppercase tracking-[0.2em] transition-all shadow-2xl flex items-center justify-center gap-2 disabled:opacity-70 ${
                            saveState === 'saved'
                                ? 'bg-gradient-to-r from-emerald-600 to-emerald-500 shadow-emerald-600/30 text-white'
                                : saveState === 'error'
                                ? 'bg-gradient-to-r from-red-600 to-red-500 shadow-red-600/30 text-white'
                                : 'bg-gradient-to-r from-blue-600 to-indigo-700 hover:scale-[1.02] active:scale-[0.98] shadow-blue-600/30 text-white'
                        }`}>
                        {saveState === 'saving' && <><Loader2 size={16} className="animate-spin" /> Guardando...</>}
                        {saveState === 'saved' && <><Check size={16} /> ¡Guardado correctamente!</>}
                        {saveState === 'error' && <>⚠ Error al guardar</>}
                        {saveState === 'idle' && 'Deploy Final Configuration'}
                    </button>
                    <p className="text-center text-[8px] text-slate-600 mt-3 font-mono">ALEX IO SRE CORE • V5.1.2-GOLD • LATENCY: 42MS</p>
                </div>
            </div>
            </div>
            </div>

            {/* Sidebar Stats */}
            <div className="space-y-6">
                <div className="rounded-2xl p-6" style={{ background: C.surface, border: `1px solid ${C.border}` }}>
                    <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-slate-600 mb-4">Neural Health</h4>
                    <div className="space-y-4">
                        <div className="flex items-center justify-between">
                            <span className="text-xs text-slate-400">Estado</span>
                            <div className="flex items-center gap-2">
                                <div className={`w-2 h-2 rounded-full ${connectionStatus === 'online' ? 'bg-emerald-500 animate-pulse' : 'bg-red-500'}`} />
                                <span className={`text-xs font-bold ${connectionStatus === 'online' ? 'text-emerald-400' : 'text-red-400'}`}>
                                    {connectionStatus === 'online' ? 'ONLINE' : 'OFFLINE'}
                                </span>
                            </div>
                        </div>
                        <div className="w-full h-1 bg-slate-800 rounded-full mt-2 overflow-hidden">
                            <div className="h-full bg-indigo-500" style={{ width: '85%' }} />
                        </div>
                    </div>
                </div>

                <div className="rounded-2xl p-6 bg-gradient-to-br from-indigo-600/20 to-transparent border border-indigo-500/20">
                    <h4 className="text-[10px] font-black uppercase tracking-[0.2em] text-indigo-400 mb-4">Enterprise Tools</h4>
                    <div className="space-y-2">
                        <button onClick={() => setPhase('enterprise_wizard')} className="w-full p-3 rounded-xl bg-white/5 border border-white/5 text-xs font-bold text-slate-300 hover:bg-white/10 transition-all text-left flex items-center justify-between">
                            Ajustes Avanzados <ChevronRight size={14} />
                        </button>
                        <button onClick={() => setShowPromptWizard(true)} className="w-full p-3 rounded-xl bg-white/5 border border-white/5 text-xs font-bold text-slate-300 hover:bg-white/10 transition-all text-left flex items-center justify-between">
                            Regenerar Kernel <RotateCcw size={14} />
                        </button>
                    </div>
                </div>

                <PromptVersionHistory
                    instanceId={selected?.instance_id || selected?.id}
                    onRestore={(promptText) => {
                        setLocalPrompt(promptText);
                        setConfigDraft(p => ({ ...p, customPrompt: promptText }));
                    }}
                />

                <PromptRefinementPanel instanceId={selected?.instance_id || selected?.id} />

                <LearningInsightsPanel instanceId={selected?.instance_id || selected?.id} />

                <VoiceAgentPanel />

                {selected?.provider === 'baileys' && (
                    <WhatsAppGroupPanel instanceId={selected?.instance_id || selected?.id} />
                )}
            </div>
        </div>
    );

    return (
        <div className="h-full max-w-6xl mx-auto px-4 py-8 relative">
            {phase === 'select' && renderSelect()}
            {phase === 'advanced' && renderAdvanced()}
            
            {phase === 'enterprise_wizard' && (
                <EnterpriseWizard
                    config={{
                        botName: configDraft.name,
                        systemPrompt: configDraft.customPrompt,
                        voiceEnabled: configDraft.voiceEnabled,
                        voice: configDraft.voice,
                        maxWords: configDraft.maxWords,
                        maxMessages: configDraft.maxMessages,
                        manychatToken: configDraft.manychatToken
                    }}
                    onSave={(data) => {
                        setConfigDraft(prev => ({
                            ...prev,
                            name: data.botName,
                            customPrompt: data.systemPrompt,
                            voiceEnabled: data.voiceEnabled,
                            voice: data.voice,
                            maxWords: data.maxWords,
                            maxMessages: data.maxMessages,
                            manychatToken: data.manychatToken
                        }));
                        setPhase('advanced');
                        onSave();
                    }}
                    onCancel={() => setPhase('advanced')}
                />
            )}

            {phase === 'meta_wizard' && (
                <MetaWizard 
                    onComplete={(data) => {
                        setConfigDraft(prev => ({
                            ...prev,
                            provider: 'meta',
                            accessToken: data.accessToken,
                            phoneNumberId: data.phoneNumberId,
                            wabaId: data.wabaId,
                            manychatToken: data.verifyToken
                        }));
                        setPhase('advanced');
                        onSave();
                    }}
                    onCancel={() => setPhase('advanced')}
                />
            )}

            {showPromptWizard && (
                <PromptWizard
                    instanceName={configDraft.name || selected?.company_name || 'ALEX IO'}
                    initialBusinessType={presetBusinessType}
                    instanceId={selected?.instance_id || selected?.id}
                    onClose={() => setShowPromptWizard(false)}
                    onPromptGenerated={(prompt, hotLeadCriteria) => {
                        setConfigDraft(p => ({ ...p, customPrompt: prompt, hotLeadCriteria }));
                        setPhase('advanced');
                        setShowPromptWizard(false);
                    }}
                />
            )}

            <style dangerouslySetInnerHTML={{ __html: `
                .text-glow { text-shadow: 0 0 20px rgba(99,102,241,0.4); }
            `}} />
        </div>
    );
}

// 🔱 SRE Synchronization Pulse: 2026-05-03T00:45:00Z - ALL TAGS BALANCED.
