import React, { useState } from 'react';
import { Loader2, ArrowLeft, MessageCircle, ShieldCheck } from 'lucide-react';
import { fetchJsonWithApiFallback } from '../api';

// Registro verificado por WhatsApp (18 julio 2026): antes de poder crear
// la cuenta real, el usuario llena sus datos, valida su WhatsApp con un
// código de 6 dígitos, y recién ahí crea el email/contraseña. Reemplaza
// la parte de "Registrarse" de Login.jsx (que antes solo pedía email +
// contraseña) -- el login normal no se toca.
export default function SignupVerification({ branding, onDone, closerTrial = false }) {
    const [step, setStep] = useState(1); // 1: datos, 2: código, 3: email/contraseña
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    // Paso 1
    const [fullName, setFullName] = useState('');
    const [address, setAddress] = useState('');
    const [whatsappNumber, setWhatsappNumber] = useState('');
    const [businessDescription, setBusinessDescription] = useState('');
    const [signupId, setSignupId] = useState(null);

    // Paso 2
    const [code, setCode] = useState('');
    const [verificationToken, setVerificationToken] = useState(null);
    const [resendCooldown, setResendCooldown] = useState(0);

    // Paso 3
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');

    const startResendCooldown = () => {
        setResendCooldown(60);
        const interval = setInterval(() => {
            setResendCooldown((s) => {
                if (s <= 1) { clearInterval(interval); return 0; }
                return s - 1;
            });
        }, 1000);
    };

    const handleStart = async (e) => {
        e.preventDefault();
        setError('');
        setLoading(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/auth/signup/start', {
                method: 'POST',
                body: JSON.stringify({ fullName, address, whatsappNumber, businessDescription, closerTrial })
            });
            if (!response.ok) {
                throw new Error(data?.error || data?.details?.[0]?.message || 'No se pudo iniciar el registro.');
            }
            setSignupId(data.signupId);
            startResendCooldown();
            setStep(2);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleResend = async () => {
        if (resendCooldown > 0) return;
        setError('');
        setLoading(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/auth/signup/start', {
                method: 'POST',
                body: JSON.stringify({ fullName, address, whatsappNumber, businessDescription, closerTrial })
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo reenviar el código.');
            setSignupId(data.signupId);
            startResendCooldown();
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleVerify = async (e) => {
        e.preventDefault();
        setError('');
        setLoading(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/auth/signup/verify', {
                method: 'POST',
                body: JSON.stringify({ signupId, code })
            });
            if (!response.ok) {
                throw new Error(data?.error || data?.details?.[0]?.message || 'Código incorrecto.');
            }
            setVerificationToken(data.verificationToken);
            setStep(3);
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleCreateAccount = async (e) => {
        e.preventDefault();
        setError('');
        setLoading(true);
        try {
            const normalizedEmail = email.trim().toLowerCase();
            const refCode = localStorage.getItem('alex_io_ref');

            const urlObj = new URL(window.location.href);
            const hashStr = window.location.hash;
            const slug = urlObj.searchParams.get('agency')
                || new URLSearchParams(hashStr.split('?')[1]).get('agency')
                || (window.location.hostname !== 'localhost' && window.location.hostname !== 'alexio.online' && window.location.hostname !== 'www.alexio.online' ? window.location.hostname : null);

            const { response, data } = await fetchJsonWithApiFallback('/api/auth/register', {
                method: 'POST',
                body: JSON.stringify({
                    email: normalizedEmail,
                    password,
                    referralCode: refCode,
                    referred_by_slug: slug,
                    signupVerificationToken: verificationToken
                })
            });

            if (!response.ok) {
                throw new Error(data?.error || data?.details?.[0]?.message || 'No se pudo crear la cuenta.');
            }

            onDone?.('✅ ¡Cuenta creada exitosamente! Ingresá tu contraseña para iniciar sesión.');
        } catch (err) {
            setError(err.message);
        } finally {
            setLoading(false);
        }
    };

    const inputClass = 'w-full glass-input';
    const labelClass = 'block text-white/40 text-xs font-bold mb-2 uppercase tracking-wider';

    return (
        <div>
            {/* Indicador de pasos */}
            <div className="flex items-center justify-center gap-2 mb-6">
                {[1, 2, 3].map((n) => (
                    <div
                        key={n}
                        className="h-1.5 rounded-full transition-all"
                        style={{
                            width: n === step ? 28 : 16,
                            background: n <= step ? (branding.brand_color || '#22d3ee') : 'rgba(255,255,255,0.15)'
                        }}
                    />
                ))}
            </div>

            {error && (
                <div className="p-4 rounded-xl text-sm glass text-red-300 border-red-500/20 mb-4" style={{ background: 'rgba(239,68,68,0.08)' }}>
                    {error}
                </div>
            )}

            {step === 1 && (
                <form onSubmit={handleStart} className="space-y-4">
                    {closerTrial && (
                        <p className="text-white/50 text-sm text-center mb-2">
                            🎁 Probá ALEX IO gratis con tu propio WhatsApp -- 1 campaña de prueba sin costo.
                        </p>
                    )}
                    <div>
                        <label className={labelClass}>Nombre completo</label>
                        <input className={inputClass} value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Juan Pérez" required minLength={2} maxLength={150} />
                    </div>
                    <div>
                        <label className={labelClass}>Dirección</label>
                        <input className={inputClass} value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Av. Siempre Viva 742, Springfield" required minLength={5} maxLength={300} />
                    </div>
                    <div>
                        <label className={labelClass}>WhatsApp (con código de país)</label>
                        <input className={inputClass} value={whatsappNumber} onChange={(e) => setWhatsappNumber(e.target.value)} placeholder="+54 9 11 2233-4455" required />
                    </div>
                    <div>
                        <label className={labelClass}>¿De qué se trata tu negocio?</label>
                        <textarea className={inputClass} rows={3} value={businessDescription} onChange={(e) => setBusinessDescription(e.target.value)} placeholder="Contanos brevemente a qué se dedica tu negocio..." required minLength={10} maxLength={1000} />
                    </div>
                    <button type="submit" disabled={loading} className="w-full glass-btn py-4 text-base flex items-center justify-center gap-2 disabled:opacity-50">
                        {loading ? <Loader2 className="animate-spin" size={20} /> : <MessageCircle size={18} />}
                        <span>Enviar código por WhatsApp</span>
                    </button>
                </form>
            )}

            {step === 2 && (
                <form onSubmit={handleVerify} className="space-y-4">
                    <p className="text-white/50 text-sm text-center mb-2">
                        Te mandamos un código de 6 dígitos por WhatsApp al <strong className="text-white/80">{whatsappNumber}</strong>.
                    </p>
                    <div>
                        <label className={labelClass}>Código de verificación</label>
                        <input
                            className={`${inputClass} text-center text-2xl tracking-[0.5em]`}
                            value={code}
                            onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="000000"
                            inputMode="numeric"
                            required
                            maxLength={6}
                        />
                    </div>
                    <button type="submit" disabled={loading || code.length !== 6} className="w-full glass-btn py-4 text-base flex items-center justify-center gap-2 disabled:opacity-50">
                        {loading ? <Loader2 className="animate-spin" size={20} /> : <ShieldCheck size={18} />}
                        <span>Verificar código</span>
                    </button>
                    <div className="flex items-center justify-between text-sm">
                        <button type="button" onClick={() => setStep(1)} className="text-white/40 hover:text-white/70 flex items-center gap-1">
                            <ArrowLeft size={14} /> Volver
                        </button>
                        <button type="button" onClick={handleResend} disabled={resendCooldown > 0 || loading} className="text-cyan-400 font-semibold disabled:opacity-40 disabled:text-white/30">
                            {resendCooldown > 0 ? `Reenviar (${resendCooldown}s)` : 'Reenviar código'}
                        </button>
                    </div>
                </form>
            )}

            {step === 3 && (
                <form onSubmit={handleCreateAccount} className="space-y-4">
                    <p className="text-white/50 text-sm text-center mb-2">✅ WhatsApp verificado. Elegí tu email y contraseña para terminar.</p>
                    <div>
                        <label className={labelClass}>Email</label>
                        <input type="email" className={inputClass} value={email} onChange={(e) => setEmail(e.target.value)} placeholder="tu@email.com" required />
                    </div>
                    <div>
                        <label className={labelClass}>Contraseña</label>
                        <input type="password" className={inputClass} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" required minLength={8} />
                    </div>
                    <button type="submit" disabled={loading} className="w-full glass-btn py-4 text-base flex items-center justify-center gap-2 disabled:opacity-50">
                        {loading && <Loader2 className="animate-spin" size={20} />}
                        <span>Crear cuenta</span>
                    </button>
                </form>
            )}
        </div>
    );
}
