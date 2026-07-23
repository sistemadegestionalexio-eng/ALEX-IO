import React, { useState, useEffect, useCallback } from 'react';
import { getPreferredApiBase } from '../api';

const API_URL = getPreferredApiBase() || import.meta.env.VITE_API_URL || '';
const getHeaders = () => {
  const t = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
  return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) };
};

const TikTokConnect = () => {
  const [appId, setAppId] = useState('');
  const [appSecret, setAppSecret] = useState('');
  const [sellerId, setSellerId] = useState('');
  const [saving, setSaving] = useState(false);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState(null);
  const [copied, setCopied] = useState(null);

  // Check existing connection on mount
  useEffect(() => {
    (async () => {
      try {
        const res = await fetch(`${API_URL}/api/saas/channel-credentials/tiktok`, { headers: getHeaders() });
        if (res.ok) {
          const data = await res.json();
          if (data?.connected) {
            setConnected(true);
            if (data.credentials?.tiktokAppId) setAppId(data.credentials.tiktokAppId);
            if (data.credentials?.tiktokSellerId) setSellerId(data.credentials.tiktokSellerId);
          }
        }
      } catch (e) { /* ignore */ }
    })();
  }, []);

  const handleSave = async () => {
    if (!appId.trim() || !appSecret.trim() || !sellerId.trim()) {
      setError('Los tres campos son requeridos.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/api/saas/channel-credentials`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
          provider: 'tiktok',
          credentials: {
            tiktokAppId: appId.trim(),
            tiktokAppSecret: appSecret.trim(),
            tiktokSellerId: sellerId.trim()
          }
        })
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Error al guardar credenciales');
      }
      setConnected(true);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    if (!window.confirm('¿Seguro que querés desconectar TikTok? El bot dejará de responder mensajes de TikTok.')) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/api/saas/channel-credentials/tiktok`, {
        method: 'DELETE',
        headers: getHeaders()
      });
      if (!res.ok) throw new Error('Error al desconectar');
      setConnected(false);
      setAppId('');
      setAppSecret('');
      setSellerId('');
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const copyText = (text, key) => {
    navigator.clipboard.writeText(text);
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  };

  const webhookUrl = `${API_URL}/api/webhooks/tiktok`;

  return (
    <div style={S.container}>
      {/* Header */}
      <div style={S.header}>
        <div style={S.headerLeft}>
          <div style={{ ...S.iconBox, background: 'rgba(255,0,80,0.08)', borderColor: 'rgba(255,0,80,0.25)' }}>
            <span style={{ fontSize: 22 }}>🎵</span>
          </div>
          <div>
            <h3 style={S.title}>TikTok Business</h3>
            <p style={S.subtitle}>Automatización de soporte en TikTok Shop y mensajes directos</p>
          </div>
        </div>
        <div style={{ ...S.statusBadge, ...(connected ? S.statusActive : S.statusInactive) }}>
          <span style={{ ...S.statusDot, background: connected ? '#22c55e' : '#f59e0b' }} />
          {connected ? 'Conectado' : 'Sin configurar'}
        </div>
      </div>

      {error && (
        <div style={S.error}>⚠️ {error}</div>
      )}

      {/* Credentials */}
      <div style={S.section}>
        <div style={S.sectionLabel}>🔑 CREDENCIALES DE TIKTOK DEVELOPER</div>

        {connected ? (
          <div style={{ textAlign: 'center', padding: '20px 0' }}>
            <div style={{ fontSize: 40, marginBottom: 16 }}>✅</div>
            <p style={{ color: 'var(--tx, #F2F0E8)', fontSize: 16, fontWeight: 600, marginBottom: 8 }}>
              ¡TikTok Business conectado!
            </p>
            <p style={{ color: 'var(--tm, #8A8880)', fontSize: 12, marginBottom: 24 }}>
              Tu bot responderá automáticamente a los mensajes de TikTok.
            </p>
            <button style={{ ...S.btnOutline, borderColor: 'rgba(239,68,68,0.3)', color: '#ef4444' }} onClick={handleDisconnect} disabled={saving}>
              {saving ? '⏳ Desconectando...' : '🗑️ Desconectar TikTok'}
            </button>
          </div>
        ) : (
          <>
            <p style={{ color: 'var(--tm, #8A8880)', fontSize: 13, marginBottom: 20 }}>
              Para conectar TikTok necesitás una cuenta de <a href="https://developers.tiktok.com/" target="_blank" rel="noopener noreferrer" style={{ color: '#FF0050', textDecoration: 'none' }}>TikTok for Developers</a>. Creá una App y copiá el App ID y App Secret.
            </p>

            <div style={S.fieldGroup}>
              <label style={S.label}>App ID</label>
              <input
                style={S.input}
                type="text"
                placeholder="Tu TikTok App ID"
                value={appId}
                onChange={(e) => setAppId(e.target.value)}
              />
            </div>

            <div style={S.fieldGroup}>
              <label style={S.label}>App Secret</label>
              <input
                style={S.input}
                type="password"
                placeholder="Tu TikTok App Secret"
                value={appSecret}
                onChange={(e) => setAppSecret(e.target.value)}
              />
            </div>

            <div style={S.fieldGroup}>
              <label style={S.label}>Seller ID</label>
              <input
                style={S.input}
                type="text"
                placeholder="Tu Seller ID de TikTok Shop"
                value={sellerId}
                onChange={(e) => setSellerId(e.target.value)}
              />
              <span style={{ fontSize: 11, color: 'var(--tm, #8A8880)' }}>
                Identifica tu tienda: es lo que le dice a ALEX IO que un mensaje entrante es tuyo.
              </span>
            </div>

            <button style={S.btnPink} onClick={handleSave} disabled={saving}>
              {saving ? '⏳ Guardando...' : '⚡ Conectar TikTok'}
            </button>
          </>
        )}
      </div>

      {/* Webhook Info — always visible */}
      <div style={S.section}>
        <div style={S.sectionLabel}>📡 WEBHOOK URL (CONFIGURAR EN TIKTOK DEVELOPER PORTAL)</div>
        <p style={{ color: 'var(--tm, #8A8880)', fontSize: 12, marginBottom: 16 }}>
          Copiá esta URL y configurala en tu <strong style={{ color: '#F2F0E8' }}>TikTok Developer Portal → Webhooks → Message events</strong>.
        </p>

        <div style={S.configItem}>
          <span style={S.label}>Webhook URL</span>
          <div style={S.configRow}>
            <div style={S.codeBox}><code style={S.codeText}>{webhookUrl}</code></div>
            <button style={S.miniCopy} onClick={() => copyText(webhookUrl, 'webhook')}>
              {copied === 'webhook' ? '✅' : '📋'}
            </button>
          </div>
        </div>

        <div style={{ ...S.stepBox, marginTop: 16 }}>
          <div style={{ ...S.sectionLabel, color: 'var(--tm, #8A8880)', marginBottom: 12 }}>📋 PASOS EN TIKTOK DEVELOPER PORTAL</div>
          <ol style={{ color: 'var(--tm, #8A8880)', fontSize: 12, lineHeight: 2, margin: 0, paddingLeft: 20 }}>
            <li>Andá a <strong style={{ color: '#F2F0E8' }}>developers.tiktok.com</strong> → Tu App</li>
            <li>En <strong style={{ color: '#F2F0E8' }}>Develop → Webhooks</strong>, pegá la URL de arriba</li>
            <li>Seleccioná los eventos: <strong style={{ color: '#FF0050' }}>Message events</strong></li>
            <li>Guardá y verificá el webhook</li>
            <li>Volvé acá y pegá tu App ID y App Secret</li>
          </ol>
        </div>
      </div>
    </div>
  );
};

// ── Styles ────────────────────────────────────────────────────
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
    border: '1px solid'
  },
  title: { fontSize: 18, fontWeight: 800, color: 'var(--tx, #F2F0E8)', margin: 0, fontFamily: "'Playfair Display', serif" },
  subtitle: { fontSize: 12, color: 'var(--tm, #8A8880)', margin: 0 },
  statusBadge: {
    display: 'flex', alignItems: 'center', gap: 6, padding: '5px 12px',
    borderRadius: 100, fontSize: 11, fontWeight: 700, letterSpacing: '0.05em', textTransform: 'uppercase',
    fontFamily: "'DM Mono', monospace"
  },
  statusActive: { background: 'rgba(34,197,94,0.1)', color: '#22c55e', border: '1px solid rgba(34,197,94,0.2)' },
  statusInactive: { background: 'rgba(245,158,11,0.1)', color: '#f59e0b', border: '1px solid rgba(245,158,11,0.2)' },
  statusDot: { width: 6, height: 6, borderRadius: '50%' },
  section: {
    padding: '24px', background: 'rgba(255,255,255,0.02)',
    border: '1px solid rgba(255,255,255,0.06)', borderRadius: 16
  },
  sectionLabel: {
    fontSize: 10, fontWeight: 700, letterSpacing: '0.15em', textTransform: 'uppercase',
    color: '#FF0050', marginBottom: 16, fontFamily: "'DM Mono', monospace"
  },
  fieldGroup: { display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 16 },
  label: { fontSize: 11, fontWeight: 700, color: 'var(--tm, #8A8880)', textTransform: 'uppercase', letterSpacing: '0.08em' },
  input: {
    padding: '12px 16px', background: 'rgba(0,0,0,0.3)', borderRadius: 12,
    border: '1px solid rgba(255,255,255,0.06)', color: '#F2F0E8', fontSize: 14,
    fontFamily: "'DM Mono', monospace", outline: 'none'
  },
  error: {
    padding: '10px 14px', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)',
    borderRadius: 10, color: '#ef4444', fontSize: 12
  },
  btnPink: {
    padding: '12px 24px', background: '#FF0050', border: 'none', borderRadius: 100,
    color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em',
    textTransform: 'uppercase', cursor: 'pointer', transition: 'all .3s',
    boxShadow: '0 4px 20px rgba(255,0,80,0.35)', fontFamily: "'Instrument Sans', sans-serif", width: '100%'
  },
  btnOutline: {
    padding: '8px 16px', background: 'transparent', border: '1px solid rgba(255,255,255,0.1)', borderRadius: 100,
    color: 'var(--tm, #8A8880)', fontSize: 11, fontWeight: 600, cursor: 'pointer', transition: 'all .2s'
  },
  configItem: { display: 'flex', flexDirection: 'column', gap: 6 },
  configRow: { display: 'flex', alignItems: 'stretch', gap: 8 },
  codeBox: {
    flex: 1, padding: '10px 14px', background: 'rgba(0,0,0,0.3)', borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.06)'
  },
  codeText: { fontFamily: "'DM Mono', monospace", fontSize: 12, color: '#FF0050', wordBreak: 'break-all' },
  miniCopy: {
    width: 40, borderRadius: 8, border: '1px solid rgba(255,255,255,0.06)',
    background: 'rgba(255,255,255,0.03)', cursor: 'pointer', display: 'flex',
    alignItems: 'center', justifyContent: 'center', fontSize: 16, flexShrink: 0, transition: 'all .2s'
  },
  stepBox: {
    padding: '16px', background: 'rgba(0,0,0,0.2)', borderRadius: 12,
    border: '1px solid rgba(255,255,255,0.04)'
  }
};

export default TikTokConnect;
