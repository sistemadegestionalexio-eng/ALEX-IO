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

// 4 dic 2026: `og:locale` quedaba fijo en 'es_LA' sin importar el idioma
// real de la página -- lo mapeamos a partir de `locale` (bcp47 simple:
// 'es'/'en'/'pt'), con el mismo default de siempre si no se pasa nada.
const OG_LOCALE_BY_LANG = { es: 'es_LA', en: 'en_US', pt: 'pt_BR', fr: 'fr_FR', de: 'de_DE' };

/**
 * Bloque de SEO por ruta (title/description/canonical/hreflang/OG/
 * Twitter/JSON-LD).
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
 *
 * `alternates`: array opcional de {hreflang, href} -- un <link
 * rel="alternate" hreflang="..."> por entrada (incluida la propia
 * página, como pide la spec). Varias entradas pueden compartir el
 * mismo `rel="alternate"`, así que se identifican por el par
 * rel+hreflang, no solo por rel.
 */
const SeoHead = ({ title, description, canonical, ogImage = 'https://alexio.online/og-image.png', locale = 'es', alternates, jsonLd }) => {
  const jsonLdKey = jsonLd ? JSON.stringify(jsonLd) : null;
  const alternatesKey = alternates && alternates.length ? JSON.stringify(alternates) : null;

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
      hasContent ? upsertMeta('property', 'og:locale', OG_LOCALE_BY_LANG[locale] || OG_LOCALE_BY_LANG.es) : null,
      hasContent ? upsertMeta('name', 'twitter:card', 'summary_large_image') : null
    ];

    const altEls = (alternates || []).map(({ hreflang, href }) => {
      if (!href || !hreflang) return null;
      let el = document.head.querySelector(`link[rel="alternate"][hreflang="${hreflang}"]`);
      if (!el) {
        el = document.createElement('link');
        el.setAttribute('rel', 'alternate');
        el.setAttribute('hreflang', hreflang);
        document.head.appendChild(el);
      }
      el.setAttribute('href', href);
      return el;
    });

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
      altEls.forEach(el => el?.parentNode?.removeChild(el));
      scriptEl?.parentNode?.removeChild(scriptEl);
    };
  }, [title, description, canonical, ogImage, locale, alternatesKey, jsonLdKey]);

  return null;
};

export default SeoHead;
