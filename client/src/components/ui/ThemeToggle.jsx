import { useTheme } from '../../contexts/ThemeContext';
import { SunIcon, MoonIcon } from 'lucide-react';

export function ThemeToggle() {
    const { theme, toggle } = useTheme();
    return (
        <button
            onClick={toggle}
            className="p-2 rounded-lg border border-[var(--border)] 
                bg-[var(--bg-surface-2)] text-[var(--text-secondary)]
                hover:text-[var(--text-primary)] hover:border-[var(--border-strong)]
                transition-all duration-150"
            aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
            title={theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}
        >
            {theme === 'dark' 
                ? <SunIcon size={15} /> 
                : <MoonIcon size={15} />
            }
        </button>
    );
}
