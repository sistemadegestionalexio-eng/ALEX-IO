import React, { useState } from 'react';
import { MessageSquare, CheckCircle2, AlertCircle, Loader, Save, ArrowRight, ExternalLink } from 'lucide-react';
import apiClient from '../api/apiClient';

export default function LineConnect({ instanceId, botName }) {
    const [step, setStep] = useState(1);
    
    // Step 2 form state
    const [channelToken, setChannelToken] = useState('');
    const [channelSecret, setChannelSecret] = useState('');
    const [channelId, setChannelId] = useState('');
    
    // API State
    const [status, setStatus] = useState('idle');
    const [message, setMessage] = useState('');
    const [webhookData, setWebhookData] = useState(null);

    const handleConnect = async () => {
        if (!channelToken.trim() || !channelSecret.trim()) return;
        setStatus('loading');
        
        try {
            const res = await apiClient.post(`/api/line/webhook/set-webhook`, {
                botId: instanceId,
                channelAccessToken: channelToken,
                channelSecret: channelSecret,
                channelId: channelId
            });

            const data = res.data;
            if (data.manual_step_required) {
                setWebhookData(data);
                setStatus('idle');
                setStep(3);
            } else {
                // Si por alguna razón no requiere paso manual (no debería pasar según requerimientos)
                setStatus('success');
                setStep(4);
            }
        } catch (error) {
            setStatus('error');
            setMessage(error.response?.data?.error || error.message || 'Error de conexión');
        }
    };

    const copyToClipboard = (text) => {
        navigator.clipboard.writeText(text);
        alert('URL del webhook copiada al portapapeles');
    };

    return (
        <div className="space-y-4">
            <div className="bg-[#00B900]/10 border border-[#00B900]/20 p-5 rounded-xl">
                <h4 className="text-base font-bold text-white mb-4 flex items-center gap-2">
                    <MessageSquare size={20} className="text-[#00B900]" />
                    Configuración de LINE
                </h4>

                {/* STEP 1: Crear LINE Official Account */}
                {step === 1 && (
                    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-2">
                        <div className="bg-black/30 p-4 rounded-lg text-sm text-slate-300">
                            <p className="mb-2">
                                <strong>Importante (Septiembre 2024):</strong> LINE ya no permite crear bots directamente. Primero necesitás una LINE Official Account.
                            </p>
                            <p>
                                1. Crea tu cuenta oficial en: <a href="https://www.linebiz.com/" target="_blank" rel="noreferrer" className="text-[#00B900] font-bold hover:underline">linebiz.com</a><br/>
                                2. Habilita la Messaging API en la configuración de la cuenta.
                            </p>
                        </div>
                        <button 
                            onClick={() => setStep(2)}
                            className="w-full px-4 py-3 bg-[#00B900] hover:bg-[#009900] text-white text-xs font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2"
                        >
                            Ya tengo mi cuenta <ArrowRight size={16} />
                        </button>
                    </div>
                )}

                {/* STEP 2: Obtener credenciales */}
                {step === 2 && (
                    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-2">
                        <ol className="text-xs text-slate-300 space-y-2 mb-4">
                            <li>1. Ir a <a href="https://developers.line.biz/console" target="_blank" rel="noreferrer" className="text-[#00B900] font-bold hover:underline">developers.line.biz/console</a></li>
                            <li>2. Seleccionar tu canal de Messaging API (creado en el paso anterior)</li>
                            <li>3. Pestaña <strong>Basic settings</strong> → copiar Channel Secret</li>
                            <li>4. Pestaña <strong>Messaging API</strong> → Issue Channel Access Token (largo)</li>
                        </ol>

                        <div className="space-y-3">
                            <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Channel Access Token</label>
                                <input 
                                    type="password" 
                                    value={channelToken}
                                    onChange={(e) => setChannelToken(e.target.value)}
                                    placeholder="eyJhbGciOiJIUzI1NiJ9..."
                                    className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-[#00B900]/50 transition-all text-xs font-mono"
                                />
                            </div>
                            <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Channel Secret</label>
                                <input 
                                    type="password" 
                                    value={channelSecret}
                                    onChange={(e) => setChannelSecret(e.target.value)}
                                    placeholder="f1a2b3c4d5e6f7a8b9c0..."
                                    className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-[#00B900]/50 transition-all text-xs font-mono"
                                />
                            </div>
                            <div>
                                <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Channel ID (Opcional)</label>
                                <input 
                                    type="text" 
                                    value={channelId}
                                    onChange={(e) => setChannelId(e.target.value)}
                                    placeholder="1651234567"
                                    className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-[#00B900]/50 transition-all text-xs font-mono"
                                />
                            </div>

                            <button 
                                onClick={handleConnect}
                                disabled={status === 'loading' || !channelToken.trim() || !channelSecret.trim()}
                                className="w-full px-4 py-3 bg-[#00B900] hover:bg-[#009900] text-white text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                            >
                                {status === 'loading' ? <Loader className="animate-spin" size={14} /> : <Save size={14} />}
                                Guardar y verificar
                            </button>
                        </div>
                    </div>
                )}

                {/* STEP 3: Webhook Manual */}
                {step === 3 && webhookData && (
                    <div className="space-y-4 animate-in fade-in slide-in-from-bottom-2">
                        <div className="bg-yellow-500/10 border border-yellow-500/50 p-3 rounded-lg text-yellow-200 text-xs font-medium flex items-start gap-2">
                            <AlertCircle size={16} className="shrink-0 mt-0.5 text-yellow-400" />
                            <p>⚠️ <strong>¡IMPORTANTE!</strong> Desactivá "Auto-reply messages" en LINE Official Account Manager para evitar que LINE y ALEX IO respondan doble a los clientes.</p>
                        </div>

                        <div className="bg-black/30 p-4 rounded-lg">
                            <p className="text-sm font-bold text-white mb-2">Falta un paso manual en LINE Developers Console:</p>
                            
                            <div className="mb-4">
                                <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase">Tu Webhook URL</label>
                                <div 
                                    onClick={() => copyToClipboard(webhookData.webhook_url)}
                                    className="w-full bg-black/60 border border-white/20 hover:border-[#00B900] rounded-lg px-3 py-2 text-[#00B900] font-mono text-xs cursor-pointer break-all flex items-center justify-between"
                                >
                                    <span>{webhookData.webhook_url}</span>
                                    <span className="text-white/50 text-[10px] uppercase ml-2 shrink-0">Click para copiar</span>
                                </div>
                            </div>

                            <ol className="text-xs text-slate-300 space-y-1.5 list-none">
                                {webhookData.manual_step_instructions.map((inst, idx) => (
                                    <li key={idx} className={inst.includes('IMPORTANTE') ? 'text-yellow-400 font-bold' : ''}>{inst}</li>
                                ))}
                            </ol>
                            
                            <a 
                                href={webhookData.manual_step_url} 
                                target="_blank" 
                                rel="noreferrer"
                                className="mt-3 inline-flex items-center gap-1 text-[#00B900] text-xs font-bold hover:underline"
                            >
                                Ir a LINE Developers Console <ExternalLink size={12} />
                            </a>
                        </div>

                        <button 
                            onClick={() => { setStep(4); setStatus('success'); }}
                            className="w-full px-4 py-3 bg-[#00B900] hover:bg-[#009900] text-white text-xs font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2"
                        >
                            Ya lo configuré <ArrowRight size={16} />
                        </button>
                    </div>
                )}

                {/* STEP 4: Conectado OK */}
                {step === 4 && (
                    <div className="text-center py-6 animate-in fade-in zoom-in-95">
                        <div className="w-16 h-16 bg-[#00B900]/20 rounded-full flex items-center justify-center mx-auto mb-4 border border-[#00B900]/50">
                            <CheckCircle2 size={32} className="text-[#00B900]" />
                        </div>
                        <h3 className="text-lg font-bold text-white mb-1">
                            Tu bot de LINE está activo ✅
                        </h3>
                        <p className="text-sm text-slate-400 mb-2">
                            Bot: <strong>{webhookData?.bot_name || botName}</strong>
                        </p>
                        {webhookData?.bot_followers !== undefined && (
                            <p className="text-xs text-[#00B900] bg-[#00B900]/10 inline-block px-2 py-1 rounded">
                                {webhookData.bot_followers} Seguidores
                            </p>
                        )}
                        <button 
                            onClick={() => setStep(2)}
                            className="mt-6 text-xs text-slate-500 hover:text-white underline transition-colors"
                        >
                            Modificar credenciales
                        </button>
                    </div>
                )}

                {/* Error messages */}
                {message && status === 'error' && (
                    <div className="mt-4 p-3 text-xs bg-red-500/10 text-red-400 border border-red-500/20 rounded-lg flex items-start gap-2">
                        <AlertCircle size={14} className="mt-0.5 shrink-0" />
                        {message}
                    </div>
                )}
            </div>
        </div>
    );
}
