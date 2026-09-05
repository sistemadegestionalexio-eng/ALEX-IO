// Contenido de las 5 páginas de comparativa, transcripto tal cual del
// documento de copy/SEO/GEO aprobado (sin inventar datos nuevos).
// Cada `point` es uno de 3 tipos:
//   - { type: 'pair', no, si }          -> fila ❌/✅
//   - { type: 'feature', title, body }  -> bloque de función comparada
//   - { type: 'tie', title, body }      -> "Dónde empatan (para ser justos)"

// Mismas 6 preguntas y mismo texto, palabra por palabra, que
// `content.es.faq.items` en LandingPage.jsx (sección 1.3/1.4 del
// documento) -- cada página de comparativa reusa un subconjunto vía
// `faqIndexes` en vez de reescribir el texto.
export const masterFaq = [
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
    q: '¿Hay alguna alternativa a Respond.io o Cliengo en español, pensada para pymes?',
    a: 'Sí. Respond.io y Cliengo están orientados a operaciones con equipo y B2B global; para un dueño de pyme que atiende solo o con equipo chico, alternativas como ALEX IO ofrecen CRM, lead scoring y agenda desde el plan de entrada, con soporte en español.'
  },
  {
    q: '¿Cuál es la mejor alternativa a Whaticket o WATI para atender WhatsApp con IA?',
    a: 'Depende de qué te falte hoy. Si el problema es que la IA se factura aparte sin techo (el caso de Whaticket), conviene un sistema con panel de costo medido. Si el problema es que la agenda no consulta disponibilidad real o falta cotización en PDF (el caso de WATI), conviene uno que resuelva eso desde el plan de entrada. ALEX IO cubre ambos casos desde Starter, con soporte en español.'
  }
];

const comparisonPagesContent = {
  'ia-gratis-whatsapp': {
    path: '/ia-gratis-de-whatsapp-vs-alexio',
    seo: {
      title: 'IA gratis de WhatsApp vs. ALEX IO | Qué cambia',
      description: 'La IA nativa de WhatsApp es gratis y responde catálogo. Con datos reales, contamos qué no hace y cuándo conviene dar el salto.',
      canonical: 'https://alexio.online/ia-gratis-de-whatsapp-vs-alexio'
    },
    h1: '¿La IA gratis de WhatsApp te alcanza, o ya la superaste?',
    intro: 'En 2026 Meta lanzó una IA nativa y gratuita para WhatsApp Business. Si tu negocio recién arranca y solo necesitás contestar catálogo y horarios, puede alcanzarte — y no hay ningún apuro en pagar por algo más. Esta página es para cuando empezás a notar los límites.',
    points: [
      { type: 'pair', no: 'No arma un perfil de cliente — cada conversación empieza de cero.', si: 'ALEX IO tiene CRM nativo con historial y score de 0 a 100 por conversación.' },
      { type: 'pair', no: 'No hace seguimiento a un lead que preguntó y no cerró.', si: 'ALEX IO tiene 19 disparadores de seguimiento en 3 fases (leads, turnos, post-venta).' },
      { type: 'pair', no: 'No traduce ni ejecuta una acción en el idioma del cliente.', si: 'ALEX IO detecta el idioma de cada cliente y responde y actúa en el mismo.' },
      { type: 'pair', no: 'Si el celular del negocio se queda sin batería, deja de contestar.', si: 'ALEX IO corre en la nube, con redundancia de canal y de servidor — nunca se cae.' }
    ],
    closing: 'Contestar no es lo mismo que vender.',
    finalParagraph: 'Si tu negocio ya pasó de los mensajes sueltos a necesitar seguimiento, agenda y cotización automática, ahí es donde entra ALEX IO — desde US$39/mes.',
    priceLine: null,
    faqIndexes: [0, 1]
  },
  'vs-respondio': {
    path: '/comparativas/alexio-vs-respondio',
    seo: {
      title: 'Alternativa a Respond.io en español | ALEX IO',
      description: 'Comparamos ALEX IO vs. Respond.io: precio, volumen incluido y funciones reales, con datos verificados.',
      canonical: 'https://alexio.online/comparativas/alexio-vs-respondio'
    },
    h1: '¿Buscás una alternativa a Respond.io? Compará antes de migrar',
    intro: 'Respond.io es una herramienta sólida, pensada para equipos grandes que atienden en varios idiomas. Si sos dueño de una pyme en Latinoamérica y atendés solo o con un equipo chico, esto es lo que cambia con ALEX IO — comparado punto por punto, sin inventar nada que no esté confirmado:',
    points: [
      { type: 'feature', title: 'Lead scoring numérico', body: 'Respond.io clasifica por categorías, no da un número. ALEX IO da un score de 0 a 100 por conversación, con temperatura (frío/tibio/caliente) — sabés exactamente a quién llamar primero.' },
      { type: 'feature', title: 'CRM en formato Kanban', body: 'Con Respond.io, reviews de terceros describen "notas sin ordenar" — no hay confirmación pública de un pipeline tipo Kanban. ALEX IO tiene CRM con 5 columnas que mueve solo a cada lead según su etapa.' },
      { type: 'feature', title: 'Agenda con disponibilidad real', body: 'Respond.io no agenda directo — linkea a Calendly o Cal.com. ALEX IO consulta la disponibilidad real y agenda por function calling, sin pasar por otra herramienta.' },
      { type: 'feature', title: 'Multi-IA con respaldo automático', body: 'Respond.io es multi-proveedor de IA, pero no hay fallback confirmado si un proveedor falla. ALEX IO corre en cascada con circuit breaker: si un modelo se cae, sigue con el siguiente sin que el cliente lo note.' },
      { type: 'feature', title: 'Cotización en PDF con precios reales', body: 'No hay evidencia pública de que Respond.io genere cotizaciones en PDF con precios reales calculados por servidor. ALEX IO sí — el cálculo lo hace el servidor, no la IA, así el número que ve el cliente siempre es correcto.' },
      { type: 'feature', title: 'Sugerencias de mejora con aprobación humana', body: 'Respond.io ofrece auditoría estática. ALEX IO sugiere mejoras de prompt una vez por semana por email, y las aplica solo si el dueño del negocio las aprueba — nunca se auto-modifica.' },
      { type: 'tie', title: 'Dónde empatan (para ser justos)', body: 'En seguimiento por triggers de comportamiento y en voz IA para llamadas reales, los dos tienen función confirmada — no es una ventaja exclusiva de ALEX IO, así que no se vende como si lo fuera.' }
    ],
    closing: null,
    finalParagraph: null,
    priceLine: 'Precio: desde US$39/mes (Starter, 1 canal) hasta US$297/mes (Enterprise, canales oficiales + IA avanzada). Soporte en español.',
    faqIndexes: [4]
  },
  'vs-cliengo': {
    path: '/comparativas/alexio-vs-cliengo',
    seo: {
      title: 'Alternativa a Cliengo en español, con más funciones incluidas | ALEX IO',
      description: 'Comparamos ALEX IO vs. Cliengo: precio, volumen incluido y funciones reales, con datos verificados.',
      canonical: 'https://alexio.online/comparativas/alexio-vs-cliengo'
    },
    h1: '¿Buscás una alternativa a Cliengo? Esto es lo que cambia',
    intro: 'Cliengo es una plataforma sólida de agentes IA, con una narrativa comercial fuerte en Latinoamérica. Esto es lo que cambia con ALEX IO, comparado punto por punto, sin inventar nada que no esté confirmado — incluyendo los dos puntos donde Cliengo empata o gana:',
    points: [
      { type: 'tie', title: 'Dónde empatan (para ser justos)', body: 'Cliengo también da un lead score numérico sobre 100 (con ejemplo público) y tiene un "reanimador de contactos fríos" — mismo tipo de seguimiento por triggers que ALEX IO. En agenda, Cliengo integra Google/Outlook directo; ALEX IO agenda por function calling contra la disponibilidad real cargada en el sistema — mecanismos distintos, ninguno es objetivamente superior.' },
      { type: 'feature', title: 'WhatsApp API real, recién en el plan más caro', body: 'Cliengo Starter (US$45/mes, 500 conversaciones de sesión 24hs) y Premium (US$119/mes, 2.000 conversaciones IA) no traen WhatsApp API real — aparece recién en el plan Business, US$259/mes. ALEX IO Starter (US$39/mes) ya incluye WhatsApp desde el plan de entrada.' },
      { type: 'feature', title: 'CRM Pipeline tipo Kanban', body: 'No hay evidencia pública de que Cliengo tenga un pipeline visual tipo Kanban — su documentación habla de "pipeline" sin confirmar el formato. ALEX IO tiene CRM con 5 columnas que mueve solo a cada lead según su etapa.' },
      { type: 'feature', title: 'Cotización en PDF con precios reales', body: 'No hay evidencia pública de que Cliengo genere cotizaciones en PDF con precios reales calculados por servidor. ALEX IO sí — el cálculo lo hace el servidor, no la IA.' },
      { type: 'feature', title: 'Multi-IA con respaldo automático', body: 'No hay evidencia pública de que Cliengo tenga fallback entre proveedores de IA. ALEX IO corre en cascada con circuit breaker: si un modelo se cae, sigue con el siguiente sin que el cliente lo note.' },
      { type: 'feature', title: 'Test de estrés automático y diario', body: 'No hay evidencia pública de que Cliengo corra un test de estrés propio y diario. ALEX IO se autoevalúa todos los días a las 4am — alucinación, latencia, derivación a humano — y solo avisa por email si algo empeoró.' }
    ],
    closing: null,
    finalParagraph: null,
    priceLine: 'Precio: desde US$39/mes (Starter, WhatsApp incluido) hasta US$297/mes (Enterprise). Soporte en español.',
    faqIndexes: [5]
  },
  'vs-whaticket': {
    path: '/comparativas/alexio-vs-whaticket',
    seo: {
      title: 'Alternativa a Whaticket con IA y costo predecible | ALEX IO',
      description: 'Comparamos ALEX IO vs. Whaticket: precio, costo real de la IA y funciones, con datos verificados.',
      canonical: 'https://alexio.online/comparativas/alexio-vs-whaticket'
    },
    h1: '¿Buscás una alternativa a Whaticket? Mirá el costo real antes de migrar',
    intro: 'Whaticket es más barato en la superficie — pero la IA se factura aparte, directo a OpenAI, sin techo. Esto es lo que cambia con ALEX IO:',
    points: [
      { type: 'feature', title: 'El precio no incluye la IA', body: 'Whaticket cuesta US$49/mes por "chats/mensajes ilimitados", pero los tokens de OpenAI se pagan aparte, sin panel de control ni techo — el costo real del mes es impredecible. ALEX IO Starter cuesta US$39/mes, con 1.500 mensajes incluidos por canal y un panel que mide el gasto de IA token a token, así que el número que ves es el que pagás.' },
      { type: 'feature', title: 'Multi-IA con respaldo automático', body: 'Whaticket corre solo sobre OpenAI — si ese proveedor falla o se satura, no hay plan B documentado. ALEX IO prueba varios proveedores de IA en cascada con circuit breaker propio.' },
      { type: 'feature', title: 'Lead scoring numérico', body: 'No hay evidencia pública de que Whaticket dé un score de lead. ALEX IO da un score de 0 a 100 por conversación, con temperatura (frío/tibio/caliente).' },
      { type: 'feature', title: 'Seguimiento por triggers de comportamiento', body: 'Whaticket tiene campañas, pero no triggers de comportamiento confirmados (por ejemplo, "el cliente preguntó precio y no volvió a escribir"). ALEX IO tiene 19 disparadores reales en 3 fases (leads, turnos, post-venta).' },
      { type: 'feature', title: 'Cotización en PDF con precios reales', body: 'No hay evidencia pública de esto en Whaticket. ALEX IO genera la cotización con cálculo de servidor, no de la IA.' }
    ],
    closing: null,
    finalParagraph: null,
    priceLine: 'Precio: desde US$39/mes, con el costo de IA ya incluido y medido — no facturado aparte. Soporte en español.',
    faqIndexes: [5]
  },
  'vs-wati': {
    path: '/comparativas/alexio-vs-wati',
    seo: {
      title: 'Alternativa a WATI en español, con CRM y cotización incluidos | ALEX IO',
      description: 'Comparamos ALEX IO vs. WATI: precio, volumen incluido y funciones reales, con datos verificados.',
      canonical: 'https://alexio.online/comparativas/alexio-vs-wati'
    },
    h1: '¿Buscás una alternativa a WATI? Compará antes de migrar',
    intro: 'WATI es una plataforma con escala y ecosistema (Academy, biblioteca de chatbots, herramientas gratuitas) — en varias funciones empata con ALEX IO, y es justo decirlo de entrada:',
    points: [
      { type: 'tie', title: 'Dónde empatan (para ser justos)', body: 'WATI también tiene voz IA en llamadas reales (Astra Voice, menos de 500ms de latencia) y seguimiento por triggers de comportamiento — ninguna de las dos es una ventaja exclusiva de ALEX IO acá. WATI también da un lead score, aunque no confirma la escala (0-100 o distinta); ALEX IO confirma 0 a 100 con temperatura.' },
      { type: 'feature', title: 'Agenda con disponibilidad real', body: 'WATI linkea a Calendly para agendar — no consulta la disponibilidad real desde el propio sistema. ALEX IO agenda por function calling directo contra la disponibilidad cargada, sin pasar por otra herramienta.' },
      { type: 'feature', title: 'Cotización en PDF con precios reales', body: 'No hay evidencia pública de que WATI genere cotizaciones en PDF con precios reales. ALEX IO sí, con cálculo de servidor.' },
      { type: 'feature', title: 'Test de estrés automático y diario', body: 'No hay evidencia pública de esto en WATI. ALEX IO se autoevalúa todos los días a las 4am.' },
      { type: 'feature', title: 'Panel de costo de IA', body: 'WATI muestra los créditos consumidos, pero no un dashboard de gasto real. ALEX IO mide el costo token a token.' },
      { type: 'feature', title: 'La unidad de precio es distinta — ojo al comparar', body: 'WATI Growth cuesta US$25/mes por 250 créditos de AI Co-pilot, y Pro US$99/mes por 500 créditos — 1 crédito equivale a 1 respuesta de texto, no a una conversación completa, así que es difícil traducirlo a "cuántos clientes puedo atender". ALEX IO Starter cuesta US$39/mes por 1.500 mensajes/mes por canal — una unidad más simple de proyectar.' }
    ],
    closing: null,
    finalParagraph: null,
    priceLine: 'Precio: desde US$39/mes. Soporte en español.',
    faqIndexes: [5]
  }
};

export default comparisonPagesContent;
