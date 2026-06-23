import React, { useState } from 'react';
import { QrCode, MessageSquare, Instagram, Facebook, Mail, Music2, Globe, ChevronRight, Zap, Shield } from 'lucide-react';
import WhatsAppConnect from './WhatsAppConnect';
import ManychatConnect from './ManychatConnect';
import EmailConnect from './EmailConnect';
import MetaConnect from './MetaConnect';
import TikTokConnect from './TikTokConnect';
import DiscordConnect from './DiscordConnect';
import Dialog360Connect from './Dialog360Connect';
import WebBotConnect from './WebBotConnect';
import TelegramConnect from './TelegramConnect';
import TelnyxConnect from './TelnyxConnect';
import LineConnect from './LineConnect';
import KakaoConnect from './KakaoConnect';
import QQConnect from './QQConnect';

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
    id: 'webbot',
    name: 'Bot en tu Web',
    desc: 'Instalá tu asistente IA en cualquier web. Sin costos de API. Código listo en 2 minutos.',
    icon: '🌐',
    color: '#6366f1',
    status: 'available',
    tag: '🎁 Gratis con Pro',
    highlight: true,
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
    id: 'manychat',
    name: 'ManyChat Bridge',
    desc: 'Instagram + Facebook sin Meta App Review. ALEX IO como cerebro IA de ManyChat.',
    icon: '🤖',
    color: '#C5A028',
    status: 'available',
    tag: 'IG + FB',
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
    id: 'telegram',
    name: 'Telegram Bot',
    desc: 'El mensajero más rápido. Integración oficial vía BotFather.',
    icon: '✈️',
    color: '#0088cc',
    status: 'available',
    tag: 'Bot API',
  },
  {
    id: 'telnyx',
    name: 'Telnyx SMS',
    desc: 'Comunicaciones B2B vía SMS y RCS usando tu propia línea.',
    icon: '💬',
    color: '#00E396',
    status: 'available',
    tag: 'Cloud API',
  },
  {
    id: 'line',
    name: 'LINE',
    desc: 'El mensajero principal en Japón, Tailandia y Taiwán. Soporta templates.',
    icon: '💬',
    color: '#00B900',
    status: 'available',
    tag: 'Bot API',
  },
  {
    id: 'kakao',
    name: 'KakaoTalk',
    desc: 'Esencial para el mercado en Corea del Sur. Requiere Kakao Business.',
    icon: '💬',
    color: '#FEE500',
    status: 'available',
    tag: 'Bot API',
  },
  {
    id: 'qq',
    name: 'Tencent QQ',
    desc: 'Esencial para el mercado chino (junto con WeChat). Soporta grupos y C2C.',
    icon: '🐧',
    color: '#12B7F5',
    status: 'available',
    tag: 'Bot API',
  },
];

const STATUS_CONFIG = {
  available:    { label: 'Disponible',    dotColor: '#22C55E', badgeBg: 'rgba(34,197,94,0.08)',  badgeBorder: 'rgba(34,197,94,0.2)',  badgeColor: '#22C55E' },
  pending_keys: { label: 'Requiere Keys', dotColor: '#F59E0B', badgeBg: 'rgba(245,158,11,0.08)', badgeBorder: 'rgba(245,158,11,0.2)', badgeColor: '#F59E0B' },
  pending_setup:{ label: 'Setup Manual',  dotColor: '#F59E0B', badgeBg: 'rgba(245,158,11,0.08)', badgeBorder: 'rgba(245,158,11,0.2)', badgeColor: '#F59E0B' },
  coming_soon:  { label: 'Próximamente',  dotColor: '#6B7280', badgeBg: 'rgba(107,114,128,0.08)',badgeBorder: 'rgba(107,114,128,0.2)',badgeColor: '#6B7280' },
};

const ChannelHub = ({ instanceId, initialCompanyName }) => {
  const [activeChannel, setActiveChannel] = useState(null);

  // If a channel is selected, show its full component
  if (activeChannel === 'whatsapp') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <WhatsAppConnect instanceId={instanceId} initialCompanyName={initialCompanyName} />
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
        <div style={{ padding: '20px', background: 'rgba(255,255,255,0.02)', borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)' }}>
           <EmailConnect companyName={initialCompanyName} />
        </div>
      </div>
    );
  }

  if (activeChannel === 'instagram' || activeChannel === 'facebook') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <div style={{ padding: '20px', background: 'rgba(255,255,255,0.02)', borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)' }}>
           <MetaConnect instanceId={instanceId} companyName={initialCompanyName} />
        </div>
      </div>
    );
  }

  if (activeChannel === 'tiktok') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <TikTokConnect />
      </div>
    );
  }

  if (activeChannel === 'discord') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <DiscordConnect instanceId={instanceId} />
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

  if (activeChannel === 'telegram') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <div style={{ padding: '20px', background: 'rgba(255,255,255,0.02)', borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)' }}>
           <TelegramConnect instanceId={instanceId} />
        </div>
      </div>
    );
  }

  if (activeChannel === 'telnyx') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <div style={{ padding: '20px', background: 'rgba(255,255,255,0.02)', borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)' }}>
           <TelnyxConnect instanceId={instanceId} />
        </div>
      </div>
    );
  }

  if (activeChannel === 'line') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <div style={{ padding: '20px', background: 'rgba(255,255,255,0.02)', borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)' }}>
           <LineConnect instanceId={instanceId} />
        </div>
      </div>
    );
  }

  if (activeChannel === 'kakao') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <div style={{ padding: '20px', background: 'rgba(255,255,255,0.02)', borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)' }}>
           <KakaoConnect instanceId={instanceId} />
        </div>
      </div>
    );
  }

  if (activeChannel === 'qq') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <div style={{ padding: '20px', background: 'rgba(255,255,255,0.02)', borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)' }}>
           <QQConnect instanceId={instanceId} />
        </div>
      </div>
    );
  }

  if (activeChannel === 'webbot') {
    return (
      <div>
        <BackButton onClick={() => setActiveChannel(null)} label="Volver al Centro de Canales" />
        <div style={{ padding: '20px', background: 'rgba(255,255,255,0.02)', borderRadius: 16, border: '1px solid rgba(255,255,255,0.06)' }}>
           <WebBotConnect instanceId={instanceId} />
        </div>
      </div>
    );
  }

  // Main hub view
  return (
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      {/* Header */}
      <div style={S.header}>
        <div style={S.headerIcon}>
          <Globe size={24} style={{ color: '#C5A028' }} />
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
    padding: '24px 28px', background: 'rgba(255,255,255,0.02)',
    border: '1px solid rgba(255,255,255,0.06)', borderRadius: 20,
  },
  headerIcon: {
    width: 52, height: 52, borderRadius: 16, display: 'flex', alignItems: 'center', justifyContent: 'center',
    background: 'rgba(197,160,40,0.08)', border: '1px solid rgba(197,160,40,0.25)',
  },
  title: {
    fontSize: 22, fontWeight: 900, color: '#F2F0E8', margin: 0,
    fontFamily: "'Playfair Display', serif", letterSpacing: '-0.02em',
  },
  subtitle: { fontSize: 12, color: '#8A8880', margin: '4px 0 0', fontFamily: "'Instrument Sans', sans-serif" },
  statsRow: { display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12, marginBottom: 28 },
  statCard: {
    padding: '16px 20px', background: 'rgba(255,255,255,0.02)',
    border: '1px solid rgba(255,255,255,0.06)', borderRadius: 16,
    display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, textAlign: 'center',
  },
  statValue: { fontSize: 26, fontWeight: 900, fontFamily: "'Playfair Display', serif" },
  statLabel: { fontSize: 10, fontWeight: 700, letterSpacing: '0.1em', textTransform: 'uppercase', color: '#8A8880' },
  grid: {
    display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))',
    gap: 16, marginBottom: 24,
  },
  card: {
    padding: '28px 24px', background: 'rgba(255,255,255,0.02)',
    border: '1px solid rgba(255,255,255,0.06)', borderRadius: 20,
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
    fontSize: 17, fontWeight: 800, color: '#F2F0E8', margin: 0,
    fontFamily: "'Instrument Sans', sans-serif",
  },
  channelDesc: {
    fontSize: 12, color: '#8A8880', margin: 0, lineHeight: 1.5,
    minHeight: 36,
  },
  blockerBadge: {
    fontSize: 10, color: '#F59E0B', background: 'rgba(245,158,11,0.06)',
    border: '1px solid rgba(245,158,11,0.15)', borderRadius: 8,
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
    fontSize: 11, color: '#6B7280', padding: '12px 0',
  },
  backBtn: {
    display: 'inline-flex', alignItems: 'center', gap: 6,
    background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)',
    borderRadius: 12, padding: '8px 16px', color: '#8A8880', fontSize: 11,
    fontWeight: 600, cursor: 'pointer', marginBottom: 20, transition: 'all .2s',
    letterSpacing: '0.03em',
  },
};

export default ChannelHub;
