import React, { useState, useEffect, useRef, useCallback } from 'react';
import { supabase, diagnostics } from '../supabaseClient';
import { Link, useNavigate } from 'react-router-dom';
import { Loader2, ArrowLeft, Globe as GlobeIcon, Mail, Key } from 'lucide-react';
import { motion } from 'framer-motion';
import SignupVerification from './SignupVerification';

// 31 jul 2026: el proveedor Google todavía no está habilitado en el
// panel de Supabase (Auth -> Providers -> Google) -- el botón no era
// inseguro (Supabase rechaza el intento sin filtrar nada), pero fallaba
// con un error confuso para el usuario. Oculto por decisión explícita
// del dueño "por ahora" -- para reactivarlo: configurar el proveedor en
// Supabase y cambiar esta constante a `true`, sin tocar nada más.
const GOOGLE_LOGIN_ENABLED = false;

function TurnstileWidget({ onVerify }) {
    const containerRef = useRef(null);
    const widgetId     = useRef(null);
    const siteKey      = import.meta.env.VITE_TURNSTILE_SITE_KEY || '1x00000000000000000000AA';

    if (!siteKey) return null;

    useEffect(() => {
        if (!siteKey || !containerRef.current) return;
        let isMounted = true;

        const renderWidget = () => {
            if (!isMounted) return;
            if (containerRef.current && window.turnstile && !widgetId.current) {
                try {
                    widgetId.current = window.turnstile.render(containerRef.current, {
                        sitekey:  siteKey,
                        theme:    'dark',
                        callback: (token) => { if(isMounted) onVerify(token); },
                        'expired-callback': () => { if(isMounted) onVerify(null); },
                        'error-callback':   () => { if(isMounted) onVerify(null); },
                    });
                } catch (e) {
                    console.error("Turnstile render error", e);
                }
            }
        };

        if (window.turnstile) {
            renderWidget();
        } else {
            // Assign global callback for Turnstile
            const existingCallback = window.onTurnstileReady;
            window.onTurnstileReady = () => {
                if (existingCallback) existingCallback();
                renderWidget();
            };

            let script = document.getElementById('cf-turnstile-script');
            if (!script) {
                script = document.createElement('script');
                script.id = 'cf-turnstile-script';
                script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onTurnstileReady';
                script.async = true;
                script.defer = true;
                document.head.appendChild(script);
            } else {
                // If script exists but turnstile is not ready, we rely on the interval or the callback
                const checkInterval = setInterval(() => {
                    if (window.turnstile) {
                        clearInterval(checkInterval);
                        renderWidget();
                    }
                }, 200);
                
                return () => {
                    isMounted = false;
                    clearInterval(checkInterval);
                    if (widgetId.current && window.turnstile) {
                        try { window.turnstile.remove(widgetId.current); } catch(e){}
                        widgetId.current = null;
                    }
                };
            }
        }

        return () => {
            isMounted = false;
            if (widgetId.current && window.turnstile) {
                try { window.turnstile.remove(widgetId.current); } catch(e){}
                widgetId.current = null;
            }
        };
    }, [siteKey, onVerify]);

    return <div ref={containerRef} className="flex justify-center my-2 min-h-[65px]" />;
}
export default function Login() {
    const navigate = useNavigate();
    const [loading, setLoading] = useState(false);
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    // 19 julio 2026: captación de datos para ALEX IO (no para Meta) -- se
    // pide siempre en el registro simple, sin importar si la verificación
    // por WhatsApp está activada o no (ver whatsappVerificationRequired).
    const [fullName, setFullName] = useState('');
    const [address, setAddress] = useState('');
    const [whatsappNumber, setWhatsappNumber] = useState('');
    const [businessDescription, setBusinessDescription] = useState('');
    const [isSignUp, setIsSignUp] = useState(false);
    // 11 sep 2026 (rediseño Plan Closer): un link de campaña propia del
    // dueño (?modo=prueba-gratis) fuerza la pestaña "Registrarse" y marca
    // el registro para activación automática de Modo Closer al verificar
    // el WhatsApp -- ver SignupVerification.jsx / POST /signup/start.
    const [closerTrial, setCloserTrial] = useState(false);
    const [isResetting, setIsResetting] = useState(false);
    const [isUpdatingPassword, setIsUpdatingPassword] = useState(false);
    const [rememberSession, setRememberSession] = useState(true);
    const [message, setMessage] = useState('');
    const [messageType, setMessageType] = useState('error');
    const [captchaToken, setCaptchaToken] = useState(null);
    const turnstileSiteKey = import.meta.env.VITE_TURNSTILE_SITE_KEY || '1x00000000000000000000AA';
    const [branding, setBranding] = useState({ isWhiteLabel: false });
    // 19 julio 2026: la verificación por WhatsApp es opcional -- el dueño
    // la activa cargando SIGNUP_OTP_TEMPLATE_NAME en el servidor. Mientras
    // no lo haga, el registro simple (email+contraseña) sigue disponible.
    // null = todavía no se supo (no mostrar ninguno de los 2 forms para
    // evitar un parpadeo entre el simple y el de 3 pasos).
    const [whatsappVerificationRequired, setWhatsappVerificationRequired] = useState(null);

    useEffect(() => {
        const fetchSignupConfig = async () => {
            try {
                const { fetchJsonWithApiFallback } = await import('../api.js');
                const { data } = await fetchJsonWithApiFallback('/api/auth/signup/config');
                setWhatsappVerificationRequired(!!data?.whatsappVerificationRequired);
            } catch (e) {
                console.error('No se pudo obtener la configuración de registro', e);
                setWhatsappVerificationRequired(false); // fail-safe: no bloquear el registro simple
            }
        };
        fetchSignupConfig();
    }, []);

    useEffect(() => {
        try {
            const urlObj = new URL(window.location.href);
            const hashStr = window.location.hash;
            const modo = urlObj.searchParams.get('modo')
                || new URLSearchParams(hashStr.split('?')[1]).get('modo');
            if (modo === 'prueba-gratis') {
                setCloserTrial(true);
                setIsSignUp(true);
            }
        } catch (e) {
            // no bloquea el resto del login si la URL es rara
        }
    }, []);

    useEffect(() => {
        const fetchBranding = async () => {
            try {
                // Determine if we are under a White Label custom domain or have an ?agency=slug param
                const urlParams = new URLSearchParams(window.location.search);
                // 4 dic 2026: fallback a location.hash solo por links viejos (pre-BrowserRouter)
                // tipo /#/login?agency=... que puedan seguir circulando; el formato real hoy es /login?agency=...
                const hashStr = window.location.hash;
                const urlObj = new URL(window.location.href);
                let slug = urlObj.searchParams.get('agency') || 
                           new URLSearchParams(hashStr.split('?')[1]).get('agency') || 
                           (window.location.hostname !== 'localhost' && window.location.hostname !== 'alexio.online' && window.location.hostname !== 'www.alexio.online' ? window.location.hostname : null);
                
                if (!slug) return;
                
                const API = (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) ? window.location.origin : (import.meta.env.VITE_API_URL || '');
                const res = await fetch(`${API}/api/saas/white-label-config?agency=${slug}`);
                if (res.ok) {
                    const data = await res.json();
                    if (data.isWhiteLabel) {
                        setBranding(data);
                        if (data.brand_color) {
                            document.documentElement.style.setProperty('--brand-color', data.brand_color);
                            document.documentElement.style.setProperty('--accent-color', data.brand_color);
                        }
                    }
                }
            } catch (e) {
                console.error('Failed to load branding', e);
            }
        };
        fetchBranding();
    }, []);

    const showMsg = (text, type = 'error') => {
        setMessage(text);
        setMessageType(type);
    };

    useEffect(() => {
        if (!supabase) return;
        const { data: authListener } = supabase.auth.onAuthStateChange((event, session) => {
            if (event === 'PASSWORD_RECOVERY') {
                setIsUpdatingPassword(true);
                setIsResetting(false);
                setIsSignUp(false);
                showMsg('Ingresá tu nueva contraseña.', 'success');
            }
        });
        return () => {
            authListener.subscription.unsubscribe();
        };
    }, []);



    const handleGoogleLogin = async () => {
        if (!supabase) {
            showMsg('Supabase no está configurado correctamente.');
            return;
        }
        setLoading(true);
        try {
            const { error } = await supabase.auth.signInWithOAuth({
                provider: 'google',
                options: { redirectTo: window.location.origin + '/dashboard' }
            });
            if (error) throw error;
        } catch (error) {
            console.error("Google Auth Error:", error);
            showMsg(error.message);
            setLoading(false);
        }
    };

    const handleAuth = async (e) => {
        e.preventDefault();
        if (!supabase) {
            const diagStr = JSON.stringify(diagnostics);
            showMsg(`Error de Configuración: El servicio de autenticación no está disponible. Detalles: ${diagStr}. Ver: ${diagnostics.version}`);
            console.error('Supabase client is null. Diagnostics:', diagnostics);
            return;
        }

        // Turnstile client-side verification is non-blocking to handle CORS issues
        // if (!captchaToken) {
        //     showMsg('Por favor, verifica que eres humano con el Captcha.');
        //     return;
        // }

        setLoading(true);
        setMessage('');

        try {
            if (isResetting) {
                const normalizedEmail = email.trim().toLowerCase();
                const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
                    redirectTo: window.location.origin + '/login',
                });
                if (error) throw error;
                showMsg('✅ ¡Link de recuperación enviado! Revisá tu casilla de email.', 'success');
                setIsResetting(false);
                setLoading(false);
                return;
            }

            if (isUpdatingPassword) {
                const { error } = await supabase.auth.updateUser({ password });
                if (error) throw error;
                showMsg('✅ ¡Contraseña actualizada exitosamente! Iniciando sesión...', 'success');
                setIsUpdatingPassword(false);
                // Proceed to login normally below
                setIsSignUp(false);
            }

            // 19 julio 2026: registro simple (email+contraseña), solo cuando
            // la verificación por WhatsApp no está activada por el dueño --
            // ver el fetch de /api/auth/signup/config más arriba.
            if (isSignUp && !whatsappVerificationRequired) {
                const normalizedEmail = email.trim().toLowerCase();
                const refCode = localStorage.getItem('alex_io_ref');
                const urlObj = new URL(window.location.href);
                const hashStr = window.location.hash;
                const slug = urlObj.searchParams.get('agency')
                    || new URLSearchParams(hashStr.split('?')[1]).get('agency')
                    || (window.location.hostname !== 'localhost' && window.location.hostname !== 'alexio.online' && window.location.hostname !== 'www.alexio.online' ? window.location.hostname : null);

                const { fetchJsonWithApiFallback } = await import('../api.js');
                const { response, data } = await fetchJsonWithApiFallback('/api/auth/register', {
                    method: 'POST',
                    body: JSON.stringify({
                        email: normalizedEmail,
                        password,
                        referralCode: refCode,
                        referred_by_slug: slug,
                        fullName,
                        address,
                        whatsappNumber,
                        businessDescription
                    })
                });
                if (!response.ok) {
                    throw new Error(data?.error || data?.details?.[0]?.message || 'No se pudo crear la cuenta.');
                }

                setIsSignUp(false);
                showMsg('✅ ¡Cuenta creada exitosamente! Ingresá tu contraseña para iniciar sesión.', 'success');
                setLoading(false);
                return;
            }

            {
                const normalizedEmail = email.trim().toLowerCase();
                const { data, error } = await supabase.auth.signInWithPassword({ email: normalizedEmail, password });
                if (error) throw error;
                if (!data.session) throw new Error('No se pudo establecer sesión con Supabase.');

                let backendToken = null;
                let backendRole = data.user?.user_metadata?.role || 'OWNER';
                let backendTenant = data.user?.id;
                let backendIsWhiteLabel = false;

                try {
                    const { fetchJsonWithApiFallback } = await import('../api.js');
                    const { data: backendData } = await fetchJsonWithApiFallback('/api/auth/session-exchange', {
                        method: 'POST',
                        body: JSON.stringify({ 
                            access_token: data.session.access_token,
                            cf_token: captchaToken
                        })
                    });
                    
                    if (backendData.token) {
                        backendToken = backendData.token;
                        backendRole = backendData.role || backendRole;
                        backendTenant = backendData.tenantId || backendTenant;
                        backendIsWhiteLabel = backendData.isWhiteLabelUser || false;
                    } else {
                        throw new Error(`Detalle: ${JSON.stringify(backendData)}`);
                    }
                } catch (backendErr) {
                    console.error('❌ Backend Session Error:', backendErr.message);
                    throw new Error(`Error de sincronización: ${backendErr.message}`);
                }

                sessionStorage.setItem('alex_io_token', backendToken);
                sessionStorage.setItem('demo_email', data.user.email);
                sessionStorage.setItem('alex_io_role', backendRole);
                sessionStorage.setItem('alex_io_tenant', backendTenant);

                // Redirect based on role and white label status
                if (backendRole === 'SUPERADMIN') navigate('/superadmin');
                else if (backendRole === 'PARTNER') navigate('/partners');
                else if (backendIsWhiteLabel) navigate('/whitelabel');
                else navigate('/dashboard');

                window.location.reload();
            }
        } catch (error) {
            console.error('Auth Error:', error);
            const msg = error.message;
            if (msg.includes('Invalid login credentials')) {
                showMsg('Email o contraseña incorrectos.');
            } else if (msg.includes('Email not confirmed')) {
                showMsg('Necesitás confirmar tu email. Buscá el link en tu casilla de correo.');
            } else if (msg.includes('User already registered')) {
                showMsg('Ya existe una cuenta con ese email. Usá "Iniciar Sesión".');
            } else if (msg.includes('Password should be')) {
                showMsg('La contraseña debe tener al menos 6 caracteres.');
            } else {
                showMsg(msg || 'Error al conectar con el servidor.');
            }
        } finally {
            setLoading(false);
        }
    };

    return (
        <div
            data-theme="dark"
            className="min-h-screen flex items-center justify-center p-4 relative overflow-hidden"
            style={{
                background: '#050510',
                /* 17 julio 2026: el fondo "espacio" de esta página (#050510) es mucho
                   más oscuro que --bg-base normal (#0F172A) -- contra ese fondo, el
                   --bg-surface/--border compartidos del tema oscuro (#1E293B/#334155)
                   medían solo 1.39:1 / 1.41:1 de contraste real (WCAG pide 3:1 mínimo
                   para paneles) -- la card era, en los hechos, casi invisible. Se
                   sobreescriben localmente (solo esta página) con tonos más claros,
                   verificados en ~3.4:1+ contra este fondo específico. */
                '--bg-surface': '#556478',
                '--bg-elevated': '#647392',
                '--border': '#8494AC',
                '--border-strong': '#A8B8CC',
            }}
        >
            {/* Animated Background */}
            <div className="animated-bg" />

            {/* Floating Orbs */}
            <div className="glass-orb" style={{ width: 500, height: 500, top: '-20%', left: '-10%', background: 'rgba(6, 182, 212, 0.1)' }} />
            <div className="glass-orb" style={{ width: 400, height: 400, bottom: '-15%', right: '-10%', background: 'rgba(139, 92, 246, 0.1)', animationDelay: '-7s' }} />
            <div className="glass-orb" style={{ width: 200, height: 200, top: '60%', left: '60%', background: 'rgba(236, 72, 153, 0.06)', animationDelay: '-3s' }} />

            {/* Back Link */}
            <div className="absolute top-6 left-6 z-20">
                <Link to="/" className="flex items-center gap-2 text-white/30 hover:text-white/70 transition-colors text-sm">
                    <ArrowLeft size={18} /> Volver
                </Link>
            </div>

            {/* Login Card */}
            <motion.div
                initial={{ opacity: 0, y: 30, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                transition={{ duration: 0.7, ease: [0.16, 1, 0.3, 1] }}
                className="glass-card p-8 md:p-10 w-full max-w-md relative z-10"
            >
                {/* Logo */}
                <div className="flex justify-center mb-7">
                    <div className="w-16 h-16 rounded-2xl flex items-center justify-center shimmer-border" style={{ background: branding.isWhiteLabel ? 'transparent' : 'linear-gradient(135deg, rgba(6,182,212,0.15), rgba(139,92,246,0.15))' }}>
                        {branding.isWhiteLabel && branding.logo_url ? (
                            <img src={branding.logo_url} alt="Agency Logo" className="w-14 h-14 object-contain" />
                        ) : (
                            <GlobeIcon className="w-8 h-8" style={{ color: branding.brand_color || '#22d3ee' }} />
                        )}
                    </div>
                </div>

                <h1 className="text-3xl font-bold text-white mb-2 text-center tracking-tight">
                    {isUpdatingPassword ? 'Nueva Contraseña' : isResetting ? 'Recuperar Acceso' : isSignUp ? 'Crear Cuenta' : (branding.isWhiteLabel ? `Bienvenido a ${branding.brand_name || ''}` : 'Bienvenido')}
                </h1>
                <p className="text-white/30 text-sm text-center mb-7">
                    {isUpdatingPassword ? 'Ingresá tu nueva clave segura' : isResetting ? 'Te enviaremos un link a tu email' : isSignUp ? 'Registrate para empezar' : 'Ingresá a tu cuenta'}
                </p>

                {/* Toggle Tabs */}
                {!isResetting && !isUpdatingPassword && (
                    <div className="flex gap-1 mb-7 p-1 rounded-xl glass" style={{ background: 'rgba(255,255,255,0.02)' }}>
                        <button
                            onClick={() => { setIsSignUp(false); setMessage(''); }}
                            className={`flex-1 py-2.5 rounded-lg text-sm font-semibold transition-all duration-300 ${!isSignUp ? 'bg-white/10 text-white shadow-lg' : 'text-white/30 hover:text-white/60'}`}
                        >
                            Iniciar Sesión
                        </button>
                        <button
                            onClick={() => { setIsSignUp(true); setMessage(''); }}
                            className={`flex-1 py-2.5 rounded-lg text-sm font-semibold transition-all duration-300 ${isSignUp ? 'bg-white/10 text-white shadow-lg' : 'text-white/30 hover:text-white/60'}`}
                        >
                            Registrarse
                        </button>
                    </div>
                )}

                {/* 19 julio 2026: el registro verificado por WhatsApp (3 pasos)
                    solo se muestra si el dueño lo activó
                    (whatsappVerificationRequired === true, vía
                    /api/auth/signup/config). Si no lo activó, o mientras se
                    está consultando, se muestra el registro simple más abajo
                    (mismo form que el login, con Google/email/contraseña). */}
                {isSignUp && whatsappVerificationRequired === true && !isResetting && !isUpdatingPassword && (
                    <SignupVerification
                        branding={branding}
                        closerTrial={closerTrial}
                        onDone={(msg) => { setIsSignUp(false); showMsg(msg, 'success'); }}
                    />
                )}

                {isSignUp && whatsappVerificationRequired === null && !isResetting && !isUpdatingPassword && (
                    <div className="flex justify-center py-10">
                        <Loader2 className="animate-spin text-white/40" size={28} />
                    </div>
                )}

                {/* Google Button -- oculto por ahora, ver GOOGLE_LOGIN_ENABLED arriba */}
                {GOOGLE_LOGIN_ENABLED && (!isSignUp || whatsappVerificationRequired === false) && !isResetting && !isUpdatingPassword && (
                <button
                    onClick={handleGoogleLogin}
                    disabled={loading}
                    className="w-full mb-5 py-3 rounded-xl text-sm font-bold transition-all flex items-center justify-center gap-2.5 disabled:opacity-50 hover:scale-[1.01] active:scale-[0.99]"
                    style={{ background: 'rgba(255,255,255,0.95)', color: '#1a1a2e' }}
                >
                    <svg className="w-5 h-5" viewBox="0 0 24 24">
                        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
                        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
                    </svg>
                    Continuar con Google
                </button>
                )}

                {/* Separador "o con email" -- solo tiene sentido si el botón de
                    Google (arriba) está visible; si Google está oculto, el
                    form de email ya es la única opción, no hace falta separar. */}
                {GOOGLE_LOGIN_ENABLED && (!isSignUp || whatsappVerificationRequired === false) && !isResetting && !isUpdatingPassword && (
                <div className="flex items-center gap-3 mb-5">
                    <div className="flex-1 h-px" style={{ background: 'rgba(255,255,255,0.06)' }} />
                    <span className="text-white/20 text-xs">o con email</span>
                    <div className="flex-1 h-px" style={{ background: 'rgba(255,255,255,0.06)' }} />
                </div>
                )}

                {/* Email Form -- login / reset / update password siempre, y
                    también el registro simple cuando la verificación por
                    WhatsApp no está activada (ver arriba). */}
                {(!isSignUp || whatsappVerificationRequired === false) && (
                <form onSubmit={handleAuth} className="space-y-4">
                    {!isUpdatingPassword && (
                    <div>
                        <label htmlFor="login-email" className="block text-white/40 text-xs font-bold mb-2 uppercase tracking-wider">Email</label>
                        <input
                            id="login-email"
                            type="email"
                            value={email}
                            onChange={(e) => setEmail(e.target.value)}
                            className="w-full glass-input"
                            placeholder="tu@email.com"
                            required
                        />
                    </div>
                    )}

                    {/* 19 julio 2026: captación de datos para ALEX IO -- se
                        pide siempre en el registro simple (sin verificación
                        por WhatsApp), no depende de Meta. */}
                    {isSignUp && !isResetting && !isUpdatingPassword && (
                    <>
                        <div>
                            <label htmlFor="signup-fullname" className="block text-white/40 text-xs font-bold mb-2 uppercase tracking-wider">Nombre completo</label>
                            <input
                                id="signup-fullname"
                                type="text"
                                value={fullName}
                                onChange={(e) => setFullName(e.target.value)}
                                className="w-full glass-input"
                                placeholder="Juan Pérez"
                                required
                                minLength={2}
                                maxLength={150}
                            />
                        </div>
                        <div>
                            <label htmlFor="signup-address" className="block text-white/40 text-xs font-bold mb-2 uppercase tracking-wider">Dirección</label>
                            <input
                                id="signup-address"
                                type="text"
                                value={address}
                                onChange={(e) => setAddress(e.target.value)}
                                className="w-full glass-input"
                                placeholder="Av. Siempre Viva 742, Springfield"
                                required
                                minLength={5}
                                maxLength={300}
                            />
                        </div>
                        <div>
                            <label htmlFor="signup-whatsapp" className="block text-white/40 text-xs font-bold mb-2 uppercase tracking-wider">WhatsApp (con código de país)</label>
                            <input
                                id="signup-whatsapp"
                                type="tel"
                                value={whatsappNumber}
                                onChange={(e) => setWhatsappNumber(e.target.value)}
                                className="w-full glass-input"
                                placeholder="+54 9 11 2233-4455"
                                required
                            />
                        </div>
                        <div>
                            <label htmlFor="signup-business" className="block text-white/40 text-xs font-bold mb-2 uppercase tracking-wider">¿De qué se trata tu negocio?</label>
                            <textarea
                                id="signup-business"
                                rows={3}
                                value={businessDescription}
                                onChange={(e) => setBusinessDescription(e.target.value)}
                                className="w-full glass-input"
                                placeholder="Contanos brevemente a qué se dedica tu negocio..."
                                required
                                minLength={10}
                                maxLength={1000}
                            />
                        </div>
                    </>
                    )}

                    {!isResetting && (
                    <div>
                        <div className="flex justify-between items-center mb-2">
                            <label htmlFor="login-password" className="block text-white/40 text-xs font-bold uppercase tracking-wider">Contraseña</label>
                            {!isSignUp && !isUpdatingPassword && (
                                <button type="button" onClick={() => { setIsResetting(true); setMessage(''); }} className="text-xs font-semibold underline decoration-1 underline-offset-2" style={{ color: '#22d3ee', textShadow: '0 0 8px rgba(34,211,238,0.4)' }}>
                                    ¿Olvidaste tu clave?
                                </button>
                            )}
                        </div>
                        <input
                            id="login-password"
                            type="password"
                            value={password}
                            onChange={(e) => setPassword(e.target.value)}
                            className="w-full glass-input"
                            placeholder="••••••••"
                            required
                            minLength={6}
                        />
                    </div>
                    )}

                    {message && (
                        <motion.div
                            initial={{ opacity: 0, y: -5 }}
                            animate={{ opacity: 1, y: 0 }}
                            className={`p-4 rounded-xl text-sm flex items-start gap-2 glass ${messageType === 'success'
                                ? 'text-emerald-300 border-emerald-500/20'
                                : 'text-red-300 border-red-500/20'
                            }`}
                            style={{ background: messageType === 'success' ? 'rgba(16,185,129,0.08)' : 'rgba(239,68,68,0.08)' }}
                        >
                            {messageType === 'success' ? <Mail size={16} className="mt-0.5 shrink-0" /> : null}
                            <span>{message}</span>
                        </motion.div>
                    )}

                    <div style={{ display: 'flex', justifyContent: 'center', margin: '16px 0', padding: '12px', borderRadius: '12px', border: '1px solid rgba(255,255,255,0.15)', background: 'rgba(255,255,255,0.05)' }}>
                        <TurnstileWidget onVerify={setCaptchaToken} />
                    </div>

                    <button
                        type="submit"
                        disabled={loading}
                        className="w-full glass-btn py-4 text-base flex items-center justify-center gap-2 disabled:opacity-50"
                    >
                        {loading && <Loader2 className="animate-spin" size={20} />}
                        <span>{isUpdatingPassword ? 'Actualizar Contraseña' : isResetting ? 'Enviar Recuperación' : isSignUp ? 'Crear Cuenta' : 'Entrar'}</span>
                    </button>
                </form>
                )}

                <div className="mt-7 text-center text-sm text-white/25">
                    {isResetting ? (
                        <button onClick={() => { setIsResetting(false); setMessage(''); }} className="text-white/50 hover:text-white transition-colors">
                            Volver al inicio de sesión
                        </button>
                    ) : (
                        <>
                            {isSignUp ? '¿Ya tenés cuenta?' : '¿No tenés cuenta?'}
                            <button
                                onClick={() => { setIsSignUp(!isSignUp); setMessage(''); }}
                                className="ml-2 text-cyan-400 font-bold hover:text-cyan-300 transition-colors"
                            >
                                {isSignUp ? 'Ingresá aquí' : 'Registrate gratis'}
                            </button>
                        </>
                    )}
                </div>

                {/* Diagnostic Footer */}
                <div className="mt-8 pt-6 border-t border-white/5">
                    <button 
                        onClick={() => {
                            const info = `ALEX IO DIAGNOSTIC\nVersion: ${diagnostics.version}\nEnv URL: ${diagnostics.envUrl}\nEnv Key: ${diagnostics.envKey}\nFallback: ${diagnostics.usingFallback}\nURL Valid: ${diagnostics.urlValid}\nKey Valid: ${diagnostics.keyValid}`;
                            navigator.clipboard.writeText(info);
                            showMsg('✅ Diagnóstico copiado al portapapeles', 'success');
                        }}
                        className="w-full py-2 rounded-lg bg-white/5 text-[10px] text-white/20 hover:text-white/50 transition-colors uppercase tracking-widest font-bold"
                    >
                        Copiar Diagnóstico de Sistema
                    </button>
                </div>
            </motion.div>
        </div>
    );
}
