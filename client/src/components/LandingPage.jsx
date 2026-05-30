import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';

const LandingPage = () => {
  const navigate = useNavigate();
  const [theme, setTheme] = useState('onyx');
  const [lang, setLang] = useState('es');

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    const handleScroll = () => {
      document.getElementById('nav')?.classList.toggle('stuck', window.scrollY > 40);
    };
    window.addEventListener('scroll', handleScroll);

    // Track referral clicks
    const searchParams = new URLSearchParams(window.location.search);
    const refCode = searchParams.get('ref');
    if (refCode) {
      localStorage.setItem('alex_io_ref', refCode);
      fetch((import.meta.env.VITE_API_URL || '') + '/api/partners/click', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ referralCode: refCode })
      }).catch(err => console.warn('Referral click tracking failed', err));
    }

    return () => window.removeEventListener('scroll', handleScroll);
  }, [theme]);

  const toggleTheme = () => setTheme(theme === 'onyx' ? 'silver' : 'onyx');
  const scroll2 = (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' });
  const handleEnter = () => navigate('/login');

  const content = {
    es: {
      nav: ['Canales', 'Arquitectura', 'Inversión', 'Roadmap v2'],
      badge: 'La nueva frontera del cierre automático',
      h1: ['Cada mensaje que no', 'respondes es', 'dinero perdido.'],
      p: 'ALEX IO responde, califica y convierte clientes automáticamente en WhatsApp y redes sociales, las 24 horas, los 7 días.',
      mini: [
        { icon: '⚡', txt: 'Respuestas en segundos' },
        { icon: '📈', txt: 'Seguimiento automático' },
        { icon: '👥', txt: 'Más ventas sin equipo' },
        { icon: '🌐', txt: 'IA multilingüe con contexto' }
      ],
      btns: ['HABLAR CON ALEX AHORA', 'Ver demo en vivo'],
      kicker1: 'Visión de producto · 2025–2026',
      secH1: ['Tres productos.', 'Un solo cerebro.'],
      products: [
        { ghost: 'IO', status: '● Disponible hoy · 80%', title: 'ALEX IO', sub: 'Automatización comercial · Ventas · CRM', tag: 'El primer asistente de IA que responde, califica y cierra clientes en WhatsApp, Instagram y Email sin que toques nada.', feat: ['Inteligencia con redundancia automática — nunca se cae', 'Todos tus canales, un solo cerebro (WhatsApp, Instagram, Facebook, TikTok, Email)', 'CRM nativo con lead scoring automático', 'Auditoría inteligente en segundo plano', 'Responde con el conocimiento de tu negocio, no con inventos', 'Habla el idioma de cada cliente, solo'], pct: '80%' },
        { ghost: 'IN', status: '⬡ Próximamente', title: 'ALEX INCLUSIVE', sub: 'Accesibilidad universal · AIO Engine', tag: 'La primera plataforma de IA que detecta automáticamente cómo puede comunicarse cada persona y se adapta — sin configurar nada.', feat: ['Visual First: modo texto para usuarios sordos', 'Audio First: TTS con ElevenLabs + detección de idioma', 'Low Input: quick replies IA para motricidad reducida', 'Avatar en lengua de señas (Hand Talk SDK)', 'Perfil adaptativo que aprende en silencio', 'LSA en desarrollo'], pct: '35%' },
        { ghost: 'TB', status: '◈ Diciembre 2025', title: 'ALEX TRANSLATE', sub: 'Comunicación inteligente para un mundo sin barreras', tag: 'Comunicación inteligente para un mundo sin barreras. Traducción espontánea, inmersión lingüística y guía turística IA en cualquier idioma y canal.', feat: ['Tutor de idiomas conversacional — aprende hablando', 'Inmersión espontánea: el bot cambia de idioma según el contexto', 'Guía turística IA con knowledge base de destinos', 'Traducción en tiempo real bidireccional', 'Corrección contextual de errores gramaticales', 'Mercados: turismo, academias, educación remota'], pct: '15%' }
      ],
      demo: { kicker: 'Demo en vivo', h: 'Hablá con ALEX ahora.', p: 'Probá cómo ALEX califica leads en tiempo real. Respondé las preguntas y mirá cómo funciona el sistema de diagnóstico inteligente.', btn: 'Iniciar diagnóstico IA →' },
      roadmap: { h: 'Roadmap v2', date: 'En desarrollo', phases: [
        { ghost: '01', tag: 'Fase 01', week: 'Semanas 1–2 · Supabase', title: 'Cimientos adaptativos', items: ['Preferencias por usuario', 'Logs de interacción', 'Eventos accesibilidad'] },
        { ghost: '02', tag: 'Fase 02', week: 'Semanas 3–4 · Detection', title: 'Detection Layer', items: ['Whisper STT', 'Detección de idioma', 'Behavior tracker'] },
        { ghost: '03', tag: 'Fase 03', week: 'Semanas 5–6 · AIO Engine', title: 'AIO Engine', items: ['Selector de formato', 'Respuesta por contexto', 'TTS premium'] },
        { ghost: '04', tag: 'Fase 04', week: 'Semanas 7–8 · Sign', title: 'Lengua de Señas', items: ['Hand Talk SDK', 'ASL / LIBRAS / LSA', 'Partner ANDIS · CILSA'] }
      ]},
      cta: { h: '¿Cuántos clientes estás perdiendo hoy?', p: 'Cada día sin ALEX IO es dinero que no vuelve. Automatizá conversación, seguimiento y cierre con arquitectura lista para escalar.', btn: 'HABLAR CON ALEX AHORA' },
      access: 'ACCESO MASTER',
      pricing: {
        promoBadge: '🔥 PRECIOS DE LANZAMIENTO — Últimos cupos con 50% de descuento',
        title: 'PLANES — PRECIOS TRANSPARENTES',
        sub: 'Elige el plan ideal para automatizar tus ventas y atención al cliente.',
        recommended: 'recomendado',
        perMonth: '/mes',
        limit: 'hasta',
        convs: 'conversaciones',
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
      p: 'ALEX IO answers, qualifies, and converts customers automatically on WhatsApp and social media, 24/7.',
      mini: [
        { icon: '⚡', txt: 'Responses in seconds' },
        { icon: '📈', txt: 'Automated follow-up' },
        { icon: '👥', txt: 'More sales without a team' },
        { icon: '🌐', txt: 'Multilingual AI with context' }
      ],
      btns: ['TALK TO ALEX NOW', 'Watch live demo'],
      kicker1: 'Product Vision · 2025–2026',
      secH1: ['Three products.', 'One single brain.'],
      products: [
        { ghost: 'IO', status: '● Available today · 80%', title: 'ALEX IO', sub: 'Commercial Automation · Sales · CRM', tag: 'The first AI assistant that answers, qualifies, and closes customers on WhatsApp, Instagram and Email without you touching anything.', feat: ['Intelligence with automatic redundancy — never goes down', 'All your channels, one single brain (WhatsApp, Instagram, Facebook, TikTok, Email)', 'Native CRM with automatic lead scoring', 'Intelligent background auditing', 'Answers with the knowledge of your business, not make-ups', 'Speaks the language of each customer, naturally'], pct: '80%' },
        { ghost: 'IN', status: '⬡ Coming Soon', title: 'ALEX INCLUSIVE', sub: 'Universal Accessibility · AIO Engine', tag: 'The first AI platform that automatically detects how each person can communicate and adapts — without configuring anything.', feat: ['Visual First: text mode for deaf users', 'Audio First: TTS with ElevenLabs + language detection', 'Low Input: AI quick replies for reduced motor skills', 'Sign language avatar (Hand Talk SDK)', 'Adaptive profile that learns in silence', 'LSA in development'], pct: '35%' },
        { ghost: 'TB', status: '◈ December 2025', title: 'ALEX TRANSLATE', sub: 'Intelligent communication for a world without barriers', tag: 'Intelligent communication for a world without barriers. Spontaneous translation, linguistic immersion and AI tour guide in any language and channel.', feat: ['Conversational language tutor — learn by speaking', 'Spontaneous immersion: the bot changes language according to context', 'AI tour guide with knowledge base of destinations', 'Real-time bidirectional translation', 'Contextual correction of grammatical errors', 'Markets: tourism, academies, remote education'], pct: '15%' }
      ],
      demo: { kicker: 'Live Demo', h: 'Talk with ALEX now.', p: 'Test how ALEX qualifies leads in real-time. Answer the questions and see how the intelligent diagnostic system works.', btn: 'Start AI Diagnostic →' },
      roadmap: { h: 'Roadmap v2', date: 'In development', phases: [
        { ghost: '01', tag: 'Phase 01', week: 'Weeks 1–2 · Supabase', title: 'Adaptive Foundations', items: ['User preferences', 'Interaction logs', 'Accessibility events'] },
        { ghost: '02', tag: 'Phase 02', week: 'Weeks 3–4 · Detection', title: 'Detection Layer', items: ['Whisper STT', 'Language detection', 'Behavior tracker'] },
        { ghost: '03', tag: 'Phase 03', week: 'Weeks 5–6 · AIO Engine', title: 'AIO Engine', items: ['Format selector', 'Contextual response', 'Premium TTS'] },
        { ghost: '04', tag: 'Phase 04', week: 'Weeks 7–8 · Sign', title: 'Sign Language', items: ['Hand Talk SDK', 'ASL / LIBRAS / LSA', 'Partner ANDIS · CILSA'] }
      ]},
      cta: { h: 'How many customers are you losing today?', p: 'Every day without ALEX IO is money that doesnt return. Automate conversation, follow-up and closing with architecture ready to scale.', btn: 'TALK TO ALEX NOW' },
      access: 'MASTER ACCESS',
      pricing: {
        promoBadge: '🔥 LAUNCH PRICING — Last spots with 50% discount',
        title: 'PLANS — TRANSPARENT PRICING',
        sub: 'Choose the ideal plan to automate your sales and customer service.',
        recommended: 'recommended',
        perMonth: '/mo',
        limit: 'up to',
        convs: 'conversations',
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
            limitNum: '40,000',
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
    },
    fr: {
      nav: ['Canaux', 'Architecture', 'Tarifs', 'Roadmap v2'],
      badge: 'La nouvelle frontière de la vente automatisée',
      h1: ['Chaque message sans', 'réponse est de', "l'argent perdu."],
      p: "ALEX IO répond, qualifie et convertit vos clients automatiquement sur WhatsApp et les réseaux sociaux, 24h/24, 7j/7.",
      mini: [
        { icon: '⚡', txt: 'Réponses en quelques secondes' },
        { icon: '📈', txt: 'Suivi automatique' },
        { icon: '👥', txt: 'Plus de ventes sans équipe' },
        { icon: '🌐', txt: 'IA multilingue avec contexte' }
      ],
      btns: ["PARLER À ALEX MAINTENANT", 'Voir la démo en direct'],
      kicker1: 'Vision produit · 2025–2026',
      secH1: ['Trois produits.', 'Un seul cerveau.'],
      products: [
        { ghost: 'IO', status: '● Disponible aujourd\'hui · 80%', title: 'ALEX IO', sub: 'Automatisation commerciale · Ventes · CRM', tag: 'Le premier assistant IA qui répond, qualifie et conclut des clients sur WhatsApp, Instagram et Email sans que vous ayez à intervenir.', feat: ["Intelligence avec redondance automatique — ne tombe jamais en panne", "Tous vos canaux, un seul cerveau (WhatsApp, Instagram, Facebook, TikTok, Email)", "CRM natif avec lead scoring automatique", "Audit intelligent en arrière-plan", "Répond avec la connaissance de votre entreprise, pas des inventions", "Parle la langue de chaque client, naturellement"], pct: '80%' },
        { ghost: 'IN', status: '⬡ Bientôt disponible', title: 'ALEX INCLUSIVE', sub: 'Accessibilité universelle · Moteur AIO', tag: "La première plateforme IA qui détecte automatiquement comment chaque personne peut communiquer et s'adapte — sans rien configurer.", feat: ['Visual First : mode texte pour les utilisateurs sourds', 'Audio First : TTS avec ElevenLabs + détection de langue', 'Low Input : réponses rapides IA pour motricité réduite', 'Avatar en langue des signes (Hand Talk SDK)', "Profil adaptatif qui apprend en silence", 'LSA en développement'], pct: '35%' },
        { ghost: 'TB', status: '◈ Décembre 2025', title: 'ALEX TRANSLATE', sub: 'Communication intelligente pour un monde sans barrières', tag: "Communication intelligente pour un monde sans barrières. Traduction spontanée, immersion linguistique et guide touristique IA dans n'importe quelle langue.", feat: ['Tuteur de langue conversationnel — apprenez en parlant', 'Immersion spontanée : le bot change de langue selon le contexte', 'Guide touristique IA avec base de connaissances de destinations', 'Traduction bidirectionnelle en temps réel', "Correction contextuelle des erreurs grammaticales", 'Marchés : tourisme, académies, éducation à distance'], pct: '15%' }
      ],
      demo: { kicker: 'Démo en direct', h: 'Parlez avec ALEX maintenant.', p: 'Testez comment ALEX qualifie les leads en temps réel. Répondez aux questions et voyez comment fonctionne le système de diagnostic intelligent.', btn: 'Démarrer le diagnostic IA →' },
      roadmap: { h: 'Roadmap v2', date: 'En développement', phases: [
        { ghost: '01', tag: 'Phase 01', week: 'Semaines 1–2 · Supabase', title: 'Fondations adaptatives', items: ['Préférences utilisateur', "Journaux d'interaction", 'Événements accessibilité'] },
        { ghost: '02', tag: 'Phase 02', week: 'Semaines 3–4 · Détection', title: 'Couche de détection', items: ['Whisper STT', 'Détection de langue', 'Suivi comportemental'] },
        { ghost: '03', tag: 'Phase 03', week: 'Semaines 5–6 · Moteur AIO', title: 'Moteur AIO', items: ['Sélecteur de format', 'Réponse contextuelle', 'TTS premium'] },
        { ghost: '04', tag: 'Phase 04', week: 'Semaines 7–8 · Signes', title: 'Langue des signes', items: ['Hand Talk SDK', 'ASL / LIBRAS / LSA', 'Partenaire ANDIS · CILSA'] }
      ]},
      cta: { h: 'Combien de clients perdez-vous aujourd\'hui ?', p: "Chaque jour sans ALEX IO est de l'argent qui ne revient pas. Automatisez la conversation, le suivi et la conclusion avec une architecture prête à l'échelle.", btn: 'PARLER À ALEX MAINTENANT' },
      access: 'ACCÈS MASTER',
      pricing: {
        promoBadge: '🔥 PRIX DE LANCEMENT — Dernières places à 50% de réduction',
        title: 'PLANS — TARIFS TRANSPARENTS',
        sub: 'Choisissez le plan idéal pour automatiser vos ventes et votre service client.',
        recommended: 'recommandé',
        perMonth: '/mois',
        limit: "jusqu'à",
        convs: 'conversations',
        cta: 'Commencer maintenant',
        plans: [
          { title: 'Starter', price: '39', limitNum: '1.500', desc: 'Idéal pour les professionnels indépendants et les petites entreprises qui souhaitent automatiser leurs premiers canaux.', features: ['1 Bot IA Actif', 'Canaux : WhatsApp + Instagram', 'Base de connaissances propre (RAG)', 'Support standard par email'] },
          { title: 'Pro', price: '147', limitNum: '15.000', desc: 'Pour les entreprises en croissance qui ont besoin de centraliser plusieurs canaux et de synchroniser les leads avec le CRM.', features: ["Jusqu'à 5 Bots IA Actifs", 'Canaux : WhatsApp, Instagram, Facebook, TikTok, Email', 'CRM intégré avec Lead Scoring automatique', 'Audit intelligent en arrière-plan', 'Support prioritaire 24/7'] },
          { title: 'Enterprise', price: '297', limitNum: '40.000', desc: 'Pour les grandes entreprises nécessitant plusieurs bots avec routage avancé.', features: ["Jusqu'à 10 Bots IA Actifs", 'Routage intelligent multi-bots', 'Shadow Audit avancé avec Claude', 'Modèles personnalisés et prompts sur mesure', 'Support VIP et Account Manager dédié'] }
        ]
      }
    },
    de: {
      nav: ['Kanäle', 'Architektur', 'Preise', 'Roadmap v2'],
      badge: 'Die neue Grenze des automatisierten Vertriebs',
      h1: ['Jede unbeantwortete', 'Nachricht ist', 'verlorenes Geld.'],
      p: 'ALEX IO antwortet, qualifiziert und konvertiert Kunden automatisch auf WhatsApp und sozialen Medien, 24/7.',
      mini: [
        { icon: '⚡', txt: 'Antworten in Sekunden' },
        { icon: '📈', txt: 'Automatisches Follow-up' },
        { icon: '👥', txt: 'Mehr Umsatz ohne Team' },
        { icon: '🌐', txt: 'Mehrsprachige KI mit Kontext' }
      ],
      btns: ['JETZT MIT ALEX SPRECHEN', 'Live-Demo ansehen'],
      kicker1: 'Produktvision · 2025–2026',
      secH1: ['Drei Produkte.', 'Ein einziges Gehirn.'],
      products: [
        { ghost: 'IO', status: '● Heute verfügbar · 80%', title: 'ALEX IO', sub: 'Vertriebsautomatisierung · Verkauf · CRM', tag: 'Der erste KI-Assistent, der Kunden auf WhatsApp, Instagram und Email antwortet, qualifiziert und abschließt — ohne Ihr Zutun.', feat: ['Intelligenz mit automatischer Redundanz — fällt nie aus', 'Alle Ihre Kanäle, ein einziges Gehirn (WhatsApp, Instagram, Facebook, TikTok, Email)', 'Natives CRM mit automatischem Lead-Scoring', 'Intelligente Hintergrundprüfung', 'Antwortet mit dem Wissen Ihres Unternehmens', 'Spricht die Sprache jedes Kunden, natürlich'], pct: '80%' },
        { ghost: 'IN', status: '⬡ Demnächst', title: 'ALEX INCLUSIVE', sub: 'Universelle Zugänglichkeit · AIO Engine', tag: 'Die erste KI-Plattform, die automatisch erkennt, wie jede Person kommunizieren kann, und sich ohne Konfiguration anpasst.', feat: ['Visual First: Textmodus für gehörlose Nutzer', 'Audio First: TTS mit ElevenLabs + Spracherkennung', 'Low Input: KI-Schnellantworten für eingeschränkte Motorik', 'Gebärdensprach-Avatar (Hand Talk SDK)', 'Adaptives Profil, das still lernt', 'LSA in Entwicklung'], pct: '35%' },
        { ghost: 'TB', status: '◈ Dezember 2025', title: 'ALEX TRANSLATE', sub: 'Intelligente Kommunikation für eine Welt ohne Barrieren', tag: 'Intelligente Kommunikation für eine Welt ohne Barrieren. Spontane Übersetzung, sprachliche Immersion und KI-Reiseführer in jeder Sprache.', feat: ['Gesprächs-Sprachtutor — lernen durch Sprechen', 'Spontane Immersion: Bot wechselt Sprache je nach Kontext', 'KI-Reiseführer mit Wissensdatenbank zu Reisezielen', 'Bidirektionale Echtzeit-Übersetzung', 'Kontextuelle Grammatikkorrektur', 'Märkte: Tourismus, Akademien, Fernunterricht'], pct: '15%' }
      ],
      demo: { kicker: 'Live Demo', h: 'Jetzt mit ALEX sprechen.', p: 'Testen Sie, wie ALEX Leads in Echtzeit qualifiziert. Beantworten Sie die Fragen und sehen Sie, wie das intelligente Diagnosesystem funktioniert.', btn: 'KI-Diagnose starten →' },
      roadmap: { h: 'Roadmap v2', date: 'In Entwicklung', phases: [
        { ghost: '01', tag: 'Phase 01', week: 'Wochen 1–2 · Supabase', title: 'Adaptive Grundlagen', items: ['Benutzereinstellungen', 'Interaktionsprotokolle', 'Barrierefreiheitsereignisse'] },
        { ghost: '02', tag: 'Phase 02', week: 'Wochen 3–4 · Erkennung', title: 'Erkennungsschicht', items: ['Whisper STT', 'Spracherkennung', 'Verhaltens-Tracker'] },
        { ghost: '03', tag: 'Phase 03', week: 'Wochen 5–6 · AIO Engine', title: 'AIO Engine', items: ['Format-Selektor', 'Kontextuelle Antwort', 'Premium TTS'] },
        { ghost: '04', tag: 'Phase 04', week: 'Wochen 7–8 · Zeichen', title: 'Gebärdensprache', items: ['Hand Talk SDK', 'ASL / LIBRAS / LSA', 'Partner ANDIS · CILSA'] }
      ]},
      cta: { h: 'Wie viele Kunden verlieren Sie heute?', p: 'Jeder Tag ohne ALEX IO ist Geld, das nicht zurückkommt. Automatisieren Sie Gespräch, Follow-up und Abschluss mit skalierbarer Architektur.', btn: 'JETZT MIT ALEX SPRECHEN' },
      access: 'MASTER-ZUGANG',
      pricing: {
        promoBadge: '🔥 EINFÜHRUNGSPREISE — Letzte Plätze mit 50% Rabatt',
        title: 'PLÄNE — TRANSPARENTE PREISE',
        sub: 'Wählen Sie den idealen Plan, um Ihren Vertrieb und Kundenservice zu automatisieren.',
        recommended: 'empfohlen',
        perMonth: '/Monat',
        limit: 'bis zu',
        convs: 'Konversationen',
        cta: 'Jetzt starten',
        plans: [
          { title: 'Starter', price: '39', limitNum: '1.500', desc: 'Ideal für unabhängige Fachleute und kleine Unternehmen, die ihre ersten Kanäle automatisieren möchten.', features: ['1 aktiver KI-Bot', 'Kanäle: WhatsApp + Instagram', 'Eigene Wissensdatenbank (RAG)', 'Standard E-Mail-Support'] },
          { title: 'Pro', price: '147', limitNum: '15.000', desc: 'Für wachsende Unternehmen, die mehrere Kanäle zentralisieren und Leads mit CRM synchronisieren müssen.', features: ['Bis zu 5 aktive KI-Bots', 'Kanäle: WhatsApp, Instagram, Facebook, TikTok, Email', 'Integriertes CRM mit automatischem Lead-Scoring', 'Intelligente Hintergrundprüfung', '24/7 Prioritäts-Support'] },
          { title: 'Enterprise', price: '297', limitNum: '40.000', desc: 'Für Großunternehmen, die mehrere Bots mit erweitertem Routing benötigen.', features: ['Bis zu 10 aktive KI-Bots', 'Intelligentes Multi-Bot-Routing', 'Erweitertes Shadow Audit mit Claude', 'Maßgeschneiderte Modelle und Prompts', 'VIP-Support und dedizierter Account Manager'] }
        ]
      }
    },
    pt: {
      nav: ['Canais', 'Arquitetura', 'Preços', 'Roadmap v2'],
      badge: 'A nova fronteira do fechamento automático de vendas',
      h1: ['Cada mensagem que', 'você não responde é', 'dinheiro perdido.'],
      p: 'ALEX IO responde, qualifica e converte clientes automaticamente no WhatsApp e redes sociais, 24 horas por dia, 7 dias por semana.',
      mini: [
        { icon: '⚡', txt: 'Respostas em segundos' },
        { icon: '📈', txt: 'Acompanhamento automático' },
        { icon: '👥', txt: 'Mais vendas sem equipe' },
        { icon: '🌐', txt: 'IA multilíngue com contexto' }
      ],
      btns: ['FALAR COM ALEX AGORA', 'Ver demo ao vivo'],
      kicker1: 'Visão do produto · 2025–2026',
      secH1: ['Três produtos.', 'Um único cérebro.'],
      products: [
        { ghost: 'IO', status: '● Disponível hoje · 80%', title: 'ALEX IO', sub: 'Automação comercial · Vendas · CRM', tag: 'O primeiro assistente de IA que responde, qualifica e fecha clientes no WhatsApp, Instagram e Email sem que você precise fazer nada.', feat: ['Inteligência com redundância automática — nunca cai', 'Todos os seus canais, um único cérebro (WhatsApp, Instagram, Facebook, TikTok, Email)', 'CRM nativo com lead scoring automático', 'Auditoria inteligente em segundo plano', 'Responde com o conhecimento do seu negócio, não com invenções', 'Fala o idioma de cada cliente, naturalmente'], pct: '80%' },
        { ghost: 'IN', status: '⬡ Em breve', title: 'ALEX INCLUSIVE', sub: 'Acessibilidade universal · Motor AIO', tag: 'A primeira plataforma de IA que detecta automaticamente como cada pessoa pode se comunicar e se adapta — sem configurar nada.', feat: ['Visual First: modo texto para usuários surdos', 'Audio First: TTS com ElevenLabs + detecção de idioma', 'Low Input: respostas rápidas de IA para mobilidade reduzida', 'Avatar em língua de sinais (Hand Talk SDK)', 'Perfil adaptativo que aprende em silêncio', 'LSA em desenvolvimento'], pct: '35%' },
        { ghost: 'TB', status: '◈ Dezembro 2025', title: 'ALEX TRANSLATE', sub: 'Comunicação inteligente para um mundo sem barreiras', tag: 'Comunicação inteligente para um mundo sem barreiras. Tradução espontânea, imersão linguística e guia turístico de IA em qualquer idioma e canal.', feat: ['Tutor de idiomas conversacional — aprenda falando', 'Imersão espontânea: o bot muda de idioma conforme o contexto', 'Guia turístico IA com base de conhecimento de destinos', 'Tradução bidirecional em tempo real', 'Correção contextual de erros gramaticais', 'Mercados: turismo, academias, educação remota'], pct: '15%' }
      ],
      demo: { kicker: 'Demo ao vivo', h: 'Fale com ALEX agora.', p: 'Teste como ALEX qualifica leads em tempo real. Responda às perguntas e veja como funciona o sistema de diagnóstico inteligente.', btn: 'Iniciar diagnóstico IA →' },
      roadmap: { h: 'Roadmap v2', date: 'Em desenvolvimento', phases: [
        { ghost: '01', tag: 'Fase 01', week: 'Semanas 1–2 · Supabase', title: 'Fundações adaptativas', items: ['Preferências do usuário', 'Logs de interação', 'Eventos de acessibilidade'] },
        { ghost: '02', tag: 'Fase 02', week: 'Semanas 3–4 · Detecção', title: 'Camada de detecção', items: ['Whisper STT', 'Detecção de idioma', 'Rastreador de comportamento'] },
        { ghost: '03', tag: 'Fase 03', week: 'Semanas 5–6 · Motor AIO', title: 'Motor AIO', items: ['Seletor de formato', 'Resposta contextual', 'TTS premium'] },
        { ghost: '04', tag: 'Fase 04', week: 'Semanas 7–8 · Sinais', title: 'Língua de Sinais', items: ['Hand Talk SDK', 'ASL / LIBRAS / LSA', 'Parceiro ANDIS · CILSA'] }
      ]},
      cta: { h: 'Quantos clientes você está perdendo hoje?', p: 'Cada dia sem ALEX IO é dinheiro que não volta. Automatize conversas, acompanhamento e fechamento com arquitetura pronta para escalar.', btn: 'FALAR COM ALEX AGORA' },
      access: 'ACESSO MASTER',
      pricing: {
        promoBadge: '🔥 PREÇOS DE LANÇAMENTO — Últimas vagas com 50% de desconto',
        title: 'PLANOS — PREÇOS TRANSPARENTES',
        sub: 'Escolha o plano ideal para automatizar suas vendas e atendimento ao cliente.',
        recommended: 'recomendado',
        perMonth: '/mês',
        limit: 'até',
        convs: 'conversas',
        cta: 'Começar Agora',
        plans: [
          { title: 'Starter', price: '39', limitNum: '1.500', desc: 'Ideal para profissionais independentes e pequenas empresas que desejam automatizar seus primeiros canais.', features: ['1 Bot de IA Ativo', 'Canais: WhatsApp + Instagram', 'Base de Conhecimento própria (RAG)', 'Suporte padrão por email'] },
          { title: 'Pro', price: '147', limitNum: '15.000', desc: 'Para empresas em crescimento que precisam centralizar múltiplos canais e sincronizar leads com CRM.', features: ['Até 5 Bots de IA Ativos', 'Canais: WhatsApp, Instagram, Facebook, TikTok, Email', 'CRM Integrado com Lead Scoring automático', 'Auditoria inteligente em segundo plano', 'Suporte prioritário 24/7'] },
          { title: 'Enterprise', price: '297', limitNum: '40.000', desc: 'Para corporações e operações em larga escala que exigem múltiplos bots com roteamento avançado.', features: ['Até 10 Bots de IA Ativos', 'Roteamento inteligente entre bots', 'Shadow Audit avançado com Claude', 'Modelos personalizados e prompts sob medida', 'Suporte VIP e Account Manager dedicado'] }
        ]
      }
    }
  };


  const t = content[lang];

  return (
    <div className="landing-root">
      <style>{`
        *,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
        :root { --gold:#C5A028; --gold2:#D4B03A; --gold3:#E8C84A; --gold-glow:rgba(197,160,40,0.35); --gold-dim:rgba(197,160,40,0.08); --gold-mid:rgba(197,160,40,0.25); --ff:'Playfair Display',Georgia,serif; --fb:'Instrument Sans',sans-serif; --fm:'DM Mono',monospace; }
        [data-theme="onyx"] { --bg:#08080D; --bg2:#0D0D14; --bg3:#121219; --b1:rgba(255,255,255,0.06); --b2:rgba(255,255,255,0.10); --b3:rgba(255,255,255,0.15); --tx:#F2F0E8; --tm:#8A8880; --td:#3A3830; --glass:rgba(255,255,255,0.04); --glass-h:rgba(255,255,255,0.07); }
        [data-theme="silver"] { --bg:#F5F3EE; --bg2:#ECEAE4; --bg3:#E2E0DA; --b1:rgba(0,0,0,0.06); --b2:rgba(0,0,0,0.10); --b3:rgba(0,0,0,0.18); --tx:#0A0A08; --tm:#5A5850; --td:#9A9890; --glass:rgba(0,0,0,0.03); --glass-h:rgba(0,0,0,0.06); }
        body{background:var(--bg);color:var(--tx);font-family:var(--fb);overflow-x:hidden;}
        .landing-root { background: var(--bg); color: var(--tx); font-family: var(--fb); }
        nav{position:fixed;top:0;left:0;right:0;z-index:100;padding:0 5vw;height:68px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid transparent;transition:all .4s;backdrop-filter:blur(0)}
        nav.stuck{background:rgba(8,8,13,.92);backdrop-filter:blur(20px);border-color:var(--b1)}
        .nav-logo{display:flex;align-items:center;gap:10px;font-family:var(--ff);font-size:24px;font-weight:900;color:var(--tx);text-decoration:none}
        .nav-icon{width:34px;height:34px;background:var(--gold);border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:16px;font-weight:900;color:#fff;transform:rotate(6deg);}
        .nav-logo em{color:var(--gold);font-style:italic}
        .nav-links{display:flex;gap:32px;font-size:10px;font-weight:700;letter-spacing:.2em;text-transform:uppercase}
        .nav-links a{color:var(--tm);text-decoration:none;transition:color .2s;cursor:pointer}
        .btn-gd{padding:10px 22px;background:var(--gold);border:none;border-radius:100px;color:#fff;font-size:11px;font-weight:700;letter-spacing:.08em;cursor:pointer;transition:all .3s}
        .hero{min-height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;text-align:center;padding:120px 5vw 80px;position:relative}
        .hero-h1{font-family:var(--ff);font-size:clamp(52px,8.5vw,118px);line-height:.94;font-weight:900;margin-bottom:28px;}
        .hero-h1 em{font-style:italic;color:var(--gold);}
        .hero-p{font-size:clamp(15px,1.7vw,20px);color:var(--tm);max-width:600px;line-height:1.75;margin-bottom:44px;}
        .hero-mini{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;max-width:800px;margin-bottom:44px;}
        .mini-card{display:flex;flex-direction:column;align-items:center;gap:10px;padding:20px 16px;border:1px solid var(--b1);background:var(--glass);border-radius:16px;}
        .mini-icon{color:var(--gold);font-size:20px}
        .mini-txt{font-size:10px;font-weight:700;letter-spacing:.1em;text-transform:uppercase;color:var(--tm)}
        .section{padding:100px 5vw;border-top:1px solid var(--b1);}
        .sec-h{font-family:var(--ff);font-size:clamp(44px,6vw,80px);font-weight:900;line-height:.93;}
        .sec-h em{font-style:italic;color:var(--gold)}
        .timeline{display:grid;grid-template-columns:repeat(3,1fr);gap:2px;margin-top:64px;}
        .prod-card{padding:52px 44px;border:1px solid var(--b1);background:var(--bg2);position:relative;transition:all .35s;}
        .prod-card.featured{background:var(--gold-dim);border-color:var(--gold-mid)}
        .prod-ghost{position:absolute;bottom:-30px;right:10px;font-family:var(--ff);font-size:180px;font-weight:900;color:var(--gold);opacity:.04;line-height:1;}
        .prod-status{font-family:var(--fm);font-size:9px;letter-spacing:.12em;text-transform:uppercase;padding:4px 10px;border-radius:100px;width:fit-content;margin-bottom:24px;border:1px solid var(--gold-mid);color:var(--gold)}
        .prod-title{font-family:var(--ff);font-size:42px;font-weight:900;line-height:1;margin-bottom:6px}
        .prod-feat{display:flex;flex-direction:column;gap:10px;margin-top:20px}
        .pfeat{display:flex;gap:12px;font-size:12px;color:var(--tm);line-height:1.6;align-items:flex-start}
        .pfeat::before{content:'';width:4px;height:4px;border-radius:50%;background:var(--gold);margin-top:6px;flex-shrink:0}
        .roadmap-phases{display:grid;grid-template-columns:repeat(4,1fr);gap:2px;margin-top:40px}
        .rphase{padding:36px 28px;background:var(--bg2);border:1px solid var(--b1);position:relative;overflow:hidden}
        .dashboard-preview { width:100%; max-width:1000px; margin-top:60px; border-radius:30px; border:1px solid var(--b2); box-shadow: 0 30px 60px rgba(0,0,0,0.5); overflow:hidden; }
        .pricing-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(300px, 1fr)); gap: 32px; max-width: 1200px; margin: 40px auto 0; }
        .price-card { padding: 44px 36px; border: 1px solid var(--b2); background: var(--bg2); border-radius: 24px; position: relative; transition: all 0.3s ease; display: flex; flex-direction: column; text-align: left; }
        .price-card.featured { border-color: #0070f3; box-shadow: 0 10px 30px rgba(0, 112, 243, 0.1); }
        .price-badge { position: absolute; top: 24px; right: 24px; padding: 4px 12px; border-radius: 100px; font-size: 11px; font-weight: 700; text-transform: uppercase; font-family: var(--fm); }
        .price-badge.blue { background: rgba(0, 112, 243, 0.1); color: #0070f3; border: 1px solid rgba(0, 112, 243, 0.2); }
        .price-header { margin-bottom: 24px; }
        .price-title { font-size: 20px; font-weight: 700; color: var(--tx); margin-bottom: 8px; }
        .price-amount { font-family: var(--ff); font-size: 48px; font-weight: 900; line-height: 1; color: var(--tx); }
        .price-amount span { font-size: 16px; font-weight: 500; color: var(--tm); }
        .price-limit { font-size: 14px; color: var(--tx); margin-top: 12px; font-weight: 600; }
        .price-desc { font-size: 13px; color: var(--tm); line-height: 1.5; margin-bottom: 24px; min-height: 60px; }
        .price-features { border-top: 1px solid var(--b1); padding-top: 24px; margin-top: auto; display: flex; flex-direction: column; gap: 12px; margin-bottom: 32px; list-style: none; }
        .price-feature { display: flex; align-items: flex-start; gap: 10px; font-size: 13px; color: var(--tm); line-height: 1.4; }
        .price-feature::before { content: '✓'; color: var(--gold); font-weight: bold; flex-shrink: 0; }
        .price-card.featured .price-feature::before { color: #0070f3; }
        .price-btn { width: 100%; padding: 14px; border-radius: 100px; border: 1px solid var(--b2); background: var(--glass); color: var(--tx); font-size: 12px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; cursor: pointer; transition: all 0.2s ease; text-align: center; }
        .price-btn:hover { background: var(--tx); color: var(--bg); border-color: var(--tx); }
        .price-card.featured .price-btn { background: #0070f3; color: #fff; border-color: #0070f3; }
        .price-card.featured .price-btn:hover { background: #0051a8; border-color: #0051a8; }
        .promo-badge {
          display: inline-flex;
          align-items: center;
          gap: 8px;
          padding: 8px 20px;
          background: rgba(220, 38, 38, 0.08);
          border: 1px solid rgba(220, 38, 38, 0.25);
          border-radius: 100px;
          font-family: var(--fm);
          font-size: 11px;
          font-weight: 700;
          color: #ef4444;
          text-transform: uppercase;
          letter-spacing: 0.05em;
          animation: promo-pulse-glow 2s infinite ease-in-out;
          margin-bottom: 24px;
        }
        @keyframes promo-pulse-glow {
          0%, 100% { box-shadow: 0 0 5px rgba(220, 38, 38, 0.05); border-color: rgba(220, 38, 38, 0.25); }
          50% { box-shadow: 0 0 15px rgba(220, 38, 38, 0.15); border-color: rgba(220, 38, 38, 0.5); }
        }
      `}</style>

      {/* NAV */}
      <nav id="nav">
        <a className="nav-logo" href="#">
          <div className="nav-icon">A</div>
          ALEX <em>IO</em>
        </a>
        <div className="nav-links">
          <a onClick={() => scroll2('canales')}>{t.nav[0]}</a>
          <a onClick={() => scroll2('arquitectura')}>{t.nav[1]}</a>
          <a onClick={() => scroll2('inversion')}>{t.nav[2]}</a>
          <a onClick={() => scroll2('roadmap')}>{t.nav[3]}</a>
          <div style={{position:'relative', display:'inline-block'}}>
            <select
              value={lang}
              onChange={e => setLang(e.target.value)}
              style={{background:'none', border:'1px solid rgba(197,160,40,0.3)', borderRadius:'6px', color:'var(--gold)', fontWeight:'700', cursor:'pointer', fontSize:'11px', letterSpacing:'.08em', padding:'4px 8px', outline:'none', backgroundColor:'rgba(8,8,13,0.8)'}}
            >
              <option value="es" style={{background:'#0d0d14',color:'#F2F0E8'}}>🇪🇸 ES</option>
              <option value="en" style={{background:'#0d0d14',color:'#F2F0E8'}}>🇺🇸 EN</option>
              <option value="fr" style={{background:'#0d0d14',color:'#F2F0E8'}}>🇫🇷 FR</option>
              <option value="de" style={{background:'#0d0d14',color:'#F2F0E8'}}>🇩🇪 DE</option>
              <option value="pt" style={{background:'#0d0d14',color:'#F2F0E8'}}>🇧🇷 PT</option>
            </select>
          </div>
        </div>
        <div className="nav-r">
          <button className="theme-btn" onClick={toggleTheme} style={{marginRight:'10px', background:'none', border:'none', cursor:'pointer'}}>{theme === 'onyx' ? '☀️' : '🌙'}</button>
          <button className="btn-gd" onClick={handleEnter}>{t.access}</button>
        </div>
      </nav>

      {/* HERO */}
      <section className="hero">
        <div className="hero-badge" style={{display:'inline-flex', padding:'8px 18px', border:'1px solid var(--b2)', borderRadius:'100px', fontFamily:'var(--fm)', fontSize:'11px', color:'var(--tm)', marginBottom:'40px'}}>{t.badge}</div>
        <h1 className="hero-h1">{t.h1[0]}<br/>{t.h1[1]}<br/><em>{t.h1[2]}</em></h1>
        <p className="hero-p">{t.p}</p>
        <div className="hero-mini">
          {t.mini.map((m, i) => (
            <div key={i} className="mini-card">
              <div className="mini-icon">{m.icon}</div>
              <div className="mini-txt">{m.txt}</div>
            </div>
          ))}
        </div>
        
        {/* Dashboard Image Removed Temporarily */}

        <div className="hero-btns" style={{marginTop:'50px', display:'flex', gap:'14px'}}>
          <button 
            className="btn-gd" 
            style={{padding:'18px 44px', fontSize:'14px'}}
            onClick={() => window.dispatchEvent(new CustomEvent('open-alex-chat'))}
          >
            {t.btns[0]}
          </button>
          <button className="hbtn-s" onClick={() => scroll2('demo')} style={{padding:'18px 36px', background:'none', border:'1px solid var(--b2)', borderRadius:'100px', color:'var(--tm)', cursor:'pointer'}}>{t.btns[1]}</button>
        </div>
      </section>

      {/* PRODUCTS / TIMELINE - EXACT COPY */}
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
                <div className="price-limit">{t.pricing.limit} <strong>{p.limitNum}</strong> {t.pricing.convs}</div>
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

      {/* ROADMAP - EXACT COPY */}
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
        <button className="btn-gd" style={{padding:'18px 44px', fontSize:'15px'}}>{t.cta.btn}</button>
      </section>

      {/* FOOTER */}
      <footer style={{padding:'48px 5vw', borderTop:'1px solid var(--b1)', display:'flex', flexDirection:'column', gap:'20px', alignItems:'center', background:'var(--bg)', textAlign:'center'}}>
        <div style={{display:'flex', justifyContent:'space-between', width:'100%', alignItems:'center', flexWrap:'wrap', gap:'16px'}}>
          <div className="foot-logo">ALEX <em>IO</em></div>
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
