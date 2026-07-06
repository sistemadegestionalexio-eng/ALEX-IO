export function syncDocumentLanguage(lang) {
  const safeLang = lang || 'es';
  if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('lang', safeLang);
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    localStorage.setItem('alexio-lang', safeLang);
  }
}
