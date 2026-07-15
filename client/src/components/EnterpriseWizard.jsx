import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Bot, Mic, ShieldAlert, CheckCircle2, ArrowRight, ArrowLeft, Save, Info, Globe as GlobeIcon, Smartphone, Zap, Music, Cloud, MessageSquare, Loader, Play, Mail, ChevronDown, ChevronUp } from 'lucide-react';
import apiClient from '../api/apiClient';
import MetaConnect from './MetaConnect';
import EmailConnect from './EmailConnect';
import ManychatConnect from './ManychatConnect';
import WebBotConnect from './WebBotConnect';

const STEPS = [
  { id: 'identity', title: 'Identidad', icon: Bot, color: '#6366f1' },
  { id: 'strategy', title: 'Estrategia', icon: Zap, color: '#f59e0b' },
  { id: 'channels', title: 'Conectores', icon: GlobeIcon, color: '#0ea5e9' },
  { id: 'voice', title: 'Voz y Audio', icon: Mic, color: '#ec4899' },
  { id: 'summary', title: 'Despliegue', icon: CheckCircle2, color: '#10b981' }
];

const VOICE_OPTIONS = [
  { id: 'nova', name: 'Nova', desc: 'Enérgica y profesional' },
  { id: 'alloy', name: 'Alloy', desc: 'Versátil y equilibrada' },
  { id: 'echo', name: 'Echo', desc: 'Profunda y autoritaria' },
  { id: 'shimmer', name: 'Shimmer', desc: 'Clara y suave' },
  { id: 'minimax-hd', name: 'MiniMax HD', desc: 'Premium, alta fidelidad (Global)' },
  { id: 'minimax-zh', name: 'MiniMax CN', desc: 'Nativo Asiático (Ultra Realista)' },
  { id: 'onyx', name: 'Onyx', desc: 'Robusta y madura' }
];

const INDUSTRY_TEMPLATES = {
  bienes_raices: {
    label: '🏠 Bienes Raíces',
    industry: 'Bienes Raíces',
    salesStyle: 'consultivo',
    tone: 'profesional',
    targetCustomer: 'Personas buscando comprar, vender o alquilar propiedades',
    products: 'Casas, departamentos, terrenos, asesoría inmobiliaria'
  },
  ecommerce: {
    label: '🛒 E-commerce / Tienda Online',
    industry: 'E-commerce',
    salesStyle: 'directo',
    tone: 'amigable',
    targetCustomer: 'Compradores online que buscan productos con entrega rápida',
    products: 'Productos físicos, envíos, seguimiento de pedidos'
  },
  coaching: {
    label: '🧠 Coaching / Mentoría',
    industry: 'Coaching y Desarrollo Personal',
    salesStyle: 'educativo',
    tone: 'empatico',
    targetCustomer: 'Emprendedores y profesionales que quieren crecer',
    products: 'Sesiones 1:1, programas grupales, cursos online'
  },
  restaurante: {
    label: '🍕 Restaurante / Delivery',
    industry: 'Gastronomía',
    salesStyle: 'amigable',
    tone: 'divertido',
    targetCustomer: 'Personas que quieren pedir comida a domicilio o reservar mesa',
    products: 'Menú del día, combos, delivery, reservas'
  },
  clinica: {
    label: '🏥 Clínica / Salud',
    industry: 'Salud y Bienestar',
    salesStyle: 'soporte',
    tone: 'empatico',
    targetCustomer: 'Pacientes buscando turnos, información o seguimiento médico',
    products: 'Consultas médicas, turnos, estudios, seguimiento'
  },
  fitness: {
    label: '💪 Gimnasio / Fitness',
    industry: 'Fitness y Deporte',
    salesStyle: 'entusiasta',
    tone: 'entusiasta',
    targetCustomer: 'Personas que quieren empezar a entrenar o mejorar su físico',
    products: 'Membresías, clases grupales, personal trainer, planes nutricionales'
  },
  agencia: {
    label: '📱 Agencia de Marketing',
    industry: 'Marketing Digital',
    salesStyle: 'consultivo',
    tone: 'autoridad',
    targetCustomer: 'Dueños de negocios que necesitan más clientes y visibilidad online',
    products: 'Gestión de redes, publicidad digital, diseño web, SEO'
  },
  custom: {
    label: '✏️ Personalizado (empezar de cero)',
    industry: '',
    salesStyle: 'consultivo',
    tone: 'profesional',
    targetCustomer: '',
    products: ''
  }
};
export default function EnterpriseWizard({ config, onSave, onCancel }) {
  if (typeof onSave !== "function") {
    console.error("Critical: onSave prop is missing or not a function in EnterpriseWizard");
    return (
      <div className="p-8 text-center text-red-500 bg-red-500/10 rounded-3xl border border-red-500/20">
        <ShieldAlert className="w-12 h-12 mx-auto mb-4" />
        <h3 className="font-bold text-xl">Error de Integración</h3>
        <p className="text-sm mt-2 text-slate-400">El componente no ha recibido la función de guardado (onSave).</p>
      </div>
    );
  }

  const [step, setStep] = useState(0);
  const [data, setData] = useState({
    botName: config?.botName || config?.companyName || 'ALEX IO',
    systemPrompt: config?.systemPrompt || config?.customPrompt || '',
    voiceEnabled: config?.voiceEnabled || false,
    voice: config?.voice || 'onyx',
    maxWords: config?.maxWords || 50,
    maxMessages: config?.maxMessages || 100,
    provider: config?.provider || 'baileys',
    accessToken: config?.accessToken || '',
    metaPhoneNumberId: config?.metaPhoneNumberId || '',
    d360ApiKey: config?.d360ApiKey || '',
    discordToken: config?.discordToken || '',
    discordPublicKey: config?.discordPublicKey || '',
    discordAppId: config?.discordAppId || '',
    tiktokAccessToken: config?.tiktokAccessToken || '',
    tiktokSellerId: config?.tiktokSellerId || '',
    manychatToken: config?.manychatToken || '',
    targetLanguage: config?.targetLanguage || 'es'
  });

  const [validating, setValidating] = useState(null);
  const [validationStatus, setValidationStatus] = useState({ tiktok: null, discord: null, whatsapp: null });
  const [expandedCard, setExpandedCard] = useState(null);
  const [copilotInstruction, setCopilotInstruction] = useState('');
  const [selectedTemplate, setSelectedTemplate] = useState(null);

  const toggleCard = (cardId) => {
    setExpandedCard(prev => prev === cardId ? null : cardId);
  };

  const canAdvance = () => {
    switch (STEPS[step].id) {
      case 'identity':
        return data.botName?.trim().length > 0 && data.industry?.trim().length > 0;
      case 'strategy':
        return data.systemPrompt?.trim().length > 10;
      default:
        return true;
    }
  };

  const applyTemplate = (templateKey) => {
    const tpl = INDUSTRY_TEMPLATES[templateKey];
    if (!tpl) return;
    setSelectedTemplate(templateKey);
    setData(prev => ({
      ...prev,
      industry: tpl.industry || prev.industry,
      salesStyle: tpl.salesStyle || prev.salesStyle,
      tone: tpl.tone || prev.tone,
      targetCustomer: tpl.targetCustomer || prev.targetCustomer,
      products: tpl.products || prev.products
    }));
  };

  const handleCopilot = async () => {
    if (!copilotInstruction.trim() || !data.systemPrompt?.trim()) return;
    setValidating('copilot');
    try {
      const { data: result } = await apiClient.post('/api/saas/prompt-copilot', {
        currentPrompt: data.systemPrompt,
        instruction: copilotInstruction
      });
      if (result.prompt) {
        handleChange('systemPrompt', result.prompt);
        setCopilotInstruction('');
      }
    } catch (e) {
      alert('Error del copiloto: ' + (e.response?.data?.error || e.message));
    } finally {
      setValidating(null);
    }
  };

  const next = () => setStep(s => Math.min(s + 1, STEPS.length - 1));
  const prev = () => setStep(s => Math.max(s - 1, 0));

  const handleChange = (field, value) => {
    setData(prev => ({ ...prev, [field]: value }));
    if (field.startsWith('tiktok')) setValidationStatus(s => ({ ...s, tiktok: null }));
    if (field.startsWith('discord')) setValidationStatus(s => ({ ...s, discord: null }));
  };

  const handleValidate = async (platform) => {
    setValidating(platform);
    try {
        const payload = platform === 'tiktok' 
            ? { tiktokAccessToken: data.tiktokAccessToken, tiktokSellerId: data.tiktokSellerId }
            : { discordToken: data.discordToken };
        
        const res = await fetch(`/api/saas/validate-credentials/${platform}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload)
        });
        const result = await res.json();
        setValidationStatus(s => ({ ...s, [platform]: result.success ? 'success' : 'error' }));
    } catch (e) {
        setValidationStatus(s => ({ ...s, [platform]: 'error' }));
    } finally {
        setValidating(null);
    }
  };

  const renderStep = () => {
    switch (STEPS[step].id) {
      case 'identity':
        return (
          <div className="space-y-6">
            {/* Industry Templates */}
            {!selectedTemplate && (
              <div className="space-y-3">
                <label className="block text-[10px] font-black text-amber-400 mb-1.5 uppercase tracking-wider flex items-center gap-2">
                  <Zap size={12} /> Elige tu industria para arrancar más rápido
                </label>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                  {Object.entries(INDUSTRY_TEMPLATES).map(([key, tpl]) => (
                    <button
                      key={key}
                      onClick={() => applyTemplate(key)}
                      className="p-3 rounded-xl border border-slate-700 bg-slate-800 hover:bg-indigo-950 hover:border-indigo-500/30 text-left transition-all"
                    >
                      <div className="text-xs font-bold text-white">{tpl.label}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
            {selectedTemplate && (
              <div className="flex items-center justify-between p-3 bg-emerald-950 rounded-xl border border-emerald-900">
                <span className="text-xs text-emerald-400 font-bold">✅ Plantilla "{INDUSTRY_TEMPLATES[selectedTemplate]?.label}" aplicada</span>
                <button onClick={() => { setSelectedTemplate(null); }} className="text-[10px] text-slate-400 hover:text-white underline">Cambiar</button>
              </div>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-[10px] font-black text-slate-500 mb-1.5 uppercase tracking-wider">Nombre del Negocio</label>
                <input
                  type="text"
                  value={data.botName || ''}
                  onChange={(e) => handleChange('botName', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-3 text-white text-xs focus:ring-2 focus:ring-indigo-500/50 outline-none transition-all"
                  placeholder="Ej: Fitness Pro Max"
                />
              </div>
              <div>
                <label className="block text-[10px] font-black text-slate-500 mb-1.5 uppercase tracking-wider">Industria / Nicho</label>
                <input
                  type="text"
                  value={data.industry || ''}
                  onChange={(e) => handleChange('industry', e.target.value)}
                  className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-3 text-white text-xs focus:ring-2 focus:ring-indigo-500/50 outline-none transition-all"
                  placeholder="Ej: Bienes Raíces, Coaching..."
                />
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-black text-slate-500 mb-1.5 uppercase tracking-wider">¿Quién es tu Cliente Ideal?</label>
              <textarea
                value={data.targetCustomer || ''}
                onChange={(e) => handleChange('targetCustomer', e.target.value)}
                rows={2}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-3 text-white text-xs focus:ring-2 focus:ring-indigo-500/50 outline-none transition-all resize-none"
                placeholder="Ej: Dueños de negocios de 30-50 años que buscan..."
              />
            </div>

            <div>
              <label className="block text-[10px] font-black text-slate-500 mb-1.5 uppercase tracking-wider">Tus Productos y Oferta Irresistible</label>
              <textarea
                value={data.products || ''}
                onChange={(e) => handleChange('products', e.target.value)}
                rows={3}
                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-3 text-white text-xs focus:ring-2 focus:ring-indigo-500/50 outline-none transition-all resize-none"
                placeholder="Lista tus 3 productos principales y sus precios o beneficios..."
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-[10px] font-black text-slate-500 mb-1.5 uppercase tracking-wider">Estilo de Venta</label>
                <select
                  value={data.salesStyle || 'consultivo'}
                  onChange={(e) => handleChange('salesStyle', e.target.value)}
                  className="w-full border border-slate-700 rounded-xl px-4 py-3 text-xs focus:ring-2 focus:ring-indigo-500/50 outline-none appearance-none"
                  style={{ backgroundColor: '#1e293b', color: '#e2e8f0' }}
                >
                  <option value="consultivo">Consultivo (Escucha y ayuda)</option>
                  <option value="agresivo">Cierre Rápido (Escasez y Urgencia)</option>
                  <option value="amigable">Amigable (Construye confianza)</option>
                  <option value="educativo">Educativo / Basado en Valor (Aporta valor antes de vender)</option>
                  <option value="directo">Directo al Grano (Resolución inmediata)</option>
                  <option value="soporte">Soporte y Post-Venta (Resolución y retención)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-black text-slate-500 mb-1.5 uppercase tracking-wider">Tono de Comunicación</label>
                <select
                  value={data.tone || 'profesional'}
                  onChange={(e) => handleChange('tone', e.target.value)}
                  className="w-full border border-slate-700 rounded-xl px-4 py-3 text-xs focus:ring-2 focus:ring-indigo-500/50 outline-none appearance-none"
                  style={{ backgroundColor: '#1e293b', color: '#e2e8f0' }}
                >
                  <option value="profesional">Profesional y Serio</option>
                  <option value="divertido">Divertido y Cercano</option>
                  <option value="autoridad">Líder de Opinión / Autoridad</option>
                  <option value="empatico">Empático y Cálido (Máxima contención)</option>
                  <option value="entusiasta">Entusiasta y Persuasivo (Alta energía)</option>
                  <option value="irreverente">Irreverente / Rebelde (Humor y disrupción)</option>
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-black text-slate-500 mb-1.5 uppercase tracking-wider">Idioma Nativo del Agente</label>
                <select
                  value={data.targetLanguage || 'es'}
                  onChange={(e) => handleChange('targetLanguage', e.target.value)}
                  className="w-full border border-slate-700 rounded-xl px-4 py-3 text-xs focus:ring-2 focus:ring-indigo-500/50 outline-none appearance-none"
                  style={{ backgroundColor: '#1e293b', color: '#e2e8f0' }}
                >
                  <option value="es">Español (Latino / España)</option>
                  <option value="en">English (Universal)</option>
                  <option value="fr">Français (France / Canada)</option>
                  <option value="de">Deutsch (Deutschland)</option>
                  <option value="zh">Mandarin Chinese (Zhōngwén)</option>
                  <option value="hi">Hindi (Bhārat)</option>
                  <option value="ar">Arabic (العربية)</option>
                  <option value="pt">Português (Brasil / Portugal)</option>
                  <option value="it">Italiano (Italia)</option>
                  <option value="ja">日本語 / Japonés (Nihongo)</option>
                  <option value="adaptive">Multi-idioma Adaptativo (Detección automática)</option>
                </select>
              </div>
            </div>
          </div>
        );
      case 'strategy':
        return (
          <div className="space-y-6">
            <div className="bg-indigo-600/10 border border-indigo-500/20 p-6 rounded-3xl relative overflow-hidden group">
                <div className="relative z-10">
                    <h4 className="text-white font-bold mb-1 flex items-center gap-2">
                        <Zap size={16} className="text-amber-400" /> Ingeniería de Prompt Pro
                    </h4>
                    <p className="text-[10px] text-slate-400 mb-4">Genera el cerebro de tu bot basándote en tu identidad de negocio.</p>
                    
                    <button 
                        onClick={async () => {
                            setValidating('prompt');
                            try {
                                const { data: result } = await apiClient.post('/api/saas/generate-prompt', {
                                    businessName: data.botName,
                                    businessType: data.industry,
                                    extra: data.products,
                                    tone: data.tone,
                                    objective: data.salesStyle,
                                    audience: data.targetCustomer,
                                    language: data.targetLanguage || 'es',
                                    formality: data.tone,
                                    emojis: 'moderado',
                                    faqs: [],
                                    limits: ['No inventar precios ni datos no proporcionados', 'No dar consejos médicos ni legales'],
                                    humanHandoff: 'Cuando el cliente pida hablar con un humano o el bot no sepa responder'
                                });
                                if (result.prompt) {
                                    handleChange('systemPrompt', result.prompt);
                                }
                            } catch (e) {
                                console.error("Error generating prompt:", e);
                                const status = e.response?.status;
                                const reason = e.response?.data?.reason;
                                const details = e.response?.data?.details || e.response?.data?.error || e.message;
                                const isExpired = reason === 'Token expired' || e.response?.data?.code === 'TOKEN_EXPIRED' || String(details).toLowerCase().includes('expired');
                                if (isExpired) {
                                  alert('Tu sesión expiró. Volvé a iniciar sesión para generar el prompt.');
                                } else {
                                  alert(`Error generando prompt: ${status ? `HTTP ${status} | ` : ''}${details}`);
                                }
                            } finally {
                                setValidating(null);
                            }
                        }}
                        disabled={validating === 'prompt'}
                        className="px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white text-[10px] font-black uppercase tracking-widest rounded-xl transition-all shadow-lg shadow-indigo-600/20 flex items-center gap-2 disabled:opacity-50"
                    >
                        {validating === 'prompt' ? <Loader className="animate-spin" size={14} /> : <Zap size={14} />}
                        Generar Cerebro con IA
                    </button>
                </div>
            </div>

            <div className="pt-4 border-t border-slate-800">
              <div className="flex justify-between mb-3">
                <label className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Límite de Palabras por Respuesta</label>
                <span className="text-xs font-mono font-bold text-indigo-400">{data.maxWords} palabras</span>
              </div>
              <input
                type="range"
                min="10"
                max="300"
                value={data.maxWords}
                onChange={(e) => handleChange('maxWords', parseInt(e.target.value))}
                className="w-full h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer"
              />
              <div className="flex justify-between mt-2 text-[9px] text-slate-500 font-mono">
                <span>CONCISO</span>
                <span>DETALLADO</span>
              </div>
            </div>

            <div>
              <label className="block text-[10px] font-black text-slate-500 mb-1.5 uppercase tracking-wider">System Prompt (El Cerebro del Agente)</label>
              <textarea
                value={data.systemPrompt || ''}
                onChange={(e) => handleChange('systemPrompt', e.target.value)}
                rows={10}
                className="w-full bg-black/40 border border-slate-700 rounded-2xl px-4 py-4 text-white text-xs font-mono focus:ring-2 focus:ring-indigo-500/50 outline-none transition-all resize-none leading-relaxed"
                placeholder="Aquí aparecerán las instrucciones detalladas de tu bot..."
              />
              <p className="text-[9px] text-slate-600 mt-2 italic">Puedes editar este texto manualmente o generarlo automáticamente con el botón superior.</p>

              {/* Prompt Copilot */}
              {data.systemPrompt?.trim().length > 20 && (
                <div className="mt-4 p-4 bg-amber-500/5 border border-amber-500/20 rounded-2xl space-y-3">
                  <label className="text-[10px] font-black text-amber-400 uppercase tracking-widest flex items-center gap-2">
                    <Zap size={12} /> Copiloto IA — Mejorar el prompt
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={copilotInstruction}
                      onChange={(e) => setCopilotInstruction(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && handleCopilot()}
                      className="flex-1 bg-black/40 border border-slate-700 rounded-xl px-4 py-2.5 text-white text-xs focus:ring-2 focus:ring-amber-500/50 outline-none"
                      placeholder='Ej: "Hazlo más persuasivo" o "Agrega manejo de objeciones de precio"'
                    />
                    <button
                      onClick={handleCopilot}
                      disabled={validating === 'copilot' || !copilotInstruction.trim()}
                      className="px-4 py-2.5 bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-black uppercase tracking-widest rounded-xl transition-all flex items-center gap-2 disabled:opacity-50"
                    >
                      {validating === 'copilot' ? <Loader className="animate-spin" size={14} /> : <Zap size={14} />}
                      Mejorar
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      case 'channels':
        return (
          <div className="space-y-6">
            <div className="p-4 bg-indigo-500/5 rounded-xl border border-indigo-500/10">
                <p className="text-[11px] text-indigo-400 font-medium">Configura las credenciales de tus canales principales y secundarios.</p>
            </div>

            {/* WhatsApp - THE CORE */}
            <div className="space-y-3">
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-[0.2em] flex items-center gap-2">
                    <MessageSquare size={12} className="text-emerald-400" /> WhatsApp Business Core
                </label>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    <button 
                        onClick={() => handleChange('provider', 'baileys')}
                        className={`p-4 rounded-xl border text-left transition-all ${data.provider === 'baileys' ? 'bg-indigo-950 border-indigo-500/50' : 'bg-slate-800 border-slate-700 opacity-60'}`}
                    >
                        <div className="flex items-center justify-between mb-2">
                            <Smartphone size={16} className={data.provider === 'baileys' ? 'text-indigo-400' : 'text-slate-500'} />
                            {data.provider === 'baileys' && <CheckCircle2 size={12} className="text-indigo-400" />}
                        </div>
                        <div className="text-xs font-bold text-white">Baileys</div>
                        <div className="text-[9px] text-slate-500 mt-1">Directo QR. Gratis.</div>
                    </button>
                    <button 
                        onClick={() => handleChange('provider', 'meta')}
                        className={`p-4 rounded-xl border text-left transition-all ${data.provider === 'meta' ? 'bg-blue-500/10 border-blue-500/50' : 'bg-slate-800 border-slate-700 opacity-60'}`}
                    >
                        <div className="flex items-center justify-between mb-2">
                            <Cloud size={16} className={data.provider === 'meta' ? 'text-blue-400' : 'text-slate-500'} />
                            {data.provider === 'meta' && <CheckCircle2 size={12} className="text-blue-400" />}
                        </div>
                        <div className="text-xs font-bold text-white">Meta Cloud</div>
                        <div className="text-[9px] text-slate-500 mt-1">Oficial. Escalable.</div>
                    </button>
                    <button 
                        onClick={() => handleChange('provider', '360dialog')}
                        className={`p-4 rounded-xl border text-left transition-all ${data.provider === '360dialog' ? 'bg-emerald-950 border-emerald-500/50' : 'bg-slate-800 border-slate-700 opacity-60'}`}
                    >
                        <div className="flex items-center justify-between mb-2">
                            <GlobeIcon size={16} className={data.provider === '360dialog' ? 'text-emerald-400' : 'text-slate-500'} />
                            {data.provider === '360dialog' && <CheckCircle2 size={12} className="text-emerald-400" />}
                        </div>
                        <div className="text-xs font-bold text-white">360Dialog</div>
                        <div className="text-[9px] text-slate-500 mt-1">Premium BSP.</div>
                    </button>
                </div>
                
                {data.provider === 'meta' && (
                    <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }} className="space-y-2">
                         <input
                            type="text"
                            value={data.metaPhoneNumberId}
                            onChange={(e) => handleChange('metaPhoneNumberId', e.target.value)}
                            className="w-full bg-slate-800 border border-blue-500/30 rounded-lg px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all text-xs"
                            placeholder="Meta Phone Number ID"
                        />
                         <input
                            type="password"
                            value={data.accessToken}
                            onChange={(e) => handleChange('accessToken', e.target.value)}
                            className="w-full bg-slate-800 border border-blue-500/30 rounded-lg px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-blue-500/50 transition-all text-xs font-mono"
                            placeholder="Meta Access Token (System User)"
                        />
                    </motion.div>
                )}

                {data.provider === '360dialog' && (
                    <motion.div initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}>
                         <input
                            type="password"
                            value={data.d360ApiKey}
                            onChange={(e) => handleChange('d360ApiKey', e.target.value)}
                            className="w-full bg-slate-800 border border-emerald-500/30 rounded-lg px-4 py-3 text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all text-xs font-mono"
                            placeholder="360Dialog API Key"
                        />
                    </motion.div>
                )}
            </div>

            <div className="space-y-4 pt-4 border-t border-slate-800">
                <label className="block text-[10px] font-black text-slate-500 uppercase tracking-[0.2em]">Centro Omnicanal Visual</label>
                
                <div className="grid grid-cols-1 gap-3">
                    {/* Meta / Facebook / Instagram */}
                    <div className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden transition-all">
                        <button onClick={() => toggleCard('meta')} className="w-full flex items-center justify-between p-4 hover:bg-slate-800 transition-colors text-left">
                            <div className="flex items-center gap-3">
                                <div className="p-2 rounded-lg bg-black/20 text-[#1877F2]"><Smartphone size={18} /></div>
                                <div>
                                    <h4 className="text-sm font-bold text-white flex items-center gap-2">
                                        Facebook Messenger + Instagram
                                        {data.metaPhoneNumberId ? (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Conectado</span>
                                        ) : (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1 h-1 rounded-full border border-slate-500" /> No configurado</span>
                                        )}
                                    </h4>
                                    <p className="text-[10px] text-slate-400 mt-0.5">Integración oficial vía OAuth (Meta Cloud API)</p>
                                </div>
                            </div>
                            {expandedCard === 'meta' ? <ChevronUp size={16} className="text-slate-500" /> : <ChevronDown size={16} className="text-slate-500" />}
                        </button>
                        <AnimatePresence>
                            {expandedCard === 'meta' && (
                                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="border-t border-slate-800 overflow-hidden">
                                    <div className="p-4 bg-black/20"><MetaConnect instanceId={config?.instance_id || config?.id} companyName={data.botName} /></div>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>

                    {/* TikTok */}
                    <div className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden transition-all">
                        <button onClick={() => toggleCard('tiktok')} className="w-full flex items-center justify-between p-4 hover:bg-slate-800 transition-colors text-left">
                            <div className="flex items-center gap-3">
                                <div className="p-2 rounded-lg bg-black/20 text-pink-500"><Music size={18} /></div>
                                <div>
                                    <h4 className="text-sm font-bold text-white flex items-center gap-2">
                                        TikTok Shop / Seller
                                        {validationStatus.tiktok === 'success' || data.tiktokSellerId ? (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Conectado</span>
                                        ) : validationStatus.tiktok === 'error' ? (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 uppercase tracking-wider">⚠ Inválido</span>
                                        ) : (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1 h-1 rounded-full border border-slate-500" /> No configurado</span>
                                        )}
                                    </h4>
                                    <p className="text-[10px] text-slate-400 mt-0.5">Sincroniza mensajes de tu tienda TikTok</p>
                                </div>
                            </div>
                            {expandedCard === 'tiktok' ? <ChevronUp size={16} className="text-slate-500" /> : <ChevronDown size={16} className="text-slate-500" />}
                        </button>
                        <AnimatePresence>
                            {expandedCard === 'tiktok' && (
                                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="border-t border-slate-800 overflow-hidden">
                                    <div className="p-4 bg-black/20 space-y-3">
                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                                            <div>
                                                <label className="block text-[10px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Seller ID</label>
                                                <input type="text" value={data.tiktokSellerId} onChange={(e) => handleChange('tiktokSellerId', e.target.value)} className="w-full bg-black/40 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-pink-500/50 transition-all text-xs" placeholder="Tu Seller ID..." />
                                            </div>
                                            <div>
                                                <label className="block text-[10px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Access Token</label>
                                                <input type="password" value={data.tiktokAccessToken} onChange={(e) => handleChange('tiktokAccessToken', e.target.value)} className="w-full bg-black/40 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-pink-500/50 transition-all text-xs font-mono" placeholder="Tu Access Token..." />
                                            </div>
                                        </div>
                                        <button onClick={() => handleValidate('tiktok')} disabled={validating === 'tiktok'} className="px-4 py-2 bg-pink-600 hover:bg-pink-500 text-white text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center gap-2">
                                            {validating === 'tiktok' ? <Loader className="animate-spin" size={14} /> : <CheckCircle2 size={14} />}
                                            Validar y Guardar
                                        </button>
                                    </div>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>

                    {/* Discord */}
                    <div className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden transition-all">
                        <button onClick={() => toggleCard('discord')} className="w-full flex items-center justify-between p-4 hover:bg-slate-800 transition-colors text-left">
                            <div className="flex items-center gap-3">
                                <div className="p-2 rounded-lg bg-black/20 text-[#5865F2]"><GlobeIcon size={18} /></div>
                                <div>
                                    <h4 className="text-sm font-bold text-white flex items-center gap-2">
                                        Discord Server Bot
                                        {validationStatus.discord === 'success' || data.discordToken ? (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Conectado</span>
                                        ) : validationStatus.discord === 'error' ? (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-400 uppercase tracking-wider">⚠ Inválido</span>
                                        ) : (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1 h-1 rounded-full border border-slate-500" /> No configurado</span>
                                        )}
                                    </h4>
                                    <p className="text-[10px] text-slate-400 mt-0.5">Responde en canales y mensajes directos de Discord</p>
                                </div>
                            </div>
                            {expandedCard === 'discord' ? <ChevronUp size={16} className="text-slate-500" /> : <ChevronDown size={16} className="text-slate-500" />}
                        </button>
                        <AnimatePresence>
                            {expandedCard === 'discord' && (
                                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="border-t border-slate-800 overflow-hidden">
                                    <div className="p-4 bg-black/20 space-y-3">
                                        <div>
                                            <label className="block text-[10px] font-bold text-slate-500 mb-1.5 uppercase tracking-wider">Bot Token</label>
                                            <input type="password" value={data.discordToken} onChange={(e) => handleChange('discordToken', e.target.value)} className="w-full bg-black/40 border border-slate-700 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-[#5865F2]/50 transition-all text-xs font-mono" placeholder="Tu Discord Bot Token..." />
                                        </div>
                                        <button onClick={() => handleValidate('discord')} disabled={validating === 'discord'} className="px-4 py-2 bg-[#5865F2] hover:bg-[#4752C4] text-white text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center gap-2">
                                            {validating === 'discord' ? <Loader className="animate-spin" size={14} /> : <CheckCircle2 size={14} />}
                                            Validar Token
                                        </button>
                                    </div>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>

                    {/* ManyChat */}
                    <div className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden transition-all">
                        <button onClick={() => toggleCard('manychat')} className="w-full flex items-center justify-between p-4 hover:bg-slate-800 transition-colors text-left">
                            <div className="flex items-center gap-3">
                                <div className="p-2 rounded-lg bg-black/20 text-[#FF6B35]"><Zap size={18} /></div>
                                <div>
                                    <h4 className="text-sm font-bold text-white flex items-center gap-2">
                                        ManyChat Integration
                                        {data.manychatToken ? (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Conectado</span>
                                        ) : (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1 h-1 rounded-full border border-slate-500" /> No configurado</span>
                                        )}
                                    </h4>
                                    <p className="text-[10px] text-slate-400 mt-0.5">Integración legacy para flujos visuales (IG/FB)</p>
                                </div>
                            </div>
                            {expandedCard === 'manychat' ? <ChevronUp size={16} className="text-slate-500" /> : <ChevronDown size={16} className="text-slate-500" />}
                        </button>
                        <AnimatePresence>
                            {expandedCard === 'manychat' && (
                                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="border-t border-slate-800 overflow-hidden">
                                        <div className="p-4 bg-black/20">
                                            <ManychatConnect />
                                        </div>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>

                    {/* WebChat (Bot en tu Web) */}
                    <div className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden transition-all">
                        <button onClick={() => toggleCard('webbot')} className="w-full flex items-center justify-between p-4 hover:bg-slate-800 transition-colors text-left">
                            <div className="flex items-center gap-3">
                                <div className="p-2 rounded-lg bg-indigo-500/20 text-indigo-400"><GlobeIcon size={18} /></div>
                                <div>
                                    <h4 className="text-sm font-bold text-white flex items-center gap-2">
                                        Bot en tu Web
                                        {data.botName ? (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Listo</span>
                                        ) : (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1 h-1 rounded-full border border-slate-500" /> No configurado</span>
                                        )}
                                    </h4>
                                    <p className="text-[10px] text-slate-400 mt-0.5">Instalá tu asistente IA en cualquier web. Sin costos de API.</p>
                                </div>
                            </div>
                            {expandedCard === 'webbot' ? <ChevronUp size={16} className="text-slate-500" /> : <ChevronDown size={16} className="text-slate-500" />}
                        </button>
                        <AnimatePresence>
                            {expandedCard === 'webbot' && (
                                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="border-t border-slate-800 overflow-hidden">
                                    <div className="p-4 bg-black/20"><WebBotConnect instanceId={config?.instance_id || config?.id} botName={data.botName} /></div>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>

                    {/* Email Inteligente */}
                    <div className="bg-slate-800 border border-slate-700 rounded-xl overflow-hidden transition-all">
                        <button onClick={() => toggleCard('email')} className="w-full flex items-center justify-between p-4 hover:bg-slate-800 transition-colors text-left">
                            <div className="flex items-center gap-3">
                                <div className="p-2 rounded-lg bg-black/20 text-[#6366F1]"><Mail size={18} /></div>
                                <div>
                                    <h4 className="text-sm font-bold text-white flex items-center gap-2">
                                        Email Inteligente
                                        {data.botName ? (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1.5 h-1.5 rounded-full bg-emerald-500" /> Listo</span>
                                        ) : (
                                            <span className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 uppercase tracking-wider flex items-center gap-1"><span className="w-1 h-1 rounded-full border border-slate-500" /> No configurado</span>
                                        )}
                                    </h4>
                                    <p className="text-[10px] text-slate-400 mt-0.5">Responde correos de clientes automáticamente con IA</p>
                                </div>
                            </div>
                            {expandedCard === 'email' ? <ChevronUp size={16} className="text-slate-500" /> : <ChevronDown size={16} className="text-slate-500" />}
                        </button>
                        <AnimatePresence>
                            {expandedCard === 'email' && (
                                <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="border-t border-slate-800 overflow-hidden">
                                    <div className="p-4 bg-black/20"><EmailConnect companyName={data.botName} /></div>
                                </motion.div>
                            )}
                        </AnimatePresence>
                    </div>
                </div>
            </div>
          </div>
        );
      case 'voice':
        return (
          <div className="space-y-6">
            <div className="flex items-center justify-between p-4 bg-slate-800 rounded-xl border border-slate-700">
              <div>
                <div className="font-semibold text-white">Activar Respuestas de Voz</div>
                <div className="text-xs text-slate-400">El bot responderá con audio a mensajes de texto</div>
              </div>
              <button
                onClick={() => handleChange('voiceEnabled', !data.voiceEnabled)}
                className={`w-12 h-6 rounded-full transition-all relative ${data.voiceEnabled ? 'bg-pink-500' : 'bg-slate-700'}`}
              >
                <div className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-all ${data.voiceEnabled ? 'right-1' : 'left-1'}`} />
              </button>
            </div>

            {data.voiceEnabled && (
              <div className="grid grid-cols-2 gap-3">
                {VOICE_OPTIONS.map(v => (
                  <button
                    key={v.id}
                    onClick={() => handleChange('voice', v.id)}
                    className={`p-3 rounded-xl border text-left transition-all relative group/voice ${
                      data.voice === v.id ? 'bg-pink-500/20 border-pink-500/50 text-white' : 'bg-slate-800 border-slate-700 text-slate-400'
                    }`}
                  >
                    <div className="flex justify-between items-start">
                      <div>
                        <div className="text-sm font-bold">{v.name}</div>
                        <div className="text-[10px] opacity-70">{v.desc}</div>
                      </div>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          apiClient.post('/api/voice/preview', { 
                            text: `Hola, soy una voz de ALEX IO.`,
                            voice: v.id 
                          }).then(({data}) => {
                            if (data.audioUrl) new Audio(data.audioUrl).play();
                          }).catch(err => console.error('Preview error', err));
                        }}
                        className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 opacity-0 group-hover/voice:opacity-100 transition-opacity"
                      >
                        <Play size={10} className="text-pink-400" />
                      </button>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>
        );
      case 'summary':
        const generatedPrompt = data.systemPrompt || '(Aún no se ha generado un prompt. Vuelve al paso 2 y haz clic en "Generar Cerebro con IA" o escríbelo manualmente.)';

        return (
          <div className="space-y-4">
            <div className="bg-slate-950 rounded-xl border border-slate-700 overflow-hidden">
              <div className="bg-slate-800 px-4 py-2 border-b border-slate-800 flex justify-between items-center">
                <span className="text-[10px] font-mono text-slate-500 uppercase tracking-widest">Enterprise_Manifest_v5.0</span>
                <div className="flex gap-2">
                    <span className="text-[9px] font-mono text-emerald-500/70 border border-emerald-900 px-2 rounded">PROMPT_GENERATED</span>
                    <span className="text-[9px] font-mono text-blue-500/70 border border-blue-500/20 px-2 rounded">LEAD_SCORING_ON</span>
                </div>
              </div>
              <div className="p-4 space-y-3">
                <div className="p-3 bg-slate-800 rounded-lg border border-slate-800">
                    <p className="text-[10px] font-mono text-slate-400 leading-relaxed italic line-clamp-4">
                        {generatedPrompt}
                    </p>
                </div>
                {[
                  { label: 'Identidad', value: data.botName },
                  { label: 'Canal Principal', value: data.provider === 'baileys' ? 'WhatsApp (QR)' : 'WhatsApp (Meta)' },
                  { label: 'Voz IA', value: data.voiceEnabled ? data.voice.toUpperCase() : 'Desactivado' },
                  { label: 'Estrategia', value: `${data.salesStyle} / ${data.tone}` }
                ].map((item, idx) => (
                  <div key={idx} className="flex justify-between text-[10px] border-b border-slate-800 pb-2">
                    <span className="text-slate-500 font-bold uppercase">{item.label}</span>
                    <span className="text-white font-mono">{item.value || 'N/A'}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="p-4 bg-emerald-950 rounded-xl border border-emerald-900 flex items-start gap-3">
              <CheckCircle2 size={18} className="text-emerald-400 shrink-0" />
              <p className="text-[11px] text-slate-400 leading-tight">
                Cerebro optimizado. El sistema ha generado un Prompt de Ingeniería Nivel 5 basado en tus respuestas.
              </p>
            </div>
          </div>
        );
      default:
        return null;
    }
  };

  return (
    <div className="bg-[var(--bg-primary)] rounded-2xl border border-[var(--border)] shadow-2xl overflow-hidden max-w-2xl w-full mx-auto my-8 animate-in zoom-in-95">
      {/* Header */}
      <div className="bg-[var(--bg-secondary)] px-6 py-4 border-b border-[var(--border)] flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-[var(--accent)] flex items-center justify-center border border-[var(--accent)]/30">
            <Bot size={18} className="text-[var(--accent)]" />
          </div>
          <div>
            <h2 className="text-[var(--text-primary)] font-bold leading-none mb-1">Executive Wizard</h2>
            <p className="text-[9px] text-[var(--text-secondary)] uppercase tracking-widest">Enterprise Edition</p>
          </div>
        </div>
        <div className="flex gap-1.5">
          {STEPS.map((s, i) => (
            <div
              key={s.id}
              className={`w-2 h-2 rounded-full transition-all duration-300 ${i <= step ? 'bg-indigo-500 shadow-[0_0_8px_#6366f1]' : 'bg-slate-700'}`}
            />
          ))}
        </div>
      </div>

      {/* Body */}
      <div className="p-8 min-h-[400px]">
        <div className="flex items-center gap-4 mb-8">
          <div className="p-2 rounded-lg" style={{ background: `${STEPS[step].color}20`, color: STEPS[step].color }}>
            {React.createElement(STEPS[step].icon, { size: 20 })}
          </div>
          <h3 className="text-xl font-bold text-white">{STEPS[step].title}</h3>
        </div>

        <AnimatePresence mode="wait">
          <motion.div
            key={step}
            initial={{ opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            exit={{ opacity: 0, x: -20 }}
            transition={{ duration: 0.2 }}
          >
            {renderStep()}
          </motion.div>
        </AnimatePresence>
      </div>

      {/* Footer */}
      <div className="bg-slate-900 px-8 py-5 border-t border-slate-800 flex justify-between items-center">
        <button
          onClick={step === 0 ? onCancel : prev}
          className="flex items-center gap-2 text-slate-400 hover:text-white transition-colors text-sm font-medium"
        >
          {step === 0 ? 'Cancelar' : <><ArrowLeft size={16} /> Anterior</>}
        </button>
        
        <button
          onClick={step === STEPS.length - 1 ? () => onSave(data) : next}
          disabled={!canAdvance()}
          className={`flex items-center gap-2 px-6 py-2.5 rounded-xl font-bold text-sm transition-all disabled:opacity-30 disabled:cursor-not-allowed ${
            step === STEPS.length - 1 
            ? 'bg-emerald-500 text-white hover:bg-emerald-600' 
            : 'bg-indigo-500 text-white hover:bg-indigo-600'
          }`}
        >
          {step === STEPS.length - 1 ? <><Save size={16} /> Finalizar</> : <>Siguiente <ArrowRight size={16} /></>}
        </button>
      </div>
    </div>
  );
}

