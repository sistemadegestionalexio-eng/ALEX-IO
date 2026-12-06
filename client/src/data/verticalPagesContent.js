// 4 dic 2026: contenido de las 8 landings verticales en/pt (med-spas,
// dentists, real-estate, gyms / clinicas-de-estetica, dentistas,
// imobiliarias, academias), entregado por la sesión "Revisar código
// Vibecloud (fork)" en C:\tmp\alexio-landing-copy\landing-copy-alexio.md,
// basado en los datos reales confirmados en server/config/plans.js y en
// las capacidades reales del producto (booking real, recordatorios,
// cotizaciones PDF con cálculo exacto, traspaso a humano). Reglas que ya
// trae el copy: sin términos técnicos internos, un solo CTA por página,
// precios solo de plans.js, y SIN prometer cobro/depósito en el chat
// (no existe hoy -- paymentService.js es código muerto).
//
// Pendientes que el copy deja para el dueño (no afirmados en ningún
// texto de abajo): qué incluye la prueba gratis, qué cuenta como
// "mensaje", si agenda/recordatorios/PDF/traspaso están en los 3 planes
// o solo Pro/Enterprise, postura HIPAA/LGPD, integraciones externas.

const PRECIOS_EN = {
  titulo: 'Simple pricing, in US dollars',
  intro: 'Pick a plan by size. Prices are per month, in USD.',
  planes: [
    { nombre: 'Starter', precio: 'US$39/month', incluye: ['1 assistant', '3,000 messages per month', 'AI assistant on WhatsApp'] },
    { nombre: 'Pro', precio: 'US$147/month', incluye: ['Everything in Starter', '5 assistants', '30,000 messages per month', 'Knowledge base (your documents and service details)', 'Built-in CRM', 'AI voice'] },
    { nombre: 'Enterprise', precio: 'US$297/month', incluye: ['Everything in Pro', '20 assistants', '50,000 messages per month', 'Activity audit logs', 'Dedicated infrastructure', 'Priority support', 'Automatic lead follow-up add-on included'] }
  ],
  nota: 'The automatic lead follow-up add-on (19 triggers across 3 phases) is optional, and included in Enterprise.'
};

const PRECIOS_PT = {
  titulo: 'Preços simples, em dólares',
  intro: 'Escolha o plano pelo tamanho do seu negócio. Valores mensais, em dólares americanos (USD).',
  planes: [
    { nombre: 'Starter', precio: 'US$ 39/mês', incluye: ['1 assistente', '3.000 mensagens por mês', 'Assistente com IA no WhatsApp'] },
    { nombre: 'Pro', precio: 'US$ 147/mês', incluye: ['Tudo do Starter', '5 assistentes', '30.000 mensagens por mês', 'Base de conhecimento (seus documentos e detalhes dos serviços)', 'CRM integrado', 'IA de voz'] },
    { nombre: 'Enterprise', precio: 'US$ 297/mês', incluye: ['Tudo do Pro', '20 assistentes', '50.000 mensagens por mês', 'Registros de auditoria de atividade', 'Infraestrutura dedicada', 'Suporte prioritário', 'Complemento de acompanhamento automático de leads incluído'] }
  ],
  nota: 'O complemento de acompanhamento automático de leads (19 gatilhos em 3 fases) é opcional e já vem incluído no Enterprise.'
};

const META_NOTA_EN = 'Based on public information as of December 2026. Meta updates its product often, so check its current features too.';
const META_NOTA_PT = 'Com base em informações públicas de dezembro de 2026. A Meta atualiza o produto com frequência; confira também os recursos atuais dela.';

const ICONS = { chat: '💬', calendar: '📅', bell: '🔔', document: '📄', handoff: '🤝', score: '📊', followup: '🔁' };

const verticalPagesContent = {
  'en/med-spas': {
    lang: 'en',
    pairKey: 'med-spas',
    waMessage: "Hi! I'd like to try ALEX IO for free on WhatsApp.",
    seo: {
      title: 'WhatsApp AI Assistant for Med Spas | ALEX IO',
      description: 'ALEX IO answers client questions, books treatments from real availability and sends reminders on WhatsApp, 24/7. Try it free.',
      canonical: 'https://alexio.online/en/med-spas'
    },
    hero: {
      headline: 'Every unanswered message is a client booking at another med spa.',
      sub: "ALEX IO replies, books and follows up on WhatsApp 24/7, even while you're with a client."
    },
    benefits: [
      { icon: ICONS.chat, text: 'Replies in seconds about treatments, prep and pricing, using the information you give it' },
      { icon: ICONS.calendar, text: 'Books from real availability by treatment and provider, and handles cancellations and reschedules in the same chat' },
      { icon: ICONS.bell, text: 'Automatic appointment reminders to reduce no-shows' },
      { icon: ICONS.document, text: 'Sends package quotes as a PDF, with exact math on the prices you set' },
      { icon: ICONS.handoff, text: 'Your team can pause the assistant and take over any chat, with the full history in front of them' }
    ],
    comparisonMeta: {
      titulo: "Meta's free AI vs. ALEX IO",
      intro: 'Meta now offers a free AI assistant inside WhatsApp Business. If you only need simple answers about your services and hours, it may be all you need. Here is where ALEX IO goes further:',
      filas: [
        { tema: 'Customer profile', meta: "We haven't found public evidence that Meta's assistant keeps a scored profile of each lead.", alexio: 'Built-in CRM with conversation history and a 0–100 score per conversation, so you see who is ready to book.' },
        { tema: 'Following up', meta: "We haven't found public evidence of automatic follow-up with leads who asked and went quiet.", alexio: 'Optional follow-up add-on: 19 triggers across 3 phases (included in Enterprise).' },
        { tema: 'Booking', meta: "Meta says its assistant can schedule appointments; we haven't found public detail on real-time availability by provider or exact-math quotes.", alexio: 'Checks real availability by treatment and provider, confirms in the chat, and sends quotes as a PDF.' }
      ],
      nota: META_NOTA_EN
    },
    faq: [
      { q: 'Can it give medical advice or recommend a treatment?', a: "No. It shares the information you've set up (services, prep, hours) and passes anything clinical, like contraindications, pregnancy or medications, to your team. It does not replace a consultation." },
      { q: 'Can my staff step in during a chat?', a: 'Yes. A team member can pause the assistant at any time, take over the conversation with the full history, and hand it back when done.' },
      { q: 'Can it book with a specific provider and handle changes?', a: 'Yes. It checks real availability by treatment and provider, confirms the appointment in the conversation (no numbered menu), and handles cancellations and reschedules.' },
      { q: 'Can clients pay or leave a deposit in the chat?', a: 'Not today. ALEX IO books and sends quotes; payments stay with the process you already use.' },
      { q: 'What if a client writes in Spanish?', a: 'It detects the client language and replies in the same one.' }
    ],
    pricing: PRECIOS_EN,
    ctaText: 'Try it free on WhatsApp',
    backLabel: '← Back to ALEX IO'
  },

  'en/dentists': {
    lang: 'en',
    pairKey: 'dentists',
    waMessage: "Hi! I'd like to try ALEX IO for free on WhatsApp.",
    seo: {
      title: 'WhatsApp AI Assistant for Dental Practices | ALEX IO',
      description: 'ALEX IO answers patient questions, books appointments from real availability and sends reminders on WhatsApp, 24/7. Try it free.',
      canonical: 'https://alexio.online/en/dentists'
    },
    hero: {
      headline: 'Patients message after hours. Make sure someone answers.',
      sub: 'ALEX IO answers questions, books appointments and sends reminders on WhatsApp, 24/7, so your front desk can focus on the patients in the office.'
    },
    benefits: [
      { icon: ICONS.calendar, text: 'Books from real availability by dentist or hygienist and confirms the appointment in the chat' },
      { icon: ICONS.bell, text: 'Automatic appointment reminders to reduce no-shows' },
      { icon: ICONS.chat, text: 'Answers common questions about hours, location, services and the insurance you accept, using the information you set' },
      { icon: ICONS.document, text: 'Sends treatment estimates as a PDF, with exact math on the prices you set' },
      { icon: ICONS.handoff, text: 'Your front desk can pause the assistant and take over any chat, with the full history' }
    ],
    comparisonMeta: {
      titulo: "Meta's free AI vs. ALEX IO",
      intro: 'Meta now offers a free AI assistant inside WhatsApp Business. For basic questions about your practice it may be enough. Here is where ALEX IO goes further:',
      filas: [
        { tema: 'Following up', meta: "We haven't found public evidence of automatic follow-up with people who asked about a treatment and didn't book.", alexio: 'Optional follow-up add-on: 19 triggers across 3 phases (included in Enterprise).' },
        { tema: 'Rescheduling', meta: "Meta says its assistant can schedule appointments; we haven't found public detail on rescheduling or cancellation flows.", alexio: 'Checks real availability, confirms in the chat, and handles cancellations and reschedules.' },
        { tema: 'Patient profile', meta: "We haven't found public evidence that Meta's assistant keeps a scored profile per conversation.", alexio: 'Built-in CRM with history and a 0–100 score per conversation.' }
      ],
      nota: META_NOTA_EN
    },
    faq: [
      { q: 'Can it diagnose problems or handle dental emergencies?', a: 'No. It never diagnoses. If someone describes severe pain, swelling or an accident, it passes the chat to your team right away so a person can respond.' },
      { q: 'Will reminders get rid of no-shows?', a: 'No tool does. Automatic reminders reduce them, and rescheduling in the same chat makes it easier for patients to change instead of disappearing.' },
      { q: 'Are the treatment estimates a treatment plan?', a: "No. Estimates use the prices you configure and are calculated exactly, but the treatment plan is always your dentist's decision." },
      { q: 'Should patients send medical details over WhatsApp?', a: 'We recommend using it for scheduling and general questions. For anything clinical, it hands the chat to your team so sensitive details can be handled by phone or in the office.' },
      { q: 'What if my phone is off or out of battery?', a: "ALEX IO runs in the cloud, so it doesn't depend on your phone's battery or connection." }
    ],
    pricing: PRECIOS_EN,
    ctaText: 'Try it free on WhatsApp',
    backLabel: '← Back to ALEX IO'
  },

  'en/real-estate': {
    lang: 'en',
    pairKey: 'real-estate',
    waMessage: "Hi! I'd like to try ALEX IO for free on WhatsApp.",
    seo: {
      title: 'WhatsApp AI Assistant for Real Estate Agents | ALEX IO',
      description: 'ALEX IO answers property inquiries, scores leads and books showings on WhatsApp, 24/7, so you only chase buyers who are ready. Try it free.',
      canonical: 'https://alexio.online/en/real-estate'
    },
    hero: {
      headline: 'Every unanswered inquiry is a buyer calling another agent.',
      sub: 'ALEX IO answers property questions, scores your leads and books showings on WhatsApp, 24/7.'
    },
    benefits: [
      { icon: ICONS.chat, text: 'Answers "is it still available?" and other listing questions in seconds, using the details you give it' },
      { icon: ICONS.score, text: 'Scores every conversation from 0 to 100 so you know who is ready to buy or tour' },
      { icon: ICONS.calendar, text: 'Books showings from real agent availability and confirms them in the chat' },
      { icon: ICONS.followup, text: 'Follows up with leads who asked and went quiet, with the optional follow-up add-on' },
      { icon: ICONS.handoff, text: 'You can pause the assistant and take over any chat, with the full history' }
    ],
    comparisonMeta: {
      titulo: "Meta's free AI vs. ALEX IO",
      intro: 'Meta now offers a free AI assistant inside WhatsApp Business. For simple property questions it may be a good start. Here is where ALEX IO goes further:',
      filas: [
        { tema: 'Lead scoring', meta: "Meta says its assistant can vet sales leads; we haven't found public detail on a 0–100 score kept per conversation.", alexio: 'Built-in CRM with history and a 0–100 score per conversation.' },
        { tema: 'Following up', meta: "We haven't found public evidence of automatic follow-up with leads who stopped replying.", alexio: 'Optional follow-up add-on: 19 triggers across 3 phases (included in Enterprise).' },
        { tema: 'Showings', meta: "Meta says its assistant can schedule appointments; we haven't found public detail on booking by real agent availability.", alexio: 'Checks real availability and confirms the showing in the same chat, with reschedule and cancel flows.' }
      ],
      nota: META_NOTA_EN
    },
    faq: [
      { q: 'How does it know about my listings?', a: 'You give it the details of each property. For large catalogs, the Pro plan adds a knowledge base where it can draw on your documents and listing information.' },
      { q: 'Can it negotiate price or make offers?', a: 'No. It answers questions, qualifies the lead and books the showing. Price discussions and offers stay with you.' },
      { q: 'How reliable is the lead score?', a: "It's a guide, not a guarantee. It helps you decide who to call first; your judgment still decides who is a real buyer." },
      { q: 'What if a buyer writes in Spanish?', a: 'It detects the buyer language and replies in the same one.' },
      { q: 'Can I take over a conversation?', a: 'Yes. You or a team member can pause the assistant, continue the chat with the full history, and hand it back later.' }
    ],
    pricing: PRECIOS_EN,
    ctaText: 'Try it free on WhatsApp',
    backLabel: '← Back to ALEX IO'
  },

  'en/gyms': {
    lang: 'en',
    pairKey: 'gyms',
    waMessage: "Hi! I'd like to try ALEX IO for free on WhatsApp.",
    seo: {
      title: 'WhatsApp AI Assistant for Gyms and Fitness Studios | ALEX IO',
      description: 'ALEX IO answers membership questions, books trial sessions and follows up with prospects on WhatsApp, 24/7. Try it free.',
      canonical: 'https://alexio.online/en/gyms'
    },
    hero: {
      headline: 'Someone asked about membership at 10 PM. Did anyone answer?',
      sub: 'ALEX IO answers questions, books trial sessions and follows up with prospects on WhatsApp, 24/7.'
    },
    benefits: [
      { icon: ICONS.chat, text: "Answers questions about plans, hours and what's included in seconds, using the information you give it" },
      { icon: ICONS.calendar, text: 'Books trial sessions and appointments from real availability, confirmed in the chat' },
      { icon: ICONS.bell, text: 'Automatic reminders so trial sessions turn into visits, not no-shows' },
      { icon: ICONS.followup, text: 'Follows up with prospects who asked about prices and went quiet, with the optional follow-up add-on' },
      { icon: ICONS.handoff, text: 'Your staff can pause the assistant and take over any chat, with the full history' }
    ],
    comparisonMeta: {
      titulo: "Meta's free AI vs. ALEX IO",
      intro: 'Meta now offers a free AI assistant inside WhatsApp Business. For basic questions about your gym it may be enough. Here is where ALEX IO goes further:',
      filas: [
        { tema: 'Following up', meta: "We haven't found public evidence of automatic follow-up with prospects who asked about prices and didn't sign up.", alexio: 'Optional follow-up add-on: 19 triggers across 3 phases (included in Enterprise).' },
        { tema: 'Prospect profile', meta: "We haven't found public evidence that Meta's assistant keeps a scored profile per conversation.", alexio: 'Built-in CRM with history and a 0–100 score per conversation.' },
        { tema: 'Trial bookings', meta: "Meta says its assistant can schedule appointments; we haven't found public detail on real availability, reminders or rescheduling.", alexio: 'Checks real availability, confirms in the chat, sends reminders, and handles reschedules.' }
      ],
      nota: META_NOTA_EN
    },
    faq: [
      { q: 'Can it sell memberships and take payment in the chat?', a: 'Not today. ALEX IO answers questions, books trial sessions and follows up. Signing up and payment stay with the system you already use.' },
      { q: 'Is it a full gym management system?', a: "No. It books against the availability you set. It doesn't replace your member management or access-control software." },
      { q: 'Will it answer questions about classes and pricing correctly?', a: "It answers from the information you give it, so keep your plans and schedules up to date. Anything it can't answer, it hands to your team." },
      { q: 'What if a prospect writes in Spanish?', a: 'It detects the person language and replies in the same one.' },
      { q: 'Can my staff take over a chat?', a: 'Yes. Staff can pause the assistant at any time, continue with the full history, and hand it back.' }
    ],
    pricing: PRECIOS_EN,
    ctaText: 'Try it free on WhatsApp',
    backLabel: '← Back to ALEX IO'
  },

  'pt/clinicas-de-estetica': {
    lang: 'pt',
    pairKey: 'med-spas',
    waMessage: 'Olá! Quero testar o ALEX IO grátis no WhatsApp.',
    seo: {
      title: 'Assistente de IA no WhatsApp para Clínicas de Estética | ALEX IO',
      description: 'O ALEX IO responde dúvidas, agenda procedimentos com a agenda real e envia lembretes no WhatsApp, 24h por dia. Experimente grátis.',
      canonical: 'https://alexio.online/pt/clinicas-de-estetica'
    },
    hero: {
      headline: 'Cada mensagem sem resposta é alguém agendando em outra clínica.',
      sub: 'O ALEX IO responde, agenda e acompanha seus contatos no WhatsApp, 24h por dia, mesmo enquanto você atende.'
    },
    benefits: [
      { icon: ICONS.chat, text: 'Responde em segundos sobre procedimentos, preparo e valores, com as informações que você cadastra' },
      { icon: ICONS.calendar, text: 'Agenda pela disponibilidade real por procedimento e profissional, e resolve cancelamentos e remarcações na mesma conversa' },
      { icon: ICONS.bell, text: 'Lembretes automáticos de agendamento para reduzir as faltas' },
      { icon: ICONS.document, text: 'Envia orçamentos de pacotes em PDF, com cálculo exato sobre os preços que você define' },
      { icon: ICONS.handoff, text: 'Sua equipe pode pausar o assistente e assumir qualquer conversa, com todo o histórico' }
    ],
    comparisonMeta: {
      titulo: 'A IA gratuita da Meta vs. ALEX IO',
      intro: 'A Meta já oferece uma IA gratuita dentro do WhatsApp Business. Se você só precisa de respostas simples sobre serviços e horários, ela pode bastar. Veja onde o ALEX IO vai além:',
      filas: [
        { tema: 'Perfil do cliente', meta: 'Não encontramos evidência pública de que o assistente da Meta mantenha um perfil com pontuação de cada contato.', alexio: 'CRM integrado com histórico e pontuação de 0 a 100 por conversa, para você ver quem está pronto para agendar.' },
        { tema: 'Acompanhamento', meta: 'Não encontramos evidência pública de acompanhamento automático de quem perguntou e sumiu.', alexio: 'Complemento opcional de acompanhamento: 19 gatilhos em 3 fases (incluído no Enterprise).' },
        { tema: 'Agendamento', meta: 'A Meta diz que o assistente pode agendar; não encontramos detalhes públicos sobre agenda real por profissional nem orçamentos com cálculo exato.', alexio: 'Consulta a disponibilidade real por procedimento e profissional, confirma na conversa e envia orçamento em PDF.' }
      ],
      nota: META_NOTA_PT
    },
    faq: [
      { q: 'Ele dá orientação médica ou indica procedimentos?', a: 'Não. Ele compartilha as informações que você cadastrou (serviços, preparo, horários) e encaminha para a sua equipe qualquer assunto clínico, como contraindicações, gravidez ou uso de medicamentos. Ele não substitui a avaliação.' },
      { q: 'Minha equipe pode assumir a conversa?', a: 'Sim. Qualquer pessoa da equipe pode pausar o assistente, assumir a conversa com todo o histórico e devolvê-la depois.' },
      { q: 'Ele agenda com uma profissional específica e lida com mudanças?', a: 'Sim. Consulta a disponibilidade real por procedimento e profissional, confirma o horário na própria conversa (sem menu numerado) e cuida de cancelamentos e remarcações.' },
      { q: 'O cliente pode pagar ou deixar um sinal pelo chat?', a: 'Hoje não. O ALEX IO agenda e envia orçamentos; o pagamento continua no processo que você já usa.' },
      { q: 'E se o cliente escrever em outro idioma?', a: 'Ele identifica o idioma do cliente e responde no mesmo.' }
    ],
    pricing: PRECIOS_PT,
    ctaText: 'Experimente grátis no WhatsApp',
    backLabel: '← Voltar para ALEX IO'
  },

  'pt/dentistas': {
    lang: 'pt',
    pairKey: 'dentists',
    waMessage: 'Olá! Quero testar o ALEX IO grátis no WhatsApp.',
    seo: {
      title: 'Assistente de IA no WhatsApp para Dentistas | ALEX IO',
      description: 'O ALEX IO responde dúvidas de pacientes, agenda consultas com a agenda real e envia lembretes no WhatsApp, 24h por dia. Experimente grátis.',
      canonical: 'https://alexio.online/pt/dentistas'
    },
    hero: {
      headline: 'Pacientes escrevem fora do horário. Garanta que alguém responda.',
      sub: 'O ALEX IO responde dúvidas, agenda consultas e envia lembretes no WhatsApp, 24h por dia, para sua recepção cuidar de quem está no consultório.'
    },
    benefits: [
      { icon: ICONS.calendar, text: 'Agenda pela disponibilidade real por dentista e confirma a consulta na própria conversa' },
      { icon: ICONS.bell, text: 'Lembretes automáticos de consulta para reduzir as faltas' },
      { icon: ICONS.chat, text: 'Responde dúvidas comuns sobre horários, endereço, serviços e convênios que você atende, com as informações que você cadastra' },
      { icon: ICONS.document, text: 'Envia orçamentos de tratamento em PDF, com cálculo exato sobre os valores que você define' },
      { icon: ICONS.handoff, text: 'Sua recepção pode pausar o assistente e assumir qualquer conversa, com todo o histórico' }
    ],
    comparisonMeta: {
      titulo: 'A IA gratuita da Meta vs. ALEX IO',
      intro: 'A Meta já oferece uma IA gratuita dentro do WhatsApp Business. Para dúvidas básicas sobre o consultório, ela pode bastar. Veja onde o ALEX IO vai além:',
      filas: [
        { tema: 'Acompanhamento', meta: 'Não encontramos evidência pública de acompanhamento automático de quem perguntou sobre um tratamento e não agendou.', alexio: 'Complemento opcional de acompanhamento: 19 gatilhos em 3 fases (incluído no Enterprise).' },
        { tema: 'Remarcação', meta: 'A Meta diz que o assistente pode agendar; não encontramos detalhes públicos sobre fluxos de remarcação e cancelamento.', alexio: 'Consulta a disponibilidade real, confirma na conversa e cuida de cancelamentos e remarcações.' },
        { tema: 'Perfil do paciente', meta: 'Não encontramos evidência pública de que o assistente da Meta mantenha um perfil com pontuação por conversa.', alexio: 'CRM integrado com histórico e pontuação de 0 a 100 por conversa.' }
      ],
      nota: META_NOTA_PT
    },
    faq: [
      { q: 'Ele faz diagnóstico ou atende urgências?', a: 'Não. Ele nunca faz diagnóstico. Se alguém descrever dor forte, inchaço ou um acidente, ele passa a conversa imediatamente para a sua equipe, para que uma pessoa responda.' },
      { q: 'Os lembretes acabam com as faltas?', a: 'Nenhuma ferramenta acaba. Os lembretes automáticos reduzem as faltas, e remarcar na mesma conversa facilita para o paciente mudar o horário em vez de simplesmente não aparecer.' },
      { q: 'O orçamento é um plano de tratamento?', a: 'Não. O orçamento usa os valores que você configura e o cálculo é exato, mas o plano de tratamento é sempre decisão do dentista.' },
      { q: 'O paciente deve enviar informações de saúde pelo WhatsApp?', a: 'Recomendamos usar o assistente para agendamentos e dúvidas gerais. Em qualquer assunto clínico, ele passa a conversa para a sua equipe, para que detalhes sensíveis sejam tratados por telefone ou no consultório.' },
      { q: 'E se meu celular estiver desligado ou sem bateria?', a: 'O ALEX IO funciona na nuvem, então não depende da bateria nem da conexão do seu celular.' }
    ],
    pricing: PRECIOS_PT,
    ctaText: 'Experimente grátis no WhatsApp',
    backLabel: '← Voltar para ALEX IO'
  },

  'pt/imobiliarias': {
    lang: 'pt',
    pairKey: 'real-estate',
    waMessage: 'Olá! Quero testar o ALEX IO grátis no WhatsApp.',
    seo: {
      title: 'Assistente de IA no WhatsApp para Imobiliárias | ALEX IO',
      description: 'O ALEX IO responde sobre imóveis, pontua leads e agenda visitas no WhatsApp, 24h por dia, para você falar só com quem está pronto. Experimente grátis.',
      canonical: 'https://alexio.online/pt/imobiliarias'
    },
    hero: {
      headline: 'Cada consulta sem resposta é um comprador falando com outro corretor.',
      sub: 'O ALEX IO responde dúvidas sobre imóveis, pontua seus leads e agenda visitas no WhatsApp, 24h por dia.'
    },
    benefits: [
      { icon: ICONS.chat, text: 'Responde "ainda está disponível?" e outras dúvidas sobre o imóvel em segundos, com os dados que você cadastra' },
      { icon: ICONS.score, text: 'Pontua cada conversa de 0 a 100 para você saber quem está pronto para comprar ou visitar' },
      { icon: ICONS.calendar, text: 'Agenda visitas pela disponibilidade real do corretor e confirma na própria conversa' },
      { icon: ICONS.followup, text: 'Acompanha quem perguntou e sumiu, com o complemento opcional de acompanhamento' },
      { icon: ICONS.handoff, text: 'Você pode pausar o assistente e assumir qualquer conversa, com todo o histórico' }
    ],
    comparisonMeta: {
      titulo: 'A IA gratuita da Meta vs. ALEX IO',
      intro: 'A Meta já oferece uma IA gratuita dentro do WhatsApp Business. Para dúvidas simples sobre imóveis, pode ser um bom começo. Veja onde o ALEX IO vai além:',
      filas: [
        { tema: 'Pontuação de leads', meta: 'A Meta diz que o assistente pode qualificar leads; não encontramos detalhes públicos sobre uma pontuação de 0 a 100 mantida por conversa.', alexio: 'CRM integrado com histórico e pontuação de 0 a 100 por conversa.' },
        { tema: 'Acompanhamento', meta: 'Não encontramos evidência pública de acompanhamento automático de leads que pararam de responder.', alexio: 'Complemento opcional de acompanhamento: 19 gatilhos em 3 fases (incluído no Enterprise).' },
        { tema: 'Visitas', meta: 'A Meta diz que o assistente pode agendar; não encontramos detalhes públicos sobre agendamento pela disponibilidade real do corretor.', alexio: 'Consulta a disponibilidade real e confirma a visita na mesma conversa, com fluxos de remarcação e cancelamento.' }
      ],
      nota: META_NOTA_PT
    },
    faq: [
      { q: 'Como ele conhece os meus imóveis?', a: 'Você cadastra os dados de cada imóvel. Para carteiras grandes, o plano Pro inclui uma base de conhecimento, onde ele consulta seus documentos e informações dos anúncios.' },
      { q: 'Ele negocia preço ou recebe propostas?', a: 'Não. Ele responde dúvidas, qualifica o lead e agenda a visita. Negociação e propostas continuam com você.' },
      { q: 'A pontuação do lead é confiável?', a: 'É um guia, não uma garantia. Ela ajuda a decidir quem ligar primeiro; quem decide quem é um comprador de verdade continua sendo você.' },
      { q: 'E se o comprador escrever em outro idioma?', a: 'Ele identifica o idioma do cliente e responde no mesmo.' },
      { q: 'Posso assumir uma conversa?', a: 'Sim. Você ou alguém da equipe pode pausar o assistente, continuar a conversa com todo o histórico e devolvê-la depois.' }
    ],
    pricing: PRECIOS_PT,
    ctaText: 'Experimente grátis no WhatsApp',
    backLabel: '← Voltar para ALEX IO'
  },

  'pt/academias': {
    lang: 'pt',
    pairKey: 'gyms',
    waMessage: 'Olá! Quero testar o ALEX IO grátis no WhatsApp.',
    seo: {
      title: 'Assistente de IA no WhatsApp para Academias | ALEX IO',
      description: 'O ALEX IO responde dúvidas sobre planos, agenda aulas experimentais e acompanha interessados no WhatsApp, 24h por dia. Experimente grátis.',
      canonical: 'https://alexio.online/pt/academias'
    },
    hero: {
      headline: 'Alguém perguntou sobre a matrícula às 22h. Alguém respondeu?',
      sub: 'O ALEX IO responde dúvidas, agenda aulas experimentais e acompanha interessados no WhatsApp, 24h por dia.'
    },
    benefits: [
      { icon: ICONS.chat, text: 'Responde em segundos sobre planos, horários e o que está incluído, com as informações que você cadastra' },
      { icon: ICONS.calendar, text: 'Agenda aulas experimentais e atendimentos pela disponibilidade real, confirmados na conversa' },
      { icon: ICONS.bell, text: 'Lembretes automáticos para a aula experimental virar visita, e não falta' },
      { icon: ICONS.followup, text: 'Acompanha quem perguntou o preço e sumiu, com o complemento opcional de acompanhamento' },
      { icon: ICONS.handoff, text: 'Sua equipe pode pausar o assistente e assumir qualquer conversa, com todo o histórico' }
    ],
    comparisonMeta: {
      titulo: 'A IA gratuita da Meta vs. ALEX IO',
      intro: 'A Meta já oferece uma IA gratuita dentro do WhatsApp Business. Para dúvidas básicas sobre a academia, ela pode bastar. Veja onde o ALEX IO vai além:',
      filas: [
        { tema: 'Acompanhamento', meta: 'Não encontramos evidência pública de acompanhamento automático de interessados que perguntaram o preço e não se matricularam.', alexio: 'Complemento opcional de acompanhamento: 19 gatilhos em 3 fases (incluído no Enterprise).' },
        { tema: 'Perfil do interessado', meta: 'Não encontramos evidência pública de que o assistente da Meta mantenha um perfil com pontuação por conversa.', alexio: 'CRM integrado com histórico e pontuação de 0 a 100 por conversa.' },
        { tema: 'Aulas experimentais', meta: 'A Meta diz que o assistente pode agendar; não encontramos detalhes públicos sobre agenda real, lembretes ou remarcação.', alexio: 'Consulta a disponibilidade real, confirma na conversa, envia lembretes e cuida de remarcações.' }
      ],
      nota: META_NOTA_PT
    },
    faq: [
      { q: 'Ele vende matrículas e recebe o pagamento pelo chat?', a: 'Hoje não. O ALEX IO responde dúvidas, agenda aulas experimentais e acompanha interessados. A matrícula e o pagamento continuam no sistema que você já usa.' },
      { q: 'É um sistema completo de gestão de academia?', a: 'Não. Ele agenda de acordo com a disponibilidade que você define. Não substitui o seu sistema de gestão de alunos nem o controle de acesso.' },
      { q: 'Ele responde corretamente sobre aulas e preços?', a: 'Ele responde com base nas informações que você cadastra, então mantenha planos e horários atualizados. O que ele não souber responder, ele passa para a sua equipe.' },
      { q: 'E se o interessado escrever em outro idioma?', a: 'Ele identifica o idioma da pessoa e responde no mesmo.' },
      { q: 'Minha equipe pode assumir a conversa?', a: 'Sim. A equipe pode pausar o assistente a qualquer momento, continuar com todo o histórico e devolvê-lo depois.' }
    ],
    pricing: PRECIOS_PT,
    ctaText: 'Experimente grátis no WhatsApp',
    backLabel: '← Voltar para ALEX IO'
  }
};

export default verticalPagesContent;
