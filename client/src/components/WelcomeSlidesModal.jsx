import React, { useState, useEffect, useCallback } from 'react';
import { X, ArrowRight, ArrowLeft } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

// Bienvenida post-login (21 agosto 2026, reemplaza el WelcomeVideoModal.jsx
// basado en video externo): 4 filminas mostradas dentro del propio modal,
// sin depender de subir/embeber ningún video -- la persona que entra por
// primera vez las ve directo. Se mantienen los mismos endpoints de
// onboarding ya construidos (GET /status, POST /video-seen) -- "vio el
// video" pasa a significar "recorrió las filminas", mismo concepto de
// negocio (onboarding ya visto), sin tocar el backend.

// ── Styles ────────────────────────────────────────────────────
// Definido antes de SLIDES a propósito: SLIDES referencia S.* al armar su
// JSX inline, y un `const` no tiene hoisting utilizable -- si S se
// definiera más abajo (como en el primer intento), SLIDES lo vería
// `undefined` en tiempo de módulo y tiraba "Cannot read properties of
// undefined (reading 'wordmark')" apenas se importaba el componente.
const S = {
    overlay: {
        position: 'fixed', inset: 0, zIndex: 100,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 16, background: 'rgba(0,0,0,0.75)',
    },
    card: {
        position: 'relative', width: '100%', maxWidth: 620,
        background: '#0D1220', border: '1px solid rgba(248,250,252,0.1)',
        borderRadius: 28, padding: '3rem 2.5rem 1.75rem',
        boxShadow: '0 24px 80px rgba(0,0,0,0.5)',
        fontFamily: "'Instrument Sans', system-ui, sans-serif",
    },
    closeBtn: {
        position: 'absolute', top: 18, right: 18, background: 'transparent',
        border: 0, color: 'rgba(248,250,252,0.4)', cursor: 'pointer', padding: 4,
    },
    stage: { position: 'relative', minHeight: 320, display: 'flex', alignItems: 'center', justifyContent: 'center' },
    slide: {
        position: 'absolute', inset: 0,
        display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center',
        textAlign: 'center', transition: 'opacity 0.4s ease, transform 0.4s ease',
    },
    wordmark: {
        fontFamily: "'Playfair Display', serif", fontWeight: 800,
        fontSize: '2.8rem', letterSpacing: '-0.01em', margin: 0, color: '#F8FAFC',
    },
    rule: { width: 56, height: 2, background: '#F97316', margin: '1.4rem 0 1.1rem', borderRadius: 2 },
    headline: {
        fontFamily: "'Playfair Display', serif", fontWeight: 700,
        fontSize: '1.7rem', margin: '0 0 0.7rem', color: '#F8FAFC',
        maxWidth: '18ch', textWrap: 'balance',
    },
    tagline: { fontSize: '1.02rem', color: '#8B93A7', maxWidth: '30ch', lineHeight: 1.55, margin: 0 },
    stepLabel: {
        fontFamily: "'DM Mono', monospace", fontSize: '0.75rem', letterSpacing: '0.16em',
        textTransform: 'uppercase', color: '#F97316', margin: '0 0 0.9rem',
    },
    stepNum: {
        width: 52, height: 52, borderRadius: 16, background: 'rgba(249,115,22,0.16)',
        border: '1px solid rgba(249,115,22,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center',
        fontFamily: "'Playfair Display', serif", fontWeight: 800, fontSize: '1.4rem', color: '#F97316',
        margin: '0 auto 1.2rem',
    },
    stepBody: { fontSize: '0.98rem', color: '#8B93A7', maxWidth: '38ch', lineHeight: 1.65, margin: '0 auto' },
    hl: { color: '#F8FAFC', fontWeight: 500 },
    arrow: { color: '#F97316', fontWeight: 600, padding: '0 0.1em' },
    qrMotif: {
        display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gridTemplateRows: 'repeat(5, 1fr)',
        gap: 4, width: 84, height: 84, margin: '0 auto 1.3rem', padding: 10,
        background: '#171F32', border: '1px solid rgba(248,250,252,0.16)', borderRadius: 14,
    },
    ctaEyebrow: {
        fontFamily: "'DM Mono', monospace", fontSize: '0.72rem', letterSpacing: '0.14em',
        textTransform: 'uppercase', color: '#8B93A7', margin: '0 0 0.8rem',
    },
    ctaBody: { fontSize: '0.98rem', color: '#8B93A7', maxWidth: '32ch', lineHeight: 1.6, margin: '0 auto 1.6rem' },
    ctaLink: {
        display: 'inline-flex', alignItems: 'center', gap: 8,
        fontFamily: "'DM Mono', monospace", fontSize: '0.9rem', color: '#0D1220',
        background: '#F97316', padding: '0.8rem 1.5rem', borderRadius: 100,
        textDecoration: 'none', fontWeight: 500, boxShadow: '0 8px 24px rgba(249,115,22,0.3)',
    },
    footer: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, marginTop: 8 },
    dots: { display: 'flex', gap: 8 },
    dot: {
        width: 7, height: 7, borderRadius: '50%', background: 'rgba(248,250,252,0.2)',
        border: 0, cursor: 'pointer', padding: 0,
    },
    dotActive: { background: '#F97316', transform: 'scale(1.3)' },
    navButtons: { display: 'flex', gap: 10, width: '100%' },
    primaryBtn: {
        flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
        background: '#F97316', color: '#0D1220', border: 0, borderRadius: 14,
        padding: '0.85rem 1.2rem', fontSize: '0.85rem', fontWeight: 600, cursor: 'pointer',
    },
    secondaryBtn: {
        display: 'flex', alignItems: 'center', gap: 6,
        background: 'rgba(248,250,252,0.06)', color: '#8B93A7', border: '1px solid rgba(248,250,252,0.1)',
        borderRadius: 14, padding: '0.85rem 1.1rem', fontSize: '0.85rem', fontWeight: 500, cursor: 'pointer',
    },
};

const SLIDES = [
    {
        id: 'bienvenida',
        content: (
            <>
                <p style={S.wordmark}>ALEX<span style={{ color: '#F97316' }}> IO</span></p>
                <div style={S.rule} />
                <h1 style={S.headline}>¡Bienvenido a ALEX IO!</h1>
                <p style={S.tagline}>Vamos a dejar tu asistente funcionando en 2 minutos.</p>
            </>
        ),
    },
    {
        id: 'crear-bot',
        content: (
            <>
                <p style={S.stepLabel}>Paso 1</p>
                <div style={S.stepNum}>1</div>
                <h1 style={S.headline}>Creá tu bot</h1>
                <p style={S.stepBody}>
                    Entrá a tu panel <span style={S.arrow}>→</span> <span style={S.hl}>"Inicializar Agente"</span> <span style={S.arrow}>→</span> completá el nombre de tu negocio y el rubro.
                    <br /><br />
                    ALEX IO arma el prompt de tu asistente automáticamente.
                </p>
            </>
        ),
    },
    {
        id: 'conectar-qr',
        content: (
            <>
                <p style={S.stepLabel}>Paso 2</p>
                <QrMotif />
                <h1 style={S.headline}>Conectalo a tu WhatsApp</h1>
                <p style={S.stepBody}>
                    Andá a <span style={S.hl}>"Centro de Canales"</span> <span style={S.arrow}>→</span> WhatsApp <span style={S.arrow}>→</span> escaneá el código QR con tu celular, igual que WhatsApp Web.
                    <br /><br />
                    Listo — tu asistente ya está respondiendo.
                </p>
            </>
        ),
    },
    {
        id: 'agendar',
        content: (
            <>
                <p style={S.ctaEyebrow}>Un último paso</p>
                <h1 style={{ ...S.headline, maxWidth: '20ch' }}>¿Querés que lo dejemos perfecto juntos?</h1>
                <p style={S.ctaBody}>Agendá 30 minutos gratis y configuramos tu bot a medida de tu negocio.</p>
                <a
                    href="https://calendly.com/alex-io-systems/30min"
                    target="_blank"
                    rel="noopener noreferrer"
                    style={S.ctaLink}
                >
                    calendly.com/alex-io-systems/30min
                </a>
            </>
        ),
    },
];

function QrMotif() {
    const on = { background: '#F8FAFC' };
    const accent = { background: '#F97316' };
    const off = { background: 'rgba(248,250,252,0.12)' };
    const pattern = [on, off, on, off, on, off, accent, off, accent, off, on, off, on, off, on, off, accent, off, accent, off, on, off, on, off, on];
    return (
        <div style={S.qrMotif} aria-hidden="true">
            {pattern.map((cellStyle, i) => (
                <span key={i} style={{ borderRadius: 2, ...cellStyle }} />
            ))}
        </div>
    );
}

export default function WelcomeSlidesModal() {
    const [show, setShow] = useState(false);
    const [current, setCurrent] = useState(0);
    const [dismissing, setDismissing] = useState(false);

    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const { response, data } = await fetchJsonWithApiFallback('/api/saas/onboarding/status', {
                    headers: getAuthHeaders()
                });
                if (!cancelled && response.ok && data?.videoSeen === false) {
                    setShow(true);
                }
            } catch (e) {
                console.warn('[Onboarding] No se pudo chequear el estado de bienvenida:', e.message);
            }
        })();
        return () => { cancelled = true; };
    }, []);

    const handleDismiss = useCallback(async () => {
        setDismissing(true);
        try {
            await fetchJsonWithApiFallback('/api/saas/onboarding/video-seen', {
                method: 'POST',
                headers: getAuthHeaders()
            });
        } catch (e) {
            console.warn('[Onboarding] No se pudo guardar que ya viste la bienvenida:', e.message);
        } finally {
            setShow(false);
        }
    }, []);

    const goNext = useCallback(() => {
        setCurrent((c) => {
            if (c >= SLIDES.length - 1) {
                handleDismiss();
                return c;
            }
            return c + 1;
        });
    }, [handleDismiss]);

    const goPrev = useCallback(() => {
        setCurrent((c) => Math.max(0, c - 1));
    }, []);

    useEffect(() => {
        if (!show) return;
        const onKey = (e) => {
            if (e.key === 'ArrowRight' || e.key === ' ') goNext();
            if (e.key === 'ArrowLeft') goPrev();
            if (e.key === 'Escape') handleDismiss();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [show, goNext, goPrev, handleDismiss]);

    if (!show) return null;

    const isLast = current === SLIDES.length - 1;

    return (
        <div style={S.overlay}>
            <div style={S.card}>
                <button onClick={handleDismiss} disabled={dismissing} aria-label="Cerrar" style={S.closeBtn}>
                    <X size={20} />
                </button>

                <div style={S.stage}>
                    {SLIDES.map((slide, i) => (
                        <div
                            key={slide.id}
                            style={{
                                ...S.slide,
                                opacity: i === current ? 1 : 0,
                                transform: i === current ? 'translateY(0)' : 'translateY(10px)',
                                pointerEvents: i === current ? 'auto' : 'none',
                            }}
                        >
                            {slide.content}
                        </div>
                    ))}
                </div>

                <div style={S.footer}>
                    <div style={S.dots}>
                        {SLIDES.map((slide, i) => (
                            <button
                                key={slide.id}
                                onClick={() => setCurrent(i)}
                                aria-label={`Ir a la filmina ${i + 1}`}
                                style={{ ...S.dot, ...(i === current ? S.dotActive : {}) }}
                            />
                        ))}
                    </div>

                    <div style={S.navButtons}>
                        {current > 0 && (
                            <button onClick={goPrev} style={S.secondaryBtn}>
                                <ArrowLeft size={14} /> Atrás
                            </button>
                        )}
                        <button onClick={goNext} disabled={dismissing} style={S.primaryBtn}>
                            {isLast ? '¡Vamos!' : 'Siguiente'}
                            {!isLast && <ArrowRight size={14} />}
                        </button>
                    </div>
                </div>
            </div>

            <style dangerouslySetInnerHTML={{ __html: `
                @import url('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@600;800&family=Instrument+Sans:wght@400;500;600&family=DM+Mono:wght@400;500&display=swap');
            `}} />
        </div>
    );
}
