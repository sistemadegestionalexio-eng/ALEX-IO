import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Loader2, Users, CheckCircle2 } from 'lucide-react';
import { fetchJsonWithApiFallback } from '../api';

/**
 * Multi-usuario por tenant (ver CLAUDE.md): página pública -- la persona
 * invitada llega acá desde el link firmado del email, sin sesión todavía.
 * Mismo estilo base que Login.jsx (fondo oscuro forzado, glass-card),
 * standalone -- no reusa el flujo de tabs de Login/Registrarse.
 */
export default function AcceptInvite() {
    const navigate = useNavigate();
    const [token, setToken] = useState(null);
    const [status, setStatus] = useState('loading'); // loading | ready | invalid | done
    const [context, setContext] = useState(null); // { email, tenantName }
    const [password, setPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [error, setError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        // 4 dic 2026: la app pasó de HashRouter a BrowserRouter -- el link real
        // ahora es /accept-invite?token=... (va en location.search). El fallback
        // a location.hash queda solo por los links de invitación ya enviados por
        // email antes de este cambio, con el formato viejo /#/accept-invite?token=...
        const plainParams = new URLSearchParams(window.location.search);
        const params = plainParams.get('token')
            ? plainParams
            : new URLSearchParams(window.location.hash.split('?')[1] || '');
        const t = params.get('token');
        setToken(t);

        if (!t) {
            setStatus('invalid');
            setError('Falta el link de invitación.');
            return;
        }

        (async () => {
            try {
                const { response, data } = await fetchJsonWithApiFallback(`/api/team-invite/${encodeURIComponent(t)}`);
                if (!response.ok) {
                    setError(data?.error || 'Este link no es válido.');
                    setStatus('invalid');
                    return;
                }
                setContext(data);
                setStatus('ready');
            } catch (err) {
                setError(err.message || 'No se pudo cargar la invitación.');
                setStatus('invalid');
            }
        })();
    }, []);

    const handleSubmit = async (e) => {
        e.preventDefault();
        setError('');

        if (password.length < 8) {
            setError('La contraseña debe tener al menos 8 caracteres.');
            return;
        }
        if (password !== confirmPassword) {
            setError('Las contraseñas no coinciden.');
            return;
        }

        setSubmitting(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/team-invite/accept', {
                method: 'POST',
                body: JSON.stringify({ token, password })
            });
            if (!response.ok) {
                throw new Error(data?.error || 'No se pudo aceptar la invitación.');
            }
            setStatus('done');
            setTimeout(() => navigate('/login'), 2500);
        } catch (err) {
            setError(err.message);
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div
            data-theme="dark"
            className="min-h-screen flex items-center justify-center p-4"
            style={{ background: '#050510' }}
        >
            <div className="glass-card p-8 md:p-10 w-full max-w-md relative z-10 text-center">
                <div className="w-12 h-12 rounded-full bg-[#F97316]/10 text-[#F97316] flex items-center justify-center mx-auto mb-4">
                    <Users size={22} />
                </div>

                {status === 'loading' && (
                    <div className="flex items-center justify-center gap-2 text-white/60 py-8">
                        <Loader2 className="animate-spin" size={18} /> Cargando invitación...
                    </div>
                )}

                {status === 'invalid' && (
                    <>
                        <h1 className="text-xl font-bold text-white mb-2">Invitación inválida</h1>
                        <p className="text-white/60 text-sm">{error}</p>
                    </>
                )}

                {status === 'ready' && (
                    <>
                        <h1 className="text-xl font-bold text-white mb-1">Te invitaron a unirte</h1>
                        <p className="text-white/60 text-sm mb-6">
                            Vas a colaborar en <strong className="text-white">{context?.tenantName}</strong> con el email <strong className="text-white">{context?.email}</strong>.
                        </p>
                        <form onSubmit={handleSubmit} className="space-y-4 text-left">
                            <div>
                                <label className="text-xs font-semibold text-white/50 block mb-1.5">Elegí una contraseña</label>
                                <input
                                    type="password"
                                    required
                                    minLength={8}
                                    value={password}
                                    onChange={e => setPassword(e.target.value)}
                                    className="glass-input w-full px-4 py-3 rounded-xl text-white text-sm"
                                    placeholder="••••••••"
                                />
                            </div>
                            <div>
                                <label className="text-xs font-semibold text-white/50 block mb-1.5">Repetí la contraseña</label>
                                <input
                                    type="password"
                                    required
                                    minLength={8}
                                    value={confirmPassword}
                                    onChange={e => setConfirmPassword(e.target.value)}
                                    className="glass-input w-full px-4 py-3 rounded-xl text-white text-sm"
                                    placeholder="••••••••"
                                />
                            </div>
                            {error && <p className="text-sm text-red-400">{error}</p>}
                            <button
                                type="submit"
                                disabled={submitting}
                                className="glass-btn w-full py-3 rounded-xl font-semibold text-white disabled:opacity-50"
                            >
                                {submitting ? 'Creando cuenta...' : 'Aceptar y crear mi cuenta'}
                            </button>
                        </form>
                    </>
                )}

                {status === 'done' && (
                    <>
                        <CheckCircle2 className="text-emerald-400 mx-auto mb-3" size={32} />
                        <h1 className="text-xl font-bold text-white mb-2">¡Listo!</h1>
                        <p className="text-white/60 text-sm">Tu cuenta ya está creada. Te llevamos a iniciar sesión...</p>
                    </>
                )}
            </div>
        </div>
    );
}
