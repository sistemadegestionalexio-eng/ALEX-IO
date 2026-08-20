import React, { useState, useEffect } from 'react';
import { HelpCircle, Check, Loader2 } from 'lucide-react';

const API_URL = import.meta.env.VITE_API_URL || '';

const DiscordConnect = ({ instanceId }) => {
  const [guildId, setGuildId] = useState('');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  // 20 agosto 2026 -- opción "bot propio": en vez de invitar el bot
  // compartido de ALEX IO y usar el guildId para identificarse, el tenant
  // puede traer SU PROPIA app de Discord (Bot Token + Public Key +
  // Application ID). Mismo patrón que TikTokConnect.jsx -- coexiste con
  // el flujo simple de arriba, no lo reemplaza. Antes, `discordWebhook.js`
  // ni siquiera leía el guildId guardado por este mismo componente para
  // resolver el tenant -- ver el comentario real del fix en el backend.
  const [ownBot, setOwnBot] = useState(false);
  const [applicationId, setApplicationId] = useState('');
  const [botToken, setBotToken] = useState('');
  const [publicKey, setPublicKey] = useState('');
  const [ownBotConnected, setOwnBotConnected] = useState(false);

  const discordClientId = import.meta.env.VITE_DISCORD_CLIENT_ID || '123456789012345678';
  const inviteUrl = `https://discord.com/oauth2/authorize?client_id=${discordClientId}&permissions=8&scope=bot%20applications.commands`;

  const getHeaders = () => {
    const t = localStorage.getItem('token') || localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
    return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) };
  };

  useEffect(() => {
    const loadConfig = async () => {
      try {
        const res = await fetch(`${API_URL}/api/saas/channel-credentials/discord`, { headers: getHeaders() });
        if (res.ok) {
          const data = await res.json();
          if (data?.credentials?.guildId) {
            setGuildId(data.credentials.guildId);
            setSaved(true);
          }
          // publicKey/applicationId no son secretos (Discord los trata como
          // públicos) -- sí vuelven en el GET. botToken nunca vuelve
          // (filtrado como secreto, mismo criterio que el resto del proyecto).
          if (data?.credentials?.applicationId) {
            setApplicationId(data.credentials.applicationId);
            setPublicKey(data.credentials.publicKey || '');
            setOwnBot(true);
            setOwnBotConnected(true);
          }
        }
      } catch (e) {
        console.warn('Error al cargar config de Discord:', e.message);
      } finally {
        setLoading(false);
      }
    };
    loadConfig();
  }, []);

  const handleSave = async () => {
    if (!guildId.trim()) {
      setError('El Server ID es requerido.');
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
            guildId: guildId.trim()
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

  const handleSaveOwnBot = async () => {
    if (!applicationId.trim() || !botToken.trim() || !publicKey.trim()) {
      setError('Application ID, Bot Token y Public Key son requeridos.');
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
            applicationId: applicationId.trim(),
            botToken: botToken.trim(),
            publicKey: publicKey.trim()
          }
        })
      });
      if (!res.ok) throw new Error('Error al guardar credenciales');
      setOwnBotConnected(true);
      setSaved(true);
      setTimeout(() => setSaved(false), 4000);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnectOwnBot = async () => {
    if (!window.confirm('¿Desconectar tu bot propio de Discord? Se detendrán las respuestas automáticas de esa app.')) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/api/saas/channel-credentials`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
          provider: 'discord',
          credentials: {
            applicationId: '',
            botToken: '',
            publicKey: ''
          }
        })
      });
      if (!res.ok) throw new Error('Error al desconectar');
      setApplicationId('');
      setBotToken('');
      setPublicKey('');
      setOwnBotConnected(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleDisconnect = async () => {
    if (!window.confirm('¿Desconectar Discord? Se detendrán las respuestas automáticas.')) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(`${API_URL}/api/saas/channel-credentials`, {
        method: 'POST',
        headers: getHeaders(),
        body: JSON.stringify({
          provider: 'discord',
          credentials: {
            guildId: ''
          }
        })
      });
      if (!res.ok) throw new Error('Error al desconectar');
      setGuildId('');
      setSaved(false);
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', padding: 40, color: 'white' }}>
        <Loader2 className="animate-spin" size={24} />
      </div>
    );
  }

  return (
    <div style={S.container}>
      {/* Header */}
      <div style={S.header}>
        <div style={S.headerLeft}>
          <div style={{ ...S.iconBox, background: 'rgba(88,101,242,0.08)', borderColor: 'rgba(88,101,242,0.25)' }}>
            <span style={{ fontSize: 22 }}>🎮</span>
          </div>
          <div>
            <h3 style={S.title}>Discord Bot</h3>
            <p style={S.subtitle}>Conectá tu servidor de Discord para responder con IA de forma automática</p>
          </div>
        </div>
        <div style={{ ...S.statusBadge, ...(guildId ? S.statusActive : S.statusInactive) }}>
          <span style={{ ...S.statusDot, background: guildId ? '#22c55e' : '#f59e0b' }} />
          {guildId ? 'Activo' : 'Pendiente de Config'}
        </div>
      </div>

      {/* Config Section */}
      <div style={S.section}>
        <div style={S.sectionLabel}>🤖 CONECTAR BOT OFICIAL DE ALEXIO</div>

        <div style={{ marginBottom: 24, fontSize: 13, color: '#A3A3C2', lineHeight: 1.6 }}>
          <p style={{ marginBottom: 12 }}>
            Sigue estos **2 sencillos pasos** para conectar tu servidor de Discord con tu IA:
          </p>
          <ol style={{ paddingLeft: 20, listStyleType: 'decimal', spaceY: 8 }}>
            <li>
              Haz clic en **[Invitar Bot de Alexio]** para añadir nuestro bot oficial a tu servidor de Discord.
            </li>
            <li>
              Copia el **Server ID (ID del Servidor)** de tu servidor de Discord y pégalo en el campo de abajo.
            </li>
          </ol>
        </div>

        <div style={{ marginBottom: 24 }}>
          <a 
            href={inviteUrl} 
            target="_blank" 
            rel="noreferrer" 
            style={S.btnInvite}
          >
            🚀 1. Invitar Bot de Alexio a tu Servidor
          </a>
        </div>

        <div style={S.fieldGroup}>
          <label style={S.label}>2. ID del Servidor Discord (Guild ID) *</label>
          <input
            style={S.input}
            type="text"
            placeholder="Ej: 1122334455667788990"
            value={guildId}
            onChange={(e) => setGuildId(e.target.value)}
          />
          <span style={{ fontSize: 10, color: '#5865F2', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
            <HelpCircle size={10} /> 
            ¿Cómo obtenerlo? Activa el 'Modo Desarrollador' en los ajustes de Discord, haz clic derecho sobre tu servidor y selecciona 'Copiar ID'.
          </span>
        </div>

        {error && <div style={S.error}>⚠️ {error}</div>}

        <div style={{ display: 'flex', gap: 12, marginTop: 24 }}>
          <button style={S.btnGold} onClick={handleSave} disabled={saving}>
            {saving ? '⏳ Guardando...' : '💾 Guardar y Activar'}
          </button>
          
          {guildId && (
            <button style={S.btnDisconnect} onClick={handleDisconnect} disabled={saving}>
              Desactivar Conector
            </button>
          )}
        </div>
      </div>

      {/* Bot propio (avanzado) */}
      <div style={S.section}>
        <div
          style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer' }}
          onClick={() => setOwnBot(!ownBot)}
        >
          <div style={S.sectionLabel}>🛠️ AVANZADO: USAR TU PROPIO BOT</div>
          <span style={{ fontSize: 11, color: '#5865F2', fontFamily: "'DM Mono', monospace" }}>
            {ownBot ? '▲ Ocultar' : '▼ Mostrar'}
          </span>
        </div>

        {ownBot && (
          <>
            <div style={{ margin: '16px 0 24px', fontSize: 13, color: '#A3A3C2', lineHeight: 1.6 }}>
              Si preferís que tu propia app de Discord responda (en vez del bot compartido de ALEXIO),
              traé tus propias credenciales de{' '}
              <a href="https://discord.com/developers/applications" target="_blank" rel="noreferrer" style={{ color: '#5865F2' }}>
                Discord Developer Portal
              </a>.
              {ownBotConnected && (
                <span style={{ ...S.statusBadge, ...S.statusActive, marginLeft: 8 }}>
                  <span style={{ ...S.statusDot, background: '#22c55e' }} /> Bot propio conectado
                </span>
              )}
            </div>

            <div style={S.fieldGroup}>
              <label style={S.label}>Application ID *</label>
              <input
                style={S.input}
                type="text"
                placeholder="Ej: 1522940000197677196"
                value={applicationId}
                onChange={(e) => setApplicationId(e.target.value)}
              />
            </div>

            <div style={S.fieldGroup}>
              <label style={S.label}>Bot Token *</label>
              <input
                style={S.input}
                type="password"
                placeholder="Ej: MTIzNDU2Nzg5MDEy..."
                value={botToken}
                onChange={(e) => setBotToken(e.target.value)}
              />
              <span style={{ fontSize: 10, color: '#5865F2', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                <HelpCircle size={10} />
                Nunca se muestra de nuevo una vez guardado — se encripta en el servidor.
              </span>
            </div>

            <div style={S.fieldGroup}>
              <label style={S.label}>Public Key *</label>
              <input
                style={S.input}
                type="text"
                placeholder="Ej: a1b2c3d4e5f6..."
                value={publicKey}
                onChange={(e) => setPublicKey(e.target.value)}
              />
              <span style={{ fontSize: 10, color: '#5865F2', marginTop: 4, display: 'flex', alignItems: 'center', gap: 4 }}>
                <HelpCircle size={10} />
                La necesitamos para verificar que las interacciones vienen de verdad de Discord.
              </span>
            </div>

            {error && <div style={S.error}>⚠️ {error}</div>}

            <div style={{ display: 'flex', gap: 12, marginTop: 24 }}>
              <button style={S.btnGold} onClick={handleSaveOwnBot} disabled={saving}>
                {saving ? '⏳ Guardando...' : '💾 Guardar Bot Propio'}
              </button>

              {ownBotConnected && (
                <button style={S.btnDisconnect} onClick={handleDisconnectOwnBot} disabled={saving}>
                  Desconectar Bot Propio
                </button>
              )}
            </div>
          </>
        )}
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
    flex: 2,
    padding: '12px 24px', background: '#5865F2', border: 'none', borderRadius: 12,
    color: '#fff', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em',
    textTransform: 'uppercase', cursor: 'pointer', transition: 'all .3s',
    boxShadow: '0 4px 20px rgba(88,101,242,0.35)', fontFamily: "'Instrument Sans', sans-serif"
  },
  btnDisconnect: {
    flex: 1,
    padding: '12px 24px', background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.2)', borderRadius: 12,
    color: '#ef4444', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em',
    textTransform: 'uppercase', cursor: 'pointer', transition: 'all .3s',
    fontFamily: "'Instrument Sans', sans-serif"
  },
  btnInvite: {
    display: 'inline-block',
    padding: '12px 24px', background: 'rgba(88,101,242,0.15)', border: '1px solid rgba(88,101,242,0.35)', borderRadius: 12,
    color: '#5865F2', fontSize: 12, fontWeight: 700, letterSpacing: '0.06em',
    textTransform: 'uppercase', cursor: 'pointer', transition: 'all .3s',
    fontFamily: "'Instrument Sans', sans-serif", textDecoration: 'none', textAlign: 'center'
  }
};

export default DiscordConnect;
