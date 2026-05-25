import React, { useEffect, useState } from 'react';
import { Mail, Copy, CheckCircle2, ShieldCheck, MailPlus } from 'lucide-react';
import { motion } from 'framer-motion';
import api from '../services/api';

export default function EmailConnect({ companyName }) {
    const [botEmail, setBotEmail] = useState('');
    const [loading, setLoading] = useState(true);
    const [copied, setCopied] = useState(false);
    const [error, setError] = useState(null);

    useEffect(() => {
        api.get('/api/saas/my-email')
            .then(res => {
                setBotEmail(res.data.email);
                setLoading(false);
            })
            .catch(err => {
                setError("Error obteniendo el correo oficial del bot.");
                setLoading(false);
            });
    }, []);

    const handleCopy = () => {
        navigator.clipboard.writeText(botEmail);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    return (
        <motion.div 
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-md mx-auto mt-8 bg-slate-900/50 backdrop-blur-xl border border-indigo-500/20 rounded-2xl p-6 shadow-2xl relative overflow-hidden group"
        >
            <div className="absolute inset-0 bg-gradient-to-tr from-indigo-600/10 via-transparent to-purple-500/10 opacity-50 group-hover:opacity-100 transition-opacity duration-1000" />
            
            <div className="relative z-10 flex flex-col items-center text-center">
                <div className="flex items-center gap-4 mb-4">
                    <div className="p-4 bg-indigo-600/20 rounded-full border border-indigo-500/30 text-indigo-400 shadow-[0_0_15px_rgba(79,70,229,0.3)]">
                        <MailPlus size={32} />
                    </div>
                </div>

                <h3 className="text-xl font-bold text-white mb-2 tracking-tight">Email Inteligente</h3>
                <p className="text-sm text-slate-400 mb-6 px-2">
                    ALEX IO puede leer y responder los correos de tus clientes automáticamente. Podés publicar esta dirección o configurar un reenvío automático desde tu correo oficial.
                </p>

                {error && (
                    <div className="w-full bg-red-500/10 border border-red-500/30 text-red-400 p-3 rounded-lg text-sm mb-4">
                        {error}
                    </div>
                )}

                <div className="w-full bg-black/40 border border-white/10 rounded-xl p-4 flex flex-col items-center justify-center gap-3 mb-6 relative">
                    <p className="text-[10px] uppercase font-black tracking-widest text-indigo-400">Correo Oficial del Bot</p>
                    
                    {loading ? (
                        <div className="h-6 w-48 bg-slate-800 rounded animate-pulse" />
                    ) : (
                        <p className="text-lg font-mono font-medium text-white break-all">
                            {botEmail}
                        </p>
                    )}

                    <button 
                        onClick={handleCopy}
                        disabled={loading || !botEmail}
                        className="absolute right-3 top-1/2 -translate-y-1/2 p-2 hover:bg-white/10 rounded-lg transition-colors text-slate-400 hover:text-white"
                        title="Copiar correo"
                    >
                        {copied ? <CheckCircle2 size={18} className="text-emerald-500" /> : <Copy size={18} />}
                    </button>
                </div>

                <div className="w-full text-left bg-indigo-500/5 border border-indigo-500/10 rounded-xl p-4">
                    <div className="flex items-start gap-2">
                        <ShieldCheck size={16} className="text-indigo-400 mt-0.5 shrink-0" />
                        <p className="text-xs text-slate-400 leading-relaxed">
                            <strong className="text-slate-300">Tip de integración:</strong> Entrá a tu proveedor de correo (Gmail, Outlook) y configurá una regla para que los mensajes de tus clientes se reenvíen a esta dirección.
                        </p>
                    </div>
                </div>
            </div>
        </motion.div>
    );
}
