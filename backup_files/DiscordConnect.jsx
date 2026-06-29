import React, { useState } from 'react';

const API_URL = import.meta.env.VITE_API_URL || '';

const DiscordConnect = () => {
  const [botToken, setBotToken] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const [appId, setAppId] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(null);

  const getHeaders = () => {
    const t = localStorage.getItem('token');
    return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) };
  };

  const handleSave = async () => {
    if (!botToken.trim()) {
      setError('El Bot Token es requerido.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/api/saas/channel-credentials`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
          provider: 'discord',
          credentials: {
            botToken: botToken.trim(),
            discordPublicKey: publicKey.trim(),
            discordAppId: appId.trim()
          }
        })
      });
      if (!res.ok) throw new Error('Error al guardar credenciales');
      setSaved(true);
      setTimeout(() => setSaved(false), 4000);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={S.container}>
      {/* Header */}
      <div style={S.header}>
        <div style={S.headerLeft}>
          <div style={{ ...S.iconBox, background: 'rgba(88,101,242,0.08)', borderColor: 'rgba(88,101,242,0.25)' }}>
            <span style={{ fontSize: 22 }}>💬</span>
          </div>
          <div>
            <h3 style={S.title}>Discord Bot</h3>
            <p style={S.subtitle}>Conectá tu bot de Discord para responder automaticamente en servidores y DMs</p>
          </div>
        </div>
        <div style={{ ...S.statusBadge, ...(saved ? S.statusActive : S.statusInactive) }}>
          <span style={{ ...S.statusDot, background: saved ? '#22c55e' : '#f59e0b' }} />
          {saved ? 'Guardado' : 'Pendiente de config'}
        </div>
      </div>

      {/* Config Section */}
      <div style={S.section}>
        <div style={S.sectionLabel}>🤖 CREDENCIALES DEL BOT DE DISCORD</div>

        <div style={S.fieldGroup}>
          <label style={S.label}>Bot Token *</label>
          <input
            style={S.input}
            type="password"
            placeholder="Tu Discord Bot Token"
            value={botToken}
            onChange={(e) => setBotToken(e.target.value)}
          />
        </div>

        <div style={S.fieldGroup}>
          <label style={S.label}>Application ID</label>
          <input
            style={S.input}
            type="text"
            placeholder="Application ID de tu bot"
            value={appId}
            onChange={(e) => setAppId(e.target.value)}
          />
        </div>

        <div style={S.fieldGroup}>
          <label style={S.label}>Public Key (para verificación de webhooks)</label>
          <input
            style={S.input}
            type="text"
            placeholder="Ed25519 Public Key"
            value={publicKey}
            onChange={(e) => setPublicKey(e.target.value)}
          />
        </div>

        {error && <div style={S.error}>⚠️ {error}</div>}

        <button style={S.btnGold} onClick={handleSave} disabled={saving}>
          {saving ? '⏳ Guardando...' : '💾 Guardar credenciales'}
        </button>

        {/* Webhook Info */}
        <div style={{ ...S.infoBox, marginTop: 20 }}>
          <div style={S.sectionLabel}>📡 INTERACTIONS ENDPOINT URL</div>
          <div style={S.codeBox}>
            <code style={S.codeText}>{`${API_URL}/api/webhooks/discord`}</code>
          </div>
          <p style={S.hint}>Configurá esta URL en Discord Developer Portal → tu App → General Information → Interactions Endpoint URL.</p>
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
    color: '#5865F2', marginBottom: 16, fontFamily: "'DM Mono', monospace"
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
    borderRadius: 10, color: '#ef4444', fontSize: 12, marginBottom: 12
  },
  btnGold: {
    padding: '12px 24px', background: '#5865F2', border: 'none', borderRadius: 100,
    color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em',
    textTransform: 'uppercase', cursor: 'pointer', transition: 'all .3s',
    boxShadow: '0 4px 20px rgba(88,101,242,0.35)', fontFamily: "'Instrument Sans', sans-serif", width: '100%'
  },
  infoBox: {
    padding: '16px', background: 'rgba(0,0,0,0.2)', borderRadius: 12,
    border: '1px solid rgba(255,255,255,0.04)'
  },
  codeBox: {
    padding: '10px 14px', background: 'rgba(0,0,0,0.3)', borderRadius: 8,
    border: '1px solid rgba(255,255,255,0.06)', marginBottom: 8
  },
  codeText: { fontFamily: "'DM Mono', monospace", fontSize: 12, color: '#5865F2', wordBreak: 'break-all' },
  hint: { fontSize: 11, color: 'var(--tm, #8A8880)', lineHeight: 1.5, margin: 0 }
};

export default DiscordConnect;
