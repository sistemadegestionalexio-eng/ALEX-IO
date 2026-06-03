import React, { useState, useEffect, useCallback } from 'react';
import { getPreferredApiBase } from '../api';

const API_URL = getPreferredApiBase() || import.meta.env.VITE_API_URL || 'https://whatsapp-fullstack-ylsx.onrender.com';
const getHeaders = () => {
  const t = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
  return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) };
};

const ManychatConnect = () => {
  const [activeMode, setActiveMode] = useState('token'); // 'token' o 'oauth'
  const [tokenInfo, setTokenInfo] = useState({ hasToken: false, token: null });
  const [oauthInfo, setOauthInfo] = useState({ connected: false, pageName: null, pageId: null });
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [error, setError] = useState('');

  const loadData = useCallback(async () => {
    try {
      // Cargar Token de Webhook (Opción A)
      const tokenRes = await fetch(`${API_URL}/api/saas/manychat/token`, { headers: getHeaders() });
      if (tokenRes.ok) {
        const tokenData = await tokenRes.json();
        setTokenInfo({ hasToken: tokenData.hasToken, token: tokenData.token });
      }

      // Cargar OAuth (Opción B)
      const oauthRes = await fetch(`${API_URL}/api/saas/manychat/oauth/status`, { headers: getHeaders() });
      if (oauthRes.ok) {
        const oauthData = await oauthRes.json();
        setOauthInfo({ connected: oauthData.connected, pageName: oauthData.pageName, pageId: oauthData.pageId });
      }
    } catch (e) {
      console.warn('Error fetching manychat info', e);
      setError('No se pudo cargar la configuración de ManyChat.');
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
      setActiveMode('oauth');
    }
    loadData();
  }, [loadData]);

  // --- MÉTODOS PARA OPCIÓN A (TOKEN) ---
  const generateToken = async () => {
    setActionLoading(true); setError('');
    try {
      const res = await fetch(`${API_URL}/api/saas/manychat/token/generate`, { method: 'POST', headers: getHeaders() });
      if (!res.ok) throw new Error('Error al generar token');
      const data = await res.json();
      setTokenInfo({ hasToken: true, token: data.token });
    } catch (e) { setError(e.message); } finally { setActionLoading(false); }
  };

  const revokeToken = async () => {
    if (!window.confirm('¿Seguro que quieres revocar el token? ManyChat dejará de funcionar.')) return;
    setActionLoading(true); setError('');
    try {
      const res = await fetch(`${API_URL}/api/saas/manychat/token/revoke`, { method: 'DELETE', headers: getHeaders() });
      if (!res.ok) throw new Error('Error al revocar token');
      setTokenInfo({ hasToken: false, token: null });
    } catch (e) { setError(e.message); } finally { setActionLoading(false); }
  };

  const copyText = (text) => {
    navigator.clipboard.writeText(text);
    alert('¡Copiado al portapapeles!');
  };

  // --- MÉTODOS PARA OPCIÓN B (OAUTH) ---
  const handleOAuthConnect = async () => {
    setActionLoading(true); setError('');
    try {
      const res = await fetch(`${API_URL}/api/saas/manychat/oauth/start`, {
        method: 'POST', headers: getHeaders(), body: JSON.stringify({ returnTo: `${window.location.pathname}${window.location.search}` })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.authorizationUrl) throw new Error(data.error || 'No se pudo iniciar OAuth');
      window.location.href = data.authorizationUrl;
    } catch (e) { setActionLoading(false); setError(e.message); }
  };

  const handleOAuthDisconnect = async () => {
    setActionLoading(true); setError('');
    try {
      const res = await fetch(`${API_URL}/api/saas/manychat/oauth/disconnect`, { method: 'DELETE', headers: getHeaders() });
      if (!res.ok) throw new Error('No se pudo desconectar');
      setOauthInfo({ connected: false, pageName: null, pageId: null });
    } catch (e) { setError(e.message); } finally { setActionLoading(false); }
  };

  if (loading) {
    return (
      <div style={S.loadingPulse}>
        <span style={S.loadingDot} />
        <span style={{ color: 'var(--tm, #8A8880)', fontSize: 13 }}>Verificando conexión...</span>
      </div>
    );
  }

  const webhookUrl = `${API_URL}/api/manychat/respond`;

  return (
    <div style={S.container}>
      {/* Header */}
      <div style={S.header}>
        <div style={S.headerLeft}>
          <div style={S.iconBox}><span style={{ fontSize: 22 }}>🤖</span></div>
          <div>
            <h3 style={S.title}>Integración con ManyChat</h3>
            <p style={S.subtitle}>Conectá ALEX IO usando Webhooks o instalando la App</p>
          </div>
        </div>
        <div style={{...S.statusBadge, ...(tokenInfo.hasToken || oauthInfo.connected ? S.statusActive : S.statusInactive)}}>
          <span style={{...S.statusDot, background: tokenInfo.hasToken || oauthInfo.connected ? '#22c55e' : '#ef4444'}} />
          {tokenInfo.hasToken || oauthInfo.connected ? 'Conectado' : 'Sin conectar'}
        </div>
      </div>

      {error && (
        <div style={{ ...S.configCode, color: '#fecaca', borderColor: 'rgba(239,68,68,0.25)', padding: 12 }}>
          ⚠️ {error}
        </div>
      )}

      {/* Tabs */}
      <div style={S.tabsContainer}>
        <button style={activeMode === 'token' ? S.tabActive : S.tabInactive} onClick={() => setActiveMode('token')}>
          Opción A: Webhook Directo (Recomendado)
        </button>
        <button style={activeMode === 'oauth' ? S.tabActive : S.tabInactive} onClick={() => setActiveMode('oauth')}>
          Opción B: ManyChat App (BETA)
        </button>
      </div>

      {/* Opción A: TOKEN */}
      {activeMode === 'token' && (
        <div style={S.section}>
          <div style={S.sectionLabel}>🔗 CONEXIÓN POR WEBHOOK</div>
          <p style={{ color: 'var(--tm, #8A8880)', fontSize: 13, marginBottom: 20 }}>
            La forma más rápida y estable. Solo necesitas generar un token aquí y pegarlo en tu configuración de ManyChat junto con la URL del Webhook.
          </p>

          {!tokenInfo.hasToken ? (
            <div style={S.emptyToken}>
              <button style={S.btnGold} onClick={generateToken} disabled={actionLoading}>
                {actionLoading ? '⏳ Generando...' : '⚡ Generar Token de Webhook'}
              </button>
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={S.configItem}>
                <span style={S.configLabel}>1. URL del Webhook (Pegar en ManyChat)</span>
                <div style={S.configRow}>
                  <div style={S.configCode}>{webhookUrl}</div>
                  <button style={S.miniCopy} onClick={() => copyText(webhookUrl)}>📋</button>
                </div>
              </div>

              <div style={S.configItem}>
                <span style={S.configLabel}>2. Tu Token Secreto (Authorization: Bearer)</span>
                <div style={S.configRow}>
                  <div style={S.configCode}>{tokenInfo.token}</div>
                  <button style={S.miniCopy} onClick={() => copyText(tokenInfo.token)}>📋</button>
                </div>
              </div>

              <div style={S.configItem}>
                <span style={S.configLabel}>3. Campos del Body JSON (En la acción de ManyChat)</span>
                <div style={{ ...S.configCode, fontSize: 11, color: 'var(--tm, #8A8880)', lineHeight: 1.7 }}>
                  {`{`}<br/>
                  &nbsp;&nbsp;{`"subscriber_id": "{{subscriber_id}}",`}<br/>
                  &nbsp;&nbsp;{`"first_name": "{{first_name}}",`}<br/>
                  &nbsp;&nbsp;{`"last_name": "{{last_name}}",`}<br/>
                  &nbsp;&nbsp;{`"last_input": "{{last_input_text}}",`}<br/>
                  &nbsp;&nbsp;{`"channel": "instagram"`}<br/>
                  {`}`}
                </div>
              </div>

              <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                <button style={{...S.btnOutline}} onClick={revokeToken} disabled={actionLoading}>
                  {actionLoading ? '⏳ Revocando...' : '🗑️ Revocar Token'}
                </button>
                <button style={{...S.btnOutline, borderColor: 'rgba(197,160,40,0.3)', color: '#C5A028'}} onClick={generateToken} disabled={actionLoading}>
                  🔄 Regenerar Token
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Opción B: OAUTH */}
      {activeMode === 'oauth' && (
        <div style={S.section}>
          <div style={S.sectionLabel}>🔐 INSTALAR MANYCHAT APP (EXPERIMENTAL)</div>
          <p style={{ color: 'var(--tm, #8A8880)', fontSize: 13, marginBottom: 20 }}>
            Esta opción requiere que instales nuestra aplicación desde el Developer Portal de ManyChat. ALEX IO generará un estado OAuth seguro para conectar tu cuenta.
          </p>

          {oauthInfo.connected ? (
            <div style={S.emptyToken}>
              <div style={{ fontSize: 40, marginBottom: 16 }}>✅</div>
              <p style={{ color: 'var(--tx, #F2F0E8)', fontSize: 16, fontWeight: 600, marginBottom: 8 }}>
                ¡App de ManyChat conectada!
              </p>
              <div style={{ ...S.configCode, maxWidth: 520, margin: '0 auto 24px', textAlign: 'left' }}>
                Página: {oauthInfo.pageName || 'ManyChat Page'}{oauthInfo.pageId ? ` · ID ${oauthInfo.pageId}` : ''}
              </div>
              <button style={{...S.btnOutline, borderColor: 'rgba(239,68,68,0.3)', color: '#ef4444'}} onClick={handleOAuthDisconnect} disabled={actionLoading}>
                {actionLoading ? '⏳ Desconectando...' : '🗑️ Desconectar App'}
              </button>
            </div>
          ) : (
            <div style={S.emptyToken}>
              <button style={S.btnGold} onClick={handleOAuthConnect} disabled={actionLoading}>
                {actionLoading ? '⏳ Redirigiendo...' : '⚡ Instalar ManyChat App'}
              </button>
            </div>
          )}
        </div>
      )}

    </div>
  );
};

// --- STYLES ---
const S = {
  container: { display: 'flex', flexDirection: 'column', gap: 20 },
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
  tabsContainer: { display: 'flex', gap: 8, padding: '4px', background: 'rgba(0,0,0,0.2)', borderRadius: 12, width: 'fit-content' },
  tabActive: {
    padding: '8px 16px', background: 'rgba(255,255,255,0.1)', border: '1px solid rgba(255,255,255,0.1)',
    borderRadius: 8, color: '#fff', fontSize: 12, fontWeight: 600, cursor: 'pointer', transition: 'all .2s'
  },
  tabInactive: {
    padding: '8px 16px', background: 'transparent', border: '1px solid transparent',
    borderRadius: 8, color: 'var(--tm, #8A8880)', fontSize: 12, fontWeight: 500, cursor: 'pointer', transition: 'all .2s'
  },
  section: {
    padding: '24px', background: 'rgba(255,255,255,0.02)',
    border: '1px solid rgba(255,255,255,0.06)', borderRadius: 16
  },
  sectionLabel: {
    fontSize: 10, fontWeight: 700, letterSpacing: '0.15em', textTransform: 'uppercase',
    color: '#C5A028', marginBottom: 16, fontFamily: "'DM Mono', monospace"
  },
  configItem: { display: 'flex', flexDirection: 'column', gap: 6 },
  configLabel: {
    fontSize: 11, fontWeight: 700, textTransform: 'uppercase', color: 'var(--tx, #F2F0E8)'
  },
  configRow: { display: 'flex', alignItems: 'stretch', gap: 8 },
  configCode: {
    flex: 1, fontFamily: "'DM Mono', monospace", fontSize: 13, color: '#C5A028',
    background: 'rgba(0,0,0,0.3)', padding: '10px 14px', borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.06)', wordBreak: 'break-all'
  },
  miniCopy: {
    width: 40, borderRadius: 8, border: '1px solid rgba(255,255,255,0.06)',
    background: 'rgba(255,255,255,0.03)', cursor: 'pointer', display: 'flex',
    alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0, transition: 'all .2s'
  },
  emptyToken: { textAlign: 'center', padding: '20px 0' },
  btnGold: {
    padding: '12px 24px', background: '#C5A028', border: 'none', borderRadius: 100,
    color: '#08080D', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em',
    textTransform: 'uppercase', cursor: 'pointer', transition: 'all .3s',
    boxShadow: '0 4px 20px rgba(197,160,40,0.35)', fontFamily: "'Instrument Sans', sans-serif"
  },
  btnOutline: {
    padding: '8px 16px', background: 'transparent', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 100,
    color: 'var(--tm, #8A8880)', fontSize: 11, fontWeight: 600, cursor: 'pointer', transition: 'all .2s'
  },
  loadingPulse: { display: 'flex', alignItems: 'center', gap: 12, justifyContent: 'center', padding: 40 },
  loadingDot: {
    width: 8, height: 8, borderRadius: '50%', background: '#C5A028', animation: 'pulse 1.5s ease-in-out infinite'
  }
};

export default ManychatConnect;
