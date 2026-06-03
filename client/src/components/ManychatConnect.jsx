import React, { useState, useEffect, useCallback } from 'react';
import { getPreferredApiBase } from '../api';

const API_URL = getPreferredApiBase() || import.meta.env.VITE_API_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';
const getHeaders = () => {
  const t = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
  return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) };
};

const ManychatConnect = () => {
  const [connection, setConnection] = useState({ connected: false, pageName: null, pageId: null, updatedAt: null });
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [error, setError] = useState('');

  const loadConnection = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/saas/manychat/oauth/status`, { headers: getHeaders() });
      if (!res.ok) throw new Error('No se pudo leer el estado de ManyChat');
      const data = await res.json();
      setConnection({
        connected: !!data.connected,
        pageName: data.pageName || null,
        pageId: data.pageId || null,
        updatedAt: data.updatedAt || null
      });
    } catch (e) {
      console.warn('[ManychatConnect] Error loading OAuth status:', e.message);
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const status = params.get('manychat');
    const reason = params.get('reason');
    if (status === 'error') {
      setError(`ManyChat rechazó la conexión${reason ? `: ${reason}` : '.'}`);
    }
    loadConnection();
  }, [loadConnection]);

  const handleConnect = async () => {
    setConnecting(true);
    setError('');
    try {
      const res = await fetch(`${API_URL}/api/saas/manychat/oauth/start`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({ returnTo: `${window.location.pathname}${window.location.search}` })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.authorizationUrl) {
        throw new Error(data.error || 'No se pudo iniciar OAuth con ManyChat');
      }
      window.location.href = data.authorizationUrl;
    } catch (e) {
      setConnecting(false);
      setError(e.message);
    }
  };

  const disconnectManychat = async () => {
    setDisconnecting(true);
    setError('');
    try {
      const res = await fetch(`${API_URL}/api/saas/manychat/oauth/disconnect`, {
        method: 'DELETE',
        headers: getHeaders()
      });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'No se pudo desconectar ManyChat');
      }
      setConnection({ connected: false, pageName: null, pageId: null, updatedAt: null });
    } catch (e) {
      setError(e.message);
    } finally {
      setDisconnecting(false);
    }
  };

  const hasToken = connection.connected;

  return (
    <div style={S.container}>
      {/* Header */}
      <div style={S.header}>
        <div style={S.headerLeft}>
          <div style={S.iconBox}>
            <span style={{ fontSize: 22 }}>🤖</span>
          </div>
          <div>
            <h3 style={S.title}>ManyChat Bridge OAuth</h3>
            <p style={S.subtitle}>Conectá Instagram y Facebook directamente iniciando sesión con ManyChat</p>
          </div>
        </div>
        <div style={{...S.statusBadge, ...(hasToken ? S.statusActive : S.statusInactive)}}>
          <span style={{...S.statusDot, background: hasToken ? '#22c55e' : '#ef4444'}} />
          {hasToken ? 'Conectado' : 'Sin conectar'}
        </div>
      </div>

      {/* Main Action Section */}
      <div style={S.section}>
        <div style={S.sectionLabel}>🔐 AUTENTICACIÓN DIRECTA</div>

        {error && (
          <div style={{ ...S.configCode, color: '#fecaca', borderColor: 'rgba(239,68,68,0.25)', marginBottom: 16 }}>
            ⚠️ {error}
          </div>
        )}

        {loading ? (
          <div style={S.loadingPulse}>
            <span style={S.loadingDot} />
            <span style={{ color: 'var(--tm, #8A8880)', fontSize: 13 }}>Verificando conexión...</span>
          </div>
        ) : hasToken ? (
          <div style={S.emptyToken}>
            <div style={{ fontSize: 40, marginBottom: 16 }}>✅</div>
            <p style={{ color: 'var(--tx, #F2F0E8)', fontSize: 16, fontWeight: 600, marginBottom: 8 }}>
              ¡Tu cuenta de ManyChat está conectada!
            </p>
            <p style={{ color: 'var(--tm, #8A8880)', fontSize: 13, marginBottom: 12, maxWidth: 460, margin: '0 auto 12px' }}>
              ALEX IO ya puede asociar esta integración OAuth al tenant correcto y operar con la página conectada.
            </p>
            <div style={{ ...S.configCode, maxWidth: 520, margin: '0 auto 24px', textAlign: 'left' }}>
              Página: {connection.pageName || 'ManyChat Page'}{connection.pageId ? ` · ID ${connection.pageId}` : ''}
            </div>
            <button
              style={{...S.btnOutline, borderColor: 'rgba(239,68,68,0.3)', color: '#ef4444'}}
              onClick={disconnectManychat}
              disabled={disconnecting}
            >
              {disconnecting ? '⏳ Desconectando...' : '🗑️ Desconectar ManyChat'}
            </button>
          </div>
        ) : (
          <div style={S.emptyToken}>
            <p style={{ color: 'var(--tm, #8A8880)', fontSize: 14, marginBottom: 24, maxWidth: 500, margin: '0 auto 24px' }}>
              Al iniciar sesión con ManyChat, ALEX IO generará un estado OAuth seguro, validará el callback en el backend y guardará el token de la cuenta encriptado para tu tenant.
            </p>
            <button style={S.btnGold} onClick={handleConnect} disabled={connecting}>
              {connecting ? '⏳ Redirigiendo...' : '⚡ Iniciar sesión con ManyChat'}
            </button>
          </div>
        )}
      </div>

    </div>
  );
};

// ── Styles ────────────────────────────────────────────────────
const S = {
  container: {
    display: 'flex', flexDirection: 'column', gap: 20,
  },
  header: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    padding: '20px 24px', background: 'rgba(255,255,255,0.02)',
    border: '1px solid rgba(255,255,255,0.06)', borderRadius: 16, flexWrap: 'wrap', gap: 12
  },
  headerLeft: { display: 'flex', alignItems: 'center', gap: 14 },
  iconBox: {
    width: 44, height: 44, borderRadius: 12, display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'rgba(197,160,40,0.08)', border: '1px solid rgba(197,160,40,0.25)'
  },
  title: { fontSize: 18, fontWeight: 800, color: 'var(--tx, #F2F0E8)', margin: 0, fontFamily: "'Playfair Display', serif" },
  subtitle: { fontSize: 12, color: 'var(--tm, #8A8880)', margin: 0 },
  statusBadge: {
    display: 'flex', alignItems: 'center', gap: 6, padding: '5px 12px',
    borderRadius: 100, fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase',
    fontFamily: "'DM Mono', monospace"
  },
  statusActive: { background: 'rgba(34,197,94,0.1)', color: '#22c55e', border: '1px solid rgba(34,197,94,0.2)' },
  statusInactive: { background: 'rgba(239,68,68,0.1)', color: '#ef4444', border: '1px solid rgba(239,68,68,0.2)' },
  statusDot: { width: 6, height: 6, borderRadius: '50%' },
  statsRow: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 },
  statCard: {
    padding: '16px 20px', background: 'rgba(255,255,255,0.02)',
    border: '1px solid rgba(255,255,255,0.06)', borderRadius: 14,
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, textAlign: 'center'
  },
  statValue: { fontSize: 24, fontWeight: 900, color: 'var(--tx, #F2F0E8)', fontFamily: "'Playfair Display', serif" },
  statLabel: { fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--tm, #8A8880)' },
  section: {
    padding: '24px', background: 'rgba(255,255,255,0.02)',
    border: '1px solid rgba(255,255,255,0.06)', borderRadius: 16
  },
  sectionLabel: {
    fontSize: 10, fontWeight: 700, letterSpacing: '0.15em', textTransform: 'uppercase',
    color: '#C5A028', marginBottom: 16, fontFamily: "'DM Mono', monospace"
  },
  tokenBox: { display: 'flex', flexDirection: 'column', gap: 12 },
  tokenDisplay: {
    display: 'flex', alignItems: 'center', gap: 12,
    padding: '12px 16px', background: 'rgba(0,0,0,0.3)', borderRadius: 12,
    border: '1px solid rgba(255,255,255,0.06)'
  },
  tokenCode: {
    flex: 1, fontFamily: "'DM Mono', monospace", fontSize: 13,
    color: '#C5A028', letterSpacing: '0.03em', wordBreak: 'break-all'
  },
  tokenActions: { display: 'flex', gap: 4, flexShrink: 0 },
  iconBtn: {
    width: 32, height: 32, borderRadius: 8, border: '1px solid rgba(255,255,255,0.06)',
    background: 'rgba(255,255,255,0.03)', cursor: 'pointer', display: 'flex',
    alignItems: 'center', justifyContent: 'center', fontSize: 14, transition: 'all .2s'
  },
  tokenMeta: {
    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
    flexWrap: 'wrap', gap: 8
  },
  emptyToken: { textAlign: 'center', padding: '20px 0' },
  btnGold: {
    padding: '12px 24px', background: '#C5A028', border: 'none', borderRadius: 100,
    color: '#08080D', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em',
    textTransform: 'uppercase', cursor: 'pointer', transition: 'all .3s',
    boxShadow: '0 4px 20px rgba(197,160,40,0.35)', fontFamily: "'Instrument Sans', sans-serif"
  },
  btnOutline: {
    padding: '6px 14px', background: 'transparent',
    border: '1px solid rgba(255,255,255,0.1)', borderRadius: 100,
    color: 'var(--tm, #8A8880)', fontSize: 11, fontWeight: 600,
    cursor: 'pointer', transition: 'all .2s'
  },
  stepCard: {
    padding: '16px 20px', background: 'rgba(0,0,0,0.15)',
    border: '1px solid rgba(255,255,255,0.04)', borderRadius: 12,
    marginBottom: 8, cursor: 'pointer', transition: 'all .2s'
  },
  stepHeader: { display: 'flex', alignItems: 'flex-start', gap: 14 },
  stepNum: {
    width: 32, height: 32, borderRadius: 10, display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'rgba(197,160,40,0.08)', border: '1px solid rgba(197,160,40,0.25)',
    fontFamily: "'DM Mono', monospace", fontSize: 12, fontWeight: 500, color: '#C5A028', flexShrink: 0
  },
  stepTitle: { fontSize: 14, fontWeight: 700, color: 'var(--tx, #F2F0E8)', marginBottom: 4 },
  stepDesc: { fontSize: 12, color: 'var(--tm, #8A8880)', lineHeight: 1.5 },
  stepExpanded: {
    marginTop: 16, paddingTop: 16, borderTop: '1px solid rgba(255,255,255,0.06)',
    display: 'flex', flexDirection: 'column', gap: 12
  },
  configItem: { display: 'flex', flexDirection: 'column', gap: 4 },
  configLabel: {
    fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase',
    color: '#C5A028', fontFamily: "'DM Mono', monospace"
  },
  configRow: { display: 'flex', alignItems: 'flex-start', gap: 8 },
  configCode: {
    flex: 1, fontFamily: "'DM Mono', monospace", fontSize: 12, color: 'var(--tm, #8A8880)',
    background: 'rgba(0,0,0,0.3)', padding: '8px 12px', borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.04)', wordBreak: 'break-all'
  },
  miniCopy: {
    width: 28, height: 28, borderRadius: 6, border: '1px solid rgba(255,255,255,0.06)',
    background: 'rgba(255,255,255,0.03)', cursor: 'pointer', display: 'flex',
    alignItems: 'center', justifyContent: 'center', fontSize: 12, flexShrink: 0
  },
  loadingPulse: {
    display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'center', padding: 40
  },
  loadingDot: {
    width: 8, height: 8, borderRadius: '50%', background: '#C5A028',
    animation: 'pulse 1.5s ease-in-out infinite'
  }
};

export default ManychatConnect;
