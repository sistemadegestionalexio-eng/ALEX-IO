import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import SeoHead from './SeoHead';
import SignupVerification from './SignupVerification';
import { fetchJsonWithApiFallback } from '../api';
import { landingPageContent } from './landing/landingPageContent';
import './landing/LandingPage.css';

// 11 sep 2026: rediseño final del logo pedido por el dueño -- se sacaron
// TODAS las variantes anteriores (badge stacked, ring con degradé cobre,
// circle con object-fit:cover) porque ninguna coincidía con la imagen que
// subió como referencia definitiva. UN solo tratamiento, usado en los 3
// lugares (nav/hero/footer) sin excepción: el lockup real tal cual está
// en el archivo (icono + "ALEX"/"IO", fondo negro ya incluido en el
// propio PNG) recortado en un círculo simple. object-fit:contain (no
// cover) para no recortar el wordmark ancho -- como el fondo del PNG y
// el del contenedor son el mismo negro, el recorte se ve limpio.
//
// 13 sep 2026: a pedido del dueño (siguiendo la Guía de Marca que
// confirma la paleta negro/naranja/crema/gris), se suma un aro fino --
// naranja `#FF6A00`, el color de acento de marca, en vez de blanco/gris.
// `boxSizing:'border-box'` para que el aro quede DENTRO del `size`
// pedido (no lo agranda) y `overflow:hidden` siga recortando la imagen
// contra el mismo círculo.
// 5 nov 2026: acepta `logoUrl`/`borderColor`/`alt` opcionales -- cuando la
// landing detecta que el dominio pertenece a un partner White Label (ver
// fetchBranding() más abajo), estos 3 lugares (nav/hero/footer) muestran
// el logo y el color de marca del partner en vez de los de ALEX IO, sin
// tocar nada más del layout.
const AlexIoLogo = ({ size = 42, logoUrl, borderColor, alt }) => (
  <div
    style={{
      width: `${size}px`,
      height: `${size}px`,
      borderRadius: '50%',
      overflow: 'hidden',
      flexShrink: 0,
      background: '#000000',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      boxSizing: 'border-box',
      border: `${Math.max(2, Math.round(size * 0.035))}px solid ${borderColor || '#FF6A00'}`
    }}
  >
    <img
      src={logoUrl || '/logo-alexio-lockup.png'}
      alt={alt || 'ALEX IO'}
      style={{ width: '78%', height: 'auto', objectFit: 'contain' }}
    />
  </div>
);

// 11 sep 2026: formulario de registro para "closers"/corredores directo en
// la landing, pedido explícito del dueño -- reusa el mismo flujo verificado
// por WhatsApp ya construido (SignupVerification.jsx, con closerTrial=true
// activa Modo Closer automático al crear la cuenta, ver
// server/routes/signupVerification.js). Se envuelve en un contenedor con
// data-theme="dark" fijo (mismo criterio ya usado en Login.jsx, sección 46
// de CLAUDE.md) para que las clases glass-input/glass-btn (definidas por
// tokens de tema en index.css) resuelvan bien, sin depender de la paleta
// de marca fija propia de esta página (--bg/--tx/etc., sección 12 sep
// 2026), que usa una escala de variables CSS distinta.
const CloserTrialSection = ({ brandName = 'ALEX IO' }) => {
  const [whatsappVerificationRequired, setWhatsappVerificationRequired] = useState(null);
  const [doneMsg, setDoneMsg] = useState('');

  useEffect(() => {
    const fetchSignupConfig = async () => {
      try {
        const { data } = await fetchJsonWithApiFallback('/api/auth/signup/config');
        setWhatsappVerificationRequired(!!data?.whatsappVerificationRequired);
      } catch (e) {
        setWhatsappVerificationRequired(false); // fail-safe: no romper la sección si el chequeo falla
      }
    };
    fetchSignupConfig();
  }, []);

  return (
    <section className="section" id="plan-closer" style={{ background: '#0a0a12' }}>
      <div data-theme="dark" style={{ maxWidth: '480px', margin: '0 auto', textAlign: 'center' }}>
        <h2 className="sec-h" style={{ fontSize: 'clamp(28px,4vw,44px)', color: '#fff' }}>
          ¿Te dedicás a hacer campañas con tus leads? <br /><em style={{ color: 'var(--gold)' }}>Probá {brandName} gratis</em>
        </h2>
        <p style={{ color: 'rgba(255,255,255,0.55)', fontSize: '15px', margin: '16px 0 32px', fontFamily: 'var(--ff)' }}>
          Conectá tu propio WhatsApp con un QR y mandá tu primera campaña sin costo.
          Verificamos tu WhatsApp real y te activamos al instante -- sin esperar aprobación.
        </p>

        {doneMsg ? (
          <div className="p-4 rounded-xl text-sm glass" style={{ background: 'rgba(34,197,94,0.1)', color: '#4ade80', border: '1px solid rgba(34,197,94,0.25)' }}>
            {doneMsg}
          </div>
        ) : whatsappVerificationRequired === true ? (
          <div style={{ textAlign: 'left' }}>
            <SignupVerification
              branding={{}}
              closerTrial
              onDone={(msg) => setDoneMsg(msg || '✅ ¡Cuenta creada! Ingresá tu contraseña para iniciar sesión.')}
            />
          </div>
        ) : (
          <a
            href="/login?modo=prueba-gratis"
            className="glass-btn"
            style={{ display: 'inline-block', padding: '18px 44px', fontSize: '15px', textDecoration: 'none' }}
          >
            Empezar mi prueba gratis
          </a>
        )}
      </div>
    </section>
  );
};

// 4 dic 2026: los 3 idiomas que ya tienen URL propia para SEO (hreflang,
// indexación separada) -- fr/de siguen existiendo solo como idioma de
// UI (selector), sin ruta propia todavía, ver día 4+ del plan de 8 días.
const URL_LANGS = ['es', 'en', 'pt'];

const langFromPath = (pathname) => {
  const seg = pathname.split('/').filter(Boolean)[0];
  return URL_LANGS.includes(seg) ? seg : null;
};

const LandingPage = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [lang, setLang] = useState(() => langFromPath(location.pathname) || 'es');
  const [branding, setBranding] = useState(null);

  // 4 dic 2026 -- selector de 3 estilos visuales (Cobalto/Noir/Ambar),
  // mismo patron que el banner "Hecho con VibeCloud" de la propia landing
  // de VibeCloud. Generados con Stitch (ver memoria de la sesion), no con
  // Gemini -- a pedido explicito del dueño. Solo cambia tokens de color de
  // :root (ver LandingPage.css), ningun componente necesita saber que el
  // estilo cambio.
  const [siteStyle, setSiteStyle] = useState(() => {
    try { return localStorage.getItem('alexio_site_style') || 'ambar'; } catch { return 'ambar'; }
  });

  // Si la URL cambia entre /es, /en y /pt (navegación, botón atrás,
  // click en un link hreflang), el idioma mostrado sigue a la URL.
  useEffect(() => {
    const urlLang = langFromPath(location.pathname);
    if (urlLang) setLang(urlLang);
  }, [location.pathname]);

  // El selector de idioma: para es/en/pt (con ruta propia) navega a esa
  // URL, para que la SPA y el SEO queden consistentes. fr/de no tienen
  // ruta propia aún -- se quedan como antes, solo cambian el estado.
  const handleLangChange = (newLang) => {
    if (URL_LANGS.includes(newLang)) {
      navigate(`/${newLang}`);
    } else {
      setLang(newLang);
    }
  };

  // 4 dic 2026 -- día 4 del plan: unifica los 6 CTA de esta página en un
  // solo handler. Mismo motivo que en VerticalLandingPage.jsx (día 2):
  // el widget de chat (`open-alex-chat`) tiene el mensaje de bienvenida
  // hardcodeado en español sin importar el idioma del visitante, así que
  // para en/fr/de/pt se usa el link real de WhatsApp en su lugar. Se
  // mantiene el widget para 'es' (sin cambios, comportamiento ya probado)
  // y para cualquier partner White Label (`branding` seteado) -- el
  // número de WhatsApp de abajo es el de ALEX IO, no el del partner.
  const WA_MESSAGE_BY_LANG = {
    en: "Hi! I'd like to know more about ALEX IO.",
    fr: "Bonjour ! J'aimerais en savoir plus sur ALEX IO.",
    de: 'Hallo! Ich möchte mehr über ALEX IO erfahren.',
    pt: 'Olá! Gostaria de saber mais sobre a ALEX IO.'
  };
  const handleCtaClick = () => {
    if (lang === 'es' || branding) {
      window.dispatchEvent(new CustomEvent('open-alex-chat'));
      return;
    }
    const msg = WA_MESSAGE_BY_LANG[lang] || WA_MESSAGE_BY_LANG.en;
    window.open(`https://wa.me/541151043050?text=${encodeURIComponent(msg)}`, '_blank', 'noopener,noreferrer');
  };

  // 5 nov 2026: a pedido del dueño -- un partner White Label (ej. FEBA)
  // con `custom_domain` configurado ve SU logo/nombre/color acá, no los
  // de ALEX IO.
  //
  // 6 nov 2026 -- fix: el primer intento llamaba sin `?agency=`, asumiendo
  // que el backend podía resolver por `req.hostname`. Eso solo funciona si
  // el dominio del partner apunta DIRECTO al backend. Esta landing es un
  // sitio estático separado (feba.onrender.com) que llama al backend
  // compartido por su URL fija (whatsapp-fullstack-ylsx.onrender.com) --
  // el `Host` que ve el servidor es siempre el del backend, nunca
  // feba.onrender.com, así que `req.hostname` jamás podía matchear.
  // Confirmado con el endpoint real: sin `agency` devolvía
  // `{isWhiteLabel:false}`; con `?agency=feba.onrender.com` devuelve el
  // branding real de FEBA. Fix: pasar el hostname del navegador explícito.
  // Nunca bloquea el render: si falla o tarda, se ve la landing normal de
  // ALEX IO mientras tanto.
  useEffect(() => {
    const hostname = typeof window !== 'undefined' ? window.location.hostname : '';
    if (!hostname) return;
    fetchJsonWithApiFallback(`/api/saas/white-label-config?agency=${encodeURIComponent(hostname)}`)
      .then(({ data }) => { if (data?.isWhiteLabel) setBranding(data); })
      .catch(() => {});
  }, []);

  // El switcher de estilo es promocion propia de ALEX IO/VibeCloud -- un
  // partner White Label (branding activo) nunca lo ve ni cambia sus
  // colores, se queda con el look default que ya tenia.
  useEffect(() => {
    if (branding) return undefined;
    document.documentElement.setAttribute('data-style', siteStyle);
    try { localStorage.setItem('alexio_site_style', siteStyle); } catch {}
    return () => document.documentElement.removeAttribute('data-style');
  }, [siteStyle, branding]);

  const STYLE_LABELS = { cobalto: 'Cobalto', noir: 'Noir', ambar: 'Ámbar' };
  const STYLE_PHOTO = {
    cobalto: { src: '/images/home-style-cobalto.jpg', caption: 'Pensado para inmobiliarias que no pueden perder un lead.' },
    noir: { src: '/images/home-style-noir.jpg', caption: 'Pensado para clínicas estéticas que cuidan cada detalle.' },
    ambar: { src: '/images/home-style-ambar.jpg', caption: 'Pensado para gimnasios que no quieren perder ni un prospecto.' }
  };

  const brandName = branding?.brand_name || 'ALEX IO';
  const brandLogoUrl = branding?.logo_url || null;
  const brandColor = branding?.brand_color || null;
  const brandRootStyle = brandColor ? { '--gold': brandColor, '--gold2': brandColor, '--gold3': brandColor } : undefined;

  // 4 dic 2026: la app pasó de HashRouter a BrowserRouter -- un link de
  // campaña como .../login?modo=prueba-gratis ya es una ruta real que el
  // router matchea directo, no hace falta ninguna red de seguridad acá
  // (la tenía antes, cuando esa misma URL caía siempre en "/" por el hash
  // vacío). Se retira este efecto, que ya no tiene nada que corregir.

  useEffect(() => {
    const handleScroll = () => {
      const nav = document.getElementById('nav');
      nav?.classList.toggle('stuck', window.scrollY > 40);

      // Detect active section
      const sections = ['productos', 'inversion', 'roadmap'];
      const current = sections.find(id => {
        const el = document.getElementById(id);
        if (!el) return false;
        const rect = el.getBoundingClientRect();
        return rect.top <= 120 && rect.bottom >= 120;
      });
      
      document.querySelectorAll('.nav-links a').forEach(a => a.classList.remove('active'));
      if (current) {
        const link = document.querySelector(`.nav-links a[data-sec="${current}"]`);
        link?.classList.add('active');
      }
    };

    window.addEventListener('scroll', handleScroll);

    // Track referral clicks and agency IDs
    const searchParams = new URLSearchParams(window.location.search);
    const refCode = searchParams.get('ref');
    const agencyId = searchParams.get('agency');

    if (refCode) {
      localStorage.setItem('alex_io_ref', refCode);
      fetch((import.meta.env.VITE_API_URL || '') + '/api/partners/click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referralCode: refCode })
      }).catch(err => console.warn('Referral click tracking failed', err));
    }

    if (agencyId) {
      localStorage.setItem('alex_io_agency', agencyId);
    }

    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  const scroll2 = (id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const yOffset = -80; // offset to leave space below fixed nav
    const y = el.getBoundingClientRect().top + window.pageYOffset + yOffset;
    window.scrollTo({ top: y, behavior: 'smooth' });
  };

  const handleEnter = () => navigate('/login');

  // 21 octubre 2026: refactor de estructura -- el diccionario de textos
  // (antes literal acá, ~760 líneas) se movió a landing/landingPageContent.js,
  // mismo contenido exacto, sin ningún cambio de copy.
  const content = landingPageContent;

  // 7 nov 2026: el fix del 5 nov solo reemplazaba el nombre en tagline/logo/
  // footer -- el resto del copy (landingPageContent.js) sigue diciendo
  // "ALEX IO" literal en decenas de strings (títulos, comparativas, FAQ,
  // mensaje del chat demo). Reemplazo genérico recursivo sobre todo el
  // objeto `t`, solo cuando hay branding activo -- no toca el contenido
  // default de ALEX IO.
  const brandifyContent = (node, name) => {
    if (typeof node === 'string') return node.replace(/ALEX IO/g, name);
    if (Array.isArray(node)) return node.map((v) => brandifyContent(v, name));
    if (node && typeof node === 'object') {
      const out = {};
      for (const key in node) out[key] = brandifyContent(node[key], name);
      return out;
    }
    return node;
  };

  const rawT = content[lang] || content['es'];
  const t = branding ? brandifyContent(rawT, brandName) : rawT;

  return (
    <div className="landing-root" style={brandRootStyle}>
      <SeoHead
        title={t.seo.title}
        description={t.seo.description}
        canonical={`https://alexio.online/${URL_LANGS.includes(lang) ? lang : 'es'}`}
        locale={lang}
        alternates={[
          { hreflang: 'es', href: 'https://alexio.online/es' },
          { hreflang: 'en', href: 'https://alexio.online/en' },
          { hreflang: 'pt', href: 'https://alexio.online/pt' },
          { hreflang: 'x-default', href: 'https://alexio.online/es' }
        ]}
        jsonLd={{
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'Organization',
              '@id': 'https://alexio.online/#organization',
              name: brandName,
              url: 'https://alexio.online/',
              description: t.seo.description
            },
            {
              '@type': 'SoftwareApplication',
              name: brandName,
              applicationCategory: 'BusinessApplication',
              operatingSystem: 'Web',
              url: 'https://alexio.online/',
              description: t.seo.description,
              publisher: { '@id': 'https://alexio.online/#organization' },
              offers: [
                { '@type': 'Offer', name: 'Starter', price: '39', priceCurrency: 'USD', url: 'https://alexio.online/#inversion' },
                { '@type': 'Offer', name: 'Pro', price: '147', priceCurrency: 'USD', url: 'https://alexio.online/#inversion' },
                { '@type': 'Offer', name: 'Enterprise', price: '297', priceCurrency: 'USD', url: 'https://alexio.online/#inversion' }
              ]
            },
            // 4 dic 2026: t.faq.items solo existe en el bloque `es` de
            // landingPageContent.js -- antes esto no explotaba en en/fr/de/pt
            // porque el jsonLd entero quedaba gateado a lang==='es' (el bug
            // que este cambio corrige). Ahora que SeoHead recibe jsonLd
            // siempre, el bloque FAQPage se agrega solo cuando hay FAQ real.
            ...(t.faq?.items ? [{
              '@type': 'FAQPage',
              mainEntity: t.faq.items.map(item => ({
                '@type': 'Question',
                name: item.q,
                acceptedAnswer: { '@type': 'Answer', text: item.a }
              }))
            }] : [])
          ]
        }}
      />

      {/* NAV */}
      <nav id="nav">
        <a className="nav-logo" href="#" style={{ display: 'flex', alignItems: 'center', textDecoration: 'none' }}>
          <AlexIoLogo size={48} logoUrl={brandLogoUrl} borderColor={brandColor} alt={brandName} />
        </a>
        <div className="nav-links">
          <div style={{position:'relative', display:'inline-block'}}>
            <select
              value={lang}
              onChange={e => handleLangChange(e.target.value)}
              style={{
                background:'var(--bg2)',
                border:'1px solid var(--gold-mid)',
                borderRadius:'6px',
                color:'var(--gold)',
                fontWeight:'700',
                cursor:'pointer',
                fontSize:'11px',
                letterSpacing:'.08em',
                padding:'6px 10px',
                outline:'none',
              }}
            >
              <option value="es" style={{background:'var(--bg2)',color:'var(--tx)'}}>🇪🇸 ES</option>
              <option value="en" style={{background:'var(--bg2)',color:'var(--tx)'}}>🇺🇸 EN</option>
              <option value="fr" style={{background:'var(--bg2)',color:'var(--tx)'}}>🇫🇷 FR</option>
              <option value="de" style={{background:'var(--bg2)',color:'var(--tx)'}}>🇩🇪 DE</option>
              <option value="pt" style={{background:'var(--bg2)',color:'var(--tx)'}}>🇧🇷 PT</option>
            </select>
          </div>
        </div>
        <div className="nav-r">
          <button className="btn-gd" onClick={handleEnter}>{t.access}</button>
        </div>
      </nav>

      {/* HERO */}
      <section className="hero">
        <div className="hero-grid">
          {/* Columna 1: Texto */}
          <div className="hero-col-left">
            <div className="hero-badge" style={{display:'inline-flex', padding:'8px 18px', border:'1px solid var(--bg3)', borderRadius:'100px', fontFamily:'var(--fm)', fontSize:'11px', color:'var(--tm)', marginBottom:'30px'}}>{t.badge}</div>
            <h1 className="hero-h1">{t.h1[0]}<br/>{t.h1[1]}<br/><em>{t.h1[2]}</em></h1>
            <p className="hero-sub">{t.sub}</p>
            <p className="hero-p">{t.p}</p>
            {t.pMore && <p className="hero-more">{t.pMore}</p>}

            <div className="hero-btns" style={{marginTop:'30px', display:'flex', gap:'14px', flexWrap:'wrap'}}>
              <button 
                className="btn-gd" 
                style={{padding:'18px 44px', fontSize:'14px'}}
                onClick={handleCtaClick}
              >
                {t.btns[0]}
              </button>
              <button className="hbtn-s" onClick={() => scroll2('productos')} style={{padding:'18px 36px', background:'none', border:'1px solid var(--bg3)', borderRadius:'100px', color:'var(--tm)', cursor:'pointer'}}>{t.btns[1]}</button>
            </div>
          </div>

          {/* Columna 2: Robot */}
          <div className="hero-col-center">
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
              <div className="hero-logo-container">
                <AlexIoLogo size={180} logoUrl={brandLogoUrl} borderColor={brandColor} alt={brandName} />
              </div>
              {/* 13 sep 2026: frase de marca de la Guía de Marca -- 3 análisis
                  independientes convergieron solos en este mismo armazón de 3
                  ideas, señal de convergencia real. Va pegada al logo grande,
                  el único lugar de la landing donde el logo es protagonista. */}
              <p style={{
                marginTop: '14px',
                fontFamily: 'var(--ff)',
                fontWeight: 800,
                fontSize: '13px',
                letterSpacing: '0.04em',
                textAlign: 'center',
                color: 'var(--tm)',
                whiteSpace: 'nowrap'
              }}>
                {brandName} <span style={{ color: 'var(--gold)' }}>VENDE</span>. APRENDE. SE CONTROLA.
              </p>
            </div>
          </div>

          {/* Columna 3: Live Inbox (bandeja animada) */}
          <div className="hero-col-right">
            {/* 10 dic 2026: reemplaza el chat único estático por una vista
                tipo "inbox en vivo" (varias conversaciones + la activa +
                badge de métrica flotante + fila de stats), inspirada en la
                bandeja animada de HiperMe!. Contenido aprobado por el
                dueño: escenario de mercado EE.UU. ("Emily Carter"), métrica
                "32% clientes calientes" (no "leads cerrados" -- esa frase
                se descartó por ser una afirmación de ventas inventada). Los
                números de la fila de stats (127 / 94% / CSAT 4.8) son
                ilustrativos, no en vivo -- por eso el badge "Demo" sigue
                presente, igual que en el chat-demo-card anterior. */}
            <div className="demo-chat-card live-inbox-card">
              <div className="inbox-chrome">
                <div className="inbox-chrome-dots">
                  <span></span><span></span><span></span>
                </div>
                <div className="inbox-chrome-label">{t.liveInbox?.inboxLabel}</div>
                <div className="chat-badge">Demo</div>
              </div>
              <div className="inbox-body">
                <div className="inbox-sidebar">
                  {t.liveInbox?.contacts?.map((c, i) => (
                    <div key={i} className={`inbox-contact${c.active ? ' active' : ''}`}>
                      <div className="inbox-contact-avatar">{c.name.charAt(0)}</div>
                      <div className="inbox-contact-info">
                        <div className="inbox-contact-name">{c.name}</div>
                        <div className="inbox-contact-preview">{c.preview}</div>
                      </div>
                      {c.unread && <span className="inbox-dot-unread"></span>}
                      {c.resolved && <span className="inbox-check">✓</span>}
                    </div>
                  ))}
                </div>
                <div className="inbox-conversation">
                  <div className="chat-messages">
                    <div className="chat-bubble user">
                      {t.liveInbox?.contacts?.[0]?.preview}
                    </div>
                    <div className="ai-suggest-tag">✨ {t.liveInbox?.aiTag}</div>
                    <div className="chat-bubble bot">
                      {t.liveInbox?.aiReply}
                    </div>
                  </div>
                </div>
              </div>
              <div className="inbox-metric-badge">{t.liveInbox?.metricBadge}</div>
              <div className="inbox-stats-row">
                {t.liveInbox?.stats?.map((s, i) => (
                  <div key={i} className="inbox-stat">
                    <div className="inbox-stat-value">{s.value}</div>
                    <div className="inbox-stat-label">{s.label}</div>
                  </div>
                ))}
              </div>
              <button
                className="chat-cta-btn"
                onClick={handleCtaClick}
              >
                {t.liveInbox?.cta}
              </button>
            </div>
          </div>
        </div>

        {lang !== 'es' && (
          <div className="hero-mini">
            {t.mini.map((m, i) => (
              <div key={i} className="mini-card">
                <div className="mini-icon">{m.icon}</div>
                <div className="mini-txt">{m.txt}</div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 4 dic 2026 -- reemplaza al mockup de chat duplicado (que a su vez
          había reemplazado una foto generada con Gemini, rechazada por
          parecer "hecha con IA"). Esta foto SÍ fue aprobada: generada con
          Stitch junto con el rediseño de 3 estilos, una foto de negocio
          real y distinta por estilo (Cobalto=inmobiliaria, Noir=clínica
          estética, Ámbar=gimnasio), nunca el producto en sí -- el chat de
          WhatsApp sigue siendo el mockup codeado de siempre, arriba en el
          hero. No se muestra en sitios White Label (branding activo). */}
      {!branding && (
        <section className="style-photo-section">
          <img src={STYLE_PHOTO[siteStyle].src} alt="" className="style-photo-img" />
          <div className="style-photo-caption">{STYLE_PHOTO[siteStyle].caption}</div>
        </section>
      )}

      {lang !== 'es' ? (
        <>
          {/* PRODUCTS / TIMELINE */}
          <section className="section" id="productos">
            <div className="kicker" style={{fontFamily:'var(--fm)', fontSize:'10px', color:'var(--gold)', letterSpacing:'.2em', marginBottom:'18px'}}>{t.kicker1}</div>
            <h2 className="sec-h">{t.secH1[0]}<br/><em>{t.secH1[1]}</em></h2>
            <div className="timeline">
              {t.products.map((p, i) => (
                <div key={i} className={`prod-card ${i === 0 ? 'featured' : ''}`}>
                  <div className="prod-ghost">{p.ghost}</div>
                  <span className="prod-status">{p.status}</span>
                  <div className="prod-title" style={{marginTop:'20px'}}>{p.title}</div>
                  <div className="prod-sub" style={{fontFamily:'var(--fm)', fontSize:'10px', color:'var(--td)', marginBottom:'20px'}}>{p.sub}</div>
                  <p className="prod-tagline" style={{fontSize:'15px', color:'var(--tm)', lineHeight:'1.75', marginBottom:'28px'}}>{p.tag}</p>
                  <div className="prod-feat">
                    {p.feat.map((f, j) => <div key={j} className="pfeat">{f}</div>)}
                  </div>
                </div>
              ))}
            </div>
          </section>
        </>
      ) : (
        <>
          {/* PROBLEMA */}
          <section className="section" id="productos" style={{textAlign:'center'}}>
            <h2 className="sec-h" style={{fontSize:'clamp(30px,4vw,48px)'}}>{t.problem.title}</h2>
            <div style={{display:'flex', justifyContent:'center', gap:'36px', flexWrap:'wrap', margin:'40px 0'}}>
              {t.problem.items.map((it, i) => (
                <div key={i} style={{fontFamily:'var(--ff)', fontWeight:800, fontSize:'20px', color:'var(--tm)'}}>{it}</div>
              ))}
            </div>
            <p style={{fontSize:'18px', fontWeight:700, color:'var(--tx)'}}>{t.problem.line}</p>
          </section>

          {/* LO QUE CAMBIA CON ALEX IO */}
          <section className="section">
            <h2 className="sec-h" style={{textAlign:'center', fontSize:'clamp(30px,4vw,48px)', marginBottom:'48px'}}>{t.changes.title}</h2>
            <div className="hero-mini" style={{maxWidth:'1100px', margin:'0 auto'}}>
              {t.changes.items.map((m, i) => (
                <div key={i} className="mini-card">
                  <div className="mini-icon">{m.icon}</div>
                  <div className="mini-txt">{m.txt}</div>
                </div>
              ))}
            </div>
          </section>

          {/* RESPONDER NO ES LO MISMO QUE VENDER */}
          <section className="section" style={{textAlign:'center', background:'var(--bg2)'}}>
            <h2 className="sec-h" style={{fontSize:'clamp(30px,4vw,48px)', maxWidth:'760px', margin:'0 auto 28px'}}>{t.notSameAsSelling.title}</h2>
            <p style={{fontSize:'16px', color:'var(--tm)', maxWidth:'620px', margin:'0 auto 12px'}}>{t.notSameAsSelling.p1}</p>
            <p style={{fontSize:'16px', color:'var(--tm)', maxWidth:'620px', margin:'0 auto 28px'}}>{t.notSameAsSelling.p2}</p>
            <p style={{fontSize:'18px', fontWeight:800, color:'var(--tx)', margin:0}}>{t.notSameAsSelling.p3}</p>
            <p style={{fontSize:'18px', fontWeight:800, color:'var(--gold)', margin:0}}>{t.notSameAsSelling.p4}</p>
          </section>

          {/* IA GRATIS DE WHATSAPP VS ALEX IO */}
          <section className="section">
            <h2 className="sec-h" style={{textAlign:'center', fontSize:'clamp(30px,4vw,48px)', marginBottom:'48px'}}>{t.freeAiComparison.title}</h2>
            <div style={{display:'flex', flexDirection:'column', gap:'18px', maxWidth:'820px', margin:'0 auto'}}>
              {t.freeAiComparison.rows.map((row, i) => (
                <div key={i} className="compare-row">
                  <div className="compare-no">❌ {row.no}</div>
                  <div className="compare-si">✅ {row.si}</div>
                </div>
              ))}
            </div>
            <p style={{textAlign:'center', fontSize:'18px', fontWeight:800, marginTop:'40px'}}>{t.freeAiComparison.closing}</p>
          </section>

          {/* DEMO EN TIEMPO REAL */}
          <section className="section" style={{textAlign:'center', background:'var(--bg2)'}}>
            <h2 className="sec-h" style={{fontSize:'clamp(30px,4vw,48px)', marginBottom:'32px'}}>{t.liveDemo.title}</h2>
            <p style={{fontSize:'16px', color:'var(--tm)', maxWidth:'560px', margin:'0 auto 10px', fontStyle:'italic'}}>{t.liveDemo.client}</p>
            <p style={{fontSize:'16px', color:'var(--tx)', maxWidth:'560px', margin:'0 auto 28px', fontWeight:600}}>{t.liveDemo.bot}</p>
            <p style={{fontSize:'18px', fontWeight:800, color:'var(--gold)'}}>{t.liveDemo.line}</p>
          </section>

          {/* LO QUE TENÉS DESDE EL PRIMER DÍA */}
          <section className="section">
            <h2 className="sec-h" style={{textAlign:'center', fontSize:'clamp(30px,4vw,48px)', marginBottom:'40px'}}>{t.fromDayOne.title}</h2>
            <div style={{display:'grid', gridTemplateColumns:'repeat(auto-fit, minmax(240px, 1fr))', gap:'20px', maxWidth:'1000px', margin:'0 auto'}}>
              {t.fromDayOne.items.map((it, i) => (
                <div key={i} className="mini-card" style={{alignItems:'center', textAlign:'center'}}>
                  <div className="mini-txt">{it}</div>
                </div>
              ))}
            </div>
          </section>

          {/* ROI */}
          <section className="section" style={{textAlign:'center', background:'var(--bg2)'}}>
            <h2 className="sec-h" style={{fontSize:'clamp(32px,5vw,56px)', maxWidth:'820px', margin:'0 auto 24px'}}>{t.roi.h}</h2>
            <p style={{fontSize:'17px', color:'var(--tm)', maxWidth:'560px', margin:'0 auto'}}>{t.roi.p}</p>
          </section>

          {/* FAQ */}
          <section className="section" id="preguntas-frecuentes">
            <h2 className="sec-h" style={{textAlign:'center', fontSize:'clamp(30px,4vw,48px)', marginBottom:'48px'}}>{t.faq.title}</h2>
            <div style={{display:'flex', flexDirection:'column', gap:'28px', maxWidth:'780px', margin:'0 auto'}}>
              {t.faq.items.map((item, i) => (
                <div key={i} className="faq-item">
                  <h3 style={{fontSize:'17px', marginBottom:'8px'}}>{item.q}</h3>
                  <p style={{fontSize:'14px', color:'var(--tm)', lineHeight:'1.7'}}>{item.a}</p>
                </div>
              ))}
            </div>
          </section>
        </>
      )}

      {/* INVERSIÓN / PLANES */}
      <section className="section" id="inversion">
        <div style={{ marginBottom: '64px', textAlign: 'center' }}>
          {t.pricing.promoBadge && (
            <div className="promo-badge">
              {t.pricing.promoBadge}
            </div>
          )}
          <h2 className="sec-h" style={{ fontSize: 'clamp(36px, 5vw, 64px)' }}>
            {t.pricing.title.split(' — ')[0]} <br/>
            <em>{t.pricing.title.split(' — ')[1]}</em>
          </h2>
          <p style={{ color: 'var(--tm)', fontSize: '15px', marginTop: '10px' }}>{t.pricing.sub}</p>
          {t.pricing.freeNote && (
            <p style={{ color: 'var(--tm)', fontSize: '14px', marginTop: '8px', fontWeight: 600 }}>{t.pricing.freeNote}</p>
          )}
          {t.pricing.setupNote && (
            <p style={{ color: 'var(--gold)', fontSize: '14px', marginTop: '8px', fontWeight: 700 }}>{t.pricing.setupNote}</p>
          )}
        </div>
        
        <div className="pricing-grid">
          {t.pricing.plans.map((p, idx) => (
            <div key={idx} className={`price-card ${idx === 1 ? 'featured' : ''}`}>
              {idx === 1 && <div className="price-badge blue">{t.pricing.recommended}</div>}
              <div className="price-header">
                <div className="price-title">{p.title}</div>
                <div className="price-amount">
                  {p.promoPrice ? (
                    <>
                      <span style={{ textDecoration: 'line-through', opacity: 0.5, fontSize: '0.5em', marginRight: '8px' }}>${p.price}</span>
                      ${p.promoPrice}<span>{t.pricing.perMonth}</span>
                    </>
                  ) : (
                    <>${p.price}<span>{t.pricing.perMonth}</span></>
                  )}
                </div>
                {p.promoPrice && t.pricing.promoEndNote && (
                  <div style={{ fontSize: '11px', color: 'var(--gold)', fontWeight: 700, marginTop: '2px' }}>{t.pricing.promoEndNote}</div>
                )}
                <div className="price-limit">{t.pricing.limit} <strong>{p.limitNum}</strong> {t.pricing.convs} <small>{t.pricing.limitDesc}</small></div>
              </div>
              <p className="price-desc">{p.desc}</p>
              <ul className="price-features">
                {p.features.map((feat, fIdx) => (
                  <li key={fIdx} className="price-feature">{feat}</li>
                ))}
              </ul>
              <button className="price-btn" onClick={handleCtaClick}>
                {t.pricing.cta}
              </button>
            </div>
          ))}
        </div>
      </section>

      {lang !== 'es' ? (
        <>
          {/* ROADMAP */}
          <section className="section" id="roadmap">
            <div style={{display:'flex', justifyContent:'space-between', alignItems:'flex-end', marginBottom:'64px'}}>
              <h2 className="sec-h">Roadmap <em>{t.roadmap.h.split(' ')[1]}</em></h2>
              <div style={{textAlign:'right'}}>
                <div style={{fontFamily:'var(--fm)', fontSize:'10px', color:'var(--td)'}}>{t.roadmap.date}</div>
              </div>
            </div>
            <div className="roadmap-phases">
              {t.roadmap.phases.map((ph, i) => (
                <div key={i} className="rphase">
                  <div className="rphase-ghost">{ph.ghost}</div>
                  <div className="rphase-tag">{ph.tag}</div>
                  <div className="rphase-week" style={{fontFamily:'var(--fm)', fontSize:'10px', color:'var(--td)', marginBottom:'16px'}}>{ph.week}</div>
                  <div className="rphase-title" style={{fontFamily:'var(--ff)', fontSize:'20px', fontWeight:'900', marginBottom:'12px'}}>{ph.title}</div>
                  <div className="rphase-items">
                    {ph.items.map((item, j) => <div key={j} style={{fontSize:'10px', color:'var(--td)', marginBottom:'4px'}}>• {item}</div>)}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* CTA */}
          <section className="section" style={{textAlign:'center', background:'var(--bg2)'}}>
            <h2 className="sec-h" style={{fontSize:'clamp(52px,7vw,96px)'}}>{t.cta.h}</h2>
            <p className="cta-p" style={{fontSize:'17px', color:'var(--tm)', maxWidth:'500px', margin:'40px auto'}}>{t.cta.p}</p>
            <button className="btn-gd" style={{padding:'18px 44px', fontSize:'15px'}} onClick={handleCtaClick}>{t.cta.btn}</button>
          </section>
        </>
      ) : (
        <>
          {/* ¿POR QUÉ ALEX IO? */}
          <section className="section" id="roadmap" style={{textAlign:'center'}}>
            <h2 className="sec-h" style={{fontSize:'clamp(30px,4vw,48px)'}}>{t.whyAlex.title}</h2>
            <p style={{fontSize:'17px', color:'var(--tm)', marginTop:'20px'}}>{t.whyAlex.p1}</p>
            <p style={{fontSize:'17px', color:'var(--tm)', marginBottom:'20px'}}>{t.whyAlex.p2}</p>
            <p style={{fontSize:'20px', fontWeight:800}}>{t.whyAlex.p3}</p>
          </section>

          {/* URGENCIA + CIERRE */}
          <section className="section" style={{textAlign:'center', background:'var(--bg2)'}}>
            <p style={{fontSize:'18px', fontWeight:700, maxWidth:'620px', margin:'0 auto 24px'}}>{t.closing.p1}</p>
            <p style={{fontSize:'16px', color:'var(--tm)', maxWidth:'560px', margin:'0 auto 4px'}}>{t.closing.p2}</p>
            <p style={{fontSize:'16px', color:'var(--tm)', maxWidth:'560px', margin:'0 auto 32px'}}>{t.closing.p3}</p>
            <button className="btn-gd" style={{padding:'18px 44px', fontSize:'15px'}} onClick={handleCtaClick}>{t.closing.btn}</button>
            <p style={{fontSize:'14px', fontWeight:800, color:'var(--gold)', marginTop:'36px', fontFamily:'var(--fm)', letterSpacing:'.02em'}}>{t.closing.tagline}</p>
          </section>

          <CloserTrialSection brandName={brandName} />
        </>
      )}

      {/* FOOTER */}
      <footer style={{padding:'48px 5vw', borderTop:'1px solid var(--b2)', display:'flex', flexDirection:'column', gap:'20px', alignItems:'center', background:'var(--bg)', textAlign:'center'}}>
        <div style={{display:'flex', justifyContent:'space-between', width:'100%', alignItems:'center', flexWrap:'wrap', gap:'16px'}}>
          <div className="foot-logo" style={{ display: 'flex', alignItems: 'center' }}>
            <AlexIoLogo size={38} logoUrl={brandLogoUrl} borderColor={brandColor} alt={brandName} />
          </div>
          <div style={{display:'flex', gap:'20px', flexWrap:'wrap', justifyContent:'center'}}>
            {/* 4 dic 2026 -- día 4: las etiquetas siguen al idioma de la
                página (antes decían "Política de Privacidad" también para
                en/fr/de/pt); los documentos en sí solo existen en español
                hoy -- no se tradujo el contenido legal, solo el link. */}
            <a href="/politicadeprivacidad/" style={{color:'var(--tm)', textDecoration:'none', fontSize:'11px', transition:'color .2s'}} onMouseEnter={e=>e.target.style.color='var(--gold)'} onMouseLeave={e=>e.target.style.color='var(--tm)'}>{t.footer.privacy}</a>
            <a href="/condicionesdelservicio/" style={{color:'var(--tm)', textDecoration:'none', fontSize:'11px', transition:'color .2s'}} onMouseEnter={e=>e.target.style.color='var(--gold)'} onMouseLeave={e=>e.target.style.color='var(--tm)'}>{t.footer.terms}</a>
            <a href="/eliminaciondedatosdelusuario/" style={{color:'var(--tm)', textDecoration:'none', fontSize:'11px', transition:'color .2s'}} onMouseEnter={e=>e.target.style.color='var(--gold)'} onMouseLeave={e=>e.target.style.color='var(--tm)'}>{t.footer.dataDeletion}</a>
          </div>
          <div style={{fontFamily:'var(--fm)', fontSize:'9px', color:'var(--td)'}}>© 2026 {branding ? brandName : 'ALEX IO SYSTEMS'}</div>
        </div>
      </footer>

      {!branding && (
        <div className="style-banner">
          <span>Esta web está hecha con VibeCloud. Pruébala en estilo:</span>
          <div className="style-pills">
            {['cobalto', 'noir', 'ambar'].map((s) => (
              <button
                key={s}
                type="button"
                className={`style-pill${siteStyle === s ? ' active' : ''}`}
                onClick={() => setSiteStyle(s)}
              >
                {STYLE_LABELS[s]}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};

export default LandingPage;
