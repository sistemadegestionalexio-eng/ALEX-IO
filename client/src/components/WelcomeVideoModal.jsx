import React, { useState, useEffect } from 'react';
import { X, PlayCircle } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

// Video de bienvenida post-login (18 julio 2026): se muestra una sola
// vez, la primera vez que el tenant entra al dashboard real, explicando
// cómo conectar WhatsApp vía Baileys. El video en sí lo sube el dueño --
// VITE_ONBOARDING_VIDEO_URL apunta a donde lo hosteó (Supabase Storage,
// YouTube, Vimeo, lo que sea). Sin esa variable, se muestra un aviso en
// vez de un <video> roto.
export default function WelcomeVideoModal() {
    const [show, setShow] = useState(false);
    const [dismissing, setDismissing] = useState(false);
    const videoUrl = import.meta.env.VITE_ONBOARDING_VIDEO_URL || '';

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
                // Fallo silencioso -- no bloquear el dashboard por esto.
                console.warn('[Onboarding] No se pudo chequear el estado del video:', e.message);
            }
        })();
        return () => { cancelled = true; };
    }, []);

    const handleDismiss = async () => {
        setDismissing(true);
        try {
            await fetchJsonWithApiFallback('/api/saas/onboarding/video-seen', {
                method: 'POST',
                headers: getAuthHeaders()
            });
        } catch (e) {
            console.warn('[Onboarding] No se pudo guardar que ya viste el video:', e.message);
        } finally {
            setShow(false);
        }
    };

    if (!show) return null;

    return (
        <div className="fixed inset-0 z-[100] flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,0.75)' }}>
            <div className="glass-card w-full max-w-2xl p-6 relative">
                <button
                    onClick={handleDismiss}
                    disabled={dismissing}
                    aria-label="Cerrar"
                    className="absolute top-4 right-4 text-white/40 hover:text-white/80 transition-colors"
                >
                    <X size={22} />
                </button>

                <h2 className="text-2xl font-bold text-white mb-2 flex items-center gap-2">
                    <PlayCircle size={26} className="text-cyan-400" />
                    ¡Bienvenido a ALEX IO!
                </h2>
                <p className="text-white/50 text-sm mb-5">
                    Antes de arrancar, mirá este video corto de cómo conectar tu WhatsApp (Baileys) escaneando el código QR.
                </p>

                {videoUrl ? (
                    <video controls className="w-full rounded-xl" src={videoUrl} />
                ) : (
                    <div className="w-full rounded-xl border border-white/10 bg-white/5 py-16 text-center text-white/40 text-sm">
                        El video todavía no está cargado. Volvé a intentarlo en unos días.
                    </div>
                )}

                <button
                    onClick={handleDismiss}
                    disabled={dismissing}
                    className="w-full glass-btn py-3 mt-5 disabled:opacity-50"
                >
                    Ya lo vi, ¡vamos!
                </button>
            </div>
        </div>
    );
}
