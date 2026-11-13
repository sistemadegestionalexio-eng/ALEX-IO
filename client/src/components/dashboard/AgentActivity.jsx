import React, { useState, useEffect, useCallback } from 'react';
import { CheckCircle2, XCircle, RefreshCw, Bot } from 'lucide-react';
import api from '../../api';

// ARM-Agente -- lo que tus agentes de IA (Seguimiento, Dialer, Soporte)
// hicieron en tu nombre: mensajes enviados, compromisos de pago
// registrados, transferencias a un humano. Ver
// server/routes/saas/agentActionsRoutes.js.
const AGENT_LABELS = {
    seguimiento: 'Agente de Seguimiento',
    dialer: 'Dialer (Ventas/Cobranzas)',
    soporte: 'Agente de Soporte'
};

const ACTION_LABELS = {
    whatsapp_sent: 'Mensaje de WhatsApp enviado',
    payment_commitment: 'Compromiso de pago registrado',
    sale_outcome: 'Resultado de venta registrado',
    transfer_to_human: 'Transferencia a un humano',
    resolution_logged: 'Resolución de soporte registrada'
};

const AgentActivity = () => {
    const [actions, setActions] = useState([]);
    const [loading, setLoading] = useState(true);
    const [agentFilter, setAgentFilter] = useState('');

    const fetchActions = useCallback(async () => {
        setLoading(true);
        try {
            const params = agentFilter ? { agent: agentFilter } : {};
            const res = await api.get('/api/saas/agent-actions', { params });
            setActions(res.data?.actions || []);
        } catch (err) {
            console.error('Error fetching agent actions:', err);
        } finally {
            setLoading(false);
        }
    }, [agentFilter]);

    useEffect(() => { fetchActions(); }, [fetchActions]);

    return (
        <div style={S.container}>
            <div style={S.header}>
                <div>
                    <h2 style={S.title}>Actividad de mis Agentes IA</h2>
                    <p style={S.subtitle}>Qué hicieron tus agentes en tu nombre -- mensajes enviados, compromisos registrados, transferencias a un humano.</p>
                </div>
                <button onClick={fetchActions} style={S.btnPrimary}>
                    <RefreshCw size={16} /> Actualizar
                </button>
            </div>

            <div style={S.filterRow}>
                {['', 'seguimiento', 'dialer', 'soporte'].map(f => (
                    <button
                        key={f || 'all'}
                        onClick={() => setAgentFilter(f)}
                        style={{ ...S.filterBtn, ...(agentFilter === f ? S.filterBtnActive : {}) }}
                    >
                        {f ? AGENT_LABELS[f] : 'Todos'}
                    </button>
                ))}
            </div>

            {loading ? (
                <div style={{ color: 'var(--text-secondary)', padding: 40, textAlign: 'center' }}>Cargando actividad...</div>
            ) : actions.length === 0 ? (
                <div style={S.empty}>
                    <Bot size={32} style={{ opacity: 0.4, marginBottom: 12 }} />
                    <p>Todavía no hay actividad registrada de tus agentes.</p>
                </div>
            ) : (
                <div style={S.list}>
                    {actions.map(a => {
                        const ok = a.status !== 'failed';
                        return (
                            <div key={a.id} style={S.row}>
                                <div style={{ color: ok ? '#22C55E' : '#EF4444', flexShrink: 0 }}>
                                    {ok ? <CheckCircle2 size={18} /> : <XCircle size={18} />}
                                </div>
                                <div style={S.rowBody}>
                                    <div style={S.rowTop}>
                                        <span style={S.agentTag}>{AGENT_LABELS[a.agent_name] || a.agent_name}</span>
                                        <span style={S.timestamp}>{new Date(a.created_at).toLocaleString()}</span>
                                    </div>
                                    <p style={S.actionLine}>
                                        <strong>{ACTION_LABELS[a.action_type] || a.action_type}</strong>
                                        {a.target ? ` · ${a.target}` : ''}
                                    </p>
                                    {a.summary && <p style={S.summary}>{a.summary}</p>}
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
};

const S = {
    container: { padding: '20px 0', color: 'var(--text-primary)' },
    header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20, flexWrap: 'wrap', gap: 16 },
    title: { fontSize: 24, margin: 0, fontWeight: 800, fontFamily: "'Playfair Display', serif" },
    subtitle: { color: 'var(--text-secondary)', margin: '4px 0 0 0', fontSize: 14, maxWidth: 560 },
    btnPrimary: { display: 'flex', alignItems: 'center', gap: 8, background: 'var(--accent)', color: '#fff', border: 'none', padding: '10px 20px', borderRadius: 8, fontWeight: 700, cursor: 'pointer', fontSize: 13 },
    filterRow: { display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap' },
    filterBtn: { background: 'var(--bg-surface-2)', border: '1px solid var(--border)', color: 'var(--text-secondary)', padding: '6px 14px', borderRadius: 20, fontSize: 12, fontWeight: 600, cursor: 'pointer' },
    filterBtnActive: { background: 'var(--accent)', color: '#fff', border: '1px solid var(--accent)' },
    empty: { textAlign: 'center', padding: 60, color: 'var(--text-secondary)', background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 16 },
    list: { display: 'flex', flexDirection: 'column', gap: 10 },
    row: { display: 'flex', gap: 14, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 16 },
    rowBody: { flex: 1, minWidth: 0 },
    rowTop: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 4, flexWrap: 'wrap' },
    agentTag: { fontSize: 11, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.04em' },
    timestamp: { fontSize: 11, color: 'var(--text-secondary)' },
    actionLine: { margin: 0, fontSize: 14, color: 'var(--text-primary)' },
    summary: { margin: '4px 0 0 0', fontSize: 12, color: 'var(--text-secondary)' }
};

export default AgentActivity;
