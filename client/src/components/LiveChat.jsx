import React, { useEffect, useState, useRef } from 'react';
import { Send, User, Bot, Clock, ShieldAlert, ZapOff, Zap, MessageCircle, Facebook, Instagram, Globe as GlobeIcon, Smartphone } from 'lucide-react';
import apiClient from '../api/apiClient';
import { supabase } from '../supabaseClient';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

const getPlatformIcon = (content, size = 14) => {
    if (!content) return <MessageCircle size={size} />;
    if (content.startsWith('[messenger]')) return <Facebook size={size} />;
    if (content.startsWith('[instagram]')) return <Instagram size={size} />;
    if (content.startsWith('[web]')) return <GlobeIcon size={size} />;
    if (content.startsWith('[tiktok]')) return <Smartphone size={size} />;
    return <MessageCircle size={size} />; // Default WhatsApp
};

const cleanContent = (content) => {
    if (!content) return '';
    if (content.startsWith('[')) {
        return content.replace(/^\[(messenger|instagram|web|tiktok|whatsapp|AUDIO)\]\s*/i, '');
    }
    return content;
};

export default function LiveChat({ instanceId, tenantId }) {
    const [leads, setLeads] = useState([]);
    const [leadsMeta, setLeadsMeta] = useState({});
    const [selectedLead, setSelectedLead] = useState(null);
    const [messages, setMessages] = useState([]);
    const [input, setInput] = useState('');
    const [isPaused, setIsPaused] = useState(false);
    const [sending, setSending] = useState(false);
    const [translations, setTranslations] = useState({});
    const [targetLang, setTargetLang] = useState('es'); // Manual lang fallback for outbound translation
    const messagesEndRef = useRef(null);
    const selectedLeadRef = useRef(null);

    // Keep ref in sync so realtime callbacks always see current value
    useEffect(() => { selectedLeadRef.current = selectedLead; }, [selectedLead]);

    // Detect if text looks non-Spanish
    const looksNonSpanish = (text) => {
        if (!text || text.length < 5) return false;
        const clean = text.replace(/\[.*?\]\s*/g, '').trim().toLowerCase();
        const spanishWords = /\b(hola|gracias|por favor|necesito|quiero|precio|buenas|buenos|qué|cómo|cuánto|puedo|ayuda|información|negocio|empresa)\b/i;
        if (spanishWords.test(clean)) return false;
        // Check for non-ASCII characters (Chinese, Arabic, Hindi, etc.)
        if (/[\u4e00-\u9fff\u0600-\u06ff\u0900-\u097f]/.test(clean)) return true;
        // Check for French/German/Portuguese signals
        const foreignSignals = /\b(bonjour|merci|je|vous|avec|hello|thanks|please|need|want|price|hallo|danke|ich|olá|obrigado|você)\b/i;
        return foreignSignals.test(clean);
    };

    // Auto-translate incoming messages
    const autoTranslate = async (msgId, text) => {
        if (!msgId || !text || translations[msgId]) return;
        const clean = cleanContent(text);
        if (!looksNonSpanish(clean)) return;

        setTranslations(prev => ({ ...prev, [msgId]: { loading: true } }));
        try {
            const { data } = await apiClient.post('/api/saas/translate', {
                text: clean,
                targetLang: 'es'
            });
            if (data.translated) {
                setTranslations(prev => ({ ...prev, [msgId]: { translated: data.translated, model: data.model } }));
            } else {
                setTranslations(prev => { const n = { ...prev }; delete n[msgId]; return n; });
            }
        } catch (e) {
            console.error('[AutoTranslate] Error:', e);
            setTranslations(prev => { const n = { ...prev }; delete n[msgId]; return n; });
        }
    };

    // Manual translate handler
    const handleTranslate = async (msgId, text) => {
        setTranslations(prev => ({ ...prev, [msgId]: { loading: true } }));
        try {
            const res = await fetch('/api/saas/translate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ text, targetLang: 'es' })
            });
            if (res.ok) {
                const data = await res.json();
                setTranslations(prev => ({
                    ...prev,
                    [msgId]: data.translated
                        ? { translated: data.translated, model: data.model }
                        : { translated: '(Ya está en español)', model: 'skip' }
                }));
            }
        } catch (e) {
            setTranslations(prev => ({ ...prev, [msgId]: { translated: '(Error al traducir)', model: 'error' } }));
        }
    };

    // Initial Data Load
    useEffect(() => {
        if (!instanceId || !supabase) return;

        const loadRecentLeads = async () => {
            try {
                const { response, data } = await fetchJsonWithApiFallback(`/api/saas/conversations`);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);

                const formattedLeads = (data.conversations || []).map(conv => ({
                    jid: conv.remote_jid,
                    lastMessageAt: conv.last_message_at,
                    preview: (conv.last_message || '').substring(0, 30)
                }));
                setLeads(formattedLeads);
            } catch (e) {
                console.error('Error loading recent leads:', e);
            }

            // Fetch AI intent metadata via API
            try {
                const { response, data } = await fetchJsonWithApiFallback(`/api/saas/leads?instance_id=${instanceId}`);
                if (response.ok) {
                    const metaData = data.leads || [];
                    const metaMap = {};
                    metaData.forEach(m => metaMap[m.remote_jid] = m);
                    setLeadsMeta(metaMap);
                }
            } catch (e) {
                console.error('Error fetching leads meta:', e);
            }
        };

        loadRecentLeads();

        // Subscribe to real-time incoming/outgoing messages
        const channel = supabase.channel(`public:messages:${instanceId}`)
            .on('postgres_changes', {
                event: 'INSERT',
                schema: 'public',
                table: 'messages',
                filter: `instance_id=eq.${instanceId}`
            }, (payload) => {
                const newMsg = payload.new;

                // If it's the currently selected chat, append message
                // Uses ref to avoid stale closure over selectedLead
                setMessages(prev => {
                    if (newMsg.remote_jid === selectedLeadRef.current) {
                        // Deduplicate (realtime can fire twice)
                        if (prev.some(m => m.id === newMsg.id)) return prev;
                        return [...prev, newMsg];
                    }
                    return prev;
                });

                // Move this lead to the top of the contacts list
                setLeads(prevLeads => {
                    const existing = prevLeads.find(l => l.jid === newMsg.remote_jid);
                    const updatedLead = existing
                        ? { ...existing, lastMessageAt: newMsg.created_at, preview: newMsg.content.substring(0, 30) }
                        : { jid: newMsg.remote_jid, lastMessageAt: newMsg.created_at, preview: newMsg.content.substring(0, 30) };
                    return [updatedLead, ...prevLeads.filter(l => l.jid !== newMsg.remote_jid)];
                });
            })
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, [instanceId]);

    // Fetch conversation when a lead is selected
    useEffect(() => {
        if (!selectedLead) return;

        const loadConversation = async () => {
            try {
                const { response, data } = await fetchJsonWithApiFallback(`/api/saas/messages?instance_id=${instanceId}&remote_jid=${selectedLead}&limit=100`);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                // Reverse: DB returns newest-first, but chat UI needs oldest-first (top to bottom)
                setMessages((data.messages || []).reverse());
                setIsPaused(false);

                // Auto-translate non-Spanish inbound messages
                (data.messages || []).forEach(msg => {
                    if (msg.direction === 'INBOUND' && msg.id) {
                        autoTranslate(msg.id, msg.content);
                    }
                });
            } catch (e) {
                console.error('Error loading conversation:', e);
                setMessages([]);
            }
        };

        setTranslations({}); // Clear translations when switching chats
        loadConversation();
    }, [selectedLead, instanceId]);

    // Auto-translate new real-time messages
    useEffect(() => {
        if (messages.length === 0) return;
        const lastMsg = messages[messages.length - 1];
        if (lastMsg?.direction === 'INBOUND' && lastMsg?.id && !translations[lastMsg.id]) {
            autoTranslate(lastMsg.id, lastMsg.content);
        }
    }, [messages.length]);

    useEffect(() => {
        if (messagesEndRef.current) {
            messagesEndRef.current.scrollIntoView({ behavior: 'smooth' });
        }
    }, [messages]);

    const handleSendMessage = async (e) => {
        e.preventDefault();
        if (!input.trim() || !selectedLead) return;

        setSending(true);
        try {
            const res = await fetchJsonWithApiFallback('/api/saas/messages/send', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({
                    instanceId,
                    remoteJid: selectedLead,
                    text: input.trim(),
                    targetLang  // fallback when no prior INBOUND message to auto-detect from
                })
            });
            if (res.response.ok) {
                setInput('');
            } else {
                alert('Error al enviar mensaje');
            }
        } catch (err) {
            alert('Falló conexión de red al enviar');
        } finally {
            setSending(false);
        }
    };

    const togglePauseBot = async () => {
        const nextState = !isPaused;
        setIsPaused(nextState);
        try {
            await fetchJsonWithApiFallback(`/api/saas/instance/${instanceId}/pause`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({
                    remoteJid: selectedLead,
                    paused: nextState
                })
            });
        } catch (err) {
            setIsPaused(!nextState); // Rollback on error
            alert('No se pudo pausar el Bot');
        }
    };

    return (
        <div className="flex h-full bg-white rounded-3xl border border-slate-200 overflow-hidden">
            {/* Sidebar Leads */}
            <div className="w-1/4 border-r border-slate-200 flex flex-col bg-slate-50">
                <div className="p-4 border-b border-slate-200 bg-white">
                    <h3 className="font-bold text-slate-900 flex items-center gap-2">
                        <Clock size={18} className="text-[#F97316]" /> Conversaciones
                    </h3>
                </div>
                <div className="flex-1 overflow-y-auto">
                    {leads.length === 0 ? (
                        <p className="text-sm text-slate-400 p-4 text-center mt-10">Sin chats recientes</p>
                    ) : (
                        leads.map(lead => {
                            const meta = leadsMeta[lead.jid];
                            const temp = meta?.temperature || 'COLD';

                            const getTempBadge = (t) => {
                                if (t === 'HOT') return <span className="bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded text-[9px] border border-emerald-200">🔥 HOT</span>;
                                if (t === 'WARM') return <span className="bg-amber-50 text-amber-700 px-1.5 py-0.5 rounded text-[9px] border border-amber-200">🟡 WARM</span>;
                                return <span className="bg-slate-100 text-slate-500 px-1.5 py-0.5 rounded text-[9px] border border-slate-200">❄️ COLD</span>;
                            };

                            return (
                                <button
                                    key={lead.jid}
                                    onClick={() => setSelectedLead(lead.jid)}
                                    className={`w-full text-left p-4 border-b border-slate-100 transition-colors ${selectedLead === lead.jid ? 'bg-orange-50 border-l-4 border-l-[#F97316]' : 'hover:bg-white'}`}
                                >
                                    <div className="font-mono text-xs text-slate-700 mb-1 flex justify-between items-center">
                                        <div className="flex items-center gap-2">
                                            {getPlatformIcon(lead.preview, 14)}
                                            {meta?.name !== 'desconocido' && meta?.name ? meta.name : lead.jid.split('@')[0]}
                                        </div>
                                        {meta && getTempBadge(temp)}
                                    </div>
                                    <div className="text-xs text-slate-400 truncate">{cleanContent(lead.preview)}</div>
                                </button>
                            );
                        })
                    )}
                </div>
            </div>
            <div className="flex-1 flex flex-col bg-white relative">
                {!selectedLead ? (
                    <div className="flex-1 flex flex-col items-center justify-center text-slate-400">
                        <User size={48} className="mb-4 opacity-20" />
                        <p>Selecciona un chat para interactuar</p>
                    </div>
                ) : (
                    <>
                        <div className="p-4 border-b border-slate-200 bg-white flex justify-between items-center">
                            <div className="flex items-center gap-4">
                                <span className="font-mono font-bold text-slate-900 flex items-center gap-2">
                                    {getPlatformIcon(messages[0]?.content || '', 18)}
                                    {leadsMeta[selectedLead]?.name !== 'desconocido' && leadsMeta[selectedLead]?.name
                                        ? leadsMeta[selectedLead].name
                                        : selectedLead.split('@')[0]}
                                </span>
                                <div className="flex items-center gap-2 bg-slate-50 rounded-full px-3 py-1 border border-slate-200">
                                    <div className="w-1.5 h-1.5 rounded-full bg-[#F97316]" />
                                    <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest">Live Translation Active</span>
                                </div>
                            </div>

                            <div className="flex items-center gap-3">
                                {leadsMeta[selectedLead]?.summary && (
                                    <div className="hidden lg:flex text-xs bg-slate-50 text-slate-500 px-3 py-1 rounded-full border border-slate-200 max-w-[200px] truncate" title={leadsMeta[selectedLead].summary}>
                                        🤖 IA: {leadsMeta[selectedLead].summary}
                                    </div>
                                )}

                                <button
                                    onClick={togglePauseBot}
                                    className={`flex items-center gap-2 px-3 py-1.5 rounded-xl text-[10px] font-black uppercase tracking-widest transition-all ${isPaused ? 'bg-red-50 text-red-600 border border-red-200' : 'bg-emerald-50 text-emerald-700 border border-emerald-200'}`}
                                >
                                    {isPaused ? <ZapOff size={14} /> : <Zap size={14} />}
                                    {isPaused ? 'Halt IA' : 'IA Listening'}
                                </button>
                            </div>
                        </div>

                        <div className="flex-1 overflow-y-auto p-4 space-y-4 bg-[#F8FAFC]" aria-live="polite" aria-label="Mensajes de la conversación" role="log">
                            {messages.map((msg, idx) => {
                                const isUser = msg.direction === 'INBOUND';
                                const content = cleanContent(msg.content);
                                const translation = translations[msg.id];

                                return (
                                    <div key={msg.id || idx} className={`flex ${isUser ? 'justify-start' : 'justify-end'}`}>
                                        <div className={`max-w-[70%] rounded-xl p-3 text-sm flex flex-col shadow-sm ${isUser ? 'bg-white text-slate-800 border border-slate-200 rounded-tl-none' : 'bg-[#F97316] text-white rounded-tr-none'}`}>
                                            <span>{content}</span>

                                            {/* Translation Display */}
                                            {translation && translation.translated && (
                                                <div className={`mt-2 pt-2 border-t ${isUser ? 'border-slate-200' : 'border-white/30'}`}>
                                                    <div className="flex items-center gap-1.5 mb-1">
                                                        <span className="text-[9px] font-bold uppercase tracking-wider opacity-70">🇪🇸 Traducción</span>
                                                    </div>
                                                    <span className={`text-xs italic ${isUser ? 'text-slate-500' : 'text-white/90'}`}>
                                                        {translation.translated}
                                                    </span>
                                                </div>
                                            )}

                                            {/* Translate button for untranslated messages */}
                                            {isUser && !translation && content.length > 3 && (
                                                <button
                                                    onClick={() => handleTranslate(msg.id, content)}
                                                    className="mt-1.5 text-[9px] text-slate-400 hover:text-[#F97316] transition-colors self-start flex items-center gap-1"
                                                >
                                                    🌐 Traducir
                                                </button>
                                            )}

                                            {/* Loading indicator */}
                                            {translation && translation.loading && (
                                                <span className="text-[9px] text-slate-400 mt-1 animate-pulse">Traduciendo...</span>
                                            )}

                                            <span className={`text-[9px] mt-1 text-right ${isUser ? 'text-slate-400' : 'text-white/80'}`}>
                                                {new Date(msg.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                                                {!isUser && msg.translation_model === 'none' && ' (Manual)'}
                                                {translation?.model && ` · ${translation.model}`}
                                            </span>
                                        </div>
                                    </div>
                                )
                            })}
                            <div ref={messagesEndRef} />
                        </div>

                        <form onSubmit={handleSendMessage} className="p-4 border-t border-slate-200 bg-white flex gap-2">
                            <select
                                value={targetLang}
                                onChange={e => setTargetLang(e.target.value)}
                                title="Idioma del cliente"
                                className="bg-white border border-slate-200 rounded-lg px-2 py-2 text-xs text-slate-500 focus:outline-none focus:border-[#F97316] shrink-0"
                            >
                                <option value="es">🇦🇷 ES</option>
                                <option value="en">🇺🇸 EN</option>
                                <option value="pt">🇧🇷 PT</option>
                                <option value="fr">🇫🇷 FR</option>
                                <option value="it">🇮🇹 IT</option>
                                <option value="de">🇩🇪 DE</option>
                                <option value="zh">🇨🇳 ZH</option>
                                <option value="ar">🇸🇦 AR</option>
                            </select>
                            <input
                                type="text"
                                value={input}
                                onChange={(e) => setInput(e.target.value)}
                                placeholder={targetLang !== 'es' ? `Escribe en ES → cliente recibe en ${targetLang.toUpperCase()}...` : 'Escribe un mensaje como Agente Humano...'}
                                className="flex-1 bg-white border border-slate-200 rounded-lg px-4 py-2 text-sm text-slate-900 focus:outline-none focus:border-[#F97316]"
                                disabled={sending}
                            />
                            <button
                                type="submit"
                                disabled={!input.trim() || sending}
                                aria-label="Enviar mensaje"
                                className="bg-[#F97316] hover:bg-[#EA6A0C] disabled:opacity-50 text-white rounded-lg px-4 transition-colors flex items-center justify-center gap-2 font-bold"
                            >
                                <Send size={18} />
                            </button>
                        </form>
                    </>
                )}
            </div>

            {/* Right Sidebar: Long-Term Memory */}
            {selectedLead && (
                <div className="w-1/4 border-l border-slate-200 bg-slate-50 flex flex-col overflow-hidden animate-in slide-in-from-right duration-300">
                    <div className="p-4 border-b border-slate-200 bg-white flex items-center gap-2">
                        <Zap size={16} className="text-[#F97316]" />
                        <h3 className="font-bold text-xs text-slate-900 uppercase tracking-wider">Memoria del Cliente</h3>
                    </div>
                    <div className="flex-1 overflow-y-auto p-4 space-y-4">
                        <CustomerMemoryList customerId={selectedLead} />
                    </div>
                </div>
            )}
        </div>
    );
}

/**
 * Componente interno para listar memorias del cliente actual
 */
function CustomerMemoryList({ customerId }) {
    const [memories, setMemories] = useState([]);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (!customerId) return;
        const fetchMemories = async () => {
            setLoading(true);
            try {
                const { response, data } = await fetchJsonWithApiFallback(`/api/memories?customer_id=${customerId}`);
                if (response.ok && Array.isArray(data)) {
                    setMemories(data);
                } else {
                    setMemories([]);
                }
            } catch (e) {
                console.error('Error fetching memories in LiveChat:', e);
                setMemories([]);
            } finally {
                setLoading(false);
            }
        };
        fetchMemories();
    }, [customerId]);

    if (loading) return <div className="text-[10px] text-slate-400 animate-pulse text-center mt-10">Cargando memoria semántica...</div>;

    if (memories.length === 0) return <div className="text-[10px] text-slate-400 text-center italic mt-10">No hay hechos registrados para este cliente.</div>;

    return (
        <div className="space-y-3">
            {memories.map(m => (
                <div key={m.id} className="p-3 rounded-lg bg-white border border-slate-200 hover:border-[#F97316]/40 transition-all group shadow-sm">
                    <div className="flex justify-between items-start mb-1">
                        <span className={`text-[8px] px-1.5 py-0.5 rounded-full font-bold uppercase ${
                            m.category === 'preference' ? 'bg-purple-50 text-purple-700' :
                            m.category === 'issue' ? 'bg-red-50 text-red-700' :
                            'bg-amber-50 text-amber-700'
                        }`}>
                            {m.category}
                        </span>
                        <div className="flex gap-0.5">
                            {[...Array(m.importance)].map((_, i) => (
                                <div key={i} className="w-1 h-1 rounded-full bg-[#F97316]" />
                            ))}
                        </div>
                    </div>
                    <p className="text-[11px] text-slate-700 leading-relaxed">{m.content}</p>
                    <div className="mt-2 text-[8px] text-slate-400 flex justify-between">
                        <span>{m.source === 'auto' ? '🤖' : '👤'} {new Date(m.created_at).toLocaleDateString()}</span>
                        <span className="opacity-0 group-hover:opacity-100 transition-opacity">#{m.access_count} usos</span>
                    </div>
                </div>
            ))}
        </div>
    );
}
