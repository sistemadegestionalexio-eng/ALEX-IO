import React, { useState, useEffect, useCallback } from 'react';

const API_URL = import.meta.env.VITE_API_URL || '';
const WEBHOOK_URL = `${API_URL}/api/manychat/respond`;

const ManychatConnect = () => {
  const [token, setToken] = useState(null);
  const [hasToken, setHasToken] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [loading, setLoading] = useState(true);
  const [generating, setGenerating] = useState(false);
  const [copied, setCopied] = useState('');
  const [stats, setStats] = useState({ conversations: 0, messagesToday: 0, leadsGenerated: 0 });
  const [expandedStep, setExpandedStep] = useState(null);

  const getHeaders = () => {
    const t = localStorage.getItem('token');
    return { 'Content-Type': 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) };
  };

  const loadToken = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/saas/manychat/token`, { headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setToken(data.token);
        setHasToken(data.hasToken);
      }
    } catch (e) { console.warn('[ManychatConnect] Error loading token:', e.message); }
    finally { setLoading(false); }
  }, []);

  const loadStats = useCallback(async () => {
    try {
      const res = await fetch(`${API_URL}/api/saas/manychat/stats`, { headers: getHeaders() });
      if (res.ok) setStats(await res.json());
    } catch (e) { /* non-critical */ }
  }, []);

  useEffect(() => { loadToken(); loadStats(); }, [loadToken, loadStats]);

  const generateToken = async () => {
    setGenerating(true);
    try {
      const res = await fetch(`${API_URL}/api/saas/manychat/token/generate`, { method: 'POST', headers: getHeaders() });
      if (res.ok) {
        const data = await res.json();
        setToken(data.token);
        setHasToken(true);
      }
    } catch (e) { console.error('[ManychatConnect] Error generating:', e.message); }
    finally { setGenerating(false); }
  };

  const revokeToken = async () => {
    if (!confirm('¿Estás seguro? Esto desconectará ManyChat inmediatamente.')) return;
    try {
      const res = await fetch(`${API_URL}/api/saas/manychat/token/revoke`, { method: 'DELETE', headers: getHeaders() });
      if (res.ok) { setToken(null); setHasToken(false); }
    } catch (e) { console.error('[ManychatConnect] Error revoking:', e.message); }
  };

  const copyToClipboard = (text, label) => {
    navigator.clipboard.writeText(text);
    setCopied(label);
    setTimeout(() => setCopied(''), 2000);
  };

  const downloadTemplate = () => {
    const template = {
      name: "ALEX IO — Respuesta Automática IA",
      description: "Flujo de ManyChat pre-configurado para conectar con ALEX IO Neural Command. Importar directamente en ManyChat.",
      webhook: {
        url: WEBHOOK_URL,
        method: "POST",
        headers: {
          "Authorization": `Bearer ${token || 'TU_TOKEN_AQUI'}`,
          "Content-Type": "application/json"
        },
        body: {
          subscriber_id: "{{subscriber_id}}",
          first_name: "{{first_name}}",
          last_name: "{{last_name}}",
          last_input: "{{last_input_text}}",
          channel: "instagram"
        }
      },
      response_mapping: "content.messages[0].text"
    };
    const blob = new Blob([JSON.stringify(template, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'alexio-manychat-template.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  const jsonBody = JSON.stringify({
    subscriber_id: "{{subscriber_id}}",
    first_name: "{{first_name}}",
    last_name: "{{last_name}}",
    last_input: "{{last_input_text}}",
    channel: "instagram"
  }, null, 2);

  const steps = [
    {
      num: '01',
      title: 'Crear un flujo en ManyChat',
      desc: 'Andá a Automation → Flows → New Flow en ManyChat. Creá un flujo con un trigger de tipo "Default Reply" o "Keyword" según prefieras.'
    },
    {
      num: '02',
      title: 'Agregar bloque "External Request"',
      desc: `En el flujo, agregá un bloque de tipo "External Request" (Solicitud Externa) con los siguientes datos:`
    },
    {
      num: '03',
      title: 'Configurar Response Mapping',
      desc: 'En la sección "Response Mapping" del bloque External Request, mapeá el campo content.messages[0].text a una variable de texto personalizada (ej: {{ai_response}}).'
    },
    {
      num: '04',
      title: 'Conectar respuesta a un bloque de Texto',
      desc: 'Después del bloque External Request, agregá un bloque "Send Message" de tipo Texto y usá la variable {{ai_response}} como contenido del mensaje.'
    }
  ];

  if (loading) {
    return (
      <div style={S.container}>
        <div style={S.loadingPulse}>
          <div style={S.loadingDot} />
          <span style={{ color: 'var(--tm, #8A8880)', fontSize: 13 }}>Cargando configuración de ManyChat...</span>
        </div>
      </div>
    );
  }

  return (
    <div style={S.container}>

      {/* Header */}
      <div style={S.header}>
        <div style={S.headerLeft}>
          <div style={S.iconBox}>
            <span style={{ fontSize: 22 }}>💬</span>
          </div>
          <div>
            <h3 style={S.title}>ManyChat Bridge</h3>
            <p style={S.subtitle}>Conectá Instagram y Facebook con IA sin App Review de Meta</p>
          </div>
        </div>
        <div style={{...S.statusBadge, ...(hasToken ? S.statusActive : S.statusInactive)}}>
          <span style={{...S.statusDot, background: hasToken ? '#22c55e' : '#ef4444'}} />
          {hasToken ? 'Conectado' : 'Sin conectar'}
        </div>
      </div>

      {/* Stats */}
      {hasToken && (
        <div style={S.statsRow}>
          {[
            { label: 'Conversaciones', value: stats.conversations, icon: '👥' },
            { label: 'Mensajes hoy',   value: stats.messagesToday, icon: '💬' },
            { label: 'Leads generados', value: stats.leadsGenerated, icon: '🎯' }
          ].map((s, i) => (
            <div key={i} style={S.statCard}>
              <span style={{ fontSize: 18 }}>{s.icon}</span>
              <div style={S.statValue}>{s.value}</div>
              <div style={S.statLabel}>{s.label}</div>
            </div>
          ))}
        </div>
      )}

      {/* Token Section */}
      <div style={S.section}>
        <div style={S.sectionLabel}>🔑 TOKEN DE ACCESO</div>

        {hasToken && token ? (
          <div style={S.tokenBox}>
            <div style={S.tokenDisplay}>
              <code style={S.tokenCode}>
                {showToken ? token : `${token.substring(0, 12)}${'•'.repeat(20)}`}
              </code>
              <div style={S.tokenActions}>
                <button style={S.iconBtn} onClick={() => setShowToken(!showToken)} title={showToken ? 'Ocultar' : 'Mostrar'}>
                  {showToken ? '🙈' : '👁️'}
                </button>
                <button style={{...S.iconBtn, ...(copied === 'token' ? { background: 'rgba(34,197,94,0.15)' } : {})}}
                  onClick={() => copyToClipboard(token, 'token')}
                  title="Copiar">
                  {copied === 'token' ? '✅' : '📋'}
                </button>
              </div>
            </div>
            <div style={S.tokenMeta}>
              <span style={{ color: '#ef4444', fontSize: 11 }}>⚠️ No compartas este token. Da acceso completo a tu bot desde ManyChat.</span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button style={S.btnOutline} onClick={generateToken} disabled={generating}>
                  {generating ? '⏳ Regenerando...' : '🔄 Regenerar'}
                </button>
                <button style={{...S.btnOutline, borderColor: 'rgba(239,68,68,0.3)', color: '#ef4444'}} onClick={revokeToken}>
                  🗑️ Revocar
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div style={S.emptyToken}>
            <p style={{ color: 'var(--tm, #8A8880)', fontSize: 14, marginBottom: 16 }}>
              Generá un token de acceso para conectar tu cuenta de ManyChat con ALEX IO.
            </p>
            <button style={S.btnGold} onClick={generateToken} disabled={generating}>
              {generating ? '⏳ Generando...' : '⚡ Generar Token de Acceso'}
            </button>
          </div>
        )}
      </div>

      {/* Setup Guide */}
      {hasToken && (
        <div style={S.section}>
          <div style={S.sectionLabel}>📋 GUÍA DE CONFIGURACIÓN</div>

          {steps.map((step, i) => (
            <div key={i} style={S.stepCard} onClick={() => setExpandedStep(expandedStep === i ? null : i)}>
              <div style={S.stepHeader}>
                <div style={S.stepNum}>{step.num}</div>
                <div style={{ flex: 1 }}>
                  <div style={S.stepTitle}>{step.title}</div>
                  <div style={S.stepDesc}>{step.desc}</div>
                </div>
                <span style={{ color: 'var(--tm)', fontSize: 14, transform: expandedStep === i ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }}>▼</span>
              </div>

              {expandedStep === i && i === 1 && (
                <div style={S.stepExpanded}>
                  <div style={S.configItem}>
                    <div style={S.configLabel}>URL</div>
                    <div style={S.configRow}>
                      <code style={S.configCode}>{WEBHOOK_URL}</code>
                      <button style={S.miniCopy} onClick={(e) => { e.stopPropagation(); copyToClipboard(WEBHOOK_URL, 'url'); }}>
                        {copied === 'url' ? '✅' : '📋'}
                      </button>
                    </div>
                  </div>
                  <div style={S.configItem}>
                    <div style={S.configLabel}>Method</div>
                    <code style={S.configCode}>POST</code>
                  </div>
                  <div style={S.configItem}>
                    <div style={S.configLabel}>Headers</div>
                    <div style={S.configRow}>
                      <code style={{...S.configCode, fontSize: 11}}>
                        Authorization: Bearer {token?.substring(0, 12)}...{'\n'}
                        Content-Type: application/json
                      </code>
                      <button style={S.miniCopy} onClick={(e) => { e.stopPropagation(); copyToClipboard(`Authorization: Bearer ${token}\nContent-Type: application/json`, 'headers'); }}>
                        {copied === 'headers' ? '✅' : '📋'}
                      </button>
                    </div>
                  </div>
                  <div style={S.configItem}>
                    <div style={S.configLabel}>JSON Body</div>
                    <div style={S.configRow}>
                      <pre style={{...S.configCode, whiteSpace: 'pre', fontSize: 11, lineHeight: 1.5}}>{jsonBody}</pre>
                      <button style={S.miniCopy} onClick={(e) => { e.stopPropagation(); copyToClipboard(jsonBody, 'body'); }}>
                        {copied === 'body' ? '✅' : '📋'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          ))}

          {/* Download Template */}
          <div style={{ marginTop: 16 }}>
            <button style={S.btnGold} onClick={downloadTemplate}>
              ⬇️ Descargar Template de Configuración (.json)
            </button>
          </div>
        </div>
      )}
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
