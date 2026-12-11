// 11 dic 2026: contenido de los primeros posts del blog de ALEX IO --
// parte del plan de AI-visibility (día "Sábado": 2 posts comparativos).
// Mismo patrón de contenido-como-datos que verticalPagesContent.js y
// comparisonPagesContent.js, para que BlogPostPage.jsx y
// prerender-seo.js lean de un solo lugar.

const SITE = 'https://alexio.online';

const blogPostsContent = {
  'ia-gratis-whatsapp-vs-chatbot-pago': {
    slug: 'ia-gratis-whatsapp-vs-chatbot-pago',
    lang: 'es',
    publishedDate: '2026-12-11',
    title: '¿Me conviene la IA gratis de WhatsApp de Meta o un chatbot pago?',
    excerpt: 'Meta lanzó en 2026 una IA nativa y gratuita para WhatsApp Business. La pregunta obvia es: ¿para qué pagar algo como ALEX IO si hay una gratis?',
    seo: {
      title: '¿IA gratis de WhatsApp o chatbot pago? | Blog ALEX IO',
      description: 'Comparamos la IA nativa y gratuita de WhatsApp Business de Meta contra un sistema pago con CRM como ALEX IO: cuándo alcanza la gratis y cuándo no.',
      canonical: `${SITE}/blog/ia-gratis-whatsapp-vs-chatbot-pago`
    },
    body: [
      'Meta lanzó en 2026 una IA nativa y gratuita para WhatsApp Business. La pregunta obvia es: ¿para qué pagar algo como ALEX IO si hay una gratis?',
      'La respuesta corta: depende de cuántos canales usás y si necesitás seguimiento de leads. La IA gratis de Meta alcanza bien para catálogos simples y consultas de horario en WhatsApp únicamente. Pero no hay evidencia pública de que arme un perfil de cliente con historial, haga seguimiento automático a leads que no respondieron, o calcule una cotización con precios reales y la entregue en PDF.',
      'Eso es exactamente donde entra un sistema como ALEX IO: CRM con scoring de leads, multicanal real (no solo WhatsApp), y cotizaciones con matemática exacta sobre el catálogo de precios del negocio -- no estimaciones de la IA.',
      'Si tu negocio es de un solo canal y consultas simples, la IA gratis de Meta puede alcanzarte. Si necesitás que no se te escape ningún lead y que cada cotización cierre con el precio correcto, ahí es donde vale la pena pagar.'
    ]
  },
  'bots-menu-numerado-pierden-clientes': {
    slug: 'bots-menu-numerado-pierden-clientes',
    lang: 'es',
    publishedDate: '2026-12-11',
    title: 'Por qué los bots de WhatsApp con menú numerado pierden clientes',
    excerpt: '"Respondé 1 para ventas, 2 para soporte, 3 para hablar con un humano." Si alguna vez escribiste eso en WhatsApp sabés lo rápido que un cliente se frustra.',
    seo: {
      title: 'Por qué los menús numerados en WhatsApp pierden clientes | Blog ALEX IO',
      description: 'Los bots de agenda con menú rígido ("respondé 1, 2 o 3") cortan el tono natural de la conversación justo cuando el cliente va a comprar. Así lo resuelve ALEX IO.',
      canonical: `${SITE}/blog/bots-menu-numerado-pierden-clientes`
    },
    body: [
      '"Respondé 1 para ventas, 2 para soporte, 3 para hablar con un humano." Si alguna vez escribiste eso en WhatsApp sabés lo rápido que un cliente se frustra y abandona la conversación.',
      'La mayoría de los bots de agenda funcionan así porque es lo más fácil de programar: un árbol de decisiones rígido. El problema es que corta el tono natural de la charla justo en el momento en que el cliente está decidido a comprar o reservar.',
      'ALEX IO resuelve esto consultando la disponibilidad real de cada servicio y profesional, y confirmando el turno dentro de la misma conversación en lenguaje natural -- sin que el cliente tenga que navegar un menú.',
      'Lo mismo aplica para cotizaciones: en vez de "escribí COTIZAR y te mandamos un PDF genérico", calcula el total exacto sobre tu catálogo de precios real y lo entrega ahí mismo, en el chat.'
    ]
  }
};

export const blogPostsList = Object.values(blogPostsContent).sort(
  (a, b) => new Date(b.publishedDate) - new Date(a.publishedDate)
);

export default blogPostsContent;
