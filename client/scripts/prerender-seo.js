// 4 dic 2026 -- día 3 del plan de 8 días: SeoHead.jsx escribe el <head>
// real recién cuando React se monta (ver comentario en ese archivo sobre
// por qué no usa react-helmet-async). Eso alcanza para Google (ejecuta
// JS), pero no para los crawlers que generan la vista previa de un link
// -- WhatsApp, Facebook, Twitter/X, LinkedIn -- que leen el HTML crudo y
// nunca corren el bundle. Hoy todas las rutas devuelven el mismo
// index.html genérico (título/sin descripción/sin OG), así que compartir
// cualquier landing en WhatsApp muestra una vista previa vacía.
//
// Este script corre después de "vite build" (ver "postbuild" en
// package.json) y escribe una copia de dist/index.html por ruta, con el
// <head> real ya insertado -- mismo título/descripción/canonical/OG/
// hreflang/JSON-LD que SeoHead.jsx pondría en el navegador, calculado
// con la misma lógica que LandingPage.jsx y VerticalLandingPage.jsx (no
// duplicado a mano: ambos se leen de los mismos archivos de contenido).
//
// Por qué esto alcanza sin un renderer real (Puppeteer, etc.): Render
// (el host de alexio.online, ver render.yaml) sirve el archivo físico
// que exista en la ruta pedida ANTES de aplicar la regla de rewrite
// "/* -> /index.html" -- confirmado en la documentación de Render. Un
// archivo en dist/en/med-spas/index.html alcanza para que /en/med-spas
// devuelva ese HTML en vez de caer al index.html genérico. El bundle de
// React sigue siendo el mismo (mismo <script src="/assets/...">), así
// que para un visitante real la página funciona exactamente igual --
// esto solo adelanta el <head> correcto al primer byte de respuesta.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import landingPageContent from '../src/components/landing/landingPageContent.js';
import verticalPagesContent from '../src/data/verticalPagesContent.js';
import blogPostsContent from '../src/data/blogPostsContent.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, '..', 'dist');
const templatePath = path.join(distDir, 'index.html');

if (!fs.existsSync(templatePath)) {
  console.error('[prerender-seo] no existe dist/index.html -- corré "vite build" antes.');
  process.exit(1);
}
const template = fs.readFileSync(templatePath, 'utf8');

const SITE = 'https://alexio.online';
const URL_LANGS = ['es', 'en', 'pt'];
const OG_LOCALE_BY_LANG = { es: 'es_LA', en: 'en_US', pt: 'pt_BR' };

function esc(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

// JSON-LD va en texto plano dentro de <script>, no HTML-escapeado -- pero
// hay que cortar cualquier "</" literal para que un valor de contenido no
// pueda cerrar el <script> antes de tiempo.
function jsonLdScript(jsonLd) {
  const json = JSON.stringify(jsonLd).replace(/<\//g, '<\\/');
  return `<script type="application/ld+json">${json}</script>`;
}

function buildHeadExtras({ lang, title, description, canonical, alternates, jsonLd }) {
  return [
    `<meta name="description" content="${esc(description)}">`,
    `<link rel="canonical" href="${esc(canonical)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:url" content="${esc(canonical)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(description)}">`,
    `<meta property="og:image" content="${SITE}/og-image.png">`,
    `<meta property="og:locale" content="${OG_LOCALE_BY_LANG[lang] || OG_LOCALE_BY_LANG.es}">`,
    `<meta name="twitter:card" content="summary_large_image">`,
    ...alternates.map(a => `<link rel="alternate" hreflang="${esc(a.hreflang)}" href="${esc(a.href)}">`),
    jsonLdScript(jsonLd)
  ].join('\n  ');
}

function renderPage({ lang, title, description, canonical, alternates, jsonLd }) {
  let html = template;
  html = html.replace(/<html lang="[^"]*"/, `<html lang="${lang}"`);
  html = html.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>`);
  html = html.replace('</head>', `  ${buildHeadExtras({ lang, title, description, canonical, alternates, jsonLd })}\n</head>`);
  return html;
}

function write(routePath, html) {
  const outDir = path.join(distDir, routePath);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'index.html'), html, 'utf8');
  console.log(`[prerender-seo] dist/${routePath ? routePath + '/' : ''}index.html`);
}

// ---- Homes: /, /es, /en, /pt (mismo cálculo que LandingPage.jsx) ----

const HOME_ALTERNATES = [
  { hreflang: 'es', href: `${SITE}/es` },
  { hreflang: 'en', href: `${SITE}/en` },
  { hreflang: 'pt', href: `${SITE}/pt` },
  { hreflang: 'x-default', href: `${SITE}/es` }
];

function homeJsonLd(t) {
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${SITE}/#organization`,
        name: 'ALEX IO',
        url: `${SITE}/`,
        description: t.seo.description
      },
      {
        '@type': 'SoftwareApplication',
        name: 'ALEX IO',
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        url: `${SITE}/`,
        description: t.seo.description,
        publisher: { '@id': `${SITE}/#organization` },
        offers: [
          { '@type': 'Offer', name: 'Starter', price: '39', priceCurrency: 'USD', url: `${SITE}/#inversion` },
          { '@type': 'Offer', name: 'Pro', price: '147', priceCurrency: 'USD', url: `${SITE}/#inversion` },
          { '@type': 'Offer', name: 'Enterprise', price: '297', priceCurrency: 'USD', url: `${SITE}/#inversion` }
        ]
      },
      ...(t.faq?.items ? [{
        '@type': 'FAQPage',
        mainEntity: t.faq.items.map(item => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a }
        }))
      }] : [])
    ]
  };
}

function homePage(lang) {
  const t = landingPageContent[lang] || landingPageContent.es;
  const canonical = `${SITE}/${URL_LANGS.includes(lang) ? lang : 'es'}`;
  return renderPage({
    lang,
    title: t.seo.title,
    description: t.seo.description,
    canonical,
    alternates: HOME_ALTERNATES,
    jsonLd: homeJsonLd(t)
  });
}

// "/" y "/es" son el mismo contenido (canonicalizado a /es desde el día 2)
write('', homePage('es'));
write('es', homePage('es'));
write('en', homePage('en'));
write('pt', homePage('pt'));

// ---- Verticales: /en/* /pt/* (mismo cálculo que VerticalLandingPage.jsx) ----

function verticalAlternates(page, pageKey) {
  const siblingLang = page.lang === 'en' ? 'pt' : 'en';
  const siblingEntry = Object.entries(verticalPagesContent).find(
    ([, p]) => p.pairKey === page.pairKey && p.lang === siblingLang
  );
  return [
    { hreflang: page.lang, href: page.seo.canonical },
    ...(siblingEntry ? [{ hreflang: siblingLang, href: `${SITE}/${siblingEntry[0]}` }] : [])
  ];
}

function verticalJsonLd(page) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: page.faq.map(item => ({
      '@type': 'Question',
      name: item.q,
      acceptedAnswer: { '@type': 'Answer', text: item.a }
    }))
  };
}

for (const [pageKey, page] of Object.entries(verticalPagesContent)) {
  const html = renderPage({
    lang: page.lang,
    title: page.seo.title,
    description: page.seo.description,
    canonical: page.seo.canonical,
    alternates: verticalAlternates(page, pageKey),
    jsonLd: verticalJsonLd(page)
  });
  write(pageKey, html);
}

// ---- Blog: /blog + /blog/:slug (mismo cálculo que BlogPage.jsx / BlogPostPage.jsx) ----

function blogPostJsonLd(post) {
  return {
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: post.title,
    datePublished: post.publishedDate,
    description: post.excerpt,
    author: { '@type': 'Organization', name: 'ALEX IO' },
    publisher: { '@type': 'Organization', name: 'ALEX IO' },
    mainEntityOfPage: post.seo.canonical
  };
}

write('blog', renderPage({
  lang: 'es',
  title: 'Blog | ALEX IO',
  description: 'Notas sobre IA conversacional, WhatsApp Business y lo que aprendimos construyendo ALEX IO.',
  canonical: `${SITE}/blog`,
  alternates: [],
  jsonLd: { '@context': 'https://schema.org', '@type': 'Blog', url: `${SITE}/blog`, publisher: { '@type': 'Organization', name: 'ALEX IO' } }
}));

for (const post of Object.values(blogPostsContent)) {
  const html = renderPage({
    lang: post.lang,
    title: post.seo.title,
    description: post.seo.description,
    canonical: post.seo.canonical,
    alternates: [],
    jsonLd: blogPostJsonLd(post)
  });
  write(`blog/${post.slug}`, html);
}

console.log(`[prerender-seo] listo: ${4 + Object.keys(verticalPagesContent).length + 1 + Object.keys(blogPostsContent).length} páginas pre-renderizadas.`);
