import { Component } from 'react';

export default class ErrorBoundary extends Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false, error: null, errorInfo: null };
    }

    static getDerivedStateFromError(error) {
        return { hasError: true, error };
    }

    componentDidCatch(error, info) {
        // 18 julio 2026: console.error se descarta en el build de producción
        // (Vite elimina console.* -- ver CLAUDE.md sección 14, "Build de Vite
        // elimina console.log/debugger en producción"), así que este mensaje
        // nunca llegaba a ningún lado -- ni consola, ni servidor. Se guarda en
        // el state para poder mostrarlo directo en la pantalla de error (ver
        // render() más abajo), sin depender de DevTools.
        this.setState({ errorInfo: info });
    }

    render() {
        if (this.state.hasError) {
            const details = [this.state.error?.message, this.state.errorInfo?.componentStack]
                .filter(Boolean)
                .join('\n\n');
            return (
                <div style={{
                    padding: '40px', textAlign: 'center',
                    background: 'var(--bg-base)',
                    minHeight: '100vh',
                    display: 'flex', flexDirection: 'column',
                    alignItems: 'center', justifyContent: 'center',
                }}>
                    <div style={{ fontSize: 40, marginBottom: 16 }}>⚠️</div>
                    <h2 style={{
                        fontSize: 18, fontWeight: 700,
                        color: 'var(--text-primary)', margin: '0 0 8px'
                    }}>
                        Algo salió mal
                    </h2>
                    <p style={{ color: 'var(--text-muted)', fontSize: 14 }}>
                        Recargá la página. Si el error persiste,
                        contactá a soporte.
                    </p>
                    <button
                        onClick={() => window.location.reload()}
                        style={{
                            marginTop: 20, background: 'var(--accent)',
                            color: '#fff', border: 'none',
                            padding: '10px 20px', borderRadius: 8,
                            cursor: 'pointer', fontWeight: 600,
                        }}
                    >
                        Recargar página
                    </button>
                    {details && (
                        <details style={{ marginTop: 24, maxWidth: 600, textAlign: 'left' }}>
                            <summary style={{ cursor: 'pointer', color: 'var(--text-muted)', fontSize: 12 }}>
                                Detalle técnico (para soporte)
                            </summary>
                            <pre style={{
                                fontSize: 10, color: 'var(--text-muted)', whiteSpace: 'pre-wrap',
                                background: 'rgba(0,0,0,0.05)', padding: 12, borderRadius: 8, marginTop: 8,
                                maxHeight: 240, overflow: 'auto'
                            }}>{details}</pre>
                        </details>
                    )}
                </div>
            );
        }
        return this.props.children;
    }
}
