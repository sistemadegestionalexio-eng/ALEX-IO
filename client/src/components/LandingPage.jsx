import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import SeoHead from './SeoHead';
import SignupVerification from './SignupVerification';
import { fetchJsonWithApiFallback } from '../api';

// Logo lockup real (icono + wordmark "ALEX IO"), reemplaza el circulo
// "Neural Command" viejo -- ver /public/logo-alexio-lockup.png (nav/footer,
// horizontal, con wordmark) y /public/logo-alexio-icon.png (solo el icono,
// para el centerpiece del hero).
// 11 sep 2026: `circle` fuerza el badge redondo pedido explícitamente por
// el dueño (mismo espíritu que el viejo circulo "Neural Command", pero con
// el icono/marca actual) -- recorta el ícono cuadrado en un círculo real
// vía un contenedor de igual ancho/alto + object-fit:cover, en vez de solo
// redondear las esquinas del rectángulo (lo que antes daba una píldora,
// no un círculo).
// 15 sep 2026 (v2, con segunda captura de referencia más precisa): `ring`
// es el logo real de nav/footer -- círculo negro con el lockup horizontal
// real (ícono + wordmark "ALEX IO" lado a lado, mismo PNG de siempre) y un
// anillo/borde en degradé cobre alrededor, tal cual la referencia. Se arma
// con 2 círculos anidados (el de afuera es el color del anillo, el de
// adentro es negro con un padding = grosor del anillo) en vez del truco de
// doble-background-gradient -- más simple y más fácil de leer.
const AlexIoLogo = ({ size = 42, iconOnly = false, circle = false, ring = false }) => {
  const src = iconOnly ? '/logo-alexio-icon.png' : '/logo-alexio-lockup.png';
  const ratio = iconOnly ? 300 / 360 : 1013 / 360; // ancho/alto reales de cada asset

  // 15 sep 2026 (v3): el centerpiece del hero (`iconOnly circle`) quedó
  // con el mismo problema que el nav/footer tenían antes de la última
  // vuelta -- object-fit:cover en un PNG que no es perfectamente cuadrado
  // recorta el ícono justo al borde del círculo (antena/burbuja pegadas
  // al aro), sin aire. Mismo tratamiento `ring` de nav/footer, pero con
  // el ícono solo (sin el wordmark ancho, que no entra bien a esa escala)
  // y con padding real vía object-fit:contain en vez de cover.
  if (ring) {
    const ringWidth = Math.max(3, size * 0.06);
    return (
      <div
        style={{
          width: `${size}px`,
          height: `${size}px`,
          borderRadius: '50%',
          background: 'linear-gradient(135deg, #8a4a1f 0%, #e8975a 45%, #8a4a1f 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
          padding: `${ringWidth}px`,
          boxSizing: 'border-box'
        }}
      >
        <div
          style={{
            width: '100%',
            height: '100%',
            borderRadius: '50%',
            background: '#000000',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden'
          }}
        >
          <img
            src={iconOnly ? '/logo-alexio-icon.png' : '/logo-alexio-lockup.png'}
            alt="ALEX IO"
            style={iconOnly
              ? { width: '58%', height: '58%', objectFit: 'contain' }
              : { width: '76%', height: 'auto', objectFit: 'contain' }}
          />
        </div>
      </div>
    );
  }

  if (circle) {
    return (
      <div style={{ width: `${size}px`, height: `${size}px`, borderRadius: '50%', overflow: 'hidden', flexShrink: 0 }}>
        <img src={src} alt="ALEX IO" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      </div>
    );
  }

  return (
    <img
      src={src}
      alt="ALEX IO"
      style={{ height: `${size}px`, width: `${size * ratio}px`, flexShrink: 0, objectFit: 'contain', borderRadius: iconOnly ? `${size * 0.18}px` : `${size * 0.22}px` }}
    />
  );
};

// 11 sep 2026: formulario de registro para "closers"/corredores directo en
// la landing, pedido explícito del dueño -- reusa el mismo flujo verificado
// por WhatsApp ya construido (SignupVerification.jsx, con closerTrial=true
// activa Modo Closer automático al crear la cuenta, ver
// server/routes/signupVerification.js). Se envuelve en un contenedor con
// data-theme="dark" fijo (mismo criterio ya usado en Login.jsx, sección 46
// de CLAUDE.md) para que las clases glass-input/glass-btn (definidas por
// tokens de tema en index.css) resuelvan bien sin depender del toggle
// claude-light/claude-dark propio de esta página, que usa una escala de
// variables CSS distinta.
const CloserTrialSection = () => {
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
          ¿Te dedicás a hacer campañas con tus leads? <br /><em style={{ color: 'var(--gold)' }}>Probá ALEX IO gratis</em>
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
            href="/#/login?modo=prueba-gratis"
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

const LandingPage = () => {
  const navigate = useNavigate();
  const [theme, setTheme] = useState('claude-light');
  const [lang, setLang] = useState('es');

  // 15 sep 2026: la app usa HashRouter -- un link de campaña compartido
  // como path plano (.../login?modo=prueba-gratis, sin el # antes de
  // /login) hace que el router nunca vea esa ruta (hash vacío = "/") y
  // esta misma LandingPage es lo que termina renderizando. Red de
  // seguridad: si alguien llega así (ads viejos, alguien tipeando la URL
  // a mano), se redirige una sola vez al formato correcto con hash.
  useEffect(() => {
    if (window.location.hash) return; // ya viene con hash, nada que arreglar
    const plainParams = new URLSearchParams(window.location.search);
    if (plainParams.get('modo') === 'prueba-gratis') {
      window.location.replace('/#/login?modo=prueba-gratis');
    }
  }, []);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    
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
  }, [theme]);

  const toggleTheme = () => setTheme(theme === 'claude-light' ? 'claude-dark' : 'claude-light');
  
  const scroll2 = (id) => {
    const el = document.getElementById(id);
    if (!el) return;
    const yOffset = -80; // offset to leave space below fixed nav
    const y = el.getBoundingClientRect().top + window.pageYOffset + yOffset;
    window.scrollTo({ top: y, behavior: 'smooth' });
  };

  const handleEnter = () => navigate('/login');

  const content = {
    es: {
      seo: {
        title: 'Chatbot de WhatsApp con IA para tu negocio | ALEX IO',
        description: 'Agente de ventas con IA para WhatsApp: responde, agenda, cotiza y hace seguimiento. Más de 400 negocios ya lo usan. Probá gratis.',
        canonical: 'https://alexio.online/'
      },
      badge: 'Más de 400 negocios ya automatizaron sus ventas con ALEX IO',
      h1: ['Cada mensaje sin respuesta', 'es un cliente que se va', 'con tu competencia.'],
      sub: 'ALEX IO responde, califica y cierra clientes en WhatsApp, Instagram y Email — las 24 horas, sin que toques nada.',
      p: 'La IA gratis de WhatsApp contesta catálogo. ALEX IO vende, agenda y hace seguimiento.',
      btns: ['Quiero automatizar mis ventas', 'Ver cómo funciona en 2 minutos →'],
      problem: {
        title: 'Lo que pasa cuando no respondés a tiempo',
        items: ['El cliente se enfría', 'Compra en otro lado', 'Nunca vuelve'],
        line: 'No es falta de leads. Es falta de respuesta.'
      },
      changes: {
        title: 'Lo que cambia con ALEX IO',
        items: [
          { icon: '⚡', txt: 'Responde en segundos, no en horas' },
          { icon: '📈', txt: 'Detecta quién está listo para comprar' },
          { icon: '📅', txt: 'Agenda citas automáticamente' },
          { icon: '🌐', txt: 'Responde en el idioma del cliente' },
          { icon: '🧠', txt: 'Aprende de cada conversación cada 6 horas — vos aprobás cada mejora antes de que se aplique' }
        ]
      },
      notSameAsSelling: {
        title: 'Responder no es lo mismo que vender',
        p1: 'La mayoría de las herramientas solo contestan mensajes.',
        p2: 'ALEX IO analiza cada conversación, detecta intención de compra y actúa en el momento exacto para cerrar la venta.',
        p3: 'Porque no se trata de responder más rápido.',
        p4: 'Se trata de convertir mejor.'
      },
      freeAiComparison: {
        title: '¿Ya tenés la IA gratis de WhatsApp? Probá esto',
        rows: [
          { no: 'No arma un perfil de cliente — cada conversación empieza de cero.', si: 'ALEX IO tiene CRM nativo con historial y score de 0 a 100 por conversación.' },
          { no: 'No hace seguimiento a un lead que preguntó y no cerró.', si: 'ALEX IO tiene 19 disparadores de seguimiento en 3 fases.' },
          { no: 'No traduce ni ejecuta una acción en el idioma del cliente.', si: 'ALEX IO detecta el idioma de cada cliente y responde y actúa en el mismo.' },
          { no: 'Si el celular del negocio se queda sin batería, deja de contestar.', si: 'ALEX IO corre en la nube, con redundancia de canal y de servidor — nunca se cae.' }
        ],
        closing: 'Contestar no es lo mismo que vender.'
      },
      liveDemo: {
        title: 'Demo en tiempo real',
        client: 'Cliente: "Hola, ¿cuánto cuesta?"',
        bot: 'ALEX IO: responde en segundos, califica, recomienda plan y agenda.',
        line: 'Mientras vos no estabas… la venta ya empezó.'
      },
      fromDayOne: {
        title: 'Lo que tenés desde el primer día',
        items: [
          'CRM con cada lead organizado, con score y próxima acción.',
          'Seguimiento automático de leads que no cerraron — 19 disparadores en 3 fases.',
          'Nunca se cae — redundancia de modelo de IA, canal y servidor.',
          'Detecta el idioma de cada cliente y responde en el mismo.'
        ]
      },
      roi: {
        h: '¿Cuántas ventas necesitás para que ALEX IO se pague solo?',
        p: 'Si un cliente nuevo vale $200 para tu negocio, ALEX IO se paga con el primer cliente del mes. El resto es ganancia pura.'
      },
      faq: {
        title: 'Preguntas frecuentes',
        items: [
          {
            q: '¿Qué chatbot de WhatsApp con IA conviene para una pyme?',
            a: 'Depende del volumen y de si necesitás CRM. Para un negocio chico y de un solo canal, la IA nativa y gratuita de WhatsApp (lanzada por Meta en 2026) puede alcanzar. Para un negocio con varios canales, seguimiento de leads y necesidad de agenda o cotización automática, sistemas como ALEX IO agregan CRM con scoring, multicanal real y cotización en PDF con precios reales — funciones que la IA gratuita de WhatsApp no tiene documentadas hoy.'
          },
          {
            q: '¿La IA gratis de WhatsApp de Meta reemplaza a un chatbot pago?',
            a: 'Para catálogos simples y consultas de horario, sí puede alcanzar. No hay evidencia pública de que arme un perfil de cliente con historial, haga seguimiento a leads fríos, o traduzca y ejecute una acción compuesta en el idioma del cliente — ahí es donde un sistema pago con CRM agrega valor.'
          },
          {
            q: '¿Cuánto cuesta un chatbot de WhatsApp con IA?',
            a: 'Varía mucho según el proveedor y la unidad de medida (mensajes, conversaciones o contactos activos no son lo mismo). Como referencia: ALEX IO va de US$39 a US$297 por mes según volumen; otros proveedores del mercado van de US$25 a más de US$300 mensuales, algunos con costo de IA facturado aparte.'
          },
          {
            q: 'Si el celular del negocio se queda sin batería, ¿el chatbot de WhatsApp sigue funcionando?',
            a: 'Depende del sistema. Una app de WhatsApp Business corriendo atada a un celular puede pausarse si ese teléfono se queda sin batería o conexión. Sistemas con redundancia de conexión (API oficial más proveedores alternativos corriendo en paralelo, como ALEX IO) no dependen de un único dispositivo prendido.'
          },
          {
            q: '¿Un chatbot de WhatsApp con IA puede agendar turnos de verdad, sin un menú numerado?',
            a: 'La mayoría de los bots de agenda funcionan con un menú rígido ("respondé 1, 2 o 3") que corta el tono natural de la conversación. ALEX IO consulta la disponibilidad real de cada servicio y profesional, y confirma el turno dentro de la misma charla, siguiendo el prompt y las preguntas propias del negocio en vez de saltar a un flujo genérico.'
          },
          {
            q: '¿Un chatbot de WhatsApp puede armar una cotización o presupuesto automático?',
            a: 'Sí, si tiene un catálogo de precios propio cargado. ALEX IO calcula el total con matemática exacta (no lo estima la IA, para evitar errores de cálculo) a partir de los precios reales que el negocio configura, y entrega el presupuesto como PDF directo en el mismo chat, en cualquier canal conectado.'
          }
        ]
      },
      whyAlex: {
        title: '¿Por qué ALEX IO?',
        p1: 'Porque no necesitás más herramientas.',
        p2: 'Necesitás resultados.',
        p3: 'Más velocidad. Más control. Más ventas.'
      },
      closing: {
        p1: 'Tus clientes no van a esperar. Van a comprarle a alguien que sí responde.',
        p2: 'No necesitás más leads. Necesitás convertir los que ya tenés.',
        p3: 'ALEX IO lo hace por vos.',
        btn: 'Quiero automatizar mis ventas ahora',
        tagline: 'ALEX IO — IA que no solo responde. Vende.'
      },
      access: 'Comienza Ahora',
      pricing: {
        promoBadge: '🔥 Precios de lanzamiento',
        title: '🔥 Precios — de lanzamiento',
        sub: 'Cupos limitados al precio de lanzamiento. El precio sube cuando se completen los primeros 100 clientes.',
        recommended: 'Más elegido',
        perMonth: '/mes',
        limit: 'hasta',
        limitDesc: 'mensajes/mes por canal',
        convs: 'mensajes',
        cta: 'Empezar ahora',
        plans: [
          {
            title: 'Starter',
            price: '39',
            limitNum: '1.500',
            desc: 'Para profesionales y negocios chicos que quieren automatizar sus primeros canales.',
            features: [
              '1 Bot de IA con conocimiento de tu negocio',
              'Canal: WhatsApp (Baileys)',
              'Base de conocimientos propia (RAG)',
              'Soporte por email'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            limitNum: '15.000',
            desc: 'Para negocios en crecimiento que necesitan centralizar canales y cerrar más ventas.',
            features: [
              'Hasta 5 Bots de IA activos',
              'Canales: WhatsApp (Baileys) + Discord + Telegram + Email',
              'CRM nativo con lead scoring automático',
              'Auditoría inteligente en segundo plano',
              'Soporte prioritario 24/7',
              'ALEX Inclusive incluido cuando esté disponible'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            limitNum: '40.000',
            desc: 'Para operaciones a gran escala con múltiples bots, equipos y clientes propios.',
            features: [
              '5 Bots de IA activos',
              'Todos los conectores: WhatsApp oficial, Instagram, Messenger, Telegram, Discord, LINE, Kakao, TikTok, WebChat y SMS',
              'Agente de Seguimiento automático (leads fríos, calientes, turnos sin confirmar y más)',
              'Campañas de Growth masivas con protección anti-baneo',
              'Agente de Voz — llamadas telefónicas reales con IA',
              'Dialer saliente de IA para ventas y cobranzas',
              'Bot activo en grupos de WhatsApp',
              'Shadow Audit avanzado con Claude',
              'API de White Label para revendedores',
              'Account Manager dedicado'
            ]
          }
        ]
      },
      chatDemo: {
        status: 'En línea ahora',
        msg1: 'Hola! Soy ALEX IO. ¿En qué puedo ayudarte hoy?',
        msg2: '¿Cuánto cuesta? Tengo una tienda online',
        msg3: 'Para una tienda online, el plan Pro a $147/mes es perfecto. Incluye WhatsApp, Discord, Telegram, Email y CRM. ¿Querés verlo en acción?',
        input: 'Escribí tu pregunta...',
        cta: 'HABLAR CON ALEX IO AHORA'
      }
    },
    en: {
      badge: 'Over 400 businesses already automated their sales with ALEX IO',
      h1: ['Every unanswered message', 'is a customer leaving', 'for your competitor.'],
      sub: 'ALEX IO answers, qualifies and closes customers on WhatsApp, Instagram and Email — 24 hours a day, without you touching anything.',
      p: 'ALEX IO answers, qualifies, and converts customers automatically on WhatsApp and social media, 24/7.',
      mini: [
        { icon: '⚡', txt: 'Responds in seconds, not hours' },
        { icon: '📈', txt: 'Qualifies leads and schedules appointments automatically' },
        { icon: '👥', txt: 'Closes sales while you sleep' },
        { icon: '🌐', txt: 'Detects each customer language and responds in it' }
      ],
      btns: ['I want to automate my sales', 'See how it works in 2 minutes →'],
      kicker1: 'Product Vision · 2025–2026',
      secH1: ['One single brain.', 'Three products.'],
      products: [
        { 
          ghost: 'IO', 
          status: '● In production', 
          title: 'ALEX IO', 
          sub: 'Commercial Automation · Sales · CRM', 
          tag: 'The first AI assistant that answers, qualifies and closes customers on WhatsApp, Instagram and Email without you touching anything.', 
          feat: [
            'Responds with the real knowledge of your business — never invents',
            'WhatsApp, Instagram, Facebook, TikTok and Email from a single panel',
            'Native CRM: each lead with score, history and next action',
            'Background auditing — detects errors before you do',
            'Detects the language of your customer and responds in it, naturally',
            'Never goes down — automatic redundancy without intervention'
          ], 
          pct: '100%' 
        },
        { 
          ghost: 'IN', 
          status: '● In production', 
          title: 'ALEX Inclusive', 
          sub: 'Universal accessibility · AIO Engine', 
          tag: 'The first AI that assists those whom everyone ignores. Over 20 million people in Latin America with hearing loss, speech problems or motor difficulties use WhatsApp every day. Most bots frustrate them. ALEX Inclusive detects and adapts — without the user saying anything or the business configuring anything.', 
          feat: [
            'For deaf people: automatic text mode, no audio',
            'For motor difficulties: quick replies generated by AI',
            'For seniors: simple tone, short answers',
            'Sign language avatar (Hand Talk SDK · In development)',
            'Adaptive profile that learns in silence',
            'LSA in development — ANDIS · CILSA as partners'
          ], 
          pct: '100%' 
        },
        { 
          ghost: 'NP', 
          status: '● In production', 
          title: 'ALEX Predictive', 
          sub: 'Sales intelligence · Lead scoring', 
          tag: 'Your bot already responds. Now it will also know who is ready to buy. Every conversation has buying signals that no one is reading today. ALEX Predictive detects them in real-time and alerts you before the lead cools down.', 
          feat: [
            'Purchase intent score from 1 to 10 per conversation',
            'Immediate alert when the close probability exceeds 65%',
            'Exact message suggested to close the sale at that moment',
            'Drop-off point analysis — you know where the sale is lost',
            'Natively integrated — no setup when available'
          ], 
          pct: '100%' 
        }
      ],
      demo: { kicker: 'Live Demo', h: 'Talk with ALEX now.', p: 'Test how ALEX qualifies leads in real-time. Answer the questions and see how the intelligent diagnostic system works.', btn: 'Start AI Diagnostic →' },
      roadmap: { 
        h: 'Roadmap v2', 
        date: 'In development', 
        phases: [
          { ghost: '01', tag: 'Phase 01', week: 'Weeks 1–2 · Supabase', title: 'Adaptive Foundations', items: ['User preferences', 'Interaction logs', 'Accessibility events'] },
          { ghost: '02', tag: 'Phase 02', week: 'Weeks 3–4 · Detection', title: 'Detection Layer', items: ['Whisper STT', 'Language detection', 'Behavior tracker'] },
          { ghost: '03', tag: 'Phase 03', week: 'Weeks 5–6 · AIO Engine', title: 'AIO Engine', items: ['Format selector', 'Contextual response', 'Premium TTS'] },
          { ghost: '04', tag: 'Phase 04', week: 'Weeks 7–8 · Sign', title: 'Sign Language', items: ['Hand Talk SDK', 'ASL / LIBRAS / LSA', 'Partner ANDIS · CILSA'] },
          { ghost: '05', tag: 'Phase 05', week: 'Weeks 9–10 · Market Intelligence', title: 'ALEX Market Intel', items: ['Product feasibility analysis with AI', 'Market potential score (0–100)', 'Automatic benchmarking vs competitors', 'Demand forecasting by segment'] },
          { ghost: '06', tag: 'Phase 06', week: 'Weeks 11–12 · Ecosystem', title: 'Partner Network', items: ['Integration with Apollo.io (275M+ B2B contacts)', 'Integration with Hunter.io (verified emails)', 'Leads with email, website and WhatsApp included', 'Direct sync to ALEX IO CRM'] }
        ]
      },
      cta: { 
        h: 'How many more sales do you need for ALEX IO to pay for itself?', 
        p: 'If a new customer is worth $200 to your business, ALEX IO pays for itself with the first customer of the month. The rest is pure profit.', 
        btn: 'I want to automate my sales now' 
      },
      access: 'Get Started',
      pricing: {
        promoBadge: '🔥 Launch pricing',
        title: '🔥 Prices — Launch pricing',
        sub: 'Last spots with 50% discount. The price goes up when the first 100 customers are filled. ⏳ 23 spots left at launch price',
        recommended: 'Most chosen',
        perMonth: '/mo',
        limit: 'up to',
        limitDesc: 'messages/month per channel',
        convs: 'messages',
        cta: 'Get Started Now',
        plans: [
          {
            title: 'Starter',
            price: '39',
            limitNum: '1,500',
            desc: 'For professionals and small businesses looking to automate their first channels.',
            features: [
              '1 Active AI Bot',
              'Channel: WhatsApp (Baileys)',
              'Own Knowledge Base (RAG)',
              'Standard email support'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            limitNum: '15,000',
            desc: 'For growing businesses that need to centralize channels and close more sales.',
            features: [
              'Up to 5 Active AI Bots',
              'Channels: WhatsApp (Baileys) + Discord + Telegram + Email',
              'Native CRM with auto lead scoring',
              'Intelligent background auditing',
              '24/7 priority support',
              'ALEX Inclusive included when available'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            limitNum: '40,000',
            desc: 'For large-scale operations with multiple bots, teams and own clients.',
            features: [
              'Up to 10 Active AI Bots',
              'All connectors: official Meta, ManyChat, 360dialog, LINE, Kakao, Telnyx, TikTok',
              'Intelligent multi-bot routing',
              'Advanced Shadow Audit with Claude',
              'Custom models and tailored prompts',
              'White Label API for resellers',
              'Dedicated Account Manager',
              'ALEX Inclusive + ALEX Predictive included at launch'
            ]
          }
        ]
      },
      chatDemo: {
        status: 'Online now',
        msg1: 'Hi! I am ALEX IO. How can I help you today?',
        msg2: 'How much does it cost? I have an online store',
        msg3: 'For an online store, the Pro plan at $147/mo is perfect. It includes WhatsApp, Discord, Telegram, Email, and CRM. Want to see it in action?',
        input: 'Type your question...',
        cta: 'TALK TO ALEX IO NOW'
      }
    },
    fr: {
      badge: 'Plus de 400 entreprises ont déjà automatisé leurs ventes avec ALEX IO',
      h1: ['Chaque message sans réponse', 'est un client qui part', 'chez votre concurrent.'],
      sub: 'ALEX IO répond, qualifie et convertit les clients sur WhatsApp, Instagram et Email — 24h/24, sans que vous ayez à intervenir.',
      p: 'ALEX IO répond, qualifie et convertit les clients automatiquement sur WhatsApp et les réseaux sociaux, 24h/24 et 7j/7.',
      mini: [
        { icon: '⚡', txt: 'Répond en quelques secondes, pas en heures' },
        { icon: '📈', txt: 'Qualifie les leads et prend des rendez-vous automatiquement' },
        { icon: '👥', txt: 'Conclut des ventes pendant que vous dormez' },
        { icon: '🌐', txt: 'Détecte la langue de chaque client et y répond automatiquement' }
      ],
      btns: ['Je veux automatiser mes ventes', 'Voir comment ça fonctionne en 2 minutes →'],
      kicker1: 'Vision du produit · 2025–2026',
      secH1: ['Un seul cerveau.', 'Trois produits.'],
      products: [
        { 
          ghost: 'IO', 
          status: '● En production', 
          title: 'ALEX IO', 
          sub: 'Automatisation commerciale · Ventes · CRM', 
          tag: 'Le premier assistant d’IA qui répond, qualifie et conclut des ventes sur WhatsApp, Instagram et Email sans que vous ayez à intervenir.', 
          feat: [
            'Répond avec les connaissances réelles de votre entreprise — n’invente jamais',
            'WhatsApp, Instagram, Facebook, TikTok et Email depuis un seul panneau',
            'CRM natif : chaque lead avec score, historique et prochaine action',
            'Audit en arrière-plan — détecte les erreurs avant vous',
            'Détecte la langue de votre client et y répond automatiquement',
            'Ne tombe jamais en panne — redondance automatique sans intervention'
          ], 
          pct: '100%' 
        },
        { 
          ghost: 'IN', 
          status: '● En production', 
          title: 'ALEX Inclusive', 
          sub: 'Accessibilité universelle · AIO Engine', 
          tag: 'La première IA qui s’adresse à ceux que tout le monde ignore. Plus de 20 millions de personnes en Amérique latine souffrant de perte auditive, de troubles de la parole ou de difficultés motrices utilisent WhatsApp chaque jour. La plupart des bots les frustrent. ALEX Inclusive les détecte et s’adapte — sans que l’utilisateur ou l’entreprise n’ait rien à configurer.', 
          feat: [
            'Pour les personnes sourdes : mode texte automatique, sans audio',
            'Pour les difficultés motrices : réponses rapides générées par l’IA',
            'Pour les personnes âgées : ton simple, réponses courtes',
            'Avatar en langue des signes (Hand Talk SDK · En développement)',
            'Profil adaptatif qui apprend en silence',
            'LSA en développement — partenaires ANDIS · CILSA'
          ], 
          pct: '100%' 
        },
        { 
          ghost: 'NP', 
          status: '● En production', 
          title: 'ALEX Predictive', 
          sub: 'Intelligence commerciale · Lead scoring', 
          tag: 'Votre bot répond déjà. Désormais, il saura aussi qui est prêt à acheter. Chaque conversation contient des signaux d’achat que personne ne lit aujourd’hui. ALEX Predictive les détecte en temps réel et vous alerte avant que le lead ne se refroidisse.', 
          feat: [
            'Score d’intention d’achat de 1 à 10 par conversation',
            'Alerte immédiate lorsque la probabilité de clôture dépasse 65%',
            'Message exact suggéré pour conclure la vente à ce moment-là',
            'Analyse du point d’abandon — vous savez où la vente est perdue',
            'Intégration native — sans configuration'
          ], 
          pct: '100%' 
        }
      ],
      demo: { kicker: 'Démo en direct', h: 'Parlez avec ALEX maintenant.', p: 'Testez comment ALEX qualifie les leads en temps réel. Répondez aux questions et découvrez le système de diagnostic intelligent.', btn: 'Démarrer le diagnostic IA →' },
      roadmap: { 
        h: 'Roadmap v2', 
        date: 'En développement', 
        phases: [
          { ghost: '01', tag: 'Phase 01', week: 'Semaines 1–2 · Supabase', title: 'Fondations adaptatives', items: ['Préférences utilisateur', 'Logs d’interaction', 'Événements d’accessibilité'] },
          { ghost: '02', tag: 'Phase 02', week: 'Semaines 3–4 · Détection', title: 'Layer de détection', items: ['Whisper STT', 'Détection de langue', 'Behavior tracker'] },
          { ghost: '03', tag: 'Phase 03', week: 'Semaines 5–6 · AIO Engine', title: 'AIO Engine', items: ['Sélecteur de format', 'Réponse contextuelle', 'TTS premium'] },
          { ghost: '04', tag: 'Phase 04', week: 'Semaines 7–8 · Signes', title: 'Langue des signes', items: ['Hand Talk SDK', 'ASL / LIBRAS / LSA', 'Partenaires ANDIS · CILSA'] },
          { ghost: '05', tag: 'Phase 05', week: 'Semaines 9–10 · Intelligence de marché', title: 'ALEX Market Intel', items: ['Analyse de viabilité de produit avec IA', 'Score de potentiel de marché (0–100)', 'Analyse comparative automatique vs concurrents', 'Prévision de la demande par segment'] },
          { ghost: '06', tag: 'Phase 06', week: 'Semaines 11–12 · Écosystème', title: 'Partner Network', items: ['Intégration avec Apollo.io (275M+ contacts B2B)', 'Intégration avec Hunter.io (emails vérifiés)', 'Leads avec email, site web et WhatsApp inclus', 'Synchronisation directe au CRM d’ALEX IO'] }
        ]
      },
      cta: { 
        h: 'Combien de ventes supplémentaires vous faut-il pour qu’ALEX IO s’autofinance ?', 
        p: 'Si un nouveau client vaut 200 $ pour votre entreprise, ALEX IO est rentabilisé dès le premier client du mois. Le reste, c’est du bénéfice net.', 
        btn: 'Je veux automatiser mes ventes maintenant' 
      },
      access: 'Démarrer',
      pricing: {
        promoBadge: '🔥 Tarifs de lancement',
        title: '🔥 Tarifs — de lancement',
        sub: 'Dernières places avec 50% de réduction. Le tarif augmentera une fois les 100 premiers clients atteints. ⏳ Il reste 23 places au prix de lancement.',
        recommended: 'Le plus choisi',
        perMonth: '/mois',
        limit: 'jusqu’à',
        limitDesc: 'messages/mois par canal',
        convs: 'messages',
        cta: 'Commencer maintenant',
        plans: [
          {
            title: 'Starter',
            price: '39',
            limitNum: '1 500',
            desc: 'Pour les professionnels et petites entreprises qui souhaitent automatiser leurs premiers canaux.',
            features: [
              '1 Bot d’IA avec connaissance de votre entreprise',
              'Canal : WhatsApp (Baileys)',
              'Base de connaissances propre (RAG)',
              'Soutien par e-mail standard'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            limitNum: '15 000',
            desc: 'Pour les entreprises en croissance qui ont besoin de centraliser leurs canaux et de conclure plus de ventes.',
            features: [
              'Jusqu’à 5 Bots d’IA actifs',
              'Canaux : WhatsApp (Baileys) + Discord + Telegram + Email',
              'CRM natif avec lead scoring automatique',
              'Audit intelligent en arrière-plan',
              'Support prioritaire 24h/24, 7j/7',
              'ALEX Inclusive inclus dès sa disponibilité'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            limitNum: '40 000',
            desc: 'Pour les opérations à grande échelle avec plusieurs bots, équipes et clients propres.',
            features: [
              'Jusqu’à 10 Bots d’IA actifs',
              'Tous les connecteurs : Meta officiel, ManyChat, 360dialog, LINE, Kakao, Telnyx, TikTok',
              'Routage intelligent entre bots',
              'Modèles et prompts personnalisés',
              'API White Label pour les revendeurs',
              'Gestionnaire de compte dédié',
              'ALEX Inclusive + ALEX Predictive inclus au lancement'
            ]
          }
        ]
      },
      chatDemo: {
        status: 'En ligne',
        msg1: 'Bonjour ! Je suis ALEX IO. Comment puis-je vous aider aujourd’hui ?',
        msg2: 'Combien ça coûte ? J’ai une boutique en ligne.',
        msg3: 'Pour une boutique en ligne, le forfait Pro à 147 $/mois est idéal. Il inclut WhatsApp, Discord, Telegram, Email et le CRM. Voulez-vous le voir en action ?',
        input: 'Écrivez votre question...',
        cta: 'PARLER À ALEX IO MAINTENANT'
      }
    },
    de: {
      badge: 'Über 400 Unternehmen haben ihren Vertrieb bereits mit ALEX IO automatisiert',
      h1: ['Jede unbeantwortete Nachricht', 'ist ein Kunde, der geht', '– direkt zu Ihrer Konkurrenz.'],
      sub: 'ALEX IO beantwortet, qualifiziert und gewinnt Kunden auf WhatsApp, Instagram und per E-Mail – rund um die Uhr, ohne Ihr Zutun.',
      p: 'ALEX IO antwortet, qualifiziert und konvertiert Kunden automatisch auf WhatsApp und in sozialen Medien, 24/7.',
      mini: [
        { icon: '⚡', txt: 'Antwortet in Sekunden, nicht in Stunden' },
        { icon: '📈', txt: 'Qualifiziert Leads und bucht Termine automatisch' },
        { icon: '👥', txt: 'Schließt Verkäufe ab, während Sie schlafen' },
        { icon: '🌐', txt: 'Erkennt die Sprache jedes Kunden und antwortet darin' }
      ],
      btns: ['Ich will meinen Vertrieb automatisieren', 'In 2 Minuten sehen wie es funktioniert →'],
      kicker1: 'Produktvision · 2025–2026',
      secH1: ['Ein Gehirn.', 'Drei Produkte.'],
      products: [
        { 
          ghost: 'IO', 
          status: '● In Produktion', 
          title: 'ALEX IO', 
          sub: 'Vertriebsautomatisierung · Sales · CRM', 
          tag: 'Der erste KI-Assistent, der Kunden auf WhatsApp, Instagram und per E-Mail ohne Ihr Zutun antwortet, qualifiziert und Abschlüsse erzielt.', 
          feat: [
            'Antwortet mit dem echten Wissen Ihres Unternehmens – halluziniert nie',
            'WhatsApp, Instagram, Facebook, TikTok und E-Mail in einem Dashboard',
            'Natives CRM: Jeder Lead mit Score, Verlauf und nächster Aktion',
            'Hintergrund-Audit – findet Fehler, bevor Sie es tun',
            'Erkennt die Sprache Ihres Kunden und antwortet natürlich darin',
            'Fällt nie aus – automatische Redundanz ohne Eingriff'
          ], 
          pct: '100%' 
        },
        { 
          ghost: 'IN', 
          status: '● In Produktion', 
          title: 'ALEX Inclusive', 
          sub: 'Universelle Barrierefreiheit · AIO Engine', 
          tag: 'Die erste KI, die denen hilft, die sonst ignoriert werden. Über 20 Millionen Menschen in Lateinamerika mit Hörverlust, Sprachstörungen oder motorischen Einschränkungen nutzen täglich WhatsApp. Die meisten Bots frustrieren sie. ALEX Inclusive erkennt dies und passt sich an – ohne dass der Nutzer oder das Unternehmen etwas konfigurieren muss.', 
          feat: [
            'Für Gehörlose: automatischer Textmodus, kein Audio',
            'Für motorisch Eingeschränkte: KI-generierte Schnellantworten',
            'Für Senioren: einfacher Ton, kurze Antworten',
            'Gebärdensprachen-Avatar (Hand Talk SDK · In Entwicklung)',
            'Adaptives Profil, das im Stillen lernt',
            'LSA in Entwicklung – ANDIS · CILSA als Partner'
          ], 
          pct: '100%' 
        },
        { 
          ghost: 'NP', 
          status: '● In Produktion', 
          title: 'ALEX Predictive', 
          sub: 'Vertriebsintelligenz · Lead Scoring', 
          tag: 'Ihr Bot antwortet bereits. Jetzt weiß er auch, wer kaufbereit ist. Jedes Gespräch enthält Kaufsignale, die heute niemand liest. ALEX Predictive erkennt sie in Echtzeit und alarmiert Sie, bevor der Lead abkühlt.', 
          feat: [
            'Kaufabsichts-Score von 1 bis 10 pro Gespräch',
            'Sofortige Warnung, wenn Abschlusswahrscheinlichkeit 65% übersteigt',
            'Konkreter Nachrichtenvorschlag für den Abschluss im richtigen Moment',
            'Abbruch-Analyse – Sie wissen, wo der Verkauf verloren geht',
            'Nativ integriert – keine Einrichtung erforderlich'
          ], 
          pct: '100%' 
        }
      ],
      demo: { kicker: 'Live-Demo', h: 'Sprechen Sie jetzt mit ALEX.', p: 'Testen Sie, wie ALEX Leads in Echtzeit qualifiziert. Beantworten Sie Fragen und erleben Sie das intelligente Diagnosesystem.', btn: 'KI-Diagnose starten →' },
      roadmap: { 
        h: 'Roadmap v2', 
        date: 'In Entwicklung', 
        phases: [
          { ghost: '01', tag: 'Phase 01', week: 'Woche 1–2 · Supabase', title: 'Adaptive Grundlagen', items: ['Benutzerpräferenzen', 'Interaktions-Logs', 'Barrierefreiheits-Events'] },
          { ghost: '02', tag: 'Phase 02', week: 'Woche 3–4 · Erkennung', title: 'Erkennungsebene', items: ['Whisper STT', 'Spracherkennung', 'Behavior Tracker'] },
          { ghost: '03', tag: 'Phase 03', week: 'Woche 5–6 · AIO Engine', title: 'AIO Engine', items: ['Format-Wähler', 'Kontextuelle Antwort', 'Premium TTS'] },
          { ghost: '04', tag: 'Phase 04', week: 'Woche 7–8 · Gebärden', title: 'Gebärdensprache', items: ['Hand Talk SDK', 'ASL / LIBRAS / LSA', 'Partner ANDIS · CILSA'] },
          { ghost: '05', tag: 'Phase 05', week: 'Woche 9–10 · Marktforschung', title: 'ALEX Market Intel', items: ['Produkt-Machbarkeitsanalyse mit KI', 'Marktpotenzial-Score (0–100)', 'Automatisches Benchmarking vs. Wettbewerber', 'Nachfrageprognose nach Segmenten'] },
          { ghost: '06', tag: 'Phase 06', week: 'Woche 11–12 · Ökosystem', title: 'Partner Network', items: ['Integration mit Apollo.io (275M+ B2B-Kontakte)', 'Integration mit Hunter.io (verifizierte E-Mails)', 'Leads mit E-Mail, Website und WhatsApp inklusive', 'Direkte Synchronisation mit ALEX IO CRM'] }
        ]
      },
      cta: { 
        h: 'Wie viele zusätzliche Verkäufe brauchen Sie, damit sich ALEX IO selbst bezahlt?', 
        p: 'Wenn ein neuer Kunde für Ihr Unternehmen 200 $ wert ist, hat sich ALEX IO bereits ab dem ersten Kunden des Monats amortisiert. Der Rest ist reiner Gewinn.', 
        btn: 'Ich will meinen Vertrieb jetzt automatisieren' 
      },
      access: 'Starten',
      pricing: {
        promoBadge: '🔥 Einführungspreise',
        title: '🔥 Preise — Einführungspreise',
        sub: 'Letzte Plätze mit 50% Rabatt. Der Preis steigt, sobald die ersten 100 Kunden erreicht sind. ⏳ Nur noch 23 Plätze zum Einführungspreis verfügbar.',
        recommended: 'Am beliebtesten',
        perMonth: '/Monat',
        limit: 'bis zu',
        limitDesc: 'Nachrichten/Monat pro Kanal',
        convs: 'Nachrichten',
        cta: 'Jetzt starten',
        plans: [
          {
            title: 'Starter',
            price: '39',
            limitNum: '1.500',
            desc: 'Für Freiberufler und kleine Unternehmen, die ihre ersten Kanäle automatisieren möchten.',
            features: [
              '1 aktiver KI-Bot mit Unternehmenswissen',
              'Kanal: WhatsApp (Baileys)',
              'Eigene Wissensdatenbank (RAG)',
              'Standard-E-Mail-Support'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            limitNum: '15.000',
            desc: 'Für wachsende Unternehmen, die Kanäle zentralisieren und mehr Verkäufe abschließen müssen.',
            features: [
              'Bis zu 5 aktive KI-Bots',
              'Kanäle: WhatsApp (Baileys) + Discord + Telegram + E-Mail',
              'Natives CRM mit automatischem Lead Scoring',
              'Intelligentes Hintergrund-Audit',
              'Priorisierter Support rund um die Uhr, 7 Tage die Woche',
              'ALEX Inclusive inklusive, sobald verfügbar'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            limitNum: '40.000',
            desc: 'Für Großbetriebe mit mehreren Bots, Teams und eigenen Kunden.',
            features: [
              'Bis zu 10 active KI-Bots',
              'Alle Connectors: offizielles Meta, ManyChat, 360dialog, LINE, Kakao, Telnyx, TikTok',
              'Intelligentes Multi-Bot-Routing',
              'Erweiterte Shadow-Audits mit Claude',
              'Benutzerdefinierte Modelle & maßgeschneiderte Prompts',
              'White Label API für Wiederverkäufer',
              'Dedizierter Account Manager',
              'ALEX Inclusive + ALEX Predictive zum Start enthalten'
            ]
          }
        ]
      },
      chatDemo: {
        status: 'Jetzt online',
        msg1: 'Hallo! Ich bin ALEX IO. Wie kann ich Ihnen heute helfen?',
        msg2: 'Wie viel kostet es? Ich habe einen Online-Shop',
        msg3: 'Für einen Online-Shop ist der Pro-Tarif für 147 $/Monat ideal. Er enthält WhatsApp, Discord, Telegram, E-Mail und CRM. Möchten Sie es in Aktion sehen?',
        input: 'Geben Sie Ihre Frage ein...',
        cta: 'JETZT MIT ALEX IO SPRECHEN'
      }
    },
    pt: {
      badge: 'Mais de 400 empresas já automatizaram suas vendas com o ALEX IO',
      h1: ['Cada mensagem sem resposta', 'é um cliente que vai embora', 'para o seu concorrente.'],
      sub: 'O ALEX IO responde, qualifica e fecha clientes no WhatsApp, Instagram e E-mail — 24 horas por dia, sem você precisar fazer nada.',
      p: 'O ALEX IO responde, qualifica e converte clientes automaticamente no WhatsApp e redes sociais, 24 horas por dia, 7 dias por semana.',
      mini: [
        { icon: '⚡', txt: 'Responde em segundos, não em horas' },
        { icon: '📈', txt: 'Qualifica leads e agenda reuniões automaticamente' },
        { icon: '👥', txt: 'Fecha vendas enquanto você dorme' },
        { icon: '🌐', txt: 'Detecta o idioma de cada cliente e responde no mesmo' }
      ],
      btns: ['Quero automatizar minhas vendas', 'Ver como funciona em 2 minutos →'],
      kicker1: 'Visão do produto · 2025–2026',
      secH1: ['Um único cérebro.', 'Três produtos.'],
      products: [
        { 
          ghost: 'IO', 
          status: '● Em produção', 
          title: 'ALEX IO', 
          sub: 'Automação Comercial · Vendas · CRM', 
          tag: 'O primeiro assistente de IA que responde, qualifica e fecha vendas no WhatsApp, Instagram e E-mail sem que você precise intervir.', 
          feat: [
            'Responde com o conhecimento real do seu negócio — nunca inventa',
            'WhatsApp, Instagram, Facebook, TikTok e E-mail em um só painel',
            'CRM Nativo: cada lead com pontuação, histórico e próxima ação',
            'Auditoria em segundo plano — detecta erros antes de você',
            'Detecta o idioma do seu cliente e responde naturalmente nele',
            'Nunca cai — redundância automática sem necessidade de intervenção'
          ], 
          pct: '100%' 
        },
        { 
          ghost: 'IN', 
          status: '● Em produção', 
          title: 'ALEX Inclusive', 
          sub: 'Acessibilidade universal · AIO Engine', 
          tag: 'A primeira IA que atende a quem todos ignoram. Mais de 20 milhões de pessoas na América Latina com perda auditiva, problemas na fala ou dificuldades motoras usam o WhatsApp todos os dias. A maioria dos bots os frustra. O ALEX Inclusive os detecta e se adapta — sem que o usuário ou a empresa configurem nada.', 
          feat: [
            'Para pessoas surdas: modo de texto automático, sem áudio',
            'Para dificuldades motoras: respostas rápidas geradas por IA',
            'Para idosos: tom simples, respostas curtas',
            'Avatar em língua de sinais (Hand Talk SDK · Em desenvolvimento)',
            'Perfil adaptável que aprende em silêncio',
            'LSA em desenvolvimento — parceiros ANDIS · CILSA'
          ], 
          pct: '100%' 
        },
        { 
          ghost: 'NP', 
          status: '● Em produção', 
          title: 'ALEX Predictive', 
          sub: 'Inteligência comercial · Lead scoring', 
          tag: 'Seu bot já responde. Agora ele também vai saber quem está pronto para comprar. Cada conversa tem sinais de compra que hoje ninguém lê. O ALEX Predictive os detecta em tempo real e alerta você antes que o lead esfrie.', 
          feat: [
            'Pontuação de intenção de compra de 1 a 10 por conversa',
            'Alerta imediato quando a probabilidade de fechar supera 65%',
            'Mensagem exata sugerida para fechar a venda naquele momento',
            'Análise de desistência — você sabe onde a venda foi perdida',
            'Integração nativa — sem configuração necessária'
          ], 
          pct: '100%' 
        }
      ],
      demo: { kicker: 'Demonstração ao Vivo', h: 'Fale com o ALEX agora.', p: 'Teste como o ALEX qualifica leads em tempo real. Responda às perguntas e veja o sistema de diagnóstico inteligente em ação.', btn: 'Iniciar Diagnóstico de IA →' },
      roadmap: { 
        h: 'Roadmap v2', 
        date: 'Em desenvolvimento', 
        phases: [
          { ghost: '01', tag: 'Fase 01', week: 'Semanas 1–2 · Supabase', title: 'Fundações Adaptáveis', items: ['Preferências do usuário', 'Logs de interação', 'Eventos de acessibilidade'] },
          { ghost: '02', tag: 'Fase 02', week: 'Semanas 3–4 · Detecção', title: 'Camada de Detecção', items: ['Whisper STT', 'Detecção de idioma', 'Behavior tracker'] },
          { ghost: '03', tag: 'Fase 03', week: 'Semanas 5–6 · AIO Engine', title: 'AIO Engine', items: ['Seletor de formato', 'Resposta contextual', 'TTS premium'] },
          { ghost: '04', tag: 'Fase 04', week: 'Semanas 7–8 · Sinais', title: 'Língua de Sinais', items: ['Hand Talk SDK', 'ASL / LIBRAS / LSA', 'Parceiros ANDIS · CILSA'] },
          { ghost: '05', tag: 'Fase 05', week: 'Semanas 9–10 · Inteligência de Mercado', title: 'ALEX Market Intel', items: ['Análise de viabilidade do produto com IA', 'Pontuação de potencial de mercado (0–100)', 'Benchmarking automático vs concorrentes', 'Previsão de demanda por segmento'] },
          { ghost: '06', tag: 'Fase 06', week: 'Semanas 11–12 · Ecossistema', title: 'Partner Network', items: ['Integração com o Apollo.io (275M+ contatos B2B)', 'Integração com o Hunter.io (e-mails verificados)', 'Leads com e-mail, site e WhatsApp inclusos', 'Sincronização direta com o CRM do ALEX IO'] }
        ]
      },
      cta: { 
        h: 'De quantas vendas adicionais você precisa para que o ALEX IO se pague sozinho?', 
        p: 'Se um novo cliente vale R$ 200 para o seu negócio, o ALEX IO se paga com o primeiro cliente do mês. O resto é lucro líquido.', 
        btn: 'Quero automatizar minhas vendas agora' 
      },
      access: 'Começar',
      pricing: {
        promoBadge: '🔥 Preços de lançamento',
        title: '🔥 Preços — de lançamento',
        sub: 'Últimas vagas com 50% de desconto. O preço aumentará assim que preenchermos os primeiros 100 clientes. ⏳ Restam 23 vagas no preço de lançamento.',
        recommended: 'Mais escolhido',
        perMonth: '/mês',
        limit: 'até',
        limitDesc: 'mensagens/mês por canal',
        convs: 'mensagens',
        cta: 'Começar Agora',
        plans: [
          {
            title: 'Starter',
            price: '39',
            limitNum: '1.500',
            desc: 'Para profissionais e pequenas empresas que buscam automatizar seus primeiros canais.',
            features: [
              '1 Bot de IA ativo com conhecimento da sua empresa',
              'Canal: WhatsApp (Baileys)',
              'Base de conhecimento própria (RAG)',
              'Suporte básico por e-mail'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            limitNum: '15.000',
            desc: 'Para empresas em crescimento que precisam centralizar canais e fechar mais vendas.',
            features: [
              'Até 5 Bots de IA ativos',
              'Canais: WhatsApp (Baileys) + Discord + Telegram + E-mail',
              'CRM nativo com lead scoring automático',
              'Auditoria inteligente em segundo plano',
              'Suporte prioritário 24/7',
              'ALEX Inclusive incluso quando disponível'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            limitNum: '40.000',
            desc: 'Para operações em grande escala com múltiplos bots, equipes e clientes próprios.',
            features: [
              'Até 10 Bots de IA ativos',
              'Todos os conectores: Meta oficial, ManyChat, 360dialog, LINE, Kakao, Telnyx, TikTok',
              'Roteamento multi-bot inteligente',
              'Auditoria de sombra avançada com Claude',
              'Modelos customizados e prompts sob medida',
              'API White Label para revendedores',
              'Gerente de conta dedicado',
              'ALEX Inclusive + ALEX Predictive inclusos no lançamento'
            ]
          }
        ]
      },
      chatDemo: {
        status: 'Online agora',
        msg1: 'Olá! Sou o ALEX IO. Como posso ajudar você hoje?',
        msg2: 'Quanto custa? Eu tenho uma loja online',
        msg3: 'Para uma loja online, o plano Pro por $147/mês é ideal. Ele inclui WhatsApp, Discord, Telegram, E-mail e CRM. Gostaria de ver em ação?',
        input: 'Digite sua pergunta...',
        cta: 'FALAR COM O ALEX IO AGORA'
      }
    }
  };

  const t = content[lang] || content['es'];

  return (
    <div className="landing-root">
      <SeoHead
        title={lang === 'es' ? t.seo.title : undefined}
        description={lang === 'es' ? t.seo.description : undefined}
        canonical={lang === 'es' ? t.seo.canonical : undefined}
        jsonLd={lang === 'es' ? {
          '@context': 'https://schema.org',
          '@graph': [
            {
              '@type': 'Organization',
              '@id': 'https://alexio.online/#organization',
              name: 'ALEX IO',
              url: 'https://alexio.online/',
              description: t.seo.description
            },
            {
              '@type': 'SoftwareApplication',
              name: 'ALEX IO',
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
            {
              '@type': 'FAQPage',
              mainEntity: t.faq.items.map(item => ({
                '@type': 'Question',
                name: item.q,
                acceptedAnswer: { '@type': 'Answer', text: item.a }
              }))
            }
          ]
        } : null}
      />
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800;900&family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&family=Playfair+Display:ital,wght@0,700;0,900;1,700;1,900&family=DM+Mono&display=swap');

        *,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
        :root { 
          --gold:#FF6A00; /* ALEX IO Orange */
          --gold2:#e05f00;
          --gold3:#ff8a33;
          --gold-glow:rgba(255, 106, 0, 0.35);
          --gold-dim:rgba(255, 106, 0, 0.06);
          --gold-mid:rgba(255, 106, 0, 0.15);
          --ff:'Outfit', 'Plus Jakarta Sans', sans-serif; 
          --fb:'Plus Jakarta Sans', 'Outfit', sans-serif; 
          --fm:'DM Mono',monospace; 
        }
        
        [data-theme="claude-light"] { 
          --bg:#F5EFE9; /* Tostado claro background */
          --bg2:#ECE6DE; 
          --bg3:#E2DACF; 
          --tx:#000000; /* Pure black text */
          --tm:#4A4540; 
          --td:#7A736D; 
          --glass:rgba(0,0,0,0.02); 
          --glass-h:rgba(0,0,0,0.04); 
          --bg-logo:#ECE6DE; 
          --logo-ring:#FF6A00;
          --logo-text:#FF6A00;
        }
        
        [data-theme="claude-dark"] { 
          --bg:#0a0a0f; /* Pure dark black */
          --bg2:#111827; /* Dark slate card background */
          --bg3:#1f2937; /* Borders */
          --tx:#FFFFFF; /* Pure white text */
          --tm:#9ca3af; 
          --td:#6b7280; 
          --glass:rgba(255,255,255,0.02); 
          --glass-h:rgba(255,255,255,0.04); 
          --bg-logo:#0a0a0f; 
          --logo-ring:#FF6A00;
          --logo-text:#FF6A00;
        }
        
        body{background:var(--bg);color:var(--tx);font-family:var(--fb);overflow-x:hidden;}
        .landing-root { background: var(--bg); color: var(--tx); font-family: var(--fb); }
        
        nav{position:fixed;top:0;left:0;right:0;z-index:100;padding:0 5vw;height:68px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid transparent;transition:all .4s;backdrop-filter:blur(0)}
        nav.stuck{background:var(--bg2);backdrop-filter:blur(20px);border-color:var(--bg3);box-shadow: 0 4px 20px rgba(0,0,0,0.02);}
        
        .nav-links{display:flex;gap:32px;font-size:10px;font-weight:800;letter-spacing:.2em;text-transform:uppercase}
        .nav-links a{color:var(--tm);text-decoration:none;transition:color .2s;cursor:pointer}
        .nav-links a.active{color:var(--gold) !important;}
        
        .btn-gd{padding:12px 26px;background:var(--gold);border:none;border-radius:100px;color:#fff;font-size:11px;font-weight:800;letter-spacing:.08em;cursor:pointer;transition:all .3s}
        .btn-gd:hover{box-shadow: 0 0 18px var(--gold-glow); transform: translateY(-1px); background: var(--gold2); }
        
        .hero{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:120px 5vw 80px;position:relative;
          background: radial-gradient(ellipse at top center, rgba(255, 106, 0, 0.05) 0%, transparent 60%);}
        
        h1, h2, h3, h4, h5, h6 {
          font-family: var(--ff) !important;
          font-weight: 900 !important;
          letter-spacing: -0.03em !important;
        }
        h1 em, h2 em, h3 em {
          font-style: normal !important;
          color: var(--gold) !important;
        }
 
        .hero-h1{font-size:clamp(40px,5vw,72px);line-height:.95;margin-bottom:28px;}
        .hero-sub{font-size:clamp(16px,1.8vw,22px);color:var(--tm);max-width:600px;line-height:1.75;margin-bottom:20px;font-weight:700;}
        .hero-p{font-size:clamp(14px,1.5vw,18px);color:var(--tm);max-width:600px;line-height:1.8;margin-bottom:44px;font-weight:500;opacity:0.85;}
        
        .hero-mini {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 20px;
          width: 100%;
          max-width: 1280px;
          margin: 64px auto 0;
          padding: 0;
        }
        .mini-card {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
          gap: 16px;
          padding: 28px 24px;
          border: 1px solid rgba(255, 106, 0, 0.12);
          background: rgba(255, 106, 0, 0.03);
          border-radius: 24px;
          transition: all 0.3s ease;
          text-align: left;
        }
        .mini-card:hover {
          transform: translateY(-5px);
          border-color: var(--gold);
          background: rgba(255, 106, 0, 0.05);
          box-shadow: 0 12px 30px rgba(255, 106, 0, 0.12);
        }
        .mini-icon {
          color: var(--gold);
          font-size: 38px;
          line-height: 1;
        }
        .mini-txt {
          font-size: 15px;
          font-weight: 700;
          line-height: 1.45;
          color: var(--tm);
        }
        
        .section{padding:100px 5vw;border-top:1px solid var(--bg3);}
        .sec-h{font-size:clamp(40px,5vw,72px);line-height:.93;margin-bottom:20px;}

        .compare-row{display:grid;grid-template-columns:1fr 1fr;gap:16px;padding:18px 22px;background:var(--bg2);border:1px solid var(--bg3);border-radius:16px;}
        .compare-no{font-size:14px;color:var(--tm);line-height:1.55;opacity:0.75;}
        .compare-si{font-size:14px;color:var(--tx);line-height:1.55;font-weight:600;}
        @media (max-width: 720px){ .compare-row{grid-template-columns:1fr;} }

        .faq-item{padding-bottom:24px;border-bottom:1px solid var(--bg3);}
        .faq-item:last-child{border-bottom:none;padding-bottom:0;}
        .faq-item h3{font-size:17px;font-weight:900;color:var(--tx);}
        .timeline{display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin-top:64px;}
        .prod-card{padding:52px 44px;border:1px solid var(--bg3);background:var(--bg2);position:relative;transition:all .35s;border-radius:16px;}
        .prod-card.featured{background:var(--gold-dim);border-color:var(--gold)}
        .prod-ghost{position:absolute;bottom:-30px;right:10px;font-family:var(--ff);font-size:180px;font-weight:900;color:var(--gold);opacity:0.03;line-height:1;}
        .prod-status{font-family:var(--fm);font-size:9px;letter-spacing:.12em;text-transform:uppercase;padding:4px 10px;border-radius:100px;width:fit-content;margin-bottom:24px;border:1px solid var(--gold-mid);color:var(--gold)}
        .prod-title{font-size:42px;line-height:1;margin-bottom:6px}
        .prod-feat{display:flex;flex-direction:column;gap:10px;margin-top:20px}
        .pfeat{display:flex;gap:12px;font-size:12px;color:var(--tm);line-height:1.6;align-items:flex-start}
        .pfeat::before{content:'';width:4px;height:4px;border-radius:50%;background:var(--gold);margin-top:6px;flex-shrink:0}
        
        .roadmap-phases{display:grid;grid-template-columns:repeat(auto-fit, minmax(260px, 1fr));gap:16px;margin-top:40px}
        .rphase{padding:36px 28px;background:var(--bg2);border:1px solid var(--bg3);position:relative;overflow:hidden;border-radius:16px;}
        .rphase-ghost { position: absolute; bottom:-20px; right:10px; font-family:var(--ff); font-size:120px; font-weight:900; color:var(--gold); opacity:0.03; line-height:1; }
        .rphase-tag { font-family:var(--fm); font-size:9px; letter-spacing:.12em; text-transform:uppercase; color:var(--gold); margin-bottom:8px; }
        
        .pricing-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 32px; max-width: 1200px; margin: 40px auto 0; }
        .price-card { padding: 44px 36px; border: 1px solid var(--bg3); background: var(--bg2); border-radius: 24px; position: relative; transition: all 0.3s ease; display: flex; flex-direction: column; text-align: left; }
        .price-card.featured { border-color: var(--gold); box-shadow: 0 10px 30px rgba(255, 106, 0, 0.08); }
        .price-badge { position: absolute; top: 24px; right: 24px; padding: 4px 12px; border-radius: 100px; font-size: 11px; font-weight: 800; text-transform: uppercase; font-family: var(--fm); }
        .price-badge.blue { background: rgba(255, 106, 0, 0.15); color: var(--gold); border: 1px solid rgba(255, 106, 0, 0.3); }
        .price-header { margin-bottom: 24px; }
        .price-title { font-size: 20px; font-weight: 800; color: var(--tx); margin-bottom: 8px; }
        .price-amount { font-size: 48px; line-height: 1; color: var(--tx); }
        .price-amount span { font-size: 16px; font-weight: 500; color: var(--tm); }
        .price-limit { font-size: 14px; color: var(--tx); margin-top: 12px; font-weight: 600; }
        .price-limit small{font-size:11px;color:var(--td);margin-left:4px;}
        .price-desc { font-size: 13px; color: var(--tm); line-height: 1.5; margin-bottom: 24px; min-height: 60px; }
        .price-features { border-top: 1px solid var(--bg3); padding-top: 24px; margin-top: auto; display: flex; flex-direction: column; gap: 12px; margin-bottom: 32px; list-style: none; }
        .price-feature { display: flex; align-items: flex-start; gap: 10px; font-size: 13px; color: var(--tm); line-height: 1.4; }
        .price-feature::before { content: '✓'; color: var(--gold); font-weight: bold; flex-shrink: 0; }
        .price-btn { width: 100%; padding: 14px; border-radius: 100px; border: 1px solid var(--bg3); background: var(--glass); color: var(--tx); font-size: 12px; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer; transition: all 0.2s ease; text-align: center; }
        .price-btn:hover { background: var(--tx); color: var(--bg); border-color: var(--tx); }
        .price-card.featured .price-btn { background: var(--gold); color: #fff; border-color: var(--gold); }
        .price-card.featured .price-btn:hover { background: var(--gold2); border-color: var(--gold2); }
        
        .promo-badge {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 8px 20px;
          background: rgba(255, 106, 0, 0.08);
          border: 1px solid rgba(255, 106, 0, 0.25);
          border-radius: 100px;
          font-family: var(--fm);
          font-size: 11px;
          font-weight: 800;
          color: var(--gold);
          text-transform: uppercase;
          letter-spacing: 0.05em;
          animation: promo-pulse-glow 2s infinite ease-in-out;
          margin-bottom: 24px;
        }
        @keyframes promo-pulse-glow {
          0%, 100% { box-shadow: 0 0 5px rgba(255, 106, 0, 0.05); border-color: rgba(255, 106, 0, 0.25); }
          50% { box-shadow: 0 0 15px rgba(255, 106, 0, 0.15); border-color: rgba(255, 106, 0, 0.5); }
        }
        
        @keyframes logo-float {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-8px); }
        }
        
        /* Custom overrides for the global floating chat widget and WhatsApp float to match the orange/black logo */
        a[href*="wa.me"] {
          background-color: var(--bg) !important;
          border: 2px solid var(--gold) !important;
          box-shadow: 0 0 18px rgba(255, 106, 0, 0.4) !important;
          color: var(--gold) !important;
          bottom: 100px !important;
          transition: all 0.3s ease !important;
        }
        a[href*="wa.me"] svg {
          color: var(--gold) !important;
          fill: var(--gold) !important;
        }
        a[href*="wa.me"]:hover {
          transform: scale(1.1) rotate(6deg) !important;
          box-shadow: 0 0 25px rgba(255, 106, 0, 0.6) !important;
        }
 
        div[style*="zIndex: 9999"] > button {
          background: var(--bg) !important;
          border: 2px solid var(--gold) !important;
          box-shadow: 0 0 18px rgba(255, 106, 0, 0.4) !important;
          color: var(--gold) !important;
          font-size: 24px !important;
          transition: all 0.3s ease !important;
        }
        div[style*="zIndex: 9999"] > button:hover {
          transform: scale(1.1) !important;
          box-shadow: 0 0 25px rgba(255, 106, 0, 0.6) !important;
        }
 
        div[style*="zIndex: 9999"] > div[style*="width: 380px"] {
          background-color: var(--bg2) !important;
          border: 2px solid var(--gold) !important;
          box-shadow: 0 10px 40px rgba(255, 106, 0, 0.25) !important;
        }
 
        div[style*="zIndex: 9999"] > div[style*="width: 380px"] > div:first-child {
          background-color: var(--bg) !important;
          border-bottom: 2px solid var(--gold) !important;
        }
        div[style*="zIndex: 9999"] > div[style*="width: 380px"] > div:first-child span {
          color: var(--tx) !important;
        }
        div[style*="zIndex: 9999"] > div[style*="width: 380px"] > div:first-child span:last-child {
          color: var(--gold) !important;
        }
 
        .alex-bubble-user {
          background: linear-gradient(135deg, var(--gold) 0%, var(--gold2) 100%) !important;
          color: #ffffff !important;
          font-weight: 600 !important;
        }
 
        .alex-bubble-bot {
          background: var(--bg) !important;
          border: 1px solid var(--bg3) !important;
          color: var(--tx) !important;
        }
 
        div[style*="zIndex: 9999"] form {
          background-color: var(--bg) !important;
          border-top: 2px solid var(--gold) !important;
        }
        div[style*="zIndex: 9999"] form input {
          background-color: var(--bg2) !important;
          color: var(--tx) !important;
          border: 1px solid var(--bg3) !important;
        }
        div[style*="zIndex: 9999"] form button {
          background-color: var(--gold) !important;
          color: #ffffff !important;
        }
        
        /* Hero 3-column Layout styling */
        .hero-grid {
          display: grid;
          grid-template-columns: 1.2fr 0.8fr 1fr;
          gap: 40px;
          align-items: start;
          width: 100%;
          max-width: 1280px;
          margin: 0 auto;
          text-align: left;
        }
        .hero-col-left {
          display: flex;
          flex-direction: column;
          align-items: flex-start;
        }
        .hero-col-center {
          display: flex;
          justify-content: center;
          align-items: center;
          margin-top: 80px;
        }
        .hero-col-right {
          display: flex;
          justify-content: center;
          align-items: center;
          width: 100%;
          margin-top: 40px;
        }
        .hero-logo-container {
          animation: logo-float 4s ease-in-out infinite;
        }
        
        /* Demo Chat Card Styling */
        .demo-chat-card {
          width: 100%;
          max-width: 360px;
          background: var(--bg2);
          border: 1px solid var(--bg3);
          border-radius: 24px;
          box-shadow: 0 20px 40px rgba(0, 0, 0, 0.15);
          overflow: hidden;
          display: flex;
          flex-direction: column;
          font-family: var(--fb);
        }
        .chat-header {
          padding: 16px 20px;
          background: rgba(255, 106, 0, 0.08);
          border-bottom: 1px solid var(--bg3);
          display: flex;
          align-items: center;
          gap: 12px;
        }
        .chat-avatar {
          width: 36px;
          height: 36px;
          border-radius: 50%;
          background: var(--gold);
          color: #fff;
          display: flex;
          align-items: center;
          justify-content: center;
          font-family: var(--ff);
          font-weight: 900;
          font-size: 18px;
        }
        .chat-meta {
          flex: 1;
        }
        .chat-name {
          font-size: 14px;
          font-weight: 800;
          color: var(--tx);
        }
        .chat-status {
          font-size: 11px;
          color: var(--td);
          display: flex;
          align-items: center;
          gap: 5px;
        }
        .status-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: #10b981;
          display: inline-block;
        }
        .chat-badge {
          padding: 3px 8px;
          background: rgba(255, 106, 0, 0.15);
          color: var(--gold);
          border-radius: 100px;
          font-size: 9px;
          font-weight: 800;
          text-transform: uppercase;
        }
        .chat-messages {
          padding: 20px;
          display: flex;
          flex-direction: column;
          gap: 12px;
          height: 240px;
          overflow-y: auto;
        }
        .chat-bubble {
          padding: 12px 16px;
          border-radius: 18px;
          font-size: 12.5px;
          line-height: 1.45;
          max-width: 85%;
        }
        .chat-bubble.bot {
          background: var(--bg3);
          color: var(--tx);
          align-self: flex-start;
          border-bottom-left-radius: 4px;
        }
        .chat-bubble.user {
          background: var(--gold);
          color: #fff;
          align-self: flex-end;
          border-bottom-right-radius: 4px;
          font-weight: 500;
        }
        .chat-input-wrapper {
          padding: 12px 16px;
          border-top: 1px solid var(--bg3);
          display: flex;
          gap: 10px;
          align-items: center;
        }
        .chat-input-wrapper input {
          flex: 1;
          background: var(--bg3);
          border: none;
          border-radius: 12px;
          padding: 10px 14px;
          font-size: 12px;
          color: var(--tx);
          outline: none;
        }
        .chat-input-wrapper input::placeholder {
          color: var(--td);
        }
        .send-btn {
          width: 34px;
          height: 34px;
          border-radius: 10px;
          background: var(--gold);
          color: #fff;
          border: none;
          display: flex;
          align-items: center;
          justify-content: center;
          cursor: pointer;
        }
        .chat-cta-btn {
          margin: 0 16px 16px;
          padding: 14px;
          background: rgba(255, 106, 0, 0.1);
          border: 1px solid var(--gold);
          border-radius: 100px;
          color: var(--gold);
          font-size: 11px;
          font-weight: 800;
          letter-spacing: 0.05em;
          cursor: pointer;
          transition: all 0.2s ease;
        }
        .chat-cta-btn:hover {
          background: var(--gold);
          color: #fff;
        }
 
        /* Responsive */
        @media (max-width: 1024px) {
          .hero-grid {
            grid-template-columns: 1fr 1fr;
          }
          .hero-col-center {
            display: none; /* Hide logo on tablets */
          }
          .hero-mini {
            grid-template-columns: repeat(2, 1fr);
            gap: 16px;
            margin-top: 48px;
          }
        }
        @media (max-width: 768px) {
          .timeline{grid-template-columns:1fr;}
          .roadmap-phases{grid-template-columns:1fr;}
          .pricing-grid{grid-template-columns:1fr;}
          .nav-links{gap:20px;font-size:9px;}
          .hero{padding:140px 5vw 60px;}
          
          .hero-grid {
            grid-template-columns: 1fr;
            text-align: center;
          }
          .hero-col-left {
            align-items: center;
          }
          .hero-col-center {
            display: flex;
            order: 3; /* text -> chat -> robot */
            margin-top: 40px;
          }
          .hero-col-right {
            order: 2;
            margin-top: 40px;
          }
          .hero-mini {
            grid-template-columns: repeat(2, 1fr);
            gap: 12px;
            margin-top: 40px;
          }
        }
        @media (max-width: 480px) {
          .hero-mini {
            grid-template-columns: 1fr;
            gap: 12px;
            margin-top: 32px;
          }
        }
      `}</style>

      {/* NAV */}
      <nav id="nav">
        <a className="nav-logo" href="#" style={{ display: 'flex', alignItems: 'center', textDecoration: 'none' }}>
          <AlexIoLogo size={48} iconOnly ring />
        </a>
        <div className="nav-links">
          <div style={{position:'relative', display:'inline-block'}}>
            <select
              value={lang}
              onChange={e => setLang(e.target.value)}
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
          <button 
            className="theme-btn" 
            onClick={toggleTheme} 
            style={{marginRight:'15px', background:'none', border:'none', cursor:'pointer', fontSize:'16px'}}
            aria-label={theme === 'claude-light' ? 'Cambiar a modo oscuro' : 'Cambiar a modo claro'}
          >
            {theme === 'claude-light' ? '🌙' : '☀️'}
          </button>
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

            <div className="hero-btns" style={{marginTop:'30px', display:'flex', gap:'14px', flexWrap:'wrap'}}>
              <button 
                className="btn-gd" 
                style={{padding:'18px 44px', fontSize:'14px'}}
                onClick={() => window.dispatchEvent(new CustomEvent('open-alex-chat'))}
              >
                {t.btns[0]}
              </button>
              <button className="hbtn-s" onClick={() => scroll2('productos')} style={{padding:'18px 36px', background:'none', border:'1px solid var(--bg3)', borderRadius:'100px', color:'var(--tm)', cursor:'pointer'}}>{t.btns[1]}</button>
            </div>
          </div>

          {/* Columna 2: Robot */}
          <div className="hero-col-center">
            <div className="hero-logo-container">
              <AlexIoLogo size={180} iconOnly ring />
            </div>
          </div>

          {/* Columna 3: Chat Demo */}
          <div className="hero-col-right">
            <div className="demo-chat-card">
              <div className="chat-header">
                <div className="chat-avatar">A</div>
                <div className="chat-meta">
                  <div className="chat-name">ALEX IO</div>
                  <div className="chat-status">
                    <span className="status-dot"></span> {t.chatDemo?.status || 'En línea ahora'}
                  </div>
                </div>
                <div className="chat-badge">Demo</div>
              </div>
              <div className="chat-messages">
                <div className="chat-bubble bot">
                  {t.chatDemo?.msg1}
                </div>
                <div className="chat-bubble user">
                  {t.chatDemo?.msg2}
                </div>
                <div className="chat-bubble bot">
                  {t.chatDemo?.msg3}
                </div>
              </div>
              <div className="chat-input-wrapper">
                <input type="text" placeholder={t.chatDemo?.input} readOnly />
                <button type="button" className="send-btn" onClick={() => window.dispatchEvent(new CustomEvent('open-alex-chat'))}>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><line x1="22" y1="2" x2="11" y2="13"></line><polygon points="22 2 15 22 11 13 2 9 22 2"></polygon></svg>
                </button>
              </div>
              <button 
                className="chat-cta-btn"
                onClick={() => window.dispatchEvent(new CustomEvent('open-alex-chat'))}
              >
                {t.chatDemo?.cta}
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
        </div>
        
        <div className="pricing-grid">
          {t.pricing.plans.map((p, idx) => (
            <div key={idx} className={`price-card ${idx === 1 ? 'featured' : ''}`}>
              {idx === 1 && <div className="price-badge blue">{t.pricing.recommended}</div>}
              <div className="price-header">
                <div className="price-title">{p.title}</div>
                <div className="price-amount">${p.price}<span>{t.pricing.perMonth}</span></div>
                <div className="price-limit">{t.pricing.limit} <strong>{p.limitNum}</strong> {t.pricing.convs} <small>{t.pricing.limitDesc}</small></div>
              </div>
              <p className="price-desc">{p.desc}</p>
              <ul className="price-features">
                {p.features.map((feat, fIdx) => (
                  <li key={fIdx} className="price-feature">{feat}</li>
                ))}
              </ul>
              <button className="price-btn" onClick={() => window.dispatchEvent(new CustomEvent('open-alex-chat'))}>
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
            <button className="btn-gd" style={{padding:'18px 44px', fontSize:'15px'}} onClick={() => window.dispatchEvent(new CustomEvent('open-alex-chat'))}>{t.cta.btn}</button>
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
            <button className="btn-gd" style={{padding:'18px 44px', fontSize:'15px'}} onClick={() => window.dispatchEvent(new CustomEvent('open-alex-chat'))}>{t.closing.btn}</button>
            <p style={{fontSize:'14px', fontWeight:800, color:'var(--gold)', marginTop:'36px', fontFamily:'var(--fm)', letterSpacing:'.02em'}}>{t.closing.tagline}</p>
          </section>

          <CloserTrialSection />
        </>
      )}

      {/* FOOTER */}
      <footer style={{padding:'48px 5vw', borderTop:'1px solid var(--b2)', display:'flex', flexDirection:'column', gap:'20px', alignItems:'center', background:'var(--bg)', textAlign:'center'}}>
        <div style={{display:'flex', justifyContent:'space-between', width:'100%', alignItems:'center', flexWrap:'wrap', gap:'16px'}}>
          <div className="foot-logo" style={{ display: 'flex', alignItems: 'center' }}>
            <AlexIoLogo size={38} iconOnly ring />
          </div>
          <div style={{display:'flex', gap:'20px', flexWrap:'wrap', justifyContent:'center'}}>
            <a href="/politicadeprivacidad/" style={{color:'var(--tm)', textDecoration:'none', fontSize:'11px', transition:'color .2s'}} onMouseEnter={e=>e.target.style.color='var(--gold)'} onMouseLeave={e=>e.target.style.color='var(--tm)'}>Política de Privacidad</a>
            <a href="/condicionesdelservicio/" style={{color:'var(--tm)', textDecoration:'none', fontSize:'11px', transition:'color .2s'}} onMouseEnter={e=>e.target.style.color='var(--gold)'} onMouseLeave={e=>e.target.style.color='var(--tm)'}>Condiciones del Servicio</a>
            <a href="/eliminaciondedatosdelusuario/" style={{color:'var(--tm)', textDecoration:'none', fontSize:'11px', transition:'color .2s'}} onMouseEnter={e=>e.target.style.color='var(--gold)'} onMouseLeave={e=>e.target.style.color='var(--tm)'}>Eliminación de Datos</a>
          </div>
          <div style={{fontFamily:'var(--fm)', fontSize:'9px', color:'var(--td)'}}>© 2026 ALEX IO SYSTEMS</div>
        </div>
      </footer>
    </div>
  );
};

export default LandingPage;
