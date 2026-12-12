// Config para el worker de "reputación sin web": negocios con 4+ estrellas
// en Google Maps que NO tienen sitio -- clásico no-consumo (buena reputación
// real, cero presencia digital). Gancho doble: VibeCloud les resuelve la web,
// ALEX IO el WhatsApp.

const MIN_RATING = 4.0;

// Categorías genéricas -- editar/ampliar según lo que mejor convierta.
const CATEGORIES = [
  'tienda de ropa',
  'restaurante',
  'clínica dental',
  'salón de belleza',
  'ferretería',
  'panadería',
  'veterinaria',
  'gimnasio',
  // Agregadas a pedido del dueño (12 dic 2026): son el mismo patrón de
  // "reputación sin web" que el resto de la lista, pero con ticket más
  // alto -- buena reputación en Maps y presencia digital floja es
  // frecuente en estética/cirugía, y el gancho doble (VibeCloud + ALEX IO)
  // rinde más cuanto más alto es el ticket promedio del comercio.
  'cirugía plástica',
  'dermatología estética',
  'clínica de estética',
];

const COUNTRIES = [
  { code: 'US', name: 'Estados Unidos', cities: ['Miami, FL', 'Houston, TX'], lang: 'en' },
  { code: 'MX', name: 'México', cities: ['Ciudad de México', 'Guadalajara', 'Monterrey'], lang: 'es' },
  { code: 'BR', name: 'Brasil', cities: ['São Paulo', 'Rio de Janeiro'], lang: 'pt' },
  { code: 'CO', name: 'Colombia', cities: ['Bogotá', 'Medellín'], lang: 'es' },
];

// Actor oficial de Apify (mantenido por Apify, 4.7★, ~1700 usuarios -- el
// "estándar de facto" para Google Maps; varios actors de terceros copian
// exactamente este mismo esquema de input/output).
// IMPORTANTE: no se confirmó un parámetro de input para filtrar por rating
// directo en este actor -- por eso filtramos nosotros DESPUÉS de recibir los
// resultados (totalScore >= MIN_RATING && sin website), no al pedirlos.
// Verificar la pestaña "Input" en apify.com/compass/crawler-google-places
// antes de la primera corrida real por si cambiaron nombres de campo.
const GOOGLE_MAPS_ACTOR = 'compass~crawler-google-places';

const MAX_PLACES_PER_SEARCH = 30;

const DEMO_WHATSAPP_NUMBER = process.env.ALEXIO_DEMO_WHATSAPP_NUMBER || '+1XXXXXXXXXX';
const VIBECLOUD_URL = process.env.VIBECLOUD_DEMO_URL || 'https://vibecloud-backend-5iw2.onrender.com';

function buildOutreachMessage({ businessName, rating, category }) {
  const ratingTxt = rating ? rating.toFixed(1) : '4+';
  return [
    `Hola${businessName ? ' equipo de ' + businessName : ''},`,
    `Vi que tienen ${ratingTxt}★ en Google -- muy buena reputación, pero no les encontré sitio web.`,
    `Dos cosas rápidas, sin compromiso:`,
    `1) Probá cómo responde nuestra IA por WhatsApp (mandale un mensaje a ${DEMO_WHATSAPP_NUMBER}).`,
    `2) Si quieren una web propia (no solo el perfil de Maps), armamos una en minutos con VibeCloud.`,
    `Todo con tarifa plana, sin sorpresas, y atención personalizada de nuestro lado -- no un bot genérico de soporte.`,
  ].join('\n');
}

module.exports = {
  MIN_RATING,
  CATEGORIES,
  COUNTRIES,
  GOOGLE_MAPS_ACTOR,
  MAX_PLACES_PER_SEARCH,
  DEMO_WHATSAPP_NUMBER,
  VIBECLOUD_URL,
  buildOutreachMessage,
};
