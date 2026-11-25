import React, { useState, useEffect, useMemo } from 'react';
import { Calendar, Clock, BookOpen, Settings, Code, CheckCircle, XCircle, Search, RefreshCw, Users, LayoutList, CalendarDays, Wand2, AlertTriangle, Send } from 'lucide-react';
import apiClient from '../api/apiClient';
import ServicesTab from './ServicesTab';
import ProvidersTab from './ProvidersTab';
import BookingWidget from './BookingWidget';
import CalendarWeekView from './CalendarWeekView';
import SchedulingWizard from './SchedulingWizard';

const STATUS_FILTERS = [
    { id: 'all', label: 'Todas' },
    { id: 'pending', label: 'Pendientes' },
    { id: 'confirmed', label: 'Confirmadas' },
    { id: 'no-show', label: 'No se presentó' },
    { id: 'cancelled', label: 'Canceladas' },
];

export default function AppointmentsTab({ instanceId }) {
    const [activeSubTab, setActiveSubTab] = useState('appointments');
    const [appointments, setAppointments] = useState([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [statusFilter, setStatusFilter] = useState('all');
    const [viewMode, setViewMode] = useState('calendar'); // 'calendar' | 'list'
    const [settingsForm, setSettingsForm] = useState({ timezone: 'America/Mexico_City', reminder_minutes_before: '1440, 60', cancellation_policy: '', default_currency: 'USD' });
    const [settingsSaved, setSettingsSaved] = useState(false);

    // 6 nov 2026 ("proponeme una visual más fácil de configurar que evite
    // fricciones"): si el tenant todavía no tiene ni un servicio cargado,
    // mostramos el asistente en vez de un tab vacío sin guía -- null
    // mientras no se sabe todavía (evita parpadeo del banner).
    const [hasServices, setHasServices] = useState(null);
    const [showWizard, setShowWizard] = useState(false);

    // 25 nov 2026 (pedido del dueño): "cuando entra el operador a la
    // mañana, mira el estado, si no fue enviado se le avisa". Se chequea
    // al abrir esta pantalla (no hay forma de saber desde el backend
    // "cuándo es la mañana" de cada operador, pero sí el estado real en
    // el momento en que la abre). reminderHealth queda null mientras no
    // se sabe todavía -- evita mostrar/ocultar el banner de golpe.
    const [reminderHealth, setReminderHealth] = useState(null);
    const [sendingReminders, setSendingReminders] = useState(false);

    useEffect(() => {
        apiClient.get('/api/saas/appointments/services')
            .then(({ data }) => setHasServices((data.services || []).length > 0))
            .catch(() => setHasServices(true)); // si falla la consulta, no insistir con el banner
        fetchReminderHealth();
    }, []);

    const fetchReminderHealth = async () => {
        try {
            const { data } = await apiClient.get('/api/saas/appointments/reminders/status');
            setReminderHealth(data);
        } catch (err) {
            console.error('Failed to fetch reminder health:', err.message);
        }
    };

    const handleSendRemindersNow = async () => {
        if (!window.confirm('¿Enviar YA los recordatorios pendientes a todos los clientes con cita? Sale un WhatsApp real a cada uno, sin esperar su horario programado.')) return;
        setSendingReminders(true);
        try {
            const { data } = await apiClient.post('/api/saas/appointments/reminders/send-now');
            alert(data.total === 0
                ? 'No hay recordatorios pendientes para enviar.'
                : `Enviados: ${data.sent} de ${data.total}${data.failed ? ` (${data.failed} fallaron)` : ''}.`);
            fetchReminderHealth();
        } catch (err) {
            alert('Error enviando los recordatorios: ' + (err.response?.data?.error || err.message));
        } finally {
            setSendingReminders(false);
        }
    };

    useEffect(() => {
        if (activeSubTab === 'appointments') {
            fetchAppointments();
        } else if (activeSubTab === 'settings') {
            fetchSettings();
        }
    }, [activeSubTab]);

    const handleWizardFinish = () => {
        setShowWizard(false);
        setHasServices(true);
        fetchAppointments();
        setActiveSubTab('appointments');
    };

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

    const filteredAppointments = useMemo(() => {
        const term = search.toLowerCase();
        return appointments.filter(apt => {
            if (statusFilter !== 'all' && apt.status !== statusFilter) return false;
            if (!term) return true;
            return apt.customer_name.toLowerCase().includes(term) ||
                apt.customer_phone.includes(search) ||
                (apt.services?.name && apt.services.name.toLowerCase().includes(term)) ||
                (apt.providers?.name && apt.providers.name.toLowerCase().includes(term));
        });
    }, [appointments, search, statusFilter]);

    const subTabs = [
        { id: 'appointments', label: 'Citas Reservadas', icon: Calendar },
        { id: 'services',     label: 'Servicios',        icon: BookOpen },
        { id: 'providers',    label: 'Recursos / Especialistas',    icon: Users },
        { id: 'widget',       label: 'Widget de Web',    icon: Code },
        { id: 'settings',     label: 'Configuración',    icon: Settings }
    ];

    return (
        <div className="p-6 space-y-8 bg-[#F8FAFC] min-h-full animate-in fade-in duration-500">
            {/* Header */}
            <div className="flex justify-between items-end flex-wrap gap-4">
                <div>
                    <h2 className="text-3xl font-extrabold text-[#0F172A] tracking-tight">
                        Agenda &amp; Reservas
                    </h2>
                    <p className="text-slate-500 mt-1 text-sm">Monitorea tus citas reservadas, personaliza los recordatorios y administra servicios.</p>
                </div>
                <button
                    onClick={() => setShowWizard(true)}
                    className="px-4 py-2.5 bg-[#0F172A] hover:bg-slate-800 text-white rounded-xl flex items-center gap-2 font-semibold transition-all shrink-0 text-sm"
                >
                    <Wand2 size={16} className="text-[#F97316]" /> Asistente de configuración
                </button>
            </div>

            {/* Banner de primer uso -- solo aparece si todavía no hay ni un
                servicio cargado, para que el tenant no tenga que adivinar
                por dónde empezar entre 3 pestañas distintas. */}
            {hasServices === false && (
                <div className="bg-gradient-to-r from-orange-50 to-amber-50 border border-orange-200 rounded-2xl p-5 flex items-center justify-between gap-4 flex-wrap">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center shrink-0">
                            <Wand2 className="text-[#F97316]" size={18} />
                        </div>
                        <div>
                            <h4 className="font-bold text-[#0F172A] text-sm">Todavía no configuraste tu agenda</h4>
                            <p className="text-xs text-slate-500">Armá tu primer servicio y profesional en 2 minutos con el asistente.</p>
                        </div>
                    </div>
                    <button onClick={() => setShowWizard(true)} className="px-4 py-2 bg-[#F97316] hover:bg-orange-600 text-white rounded-xl text-xs font-semibold shrink-0">
                        Empezar ahora
                    </button>
                </div>
            )}

            {/* 25 nov 2026: alerta de recordatorios sin enviar -- vencidos
                (deberían haber salido y no salieron todavía) o fallidos
                (agotaron los reintentos). Solo se muestra si hay algo que
                mirar, nunca "todo bien" para no sumar ruido. */}
            {reminderHealth && (reminderHealth.overdueCount > 0 || reminderHealth.failedCount > 0) && (
                <div className="bg-gradient-to-r from-rose-50 to-amber-50 border border-rose-200 rounded-2xl p-5 flex items-center justify-between gap-4 flex-wrap">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 rounded-full bg-white flex items-center justify-center shrink-0">
                            <AlertTriangle className="text-rose-600" size={18} />
                        </div>
                        <div>
                            <h4 className="font-bold text-[#0F172A] text-sm">
                                {reminderHealth.overdueCount > 0 && `${reminderHealth.overdueCount} recordatorio(s) sin enviar`}
                                {reminderHealth.overdueCount > 0 && reminderHealth.failedCount > 0 && ', '}
                                {reminderHealth.failedCount > 0 && `${reminderHealth.failedCount} fallido(s)`}
                            </h4>
                            <p className="text-xs text-slate-500">Revisá y mandalos ahora en vez de esperar al próximo ciclo automático.</p>
                        </div>
                    </div>
                    <button
                        onClick={handleSendRemindersNow}
                        disabled={sendingReminders}
                        className="px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-semibold shrink-0 flex items-center gap-2 disabled:opacity-60"
                    >
                        <Send size={14} /> {sendingReminders ? 'Enviando...' : 'Enviar Recordatorios Ahora'}
                    </button>
                </div>
            )}

            {showWizard && (
                <SchedulingWizard onClose={() => setShowWizard(false)} onFinish={handleWizardFinish} />
            )}

            {/* Sub Tabs Navigation */}
            <div className="flex flex-wrap gap-2 border-b border-slate-200 pb-3">
                {subTabs.map(t => {
                    const Icon = t.icon;
                    const isActive = activeSubTab === t.id;
                    return (
                        <button
                            key={t.id}
                            onClick={() => setActiveSubTab(t.id)}
                            className={`px-4 py-2 rounded-full text-xs font-semibold flex items-center gap-2 transition-all ${
                                isActive
                                    ? 'bg-[#F97316] text-white'
                                    : 'bg-white text-slate-500 border border-slate-200 hover:border-slate-300'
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
                        <div className="flex flex-col gap-4 bg-white p-5 rounded-2xl border border-slate-200 shadow-sm">
                            <div className="flex flex-col sm:flex-row justify-between gap-4">
                                <div className="relative flex-1">
                                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                                    <input
                                        type="text"
                                        placeholder="Buscar por cliente, recurso o servicio..."
                                        value={search}
                                        onChange={e => setSearch(e.target.value)}
                                        className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-xs text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#F97316]"
                                    />
                                </div>
                                <div className="flex bg-slate-50 border border-slate-200 rounded-xl p-1 shrink-0 self-start sm:self-auto">
                                    <button
                                        onClick={() => setViewMode('calendar')}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${viewMode === 'calendar' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-slate-400 hover:text-slate-600'}`}
                                    >
                                        <CalendarDays size={14} /> Calendario
                                    </button>
                                    <button
                                        onClick={() => setViewMode('list')}
                                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-all ${viewMode === 'list' ? 'bg-white text-[#0F172A] shadow-sm' : 'text-slate-400 hover:text-slate-600'}`}
                                    >
                                        <LayoutList size={14} /> Lista
                                    </button>
                                </div>
                                <button
                                    onClick={fetchAppointments}
                                    className="px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-500 hover:text-[#0F172A] hover:border-slate-300 flex items-center gap-2 text-xs font-semibold transition-all shrink-0 self-start sm:self-auto"
                                >
                                    <RefreshCw size={14} /> Refrescar Citas
                                </button>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                {STATUS_FILTERS.map(f => (
                                    <button
                                        key={f.id}
                                        onClick={() => setStatusFilter(f.id)}
                                        className={`px-3 py-1.5 rounded-full text-xs font-semibold transition-all ${
                                            statusFilter === f.id
                                                ? 'bg-[#F97316] text-white'
                                                : 'bg-slate-50 text-slate-500 border border-slate-200 hover:border-slate-300'
                                        }`}
                                    >
                                        {f.label}
                                    </button>
                                ))}
                            </div>
                        </div>

                        {loading ? (
                            <div className="text-center py-16 text-slate-400 animate-pulse bg-white border border-slate-200 rounded-3xl shadow-sm">Cargando agenda de citas...</div>
                        ) : viewMode === 'calendar' ? (
                            <CalendarWeekView appointments={filteredAppointments} onConfirm={handleConfirm} onCancel={handleCancel} />
                        ) : (
                        <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
                            {(
                                <div className="overflow-x-auto">
                                    <table className="w-full text-left text-xs text-slate-600">
                                        <thead className="bg-slate-50 text-[10px] uppercase font-semibold text-slate-500 tracking-wider">
                                            <tr>
                                                <th className="px-6 py-4">Fecha & Hora</th>
                                                <th className="px-6 py-4">Cliente</th>
                                                <th className="px-6 py-4">Servicio</th>
                                                <th className="px-6 py-4">Recurso / Especialista</th>
                                                <th className="px-6 py-4 text-center">Estado</th>
                                                <th className="px-6 py-4 text-right">Acciones</th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-slate-100">
                                            {filteredAppointments.map(apt => {
                                                const date = new Date(apt.start_time).toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' });
                                                const time = new Date(apt.start_time).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false });

                                                return (
                                                    <tr key={apt.id} className="hover:bg-slate-50 transition-colors">
                                                        <td className="px-6 py-4 font-mono font-semibold text-[#0F172A] flex flex-col">
                                                            <span>{date}</span>
                                                            <span className="text-slate-400 font-normal text-[10px]">{time} hs</span>
                                                        </td>
                                                        <td className="px-6 py-4">
                                                            <div className="font-semibold text-[#0F172A]">{apt.customer_name}</div>
                                                            <div className="text-[10px] text-slate-400 font-mono">{apt.customer_phone}</div>
                                                        </td>
                                                        <td className="px-6 py-4 font-semibold">
                                                            <span className="px-2 py-0.5 rounded text-[10px]" style={{ backgroundColor: apt.services?.color ? `${apt.services.color}20` : '#F9731620', color: apt.services?.color || '#F97316' }}>
                                                                {apt.services?.name || 'Servicio'}
                                                            </span>
                                                        </td>
                                                        <td className="px-6 py-4 text-slate-500 font-semibold">{apt.providers?.name || '—'}</td>
                                                        <td className="px-6 py-4 text-center">
                                                            <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                                                                apt.status === 'confirmed' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                                                                apt.status === 'cancelled' ? 'bg-rose-50 text-rose-600 border-rose-200' :
                                                                apt.status === 'no-show' ? 'bg-slate-100 text-slate-500 border-slate-200' :
                                                                'bg-amber-50 text-amber-700 border-amber-200'
                                                            }`}>
                                                                {apt.status === 'confirmed' ? 'Confirmada' : apt.status === 'cancelled' ? 'Cancelada' : apt.status === 'no-show' ? 'No se presentó' : 'Pendiente'}
                                                            </span>
                                                        </td>
                                                        <td className="px-6 py-4 text-right">
                                                            <div className="flex gap-1.5 justify-end">
                                                                {apt.status === 'pending' && (
                                                                    <button
                                                                        onClick={() => handleConfirm(apt.id)}
                                                                        className="p-1.5 hover:bg-emerald-50 rounded-lg text-slate-400 hover:text-emerald-600 transition-colors"
                                                                        title="Confirmar"
                                                                    >
                                                                        <CheckCircle size={14} />
                                                                    </button>
                                                                )}
                                                                {apt.status !== 'cancelled' && apt.status !== 'no-show' && (
                                                                    <button
                                                                        onClick={() => handleCancel(apt.id)}
                                                                        className="p-1.5 hover:bg-rose-50 rounded-lg text-slate-400 hover:text-rose-600 transition-colors"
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
                                                    <td colSpan="6" className="px-6 py-12 text-center text-slate-400 italic">No hay citas programadas en la agenda.</td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                </div>
                            )}
                        </div>
                        )}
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
                    <form onSubmit={handleSaveSettings} className="bg-white border border-slate-200 shadow-sm p-8 rounded-3xl max-w-xl space-y-6">
                        <div>
                            <h3 className="text-xl font-bold text-[#0F172A]">Configuración del Negocio</h3>
                            <p className="text-slate-500 text-sm mt-1">Ajusta los husos horarios y las reglas del disparador de recordatorios por WhatsApp.</p>
                        </div>

                        {settingsSaved && (
                            <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-semibold rounded-xl">
                                ✅ Configuración guardada correctamente.
                            </div>
                        )}

                        <div className="space-y-4">
                            <div>
                                <label className="text-xs font-semibold text-slate-500 block mb-2">Huso Horario</label>
                                <select
                                    value={settingsForm.timezone}
                                    onChange={e => setSettingsForm({ ...settingsForm, timezone: e.target.value })}
                                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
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
                                <label className="text-xs font-semibold text-slate-500 block mb-2">Recordatorios (Minutos de Anticipación)</label>
                                <input
                                    type="text"
                                    required
                                    value={settingsForm.reminder_minutes_before}
                                    onChange={e => setSettingsForm({ ...settingsForm, reminder_minutes_before: e.target.value })}
                                    placeholder="Ej: 1440, 60 (indica 24 horas y 1 hora antes)"
                                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316] font-mono"
                                />
                                <span className="text-[10px] text-slate-400 mt-1 block">Separa por comas los minutos antes de la cita en los que deseas disparar las alertas.</span>
                            </div>

                            <div>
                                <label className="text-xs font-semibold text-slate-500 block mb-2">Política de Cancelación</label>
                                <textarea
                                    value={settingsForm.cancellation_policy}
                                    onChange={e => setSettingsForm({ ...settingsForm, cancellation_policy: e.target.value })}
                                    placeholder="Ej: Las citas canceladas con menos de 2 horas se cobrarán completas."
                                    rows="3"
                                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                                />
                            </div>

                            <div>
                                <label className="text-xs font-semibold text-slate-500 block mb-2">Moneda para Cotizaciones</label>
                                <select
                                    value={settingsForm.default_currency}
                                    onChange={e => setSettingsForm({ ...settingsForm, default_currency: e.target.value })}
                                    className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                                >
                                    <option value="USD">Dólar estadounidense (USD)</option>
                                    <option value="MXN">Peso mexicano (MXN)</option>
                                    <option value="ARS">Peso argentino (ARS)</option>
                                    <option value="COP">Peso colombiano (COP)</option>
                                    <option value="CLP">Peso chileno (CLP)</option>
                                    <option value="PEN">Sol peruano (PEN)</option>
                                    <option value="EUR">Euro (EUR)</option>
                                </select>
                                <span className="text-[10px] text-slate-400 mt-1 block">Se usa en los PDFs de cotización que Alex genera automáticamente a partir de los precios de tu catálogo de Servicios.</span>
                            </div>
                        </div>

                        <button type="submit" className="px-5 py-3 bg-[#F97316] hover:bg-orange-600 text-white rounded-xl font-semibold transition-colors">
                            Guardar Cambios
                        </button>
                    </form>
                )}

            </div>
        </div>
    );
}
