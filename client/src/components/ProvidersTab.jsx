import React, { useState, useEffect } from 'react';
import { Plus, Trash2, Edit, Save, X, Users, Clock, CalendarOff } from 'lucide-react';
import apiClient from '../api/apiClient';

const DEFAULT_WORKING_HOURS = {
    monday: ['09:00-18:00'],
    tuesday: ['09:00-18:00'],
    wednesday: ['09:00-18:00'],
    thursday: ['09:00-18:00'],
    friday: ['09:00-18:00'],
    saturday: [],
    sunday: []
};

const todayKey = () => new Date().toISOString().slice(0, 10);

export default function ProvidersTab() {
    const [providers, setProviders] = useState([]);
    const [loading, setLoading] = useState(true);
    const [editingId, setEditingId] = useState(null);
    const [editForm, setEditForm] = useState({ name: '', email: '', phone: '', working_hours: {}, schedule_exceptions: [] });
    const [showNewForm, setShowNewForm] = useState(false);
    const [newForm, setNewForm] = useState({
        name: '',
        email: '',
        phone: '',
        working_hours: DEFAULT_WORKING_HOURS,
        schedule_exceptions: []
    });
    // 6 nov 2026 (gap #3 roadmap enterprise de citas): buffer de "agregar
    // día libre" -- 1 fecha + motivo opcional, se van listando como chips.
    const [newExceptionDraft, setNewExceptionDraft] = useState({ date: '', reason: '' });
    const [editExceptionDraft, setEditExceptionDraft] = useState({ date: '', reason: '' });

    useEffect(() => {
        fetchProviders();
    }, []);

    const fetchProviders = async () => {
        setLoading(true);
        try {
            const { data } = await apiClient.get('/api/saas/appointments/providers');
            setProviders(data.providers || []);
        } catch (err) {
            console.error('Failed to fetch providers:', err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleCreate = async (e) => {
        e.preventDefault();
        try {
            await apiClient.post('/api/saas/appointments/providers', newForm);
            setNewForm({
                name: '',
                email: '',
                phone: '',
                working_hours: DEFAULT_WORKING_HOURS,
                schedule_exceptions: []
            });
            setNewExceptionDraft({ date: '', reason: '' });
            setShowNewForm(false);
            fetchProviders();
        } catch (err) {
            alert('Error al crear especialista: ' + err.message);
        }
    };

    // Agrega/quita un día libre puntual a la lista en memoria -- se guarda
    // recién cuando se envía el form completo, igual que el resto de los
    // campos (sin requests extra por cada click, menos fricción).
    const addException = (formType) => {
        const draft = formType === 'new' ? newExceptionDraft : editExceptionDraft;
        if (!draft.date) return;
        const updater = (prev) => {
            const existing = prev.schedule_exceptions || [];
            if (existing.some(ex => ex.date === draft.date)) return prev; // ya estaba, no duplicar
            const next = [...existing, { date: draft.date, reason: draft.reason || '' }]
                .sort((a, b) => a.date.localeCompare(b.date));
            return { ...prev, schedule_exceptions: next };
        };
        if (formType === 'new') { setNewForm(updater); setNewExceptionDraft({ date: '', reason: '' }); }
        else { setEditForm(updater); setEditExceptionDraft({ date: '', reason: '' }); }
    };

    const removeException = (formType, date) => {
        const updater = (prev) => ({ ...prev, schedule_exceptions: (prev.schedule_exceptions || []).filter(ex => ex.date !== date) });
        if (formType === 'new') setNewForm(updater);
        else setEditForm(updater);
    };

    const handleUpdate = async (e) => {
        e.preventDefault();
        try {
            await apiClient.put(`/api/saas/appointments/providers/${editingId}`, editForm);
            setEditingId(null);
            fetchProviders();
        } catch (err) {
            alert('Error al actualizar especialista: ' + err.message);
        }
    };

    const handleDelete = async (id) => {
        if (!window.confirm('¿Estás seguro de eliminar este especialista? Esto no borrará citas ya programadas.')) return;
        try {
            await apiClient.delete(`/api/saas/appointments/providers/${id}`);
            fetchProviders();
        } catch (err) {
            alert('Error al eliminar especialista: ' + err.message);
        }
    };

    const startEdit = (prov) => {
        setEditingId(prov.id);
        setEditForm({
            name: prov.name,
            email: prov.email || '',
            phone: prov.phone || '',
            working_hours: prov.working_hours || {},
            schedule_exceptions: Array.isArray(prov.schedule_exceptions) ? prov.schedule_exceptions : []
        });
        setEditExceptionDraft({ date: '', reason: '' });
    };

    const handleHoursChange = (formType, day, isWorking, start = '09:00', end = '18:00') => {
        const updater = (prev) => {
            const nextHours = { ...prev.working_hours };
            if (isWorking) {
                nextHours[day] = [`${start}-${end}`];
            } else {
                nextHours[day] = [];
            }
            return { ...prev, working_hours: nextHours };
        };

        if (formType === 'new') setNewForm(updater);
        else setEditForm(updater);
    };

    const DAYS = [
        { key: 'monday', label: 'Lunes' },
        { key: 'tuesday', label: 'Martes' },
        { key: 'wednesday', label: 'Miércoles' },
        { key: 'thursday', label: 'Jueves' },
        { key: 'friday', label: 'Viernes' },
        { key: 'saturday', label: 'Sábado' },
        { key: 'sunday', label: 'Domingo' }
    ];

    if (loading) {
        return (
            <div className="flex items-center justify-center p-12 text-slate-400">
                <div className="w-6 h-6 border-2 border-slate-200 border-t-[#F97316] rounded-full animate-spin mr-3" />
                Cargando lista de especialistas...
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                <div>
                    <h3 className="text-xl font-bold text-[#0F172A] flex items-center gap-2">
                        <Users className="text-[#F97316]" />
                        Recursos / Especialistas
                    </h3>
                    <p className="text-slate-500 text-sm mt-1">Administra tu personal y define sus calendarios y horas laborales.</p>
                </div>
                {!showNewForm && (
                    <button
                        onClick={() => setShowNewForm(true)}
                        className="px-4 py-2.5 bg-[#F97316] hover:bg-orange-600 text-white rounded-xl flex items-center gap-2 font-semibold transition-all shrink-0"
                    >
                        <Plus size={16} /> Nuevo Recurso / Especialista
                    </button>
                )}
            </div>

            {/* Formulario Agregar Especialista */}
            {showNewForm && (
                <form onSubmit={handleCreate} className="bg-white border border-slate-200 shadow-sm p-6 rounded-3xl space-y-6 animate-in slide-in-from-top duration-300">
                    <div className="flex justify-between items-center">
                        <h4 className="font-bold text-[#0F172A]">Dar de Alta Recurso / Especialista</h4>
                        <button type="button" onClick={() => setShowNewForm(false)} aria-label="Cerrar formulario de nuevo especialista" className="text-slate-400 hover:text-[#0F172A]"><X size={18} /></button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                            <label className="text-xs font-semibold text-slate-500 block mb-2">Nombre Completo</label>
                            <input
                                type="text"
                                required
                                value={newForm.name}
                                onChange={e => setNewForm({ ...newForm, name: e.target.value })}
                                placeholder="Ej: Dr. Alejandro López"
                                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                            />
                        </div>
                        <div>
                            <label className="text-xs font-semibold text-slate-500 block mb-2">Email</label>
                            <input
                                type="email"
                                value={newForm.email}
                                onChange={e => setNewForm({ ...newForm, email: e.target.value })}
                                placeholder="alejandro@example.com"
                                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                            />
                        </div>
                        <div>
                            <label className="text-xs font-semibold text-slate-500 block mb-2">Teléfono</label>
                            <input
                                type="text"
                                value={newForm.phone}
                                onChange={e => setNewForm({ ...newForm, phone: e.target.value })}
                                placeholder="+52 55..."
                                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                            />
                        </div>
                    </div>

                    {/* Selector de Horarios */}
                    <div className="space-y-3">
                        <h5 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5"><Clock size={16} className="text-slate-400" /> Horarios de Trabajo</h5>
                        <div className="space-y-2.5">
                            {DAYS.map(day => {
                                const hours = newForm.working_hours[day.key] || [];
                                const isWorking = hours.length > 0;
                                let start = '09:00', end = '18:00';
                                if (isWorking && hours[0].includes('-')) {
                                    [start, end] = hours[0].split('-');
                                }

                                return (
                                    <div key={day.key} className="flex items-center gap-4 bg-slate-50 p-3 rounded-xl border border-slate-200">
                                        <div className="w-24">
                                            <span className="text-sm font-semibold text-slate-600">{day.label}</span>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <input
                                                type="checkbox"
                                                checked={isWorking}
                                                onChange={e => handleHoursChange('new', day.key, e.target.checked, start, end)}
                                                className="w-4 h-4 rounded border-slate-300 text-[#F97316] focus:ring-[#F97316]"
                                            />
                                            <span className="text-xs text-slate-400">{isWorking ? 'Trabaja' : 'No trabaja'}</span>
                                        </div>
                                        {isWorking && (
                                            <div className="flex items-center gap-2">
                                                <input
                                                    type="time"
                                                    value={start}
                                                    onChange={e => handleHoursChange('new', day.key, true, e.target.value, end)}
                                                    className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs text-[#0F172A]"
                                                />
                                                <span className="text-xs text-slate-400">a</span>
                                                <input
                                                    type="time"
                                                    value={end}
                                                    onChange={e => handleHoursChange('new', day.key, true, start, e.target.value)}
                                                    className="px-2 py-1 bg-white border border-slate-200 rounded-lg text-xs text-[#0F172A]"
                                                />
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    {/* 6 nov 2026 (gap #3 roadmap enterprise de citas): días
                        puntuales no laborables, por encima del patrón semanal
                        de arriba -- 1 fecha + motivo, se listan como chips. */}
                    <div className="space-y-3">
                        <h5 className="text-sm font-bold text-[#0F172A] flex items-center gap-1.5"><CalendarOff size={16} className="text-slate-400" /> Días libres (feriados, vacaciones)</h5>
                        <div className="flex flex-wrap items-end gap-2">
                            <input
                                type="date"
                                value={newExceptionDraft.date}
                                min={todayKey()}
                                onChange={e => setNewExceptionDraft({ ...newExceptionDraft, date: e.target.value })}
                                className="px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-[#0F172A]"
                            />
                            <input
                                type="text"
                                value={newExceptionDraft.reason}
                                onChange={e => setNewExceptionDraft({ ...newExceptionDraft, reason: e.target.value })}
                                placeholder="Motivo (opcional, ej: Vacaciones)"
                                className="flex-1 min-w-[160px] px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-xs text-[#0F172A]"
                            />
                            <button
                                type="button"
                                onClick={() => addException('new')}
                                disabled={!newExceptionDraft.date}
                                className="px-3 py-2 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed text-slate-600 rounded-lg text-xs font-semibold flex items-center gap-1"
                            >
                                <Plus size={13} /> Agregar día libre
                            </button>
                        </div>
                        {newForm.schedule_exceptions.length > 0 && (
                            <div className="flex flex-wrap gap-2">
                                {newForm.schedule_exceptions.map(ex => (
                                    <span key={ex.date} className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 border border-amber-200 text-amber-700 rounded-full text-[11px] font-mono">
                                        {ex.date}{ex.reason ? ` · ${ex.reason}` : ''}
                                        <button type="button" onClick={() => removeException('new', ex.date)} aria-label={`Quitar día libre ${ex.date}`} className="hover:text-amber-900">
                                            <X size={11} />
                                        </button>
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>

                    <button type="submit" className="px-5 py-3 bg-[#F97316] hover:bg-orange-600 text-white rounded-xl font-semibold transition-colors">
                        Agregar Recurso / Especialista
                    </button>
                </form>
            )}

            {/* Listado de Especialistas */}
            <div className="space-y-4">
                {providers.map(prov => (
                    <div key={prov.id} className="bg-white border border-slate-200 shadow-sm p-6 rounded-3xl">
                        {editingId === prov.id ? (
                            <form onSubmit={handleUpdate} className="space-y-6">
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                    <input
                                        type="text"
                                        required
                                        value={editForm.name}
                                        onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[#0F172A] font-bold"
                                    />
                                    <input
                                        type="email"
                                        value={editForm.email}
                                        onChange={e => setEditForm({ ...editForm, email: e.target.value })}
                                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[#0F172A]"
                                    />
                                    <input
                                        type="text"
                                        value={editForm.phone}
                                        onChange={e => setEditForm({ ...editForm, phone: e.target.value })}
                                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[#0F172A]"
                                    />
                                </div>

                                {/* Edit Horarios */}
                                <div className="space-y-3">
                                    <h5 className="text-xs font-semibold text-slate-500">Editar Horarios</h5>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                        {DAYS.map(day => {
                                            const hours = editForm.working_hours[day.key] || [];
                                            const isWorking = hours.length > 0;
                                            let start = '09:00', end = '18:00';
                                            if (isWorking && hours[0].includes('-')) {
                                                [start, end] = hours[0].split('-');
                                            }

                                            return (
                                                <div key={day.key} className="bg-slate-50 p-3 rounded-xl border border-slate-200 flex flex-col gap-2">
                                                    <div className="flex justify-between items-center">
                                                        <span className="text-xs font-semibold text-slate-600">{day.label}</span>
                                                        <input
                                                            type="checkbox"
                                                            checked={isWorking}
                                                            onChange={e => handleHoursChange('edit', day.key, e.target.checked, start, end)}
                                                            className="w-3.5 h-3.5 rounded border-slate-300 text-[#F97316]"
                                                        />
                                                    </div>
                                                    {isWorking ? (
                                                        <div className="flex gap-1.5 items-center justify-between">
                                                            <input
                                                                type="time"
                                                                value={start}
                                                                onChange={e => handleHoursChange('edit', day.key, true, e.target.value, end)}
                                                                className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] text-[#0F172A]"
                                                            />
                                                            <span className="text-[10px] text-slate-400">a</span>
                                                            <input
                                                                type="time"
                                                                value={end}
                                                                onChange={e => handleHoursChange('edit', day.key, true, start, e.target.value)}
                                                                className="px-1.5 py-0.5 bg-white border border-slate-200 rounded text-[10px] text-[#0F172A]"
                                                            />
                                                        </div>
                                                    ) : (
                                                        <span className="text-[10px] text-slate-400 italic">No laborable</span>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                                {/* Edit Días libres */}
                                <div className="space-y-2">
                                    <h5 className="text-xs font-semibold text-slate-500 flex items-center gap-1.5"><CalendarOff size={13} /> Días libres (feriados, vacaciones)</h5>
                                    <div className="flex flex-wrap items-end gap-2">
                                        <input
                                            type="date"
                                            value={editExceptionDraft.date}
                                            min={todayKey()}
                                            onChange={e => setEditExceptionDraft({ ...editExceptionDraft, date: e.target.value })}
                                            className="px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-[#0F172A]"
                                        />
                                        <input
                                            type="text"
                                            value={editExceptionDraft.reason}
                                            onChange={e => setEditExceptionDraft({ ...editExceptionDraft, reason: e.target.value })}
                                            placeholder="Motivo (opcional)"
                                            className="flex-1 min-w-[140px] px-2.5 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-[11px] text-[#0F172A]"
                                        />
                                        <button
                                            type="button"
                                            onClick={() => addException('edit')}
                                            disabled={!editExceptionDraft.date}
                                            className="px-2.5 py-1.5 bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed text-slate-600 rounded-lg text-[11px] font-semibold flex items-center gap-1"
                                        >
                                            <Plus size={12} /> Agregar
                                        </button>
                                    </div>
                                    {editForm.schedule_exceptions.length > 0 && (
                                        <div className="flex flex-wrap gap-1.5">
                                            {editForm.schedule_exceptions.map(ex => (
                                                <span key={ex.date} className="inline-flex items-center gap-1.5 px-2 py-0.5 bg-amber-50 border border-amber-200 text-amber-700 rounded-full text-[10px] font-mono">
                                                    {ex.date}{ex.reason ? ` · ${ex.reason}` : ''}
                                                    <button type="button" onClick={() => removeException('edit', ex.date)} aria-label={`Quitar día libre ${ex.date}`} className="hover:text-amber-900">
                                                        <X size={10} />
                                                    </button>
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </div>

                                <div className="flex gap-2">
                                    <button type="submit" className="px-4 py-2 bg-[#F97316] hover:bg-orange-600 text-white rounded-lg flex items-center gap-1.5 text-xs font-semibold"><Save size={14} /> Guardar</button>
                                    <button type="button" onClick={() => setEditingId(null)} className="px-4 py-2 bg-slate-100 text-slate-600 rounded-lg flex items-center gap-1.5 text-xs font-semibold"><X size={14} /> Cancelar</button>
                                </div>
                            </form>
                        ) : (
                            <div className="flex flex-col lg:flex-row justify-between gap-6">
                                <div className="space-y-2">
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-10 rounded-full bg-orange-50 text-[#F97316] flex items-center justify-center font-bold text-lg">
                                            {prov.name[0]}
                                        </div>
                                        <div>
                                            <h4 className="text-lg font-bold text-[#0F172A]">{prov.name}</h4>
                                            <p className="text-xs text-slate-500">{prov.email || 'Sin email'} · {prov.phone || 'Sin teléfono'}</p>
                                        </div>
                                    </div>

                                    {/* Mostrar Horas semanales resumidas */}
                                    <div className="mt-4 flex flex-wrap gap-2">
                                        {DAYS.map(day => {
                                            const hours = prov.working_hours?.[day.key] || [];
                                            const isWorking = hours.length > 0;
                                            return (
                                                <span
                                                    key={day.key}
                                                    className={`px-2 py-1 rounded text-[10px] font-mono ${isWorking ? 'bg-orange-50 text-[#F97316] border border-orange-200' : 'bg-slate-100 text-slate-400'}`}
                                                    title={isWorking ? `${day.label}: ${hours[0]}` : `${day.label}: No laborable`}
                                                >
                                                    {day.label.slice(0, 2)}: {isWorking ? hours[0].split('-')[0] : '—'}
                                                </span>
                                            );
                                        })}
                                    </div>

                                    {/* Próximos días libres (solo futuros, los vencidos no aportan nada) */}
                                    {(() => {
                                        const upcoming = (prov.schedule_exceptions || []).filter(ex => ex.date >= todayKey());
                                        if (upcoming.length === 0) return null;
                                        return (
                                            <div className="flex items-center gap-1.5 flex-wrap text-[10px] text-amber-700">
                                                <CalendarOff size={12} className="text-amber-500" />
                                                {upcoming.slice(0, 3).map(ex => (
                                                    <span key={ex.date} className="px-1.5 py-0.5 bg-amber-50 border border-amber-200 rounded-full font-mono">{ex.date}</span>
                                                ))}
                                                {upcoming.length > 3 && <span className="text-slate-400">+{upcoming.length - 3} más</span>}
                                            </div>
                                        );
                                    })()}
                                </div>

                                <div className="flex items-start gap-2 self-end lg:self-start">
                                    <button
                                        onClick={() => startEdit(prov)}
                                        className="px-3 py-1.5 bg-slate-50 border border-slate-200 hover:bg-slate-100 text-slate-600 rounded-lg flex items-center gap-1 text-xs font-semibold transition-colors"
                                    >
                                        <Edit size={14} /> Editar
                                    </button>
                                    <button
                                        onClick={() => handleDelete(prov.id)}
                                        className="px-3 py-1.5 bg-red-50 hover:bg-red-100 text-red-600 rounded-lg flex items-center gap-1 text-xs font-semibold transition-colors border border-red-200"
                                    >
                                        <Trash2 size={14} /> Eliminar
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                ))}
                {providers.length === 0 && (
                    <div className="text-center py-12 text-slate-400 italic bg-white rounded-2xl border border-slate-200">
                        No hay especialistas registrados aún. ¡Registra uno arriba!
                    </div>
                )}
            </div>
        </div>
    );
}
