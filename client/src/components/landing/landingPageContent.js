// Diccionario de textos de la landing publica (alexio.online), por idioma
// (es/en/fr/de/pt) -- extraido tal cual de LandingPage.jsx (refactor de
// estructura, 21 octubre 2026 -- cero cambio de copy/contenido, solo se
// movio de archivo). Mismo criterio que comparisonPagesContent.js: dato
// puro, sin logica.
export const landingPageContent = {
    es: {
      seo: {
        title: 'Chatbot de WhatsApp con IA para tu negocio | ALEX IO',
        description: 'Agente de ventas con IA para WhatsApp: responde, agenda, cotiza y hace seguimiento. Probá gratis.',
        canonical: 'https://alexio.online/'
      },
      badge: 'Lo usamos en nuestros propios negocios',
      h1: ['Cada mensaje sin respuesta', 'es un cliente que se va', 'con tu competencia.'],
      sub: 'ALEX IO responde, califica y cierra clientes en WhatsApp, Instagram y Email — las 24 horas, sin que toques nada.',
      p: 'Vende, cobra, agenda, atiende, da soporte y trabaja en tus grupos de WhatsApp y Más.',
      pMore: 'Y más: recupera leads fríos con el módulo de campañas y traduce tus conversaciones en vivo por Live Chat.',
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
          { no: 'No hace seguimiento a un lead que preguntó y no cerró.', si: 'ALEX IO tiene 19 disparadores de seguimiento en 3 fases (complemento opcional; incluido en Enterprise).' },
          { no: 'No traduce ni ejecuta una acción en el idioma del cliente.', si: 'ALEX IO detecta el idioma de cada cliente y responde y actúa en el mismo.' },
          { no: 'Si el celular del negocio se queda sin batería, deja de contestar.', si: 'ALEX IO corre en la nube, diseñado con redundancia de canal y de servidor.' }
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
          'Seguimiento automático de leads que no cerraron — 19 disparadores en 3 fases (complemento opcional; incluido en el plan Enterprise).',
          'Diseñado con redundancia de modelo de IA, canal y servidor.',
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
            a: 'Depende del sistema. Una app de WhatsApp Business corriendo atada a un celular puede pausarse si ese teléfono se queda sin batería o conexión. Con la conexión oficial de WhatsApp (disponible desde el plan Starter), ALEX IO corre en la nube y no depende de que tu celular esté prendido.'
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
      footer: { privacy: 'Política de Privacidad', terms: 'Condiciones del Servicio', dataDeletion: 'Eliminación de Datos' },
      pricing: {
        promoBadge: '🎄 Oferta de fin de año',
        title: 'Cerrá el año armado — arrancá Enero vendiendo',
        sub: 'Precio especial de fin de año: 40% menos los primeros 3 meses, válido hasta el 31 de Enero de 2027.',
        recommended: 'Más elegido',
        perMonth: '/mes',
        limit: 'hasta',
        limitDesc: 'al mes por canal',
        convs: 'mensajes',
        cta: 'Empezar ahora',
        freeNote: 'Empezá gratis con 200 mensajes en total: 1 bot, WhatsApp (QR) y bot en tu web.',
        setupNote: 'Te lo configuramos con nuestro equipo — no es una prueba de 14 días para que lo resuelvas solo contra el reloj.',
        promoEndNote: 'Precio de los primeros 3 meses. Después, vuelve al precio de lista.',
        plans: [
          {
            title: 'Starter',
            price: '39',
            promoPrice: '23,40',
            limitNum: '3.000',
            desc: 'Para profesionales y negocios chicos que quieren automatizar sus primeros canales.',
            features: [
              '1 Bot de IA con conocimiento de tu negocio',
              'Canales: WhatsApp (QR y oficial) + Bot en tu web',
              'Base de conocimientos propia (RAG)',
              'Soporte por email'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            promoPrice: '88,20',
            limitNum: '30.000',
            desc: 'Para negocios en crecimiento que necesitan centralizar canales y cerrar más ventas.',
            features: [
              'Hasta 5 Bots de IA activos',
              'Canales: WhatsApp (QR y oficial) + Bot en tu web + Instagram y Facebook + Discord + Telegram + Email',
              'CRM nativo con lead scoring automático',
              'Auditoría inteligente en segundo plano',
              'Soporte prioritario 24/7',
              'ALEX Inclusive incluido cuando esté disponible'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            promoPrice: '178,20',
            limitNum: '50.000',
            desc: 'Para operaciones a gran escala con múltiples bots, equipos y clientes propios.',
            features: [
              'Hasta 10 Bots de IA activos',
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
      },
      // 10 dic 2026: bandeja animada del hero -- reemplaza el chat único
      // estático por una vista tipo inbox (varias conversaciones + la
      // activa). Escenario en inglés a propósito en los 5 idiomas: lo que
      // se muestra es la capacidad real de ALEX IO de atender al mercado
      // de EE.UU., no una traducción de la conversación.
      liveInbox: {
        inboxLabel: 'Bandeja de ALEX IO',
        contacts: [
          { name: 'Emily Carter', preview: 'Do you ship nationwide?', active: true },
          { name: 'Marcus Webb', preview: "What's included in Pro?", unread: true },
          { name: 'Sofia Alvarez', preview: 'Perfect, thank you!', resolved: true }
        ],
        aiTag: 'Sugerido por IA',
        aiReply: 'Yes! We ship to all 50 states via FedEx/USPS — most orders arrive in 3-5 business days. Want me to check a delivery estimate for your zip code?',
        metricBadge: '32% clientes calientes',
        stats: [
          { value: '127', label: 'conversaciones hoy' },
          { value: '94%', label: 'resuelto por IA' },
          { value: '4.8', label: 'CSAT' }
        ],
        cta: 'HABLAR CON ALEX IO AHORA'
      }
    },
    en: {
      // 4 dic 2026: faltaba por completo -- LandingPage.jsx le pasaba a
      // SeoHead siempre `undefined` para todo lo que no fuera 'es' (bug
      // de origen), así que nunca hizo falta este bloque hasta ahora.
      seo: {
        title: 'WhatsApp AI Chatbot for Your Business | ALEX IO',
        description: 'AI sales agent for WhatsApp: answers, qualifies and follows up with customers, 24/7. Try it free.',
        canonical: 'https://alexio.online/en'
      },
      badge: 'We use it in our own businesses',
      h1: ['Every unanswered message', 'is a customer leaving', 'for your competitor.'],
      sub: 'ALEX IO answers, qualifies and closes customers on WhatsApp, Instagram and Email — 24 hours a day, without you touching anything.',
      p: 'It sells, collects, books appointments, supports customers, and even works inside your WhatsApp groups. And more.',
      pMore: 'More: it recovers cold leads through the campaigns module and translates your live chat conversations in real time.',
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
            'Built with automatic redundancy, no manual intervention'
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
      footer: { privacy: 'Privacy Policy', terms: 'Terms of Service', dataDeletion: 'Data Deletion' },
      pricing: {
        promoBadge: '🎄 Year-end offer',
        title: 'Close out the year set up — start January selling',
        sub: 'Special year-end price: 40% off for the first 3 months, valid through January 31, 2027.',
        recommended: 'Most chosen',
        perMonth: '/mo',
        limit: 'up to',
        limitDesc: 'per month, per channel',
        convs: 'messages',
        cta: 'Get Started Now',
        freeNote: 'Start free with 200 messages in total: 1 bot, WhatsApp (QR) and a web bot.',
        setupNote: 'Our team sets it up with you — not a 14-day trial where you figure it out alone against the clock.',
        promoEndNote: 'Price for the first 3 months. Then it returns to the list price.',
        plans: [
          {
            title: 'Starter',
            price: '39',
            promoPrice: '23.40',
            limitNum: '3,000',
            desc: 'For professionals and small businesses looking to automate their first channels.',
            features: [
              '1 Active AI Bot',
              'Channels: WhatsApp (QR and official) + Web bot',
              'Own Knowledge Base (RAG)',
              'Standard email support'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            promoPrice: '88.20',
            limitNum: '30,000',
            desc: 'For growing businesses that need to centralize channels and close more sales.',
            features: [
              'Up to 5 Active AI Bots',
              'Channels: WhatsApp (QR and official) + Web bot + Instagram and Facebook + Discord + Telegram + Email',
              'Native CRM with auto lead scoring',
              'Intelligent background auditing',
              '24/7 priority support',
              'ALEX Inclusive included when available'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            promoPrice: '178.20',
            limitNum: '50,000',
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
      },
      liveInbox: {
        inboxLabel: 'ALEX IO Inbox',
        contacts: [
          { name: 'Emily Carter', preview: 'Do you ship nationwide?', active: true },
          { name: 'Marcus Webb', preview: "What's included in Pro?", unread: true },
          { name: 'Sofia Alvarez', preview: 'Perfect, thank you!', resolved: true }
        ],
        aiTag: 'AI suggested',
        aiReply: 'Yes! We ship to all 50 states via FedEx/USPS — most orders arrive in 3-5 business days. Want me to check a delivery estimate for your zip code?',
        metricBadge: '32% hot leads',
        stats: [
          { value: '127', label: 'conversations today' },
          { value: '94%', label: 'resolved by AI' },
          { value: '4.8', label: 'CSAT' }
        ],
        cta: 'TALK TO ALEX IO NOW'
      }
    },
    fr: {
      // 4 dic 2026: fr no tiene ruta propia (/fr) todavía -- canonical
      // apunta a la raíz, que es donde hoy se puede llegar a este idioma
      // (selector), para no declarar una URL indexable que no existe.
      seo: {
        title: 'Chatbot WhatsApp avec IA pour votre entreprise | ALEX IO',
        description: 'Agent commercial IA pour WhatsApp : répond, qualifie et assure le suivi des clients, 24h/24. Essai gratuit.',
        canonical: 'https://alexio.online/'
      },
      badge: 'Nous l\'utilisons dans nos propres entreprises',
      h1: ['Chaque message sans réponse', 'est un client qui part', 'chez votre concurrent.'],
      sub: 'ALEX IO répond, qualifie et convertit les clients sur WhatsApp, Instagram et Email — 24h/24, sans que vous ayez à intervenir.',
      p: 'Il vend, encaisse, prend des rendez-vous, assiste vos clients, offre du support et travaille même dans vos groupes WhatsApp. Et plus encore.',
      pMore: 'Et plus : il récupère les leads froids grâce au module de campagnes et traduit vos conversations en direct sur le Live Chat.',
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
            'Conçu avec une redondance automatique, sans intervention'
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
      footer: { privacy: 'Politique de confidentialité', terms: "Conditions d'utilisation", dataDeletion: 'Suppression des données' },
      pricing: {
        promoBadge: '🎄 Offre de fin d\'année',
        title: 'Terminez l\'année prêt — commencez janvier en vendant',
        sub: 'Prix spécial de fin d\'année : 40% de réduction les 3 premiers mois, valable jusqu\'au 31 janvier 2027.',
        recommended: 'Le plus choisi',
        perMonth: '/mois',
        limit: 'jusqu’à',
        limitDesc: 'par mois et par canal',
        convs: 'messages',
        cta: 'Commencer maintenant',
        freeNote: 'Commencez gratuitement avec 200 messages au total : 1 bot, WhatsApp (QR) et un bot sur votre site.',
        setupNote: 'Notre équipe le configure avec vous — pas un essai de 14 jours où vous devez vous débrouiller seul contre la montre.',
        promoEndNote: 'Prix des 3 premiers mois. Ensuite, retour au prix de liste.',
        plans: [
          {
            title: 'Starter',
            price: '39',
            promoPrice: '23,40',
            limitNum: '3 000',
            desc: 'Pour les professionnels et petites entreprises qui souhaitent automatiser leurs premiers canaux.',
            features: [
              '1 Bot d’IA avec connaissance de votre entreprise',
              'Canaux : WhatsApp (QR et officiel) + Bot sur votre site web',
              'Base de connaissances propre (RAG)',
              'Soutien par e-mail standard'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            promoPrice: '88,20',
            limitNum: '30 000',
            desc: 'Pour les entreprises en croissance qui ont besoin de centraliser leurs canaux et de conclure plus de ventes.',
            features: [
              'Jusqu’à 5 Bots d’IA actifs',
              'Canaux : WhatsApp (QR et officiel) + Bot sur votre site web + Instagram et Facebook + Discord + Telegram + Email',
              'CRM natif avec lead scoring automatique',
              'Audit intelligent en arrière-plan',
              'Support prioritaire 24h/24, 7j/7',
              'ALEX Inclusive inclus dès sa disponibilité'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            promoPrice: '178,20',
            limitNum: '50 000',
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
      },
      liveInbox: {
        inboxLabel: 'Boîte de réception ALEX IO',
        contacts: [
          { name: 'Emily Carter', preview: 'Do you ship nationwide?', active: true },
          { name: 'Marcus Webb', preview: "What's included in Pro?", unread: true },
          { name: 'Sofia Alvarez', preview: 'Perfect, thank you!', resolved: true }
        ],
        aiTag: 'Suggéré par l’IA',
        aiReply: 'Yes! We ship to all 50 states via FedEx/USPS — most orders arrive in 3-5 business days. Want me to check a delivery estimate for your zip code?',
        metricBadge: '32% clients chauds',
        stats: [
          { value: '127', label: 'conversations aujourd’hui' },
          { value: '94%', label: 'résolu par l’IA' },
          { value: '4.8', label: 'CSAT' }
        ],
        cta: 'PARLER À ALEX IO MAINTENANT'
      }
    },
    de: {
      // 4 dic 2026: de tampoco tiene ruta propia todavía -- mismo criterio que fr.
      seo: {
        title: 'WhatsApp KI-Chatbot für Ihr Unternehmen | ALEX IO',
        description: 'KI-Vertriebsassistent für WhatsApp: antwortet, qualifiziert und folgt bei Kunden nach, 24/7. Kostenlos testen.',
        canonical: 'https://alexio.online/'
      },
      badge: 'Wir nutzen es in unseren eigenen Unternehmen',
      h1: ['Jede unbeantwortete Nachricht', 'ist ein Kunde, der geht', '– direkt zu Ihrer Konkurrenz.'],
      sub: 'ALEX IO beantwortet, qualifiziert und gewinnt Kunden auf WhatsApp, Instagram und per E-Mail – rund um die Uhr, ohne Ihr Zutun.',
      p: 'Er verkauft, treibt Zahlungen ein, vereinbart Termine, unterstützt Kunden, bietet Support und arbeitet sogar in Ihren WhatsApp-Gruppen. Und mehr.',
      pMore: 'Und mehr: Er gewinnt kalte Leads über das Kampagnen-Modul zurück und übersetzt Ihre Live-Chat-Gespräche in Echtzeit.',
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
            'Mit automatischer Redundanz konzipiert, ohne Eingriff'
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
      footer: { privacy: 'Datenschutzrichtlinie', terms: 'Nutzungsbedingungen', dataDeletion: 'Datenlöschung' },
      pricing: {
        promoBadge: '🎄 Jahresend-Angebot',
        title: 'Schließen Sie das Jahr vorbereitet ab — starten Sie im Januar mit dem Verkauf',
        sub: 'Spezialpreis zum Jahresende: 40% Rabatt in den ersten 3 Monaten, gültig bis zum 31. Januar 2027.',
        recommended: 'Am beliebtesten',
        perMonth: '/Monat',
        limit: 'bis zu',
        limitDesc: 'pro Monat und Kanal',
        convs: 'Nachrichten',
        cta: 'Jetzt starten',
        freeNote: 'Starten Sie kostenlos mit insgesamt 200 Nachrichten: 1 Bot, WhatsApp (QR) und ein Web-Bot.',
        setupNote: 'Unser Team richtet es gemeinsam mit Ihnen ein — keine 14-tägige Testphase, in der Sie alleine gegen die Uhr kämpfen.',
        promoEndNote: 'Preis für die ersten 3 Monate. Danach gilt wieder der Listenpreis.',
        plans: [
          {
            title: 'Starter',
            price: '39',
            promoPrice: '23,40',
            limitNum: '3.000',
            desc: 'Für Freiberufler und kleine Unternehmen, die ihre ersten Kanäle automatisieren möchten.',
            features: [
              '1 aktiver KI-Bot mit Unternehmenswissen',
              'Kanäle: WhatsApp (QR und offiziell) + Web-Bot',
              'Eigene Wissensdatenbank (RAG)',
              'Standard-E-Mail-Support'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            promoPrice: '88,20',
            limitNum: '30.000',
            desc: 'Für wachsende Unternehmen, die Kanäle zentralisieren und mehr Verkäufe abschließen müssen.',
            features: [
              'Bis zu 5 aktive KI-Bots',
              'Kanäle: WhatsApp (QR und offiziell) + Web-Bot + Instagram und Facebook + Discord + Telegram + E-Mail',
              'Natives CRM mit automatischem Lead Scoring',
              'Intelligentes Hintergrund-Audit',
              'Priorisierter Support rund um die Uhr, 7 Tage die Woche',
              'ALEX Inclusive inklusive, sobald verfügbar'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            promoPrice: '178,20',
            limitNum: '50.000',
            desc: 'Für Großbetriebe mit mehreren Bots, Teams und eigenen Kunden.',
            features: [
              'Bis zu 10 aktive KI-Bots',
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
      },
      liveInbox: {
        inboxLabel: 'ALEX IO Posteingang',
        contacts: [
          { name: 'Emily Carter', preview: 'Do you ship nationwide?', active: true },
          { name: 'Marcus Webb', preview: "What's included in Pro?", unread: true },
          { name: 'Sofia Alvarez', preview: 'Perfect, thank you!', resolved: true }
        ],
        aiTag: 'KI-Vorschlag',
        aiReply: 'Yes! We ship to all 50 states via FedEx/USPS — most orders arrive in 3-5 business days. Want me to check a delivery estimate for your zip code?',
        metricBadge: '32% heiße Leads',
        stats: [
          { value: '127', label: 'Gespräche heute' },
          { value: '94%', label: 'von KI gelöst' },
          { value: '4.8', label: 'CSAT' }
        ],
        cta: 'JETZT MIT ALEX IO SPRECHEN'
      }
    },
    pt: {
      seo: {
        title: 'Chatbot de WhatsApp com IA para o seu negócio | ALEX IO',
        description: 'Agente de vendas com IA para WhatsApp: responde, qualifica e faz follow-up com clientes, 24 horas por dia. Experimente grátis.',
        canonical: 'https://alexio.online/pt'
      },
      badge: 'Nós usamos nos nossos próprios negócios',
      h1: ['Cada mensagem sem resposta', 'é um cliente que vai embora', 'para o seu concorrente.'],
      sub: 'O ALEX IO responde, qualifica e fecha clientes no WhatsApp, Instagram e E-mail — 24 horas por dia, sem você precisar fazer nada.',
      p: 'Vende, cobra, agenda, atende, dá suporte e funciona nos seus grupos de WhatsApp. E muito mais.',
      pMore: 'E mais: recupera leads frios com o módulo de campanhas e traduz suas conversas em tempo real pelo Live Chat.',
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
            'Projetado com redundância automática, sem necessidade de intervenção'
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
      footer: { privacy: 'Política de Privacidade', terms: 'Termos de Serviço', dataDeletion: 'Exclusão de Dados' },
      pricing: {
        promoBadge: '🎄 Oferta de fim de ano',
        title: 'Termine o ano organizado — comece janeiro vendendo',
        sub: 'Preço especial de fim de ano: 40% de desconto nos primeiros 3 meses, válido até 31 de janeiro de 2027.',
        recommended: 'Mais escolhido',
        perMonth: '/mês',
        limit: 'até',
        limitDesc: 'por mês, por canal',
        convs: 'mensagens',
        cta: 'Começar Agora',
        freeNote: 'Comece grátis com 200 mensagens no total: 1 bot, WhatsApp (QR) e um bot no seu site.',
        setupNote: 'Nossa equipe configura tudo com você — não é um teste de 14 dias para você resolver sozinho contra o relógio.',
        promoEndNote: 'Preço dos primeiros 3 meses. Depois, volta ao preço de lista.',
        plans: [
          {
            title: 'Starter',
            price: '39',
            promoPrice: '23,40',
            limitNum: '3.000',
            desc: 'Para profissionais e pequenas empresas que buscam automatizar seus primeiros canais.',
            features: [
              '1 Bot de IA ativo com conhecimento da sua empresa',
              'Canais: WhatsApp (QR e oficial) + Bot no seu site',
              'Base de conhecimento própria (RAG)',
              'Suporte básico por e-mail'
            ]
          },
          {
            title: 'Pro',
            price: '147',
            promoPrice: '88,20',
            limitNum: '30.000',
            desc: 'Para empresas em crescimento que precisam centralizar canais e fechar mais vendas.',
            features: [
              'Até 5 Bots de IA ativos',
              'Canais: WhatsApp (QR e oficial) + Bot no seu site + Instagram e Facebook + Discord + Telegram + E-mail',
              'CRM nativo com lead scoring automático',
              'Auditoria inteligente em segundo plano',
              'Suporte prioritário 24/7',
              'ALEX Inclusive incluso quando disponível'
            ]
          },
          {
            title: 'Enterprise',
            price: '297',
            promoPrice: '178,20',
            limitNum: '50.000',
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
      },
      liveInbox: {
        inboxLabel: 'Caixa de entrada ALEX IO',
        contacts: [
          { name: 'Emily Carter', preview: 'Do you ship nationwide?', active: true },
          { name: 'Marcus Webb', preview: "What's included in Pro?", unread: true },
          { name: 'Sofia Alvarez', preview: 'Perfect, thank you!', resolved: true }
        ],
        aiTag: 'Sugerido por IA',
        aiReply: 'Yes! We ship to all 50 states via FedEx/USPS — most orders arrive in 3-5 business days. Want me to check a delivery estimate for your zip code?',
        metricBadge: '32% clientes quentes',
        stats: [
          { value: '127', label: 'conversas hoje' },
          { value: '94%', label: 'resolvido por IA' },
          { value: '4.8', label: 'CSAT' }
        ],
        cta: 'FALAR COM O ALEX IO AGORA'
      }
    }
};

export default landingPageContent;
