import React, { useState, useEffect } from 'react';
import { Users, Lock, RefreshCw, Link2, ChevronDown, ChevronUp, Save } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

// El bot de WhatsApp (Baileys) participando en grupos -- ver CLAUDE.md
// sección 125. Mismo patrón visual y de addon que VoiceAgentPanel.jsx.
// Solo tiene sentido para bots Baileys -- ConfigTab.jsx lo gatea con
// selected?.provider === 'baileys' antes de renderizarlo.
export default function WhatsAppGroupPanel({ instanceId }) {
    const [purchased, setPurchased] = useState(null); // null = todavía no se sabe
    const [botOnline, setBotOnline] = useState(false);
    const [groups, setGroups] = useState([]);
    const [loadingStatus, setLoadingStatus] = useState(true);
    const [expandedJid, setExpandedJid] = useState(null);
    const [savingJid, setSavingJid] = useState(null);
    const [inviteLink, setInviteLink] = useState('');
    const [joining, setJoining] = useState(false);
    const [joinError, setJoinError] = useState(null);

    const loadGroups = async () => {
        if (!instanceId) return;
        setLoadingStatus(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback(
                `/api/saas/whatsapp-groups?instanceId=${encodeURIComponent(instanceId)}`,
                { headers: getAuthHeaders() }
            );
            if (response.status === 403) {
                setPurchased(false);
                return;
            }
            if (response.ok) {
                setPurchased(true);
                setBotOnline(!!data.botOnline);
                setGroups(data.groups || []);
            }
        } catch (e) {
            console.error('[WhatsAppGroupPanel] Error cargando grupos:', e);
        } finally {
            setLoadingStatus(false);
        }
    };

    useEffect(() => {
        loadGroups();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [instanceId]);

    const updateLocalGroupSettings = (jid, patch) => {
        setGroups(prev => prev.map(g => g.jid === jid ? { ...g, settings: { ...g.settings, ...patch } } : g));
    };

    const handleSaveSettings = async (group) => {
        setSavingJid(group.jid);
        try {
            const { response, data } = await fetchJsonWithApiFallback(
                `/api/saas/whatsapp-groups/${encodeURIComponent(group.jid)}/settings`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                    body: JSON.stringify({ instanceId, groupSubject: group.subject, ...group.settings })
                }
            );
            if (!response.ok) throw new Error(data?.error || 'No se pudo guardar');
        } catch (e) {
            alert(e.message || 'No se pudo guardar la configuración del grupo');
        } finally {
            setSavingJid(null);
        }
    };

    const handleJoin = async () => {
        if (!inviteLink.trim()) return;
        setJoining(true);
        setJoinError(null);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/whatsapp-groups/join', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ instanceId, inviteLink: inviteLink.trim() })
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo unir al grupo');
            setInviteLink('');
            await loadGroups();
        } catch (e) {
            setJoinError(e.message);
        } finally {
            setJoining(false);
        }
    };

    if (loadingStatus) {
        return (
            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm p-6 text-center">
                <RefreshCw className="animate-spin text-[#F97316] mx-auto" size={20} />
            </div>
        );
    }

    if (!purchased) {
        return (
            <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden opacity-80">
                <div className="p-4 flex items-center gap-4">
                    <div className="p-2.5 rounded-xl bg-slate-100 text-slate-400">
                        <Lock size={18} />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h2 className="text-xs font-bold text-slate-500">Alex en Grupos de WhatsApp</h2>
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-slate-100 text-slate-500 border border-slate-200">Bloqueado</span>
                        </div>
                        <p className="text-xs text-slate-400 mt-1">
                            Addon pago. Disponible según tu plan o contactá a soporte para activación.
                        </p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="rounded-2xl bg-white border border-slate-200 shadow-sm overflow-hidden">
            <div className="p-4 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <Users size={16} className="text-[#F97316]" />
                    <h2 className="text-xs font-bold text-slate-500">Alex en Grupos de WhatsApp</h2>
                </div>
                <span className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[10px] font-semibold ${botOnline ? 'bg-emerald-50 text-emerald-700 border border-emerald-200' : 'bg-slate-100 text-slate-500 border border-slate-200'}`}>
                    {botOnline ? 'Bot online' : 'Bot desconectado'}
                </span>
            </div>

            <div className="px-4 pb-3">
                <p className="text-[10px] text-slate-400">
                    El bot participa como miembro normal del grupo -- no puede expulsar a nadie por ahora.
                    Eso requeriría que un admin humano lo suba a administrador desde WhatsApp, algo que no
                    forma parte de esta versión.
                </p>
            </div>

            <div className="px-4 pb-4 flex gap-2">
                <input
                    type="text"
                    value={inviteLink}
                    onChange={(e) => setInviteLink(e.target.value)}
                    placeholder="https://chat.whatsapp.com/..."
                    className="flex-1 text-xs rounded-lg border border-slate-200 px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-[#F97316]"
                />
                <button
                    onClick={handleJoin}
                    disabled={joining || !inviteLink.trim() || !botOnline}
                    title={!botOnline ? 'El bot tiene que estar conectado para unirse a un grupo nuevo' : undefined}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-[#F97316] text-white hover:bg-[#EA6A0C] transition-all disabled:opacity-50 whitespace-nowrap"
                >
                    <Link2 size={12} />
                    {joining ? 'Uniendo...' : 'Unirme'}
                </button>
            </div>
            {joinError && <p className="px-4 -mt-2 pb-3 text-[10px] text-red-500">{joinError}</p>}

            <div className="border-t border-slate-100">
                {groups.length === 0 ? (
                    <p className="p-4 text-xs text-slate-400 italic">
                        Todavía no hay grupos -- unite por link arriba, o pedile a alguien que agregue el
                        número del bot a un grupo desde WhatsApp.
                    </p>
                ) : groups.map(group => {
                    const isExpanded = expandedJid === group.jid;
                    return (
                        <div key={group.jid} className="border-b border-slate-100 last:border-0">
                            <div className="p-3 flex items-center justify-between gap-2">
                                <div className="min-w-0">
                                    <p className="text-xs font-semibold text-slate-700 truncate">{group.subject}</p>
                                    {!group.connected && <p className="text-[9px] text-slate-400">No visible ahora mismo (bot desconectado)</p>}
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                    <label className="flex items-center gap-1.5 text-[10px] font-semibold text-slate-500">
                                        <input
                                            type="checkbox"
                                            checked={group.settings.enabled}
                                            onChange={(e) => updateLocalGroupSettings(group.jid, { enabled: e.target.checked })}
                                        />
                                        Activo
                                    </label>
                                    <button
                                        onClick={() => setExpandedJid(isExpanded ? null : group.jid)}
                                        className="text-slate-400 hover:text-[#F97316] transition-all"
                                    >
                                        {isExpanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                    </button>
                                </div>
                            </div>

                            {isExpanded && (
                                <div className="px-3 pb-3 space-y-2.5">
                                    <label className="flex items-center gap-2 text-[10px] font-semibold text-slate-500">
                                        <input
                                            type="checkbox"
                                            checked={group.settings.mention_qa_enabled}
                                            onChange={(e) => updateLocalGroupSettings(group.jid, { mention_qa_enabled: e.target.checked })}
                                        />
                                        Responder cuando me mencionan
                                    </label>

                                    <label className="flex items-center gap-2 text-[10px] font-semibold text-slate-500">
                                        <input
                                            type="checkbox"
                                            checked={group.settings.content_posting_enabled}
                                            onChange={(e) => updateLocalGroupSettings(group.jid, { content_posting_enabled: e.target.checked })}
                                        />
                                        Compartir contenido propio de tanto en tanto
                                    </label>
                                    {group.settings.content_posting_enabled && (
                                        <div className="flex items-center gap-2 pl-5">
                                            <span className="text-[10px] text-slate-400">Cada</span>
                                            <input
                                                type="number"
                                                min="1"
                                                value={group.settings.content_post_cooldown_hours}
                                                onChange={(e) => updateLocalGroupSettings(group.jid, { content_post_cooldown_hours: Number(e.target.value) })}
                                                className="w-16 text-xs rounded-lg border border-slate-200 px-2 py-1 focus:outline-none focus:ring-1 focus:ring-[#F97316]"
                                            />
                                            <span className="text-[10px] text-slate-400">horas como mínimo</span>
                                        </div>
                                    )}

                                    <label className="flex items-center gap-2 text-[10px] font-semibold text-slate-500">
                                        <input
                                            type="checkbox"
                                            checked={group.settings.safety_net_enabled}
                                            onChange={(e) => updateLocalGroupSettings(group.jid, { safety_net_enabled: e.target.checked })}
                                        />
                                        Avisar ante palabras prohibidas (nunca expulsa)
                                    </label>
                                    {group.settings.safety_net_enabled && (
                                        <textarea
                                            value={(group.settings.banned_words || []).join('\n')}
                                            onChange={(e) => updateLocalGroupSettings(group.jid, { banned_words: e.target.value.split('\n') })}
                                            placeholder={'Una palabra por línea'}
                                            rows={3}
                                            className="w-full text-xs rounded-lg border border-slate-200 px-2.5 py-1.5 focus:outline-none focus:ring-1 focus:ring-[#F97316] resize-none"
                                        />
                                    )}

                                    <button
                                        onClick={() => handleSaveSettings(group)}
                                        disabled={savingJid === group.jid}
                                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-800 text-white hover:bg-slate-700 transition-all disabled:opacity-50"
                                    >
                                        <Save size={12} />
                                        {savingJid === group.jid ? 'Guardando...' : 'Guardar'}
                                    </button>
                                </div>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
