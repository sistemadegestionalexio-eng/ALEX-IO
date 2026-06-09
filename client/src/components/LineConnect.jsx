import React, { useState } from 'react';
import { MessageSquare, CheckCircle2, AlertCircle, Loader, Save } from 'lucide-react';
import apiClient from '../api/apiClient';

export default function LineConnect({ instanceId }) {
    const [channelToken, setChannelToken] = useState('');
    const [channelSecret, setChannelSecret] = useState('');
    const [channelId, setChannelId] = useState('');
    const [status, setStatus] = useState('idle');
    const [message, setMessage] = useState('');

    const handleConnect = async () => {
        if (!channelToken.trim() || !channelSecret.trim()) return;
        setStatus('loading');
        
        try {
            await apiClient.post(`/api/saas/bots/${instanceId}/credentials`, {
                provider: 'line',
                credentials: { 
                    line_channel_access_token: channelToken,
                    line_channel_secret: channelSecret,
                    line_channel_id: channelId
                }
            });

            setStatus('success');
            setMessage('✅ Credenciales de LINE guardadas. Configura el Webhook en LINE Developers Console.');
        } catch (error) {
            setStatus('error');
            setMessage(error.response?.data?.error || error.message || 'Error de conexión');
        }
    };

    return (
        <div className="space-y-4">
            <div className="bg-[#00B900]/10 border border-[#00B900]/20 p-4 rounded-xl">
                <h4 className="text-sm font-bold text-white mb-2 flex items-center gap-2">
                    <MessageSquare size={16} className="text-[#00B900]" />
                    Configuración de LINE
                </h4>
                
                <ol className="text-xs text-slate-300 space-y-2 mb-4 list-decimal list-inside">
                    <li>Ingresa a <a href="https://developers.line.biz/" target="_blank" rel="noreferrer" className="text-[#00B900] font-bold hover:underline">LINE Developers</a> y crea un Provider y un Messaging API Channel</li>
                    <li>En la pestaña <strong>Messaging API</strong>, genera un Channel Access Token</li>
                    <li>En la pestaña <strong>Basic Settings</strong>, copia el Channel Secret y Channel ID</li>
                    <li>Configura este Webhook URL en LINE: <code className="bg-black/30 px-1 py-0.5 rounded text-[#00B900]">{window.location.origin}/api/line/webhook/{instanceId || ''}</code></li>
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
                        className="w-full px-4 py-2 bg-[#00B900] hover:bg-[#009900] text-white text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                        {status === 'loading' ? <Loader className="animate-spin" size={14} /> : <Save size={14} />}
                        Guardar Configuración
                    </button>
                </div>

                {message && (
                    <div className={`mt-3 p-3 text-xs rounded-lg flex items-start gap-2 ${status === 'error' ? 'bg-red-500/10 text-red-400 border border-red-500/20' : 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20'}`}>
                        {status === 'error' ? <AlertCircle size={14} className="mt-0.5 shrink-0" /> : <CheckCircle2 size={14} className="mt-0.5 shrink-0" />}
                        {message}
                    </div>
                )}
            </div>
        </div>
    );
}
