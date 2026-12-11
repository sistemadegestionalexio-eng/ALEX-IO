// Config for the "WhatsApp support hiring signal" lead-gen worker.
// Señal: pymes publicando vacantes para un humano de soporte/ventas por WhatsApp
// son el prospecto más caliente para ALEX IO (literalmente estamos ofreciendo
// reemplazar/asistir ese puesto con IA).

const KEYWORDS = [
  'soporte whatsapp',
  'atencion al cliente whatsapp',
  'agente de ventas whatsapp',
  'community manager whatsapp',
  'asesor whatsapp',
  'whatsapp support agent',
  'customer support whatsapp',
];

// Nota de corrección: Bumeran cubre Argentina/Peru/Ecuador/Venezuela/Panama,
// NO Mexico ni Colombia. Para MX y CO se usan los boards reales de esos países.
const COUNTRIES = [
  {
    code: 'US',
    name: 'Estados Unidos',
    sites: ['indeed.com'],
  },
  {
    code: 'MX',
    name: 'México',
    sites: ['occ.com.mx', 'mx.computrabajo.com', 'mx.indeed.com'],
  },
  {
    code: 'BR',
    name: 'Brasil',
    sites: ['catho.com.br', 'vagas.com.br', 'br.indeed.com'],
  },
  {
    code: 'CO',
    name: 'Colombia',
    sites: ['elempleo.com', 'co.computrabajo.com', 'co.indeed.com'],
  },
];

// Apify actor usado para MX/BR/CO (descubrimiento vía Google Search, no scraping
// directo de los job boards -> menor riesgo de ToS/bloqueo de IP que atacar
// Computrabajo/OCC/Catho directamente -- no existe actor dedicado para esos
// boards en el store de Apify).
const GOOGLE_SEARCH_ACTOR = 'apify~google-search-scraper';

// Para US sí hay actor dedicado que scrapea Indeed directo -- mejor calidad
// de dato (nombre de empresa real, no heurística de título) y más barato.
// IMPORTANTE: el nombre exacto de los campos de input (query/location/platforms)
// es de un actor de tercero (no mantenido por Apify) -- antes de la primera
// corrida real, abrir la pestaña "Input" de este actor en apify.com y
// confirmar que coinciden con INDEED_DIRECT_INPUT_SHAPE en run.js. Si cambió,
// ajustar ahí, no acá.
const INDEED_DIRECT_ACTOR = 'khadinakbar~jobs-scraper';
const INDEED_DIRECT_COUNTRY = 'US';

const RESULTS_PER_QUERY = 10;

// Mensaje de prospección: NO es un pitch de venta tradicional. Invita a probar
// ALEX IO en vivo mandando un mensaje al número de demo, para que vean la
// respuesta de la IA con sus propios ojos antes de hablar de precio.
const DEMO_WHATSAPP_NUMBER = process.env.ALEXIO_DEMO_WHATSAPP_NUMBER || '+1XXXXXXXXXX';

function buildOutreachMessage({ companyGuess, countryName }) {
  const saludo = companyGuess
    ? `Hola${companyGuess ? ' equipo de ' + companyGuess : ''},`
    : 'Hola,';

  return [
    `${saludo} vi que están buscando a alguien para atender WhatsApp.`,
    `Antes que nada, no vendo nada acá — mandale un mensaje a este número y mirá cómo responde solo, en segundos: ${DEMO_WHATSAPP_NUMBER}`,
    `Es ALEX IO: un agente de IA que contesta, agenda y vende por WhatsApp sin que nadie esté detrás escribiendo.`,
    `Si te gusta cómo respondió, hablamos de precio. Si no, no pasa nada — probaste gratis.`,
  ].join('\n');
}

module.exports = {
  KEYWORDS,
  COUNTRIES,
  GOOGLE_SEARCH_ACTOR,
  INDEED_DIRECT_ACTOR,
  INDEED_DIRECT_COUNTRY,
  RESULTS_PER_QUERY,
  DEMO_WHATSAPP_NUMBER,
  buildOutreachMessage,
};
