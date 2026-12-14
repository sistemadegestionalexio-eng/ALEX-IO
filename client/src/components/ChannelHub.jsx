import React, { useState } from 'react';
import QRCode from 'react-qr-code';
import { QrCode, MessageSquare, Instagram, Facebook, Mail, Music2, Globe, ChevronRight, Zap, Shield } from 'lucide-react';
import api from '../api';
import WhatsAppConnect from './WhatsAppConnect';
import TelegramConnect from './TelegramConnect';
import LineConnect from './LineConnect';
import DiscordConnect from './DiscordConnect';
import ManychatConnect from './ManychatConnect';
import WebBotConnect from './WebBotConnect';
import EmailConnect from './EmailConnect';
import MetaConnect from './MetaConnect';
import Dialog360Connect from './Dialog360Connect';
import TikTokConnect from './TikTokConnect';
import UnifyportConnect from './UnifyportConnect';
import TelnyxSmsConnect from './TelnyxSmsConnect';
import ZernioConnect from './ZernioConnect';
import YCloudConnect from './YCloudConnect';

const CHANNELS = [
  {
    id: 'whatsapp',
    name: 'WhatsApp',
    desc: 'Conexión directa vía QR (Baileys) o Cloud API oficial de Meta.',
    icon: '💬',
    color: '#25D366',
    status: 'available',
    tag: 'Core',
  },
  {
    id: 'telegram',
    name: 'Telegram Bot',
    desc: 'Conecta tu bot de Telegram oficial a la IA usando el token de BotFather.',
    icon: '✈️',
    color: '#0088cc',
    status: 'available',
    tag: 'Bot API',
  },
  {
    id: 'line',
    name: 'LINE Official',
    desc: 'Mensajería oficial de LINE mediante Messaging API. Requiere configurar webhook.',
    icon: '🍀',
    color: '#00B900',
    status: 'available',
    tag: 'LINE API',
  },
  {
    id: 'webbot',
    name: 'Bot en tu Web',
    desc: 'Instalá tu asistente IA en cualquier web. Sin costos de API. Código listo en 2 minutos.',
    icon: '🌐',
    color: '#0ea5e9',
    status: 'available',
    tag: '🎁 Gratis con Pro',
    highlight: true,
  },
  {
    id: 'manychat',
    name: 'ManyChat Bridge',
    desc: 'Instagram + Facebook sin Meta App Review. ALEX IO como cerebro IA de ManyChat.',
    icon: '🤖',
    color: '#C5A028',
    status: 'available',
    tag: 'IG + FB',
  },
  {
    id: '360dialog',
    name: '360Dialog (BSP)',
    desc: 'WhatsApp oficial vía 360Dialog. Alto volumen, números verificados y templates.',
    icon: '📡',
    color: '#0EA5E9',
    status: 'available',
    tag: 'WhatsApp BSP',
  },
  {
    id: 'instagram',
    name: 'Instagram DM',
    desc: 'Mensajes directos nativos via Meta Graph API. Requiere FB App Review.',
    icon: '📸',
    color: '#E1306C',
    status: 'available',
    tag: 'Meta OAuth',
    blockedBy: 'FB App Review en trámite',
  },
  {
    id: 'facebook',
    name: 'Facebook Messenger',
    desc: 'Respuestas automáticas en Messenger nativo. Requiere FB App Review.',
    icon: '📘',
    color: '#1877F2',
    status: 'available',
    tag: 'Meta OAuth',
    blockedBy: 'FB App Review en trámite',
  },
  {
    id: 'email',
    name: 'Email (Resend)',
    desc: 'Soporte por email con IA. Requiere verificación DNS en SiteGround.',
    icon: '📧',
    color: '#6366F1',
    status: 'available',
    tag: 'DNS + API Key',
    blockedBy: 'Cuenta Resend + DNS',
  },
  {
    id: 'tiktok',
    name: 'TikTok Business',
    desc: 'Automatización de soporte en TikTok Shop y mensajes directos.',
    icon: '🎵',
    color: '#FF0050',
    status: 'available',
    tag: 'Business API',
  },
  {
    id: 'discord',
    name: 'Discord Bot',
    desc: 'Respuestas automáticas en servidores y DMs de Discord vía slash commands.',
    icon: '🎮',
    color: '#5865F2',
    status: 'available',
    tag: 'Bot API',
  },
  {
    id: 'kakao',
    name: 'KakaoTalk',
    desc: 'Mensajería oficial de Kakao para el mercado asiático.',
    icon: '🟡',
    color: '#fee500',
    status: 'available',
    tag: 'Kakao API',
  },
  {
    id: 'qq',
    name: 'QQ Chat',
    desc: 'Canal de mensajería QQ. Configuración instantánea.',
    icon: '🐧',
    color: '#12b7f5',
    status: 'available',
    tag: 'Tencent API',
  },
  {
    id: 'ycloud',
    name: 'YCloud (WhatsApp oficial)',
    desc: 'WhatsApp Business App Coexistence via YCloud, sin verificacion de Meta. Tambien vende saldo prepago.',
    icon: '📱',
    color: '#10b981',
    status: 'available',
    tag: 'WhatsApp oficial',
  },
  {
    id: 'x',
    name: 'X (Twitter)',
    desc: 'Mensajes directos de X via UnifyPort (sesion). No es la API oficial de X.',
    icon: '𝕏',
    color: '#000000',
    status: 'available',
    tag: 'UnifyPort',
  },
  {
    id: 'telnyx',
    name: 'SMS / Telnyx',
    desc: 'Conectá SMS bidireccional y WhatsApp oficial via Telnyx.',
    icon: '📱',
    color: '#1b365d',
    status: 'available',
    tag: 'SMS API',
  },
  {
    id: 'zernio',
    name: 'Zernio (WhatsApp/IG/FB)',
    desc: 'BSP unificado: conectá WhatsApp, Instagram y Facebook con un solo login, sin tokens ni App Review.',
    icon: '⚡',
    color: '#7C3AED',
    status: 'available',
    tag: 'Pro+',
  }
];

const STATUS_CONFIG = {
  available:    { label: 'Disponible',    dotColor: '#22C55E', badgeBg: 'rgba(34,197,94,0.08)',  badgeBorder: 'rgba(34,197,94,0.2)',  badgeColor: '#22C55E' },
  pending_keys: { label: 'Requiere Keys', dotColor: '#F59E0B', badgeBg: 'rgba(245,158,11,0.08)', badgeBorder: 'rgba(245,158,11,0.2)', badgeColor: '#F59E0B' },
  pending_setup:{ label: 'Setup Manual',  dotColor: '#F59E0B', badgeBg: 'rgba(245,158,11,0.08)', badgeBorder: 'rgba(245,158,11,0.2)', badgeColor: '#F59E0B' },
  coming_soon:  { label: 'Próximamente',  dotColor: '#6B7280', badgeBg: 'rgba(107,114,128,0.08)',badgeBorder: 'rgba(107,114,128,0.2)',badgeColor: '#6B7280' },
};

const GlobalChannelActivate = ({ channelId, channelName, channelIcon, onBack, onCustomConnect }) => {
  const [loading, setLoading] = useState(false);
  const [activated, setActivated] = useState(false);
  const [activationData, setActivationData] = useState(null);

  const handleActivate = async () => {
    setLoading(true);
    try {
      const res = await api.post(`/api/saas/channels/${channelId}/activate`);
      setActivationData(res.data);
      setActivated(true);
    } catch (e) {
      alert('❌ Error: ' + (e.response?.data?.error || e.message));
    } finally {
      setLoading(false);
    }
  };

  const copyLink = () => {
    if (activationData?.deepLink) {
      navigator.clipboard.writeText(activationData.deepLink);
      alert('¡Link copiado al portapapeles!');
    }
  };

  return (
    <div style={{ padding: '32px', background: 'var(--bg-surface)', borderRadius: 16, border: '1px solid var(--border)', maxWidth: 520, margin: '40px auto', textAlign: 'center', color: 'white' }}>
      <div style={{ fontSize: 48, marginBottom: 16 }}>{channelIcon}</div>
      <h2 style={{ fontSize: 24, fontWeight: 800, marginBottom: 12 }}>Conectar {channelName}</h2>
      {activated ? (
        <div style={{ background: 'rgba(34,197,94,0.1)', border: '1px solid rgba(34,197,94,0.3)', padding: 24, borderRadius: 12, marginTop: 20 }}>
          <div style={{ color: '#22C55E', fontSize: 20, fontWeight: 'bold', marginBottom: 12 }}>✅ ¡{channelName} activado!</div>
          
          {activationData?.deepLink ? (
            <div style={{ marginTop: 16, textAlign: 'left', background: 'rgba(0,0,0,0.3)', padding: 16, borderRadius: 12, border: '1px solid rgba(255,255,255,0.1)' }}>
              <div style={{ fontSize: 13, color: '#D1D5DB', fontWeight: 'bold', marginBottom: 8 }}>
                Compartí este link con tus clientes:
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 16 }}>
                <input 
                  type="text" 
                  readOnly 
                  value={activationData.deepLink} 
                  style={{ flex: 1, padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border)', background: '#111827', color: 'white', fontSize: 13 }}
                />
                <button onClick={copyLink} style={{ padding: '8px 16px', background: 'var(--accent)', color: 'white', border: 0, borderRadius: 8, fontWeight: 'bold', cursor: 'pointer', fontSize: 13 }}>
                  Copiar link
                </button>
              </div>

              {(activationData.qrData || activationData.qrUrl) && (
                <div style={{ textAlign: 'center', marginTop: 16, paddingTop: 16, borderTop: '1px solid rgba(255,255,255,0.1)' }}>
                  <div style={{ fontSize: 13, color: '#D1D5DB', fontWeight: 'bold', marginBottom: 12 }}>
                    O compartí este QR code:
                  </div>
                  <div style={{ background: 'white', padding: 12, borderRadius: 12, width: 160, height: 160, margin: '0 auto 12px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    {activationData.qrData ? (
                      <QRCode value={activationData.qrData} size={136} />
                    ) : (
                      <img src={activationData.qrUrl} alt="QR Code" style={{ width: 136, height: 136 }} />
                    )}
                  </div>
                  {activationData.qrUrl && (
                    <div>
                      <a 
                        href={activationData.qrUrl} 
                        target="_blank" 
                        rel="noopener noreferrer" 
                        download={`QR-${channelName}.png`}
                        style={{ display: 'inline-block', padding: '8px 16px', background: 'rgba(255,255,255,0.1)', color: 'white', border: '1px solid rgba(255,255,255,0.2)', borderRadius: 8, fontWeight: 'bold', textDecoration: 'none', fontSize: 13 }}
                      >
                        ⬇️ Descargar QR
                      </a>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <p style={{ color: '#9CA3AF', fontSize: 14 }}>Tu bot ya está respondiendo automáticamente por este canal.</p>
          )}

          <p style={{ color: '#9CA3AF', fontSize: 13, marginTop: 16, fontStyle: 'italic' }}>
            Cuando tus clientes lo escaneen o hagan click, el bot les va a responder con el conocimiento de tu negocio automáticamente.
          </p>

          <button onClick={onBack} style={{ marginTop: 20, padding: '10px 20px', background: '#22C55E', color: 'white', border: 0, borderRadius: 8, fontWeight: 'bold', cursor: 'pointer', width: '100%' }}>
            Volver al Centro de Canales
          </button>
        </div>
      ) : (
        <>
          <p style={{ color: '#9CA3AF', fontSize: 14, lineHeight: 1.6, marginBottom: 24 }}>
            Activa el bot oficial compartido de ALEX IO para tu negocio en 1 click (sin configurar tokens técnicos). Generaremos tu link y QR personalizado al instante.
          </p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'center', marginBottom: 16 }}>
            <button onClick={onBack} style={{ padding: '10px 20px', background: 'transparent', border: '1px solid var(--border)', color: '#9CA3AF', borderRadius: 8, fontWeight: 'bold', cursor: 'pointer' }}>
              Cancelar
            </button>
            <button onClick={handleActivate} disabled={loading} style={{ padding: '10px 20px', background: 'var(--accent)', color: 'white', border: 0, borderRadius: 8, fontWeight: 'bold', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8 }}>
              {loading ? 'Activando...' : '⚡ Activar Bot Oficial (Recomendado) ➔'}
            </button>
          </div>
          {onCustomConnect && (
            <div style={{ borderTop: '1px solid var(--border)', paddingTop: 16, marginTop: 16 }}>
              <p style={{ fontSize: 13, color: '#6B7280', marginBottom: 8 }}>¿Prefieres conectar un bot propio con tu token privado?</p>
              <button onClick={onCustomConnect} style={{ background: 'transparent', border: 0, color: '#60A5FA', textDecoration: 'underline', cursor: 'pointer', fontSize: 13, fontWeight: 'bold' }}>
                ⚙️ Configurar Bot Propio (Avanzado)
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
};

const ChannelHub = ({ instanceId, initialCompanyName }) => {
  const [activeChannel, setActiveChannel] = useState(null);
  const [customMode, setCustomMode] = useState(false);

  // If a channel is selected, show its full component
  if (activeChannel === 'whatsapp') {
    return (
      <div>
        <BackButton onClick={() => { setActiveChannel(null); setCustomMode(false); }} label="Volver al Centro de Canales" />
        <WhatsAppConnect instanceId={instanceId} initialCompanyName={initialCompanyName} />
      </div>
    );
  }

  if (activeChannel === 'telegram') {
    return (
      <div>
        <BackButton onClick={() => { setActiveChannel(null); setCustomMode(false); }} label="Volver al Centro de Canales" />
        {customMode ? (
          <TelegramConnect instanceId={instanceId} botName={initialCompanyName} />
        ) : (
          <GlobalChannelActivate channelId="telegram" channelName="Telegram" channelIcon="✈️" onBack={() => { setActiveChannel(null); setCustomMode(false); }} onCustomConnect={() => setCustomMode(true)} />
        )}
      </div>
    );
  }

  if (activeChannel === 'line') {
    return (
      <div>
        <BackButton onClick={() => { setActiveChannel(null); setCustomMode(false); }} label="Volver al Centro de Canales" />
        {customMode ? (
          <LineConnect instanceId={instanceId} botName={initialCompanyName} />
        ) : (
          <GlobalChannelActivate channelId="line" channelName="LINE" channelIcon="💬" onBack={() => { setActiveChannel(null); setCustomMode(false); }} onCustomConnect={() => setCustomMode(true)} />
        )}
      </div>
    );
  }

  if (activeChannel === 'discord') {
    return (
      <div>
        <BackButton onClick={() => { setActiveChannel(null); setCustomMode(false); }} label="Volver al Centro de Canales" />
        {customMode ? (
          <DiscordConnect instanceId={instanceId} />
        ) : (
          <GlobalChannelActivate channelId="discord" channelName="Discord" channelIcon="🎮" onBack={() => { setActiveChannel(null); setCustomMode(false); }} onCustomConnect={() => setCustomMode(true)} />
        )}
      </div>
    );
  }

  // 23 julio 2026: TikTok salió de esta lista -- ahora tiene su conector
  // real propio (TikTokConnect, credenciales por tenant), abajo.
  if (activeChannel === 'tiktok') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <div className="space-y-4">
            {/* 14 dic 2026: el camino que funciona hoy (QR, sin revision de TikTok). */}
            <UnifyportConnect />
            <div className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg p-3">
                El conector oficial de TikTok Business de abajo requiere que TikTok apruebe la app.
                Mientras eso no pase, usa el QR de arriba.
            </div>
            <TikTokConnect />
        </div>
      </div>
    );
  }

  // 29 agosto 2026: Zernio -- BSP unificado nuevo, se agrega COMO OPCIÓN
  // ADICIONAL a los conectores directos de Meta/TikTok (MetaConnect,
  // TikTokConnect) que ya funcionan en producción -- no los reemplaza.
  if (activeChannel === 'zernio') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <ZernioConnect instanceId={instanceId} />
      </div>
    );
  }

  // 21 agosto 2026: Telnyx salió de GATED_CHANNELS/GlobalChannelActivate --
  // ese flujo genérico (pensado para deep link/QR de bots compartidos como
  // Telegram/LINE) solo marcaba un flag sin comprar ningún número real.
  // TelnyxConnect es el flujo real: addon pago + compra real de número vía
  // la API de Telnyx.
  if (activeChannel === 'ycloud') {
      return (
          <div>
              <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
              <YCloudConnect
                  instanceId={instanceId}
                  companyName={initialCompanyName || ''}
              />
          </div>
      );
  }

  if (activeChannel === 'x') {
      return (
          <div>
              <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
              <UnifyportConnect instanceId={instanceId} provider="x" nombre="X (Twitter)" />
          </div>
      );
  }

  if (activeChannel === 'telnyx') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <TelnyxSmsConnect />
      </div>
    );
  }

  const GATED_CHANNELS = {
    kakao:    { name: 'KakaoTalk', icon: '🟡' },
    qq:       { name: 'QQ Chat', icon: '🐧' },
  };

  if (GATED_CHANNELS[activeChannel]) {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <GlobalChannelActivate
          channelId={activeChannel}
          channelName={GATED_CHANNELS[activeChannel].name}
          channelIcon={GATED_CHANNELS[activeChannel].icon}
          onBack={() => setActiveChannel(null)}
        />
      </div>
    );
  }

  if (activeChannel === 'webbot') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <WebBotConnect instanceId={instanceId} botName={initialCompanyName} />
      </div>
    );
  }

  if (activeChannel === 'manychat') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <ManychatConnect />
      </div>
    );
  }

  if (activeChannel === 'email') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <div style={{ padding: '20px', background: 'var(--bg-surface)', borderRadius: 16, border: '1px solid var(--border)' }}>
           <EmailConnect companyName={initialCompanyName} />
        </div>
      </div>
    );
  }

  if (activeChannel === 'instagram' || activeChannel === 'facebook') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <div style={{ padding: '20px', background: 'var(--bg-surface)', borderRadius: 16, border: '1px solid var(--border)' }}>
           <MetaConnect instanceId={instanceId} companyName={initialCompanyName} />
        </div>
      </div>
    );
  }

  if (activeChannel === '360dialog') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <Dialog360Connect />
      </div>
    );
  }

  // Main hub view
  return (
    <div style={{ maxWidth: 1100, margin: '0 auto', color: 'var(--text-primary)' }}>
      {/* Header */}
      <div style={S.header}>
        <div style={S.headerIcon}>
          <Globe size={24} style={{ color: 'var(--accent)' }} />
        </div>
        <div>
          <h2 style={S.title}>Centro de Canales</h2>
          <p style={S.subtitle}>Conectá todos tus canales de comunicación a ALEX IO Neural Command</p>
        </div>
      </div>

      {/* Stats Row */}
      <div style={S.statsRow}>
        {[
          { icon: <Zap size={16} />, label: 'Canales activos', value: CHANNELS.filter(c => c.status === 'available').length, color: '#22C55E' },
          { icon: <Shield size={16} />, label: 'En espera', value: CHANNELS.filter(c => c.status === 'pending_keys' || c.status === 'pending_setup').length, color: '#F59E0B' },
          { icon: <Globe size={16} />, label: 'Total disponibles', value: CHANNELS.length, color: '#C5A028' },
        ].map((s, i) => (
          <div key={i} style={S.statCard}>
            <div style={{ color: s.color }}>{s.icon}</div>
            <div style={{ ...S.statValue, color: s.color }}>{s.value}</div>
            <div style={S.statLabel}>{s.label}</div>
          </div>
        ))}
      </div>

      {/* Channel Grid */}
      <div style={S.grid}>
        {CHANNELS.map((ch) => {
          const sCfg = STATUS_CONFIG[ch.status];
          const isClickable = ch.status === 'available';

          return (
            <div
              key={ch.id}
              onClick={() => isClickable && setActiveChannel(ch.id)}
              style={{
                ...S.card,
                borderColor: activeChannel === ch.id ? ch.color : 'rgba(255,255,255,0.06)',
                cursor: isClickable ? 'pointer' : 'default',
                opacity: ch.status === 'coming_soon' ? 0.5 : 1,
              }}
              onMouseEnter={(e) => {
                if (isClickable) {
                  e.currentTarget.style.borderColor = `${ch.color}55`;
                  e.currentTarget.style.transform = 'translateY(-2px)';
                }
              }}
              onMouseLeave={(e) => {
                e.currentTarget.style.borderColor = 'rgba(255,255,255,0.06)';
                e.currentTarget.style.transform = 'translateY(0)';
              }}
            >
              {/* Tag Badge */}
              <div style={{ ...S.tag, background: sCfg.badgeBg, borderColor: sCfg.badgeBorder, color: sCfg.badgeColor }}>
                <span style={{ ...S.tagDot, background: sCfg.dotColor }} />
                {ch.tag}
              </div>

              {/* Icon */}
              <div style={{ ...S.channelIcon, background: `${ch.color}12`, borderColor: `${ch.color}30` }}>
                <span style={{ fontSize: 28 }}>{ch.icon}</span>
              </div>

              {/* Name & Description */}
              <h3 style={S.channelName}>{ch.name}</h3>
              <p style={S.channelDesc}>{ch.desc}</p>

              {/* Blocker info */}
              {ch.blockedBy && (
                <div style={S.blockerBadge}>
                  🔒 {ch.blockedBy}
                </div>
              )}

              {/* Action */}
              {isClickable ? (
                <div style={{ ...S.actionBtn, background: `${ch.color}15`, borderColor: `${ch.color}30`, color: ch.color }}>
                  Configurar <ChevronRight size={14} />
                </div>
              ) : ch.status === 'coming_soon' ? (
                <div style={{ ...S.actionBtn, background: 'rgba(107,114,128,0.08)', borderColor: 'rgba(107,114,128,0.15)', color: '#6B7280' }}>
                  En desarrollo
                </div>
              ) : (
                <div style={{ ...S.actionBtn, background: 'rgba(245,158,11,0.08)', borderColor: 'rgba(245,158,11,0.15)', color: '#F59E0B' }}>
                  Requiere configuración
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Footer info */}
      <div style={S.footer}>
        <Shield size={14} style={{ color: '#6B7280' }} />
        <span>Todos los canales están protegidos con cifrado end-to-end y aislamiento multi-tenant.</span>
      </div>
    </div>
  );
};

const BackButton = ({ onClick, label }) => (
  <button onClick={onClick} style={S.backBtn}>
    <ChevronRight size={14} style={{ transform: 'rotate(180deg)' }} />
    {label}
  </button>
);

// ── Styles ────────────────────────────────────────────────────
const S = {
  header: {
    display: 'flex', alignItems: 'center', gap: 16, marginBottom: 28,
    padding: '24px 28px', background: 'var(--bg-surface)',
    border: '1px solid var(--border)', borderRadius: 20,
  },
  headerIcon: {
    width: 52, height: 52, borderRadius: 16, display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'var(--accent-subtle)', border: '1px solid var(--border-accent)',
  },
  title: {
    fontSize: 22, fontWeight: 900, color: 'var(--text-primary)', margin: 0,
    fontFamily: "'Playfair Display', serif", letterSpacing: '-0.02em',
  },
  subtitle: { fontSize: 12, color: 'var(--text-secondary)', margin: '4px 0 0', fontFamily: "'Instrument Sans', sans-serif" },
  statsRow: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 28 },
  statCard: {
    padding: '16px 20px', background: 'var(--bg-surface)',
    border: '1px solid var(--border)', borderRadius: 16,
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, textAlign: 'center',
  },
  statValue: { fontSize: 26, fontWeight: 900, fontFamily: "'Playfair Display', serif" },
  statLabel: { fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: 'var(--text-secondary)' },
  grid: {
    display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))',
    gap: 16, marginBottom: 24,
  },
  card: {
    padding: '28px 24px', background: 'var(--bg-surface)',
    border: '1px solid var(--border)', borderRadius: 20,
    display: 'flex', flexDirection: 'column', gap: 14,
    transition: 'all 0.3s ease', position: 'relative',
  },
  tag: {
    display: 'inline-flex', alignItems: 'center', gap: 6,
    padding: '3px 10px', borderRadius: 100, fontSize: 9,
    fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase',
    border: '1px solid', alignSelf: 'flex-start',
    fontFamily: "'DM Mono', monospace",
  },
  tagDot: { width: 5, height: 5, borderRadius: '50%' },
  channelIcon: {
    width: 56, height: 56, borderRadius: 16, display: 'flex',
    alignItems: 'center', justifyContent: 'center', border: '1px solid',
  },
  channelName: {
    fontSize: 17, fontWeight: 800, color: 'var(--text-primary)', margin: 0,
    fontFamily: "'Instrument Sans', sans-serif",
  },
  channelDesc: {
    fontSize: 12, color: 'var(--text-secondary)', margin: 0, lineHeight: 1.5,
    minHeight: 36,
  },
  blockerBadge: {
    fontSize: 10, color: 'var(--warning)', background: 'var(--warning-subtle)',
    border: '1px solid var(--border)', borderRadius: 8,
    padding: '6px 10px', fontFamily: "'DM Mono', monospace",
    fontWeight: 500,
  },
  actionBtn: {
    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
    padding: '10px 16px', borderRadius: 12, border: '1px solid',
    fontSize: 11, fontWeight: 700, letterSpacing: '0.06em', textTransform: 'uppercase',
    marginTop: 'auto', fontFamily: "'Instrument Sans', sans-serif",
  },
  footer: {
    display: 'flex', alignItems: 'center', gap: 8, justifyContent: 'center',
    fontSize: 11, color: 'var(--text-muted)', padding: '12px 0',
  },
  backBtn: {
    display: 'inline-flex', alignItems: 'center', gap: 6,
    background: 'var(--bg-surface-2)', border: '1px solid var(--border)',
    borderRadius: 12, padding: '8px 16px', color: 'var(--text-secondary)', fontSize: 11,
    fontWeight: 600, cursor: 'pointer', marginBottom: 20, transition: 'all .2s',
    letterSpacing: '0.03em',
  },
};

export default ChannelHub;
