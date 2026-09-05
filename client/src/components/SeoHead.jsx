import { useEffect } from 'react';

// Título por defecto de toda la SPA (mismo que client/index.html) -- al
// que se vuelve cuando este componente se desmonta o no recibe título.
const DEFAULT_TITLE = 'ALEX IO — Infraestructura Universal de Comunicación IA';

function upsertMeta(attr, key, content) {
  if (!content) return null;
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
  return el;
}

function upsertLink(rel, href) {
  if (!href) return null;
  let el = document.head.querySelector(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
  return el;
}

/**
 * Bloque de SEO por ruta (title/description/canonical/OG/Twitter/JSON-LD).
 *
 * No usa `react-helmet-async` a propósito -- esa librería programa su
 * commit al DOM real vía `requestAnimationFrame`, que solo dispara con
 * la pestaña visible y en foco. En un renderer headless (o un preview
 * en background) el <head> nunca llega a actualizarse -- confirmado en
 * vivo durante esta sesión. Esta versión escribe el <head> directo y
 * de forma síncrona en un efecto, sin esa dependencia.
 *
 * Como en esta app nunca hay más de una instancia de <SeoHead> montada
 * a la vez (una por ruta), no hace falta lógica de "merge" entre pares
 * -- cada corrida limpia sus propios tags antes de escribir los nuevos.
 */
const SeoHead = ({ title, description, canonical, ogImage = 'https://alexio.online/og-image.png', jsonLd }) => {
  const jsonLdKey = jsonLd ? JSON.stringify(jsonLd) : null;

  useEffect(() => {
    if (title) document.title = title;

    const hasContent = !!(title || description);
    const els = [
      upsertMeta('name', 'description', description),
      upsertLink('canonical', canonical),
      hasContent ? upsertMeta('property', 'og:type', 'website') : null,
      upsertMeta('property', 'og:url', canonical),
      upsertMeta('property', 'og:title', title),
      upsertMeta('property', 'og:description', description),
      hasContent ? upsertMeta('property', 'og:image', ogImage) : null,
      hasContent ? upsertMeta('property', 'og:locale', 'es_LA') : null,
      hasContent ? upsertMeta('name', 'twitter:card', 'summary_large_image') : null
    ];

    let scriptEl = null;
    if (jsonLdKey) {
      scriptEl = document.createElement('script');
      scriptEl.type = 'application/ld+json';
      scriptEl.textContent = jsonLdKey;
      document.head.appendChild(scriptEl);
    }

    return () => {
      document.title = DEFAULT_TITLE;
      els.forEach(el => el?.parentNode?.removeChild(el));
      scriptEl?.parentNode?.removeChild(scriptEl);
    };
  }, [title, description, canonical, ogImage, jsonLdKey]);

  return null;
};

export default SeoHead;
