import React, { useState, useEffect } from 'react';
import { Calendar, Clock, User, ArrowRight, ArrowLeft, Check, Code, Globe, Sparkles } from 'lucide-react';
import apiClient from '../api/apiClient';

export default function BookingWidget({ instanceId }) {
    // Booking Form Steps
    const [step, setStep] = useState(1);
    const [services, setServices] = useState([]);
    const [providers, setProviders] = useState([]);
    const [slots, setSlots] = useState([]);
    const [loading, setLoading] = useState(false);

    // Form inputs
    const [selectedService, setSelectedService] = useState(null);
    const [selectedProvider, setSelectedProvider] = useState(null);
    const [selectedDate, setSelectedDate] = useState('');
    const [selectedSlot, setSelectedSlot] = useState(null);
    const [customerInfo, setCustomerInfo] = useState({ name: '', phone: '', email: '', notes: '' });
    const [bookingSuccess, setBookingSuccess] = useState(null);

    useEffect(() => {
        if (step === 1) {
            fetchServices();
        }
    }, [step]);

    const fetchServices = async () => {
        setLoading(true);
        try {
            const { data } = await apiClient.get('/api/saas/appointments/services');
            setServices(data.services || []);
        } catch (err) {
            console.error(err.message);
        } finally {
            setLoading(false);
        }
    };

    const fetchProviders = async () => {
        setLoading(true);
        try {
            const { data } = await apiClient.get('/api/saas/appointments/providers');
            setProviders(data.providers || []);
            setStep(2);
        } catch (err) {
            console.error(err.message);
        } finally {
            setLoading(false);
        }
    };

    const fetchAvailability = async () => {
        if (!selectedDate) {
            alert('Por favor selecciona una fecha');
            return;
        }
        setLoading(true);
        try {
            const { data } = await apiClient.get(`/api/saas/appointments/availability?serviceId=${selectedService.id}&providerId=${selectedProvider.id}&date=${selectedDate}`);
            setSlots(data.slots || []);
            setStep(4);
        } catch (err) {
            alert('Error cargando disponibilidad: ' + err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleBooking = async (e) => {
        e.preventDefault();
        setLoading(true);
        try {
            const { data } = await apiClient.post('/api/saas/appointments', {
                service_id: selectedService.id,
                provider_id: selectedProvider.id,
                start_time: selectedSlot.start,
                duration_minutes: selectedService.duration_minutes,
                customer_name: customerInfo.name,
                customer_phone: customerInfo.phone,
                customer_email: customerInfo.email,
                notes: customerInfo.notes,
                instance_id: instanceId || 'web_widget'
            });
            setBookingSuccess(data.appointment);
            setStep(6);
        } catch (err) {
            alert('Error al reservar cita: ' + err.message);
        } finally {
            setLoading(false);
        }
    };

    const resetBooking = () => {
        setStep(1);
        setSelectedService(null);
        setSelectedProvider(null);
        setSelectedDate('');
        setSelectedSlot(null);
        setCustomerInfo({ name: '', phone: '', email: '', notes: '' });
        setBookingSuccess(null);
    };

    // Calculate minimum date for input (today)
    const todayStr = new Date().toISOString().split('T')[0];

    // Generate Iframe script code
    const API_URL = (import.meta.env.VITE_API_URL || window.location.origin);
    const iframeCode = `<iframe 
    src="${API_URL}/widget/booking?instance=${instanceId || 'default'}" 
    width="100%" 
    height="650px" 
    style="border: none; border-radius: 16px; background: #0b1329;"
></iframe>`;

    return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
            {/* Widget Embed Code */}
            <div className="space-y-6 bg-slate-900/40 border border-white/5 p-8 rounded-3xl backdrop-blur-sm flex flex-col justify-between">
                <div>
                    <h3 className="text-xl font-bold text-white flex items-center gap-2">
                        <Code className="text-blue-500" />
                        Código de Inserción
                    </h3>
                    <p className="text-slate-400 text-sm mt-1">Incrusta este widget de agendamiento en el sitio web de tu cliente (médico, restaurante, etc.) para reservas en línea sin chat.</p>

                    <div className="mt-6 space-y-3">
                        <label className="text-[10px] font-bold text-slate-500 uppercase tracking-widest block">Código Iframe HTML</label>
                        <div className="relative">
                            <pre className="bg-slate-950 p-4 rounded-xl text-xs text-blue-400 overflow-x-auto font-mono border border-white/5 select-all">
                                {iframeCode}
                            </pre>
                            <button
                                onClick={() => {
                                    navigator.clipboard.writeText(iframeCode);
                                    alert('Código copiado al portapapeles.');
                                }}
                                className="absolute right-3 top-3 px-2 py-1 bg-white/5 hover:bg-white/10 text-white rounded text-[10px] font-bold transition-all"
                            >
                                Copiar
                            </button>
                        </div>
                    </div>
                </div>

                <div className="mt-8 bg-blue-500/5 p-4 rounded-2xl border border-blue-500/10 flex gap-3 items-start">
                    <Sparkles className="text-blue-400 shrink-0 mt-0.5" size={16} />
                    <div className="text-xs text-slate-400 leading-relaxed">
                        <strong className="text-blue-300">Tip de agendamiento:</strong> El widget aplicará automáticamente el color temático configurado en tu marca blanca para dar una integración nativa en los sitios externos.
                    </div>
                </div>
            </div>

            {/* Interactive Widget Preview */}
            <div className="bg-slate-950 border border-white/10 rounded-3xl shadow-2xl overflow-hidden flex flex-col min-h-[550px]">
                <div className="bg-slate-900 px-6 py-4 border-b border-white/5 flex items-center gap-2">
                    <div className="w-3 h-3 rounded-full bg-red-500" />
                    <div className="w-3 h-3 rounded-full bg-yellow-500" />
                    <div className="w-3 h-3 rounded-full bg-green-500" />
                    <span className="text-xs text-slate-400 ml-2 font-mono flex items-center gap-1"><Globe size={12} /> booking-widget.alexio.online</span>
                </div>

                <div className="p-6 flex-1 flex flex-col justify-between">
                    {/* STEP 1: Select Service */}
                    {step === 1 && (
                        <div className="space-y-4">
                            <h4 className="text-lg font-bold text-white">Selecciona un Servicio</h4>
                            {loading ? (
                                <div className="text-center py-12 text-slate-500 animate-pulse">Cargando servicios...</div>
                            ) : (
                                <div className="space-y-2.5">
                                    {services.map(s => (
                                        <button
                                            key={s.id}
                                            onClick={() => { setSelectedService(s); fetchProviders(); }}
                                            className="w-full text-left p-4 bg-white/5 hover:bg-blue-600/10 rounded-2xl border border-white/5 hover:border-blue-500/30 transition-all flex justify-between items-center group"
                                        >
                                            <div>
                                                <span className="font-bold text-white text-sm block">{s.name}</span>
                                                <span className="text-xs text-slate-400">{s.duration_minutes} min · ${parseFloat(s.price).toFixed(2)}</span>
                                            </div>
                                            <ArrowRight size={16} className="text-slate-500 group-hover:text-blue-400 transition-transform group-hover:translate-x-1" />
                                        </button>
                                    ))}
                                    {services.length === 0 && (
                                        <div className="text-center py-12 text-slate-500 italic">No hay servicios creados para este tenant.</div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    {/* STEP 2: Select Provider */}
                    {step === 2 && (
                        <div className="space-y-4">
                            <div className="flex items-center gap-2 text-slate-400 text-xs">
                                <button onClick={() => setStep(1)} className="hover:text-white flex items-center gap-1"><ArrowLeft size={12} /> Atrás</button>
                                <span>/ {selectedService.name}</span>
                            </div>
                            <h4 className="text-lg font-bold text-white">Elige un Especialista</h4>
                            <div className="space-y-2.5">
                                {providers.map(p => (
                                    <button
                                        key={p.id}
                                        onClick={() => { setSelectedProvider(p); setStep(3); }}
                                        className="w-full text-left p-4 bg-white/5 hover:bg-blue-600/10 rounded-2xl border border-white/5 hover:border-blue-500/30 transition-all flex justify-between items-center group"
                                    >
                                        <div className="flex items-center gap-3">
                                            <div className="w-8 h-8 rounded-full bg-blue-500/10 text-blue-400 flex items-center justify-center font-bold text-xs">
                                                {p.name[0]}
                                            </div>
                                            <span className="font-bold text-white text-sm">{p.name}</span>
                                        </div>
                                        <ArrowRight size={16} className="text-slate-500 group-hover:text-blue-400 transition-transform group-hover:translate-x-1" />
                                    </button>
                                ))}
                                {providers.length === 0 && (
                                    <div className="text-center py-12 text-slate-500 italic">No hay especialistas registrados.</div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* STEP 3: Select Date */}
                    {step === 3 && (
                        <div className="space-y-4">
                            <div className="flex items-center gap-2 text-slate-400 text-xs">
                                <button onClick={() => setStep(2)} className="hover:text-white flex items-center gap-1"><ArrowLeft size={12} /> Atrás</button>
                                <span>/ {selectedService.name} / {selectedProvider.name}</span>
                            </div>
                            <h4 className="text-lg font-bold text-white">Selecciona la Fecha</h4>
                            <div className="space-y-4">
                                <input
                                    type="date"
                                    min={todayStr}
                                    value={selectedDate}
                                    onChange={e => setSelectedDate(e.target.value)}
                                    className="w-full px-4 py-3.5 bg-white/5 border border-white/10 rounded-2xl text-white text-sm focus:outline-none focus:border-blue-500"
                                />
                                <button
                                    onClick={fetchAvailability}
                                    disabled={loading || !selectedDate}
                                    className="w-full py-3 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white rounded-xl font-bold flex items-center justify-center gap-2 transition-colors"
                                >
                                    {loading ? 'Buscando...' : 'Ver Horarios'} <ArrowRight size={16} />
                                </button>
                            </div>
                        </div>
                    )}

                    {/* STEP 4: Select Time Slot */}
                    {step === 4 && (
                        <div className="space-y-4">
                            <div className="flex items-center gap-2 text-slate-400 text-xs">
                                <button onClick={() => setStep(3)} className="hover:text-white flex items-center gap-1"><ArrowLeft size={12} /> Atrás</button>
                                <span>/ {selectedService.name} / {selectedProvider.name}</span>
                            </div>
                            <h4 className="text-lg font-bold text-white">Elige la Hora del Turno</h4>
                            <div className="grid grid-cols-3 gap-2 overflow-y-auto max-h-[220px] pr-2">
                                {slots.map((s, idx) => {
                                    const timeStr = new Date(s.start).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
                                    return (
                                        <button
                                            key={idx}
                                            onClick={() => { setSelectedSlot(s); setStep(5); }}
                                            className="px-3 py-2 bg-white/5 hover:bg-blue-600 text-white hover:text-white text-xs font-bold rounded-xl border border-white/5 transition-colors"
                                        >
                                            {timeStr}
                                        </button>
                                    );
                                })}
                            </div>
                            {slots.length === 0 && (
                                <div className="text-center py-8 text-slate-500 italic">No hay horarios disponibles para este día. Intenta con otra fecha.</div>
                            )}
                        </div>
                    )}

                    {/* STEP 5: Customer Details Form */}
                    {step === 5 && (
                        <form onSubmit={handleBooking} className="space-y-4">
                            <div className="flex items-center gap-2 text-slate-400 text-xs">
                                <button type="button" onClick={() => setStep(4)} className="hover:text-white flex items-center gap-1"><ArrowLeft size={12} /> Atrás</button>
                                <span>/ {selectedService.name} / {new Date(selectedSlot.start).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}</span>
                            </div>
                            <h4 className="text-lg font-bold text-white">Completa tus Datos</h4>
                            <div className="space-y-3">
                                <input
                                    type="text"
                                    required
                                    placeholder="Nombre Completo"
                                    value={customerInfo.name}
                                    onChange={e => setCustomerInfo({ ...customerInfo, name: e.target.value })}
                                    className="w-full px-4 py-2.5 bg-white/5 border border-white/5 rounded-xl text-white text-sm focus:outline-none focus:border-blue-500"
                                />
                                <input
                                    type="tel"
                                    required
                                    placeholder="WhatsApp / Teléfono"
                                    value={customerInfo.phone}
                                    onChange={e => setCustomerInfo({ ...customerInfo, phone: e.target.value })}
                                    className="w-full px-4 py-2.5 bg-white/5 border border-white/5 rounded-xl text-white text-sm focus:outline-none focus:border-blue-500"
                                />
                                <input
                                    type="email"
                                    placeholder="Email (Opcional)"
                                    value={customerInfo.email}
                                    onChange={e => setCustomerInfo({ ...customerInfo, email: e.target.value })}
                                    className="w-full px-4 py-2.5 bg-white/5 border border-white/5 rounded-xl text-white text-sm focus:outline-none focus:border-blue-500"
                                />
                                <textarea
                                    placeholder="Anotación / Motivo (Opcional)"
                                    rows="2"
                                    value={customerInfo.notes}
                                    onChange={e => setCustomerInfo({ ...customerInfo, notes: e.target.value })}
                                    className="w-full px-4 py-2.5 bg-white/5 border border-white/5 rounded-xl text-white text-sm focus:outline-none focus:border-blue-500"
                                />
                            </div>
                            <button
                                type="submit"
                                disabled={loading}
                                className="w-full py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold transition-colors"
                            >
                                {loading ? 'Reservando...' : 'Confirmar Reserva'}
                            </button>
                        </form>
                    )}

                    {/* STEP 6: Success */}
                    {step === 6 && bookingSuccess && (
                        <div className="text-center py-8 space-y-6 flex-1 flex flex-col justify-center items-center">
                            <div className="w-16 h-16 rounded-full bg-emerald-500/10 text-emerald-400 flex items-center justify-center border border-emerald-500/20">
                                <Check size={32} />
                            </div>
                            <div>
                                <h4 className="text-xl font-bold text-white">¡Reserva Completada!</h4>
                                <p className="text-xs text-slate-400 mt-2">Cita agendada para el {new Date(bookingSuccess.start_time).toLocaleDateString()} a las {new Date(bookingSuccess.start_time).toLocaleTimeString([], {hour:'2-digit', minute:'2-digit'})}.</p>
                            </div>
                            <button
                                onClick={resetBooking}
                                className="px-6 py-2.5 bg-white/5 hover:bg-white/10 text-white border border-white/10 rounded-xl text-sm transition-all font-bold"
                            >
                                Agendar Otra Cita
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
