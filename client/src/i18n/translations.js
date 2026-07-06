import i18n from './index.js';

export const supportedLanguages = [
  { code: 'es', name: 'Español' },
  { code: 'en', name: 'English' },
  { code: 'fr', name: 'Français' },
  { code: 'de', name: 'Deutsch' },
  { code: 'zh', name: 'Chino' }
];

export const getCurrentLanguage = () => i18n.language || 'es';

export const setLanguage = (lang) => {
  i18n.changeLanguage(lang);
};

export const t = (key) => i18n.t(key);
