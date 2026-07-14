import { X, Check, Crown, Star, Zap, CreditCard, Bitcoin, Loader2, Globe } from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { useState, useEffect } from 'react';
import { fetchWithApiFallback } from '../api';

const PricingModal = ({ isOpen, onClose }) => {
    const [loading, setLoading] = useState(false);
    const [email, setEmail] = useState('');
    const [status, setStatus] = useState('');
    
    // Multi-Region Support (DeepSeek Matrix)
    const [countryCode, setCountryCode] = useState('US');
    const [isLatam, setIsLatam] = useState(false);
    const [regionLoading, setRegionLoading] = useState(true);

    useEffect(() => {
        if (!isOpen) return;
        const fetchLocation = async () => {
            try {
                const res = await fetch('https://ipapi.co/json/');
                const data = await res.json();
                const code = data.country_code || 'US';
                setCountryCode(code);
                
                // 🟢 Full LATAM support
                if (['AR', 'MX', 'CL', 'PE', 'BR', 'UY', 'EC', 'CR', 'CO'].includes(code)) {
                    setIsLatam(true);
                } else {
                    setIsLatam(false);
                }
            } catch (error) {
                console.warn('Could not detect country, defaulting to US pricing');
                setIsLatam(false);
            } finally {
                setRegionLoading(false);
            }
        };
        fetchLocation();
    }, [isOpen]);

    if (!isOpen) return null;

    const handlePayment = async (planId, method) => {
        if (!email) {
            alert("Por favor ingresa tu email para continuar.");
            return;
        }

        setLoading(true);
        setStatus(`Conectando con ${method}...`);

        try {
            const endpoint = method === 'astropay'
                ? '/api/payments/astropay/checkout'
                : '/api/payments/crypto/invoice';

            const { response, data } = await fetchWithApiFallback(endpoint, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    email,
                    plan: planId,
                    country: countryCode,
                    amount: isLatam ? 49 : 34, // Dynamic amount based on region
                    currency: 'USD'
                })
            });

            if (method === 'astropay' && data.url) {
                window.location.href = data.url;
            } else if (method === 'crypto') {
                alert(`Factura Crypto Generada ID: ${data.id}. Por favor sigue las instrucciones enviadas a ${email}`);
            } else {
                throw new Error("Respuesta de pago inválida.");
            }
        } catch (e) {
            console.error("Payment error:", e);
            alert(`Error al procesar pago: ${e.message}`);
        } finally {
            setLoading(false);
            setStatus('');
        }
    };

    return (
        <AnimatePresence>
            <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
                <motion.div
                    initial={{ opacity: 0, scale: 0.95, y: 20 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.95, y: 20 }}
                    className="bg-slate-900 border border-slate-700 rounded-2xl w-full max-w-4xl overflow-hidden shadow-2xl relative"
                >
                    {/* Close Button */}
                    <button
                        onClick={onClose}
                        aria-label="Cerrar"
                        className="absolute top-4 right-4 p-2 text-slate-400 hover:text-white bg-slate-800/50 hover:bg-slate-800 rounded-full transition-colors z-10"
                    >
                        <X className="w-5 h-5" />
                    </button>

                    <div className="p-8 text-center border-b border-slate-800 bg-gradient-to-b from-indigo-900/20 to-slate-900 relative">
                        {/* Region Indicator */}
                        <div className="absolute top-6 left-6 flex items-center gap-2 text-xs font-bold px-3 py-1.5 rounded-full bg-slate-800 border border-slate-700 text-slate-300">
                            {regionLoading ? (
                                <Loader2 size={12} className="animate-spin" />
                            ) : (
                                <Globe size={12} className={isLatam ? 'text-emerald-400' : 'text-amber-400'} />
                            )}
                            {regionLoading ? 'Detectando región...' : `Región Detectada: ${countryCode}`}
                        </div>

                        <div className="inline-flex items-center justify-center w-16 h-16 bg-gradient-to-br from-indigo-500 to-purple-600 rounded-2xl mb-4 shadow-lg shadow-indigo-500/20 mt-4">
                            <Crown className="w-8 h-8 text-white" />
                        </div>
                        <h2 className="text-3xl font-bold text-white mb-2">Desbloquea tu Potencial</h2>
                        <p className="text-slate-400 text-sm max-w-md mx-auto mb-6">
                            {isLatam 
                                ? "Accede al paquete completo de ALEX IO optimizado para Latinoamérica. Sin restricciones de formato."
                                : "Planes adaptados a tu región. Aprovecha el descuento automático aplicado."}
                        </p>

                        <div className="max-w-xs mx-auto">
                            <input
                                type="email"
                                placeholder="Tu email para la facturación"
                                value={email}
                                onChange={(e) => setEmail(e.target.value)}
                                className="w-full bg-slate-800 border border-slate-700 rounded-xl px-4 py-2 text-sm text-white focus:outline-none focus:ring-2 focus:ring-indigo-500 transition-all text-center"
                            />
                        </div>
                    </div>

                    <div className="grid md:grid-cols-2 gap-0">
                        {/* Basic/Free Plan */}
                        <div className="p-6 md:p-8 md:border-r border-slate-800 bg-slate-900/50">
                            <h3 className="text-xl font-bold text-white mb-2">Plan Starter</h3>
                            <p className="text-3xl font-bold text-white mb-6">$0 <span className="text-sm font-normal text-slate-500">/mes</span></p>

                            <ul className="space-y-4 mb-8">
                                <li className="flex items-center gap-3 text-slate-300">
                                    <Check className="w-5 h-5 text-emerald-500 shrink-0" />
                                    <span>Respuestas por Texto Básicas</span>
                                </li>
                                <li className="flex items-center gap-3 text-slate-300">
                                    <Check className="w-5 h-5 text-emerald-500 shrink-0" />
                                    <span>50 Mensajes / mes</span>
                                </li>
                                <li className="flex items-center gap-3 text-slate-300">
                                    <Check className="w-5 h-5 text-emerald-500 shrink-0" />
                                    <span>Soporte por Comunidad</span>
                                </li>
                            </ul>

                            <button
                                onClick={onClose}
                                className="w-full py-3 rounded-xl border border-slate-700 text-white font-medium hover:bg-slate-800 transition-colors mt-auto"
                            >
                                Continuar Gratis
                            </button>
                        </div>

                        {/* Pro/Premium Plan */}
                        <div className="p-6 md:p-8 bg-slate-800/30 relative overflow-hidden flex flex-col">
                            {/* Popular Badge */}
                            <div className="absolute top-0 right-0 bg-gradient-to-bl from-indigo-500 to-purple-600 text-white text-xs font-bold px-3 py-1 rounded-bl-xl">
                                {isLatam ? 'LATAM PREMIUM' : 'BASIC TIER'}
                            </div>

                            <h3 className="text-xl font-bold text-white mb-2 flex items-center gap-2">
                                {isLatam ? 'LATAM Business Pro' : 'Business Basic (Text-Only)'}
                                <Star className="w-4 h-4 text-yellow-400 fill-yellow-400" />
                            </h3>
                            <div className="flex items-end gap-2 mb-2">
                                <p className="text-4xl font-black text-white">${isLatam ? '49' : '34'}</p>
                                <span className="text-sm font-normal text-slate-500 mb-1">/mes USD</span>
                            </div>
                            
                            {!isLatam && (
                                <div className="bg-indigo-900/40 border border-indigo-500/30 rounded-lg p-2 mb-4">
                                    <p className="text-[11px] text-indigo-300">
                                        ✨ Precio reducido (-30%) aplicado automáticamente para tu región.
                                    </p>
                                </div>
                            )}

                            <ul className="space-y-4 mb-8 flex-1">
                                <li className="flex items-center gap-3 text-white">
                                    <div className="p-1 bg-indigo-500/20 rounded-full shrink-0">
                                        <Check className="w-4 h-4 text-indigo-400" />
                                    </div>
                                    <span>Respuestas IA Ilimitadas</span>
                                </li>
                                {isLatam && (
                                    <li className="flex items-center gap-3 text-white">
                                        <div className="p-1 bg-indigo-500/20 rounded-full shrink-0">
                                            <Check className="w-4 h-4 text-indigo-400" />
                                        </div>
                                        <span>Multimedia Full (Imágenes, Voz, Stickers)</span>
                                    </li>
                                )}
                                <li className="flex items-center gap-3 text-white">
                                    <div className="p-1 bg-indigo-500/20 rounded-full shrink-0">
                                        <Check className="w-4 h-4 text-indigo-400" />
                                    </div>
                                    <span>Integración CRM Avanzada</span>
                                </li>
                                <li className="flex items-center gap-3 text-white">
                                    <div className="p-1 bg-indigo-500/20 rounded-full shrink-0">
                                        <Check className="w-4 h-4 text-indigo-400" />
                                    </div>
                                    <span>Soporte Prioritario en {isLatam ? 'Español' : 'Inglés/Español'}</span>
                                </li>
                            </ul>

                            <div className="space-y-3 mt-auto">
                                <button
                                    disabled={loading || regionLoading}
                                    className="w-full py-3 rounded-xl bg-gradient-to-r from-indigo-600 to-purple-600 text-white font-bold hover:shadow-lg hover:shadow-indigo-500/25 transition-all transform hover:-translate-y-0.5 active:translate-y-0 disabled:opacity-50 flex items-center justify-center gap-2"
                                    onClick={() => handlePayment(isLatam ? 'LATAM_PREMIUM' : 'BASIC', 'astropay')}
                                >
                                    {loading ? <Loader2 className="animate-spin" size={20} /> : <CreditCard size={20} />}
                                    Pagar {isLatam ? '$49' : '$34'} USD con Tarjeta
                                </button>

                                <button
                                    disabled={loading || regionLoading}
                                    className="w-full py-3 rounded-xl border border-slate-700 text-slate-300 font-bold hover:bg-slate-800 transition-all flex items-center justify-center gap-2 disabled:opacity-50"
                                    onClick={() => handlePayment(isLatam ? 'LATAM_PREMIUM' : 'BASIC', 'crypto')}
                                >
                                    <Bitcoin size={20} className="text-orange-500" />
                                    Pagar con Crypto
                                </button>
                            </div>

                            {status && <p className="text-[10px] text-center text-indigo-400 mt-2 animate-pulse">{status}</p>}
                        </div>
                    </div>
                </motion.div>
            </div>
        </AnimatePresence>
    );
};

export default PricingModal;
