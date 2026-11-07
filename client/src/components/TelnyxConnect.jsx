import React, { useState } from 'react';
import { PhoneCall, CheckCircle2, AlertCircle, Loader, Save } from 'lucide-react';
import apiClient from '../api/apiClient';

export default function TelnyxConnect({ instanceId }) {
    const [apiKey, setApiKey] = useState('');
    const [phoneNumber, setPhoneNumber] = useState('');
    const [profileId, setProfileId] = useState('');
    const [status, setStatus] = useState('idle');
    const [message, setMessage] = useState('');

    const handleConnect = async () => {
        if (!apiKey.trim() || !phoneNumber.trim()) return;
        setStatus('loading');
        
        try {
            await apiClient.post(`/api/saas/bots/${instanceId}/credentials`, {
                provider: 'telnyx',
                credentials: { 
                    telnyx_api_key: apiKey,
                    telnyx_phone_number: phoneNumber,
                    telnyx_messaging_profile_id: profileId
                }
            });

            setStatus('success');
            setMessage('✅ Credenciales de Telnyx guardadas correctamente. No olvides configurar el webhook en tu cuenta de Telnyx.');
        } catch (error) {
            setStatus('error');
            setMessage(error.response?.data?.error || error.message || 'Error de conexión');
        }
    };

    return (
        <div className="space-y-4">
            <div className="bg-emerald-500/10 border border-emerald-500/20 p-4 rounded-xl">
                <h4 className="text-sm font-bold text-white mb-2 flex items-center gap-2">
                    <PhoneCall size={16} className="text-emerald-400" />
                    Configuración de Telnyx (SMS/RCS)
                </h4>
                
                <ol className="text-xs text-slate-300 space-y-2 mb-4 list-decimal list-inside">
                    <li>Entrá a tu <a href="https://portal.telnyx.com/" target="_blank" rel="noreferrer" className="text-emerald-400 font-bold hover:underline">cuenta de Telnyx</a> (o registrate si no tenés una) y obtén un número de teléfono</li>
                    <li>Crea un <strong>Messaging Profile</strong> y configúralo con este Webhook URL: <code className="bg-black/30 px-1 py-0.5 rounded text-emerald-300">{window.location.origin}/api/telnyx/webhook</code></li>
                    <li>Genera una API Key en la sección Auth</li>
                </ol>

                <div className="space-y-3">
                    <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Telnyx API Key</label>
                        <input 
                            type="password" 
                            value={apiKey}
                            onChange={(e) => setApiKey(e.target.value)}
                            placeholder="KEY018..."
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all text-xs font-mono"
                        />
                    </div>
                    <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Número de Teléfono</label>
                        <input 
                            type="text" 
                            value={phoneNumber}
                            onChange={(e) => setPhoneNumber(e.target.value)}
                            placeholder="+1234567890"
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all text-xs font-mono"
                        />
                    </div>
                    <div>
                        <label className="block text-[10px] font-bold text-slate-500 mb-1 uppercase tracking-wider">Messaging Profile ID (Opcional)</label>
                        <input 
                            type="text" 
                            value={profileId}
                            onChange={(e) => setProfileId(e.target.value)}
                            placeholder="400171a8-..."
                            className="w-full bg-black/40 border border-white/10 rounded-lg px-4 py-2.5 text-white focus:outline-none focus:ring-2 focus:ring-emerald-500/50 transition-all text-xs font-mono"
                        />
                    </div>

                    <button 
                        onClick={handleConnect}
                        disabled={status === 'loading' || !apiKey.trim() || !phoneNumber.trim()}
                        className="w-full px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-bold uppercase tracking-widest rounded-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50"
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
