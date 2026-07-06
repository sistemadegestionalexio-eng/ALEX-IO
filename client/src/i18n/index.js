import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';

import es from './es.json';
import en from './en.json';
import pt from './pt.json';
import zh from './zh.json';
import fr from './fr.json';
import de from './de.json';

// Migración única: si existe la key vieja y no la nueva, migrarla
if (typeof window !== 'undefined' && window.localStorage) {
    const legacyLang = localStorage.getItem('alex_io_lang');
    if (legacyLang && !localStorage.getItem('alexio-lang')) {
        localStorage.setItem('alexio-lang', legacyLang);
    }
    localStorage.removeItem('alex_io_lang');
}

i18n
    .use(LanguageDetector)
    .use(initReactI18next)
    .init({
        resources: { 
            es: { translation: es }, 
            en: { translation: en }, 
            pt: { translation: pt }, 
            zh: { translation: zh },
            fr: { translation: fr },
            de: { translation: de }
        },
        fallbackLng: 'es',
        lng: localStorage.getItem('alexio-lang') || 'es',
        interpolation: { escapeValue: false },
    });

i18n.on('languageChanged', (lng) => {
    if (typeof document !== 'undefined') {
        document.documentElement.setAttribute('lang', lng || 'es');
    }
});
if (typeof document !== 'undefined') {
    document.documentElement.setAttribute('lang', i18n.language || 'es');
}

export default i18n;
