import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

const LandingPage = () => {
  const navigate = useNavigate();
  const [theme, setTheme] = useState('claude-light');
  const [lang, setLang] = useState('es');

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
      nav: ['Canales', 'Arquitectura', 'Inversión', 'Roadmap v2'],
      badge: 'La nueva frontera del cierre automático',
      h1: ['Cada mensaje que no', 'respondes es', 'dinero perdido.'],
      sub: 'ALEX IO convierte esos mensajes en clientes pagos, automáticamente.',
      p: 'ALEX IO responde, califica y convierte clientes automáticamente en WhatsApp y redes sociales, las 24 horas, los 7 días.',
      mini: [
        { icon: '⚡', txt: 'Respuestas en segundos' },
        { icon: '📈', txt: 'Seguimiento automático' },
        { icon: '👥', txt: 'Más ventas sin equipo' },
        { icon: '🌐', txt: 'IA multilingüe con contexto' }
      ],
      btns: ['HABLAR CON ALEX AHORA', 'Ver demo en vivo'],
      kicker1: 'Visión de producto · 2025–2026',
      secH1: ['Un solo cerebro.', 'Tres productos.'],
      products: [
        { ghost: 'IO', status: '● En Producción', title: 'ALEX IO', sub: 'Automatización comercial · Ventas · CRM', tag: 'El primer asistente de IA que responde, califica y cierra clientes en WhatsApp, Instagram y Email sin que toques nada.', feat: ['Inteligencia con redundancia automática — nunca se cae', 'Todos tus canales, un solo cerebro (WhatsApp, Instagram, Facebook, TikTok, Email)', 'CRM nativo con lead scoring automático', 'Auditoría inteligente en segundo plano', 'Responde con el conocimiento de tu negocio, no con inventos', 'Habla el idioma de cada cliente, solo'], pct: '100%' },
        { ghost: 'IN', status: '⬡ Próximamente', title: 'ALEX INCLUSIVE', sub: 'Accesibilidad universal · AIO Engine', tag: 'La primera plataforma de IA que detecta automáticamente cómo puede comunicarse cada persona y se adapta — sin configurar nada.', feat: ['Visual First: modo texto para usuarios sordos', 'Audio First: TTS con ElevenLabs + detección de idioma', 'Low Input: quick replies IA para motricidad reducida', 'Avatar en lengua de señas (Hand Talk SDK)', 'Perfil adaptativo que aprende en silencio', 'LSA en desarrollo'], pct: '35%' },
        { ghost: 'NP', status: '⬡ Próximamente', title: 'ALEX PREDICTIVE', sub: 'En desarrollo', tag: 'Estamos construyendo el próximo nivel en automatización e IA. Próximamente revelaremos los detalles.', feat: ['Integración nativa con el ecosistema ALEX', 'Innovación continua', 'Nuevas capacidades cognitivas'], pct: '0%' }
      ],
      demo: { kicker: 'Demo en vivo', h: 'Hablá con ALEX ahora.', p: 'Probá cómo ALEX califica leads en tiempo real. Respondé las preguntas y mirá cómo funciona el sistema de diagnóstico inteligente.', btn: 'Iniciar diagnóstico IA →' },
      roadmap: { h: 'Roadmap v2', date: 'En desarrollo', phases: [
        { ghost: '01', tag: 'Fase 01', week: 'Semanas 1–2 · Supabase', title: 'Cimientos adaptativos', items: ['Preferencias por usuario', 'Logs de interacción', 'Eventos accesibilidad'] },
        { ghost: '02', tag: 'Fase 02', week: 'Semanas 3–4 · Detection', title: 'Detection Layer', items: ['Whisper STT', 'Detección de idioma', 'Behavior tracker'] },
        { ghost: '03', tag: 'Fase 03', week: 'Semanas 5–6 · AIO Engine', title: 'AIO Engine', items: ['Selector de formato', 'Respuesta por contexto', 'TTS premium'] },
        { ghost: '04', tag: 'Fase 04', week: 'Semanas 7–8 · Sign', title: 'Lengua de Señas', items: ['Hand Talk SDK', 'ASL / LIBRAS / LSA', 'Partner ANDIS · CILSA'] }
      ]},
      cta: { h: '¿Cuántos clientes estás perdiendo hoy?', p: 'Cada día sin ALEX IO es dinero que no vuelve. Automatizá conversación, seguimiento y cierre con arquitectura lista para escalar.', btn: 'HABLAR CON ALEX AHORA' },
      access: 'Comienza Ahora',
      pricing: {
        promoBadge: '🔥 PRECIOS TRANSPARENTES',
        title: 'PLANES — PRECIOS DE LANZAMIENTO',
        sub: 'Últimos cupos con 50% de descuento. Elige el plan ideal para automatizar tus ventas y atención al cliente.',
        recommended: 'recomendado',
        perMonth: '/mes',
        limit: 'hasta',
        limitDesc: 'mensajes/mes por canal',
        convs: 'mensajes',
        cta: 'Comenzar Ahora',
        plans: [
          {
            title: 'Starter',
            price: '39',
            limitNum: '1.500',
            desc: 'Ideal para profesionales independientes y pequeños negocios que buscan automatizar sus primeros canales.',
            features: [
              '1 Bot de IA Activo',
              'Canales: WhatsApp + Instagram',
              'Base de Conocimientos propia (RAG)',
              'Soporte estándar por email'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            limitNum: '15.000',
            desc: 'Para empresas en crecimiento que necesitan centralizar múltiples canales y sincronizar leads con CRM.',
            features: [
              'Hasta 5 Bots de IA Activos',
              'Canales: WhatsApp, Instagram, Facebook, TikTok, Email',
              'CRM Integrado con Lead Scoring automático',
              'Auditoría inteligente en segundo plano',
              'Soporte prioritario 24/7'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            limitNum: '40.000',
            desc: 'Para corporaciones y operaciones a gran escala que requieren múltiples bots con enrutamiento avanzado.',
            features: [
              'Hasta 10 Bots de IA Activos',
              'Enrutamiento inteligente entre bots',
              'Shadow Audit avanzado con Claude',
              'Modelos a medida y prompts personalizados',
              'Soporte VIP y Account Manager dedicado'
            ]
          }
        ]
      }
    },
    en: {
      nav: ['Channels', 'Architecture', 'Pricing', 'Roadmap v2'],
      badge: 'The new frontier of automated closing',
      h1: ['Every message you', 'dont answer is', 'lost money.'],
      sub: 'ALEX IO turns those messages into paying customers, automatically.',
      p: 'ALEX IO answers, qualifies, and converts customers automatically on WhatsApp and social media, 24/7.',
      mini: [
        { icon: '⚡', txt: 'Responses in seconds' },
        { icon: '📈', txt: 'Automated follow-up' },
        { icon: '👥', txt: 'More sales without a team' },
        { icon: '🌐', txt: 'Multilingual AI with context' }
      ],
      btns: ['TALK TO ALEX NOW', 'Watch live demo'],
      kicker1: 'Product Vision · 2025–2026',
      secH1: ['One single brain.', 'Three products.'],
      products: [
        { ghost: 'IO', status: '● In Production', title: 'ALEX IO', sub: 'Commercial Automation · Sales · CRM', tag: 'The first AI assistant that answers, qualifies, and closes customers on WhatsApp, Instagram and Email without you touching anything.', feat: ['Intelligence with automatic redundancy — never goes down', 'All your channels, one single brain (WhatsApp, Instagram, Facebook, TikTok, Email)', 'Native CRM with automatic lead scoring', 'Intelligent background auditing', 'Answers with the knowledge of your business, not make-ups', 'Speaks the language of each customer, naturally'], pct: '100%' },
        { ghost: 'IN', status: '⬡ Coming Soon', title: 'ALEX INCLUSIVE', sub: 'Universal Accessibility · AIO Engine', tag: 'The first AI platform that automatically detects how each person can communicate and adapts — without configuring anything.', feat: ['Visual First: text mode for deaf users', 'Audio First: TTS with ElevenLabs + language detection', 'Low Input: AI quick replies for reduced motor skills', 'Sign language avatar (Hand Talk SDK)', 'Adaptive profile that learns in silence', 'LSA in development'], pct: '35%' },
        { ghost: 'NP', status: '⬡ Coming Soon', title: 'ALEX PREDICTIVE', sub: 'In development', tag: 'We are building the next level in automation and AI. Details will be revealed soon.', feat: ['Native integration with ALEX ecosystem', 'Continuous innovation', 'New cognitive capabilities'], pct: '0%' }
      ],
      demo: { kicker: 'Live Demo', h: 'Talk with ALEX now.', p: 'Test how ALEX qualifies leads in real-time. Answer the questions and see how the intelligent diagnostic system works.', btn: 'Start AI Diagnostic →' },
      roadmap: { h: 'Roadmap v2', date: 'In development', phases: [
        { ghost: '01', tag: 'Phase 01', week: 'Weeks 1–2 · Supabase', title: 'Adaptive Foundations', items: ['User preferences', 'Interaction logs', 'Accessibility events'] },
        { ghost: '02', tag: 'Phase 02', week: 'Weeks 3–4 · Detection', title: 'Detection Layer', items: ['Whisper STT', 'Language detection', 'Behavior tracker'] },
        { ghost: '03', tag: 'Phase 03', week: 'Weeks 5–6 · AIO Engine', title: 'AIO Engine', items: ['Format selector', 'Contextual response', 'Premium TTS'] },
        { ghost: '04', tag: 'Phase 04', week: 'Weeks 7–8 · Sign', title: 'Sign Language', items: ['Hand Talk SDK', 'ASL / LIBRAS / LSA', 'Partner ANDIS · CILSA'] }
      ]},
      cta: { h: 'How many customers are you losing today?', p: 'Every day without ALEX IO is money that doesnt return. Automate conversation, follow-up and closing with architecture ready to scale.', btn: 'TALK TO ALEX NOW' },
      access: 'Get Started',
      pricing: {
        promoBadge: '🔥 TRANSPARENT PRICING',
        title: 'PLANS — LAUNCH PRICING',
        sub: 'Last spots with 50% discount. Choose the ideal plan to automate your sales and customer service.',
        recommended: 'recommended',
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
            desc: 'Ideal for independent professionals and small businesses looking to automate their first channels.',
            features: [
              '1 Active AI Bot',
              'Channels: WhatsApp + Instagram',
              'Own Knowledge Base (RAG)',
              'Standard email support'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            limitNum: '15,000',
            desc: 'For growing companies that need to centralize multiple channels and sync leads with CRM.',
            features: [
              'Up to 5 Active AI Bots',
              'Channels: WhatsApp, Instagram, Facebook, TikTok, Email',
              'Integrated CRM with auto Lead Scoring',
              'Intelligent background auditing',
              '24/7 priority support'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            limitNum: '40.000',
            desc: 'For corporations and large-scale operations requiring multiple bots with advanced routing.',
            features: [
              'Up to 10 Active AI Bots',
              'Intelligent multi-bot routing',
              'Advanced Shadow Audit with Claude',
              'Custom models and tailored prompts',
              'VIP support and dedicated Account Manager'
            ]
          }
        ]
      }
    }
  };

  const t = content[lang] || content['es'];

  return (
    <div className="landing-root">
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=Outfit:wght@400;500;600;700;800;900&family=Plus+Jakarta+Sans:wght@400;500;600;700;800;900&family=DM+Mono&display=swap');

        *,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
        :root { 
          --gold:#C97B53; /* Marrón Terracota */
          --gold2:#D68B63; 
          --gold3:#E29B75; 
          --gold-glow:rgba(201, 123, 83, 0.35); 
          --gold-dim:rgba(201, 123, 83, 0.06); 
          --gold-mid:rgba(201, 123, 83, 0.15); 
          --ff:'Outfit', 'Plus Jakarta Sans', sans-serif; 
          --fb:'Plus Jakarta Sans', 'Outfit', sans-serif; 
          --fm:'DM Mono',monospace; 
        }
        
        [data-theme="claude-light"] { 
          --bg:#F5EFE9; /* Tostado claro */
          --bg2:#ECE6DE; 
          --bg3:#E2DACF; 
          --b1:rgba(0,0,0,0.05); 
          --b2:rgba(0,0,0,0.08); 
          --b3:rgba(0,0,0,0.12); 
          --tx:#000000; /* Pure black text */
          --tm:#4A4540; /* Dark charcoal/brown */
          --td:#7A736D; 
          --glass:rgba(0,0,0,0.02); 
          --glass-h:rgba(0,0,0,0.04); 
        }
        
        [data-theme="claude-dark"] { 
          --bg:#1A1613; /* Chocolate */
          --bg2:#241E1A; 
          --bg3:#2E2621; 
          --b1:rgba(255,255,255,0.05); 
          --b2:rgba(255,255,255,0.08); 
          --b3:rgba(255,255,255,0.12); 
          --tx:#FFFFFF; /* Pure white text */
          --tm:#D1C9C0; 
          --td:#8E847C; 
          --glass:rgba(255,255,255,0.03); 
          --glass-h:rgba(255,255,255,0.05); 
        }
        
        body{background:var(--bg);color:var(--tx);font-family:var(--fb);overflow-x:hidden;}
        .landing-root { background: var(--bg); color: var(--tx); font-family: var(--fb); }
        
        nav{position:fixed;top:0;left:0;right:0;z-index:100;padding:0 5vw;height:68px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid transparent;transition:all .4s;backdrop-filter:blur(0)}
        nav.stuck{background:var(--bg2);backdrop-filter:blur(20px);border-color:var(--b2);box-shadow: 0 4px 20px rgba(0,0,0,0.02);}
        
        .nav-links{display:flex;gap:32px;font-size:10px;font-weight:800;letter-spacing:.2em;text-transform:uppercase}
        .nav-links a{color:var(--tm);text-decoration:none;transition:color .2s;cursor:pointer}
        .nav-links a.active{color:var(--gold) !important;}
        
        .btn-gd{padding:12px 26px;background:var(--gold);border:none;border-radius:100px;color:#fff;font-size:11px;font-weight:800;letter-spacing:.08em;cursor:pointer;transition:all .3s}
        .btn-gd:hover{box-shadow: 0 0 18px var(--gold-glow); transform: translateY(-1px); background: var(--gold2); }
        
        .hero{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:120px 5vw 80px;position:relative;
          background: radial-gradient(ellipse at top center, rgba(201, 123, 83, 0.05) 0%, transparent 60%);}
        
        /* Stronger Typography settings */
        h1, h2, h3, h4, h5, h6 {
          font-family: var(--ff) !important;
          font-weight: 900 !important;
          letter-spacing: -0.03em !important;
        }
        h1 em, h2 em, h3 em {
          font-style: normal !important;
          color: var(--gold) !important;
        }

        .hero-h1{font-size:clamp(52px,8.5vw,110px);line-height:.92;margin-bottom:28px;}
        .hero-sub{font-size:clamp(16px,1.8vw,22px);color:var(--tm);max-width:600px;line-height:1.75;margin-bottom:20px;font-weight:700;}
        .hero-p{font-size:clamp(14px,1.5vw,18px);color:var(--tm);max-width:600px;line-height:1.8;margin-bottom:44px;font-weight:500;opacity:0.85;}
        
        .hero-mini{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;max-width:800px;margin-bottom:44px;}
        .mini-card{display:flex;flex-direction:column;align-items:center;gap:10px;padding:20px 16px;border:1px solid rgba(201, 123, 83, 0.12);background:rgba(201, 123, 83, 0.02);border-radius:16px;transition: transform 0.3s ease; }
        .mini-card:hover{transform: translateY(-3px); border-color: var(--gold); }
        .mini-icon{color:var(--gold);font-size:20px}
        .mini-txt{font-size:10px;font-weight:800;letter-spacing:.1em;text-transform:uppercase;color:var(--tm)}
        
        .section{padding:100px 5vw;border-top:1px solid var(--b1);}
        .sec-h{font-size:clamp(40px,5vw,72px);line-height:.93;margin-bottom:20px;}
        .timeline{display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin-top:64px;}
        .prod-card{padding:52px 44px;border:1px solid var(--b2);background:var(--bg2);position:relative;transition:all .35s;border-radius:16px;}
        .prod-card.featured{background:var(--gold-dim);border-color:var(--gold)}
        .prod-ghost{position:absolute;bottom:-30px;right:10px;font-family:var(--ff);font-size:180px;font-weight:900;color:var(--gold);opacity:.03;line-height:1;}
        .prod-status{font-family:var(--fm);font-size:9px;letter-spacing:.12em;text-transform:uppercase;padding:4px 10px;border-radius:100px;width:fit-content;margin-bottom:24px;border:1px solid var(--gold-mid);color:var(--gold)}
        .prod-title{font-size:42px;line-height:1;margin-bottom:6px}
        .prod-feat{display:flex;flex-direction:column;gap:10px;margin-top:20px}
        .pfeat{display:flex;gap:12px;font-size:12px;color:var(--tm);line-height:1.6;align-items:flex-start}
        .pfeat::before{content:'';width:4px;height:4px;border-radius:50%;background:var(--gold);margin-top:6px;flex-shrink:0}
        
        .roadmap-phases{display:grid;grid-template-columns:repeat(4,1fr);gap:2px;margin-top:40px}
        .rphase{padding:36px 28px;background:var(--bg2);border:1px solid var(--b2);position:relative;overflow:hidden;border-radius:16px;}
        
        .pricing-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 32px; max-width: 1200px; margin: 40px auto 0; }
        .price-card { padding: 44px 36px; border: 1px solid var(--b2); background: var(--bg2); border-radius: 24px; position: relative; transition: all 0.3s ease; display: flex; flex-direction: column; text-align: left; }
        .price-card.featured { border-color: var(--gold); box-shadow: 0 10px 30px rgba(201, 123, 83, 0.08); }
        .price-badge { position: absolute; top: 24px; right: 24px; padding: 4px 12px; border-radius: 100px; font-size: 11px; font-weight: 800; text-transform: uppercase; font-family: var(--fm); }
        .price-badge.blue { background: rgba(201, 123, 83, 0.1); color: var(--gold); border: 1px solid var(--gold-mid); }
        .price-header { margin-bottom: 24px; }
        .price-title { font-size: 20px; font-weight: 800; color: var(--tx); margin-bottom: 8px; }
        .price-amount { font-size: 48px; line-height: 1; color: var(--tx); }
        .price-amount span { font-size: 16px; font-weight: 500; color: var(--tm); }
        .price-limit { font-size: 14px; color: var(--tx); margin-top: 12px; font-weight: 600; }
        .price-limit small{font-size:11px;color:var(--td);margin-left:4px;}
        .price-desc { font-size: 13px; color: var(--tm); line-height: 1.5; margin-bottom: 24px; min-height: 60px; }
        .price-features { border-top: 1px solid var(--b2); padding-top: 24px; margin-top: auto; display: flex; flex-direction: column; gap: 12px; margin-bottom: 32px; list-style: none; }
        .price-feature { display: flex; align-items: flex-start; gap: 10px; font-size: 13px; color: var(--tm); line-height: 1.4; }
        .price-feature::before { content: '✓'; color: var(--gold); font-weight: bold; flex-shrink: 0; }
        .price-btn { width: 100%; padding: 14px; border-radius: 100px; border: 1px solid var(--b2); background: var(--glass); color: var(--tx); font-size: 12px; font-weight: 800; letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer; transition: all 0.2s ease; text-align: center; }
        .price-btn:hover { background: var(--tx); color: var(--bg); border-color: var(--tx); }
        .price-card.featured .price-btn { background: var(--gold); color: #fff; border-color: var(--gold); }
        .price-card.featured .price-btn:hover { background: var(--gold2); border-color: var(--gold2); }
        
        .promo-badge {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 8px 20px;
          background: rgba(201, 123, 83, 0.08);
          border: 1px solid rgba(201, 123, 83, 0.25);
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
          0%, 100% { box-shadow: 0 0 5px rgba(201, 123, 83, 0.05); border-color: rgba(201, 123, 83, 0.25); }
          50% { box-shadow: 0 0 15px rgba(201, 123, 83, 0.15); border-color: rgba(201, 123, 83, 0.5); }
        }
        
        @keyframes logo-float {
          0%, 100% { transform: translateY(0); }
          50% { transform: translateY(-8px); }
        }
        
        /* Custom overrides for the global floating chat widget and WhatsApp float to match the gold/black logo */
        a[href*="wa.me"] {
          background-color: var(--bg) !important;
          border: 2px solid var(--gold) !important;
          box-shadow: 0 0 18px rgba(201, 123, 83, 0.4) !important;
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
          box-shadow: 0 0 25px rgba(201, 123, 83, 0.6) !important;
        }

        div[style*="zIndex: 9999"] > button {
          background: var(--bg) !important;
          border: 2px solid var(--gold) !important;
          box-shadow: 0 0 18px rgba(201, 123, 83, 0.4) !important;
          color: var(--gold) !important;
          font-size: 24px !important;
          transition: all 0.3s ease !important;
        }
        div[style*="zIndex: 9999"] > button:hover {
          transform: scale(1.1) !important;
          box-shadow: 0 0 25px rgba(201, 123, 83, 0.6) !important;
        }

        div[style*="zIndex: 9999"] > div[style*="width: 380px"] {
          background-color: var(--bg2) !important;
          border: 2px solid var(--gold) !important;
          box-shadow: 0 10px 40px rgba(201, 123, 83, 0.25) !important;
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
          border: 1px solid var(--b2) !important;
          color: var(--tx) !important;
        }

        div[style*="zIndex: 9999"] form {
          background-color: var(--bg) !important;
          border-top: 2px solid var(--gold) !important;
        }
        div[style*="zIndex: 9999"] form input {
          background-color: var(--bg2) !important;
          color: var(--tx) !important;
          border: 1px solid var(--b2) !important;
        }
        div[style*="zIndex: 9999"] form button {
          background-color: var(--gold) !important;
          color: #ffffff !important;
        }

        /* Responsive */
        @media (max-width: 768px) {
          .hero-mini{grid-template-columns:1fr 1fr;gap:10px;}
          .timeline{grid-template-columns:1fr;}
          .roadmap-phases{grid-template-columns:1fr;}
          .pricing-grid{grid-template-columns:1fr;}
          .nav-links{gap:20px;font-size:9px;}
          .hero{padding:140px 5vw 60px;}
        }
      `}</style>

      {/* NAV */}
      <nav id="nav">
        <a className="nav-logo" href="#" style={{ display: 'flex', alignItems: 'center', gap: '12px', textDecoration: 'none' }}>
          {/* Terracota starburst vector logo exactly like in the attached image */}
          <div style={{ color: 'var(--gold)', display: 'flex', alignItems: 'center', justify: 'center' }}>
            <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
              <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
              <line x1="12" y1="6" x2="12" y2="2" />
              <line x1="12" y1="18" x2="12" y2="22" />
              <line x1="6" y1="12" x2="2" y2="12" />
              <line x1="18" y1="12" x2="22" y2="12" />
              <line x1="7.76" y1="7.76" x2="4.22" y2="4.22" />
              <line x1="16.24" y1="16.24" x2="19.78" y2="19.78" />
              <line x1="7.76" y1="16.24" x2="4.22" y2="19.78" />
              <line x1="16.24" y1="7.76" x2="19.78" y2="4.22" />
            </svg>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', lineHeight: '1' }}>
            <span style={{ fontFamily: 'var(--ff)', fontSize: '22px', fontWeight: '900', color: 'var(--tx)', letterSpacing: '-0.02em' }}>
              ALEX <span style={{ color: 'var(--gold)' }}>IO</span>
            </span>
            <span style={{ fontFamily: 'var(--fb)', fontSize: '6.5px', fontWeight: '800', color: 'var(--gold)', letterSpacing: '0.24em', textTransform: 'uppercase', marginTop: '3px' }}>
              NEURAL COMMAND
            </span>
          </div>
        </a>
        <div className="nav-links">
          <a onClick={() => scroll2('productos')} data-sec="productos">{t.nav[0]}</a>
          <a onClick={() => scroll2('productos')} data-sec="productos">{t.nav[1]}</a>
          <a onClick={() => scroll2('inversion')} data-sec="inversion">{t.nav[2]}</a>
          <a onClick={() => scroll2('roadmap')} data-sec="roadmap">{t.nav[3]}</a>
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
        {/* Large beautiful floating brand starburst logo representing the provided image */}
        <div className="hero-logo-container" style={{
          color: 'var(--gold)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          marginBottom: '36px',
          animation: 'logo-float 4s ease-in-out infinite'
        }}>
          <svg viewBox="0 0 24 24" width="80" height="80" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
            <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
            <line x1="12" y1="6" x2="12" y2="2" />
            <line x1="12" y1="18" x2="12" y2="22" />
            <line x1="6" y1="12" x2="2" y2="12" />
            <line x1="18" y1="12" x2="22" y2="12" />
            <line x1="7.76" y1="7.76" x2="4.22" y2="4.22" />
            <line x1="16.24" y1="16.24" x2="19.78" y2="19.78" />
            <line x1="7.76" y1="16.24" x2="4.22" y2="19.78" />
            <line x1="16.24" y1="7.76" x2="19.78" y2="4.22" />
          </svg>
        </div>

        <div className="hero-badge" style={{display:'inline-flex', padding:'8px 18px', border:'1px solid var(--b2)', borderRadius:'100px', fontFamily:'var(--fm)', fontSize:'11px', color:'var(--tm)', marginBottom:'40px'}}>{t.badge}</div>
        <h1 className="hero-h1">{t.h1[0]}<br/>{t.h1[1]}<br/><em>{t.h1[2]}</em></h1>
        <p className="hero-sub">{t.sub}</p>
        <p className="hero-p">{t.p}</p>
        
        <div className="hero-mini">
          {t.mini.map((m, i) => (
            <div key={i} className="mini-card">
              <div className="mini-icon">{m.icon}</div>
              <div className="mini-txt">{m.txt}</div>
            </div>
          ))}
        </div>

        <div className="hero-btns" style={{marginTop:'50px', display:'flex', gap:'14px'}}>
          <button 
            className="btn-gd" 
            style={{padding:'18px 44px', fontSize:'14px'}}
            onClick={() => window.dispatchEvent(new CustomEvent('open-alex-chat'))}
          >
            {t.btns[0]}
          </button>
          <button className="hbtn-s" onClick={() => scroll2('productos')} style={{padding:'18px 36px', background:'none', border:'1px solid var(--b2)', borderRadius:'100px', color:'var(--tm)', cursor:'pointer'}}>{t.btns[1]}</button>
        </div>
      </section>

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

      {/* FOOTER */}
      <footer style={{padding:'48px 5vw', borderTop:'1px solid var(--b2)', display:'flex', flexDirection:'column', gap:'20px', alignItems:'center', background:'var(--bg)', textAlign:'center'}}>
        <div style={{display:'flex', justifyContent:'space-between', width:'100%', alignItems:'center', flexWrap:'wrap', gap:'16px'}}>
          <div className="foot-logo" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
            <div style={{ color: 'var(--gold)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
                <line x1="12" y1="6" x2="12" y2="2" />
                <line x1="12" y1="18" x2="12" y2="22" />
                <line x1="6" y1="12" x2="2" y2="12" />
                <line x1="18" y1="12" x2="22" y2="12" />
              </svg>
            </div>
            <span style={{ fontFamily: 'var(--ff)', fontSize: '18px', fontWeight: 'bold', color: 'var(--tx)' }}>
              ALEX <span style={{ color: 'var(--gold)' }}>IO</span>
            </span>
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
