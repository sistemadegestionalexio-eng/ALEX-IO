import React, { useState, useEffect, useRef } from 'react';
import { getPreferredApiBase, getAuthHeaders } from '../api';
import { Turnstile } from '@marsidev/react-turnstile';

const G = '#6366F1';
const GH = '#818CF8';
const GD = '#6366F118';
const GB = '#6366F138';

const BACKEND_URL = (() => {
    const envUrl = import.meta.env.VITE_API_URL;
    if (envUrl && !envUrl.includes('supabase.co')) return envUrl.replace(/\/$/, '');
    // Fallback — reads from window if injected by widget.js script tag
    if (typeof window !== 'undefined' && window.__ALEX_IO_API_URL__) return window.__ALEX_IO_API_URL__;
    return import.meta.env.VITE_BACKEND_URL || import.meta.env.VITE_API_URL || '';
})();

const SALES_INITIAL_MESSAGE = `👋 ¡Hola! ¿Cómo estás hoy? Soy ALEX IO.

Ayudo a empresas a responder clientes, automatizar conversaciones y recuperar ventas automáticamente — 24/7.

Contame un poco, ¿a qué se dedica tu negocio y cuál es tu mayor desafío hoy con las conversaciones?`;

// 18 julio 2026: este widget se reusa en dos contextos totalmente
// distintos -- landing pública (venta a un visitante que todavía no es
// cliente) y dashboard autenticado (soporte a un cliente que ya paga).
// El mensaje de bienvenida era el mismo guion de venta en los dos casos
// -- un cliente real abriendo el chat para pedir ayuda se encontraba con
// "ayudo a recuperar ventas... contame de tu negocio", que no tiene
// nada que ver con lo que fue a buscar.
const SUPPORT_INITIAL_MESSAGE = `👋 ¡Hola! Soy el asistente de soporte de ALEX IO.

¿En qué te puedo ayudar? Contame tu duda, el error que encontraste, o la modificación que necesitás en tu bot -- si no puedo resolverlo yo solo, abro un ticket para que te ayude nuestro equipo.`;

const WebChatWidget = ({ tenantId = 'demo-tenant', apiUrl = '', instanceId = 'AQUI_VA_EL_INSTANCE_ID', useAuthenticatedApi = false }) => {
    const [isOpen, setIsOpen] = useState(false);
    const [messages, setMessages] = useState([
        { id: 1, text: useAuthenticatedApi ? SUPPORT_INITIAL_MESSAGE : SALES_INITIAL_MESSAGE, sender: 'bot' }
    ]);
    const [inputText, setInputText] = useState('');
    const [isLoading, setIsLoading] = useState(false);
    const [isRecording, setIsRecording] = useState(false);
    const [isPlayingAudio, setIsPlayingAudio] = useState(false);
    const [captchaToken, setCaptchaToken] = useState(null);
    const messagesEndRef = useRef(null);
    const mediaRecorderRef = useRef(null);
    const audioChunksRef = useRef([]);
    const audioPlayerRef = useRef(null);

    const turnstileSiteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY || '1x00000000000000000000AA'; // Test key by default

    // 12 dic 2026 (LC1): el senderId ya NO lo inventa el navegador --
    // antes era `web_user_${Math.random()...}` y el servidor lo aceptaba
    // tal cual, así que cualquiera podía mandar el senderId de otro
    // visitante real y secuestrar su hilo (o escuchar sus respuestas por
    // socket). Ahora lo emite el servidor, firmado (GET
    // /webchat/session), y acá solo se cachea en sessionStorage -- el
    // mismo patrón que ya se usaba, pero con la firma como parte
    // inseparable del valor.
    const senderSessionRef = useRef((() => {
        try {
            const stored = sessionStorage.getItem(`alex_sender_${tenantId}`);
            if (stored) {
                const parsed = JSON.parse(stored);
                if (parsed?.senderId && parsed?.signature) return parsed;
            }
        } catch {}
        return null;
    })());

    const getSenderSession = async () => {
        if (senderSessionRef.current) return senderSessionRef.current;
        try {
            const baseUrl = getApiBase();
            const res = await fetch(`${baseUrl.replace(/\/$/, '')}/api/webhooks/webchat/session?tenantId=${encodeURIComponent(tenantId)}`);
            const data = await res.json();
            if (data?.senderId && data?.signature) {
                const session = { senderId: data.senderId, signature: data.signature };
                senderSessionRef.current = session;
                try { sessionStorage.setItem(`alex_sender_${tenantId}`, JSON.stringify(session)); } catch {}
                return session;
            }
        } catch (err) {
            console.error('[WebChat] No se pudo obtener una sesión firmada:', err.message);
        }
        return null;
    };

    const scrollToBottom = () => {
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    };

    useEffect(() => {
        if (isOpen) scrollToBottom();
    }, [messages, isOpen]);

    useEffect(() => {
        const handleOpenChat = () => setIsOpen(true);
        window.addEventListener('open-alex-chat', handleOpenChat);
        return () => window.removeEventListener('open-alex-chat', handleOpenChat);
    }, []);

    const getApiBase = () => {
        return apiUrl || getPreferredApiBase() || BACKEND_URL;
    };

    const buildHistory = (currentMessages, newUserMsg = null) => {
        const allMsgs = newUserMsg ? [...currentMessages, newUserMsg] : currentMessages;
        return allMsgs.map(m => ({
            role: m.sender === 'user' ? 'user' : 'assistant',
            content: m.text
        }));
    };

    const sendMessageToBackend = async (text, currentMessages) => {
        const baseUrl = getApiBase();
        const userMsg = { id: Date.now(), text, sender: 'user' };
        const chatHistory = buildHistory(currentMessages, userMsg);

        // Soporte del dashboard (usuario ya logueado, con JWT propio) usa
        // /api/saas/support/ask -- autenticado, sin captcha, y con lógica
        // real de escalado a ticket humano (crea fila en support_tickets +
        // manda email a los SuperAdmin) cuando la IA no puede resolver la
        // duda sola. Antes apuntaba a /api/saas/support-chat (whatsappSaas.js),
        // un endpoint distinto y separado que responde con IA pero NUNCA
        // podía escalar a un ticket real -- 18 julio 2026: encontrado en
        // auditoría, dos "chats de soporte" construidos por separado sin
        // que uno supiera del otro; unificado en el que sí crea tickets.
        if (useAuthenticatedApi) {
            const targetUrl = `${baseUrl.replace(/\/$/, '')}/api/saas/support/ask`;
            const response = await fetch(targetUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ question: userMsg.text, history: chatHistory })
            });

            const contentType = response.headers.get('content-type');
            if (!contentType || !contentType.includes('application/json')) {
                const textDump = await response.text();
                throw new Error(`Error del Servidor: Esperaba JSON pero recibí: ${textDump.substring(0, 100)}...`);
            }

            const data = await response.json();
            if (!response.ok) {
                throw new Error(data?.error || 'Respuesta inválida del servidor');
            }

            if (data.resolved === false) {
                const ticketNote = data.ticket_id
                    ? `\n\n_Ticket #${String(data.ticket_id).slice(0, 8)} creado — nuestro equipo lo va a revisar._`
                    : '';
                return { reply: `${data.message}${ticketNote}` };
            }
            return { reply: data.answer };
        }

        const senderSession = await getSenderSession();
        const targetUrl = `${baseUrl.replace(/\/$/, '')}/api/webhooks/webchat`;
        const response = await fetch(targetUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                senderId: senderSession?.senderId,
                signature: senderSession?.signature,
                text: userMsg.text,
                history: chatHistory,
                metadata: { tenantId, instanceId, platform: 'web', source: 'widget_flotante' },
                captchaToken
            })
        });

        const contentType = response.headers.get("content-type");
        if (!contentType || !contentType.includes("application/json")) {
            const textDump = await response.text();
            throw new Error(`Error del Servidor: Esperaba JSON pero recibí: ${textDump.substring(0, 100)}...`);
        }

        const data = await response.json();
        if (data) {
            return data;
        }
        throw new Error('Respuesta inválida del servidor');
    };

    const handleSendMessage = async (e) => {
        e.preventDefault();
        if (!inputText.trim()) return;
        if (!useAuthenticatedApi && !captchaToken) {
            alert("Por favor, verifica que eres humano con el Captcha antes de enviar mensajes.");
            return;
        }

        const userMsg = { id: Date.now(), text: inputText, sender: 'user' };
        setMessages(prev => [...prev, userMsg]);
        const currentMessages = [...messages, userMsg];
        setInputText('');
        setIsLoading(true);

        try {
            const data = await sendMessageToBackend(inputText, messages);
            setMessages(prev => [...prev, {
                id: Date.now() + 1,
                text: data.reply,
                sender: 'bot'
            }]);
            
            // Play TTS audio if available
            if (data.audioUrl) {
                playAudioResponse(data.audioUrl);
            }
        } catch (error) {
            console.error('Error enviando mensaje al bot:', error);
            setMessages(prev => [...prev, {
                id: Date.now() + 1,
                text: 'Temporalmente fuera de línea. Por favor, intenta de nuevo en unos instantes.',
                sender: 'bot',
                isError: true
            }]);
        } finally {
            setIsLoading(false);
        }
    };

    // --- VOICE INPUT ---
    const startRecording = async () => {
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const mediaRecorder = new MediaRecorder(stream, { mimeType: 'audio/webm' });
            mediaRecorderRef.current = mediaRecorder;
            audioChunksRef.current = [];

            mediaRecorder.ondataavailable = (e) => {
                if (e.data.size > 0) audioChunksRef.current.push(e.data);
            };

            mediaRecorder.onstop = async () => {
                stream.getTracks().forEach(track => track.stop());
                const audioBlob = new Blob(audioChunksRef.current, { type: 'audio/webm' });

                if (audioBlob.size < 1000) {
                    console.warn('[Voice] Audio too short, ignoring.');
                    return;
                }

                setIsLoading(true);
                const voiceUserMsg = { id: Date.now(), text: '🎤 Mensaje de voz enviado...', sender: 'user', isVoice: true };
                setMessages(prev => [...prev, voiceUserMsg]);

                try {
                    // Transcribe via backend (Whisper)
                    const baseUrl = getApiBase();
                    const senderSession = await getSenderSession();
                    const formData = new FormData();
                    formData.append('audio', audioBlob, 'voice_input.webm');
                    formData.append('senderId', senderSession?.senderId || '');
                    formData.append('signature', senderSession?.signature || '');
                    formData.append('tenantId', tenantId);
                    formData.append('history', JSON.stringify(buildHistory(messages)));

                    const transcribeRes = await fetch(`${baseUrl}/api/webhooks/webchat/voice`, {
                        method: 'POST',
                        body: formData
                    });

                    if (!transcribeRes.ok) {
                        // Fallback: send as text indication
                        const reply = await sendMessageToBackend('(El usuario envió un mensaje de voz)', messages);
                        setMessages(prev => [...prev, { id: Date.now() + 1, text: reply, sender: 'bot' }]);
                        return;
                    }

                    const voiceData = await transcribeRes.json();

                    if (voiceData.transcription) {
                        // Update user message with transcription
                        setMessages(prev => prev.map(m =>
                            m.id === voiceUserMsg.id
                                ? { ...m, text: `🎤 "${voiceData.transcription}"` }
                                : m
                        ));
                    }

                    if (voiceData.reply) {
                        const botReply = { id: Date.now() + 1, text: voiceData.reply, sender: 'bot' };
                        setMessages(prev => [...prev, botReply]);

                        // Play TTS audio if available
                        if (voiceData.audioUrl) {
                            playAudioResponse(voiceData.audioUrl);
                        }
                    }
                } catch (err) {
                    console.error('[Voice] Error processing voice:', err);
                    setMessages(prev => [...prev, {
                        id: Date.now() + 1,
                        text: 'No pude procesar tu mensaje de voz. Intenta escribir tu mensaje.',
                        sender: 'bot',
                        isError: true
                    }]);
                } finally {
                    setIsLoading(false);
                }
            };

            mediaRecorder.start();
            setIsRecording(true);
        } catch (err) {
            console.error('[Voice] Microphone access denied:', err);
            alert('No se pudo acceder al micrófono. Verifica los permisos de tu navegador.');
        }
    };

    const stopRecording = () => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state === 'recording') {
            mediaRecorderRef.current.stop();
            setIsRecording(false);
        }
    };

    const playAudioResponse = (audioUrl) => {
        try {
            if (audioPlayerRef.current) {
                audioPlayerRef.current.pause();
            }
            const audio = new Audio(audioUrl);
            audioPlayerRef.current = audio;
            setIsPlayingAudio(true);
            audio.onended = () => setIsPlayingAudio(false);
            audio.onerror = () => setIsPlayingAudio(false);
            audio.play().catch(() => setIsPlayingAudio(false));
        } catch (err) {
            console.error('[Voice] Audio playback error:', err);
            setIsPlayingAudio(false);
        }
    };

    const renderTextWithLinks = (text) => {
        if (!text) return null;
        
        // Match Markdown links: [text](url)
        const markdownRegex = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g;
        // Match raw URLs: https://...
        const urlRegex = /(?<!\()https?:\/\/[^\s)]+/g;

        let parts = [];
        let lastIndex = 0;
        let match;

        // Process Markdown Links first
        const mdMatches = [...text.matchAll(markdownRegex)];
        const urlMatches = [...text.matchAll(urlRegex)];
        
        // Combine all matches and sort by index
        const allMatches = [
            ...mdMatches.map(m => ({ type: 'md', index: m.index, length: m[0].length, text: m[1], url: m[2] })),
            ...urlMatches.map(m => ({ type: 'raw', index: m.index, length: m[0].length, text: m[0], url: m[0] }))
        ].sort((a, b) => a.index - b.index);

        // Filter out overlaps (e.g. raw URL inside MD link)
        const nonOverlapping = [];
        let currentPos = 0;
        for (const m of allMatches) {
            if (m.index >= currentPos) {
                nonOverlapping.push(m);
                currentPos = m.index + m.length;
            }
        }

        nonOverlapping.forEach((m, i) => {
            // Add text before the link
            if (m.index > lastIndex) {
                parts.push(text.substring(lastIndex, m.index));
            }
            // Add the link
            parts.push(
                <a 
                    key={i} 
                    href={m.url} 
                    target="_blank" 
                    rel="noopener noreferrer" 
                    style={{ color: '#818CF8', textDecoration: 'underline', fontWeight: '600' }}
                    onClick={(e) => e.stopPropagation()}
                >
                    {m.text}
                </a>
            );
            lastIndex = m.index + m.length;
        });

        // Add remaining text
        if (lastIndex < text.length) {
            parts.push(text.substring(lastIndex));
        }

        return parts;
    };

    return (
        <div style={{ position: 'fixed', bottom: '24px', right: '24px', zIndex: 9999, fontFamily: "'DM Sans', sans-serif" }}>
            <style>{`
                @keyframes alex-pulse {
                    0% { box-shadow: 0 0 0 0 ${GB}; }
                    70% { box-shadow: 0 0 0 15px rgba(99, 102, 241, 0); }
                    100% { box-shadow: 0 0 0 0 rgba(99, 102, 241, 0); }
                }
                @keyframes alex-recording {
                    0%, 100% { box-shadow: 0 0 0 0 rgba(239, 68, 68, 0.4); }
                    50% { box-shadow: 0 0 0 8px rgba(239, 68, 68, 0); }
                }
                .alex-bubble-bot { background: #1A1F28; border-radius: 4px 16px 16px 16px; padding: 10px 14px; font-size: 14px; color: #E5E7EB; line-height: 1.6; box-shadow: 0 2px 5px rgba(0,0,0,0.1); white-space: pre-line; max-width: 85%; word-break: break-word; }
                .alex-bubble-user { background: ${G}; border-radius: 16px 4px 16px 16px; padding: 10px 14px; font-size: 14px; color: #FFFFFF; line-height: 1.5; margin-left: auto; box-shadow: 0 2px 5px rgba(0,0,0,0.1); max-width: 85%; word-break: break-word; }
                .alex-bubble-voice { opacity: 0.85; font-style: italic; }
            `}</style>

            {!isOpen && (
                <button
                    onClick={() => setIsOpen(true)}
                    style={{
                        backgroundColor: G,
                        color: '#FFFFFF',
                        border: 'none',
                        borderRadius: '50%',
                        width: '60px',
                        height: '60px',
                        boxShadow: `0 4px 15px ${GB}`,
                        cursor: 'pointer',
                        fontSize: '28px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        animation: 'alex-pulse 2s infinite'
                    }}
                >
                    💬
                </button>
            )}

            {isOpen && (
                <div style={{
                    width: '380px',
                    height: '560px',
                    backgroundColor: '#07090C',
                    borderRadius: '20px',
                    boxShadow: '0 10px 40px rgba(0,0,0,0.5)',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    border: `1px solid #1E2530`
                }}>
                    {/* Header */}
                    <div style={{
                        background: '#0D1117',
                        color: 'white',
                        padding: '16px 18px',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        borderBottom: `1px solid #1E2530`
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div style={{
                                width: '10px', height: '10px', borderRadius: '50%',
                                backgroundColor: isPlayingAudio ? '#EF4444' : '#22C55E',
                                animation: isPlayingAudio ? 'alex-recording 1s infinite' : 'none'
                            }}></div>
                            <div>
                                <span style={{ fontWeight: '600', fontSize: '14px', display: 'block' }}>ALEX IO</span>
                                <span style={{ fontSize: '10px', color: '#6B7280', letterSpacing: '0.5px' }}>Infraestructura Cognitiva</span>
                            </div>
                        </div>
                        <button
                            onClick={() => setIsOpen(false)}
                            style={{ background: 'none', border: 'none', color: '#6B7280', cursor: 'pointer', fontSize: '20px' }}
                        >
                            ✕
                        </button>
                    </div>
                    {/* Messages Area */}
                    <div style={{
                        flex: 1,
                        padding: '16px',
                        overflowY: 'auto',
                        backgroundColor: '#07090C',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '10px'
                    }}>
                        {!useAuthenticatedApi && !captchaToken && (
                            <div style={{ display: 'flex', justifyContent: 'center', marginBottom: '10px' }}>
                                <Turnstile 
                                    siteKey={turnstileSiteKey} 
                                    onSuccess={(token) => setCaptchaToken(token)}
                                    options={{ theme: 'dark' }}
                                />
                            </div>
                        )}
                        {messages.map(msg => (
                            <div key={msg.id} style={{ display: 'flex', width: '100%' }}>
                                <div
                                    className={`${msg.sender === 'user' ? 'alex-bubble-user' : 'alex-bubble-bot'} ${msg.isVoice ? 'alex-bubble-voice' : ''}`}
                                    style={msg.isError ? { border: '1px solid #EF4444', color: '#EF4444' } : {}}
                                >
                                    {renderTextWithLinks(msg.text)}
                                </div>
                            </div>
                        ))}
                        {isLoading && (
                            <div style={{ alignSelf: 'flex-start', color: '#6B7280', fontSize: '12px', paddingLeft: '5px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <span style={{ display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', backgroundColor: G, animation: 'alex-pulse 1s infinite' }}></span>
                                ALEX está pensando...
                            </div>
                        )}
                        <div ref={messagesEndRef} />
                    </div>

                    {/* Input Area */}
                    <form onSubmit={handleSendMessage} style={{
                        display: 'flex',
                        padding: '12px 15px',
                        backgroundColor: '#0D1117',
                        borderTop: '1px solid #1E2530',
                        gap: '8px',
                        alignItems: 'center'
                    }}>
                        {/* Voice Button */}
                        <button
                            type="button"
                            onClick={isRecording ? stopRecording : startRecording}
                            disabled={isLoading}
                            style={{
                                backgroundColor: isRecording ? '#EF4444' : '#1A1F28',
                                color: isRecording ? '#FFF' : '#6B7280',
                                border: isRecording ? '2px solid #EF4444' : '1px solid #2A2F38',
                                borderRadius: '10px',
                                width: '40px',
                                height: '40px',
                                cursor: isLoading ? 'default' : 'pointer',
                                fontSize: '16px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                flexShrink: 0,
                                transition: 'all 0.2s ease',
                                animation: isRecording ? 'alex-recording 1.2s infinite' : 'none',
                                opacity: isLoading ? 0.5 : 1
                            }}
                            title={isRecording ? 'Detener grabación' : 'Enviar mensaje de voz'}
                        >
                            {isRecording ? '⏹' : '🎤'}
                        </button>

                        <input
                            type="text"
                            value={inputText}
                            onChange={(e) => setInputText(e.target.value)}
                            placeholder={isRecording ? 'Grabando...' : 'Escribe un mensaje...'}
                            style={{
                                flex: 1,
                                padding: '10px 14px',
                                borderRadius: '10px',
                                border: '1px solid #2A2F38',
                                backgroundColor: '#1A1F28',
                                color: 'white',
                                outline: 'none',
                                fontSize: '14px'
                            }}
                            disabled={isLoading || isRecording}
                        />
                        <button
                            type="submit"
                            disabled={isLoading || !inputText.trim() || isRecording}
                            style={{
                                backgroundColor: inputText.trim() && !isLoading && !isRecording ? G : '#1E2530',
                                color: '#FFFFFF',
                                border: 'none',
                                borderRadius: '10px',
                                width: '40px',
                                height: '40px',
                                cursor: inputText.trim() && !isLoading && !isRecording ? 'pointer' : 'default',
                                fontWeight: 'bold',
                                flexShrink: 0,
                                fontSize: '16px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center'
                            }}
                        >
                            →
                        </button>
                    </form>

                    {/* Footer */}
                    <div style={{
                        padding: '6px 15px 8px',
                        backgroundColor: '#0D1117',
                        borderTop: '1px solid #0F1318',
                        textAlign: 'center'
                    }}>
                        <span style={{ fontSize: '9px', color: '#374151', letterSpacing: '1px' }}>
                            POWERED BY ALEX IO — NEURAL COMMAND CENTER
                        </span>
                    </div>
                </div>
            )}
        </div>
    );
};

export default WebChatWidget;
