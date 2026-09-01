import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Bell, Check } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

const POLL_MS = 45000;

// Cada segundo de vida de una notificación importa poco -- alcanza con un
// texto relativo grosero (minutos/horas/días), sin traer una librería
// nueva solo para esto.
function timeAgo(iso) {
    const diffMs = Date.now() - new Date(iso).getTime();
    const min = Math.floor(diffMs / 60000);
    if (min < 1) return 'ahora';
    if (min < 60) return `hace ${min} min`;
    const hs = Math.floor(min / 60);
    if (hs < 24) return `hace ${hs}h`;
    return `hace ${Math.floor(hs / 24)}d`;
}

// 1 sep 2026 -- campana de notificaciones del dashboard (pedido del dueño
// tras revisar el hueco de aprobación del aprendizaje continuo). Genérica:
// hoy tiene 3 productores reales (patrón aprendido, resumen de
// seguimiento, campaña finalizada) -- ver server/services/notificationService.js.
// `onNavigate(tab, instanceId)` la pasa SaasDashboard para que un click
// pueda cambiar de pestaña (y de bot, si aplica) sin usar routing real --
// esta app maneja la pestaña activa como estado de React, no como URL.
export default function NotificationBell({ onNavigate }) {
    const [open, setOpen] = useState(false);
    const [notifications, setNotifications] = useState([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const containerRef = useRef(null);

    const load = useCallback(async () => {
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/notifications', { headers: getAuthHeaders() });
            if (response.ok) {
                setNotifications(data.notifications || []);
                setUnreadCount(data.unreadCount || 0);
            }
        } catch (e) {
            console.error('[NotificationBell] Error cargando notificaciones', e);
        }
    }, []);

    useEffect(() => {
        load();
        const interval = setInterval(load, POLL_MS);
        return () => clearInterval(interval);
    }, [load]);

    useEffect(() => {
        const onClickOutside = (e) => {
            if (open && containerRef.current && !containerRef.current.contains(e.target)) setOpen(false);
        };
        document.addEventListener('mousedown', onClickOutside);
        return () => document.removeEventListener('mousedown', onClickOutside);
    }, [open]);

    const markRead = async (id) => {
        setNotifications(prev => prev.map(n => (n.id === id ? { ...n, read_at: new Date().toISOString() } : n)));
        setUnreadCount(prev => Math.max(0, prev - 1));
        try {
            await fetchJsonWithApiFallback(`/api/saas/notifications/${id}/read`, { method: 'POST', headers: getAuthHeaders() });
        } catch (e) {
            console.error('[NotificationBell] Error marcando como leída', e);
        }
    };

    const markAllRead = async () => {
        setNotifications(prev => prev.map(n => ({ ...n, read_at: n.read_at || new Date().toISOString() })));
        setUnreadCount(0);
        try {
            await fetchJsonWithApiFallback('/api/saas/notifications/read-all', { method: 'POST', headers: getAuthHeaders() });
        } catch (e) {
            console.error('[NotificationBell] Error marcando todas como leídas', e);
        }
    };

    const handleClick = (n) => {
        if (!n.read_at) markRead(n.id);
        if (n.link && onNavigate) {
            const [tab, instanceId] = n.link.split(':');
            onNavigate(tab, instanceId);
            setOpen(false);
        }
    };

    return (
        <div ref={containerRef} style={{ position: 'relative' }}>
            <button
                onClick={() => setOpen(prev => !prev)}
                title="Notificaciones"
                style={{
                    position: 'relative',
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                    width: 36, height: 36, borderRadius: 'var(--radius-md)',
                    background: 'var(--bg-surface)', border: '1px solid var(--border)',
                    color: 'var(--sidebar-text)', cursor: 'pointer'
                }}
            >
                <Bell size={16} />
                {unreadCount > 0 && (
                    <span style={{
                        position: 'absolute', top: -4, right: -4,
                        minWidth: 16, height: 16, padding: '0 3px',
                        borderRadius: 8, background: 'var(--danger, #ef4444)',
                        color: '#fff', fontSize: 10, fontWeight: 700,
                        display: 'flex', alignItems: 'center', justifyContent: 'center'
                    }}>
                        {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                )}
            </button>

            {open && (
                <div style={{
                    position: 'absolute', top: 44, right: 0, width: 340, maxHeight: 420,
                    overflowY: 'auto', background: 'var(--bg-elevated, var(--bg-surface))',
                    border: '1px solid var(--border)', borderRadius: 'var(--radius-md)',
                    boxShadow: '0 12px 32px rgba(0,0,0,0.25)', zIndex: 50
                }}>
                    <div style={{
                        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                        padding: '10px 14px', borderBottom: '1px solid var(--border)'
                    }}>
                        <strong style={{ fontSize: 12 }}>Notificaciones</strong>
                        {unreadCount > 0 && (
                            <button
                                onClick={markAllRead}
                                style={{ display: 'flex', alignItems: 'center', gap: 4, fontSize: 11, color: 'var(--accent)', background: 'none', border: 'none', cursor: 'pointer' }}
                            >
                                <Check size={12} /> Marcar todas
                            </button>
                        )}
                    </div>

                    {notifications.length === 0 ? (
                        <p style={{ padding: 24, textAlign: 'center', fontSize: 12, color: 'var(--text-muted, #888)' }}>
                            Sin notificaciones todavía.
                        </p>
                    ) : (
                        notifications.map(n => (
                            <div
                                key={n.id}
                                onClick={() => handleClick(n)}
                                style={{
                                    padding: '10px 14px', borderBottom: '1px solid var(--border)',
                                    cursor: 'pointer', background: n.read_at ? 'transparent' : 'rgba(249,115,22,0.06)'
                                }}
                            >
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                                    <span style={{ fontSize: 12, fontWeight: 700 }}>{n.title}</span>
                                    <span style={{ fontSize: 10, color: 'var(--text-muted, #888)', whiteSpace: 'nowrap' }}>{timeAgo(n.created_at)}</span>
                                </div>
                                <p style={{ fontSize: 11.5, color: 'var(--text-muted, #888)', margin: '4px 0 0', lineHeight: 1.4 }}>{n.message}</p>
                            </div>
                        ))
                    )}
                </div>
            )}
        </div>
    );
}
