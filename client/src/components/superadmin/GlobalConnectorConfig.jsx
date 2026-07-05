import React, { useState, useEffect } from 'react';
import { Shield, CheckCircle, XCircle, RefreshCw, Lock, ExternalLink } from 'lucide-react';
import api from '../../api';

export default function GlobalConnectorConfig() {
    const [connectors, setConnectors] = useState({});
    const [loading, setLoading]       = useState(true);
    const [verifying, setVerifying]   = useState(false);
    const [webhookStatus, setWebhookStatus] = useState(null);

    useEffect(() => {
        load();
    }, []);

    const load = async () => {
        setLoading(true);
        try {
            const { data } = await api.get('/api/superadmin/global-connectors');
            setConnectors(data.connectors || {});
        } catch (e) {
            console.error(e);
        } finally {
            setLoading(false);
        }
    };

    const registerTelegramWebhook = async () => {
        setVerifying(true);
        try {
            const { data } = await api.post('/api/superadmin/global-connectors/telegram/register-webhook');
            alert('✅ ' + data.message);
            load();
        } catch (e) {
            alert('❌ Error: ' + (e.response?.data?.error || e.message));
        } finally {
            setVerifying(false);
        }
    };

    const verifyTelegramWebhook = async () => {
        setVerifying(true);
        try {
            const { data } = await api.get('/api/superadmin/global-connectors/telegram/verify');
            setWebhookStatus(data.webhook);
        } catch (e) {
            alert('❌ Error: ' + (e.response?.data?.error || e.message));
        } finally {
            setVerifying(false);
        }
    };

    const CHANNEL_META = {
        telegram: { name: 'Telegram Bot', icon: '✈️', desc: 'Bot oficial global. Un solo token para todos los tenants.', docsUrl: 'https://core.telegram.org/bots/api' },
        line:     { name: 'LINE Official', icon: '🟢', desc: 'Canal oficial LINE. Messaging API configurada a nivel servidor.', docsUrl: 'https://developers.line.biz/' },
        discord:  { name: 'Discord Bot',   icon: '🎮', desc: 'Bot de Discord con interacciones Ed25519.', docsUrl: 'https://discord.com/developers/docs/intro' },
        kakao:    { name: 'KakaoTalk',     icon: '🟡', desc: 'Canal KakaoTalk Business para mercado asiático.', docsUrl: 'https://developers.kakao.com/' },
        qq:       { name: 'QQ Bot',        icon: '🐧', desc: 'Bot oficial de Tencent QQ.', docsUrl: 'https://q.qq.com/' },
        telnyx:   { name: 'SMS/Telnyx',    icon: '📱', desc: 'Gateway SMS y voz global.', docsUrl: 'https://developers.telnyx.com/' },
        tiktok:   { name: 'TikTok Shop',   icon: '🎵', desc: 'Integración TikTok Business (Próximamente).', docsUrl: 'https://developers.tiktok.com/' },
    };

    if (loading) return <div className="p-8 text-white">Cargando estado de conectores globales...</div>;

    return (
        <div className="space-y-6 text-white">
            <div className="flex items-center justify-between border-b border-gray-800 pb-4">
                <div>
                    <h2 className="text-2xl font-black flex items-center gap-2">
                        <Shield className="text-amber-500" /> Configuración Global de Conectores
                    </h2>
                    <p className="text-gray-400 text-sm mt-1">
                        Estas credenciales se configuran en las variables de entorno de Render.
                        El cliente NO ve ni gestiona tokens — solo activa el canal en su dashboard.
                    </p>
                </div>
                <button onClick={load} className="flex items-center gap-2 px-4 py-2 bg-gray-800 hover:bg-gray-700 rounded-lg text-sm font-bold transition">
                    <RefreshCw size={16} /> Refrescar
                </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {Object.entries(CHANNEL_META).map(([key, meta]) => {
                    const status = connectors[key] || { configured: false, vars: {} };
                    return (
                        <div key={key} className={`p-6 rounded-2xl border ${status.configured ? 'bg-gray-900/60 border-emerald-500/30' : 'bg-gray-900/30 border-gray-800'}`}>
                            <div className="flex items-start justify-between mb-4">
                                <div className="flex items-center gap-3">
                                    <span className="text-3xl">{meta.icon}</span>
                                    <div>
                                        <h3 className="font-bold text-lg flex items-center gap-2">
                                            {meta.name}
                                            {status.comingSoon && <span className="text-xs bg-gray-800 text-gray-400 px-2 py-0.5 rounded-full font-normal">Próximamente</span>}
                                        </h3>
                                        <p className="text-xs text-gray-400">{meta.desc}</p>
                                    </div>
                                </div>
                                <div>
                                    {status.configured ? (
                                        <span className="flex items-center gap-1 text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-3 py-1 rounded-full text-xs font-bold">
                                            <CheckCircle size={14} /> Configurado
                                        </span>
                                    ) : (
                                        <span className="flex items-center gap-1 text-gray-400 bg-gray-800 px-3 py-1 rounded-full text-xs font-bold">
                                            <XCircle size={14} /> Pendiente Env
                                        </span>
                                    )}
                                </div>
                            </div>

                            <div className="space-y-2 mt-4 pt-4 border-t border-gray-800/60">
                                <span className="text-xs font-bold text-gray-400 uppercase tracking-wider">Variables de Entorno en Render:</span>
                                <div className="grid grid-cols-1 gap-1.5 mt-2">
                                    {Object.entries(status.vars || {}).map(([varName, isSet]) => (
                                        <div key={varName} className="flex items-center justify-between bg-black/40 px-3 py-1.5 rounded text-xs font-mono">
                                            <span className="text-gray-300">{varName}</span>
                                            <span className={isSet ? 'text-emerald-400 font-bold' : 'text-rose-400'}>
                                                {isSet ? '✓ SET' : '✗ MISSING'}
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>

                            {key === 'telegram' && status.configured && (
                                <div className="mt-4 pt-4 border-t border-gray-800 flex flex-wrap gap-2">
                                    <button
                                        onClick={registerTelegramWebhook}
                                        disabled={verifying}
                                        className="px-3 py-1.5 bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 border border-amber-500/30 rounded-lg text-xs font-bold transition flex items-center gap-1"
                                    >
                                        Registrar Webhook Global
                                    </button>
                                    <button
                                        onClick={verifyTelegramWebhook}
                                        disabled={verifying}
                                        className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-lg text-xs font-bold transition flex items-center gap-1"
                                    >
                                        Verificar Estado Webhook
                                    </button>
                                </div>
                            )}

                            {webhookStatus && key === 'telegram' && (
                                <div className="mt-3 p-3 bg-black/60 rounded-lg border border-gray-800 text-xs font-mono space-y-1 overflow-x-auto">
                                    <div className="text-amber-400 font-bold">Estado del Webhook de Telegram:</div>
                                    <div>URL: <span className="text-emerald-400">{webhookStatus.url || 'No configurado'}</span></div>
                                    <div>Pending updates: {webhookStatus.pending_update_count}</div>
                                    {webhookStatus.last_error_message && (
                                        <div className="text-rose-400">Último error: {webhookStatus.last_error_message}</div>
                                    )}
                                </div>
                            )}

                            <div className="mt-4 flex justify-end">
                                <a href={meta.docsUrl} target="_blank" rel="noreferrer" className="text-xs text-gray-500 hover:text-gray-400 flex items-center gap-1">
                                    Documentación API <ExternalLink size={12} />
                                </a>
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
