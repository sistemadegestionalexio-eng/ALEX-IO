import React, { useState, useEffect } from 'react';
import { Settings, MessageCircle, AlertCircle, Clock, ChevronRight } from 'lucide-react';
import api from '../../api';

// Reusa los componentes de conexión existentes si se seleccionan
import ChannelHub from '../ChannelHub';

const MyConnectors = ({ instanceId, initialCompanyName }) => {
    const [connectors, setConnectors] = useState([]);
    const [loading, setLoading] = useState(true);
    const [viewMode, setViewMode] = useState('grid'); // 'grid' o 'hub' (configuración)

    useEffect(() => {
        const fetchConnectors = async () => {
            try {
                const res = await api.get('/api/saas/my-connectors');
                if (res.data?.connectors) {
                    setConnectors(res.data.connectors);
                }
            } catch (err) {
                console.error("Error fetching my connectors:", err);
            } finally {
                setLoading(false);
            }
        };
        fetchConnectors();
    }, []);

    const getStatusColor = (status) => {
        switch(status) {
            case 'connected': return '#22C55E';
            case 'error': return '#EF4444';
            case 'pending': return '#F59E0B';
            case 'coming_soon': return '#6B7280';
            default: return 'rgba(255,255,255,0.1)';
        }
    };

    const getStatusLabel = (status) => {
        switch(status) {
            case 'connected': return 'Conectado';
            case 'error': return 'Error';
            case 'pending': return 'Pendiente';
            case 'coming_soon': return 'Próximamente';
            default: return 'No configurado';
        }
    };

    if (viewMode === 'hub') {
        return (
            <div>
                <div style={{ marginBottom: 20 }}>
                    <button 
                        onClick={() => setViewMode('grid')}
                        style={S.backBtn}
                    >
                        <ChevronRight size={14} style={{ transform: 'rotate(180deg)' }} />
                        Volver a Mis Conectores
                    </button>
                </div>
                {/* Utilizamos el ChannelHub existente para la configuración */}
                <ChannelHub instanceId={instanceId} initialCompanyName={initialCompanyName} />
            </div>
        );
    }

    if (loading) {
        return <div style={{ color: '#888', padding: 40, textAlign: 'center' }}>Cargando conectores...</div>;
    }

    return (
        <div style={S.container}>
            <div style={S.header}>
                <div>
                    <h2 style={S.title}>Mis Conectores</h2>
                    <p style={S.subtitle}>Estado en tiempo real de tus canales de comunicación integrados.</p>
                </div>
                <button 
                    onClick={() => setViewMode('hub')}
                    style={S.btnPrimary}
                >
                    <Settings size={16} /> Configurar Nuevos Canales
                </button>
            </div>

            <div style={S.grid}>
                {connectors.map(c => {
                    const isConnected = c.status === 'connected';
                    const isError = c.status === 'error';
                    const isComingSoon = c.status === 'coming_soon';
                    const isDisabled = c.status === 'disabled';
                    const isPremium = ['telegram', 'line', 'kakao', 'qq', 'telnyx'].includes(c.id);
                    const color = isDisabled ? '#6B7280' : getStatusColor(c.status);

                    return (
                        <div key={c.id} style={{...S.card, opacity: isComingSoon || isDisabled ? 0.6 : 1}}>
                            <div style={S.cardHeader}>
                                <div style={S.iconBox}>
                                    <span style={{ fontSize: isDisabled ? 20 : 24 }}>{isDisabled ? '🔒' : c.icon}</span>
                                </div>
                                <div style={{...S.badge, background: isConnected ? 'rgba(34,197,94,0.1)' : isError ? 'rgba(239,68,68,0.1)' : 'rgba(255,255,255,0.05)', color: color, border: `1px solid ${color}`}}>
                                    {isDisabled ? 'Bloqueado' : getStatusLabel(c.status)}
                                </div>
                            </div>
                            
                            <h3 style={S.cardTitle}>{c.name}</h3>
                            {c.bot_name && <p style={S.botName}>{c.bot_name}</p>}

                            <div style={S.statsArea}>
                                {isConnected ? (
                                    <>
                                        <div style={S.statRow}>
                                            <MessageCircle size={14} color="#8A8880" />
                                            <span style={S.statText}>Mensajes hoy: <strong style={{ color: '#fff' }}>{c.messages_today}</strong></span>
                                        </div>
                                        <div style={S.statRow}>
                                            <Clock size={14} color="#8A8880" />
                                            <span style={S.statText}>Actividad: <strong style={{ color: '#fff' }}>{c.last_activity ? new Date(c.last_activity).toLocaleTimeString() : 'N/A'}</strong></span>
                                        </div>
                                    </>
                                ) : isError ? (
                                    <div style={{...S.statRow, color: '#EF4444'}}>
                                        <AlertCircle size={14} />
                                        <span style={{...S.statText, color: '#EF4444'}}>{c.error || 'Error de conexión'}</span>
                                    </div>
                                ) : (
                                    <p style={{ fontSize: 12, color: '#8A8880', margin: '10px 0' }}>
                                        {isComingSoon ? 'En desarrollo activo.' : 
                                         isDisabled ? 'Disponible según tu plan o contactá a soporte para activación.' : 
                                         isPremium ? 'Canal activado. Gestionado por el administrador.' :
                                         'Canal inactivo. Configúralo para empezar a recibir mensajes.'}
                                    </p>
                                )}
                            </div>

                            {!isComingSoon && !isDisabled && (!isPremium || isConnected) && (
                                <button 
                                    onClick={() => setViewMode('hub')} 
                                    style={{...S.configBtn, border: isConnected ? '1px solid rgba(255,255,255,0.1)' : `1px solid ${color}`, color: isConnected ? '#fff' : color}}
                                >
                                    {isConnected ? 'Gestionar' : 'Configurar'} <ChevronRight size={14} />
                                </button>
                            )}
                        </div>
                    );
                })}
            </div>
        </div>
    );
};

const S = {
    container: { padding: '20px 0', color: 'var(--text-primary)' },
    header: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 30, flexWrap: 'wrap', gap: 16 },
    title: { fontSize: 24, margin: 0, fontWeight: 800, fontFamily: "'Playfair Display', serif" },
    subtitle: { color: 'var(--text-secondary)', margin: '4px 0 0 0', fontSize: 14 },
    btnPrimary: { display: 'flex', alignItems: 'center', gap: 8, background: 'var(--accent)', color: '#fff', border: 'none', padding: '10px 20px', borderRadius: 8, fontWeight: 700, cursor: 'pointer', fontSize: 13 },
    grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 20 },
    card: { background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 24, display: 'flex', flexDirection: 'column' },
    cardHeader: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 },
    iconBox: { width: 50, height: 50, borderRadius: 12, background: 'var(--bg-surface-2)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center' },
    badge: { fontSize: 10, padding: '4px 10px', borderRadius: 20, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em' },
    cardTitle: { margin: '0 0 4px 0', fontSize: 18, fontWeight: 700, color: 'var(--text-primary)' },
    botName: { margin: 0, fontSize: 12, color: 'var(--accent)', fontWeight: 600 },
    statsArea: { marginTop: 16, marginBottom: 20, flex: 1 },
    statRow: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 },
    statText: { fontSize: 12, color: 'var(--text-secondary)' },
    configBtn: { width: '100%', padding: '10px 0', background: 'transparent', borderRadius: 8, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, fontSize: 12, fontWeight: 600, cursor: 'pointer', marginTop: 'auto', transition: 'all 0.2s' },
    backBtn: { display: 'inline-flex', alignItems: 'center', gap: 6, background: 'var(--bg-surface-2)', border: '1px solid var(--border)', borderRadius: 12, padding: '8px 16px', color: 'var(--text-secondary)', fontSize: 12, fontWeight: 600, cursor: 'pointer', transition: 'all .2s' }
};

export default MyConnectors;
