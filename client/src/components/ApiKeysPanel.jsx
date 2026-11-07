// ApiKeysPanel.jsx — Autogestión de API Keys de cuenta completa por tenant
// (ver server/routes/saas/apiKeysRoutes.js, server/utils/tenantApiKeyHelper.js,
// server/sql/74_TENANT_API_KEYS.sql). El tenant genera acá una clave con el
// MISMO alcance que su sesión normal (bots, campañas, leads, call center) para
// dársela a un agente externo (ej. su propio Claude) sin compartir su sesión.
//
// 7 nov 2026: el backend ya estaba terminado y auditado, pero no tenía
// ninguna pantalla -- un tenant solo podía usarlo llamando la API a mano.
// Este componente es esa pantalla faltante, modelado sobre YCloudConnect.jsx
// / GhlConnect.jsx (mismo patrón: fetch propio vía services/api, estados
// idle/loading/ready/error).

import React, { useState, useEffect, useCallback } from 'react';
import api from '../services/api';
import { Key, Copy, Check, Loader2, AlertCircle, Trash2, Plus, ShieldAlert } from 'lucide-react';

const MAX_ACTIVE_KEYS = 5;

function formatDate(iso) {
    if (!iso) return 'Nunca';
    try {
        return new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch {
        return iso;
    }
}

export default function ApiKeysPanel() {
    const [status, setStatus] = useState('loading'); // loading | ready | owner_only | error
    const [keys, setKeys] = useState([]);
    const [errorMsg, setErrorMsg] = useState('');
    const [labelDraft, setLabelDraft] = useState('');
    const [creating, setCreating] = useState(false);
    const [newKey, setNewKey] = useState(null); // { apiKey, keyPrefix, label } -- se muestra UNA vez
    const [copied, setCopied] = useState(false);
    const [revokingId, setRevokingId] = useState(null);

    const loadKeys = useCallback(async () => {
        try {
            const res = await api.get('/api/saas/api-keys');
            setKeys(res.data?.keys || []);
            setStatus('ready');
        } catch (e) {
            if (e.response?.data?.code === 'OWNER_ONLY') {
                setStatus('owner_only');
            } else {
                setErrorMsg(e.response?.data?.error || e.message || 'No se pudieron cargar las API keys.');
                setStatus('error');
            }
        }
    }, []);

    useEffect(() => { loadKeys(); }, [loadKeys]);

    const activeCount = keys.filter(k => k.active).length;

    const handleCreate = async () => {
        setCreating(true);
        setErrorMsg('');
        try {
            const res = await api.post('/api/saas/api-keys', { label: labelDraft.trim() || undefined });
            setNewKey(res.data);
            setLabelDraft('');
            await loadKeys();
        } catch (e) {
            setErrorMsg(e.response?.data?.error || e.message || 'No se pudo generar la API key.');
        } finally {
            setCreating(false);
        }
    };

    const handleRevoke = async (id) => {
        if (!window.confirm('¿Revocar esta API key? Cualquier integración que la use dejará de funcionar de inmediato.')) return;
        setRevokingId(id);
        try {
            await api.delete(`/api/saas/api-keys/${id}`);
            await loadKeys();
        } catch (e) {
            setErrorMsg(e.response?.data?.error || e.message || 'No se pudo revocar la API key.');
        } finally {
            setRevokingId(null);
        }
    };

    const handleCopy = () => {
        if (!newKey?.apiKey) return;
        navigator.clipboard.writeText(newKey.apiKey);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    if (status === 'loading') {
        return (
            <div className="bg-black/40 border border-white/10 rounded-2xl p-6 flex items-center gap-3 text-slate-400 text-xs">
                <Loader2 size={16} className="animate-spin" /> Cargando API keys...
            </div>
        );
    }

    if (status === 'owner_only') {
        return (
            <div className="bg-amber-500/10 border border-amber-500/20 rounded-2xl p-6 flex items-start gap-3">
                <ShieldAlert size={18} className="text-amber-400 shrink-0 mt-0.5" />
                <p className="text-xs text-amber-200">Solo el dueño de la cuenta puede administrar las API keys. Si te invitaron como miembro de equipo, pedile al dueño que genere la clave.</p>
            </div>
        );
    }

    return (
        <div className="bg-indigo-500/5 border border-indigo-500/20 rounded-2xl p-6">
            <div className="flex items-center gap-2 mb-2">
                <Key size={16} className="text-indigo-400" />
                <p className="text-xs font-black text-indigo-400 uppercase tracking-widest">API Key de Cuenta Completa</p>
            </div>
            <p className="text-[11px] text-slate-400 mb-4 leading-relaxed">
                Dale esta clave a un agente externo (por ejemplo, tu propio Claude) para que opere toda tu cuenta -- bots, campañas, leads, call center -- sin compartir tu sesión. Tiene el mismo alcance que tu login normal, así que tratala como una contraseña.
            </p>

            {errorMsg && (
                <div className="mb-4 flex items-center gap-2 text-[11px] text-red-400 bg-red-500/10 border border-red-500/20 rounded-xl px-3 py-2">
                    <AlertCircle size={14} className="shrink-0" /> {errorMsg}
                </div>
            )}

            {newKey && (
                <div className="mb-5 p-4 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
                    <p className="text-[10px] font-bold text-emerald-400 uppercase tracking-wider mb-2">
                        Copiala ahora -- no se vuelve a mostrar
                    </p>
                    <div className="flex items-center gap-2">
                        <code className="flex-1 bg-black/40 rounded-lg px-3 py-2 text-[11px] text-emerald-300 font-mono break-all">{newKey.apiKey}</code>
                        <button onClick={handleCopy} className="shrink-0 p-2 rounded-lg bg-emerald-600/20 hover:bg-emerald-600/30 transition-colors" title="Copiar">
                            {copied ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} className="text-emerald-400" />}
                        </button>
                    </div>
                    <p className="text-[10px] text-slate-500 mt-2 font-mono">
                        Usala así: <span className="text-slate-400">Authorization: Bearer {newKey.apiKey.slice(0, 18)}...</span>
                    </p>
                    <button onClick={() => setNewKey(null)} className="mt-3 text-[10px] text-slate-500 hover:text-slate-300 underline">Listo, ya la copié</button>
                </div>
            )}

            <div className="flex items-center gap-2 mb-5">
                <input
                    type="text"
                    value={labelDraft}
                    onChange={e => setLabelDraft(e.target.value)}
                    placeholder="Nombre opcional (ej: Claude de ventas)"
                    maxLength={100}
                    className="flex-1 bg-black/40 border border-white/10 rounded-xl px-3 py-2.5 text-xs text-white focus:outline-none focus:border-indigo-500 transition-all"
                />
                <button
                    onClick={handleCreate}
                    disabled={creating || activeCount >= MAX_ACTIVE_KEYS}
                    className="shrink-0 flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold transition-all"
                >
                    {creating ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
                    Generar
                </button>
            </div>

            {activeCount >= MAX_ACTIVE_KEYS && (
                <p className="text-[10px] text-amber-400 -mt-3 mb-4">Llegaste al máximo de {MAX_ACTIVE_KEYS} keys activas. Revocá una para crear otra.</p>
            )}

            {keys.length === 0 ? (
                <p className="text-[11px] text-slate-600 italic">Todavía no generaste ninguna API key.</p>
            ) : (
                <div className="space-y-2">
                    {keys.map(k => (
                        <div key={k.id} className={`flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl border ${k.active ? 'bg-black/30 border-white/10' : 'bg-black/10 border-white/5 opacity-50'}`}>
                            <div className="min-w-0">
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-bold text-white truncate">{k.label || 'Sin nombre'}</span>
                                    {!k.active && <span className="text-[9px] text-red-400 font-black uppercase shrink-0">Revocada</span>}
                                </div>
                                <p className="text-[10px] text-slate-500 font-mono truncate">{k.key_prefix}</p>
                                <p className="text-[9px] text-slate-600 mt-0.5">Creada {formatDate(k.created_at)} · Último uso: {formatDate(k.last_used_at)}</p>
                            </div>
                            {k.active && (
                                <button
                                    onClick={() => handleRevoke(k.id)}
                                    disabled={revokingId === k.id}
                                    className="shrink-0 p-2 rounded-lg bg-red-500/10 hover:bg-red-500/20 text-red-400 transition-colors disabled:opacity-40"
                                    title="Revocar"
                                >
                                    {revokingId === k.id ? <Loader2 size={14} className="animate-spin" /> : <Trash2 size={14} />}
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
