import { useTranslation } from 'react-i18next';

const LANGUAGES = [
    { code: 'es', label: 'ES', flag: '🇪🇸' },
    { code: 'en', label: 'EN', flag: '🇺🇸' },
    { code: 'fr', label: 'FR', flag: '🇫🇷' },
    { code: 'de', label: 'DE', flag: '🇩🇪' },
    { code: 'pt', label: 'PT', flag: '🇧🇷' },
    { code: 'zh', label: 'ZH', flag: '🇨🇳' },
];

export function LanguageSelector() {
    const { i18n } = useTranslation();
    const current = LANGUAGES.find(l => l.code === i18n.language) || LANGUAGES[0];

    return (
        <div className="relative group">
            <button className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg
                border border-[var(--border)] bg-[var(--bg-surface-2)]
                text-xs font-medium text-[var(--text-secondary)]
                hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]
                transition-all duration-150">
                <span>{current.flag}</span>
                <span>{current.label}</span>
                <span className="opacity-50">▾</span>
            </button>

            <div className="absolute right-0 top-full mt-1 w-32 rounded-lg
                border border-[var(--border)] bg-[var(--bg-elevated)]
                shadow-[var(--shadow-md)] opacity-0 invisible
                group-hover:opacity-100 group-hover:visible
                transition-all duration-150 z-50">
                {LANGUAGES.map(lang => (
                    <button
                        key={lang.code}
                        onClick={() => {
                            i18n.changeLanguage(lang.code);
                            localStorage.setItem('alexio-lang', lang.code);
                        }}
                        className={`w-full flex items-center gap-2 px-3 py-2 text-xs
                            hover:bg-[var(--bg-surface-2)] transition-colors
                            first:rounded-t-lg last:rounded-b-lg
                            ${i18n.language === lang.code 
                                ? 'text-[var(--text-accent)] font-medium' 
                                : 'text-[var(--text-secondary)]'
                            }`}
                    >
                        <span>{lang.flag}</span>
                        <span>{lang.label}</span>
                        {i18n.language === lang.code && 
                            <span className="ml-auto text-[var(--accent)]">✓</span>
                        }
                    </button>
                ))}
            </div>
        </div>
    );
}
