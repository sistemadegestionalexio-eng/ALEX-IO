import React, { useState } from 'react';
import { MessageCircle, CheckCircle2, AlertCircle, Loader, Save } from 'lucide-react';
import apiClient from '../api/apiClient';

export default function KakaoConnect({ instanceId }) {
    const [channelId, setChannelId] = useState('');
    const [adminKey, setAdminKey] = useState('');
    const [skillId, setSkillId] = useState('');
    const [status, setStatus] = useState('idle');
    const [message, setMessage] = useState('');

    const handleConnect = async () => {
        if (!channelId.trim() || !adminKey.trim()) return;
        setStatus('loading');
        
        try {
            await apiClient.post(`/api/saas/bots/${instanceId}/credentials`, {
                provider: 'kakao',
                credentials: { 
                    kakao_channel_id: channelId,
                    kakao_admin_key: adminKey,
                    kakao_skill_id: skillId
                }
            });

            setStatus('success');
            setMessage('✅ Credenciales de KakaoTalk guardadas. Configura el Webhook (Skill URL) en Kakao i Open Builder.');
        } catch (error) {
            setStatus('error');
            setMessage(error.response?.data?.error || error.message || 'Error de conexión');
        }
    };

    return (
        <div className="space-y-4">
            <div className="bg-[#FEE500]/10 border border-[#FEE500]/20 p-4 rounded-xl">
                <h4 className="text-sm font-bold text-white mb-2 flex items-center gap-2">
                    <MessageCircle size={16} className="text-[#FEE500]" />
                    Configuración de KakaoTalk
                </h4>
                
                <div className="bg-black/30 p-3 rounded-lg mb-4 text-xs text-yellow-200 border border-yellow-500/30">
                    <AlertCircle size={14} className="inline mr-1" />
                    <strong>Advertencia:</strong> Requiere una cuenta de negocio verificada (Kakao Business Channel) en Corea.
                </div>

                <ol className="text-xs text-slate-300 space-y-2 mb-4 list-decimal list-inside">
                    <li>Regístrate en <a href="https://developers.kakao.com/" target="_blank" rel="noreferrer" className="text-[#FEE500] font-bold hover:underline">Kakao Developers</a> y crea una App</li>
                    <li>Copia el <strong>Admin Key</strong> desde la configuración de tu aplicación</li>
                    <li>Crea un canal en Kakao Business y copia tu <strong>Channel ID</strong> (Empieza con @)</li>
                    <li>En Kakao i Open Builder, crea un Skill apuntando a esta URL: <br/><code className="bg-black/30 px-1 py-0.5 rounded text-[#FEE500] block mt-1">{window.location.origin}/api/kakao/webhook/{instanceId || ''}</code></li>
                </ol>

                <div className="space-y-3">
                    <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Channel ID</label>
                        <input 
                            type="text" 
                            value={channelId}
                            onChange={(e) => setChannelId(e.target.value)}
                            placeholder="@micanal"
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-[#FEE500]/50 transition-all text-xs font-mono"
                        />
                    </div>
                    <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Admin Key</label>
                        <input 
                            type="password" 
                            value={adminKey}
                            onChange={(e) => setAdminKey(e.target.value)}
                            placeholder="cd81b2c3..."
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-[#FEE500]/50 transition-all text-xs font-mono"
                        />
                    </div>
                    <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Skill ID (Opcional)</label>
                        <input 
                            type="text" 
                            value={skillId}
                            onChange={(e) => setSkillId(e.target.value)}
                            placeholder="5f3a2b1..."
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-[#FEE500]/50 transition-all text-xs font-mono"
                        />
                    </div>

                    <button 
                        onClick={handleConnect}
                        disabled={status === 'loading' || !channelId.trim() || !adminKey.trim()}
                        className="w-full px-4 py-2 bg-[#FEE500] hover:bg-[#E6CF00] text-black text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50"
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
