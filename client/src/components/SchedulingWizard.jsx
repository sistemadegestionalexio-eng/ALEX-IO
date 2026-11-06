import React, { useState } from 'react';
import { X, ArrowRight, ArrowLeft, CalendarCheck, BookOpen, Users, PartyPopper, Loader2, Users2 } from 'lucide-react';
import apiClient from '../api/apiClient';

// 6 nov 2026 (roadmap Enterprise de citas -- "proponeme una visual más
// fácil de configurar que evite fricciones"): hoy configurar agendamiento
// por primera vez significa entrar a 3 pestañas distintas (Servicios,
// Recursos/Especialistas, Configuración) sin que nada te diga por dónde
// empezar. Este wizard junta lo mínimo para tener la agenda funcionando
// en 2 pasos + 1 de cierre -- el resto (más servicios, más profesionales,
// horarios día por día, días libres) sigue viviendo en sus pestañas de
// siempre, pensadas para ajuste fino, no para el arranque en frío.

const STEPS = [
    { id: 'service', label: 'Servicio', icon: BookOpen },
    { id: 'provider', label: 'Profesional', icon: Users },
    { id: 'done', label: 'Listo', icon: PartyPopper }
];

const EMPTY_SERVICE = { name: '', duration_minutes: 30, price: '', buffer_minutes: 0, any_available_provider: false };
const EMPTY_PROVIDER = { name: '', email: '', phone: '' };
const EMPTY_HOURS = { weekdayStart: '09:00', weekdayEnd: '18:00', includeSaturday: false, satStart: '09:00', satEnd: '14:00' };

function buildWorkingHours(h) {
    const weekday = [`${h.weekdayStart}-${h.weekdayEnd}`];
    return {
        monday: weekday, tuesday: weekday, wednesday: weekday, thursday: weekday, friday: weekday,
        saturday: h.includeSaturday ? [`${h.satStart}-${h.satEnd}`] : [],
        sunday: []
    };
}

export default function SchedulingWizard({ onClose, onFinish }) {
    const [stepIndex, setStepIndex] = useState(0);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const [service, setService] = useState(EMPTY_SERVICE);
    const [provider, setProvider] = useState(EMPTY_PROVIDER);
    const [hours, setHours] = useState(EMPTY_HOURS);
    const [createdService, setCreatedService] = useState(null);
    const [createdProvider, setCreatedProvider] = useState(null);

    const step = STEPS[stepIndex];

    const goNextFromService = async (e) => {
        e.preventDefault();
        setError('');
        setSaving(true);
        try {
            const { data } = await apiClient.post('/api/saas/appointments/services', {
                name: service.name,
                duration_minutes: service.duration_minutes,
                price: service.price === '' ? 0 : parseFloat(service.price),
                color: '#F97316',
                description: '',
                buffer_minutes: service.buffer_minutes || 0,
                any_available_provider: service.any_available_provider
            });
            setCreatedService(data.service);
            setStepIndex(1);
        } catch (err) {
            setError('No se pudo guardar el servicio: ' + (err.response?.data?.error || err.message));
        } finally {
            setSaving(false);
        }
    };

    const goNextFromProvider = async (e) => {
        e.preventDefault();
        setError('');
        setSaving(true);
        try {
            const { data } = await apiClient.post('/api/saas/appointments/providers', {
                name: provider.name,
                email: provider.email,
                phone: provider.phone,
                working_hours: buildWorkingHours(hours),
                schedule_exceptions: []
            });
            setCreatedProvider(data.provider);
            setStepIndex(2);
        } catch (err) {
            setError('No se pudo guardar el profesional: ' + (err.response?.data?.error || err.message));
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[100] bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-200">
            <div className="bg-white rounded-3xl shadow-2xl w-full max-w-lg overflow-hidden animate-in slide-in-from-bottom-4 duration-300">
                {/* Header con progreso */}
                <div className="bg-[#0F172A] px-6 py-5 relative">
                    <button onClick={onClose} aria-label="Cerrar asistente" className="absolute top-4 right-4 text-slate-400 hover:text-white transition-colors">
                        <X size={18} />
                    </button>
                    <h3 className="text-white font-bold text-lg flex items-center gap-2">
                        <CalendarCheck className="text-[#F97316]" size={20} /> Configurar agenda
                    </h3>
                    <div className="flex items-center gap-2 mt-4">
                        {STEPS.map((s, i) => {
                            const Icon = s.icon;
                            const isActive = i === stepIndex;
                            const isDone = i < stepIndex;
                            return (
                                <React.Fragment key={s.id}>
                                    <div className={`flex items-center gap-1.5 text-xs font-semibold ${isActive ? 'text-white' : isDone ? 'text-[#F97316]' : 'text-slate-500'}`}>
                                        <div className={`w-6 h-6 rounded-full flex items-center justify-center border-2 ${isActive ? 'border-[#F97316] bg-[#F97316]' : isDone ? 'border-[#F97316]' : 'border-slate-600'}`}>
                                            <Icon size={12} className={isActive ? 'text-white' : isDone ? 'text-[#F97316]' : 'text-slate-500'} />
                                        </div>
                                        <span className="hidden sm:inline">{s.label}</span>
                                    </div>
                                    {i < STEPS.length - 1 && <div className={`flex-1 h-0.5 ${i < stepIndex ? 'bg-[#F97316]' : 'bg-slate-700'}`} />}
                                </React.Fragment>
                            );
                        })}
                    </div>
                </div>

                <div className="p-6">
                    {error && (
                        <div className="mb-4 px-4 py-2.5 bg-rose-50 border border-rose-200 text-rose-600 rounded-xl text-xs">{error}</div>
                    )}

                    {/* PASO 1: SERVICIO */}
                    {step.id === 'service' && (
                        <form onSubmit={goNextFromService} className="space-y-4">
                            <p className="text-sm text-slate-500">Empecemos con lo que tus clientes van a poder agendar. Podés agregar más servicios después.</p>
                            <div>
                                <label className="text-xs font-semibold text-slate-500 block mb-1.5">Nombre del servicio</label>
                                <input
                                    type="text" required autoFocus
                                    value={service.name}
                                    onChange={e => setService({ ...service, name: e.target.value })}
                                    placeholder="Ej: Consulta General"
                                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                                />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-xs font-semibold text-slate-500 block mb-1.5">Duración (min)</label>
                                    <input
                                        type="number" required min="5"
                                        value={service.duration_minutes}
                                        onChange={e => setService({ ...service, duration_minutes: parseInt(e.target.value) || 30 })}
                                        className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                                    />
                                </div>
                                <div>
                                    <label className="text-xs font-semibold text-slate-500 block mb-1.5">Precio (opcional)</label>
                                    <input
                                        type="number" step="0.01" min="0"
                                        value={service.price}
                                        onChange={e => setService({ ...service, price: e.target.value })}
                                        placeholder="0.00"
                                        className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                                    />
                                </div>
                            </div>
                            <label className="flex items-center gap-2.5 cursor-pointer bg-slate-50 px-4 py-3 rounded-xl border border-slate-200">
                                <input
                                    type="checkbox"
                                    checked={service.any_available_provider}
                                    onChange={e => setService({ ...service, any_available_provider: e.target.checked })}
                                    className="w-4 h-4 rounded border-slate-300 text-[#F97316] focus:ring-[#F97316]"
                                />
                                <span className="text-xs text-slate-600 flex items-center gap-1.5">
                                    <Users2 size={13} className="text-slate-400" /> Cualquier profesional puede atenderlo (el cliente no elige, se asigna automático)
                                </span>
                            </label>
                            <button type="submit" disabled={saving} className="w-full px-5 py-3 bg-[#F97316] hover:bg-orange-600 disabled:opacity-60 text-white rounded-xl font-semibold transition-colors flex items-center justify-center gap-2">
                                {saving ? <Loader2 size={16} className="animate-spin" /> : <>Siguiente <ArrowRight size={16} /></>}
                            </button>
                        </form>
                    )}

                    {/* PASO 2: PROFESIONAL */}
                    {step.id === 'provider' && (
                        <form onSubmit={goNextFromProvider} className="space-y-4">
                            <p className="text-sm text-slate-500">Ahora quién lo atiende. Horario rápido para arrancar -- después podés afinarlo día por día en la pestaña Recursos/Especialistas.</p>
                            <div>
                                <label className="text-xs font-semibold text-slate-500 block mb-1.5">Nombre completo</label>
                                <input
                                    type="text" required autoFocus
                                    value={provider.name}
                                    onChange={e => setProvider({ ...provider, name: e.target.value })}
                                    placeholder="Ej: Dra. Ana Gómez"
                                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                                />
                            </div>
                            <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-3">
                                <div className="flex items-center justify-between">
                                    <span className="text-xs font-semibold text-slate-600">Lunes a Viernes</span>
                                    <div className="flex items-center gap-2">
                                        <input type="time" value={hours.weekdayStart} onChange={e => setHours({ ...hours, weekdayStart: e.target.value })} className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs text-[#0F172A]" />
                                        <span className="text-xs text-slate-400">a</span>
                                        <input type="time" value={hours.weekdayEnd} onChange={e => setHours({ ...hours, weekdayEnd: e.target.value })} className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs text-[#0F172A]" />
                                    </div>
                                </div>
                                <div className="flex items-center justify-between">
                                    <label className="flex items-center gap-2 cursor-pointer">
                                        <input type="checkbox" checked={hours.includeSaturday} onChange={e => setHours({ ...hours, includeSaturday: e.target.checked })} className="w-4 h-4 rounded border-slate-300 text-[#F97316]" />
                                        <span className="text-xs font-semibold text-slate-600">También Sábado</span>
                                    </label>
                                    {hours.includeSaturday && (
                                        <div className="flex items-center gap-2">
                                            <input type="time" value={hours.satStart} onChange={e => setHours({ ...hours, satStart: e.target.value })} className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs text-[#0F172A]" />
                                            <span className="text-xs text-slate-400">a</span>
                                            <input type="time" value={hours.satEnd} onChange={e => setHours({ ...hours, satEnd: e.target.value })} className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs text-[#0F172A]" />
                                        </div>
                                    )}
                                </div>
                                <p className="text-[11px] text-slate-400">Domingo libre por defecto -- se puede cambiar después.</p>
                            </div>
                            <div className="flex gap-2">
                                <button type="button" onClick={() => setStepIndex(0)} className="px-4 py-3 bg-slate-100 text-slate-600 rounded-xl font-semibold text-sm flex items-center gap-1.5"><ArrowLeft size={16} /> Atrás</button>
                                <button type="submit" disabled={saving} className="flex-1 px-5 py-3 bg-[#F97316] hover:bg-orange-600 disabled:opacity-60 text-white rounded-xl font-semibold transition-colors flex items-center justify-center gap-2">
                                    {saving ? <Loader2 size={16} className="animate-spin" /> : <>Siguiente <ArrowRight size={16} /></>}
                                </button>
                            </div>
                        </form>
                    )}

                    {/* PASO 3: LISTO */}
                    {step.id === 'done' && (
                        <div className="text-center space-y-5 py-4">
                            <div className="w-16 h-16 rounded-full bg-orange-50 flex items-center justify-center mx-auto">
                                <PartyPopper className="text-[#F97316]" size={28} />
                            </div>
                            <div>
                                <h4 className="text-lg font-bold text-[#0F172A]">Tu agenda ya está activa</h4>
                                <p className="text-sm text-slate-500 mt-1">
                                    Alex ya puede ofrecer <strong>{createdService?.name}</strong> con <strong>{createdProvider?.name}</strong> por WhatsApp.
                                </p>
                            </div>
                            <p className="text-xs text-slate-400">¿Más servicios, más profesionales o días libres? Se agregan después en sus pestañas -- esto era solo para arrancar.</p>
                            <button onClick={() => onFinish({ service: createdService, provider: createdProvider })} className="w-full px-5 py-3 bg-[#F97316] hover:bg-orange-600 text-white rounded-xl font-semibold transition-colors">
                                Ver mi agenda
                            </button>
                        </div>
                    )}
                </div>
            </div>
        </div>
    );
}
