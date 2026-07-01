import React, { useState, useEffect } from 'react';
import { Download, RefreshCw, AlertCircle, CheckCircle, Clock, Settings, X } from 'lucide-react';
import api from '../../api';

import TelegramConnect from '../TelegramConnect';
import LineConnect from '../LineConnect';
import KakaoConnect from '../KakaoConnect';
import QQConnect from '../QQConnect';
import TelnyxConnect from '../TelnyxConnect';

const ConnectorManager = () => {
    const [data, setData] = useState({ overview: [], summary: {} });
    const [loading, setLoading] = useState(true);
    const [filter, setFilter] = useState('all'); // all, active, errors, none
    const [configModal, setConfigModal] = useState({ isOpen: false, channel: null, tenantId: null, companyName: null });

    const fetchData = async () => {
        setLoading(true);
        try {
            const res = await api.get('/api/superadmin/connector-overview');
            if (res.data) {
                setData(res.data);
            }
        } catch (e) {
            console.error('Error fetching connectors:', e);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
    }, []);

    const CHANNELS = [
        'whatsapp', 'webbot', 'meta', 'telegram', 'line', 
        'kakao', 'qq', 'telnyx', '360dialog', 'manychat'
    ];

    const getStatusColor = (status) => {
        switch(status) {
            case 'connected': return '#22C55E';
            case 'error': return '#EF4444';
            case 'pending': return '#F59E0B';
            default: return 'rgba(255,255,255,0.1)';
        }
    };

    const getStatusIcon = (status) => {
        switch(status) {
            case 'connected': return <CheckCircle size={14} color="#22C55E" />;
            case 'error': return <AlertCircle size={14} color="#EF4444" />;
            case 'pending': return <Clock size={14} color="#F59E0B" />;
            default: return <span style={{ width: 8, height: 8, borderRadius: '50%', background: 'var(--text-muted)', opacity: 0.3 }} />;
        }
    };

    const filteredOverview = (data.overview || []).filter(tenant => {
        if (filter === 'all') return true;
        if (filter === 'active') return tenant.connected_count > 0;
        if (filter === 'none') return tenant.connected_count === 0;
        if (filter === 'errors') {
            return Object.values(tenant.channels).some(c => c.status === 'error');
        }
        return true;
    });

    const exportCsv = () => {
        let csv = 'Tenant,Email,Plan,Total Connected,' + CHANNELS.join(',') + '\n';
        data.overview.forEach(t => {
            let row = `"${t.company_name || 'N/A'}","${t.email}","${t.plan}",${t.connected_count}`;
            CHANNELS.forEach(ch => {
                row += `,${t.channels[ch]?.status || 'not_configured'}`;
            });
            csv += row + '\n';
        });
        const blob = new Blob([csv], { type: 'text/csv' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.setAttribute('href', url);
        a.setAttribute('download', 'connectors_export.csv');
        a.click();
    };

    const toggleChannel = async (tenant_id, channel, current_enabled) => {
        try {
            await api.post('/api/superadmin/toggle-channel', {
                tenant_id,
                channel,
                is_enabled: !current_enabled
            });
            // Refrescar datos localmente o con fetchData
            fetchData();
        } catch (err) {
            console.error("Error toggling channel", err);
            alert("Error al cambiar estado del canal");
        }
    };

    const ALWAYS_ENABLED = ['whatsapp', 'webbot', 'meta', 'manychat', '360dialog'];

    return (
        <div style={S.container}>
            <div style={S.header}>
                <div>
                    <h2 style={S.title}>Connector Manager</h2>
                    <p style={S.subtitle}>Estado en tiempo real y Control de Permisos</p>
                </div>
                <div style={{ display: 'flex', gap: 10 }}>
                    <button onClick={fetchData} style={S.btnSecondary} disabled={loading}>
                        <RefreshCw size={16} className={loading ? 'spin' : ''} /> Refrescar
                    </button>
                    <button onClick={exportCsv} style={S.btnPrimary}>
                        <Download size={16} /> Exportar CSV
                    </button>
                </div>
            </div>

            <div style={S.summaryGrid}>
                <div style={S.summaryCard}>
                    <div style={S.summaryLabel}>Total Tenants</div>
                    <div style={S.summaryValue}>{data.summary?.total_tenants || 0}</div>
                </div>
                {CHANNELS.slice(0, 4).map(ch => (
                    <div key={ch} style={S.summaryCard}>
                        <div style={S.summaryLabel}>{ch.toUpperCase()}</div>
                        <div style={S.summaryValue}>{data.summary?.channel_totals?.[ch] || 0}</div>
                    </div>
                ))}
            </div>

            <div style={S.filters}>
                {['all', 'active', 'errors', 'none'].map(f => (
                    <button 
                        key={f}
                        onClick={() => setFilter(f)}
                        style={{...S.filterBtn, background: filter === f ? 'var(--accent-subtle)' : 'transparent', borderColor: filter === f ? 'var(--accent)' : 'var(--border)'}}
                    >
                        {f === 'all' ? 'Todos' : f === 'active' ? 'Con Canales' : f === 'errors' ? 'Con Errores' : 'Sin Canales'}
                    </button>
                ))}
            </div>

            <div style={S.tableContainer}>
                <table style={S.table}>
                    <thead>
                        <tr>
                            <th style={S.th}>Tenant</th>
                            <th style={S.th}>Plan</th>
                            {CHANNELS.map(ch => (
                                <th key={ch} style={{...S.th, textAlign: 'center'}} title={ch}>
                                    {ch.substring(0,3).toUpperCase()}
                                </th>
                            ))}
                            <th style={S.th}>Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        {filteredOverview.map(t => (
                            <tr key={t.tenant_id} style={S.tr}>
                                <td style={S.td}>
                                    <div style={{ fontWeight: 600, color: 'var(--text-primary)' }}>{t.company_name || 'Sin Empresa'}</div>
                                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t.email}</div>
                                </td>
                                <td style={S.td}>
                                    <span style={S.planBadge}>{t.plan || 'free'}</span>
                                </td>
                                {CHANNELS.map(ch => {
                                    const c = t.channels[ch];
                                    const isToggleable = !ALWAYS_ENABLED.includes(ch);
                                    
                                    return (
                                        <td key={ch} style={{...S.td, textAlign: 'center'}}>
                                            {isToggleable ? (
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '12px' }}>
                                                    <div 
                                                        onClick={() => toggleChannel(t.tenant_id, ch, c?.is_enabled)}
                                                        style={{
                                                            width: 32, height: 18, borderRadius: 10,
                                                            background: c?.is_enabled ? 'var(--success)' : 'var(--bg-surface-2)',
                                                            position: 'relative', cursor: 'pointer', display: 'inline-block',
                                                            transition: '0.2s', border: '1px solid var(--border)'
                                                        }}
                                                        title={c?.is_enabled ? 'Deshabilitar canal' : 'Habilitar canal'}
                                                    >
                                                        <div style={{
                                                            width: 14, height: 14, borderRadius: '50%', background: '#fff',
                                                            position: 'absolute', top: 1, left: c?.is_enabled ? 15 : 1, transition: '0.2s'
                                                        }}/>
                                                    </div>
                                                    <button 
                                                        onClick={() => setConfigModal({ isOpen: true, channel: ch, tenantId: t.tenant_id, companyName: t.company_name })}
                                                        style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: 0 }}
                                                        title="Configurar credenciales"
                                                    >
                                                        <Settings size={14} />
                                                    </button>
                                                </div>
                                            ) : (
                                                <div 
                                                    title={c?.error || `Status: ${c?.status}`}
                                                    style={{
                                                        display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
                                                        width: 24, height: 24, borderRadius: '50%',
                                                        background: c?.status === 'connected' ? 'var(--success-subtle)' : 
                                                                    c?.status === 'error' ? 'var(--danger-subtle)' : 'transparent',
                                                        border: `1px solid ${c?.status !== 'not_configured' ? getStatusColor(c?.status) : 'var(--border)'}`
                                                    }}
                                                >
                                                    {getStatusIcon(c?.status)}
                                                </div>
                                            )}
                                        </td>
                                    );
                                })}
                                <td style={{...S.td, fontWeight: 'bold', color: 'var(--text-primary)'}}>{t.connected_count}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {filteredOverview.length === 0 && !loading && (
                    <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
                        No hay resultados para el filtro actual.
                    </div>
                )}
            </div>

            {configModal.isOpen && (
                <div style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, background: 'var(--bg-overlay)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000, backdropFilter: 'blur(4px)' }}>
                    <div style={{ background: 'var(--bg-surface)', borderRadius: 16, width: 600, maxWidth: '90%', maxHeight: '90vh', overflowY: 'auto', border: '1px solid var(--border)' }}>
                        <div style={{ padding: '20px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <h3 style={{ margin: 0, color: 'var(--text-primary)', fontSize: 18, textTransform: 'capitalize' }}>Configurar {configModal.channel} - {configModal.companyName || configModal.tenantId}</h3>
                            <button onClick={() => setConfigModal({ isOpen: false, channel: null, tenantId: null, companyName: null })} style={{ background: 'transparent', border: 'none', color: 'var(--text-secondary)', cursor: 'pointer' }}>
                                <X size={20} />
                            </button>
                        </div>
                        <div style={{ padding: '20px', color: 'var(--text-primary)' }}>
                            {configModal.channel === 'telegram' && <TelegramConnect instanceId={configModal.tenantId} />}
                            {configModal.channel === 'line' && <LineConnect instanceId={configModal.tenantId} />}
                            {configModal.channel === 'kakao' && <KakaoConnect instanceId={configModal.tenantId} />}
                            {configModal.channel === 'qq' && <QQConnect instanceId={configModal.tenantId} />}
                            {configModal.channel === 'telnyx' && <TelnyxConnect instanceId={configModal.tenantId} />}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};

const S = {
    container: { padding: 20, color: 'var(--text-primary)' },
    header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 24 },
    title: { fontSize: 24, margin: 0, fontWeight: 800 },
    subtitle: { color: 'var(--text-secondary)', margin: '4px 0 0 0', fontSize: 14 },
    btnPrimary: { display: 'flex', alignItems: 'center', gap: 8, background: 'var(--accent)', color: '#fff', border: 'none', padding: '8px 16px', borderRadius: 8, fontWeight: 600, cursor: 'pointer' },
    btnSecondary: { display: 'flex', alignItems: 'center', gap: 8, background: 'var(--bg-surface-2)', color: 'var(--text-primary)', border: '1px solid var(--border)', padding: '8px 16px', borderRadius: 8, cursor: 'pointer' },
    summaryGrid: { display: 'flex', gap: 16, marginBottom: 24, flexWrap: 'wrap' },
    summaryCard: { flex: 1, minWidth: 150, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 16 },
    summaryLabel: { fontSize: 11, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' },
    summaryValue: { fontSize: 28, fontWeight: 800, margin: '8px 0 0 0', color: 'var(--text-primary)' },
    filters: { display: 'flex', gap: 8, marginBottom: 16 },
    filterBtn: { border: '1px solid var(--border)', color: 'var(--text-primary)', padding: '6px 16px', borderRadius: 20, cursor: 'pointer', fontSize: 12, transition: '0.2s' },
    tableContainer: { background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 16, overflowX: 'auto' },
    table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
    th: { textAlign: 'left', padding: '16px 20px', borderBottom: '1px solid var(--border)', color: 'var(--text-secondary)', fontWeight: 600, textTransform: 'uppercase', fontSize: 11, letterSpacing: '0.05em' },
    td: { padding: '16px 20px', borderBottom: '1px solid var(--border)', color: 'var(--text-secondary)' },
    tr: { transition: 'background 0.2s' },
    planBadge: { background: 'var(--bg-surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border)', padding: '4px 8px', borderRadius: 6, fontSize: 11, textTransform: 'uppercase', fontWeight: 600 }
};

export default ConnectorManager;
