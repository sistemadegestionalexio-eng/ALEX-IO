import React, { useState, useEffect } from 'react';
import { Calendar, Clock, BookOpen, Settings, Code, CheckCircle, XCircle, Search, RefreshCw, Users } from 'lucide-react';
import apiClient from '../api/apiClient';
import ServicesTab from './ServicesTab';
import ProvidersTab from './ProvidersTab';
import BookingWidget from './BookingWidget';

export default function AppointmentsTab({ instanceId }) {
    const [activeSubTab, setActiveSubTab] = useState('appointments');
    const [appointments, setAppointments] = useState([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [settingsForm, setSettingsForm] = useState({ timezone: 'America/Mexico_City', reminder_minutes_before: '1440, 60', cancellation_policy: '', default_currency: 'USD' });
    const [settingsSaved, setSettingsSaved] = useState(false);

    useEffect(() => {
        if (activeSubTab === 'appointments') {
            fetchAppointments();
        } else if (activeSubTab === 'settings') {
            fetchSettings();
        }
    }, [activeSubTab]);

    const fetchAppointments = async () => {
        setLoading(true);
        try {
            const { data } = await apiClient.get('/api/saas/appointments');
            setAppointments(data.appointments || []);
        } catch (err) {
            console.error('Failed to fetch appointments:', err.message);
        } finally {
            setLoading(false);
        }
    };

    const fetchSettings = async () => {
        try {
            const { data } = await apiClient.get('/api/saas/appointments/settings');
            if (data.settings) {
                setSettingsForm({
                    timezone: data.settings.timezone || 'America/Mexico_City',
                    reminder_minutes_before: Array.isArray(data.settings.reminder_minutes_before)
                        ? data.settings.reminder_minutes_before.join(', ')
                        : '1440, 60',
                    cancellation_policy: data.settings.cancellation_policy || '',
                    default_currency: data.settings.default_currency || 'USD'
                });
            }
        } catch (err) {
            console.error('Failed to fetch settings:', err.message);
        }
    };

    const handleConfirm = async (id) => {
        try {
            await apiClient.put(`/api/saas/appointments/${id}/confirm`);
            fetchAppointments();
        } catch (err) {
            alert('Error al confirmar cita: ' + err.message);
        }
    };

    const handleCancel = async (id) => {
        if (!window.confirm('¿Estás seguro de cancelar esta cita? Los recordatorios pendientes se eliminarán.')) return;
        try {
            await apiClient.put(`/api/saas/appointments/${id}/cancel`);
            fetchAppointments();
        } catch (err) {
            alert('Error al cancelar cita: ' + err.message);
        }
    };

    const handleSaveSettings = async (e) => {
        e.preventDefault();
        try {
            const minutes = settingsForm.reminder_minutes_before
                .split(',')
                .map(s => parseInt(s.trim()))
                .filter(n => !isNaN(n));

            await apiClient.post('/api/saas/appointments/settings', {
                timezone: settingsForm.timezone,
                reminder_minutes_before: minutes,
                cancellation_policy: settingsForm.cancellation_policy,
                default_currency: settingsForm.default_currency
            });
            setSettingsSaved(true);
            setTimeout(() => setSettingsSaved(false), 3000);
        } catch (err) {
            alert('Error al guardar configuración: ' + err.message);
        }
    };

    const filteredAppointments = appointments.filter(apt => 
        apt.customer_name.toLowerCase().includes(search.toLowerCase()) ||
        apt.customer_phone.includes(search) ||
        (apt.services?.name && apt.services.name.toLowerCase().includes(search.toLowerCase())) ||
        (apt.providers?.name && apt.providers.name.toLowerCase().includes(search.toLowerCase()))
    );

    const subTabs = [
        { id: 'appointments', label: 'Citas Reservadas', icon: Calendar },
        { id: 'services',     label: 'Servicios',        icon: BookOpen },
        { id: 'providers',    label: 'Recursos / Especialistas',    icon: Users },
        { id: 'widget',       label: 'Widget de Web',    icon: Code },
        { id: 'settings',     label: 'Configuración',    icon: Settings }
    ];

    return (
        <div className="p-6 space-y-8 animate-in fade-in duration-500">
            {/* Header */}
            <div className="flex justify-between items-end">
                <div>
                    <h2 className="text-3xl font-black bg-gradient-to-r from-blue-400 to-indigo-400 bg-clip-text text-transparent uppercase tracking-tight">
                        Agenda & Reservas
                    </h2>
                    <p className="text-slate-400 mt-1">Monitorea tus citas reservadas, personaliza los recordatorios y administra servicios.</p>
                </div>
            </div>

            {/* Sub Tabs Navigation */}
            <div className="flex flex-wrap gap-2 border-b border-white/5 pb-2">
                {subTabs.map(t => {
                    const Icon = t.icon;
                    const isActive = activeSubTab === t.id;
                    return (
                        <button
                            key={t.id}
                            onClick={() => setActiveSubTab(t.id)}
                            className={`px-4 py-2.5 rounded-xl text-xs font-bold flex items-center gap-2 border transition-all ${
                                isActive 
                                    ? 'bg-blue-600 border-blue-500 text-white shadow-lg shadow-blue-500/10' 
                                    : 'bg-white/5 border-white/5 text-slate-400 hover:text-white hover:bg-white/10'
                            }`}
                        >
                            <Icon size={14} />
                            {t.label}
                        </button>
                    );
                })}
            </div>

            {/* SUB TAB CONTENTS */}
            <div className="space-y-6">
                
                {/* 1. APPOINTMENTS CALENDAR LIST */}
                {activeSubTab === 'appointments' && (
                    <div className="space-y-4">
                        <div className="flex flex-col sm:flex-row justify-between gap-4 bg-slate-900/40 p-5 rounded-2xl border border-white/5">
                            <div className="relative flex-1">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" size={16} />
                                <input
                                    type="text"
                                    placeholder="Buscar por cliente, recurso o servicio..."
                                    value={search}
                                    onChange={e => setSearch(e.target.value)}
                                    className="w-full bg-slate-950 border border-white/5 rounded-xl pl-10 pr-4 py-2.5 text-xs text-white placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                                />
                            </div>
                            <button
                                onClick={fetchAppointments}
                                className="px-4 py-2.5 bg-white/5 border border-white/5 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 flex items-center gap-2 text-xs font-bold transition-all shrink-0 self-start sm:self-auto"
                            >
                                <RefreshCw size={14} /> Refrescar Citas
                            </button>
                        </div>

                        <div className="bg-slate-900 border border-white/5 rounded-3xl overflow-hidden">
                            {loading ? (
                                <div className="text-center py-16 text-slate-500 animate-pulse">Cargando agenda de citas...</div>
                            ) : (
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left text-xs text-slate-300">
                                        <thead className="bg-slate-950/80 text-[10px] uppercase font-bold text-slate-400 tracking-wider">
                                            <tr>
                                                <th className="px-6 py-4">Fecha & Hora</th>
                                                <th className="px-6 py-4">Cliente</th>
                                                <th className="px-6 py-4">Servicio</th>
                                                <th className="px-6 py-4">Recurso / Especialista</th>
                                                <th className="px-6 py-4 text-center">Estado</th>
                                                <th className="px-6 py-4 text-right">Acciones</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-white/5">
                                            {filteredAppointments.map(apt => {
                                                const date = new Date(apt.start_time).toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });
                                                const time = new Date(apt.start_time).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });
                                                
                                                return (
                                                    <tr key={apt.id} className="hover:bg-white/5 transition-colors">
                                                        <td className="px-6 py-4 font-mono font-bold text-white flex flex-col">
                                                            <span>{date}</span>
                                                            <span className="text-slate-500 font-normal text-[10px]">{time} hs</span>
                                                        </td>
                                                        <td className="px-6 py-4">
                                                            <div className="font-bold text-white">{apt.customer_name}</div>
                                                            <div className="text-[10px] text-slate-400 font-mono">{apt.customer_phone}</div>
                                                        </td>
                                                        <td className="px-6 py-4 font-semibold">
                                                            <span className="px-2 py-0.5 rounded text-[10px]" style={{ backgroundColor: apt.services?.color ? `${apt.services.color}20` : '#3B82F620', color: apt.services?.color || '#3B82F6' }}>
                                                                {apt.services?.name || 'Servicio'}
                                                            </span>
                                                        </td>
                                                        <td className="px-6 py-4 text-slate-400 font-semibold">{apt.providers?.name || '—'}</td>
                                                        <td className="px-6 py-4 text-center">
                                                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                                                apt.status === 'confirmed' ? 'bg-emerald-500/10 text-emerald-400 border border-emerald-500/20' :
                                                                apt.status === 'cancelled' ? 'bg-rose-500/10 text-rose-400 border border-rose-500/20' :
                                                                'bg-amber-500/10 text-amber-400 border border-amber-500/20'
                                                            }`}>
                                                                {apt.status === 'confirmed' ? 'Confirmada' : apt.status === 'cancelled' ? 'Cancelada' : 'Pendiente'}
                                                            </span>
                                                        </td>
                                                        <td className="px-6 py-4 text-right">
                                                            <div className="flex gap-1.5 justify-end">
                                                                {apt.status === 'pending' && (
                                                                    <button
                                                                        onClick={() => handleConfirm(apt.id)}
                                                                        className="p-1.5 hover:bg-emerald-500/10 rounded-lg text-slate-400 hover:text-emerald-400 transition-colors"
                                                                        title="Confirmar"
                                                                    >
                                                                        <CheckCircle size={14} />
                                                                    </button>
                                                                )}
                                                                {apt.status !== 'cancelled' && (
                                                                    <button
                                                                        onClick={() => handleCancel(apt.id)}
                                                                        className="p-1.5 hover:bg-rose-500/10 rounded-lg text-slate-400 hover:text-rose-400 transition-colors"
                                                                        title="Cancelar"
                                                                    >
                                                                        <XCircle size={14} />
                                                                    </button>
                                                                )}
                                                            </div>
                                                        </td>
                                                    </tr>
                                                );
                                            })}
                                            {filteredAppointments.length === 0 && (
                                                <tr>
                                                    <td colSpan="6" className="px-6 py-12 text-center text-slate-500 italic">No hay citas programadas en la agenda.</td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* 2. SERVICES TAB */}
                {activeSubTab === 'services' && <ServicesTab />}

                {/* 3. PROVIDERS TAB */}
                {activeSubTab === 'providers' && <ProvidersTab />}

                {/* 4. WEB WIDGET */}
                {activeSubTab === 'widget' && <BookingWidget instanceId={instanceId} />}

                {/* 5. SETTINGS FORM */}
                {activeSubTab === 'settings' && (
                    <form onSubmit={handleSaveSettings} className="bg-slate-900 border border-white/5 p-8 rounded-3xl max-w-xl space-y-6">
                        <div>
                            <h3 className="text-xl font-bold text-white">Configuración del Negocio</h3>
                            <p className="text-slate-400 text-sm mt-1">Ajusta los husos horarios y las reglas del disparador de recordatorios por WhatsApp.</p>
                        </div>

                        {settingsSaved && (
                            <div className="p-3 bg-emerald-500/15 border border-emerald-500/20 text-emerald-400 text-xs font-bold rounded-xl">
                                ✅ Configuración guardada correctamente.
                            </div>
                        )}

                        <div className="space-y-4">
                            <div>
                                <label className="text-xs font-bold text-slate-400 uppercase tracking-widest block mb-2">Huso Horario</label>
                                <select
                                    value={settingsForm.timezone}
                                    onChange={e => setSettingsForm({ ...settingsForm, timezone: e.target.value })}
                                    className="w-full px-4 py-3 bg-slate-950 border border-white/5 rounded-xl text-white text-sm focus:outline-none focus:border-blue-500"
                                >
                                    <option value="America/Mexico_City">Ciudad de México (GMT-6)</option>
                                    <option value="America/Bogota">Bogotá (GMT-5)</option>
                                    <option value="America/Buenos_Aires">Buenos Aires (GMT-3)</option>
                                    <option value="America/Santiago">Santiago (GMT-3)</option>
                                    <option value="America/Lima">Lima (GMT-5)</option>
                                    <option value="America/New_York">Nueva York (GMT-5)</option>
                                    <option value="Europe/Madrid">Madrid (GMT+1)</option>
                                </select>
                            </div>

                            <div>
                                <label className="text-xs font-bold text-slate-400 uppercase tracking-widest block mb-2">Recordatorios (Minutos de Anticipación)</label>
                                <input
                                    type="text"
                                    required
                                    value={settingsForm.reminder_minutes_before}
                                    onChange={e => setSettingsForm({ ...settingsForm, reminder_minutes_before: e.target.value })}
                                    placeholder="Ej: 1440, 60 (indica 24 horas y 1 hora antes)"
                                    className="w-full px-4 py-3 bg-slate-950 border border-white/5 rounded-xl text-white text-sm focus:outline-none focus:border-blue-500 font-mono"
                                />
                                <span className="text-[10px] text-slate-500 mt-1 block">Separa por comas los minutos antes de la cita en los que deseas disparar las alertas.</span>
                            </div>

                            <div>
                                <label className="text-xs font-bold text-slate-400 uppercase tracking-widest block mb-2">Política de Cancelación</label>
                                <textarea
                                    value={settingsForm.cancellation_policy}
                                    onChange={e => setSettingsForm({ ...settingsForm, cancellation_policy: e.target.value })}
                                    placeholder="Ej: Las citas canceladas con menos de 2 horas se cobrarán completas."
                                    rows="3"
                                    className="w-full px-4 py-3 bg-slate-950 border border-white/5 rounded-xl text-white text-sm focus:outline-none focus:border-blue-500"
                                />
                            </div>

                            <div>
                                <label className="text-xs font-bold text-slate-400 uppercase tracking-widest block mb-2">Moneda para Cotizaciones</label>
                                <select
                                    value={settingsForm.default_currency}
                                    onChange={e => setSettingsForm({ ...settingsForm, default_currency: e.target.value })}
                                    className="w-full px-4 py-3 bg-slate-950 border border-white/5 rounded-xl text-white text-sm focus:outline-none focus:border-blue-500"
                                >
                                    <option value="USD">Dólar estadounidense (USD)</option>
                                    <option value="MXN">Peso mexicano (MXN)</option>
                                    <option value="ARS">Peso argentino (ARS)</option>
                                    <option value="COP">Peso colombiano (COP)</option>
                                    <option value="CLP">Peso chileno (CLP)</option>
                                    <option value="PEN">Sol peruano (PEN)</option>
                                    <option value="EUR">Euro (EUR)</option>
                                </select>
                                <span className="text-[10px] text-slate-500 mt-1 block">Se usa en los PDFs de cotización que Alex genera automáticamente a partir de los precios de tu catálogo de Servicios.</span>
                            </div>
                        </div>

                        <button type="submit" className="px-5 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold transition-colors">
                            Guardar Cambios
                        </button>
                    </form>
                )}

            </div>
        </div>
    );
}
