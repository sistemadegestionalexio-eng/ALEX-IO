import { Component } from 'react';

export default class ErrorBoundary extends Component {
    constructor(props) {
        super(props);
        this.state = { hasError: false, error: null };
    }

    static getDerivedStateFromError(error) {
        return { hasError: true, error };
    }

    componentDidCatch(error, info) {
        console.error('[ALEX IO] Error capturado:', error, info);
    }

    render() {
        if (this.state.hasError) {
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
                </div>
            );
        }
        return this.props.children;
    }
}
