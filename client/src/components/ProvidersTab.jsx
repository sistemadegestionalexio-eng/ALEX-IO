import React, { useState, useEffect } from 'react';
import { Plus, Trash2, Edit, Save, X, Users, Clock } from 'lucide-react';
import apiClient from '../api/apiClient';

export default function ProvidersTab() {
    const [providers, setProviders] = useState([]);
    const [loading, setLoading] = useState(true);
    const [editingId, setEditingId] = useState(null);
    const [editForm, setEditForm] = useState({ name: '', email: '', phone: '', working_hours: {} });
    const [showNewForm, setShowNewForm] = useState(false);
    const [newForm, setNewForm] = useState({
        name: '',
        email: '',
        phone: '',
        working_hours: {
            monday: ['09:00-18:00'],
            tuesday: ['09:00-18:00'],
            wednesday: ['09:00-18:00'],
            thursday: ['09:00-18:00'],
            friday: ['09:00-18:00'],
            saturday: [],
            sunday: []
        }
    });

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
                working_hours: {
                    monday: ['09:00-18:00'],
                    tuesday: ['09:00-18:00'],
                    wednesday: ['09:00-18:00'],
                    thursday: ['09:00-18:00'],
                    friday: ['09:00-18:00'],
                    saturday: [],
                    sunday: []
                }
            });
            setShowNewForm(false);
            fetchProviders();
        } catch (err) {
            alert('Error al crear especialista: ' + err.message);
        }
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
            working_hours: prov.working_hours || {}
        });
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
                <div className="w-6 h-6 border-2 border-slate-500 border-t-blue-500 rounded-full animate-spin mr-3" />
                Cargando lista de especialistas...
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center bg-slate-900/40 p-6 rounded-2xl border border-white/5">
                <div>
                    <h3 className="text-xl font-bold text-white flex items-center gap-2">
                        <Users className="text-blue-500" />
                        Recursos / Especialistas
                    </h3>
                    <p className="text-slate-400 text-sm mt-1">Administra tu personal y define sus calendarios y horas laborales.</p>
                </div>
                {!showNewForm && (
                    <button
                        onClick={() => setShowNewForm(true)}
                        className="px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-xl flex items-center gap-2 font-bold transition-all"
                    >
                        <Save size={16} /> Guardar Recurso / Especialista
                    </button>
                )}
            </div>

            {/* Formulario Agregar Especialista */}
            {showNewForm && (
                <form onSubmit={handleCreate} className="bg-slate-900/60 border border-white/10 p-6 rounded-3xl space-y-6 animate-in slide-in-from-top duration-300">
                    <div className="flex justify-between items-center">
                        <h4 className="font-bold text-white">Dar de Alta Recurso / Especialista</h4>
                        <button type="button" onClick={() => setShowNewForm(false)} aria-label="Cerrar formulario de nuevo especialista" className="text-slate-400 hover:text-white"><X size={18} /></button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                            <label className="text-xs font-bold text-slate-400 uppercase tracking-widest block mb-2">Nombre Completo</label>
                            <input
                                type="text"
                                required
                                value={newForm.name}
                                onChange={e => setNewForm({ ...newForm, name: e.target.value })}
                                placeholder="Ej: Dr. Alejandro López"
                                className="w-full px-4 py-3 bg-white/5 border border-white/5 rounded-xl text-white text-sm focus:outline-none focus:border-blue-500"
                            />
                        </div>
                        <div>
                            <label className="text-xs font-bold text-slate-400 uppercase tracking-widest block mb-2">Email</label>
                            <input
                                type="email"
                                value={newForm.email}
                                onChange={e => setNewForm({ ...newForm, email: e.target.value })}
                                placeholder="alejandro@example.com"
                                className="w-full px-4 py-3 bg-white/5 border border-white/5 rounded-xl text-white text-sm focus:outline-none focus:border-blue-500"
                            />
                        </div>
                        <div>
                            <label className="text-xs font-bold text-slate-400 uppercase tracking-widest block mb-2">Teléfono</label>
                            <input
                                type="text"
                                value={newForm.phone}
                                onChange={e => setNewForm({ ...newForm, phone: e.target.value })}
                                placeholder="+52 55..."
                                className="w-full px-4 py-3 bg-white/5 border border-white/5 rounded-xl text-white text-sm focus:outline-none focus:border-blue-500"
                            />
                        </div>
                    </div>

                    {/* Selector de Horarios */}
                    <div className="space-y-3">
                        <h5 className="text-sm font-bold text-white flex items-center gap-1.5"><Clock size={16} className="text-slate-400" /> Horarios de Trabajo</h5>
                        <div className="space-y-2.5">
                            {DAYS.map(day => {
                                const hours = newForm.working_hours[day.key] || [];
                                const isWorking = hours.length > 0;
                                let start = '09:00', end = '18:00';
                                if (isWorking && hours[0].includes('-')) {
                                    [start, end] = hours[0].split('-');
                                }

                                return (
                                    <div key={day.key} className="flex items-center gap-4 bg-white/5 p-3 rounded-xl border border-white/5">
                                        <div className="w-24">
                                            <span className="text-sm font-bold text-slate-300">{day.label}</span>
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <input
                                                type="checkbox"
                                                checked={isWorking}
                                                onChange={e => handleHoursChange('new', day.key, e.target.checked, start, end)}
                                                className="w-4 h-4 rounded border-slate-700 bg-slate-900 text-blue-500 focus:ring-blue-500"
                                            />
                                            <span className="text-xs text-slate-400">{isWorking ? 'Trabaja' : 'No trabaja'}</span>
                                        </div>
                                        {isWorking && (
                                            <div className="flex items-center gap-2">
                                                <input
                                                    type="time"
                                                    value={start}
                                                    onChange={e => handleHoursChange('new', day.key, true, e.target.value, end)}
                                                    className="px-2 py-1 bg-slate-950 border border-slate-800 rounded-lg text-xs text-white"
                                                />
                                                <span className="text-xs text-slate-500">a</span>
                                                <input
                                                    type="time"
                                                    value={end}
                                                    onChange={e => handleHoursChange('new', day.key, true, start, e.target.value)}
                                                    className="px-2 py-1 bg-slate-950 border border-slate-800 rounded-lg text-xs text-white"
                                                />
                                            </div>
                                        )}
                                    </div>
                                );
                            })}
                        </div>
                    </div>

                    <button type="submit" className="px-5 py-3 bg-blue-600 hover:bg-blue-500 text-white rounded-xl font-bold transition-colors">
                        Agregar Recurso / Especialista
                    </button>
                </form>
            )}

            {/* Listado de Especialistas */}
            <div className="space-y-4">
                {providers.map(prov => (
                    <div key={prov.id} className="bg-slate-900 border border-white/5 p-6 rounded-3xl">
                        {editingId === prov.id ? (
                            <form onSubmit={handleUpdate} className="space-y-6">
                                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                                    <input
                                        type="text"
                                        required
                                        value={editForm.name}
                                        onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                                        className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-white font-bold"
                                    />
                                    <input
                                        type="email"
                                        value={editForm.email}
                                        onChange={e => setEditForm({ ...editForm, email: e.target.value })}
                                        className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-white"
                                    />
                                    <input
                                        type="text"
                                        value={editForm.phone}
                                        onChange={e => setEditForm({ ...editForm, phone: e.target.value })}
                                        className="w-full px-3 py-2 bg-white/5 border border-white/10 rounded-lg text-white"
                                    />
                                </div>
                                
                                {/* Edit Horarios */}
                                <div className="space-y-3">
                                    <h5 className="text-xs font-bold text-slate-400 uppercase tracking-widest">Editar Horarios</h5>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                                        {DAYS.map(day => {
                                            const hours = editForm.working_hours[day.key] || [];
                                            const isWorking = hours.length > 0;
                                            let start = '09:00', end = '18:00';
                                            if (isWorking && hours[0].includes('-')) {
                                                [start, end] = hours[0].split('-');
                                            }

                                            return (
                                                <div key={day.key} className="bg-white/5 p-3 rounded-xl border border-white/5 flex flex-col gap-2">
                                                    <div className="flex justify-between items-center">
                                                        <span className="text-xs font-bold text-slate-300">{day.label}</span>
                                                        <input
                                                            type="checkbox"
                                                            checked={isWorking}
                                                            onChange={e => handleHoursChange('edit', day.key, e.target.checked, start, end)}
                                                            className="w-3.5 h-3.5 rounded border-slate-700 bg-slate-900 text-blue-500"
                                                        />
                                                    </div>
                                                    {isWorking ? (
                                                        <div className="flex gap-1.5 items-center justify-between">
                                                            <input
                                                                type="time"
                                                                value={start}
                                                                onChange={e => handleHoursChange('edit', day.key, true, e.target.value, end)}
                                                                className="px-1.5 py-0.5 bg-slate-950 border border-slate-800 rounded text-[10px] text-white"
                                                            />
                                                            <span className="text-[10px] text-slate-500">a</span>
                                                            <input
                                                                type="time"
                                                                value={end}
                                                                onChange={e => handleHoursChange('edit', day.key, true, start, e.target.value)}
                                                                className="px-1.5 py-0.5 bg-slate-950 border border-slate-800 rounded text-[10px] text-white"
                                                            />
                                                        </div>
                                                    ) : (
                                                        <span className="text-[10px] text-slate-500 italic">No laborable</span>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div className="flex gap-2">
                                    <button type="submit" className="px-4 py-2 bg-blue-600 text-white rounded-lg flex items-center gap-1.5 text-xs font-bold"><Save size={14} /> Guardar</button>
                                    <button type="button" onClick={() => setEditingId(null)} className="px-4 py-2 bg-slate-800 text-white rounded-lg flex items-center gap-1.5 text-xs font-bold"><X size={14} /> Cancelar</button>
                                </div>
                            </form>
                        ) : (
                            <div className="flex flex-col lg:flex-row justify-between gap-6">
                                <div className="space-y-2">
                                    <div className="flex items-center gap-3">
                                        <div className="w-10 h-10 rounded-full bg-blue-500/10 text-blue-400 flex items-center justify-center font-bold text-lg">
                                            {prov.name[0]}
                                        </div>
                                        <div>
                                            <h4 className="text-lg font-bold text-white">{prov.name}</h4>
                                            <p className="text-xs text-slate-400">{prov.email || 'Sin email'} · {prov.phone || 'Sin teléfono'}</p>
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
                                                    className={`px-2 py-1 rounded text-[10px] font-mono ${isWorking ? 'bg-blue-500/10 text-blue-400 border border-blue-500/20' : 'bg-slate-800/40 text-slate-500'}`}
                                                    title={isWorking ? `${day.label}: ${hours[0]}` : `${day.label}: No laborable`}
                                                >
                                                    {day.label.slice(0, 2)}: {isWorking ? hours[0].split('-')[0] : '😴'}
                                                </span>
                                            );
                                        })}
                                    </div>
                                </div>

                                <div className="flex items-start gap-2 self-end lg:self-start">
                                    <button
                                        onClick={() => startEdit(prov)}
                                        className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-white rounded-lg flex items-center gap-1 text-xs font-bold transition-colors"
                                    >
                                        <Edit size={14} /> Editar
                                    </button>
                                    <button
                                        onClick={() => handleDelete(prov.id)}
                                        className="px-3 py-1.5 bg-red-950/20 hover:bg-red-950/40 text-red-400 rounded-lg flex items-center gap-1 text-xs font-bold transition-colors border border-red-500/10"
                                    >
                                        <Trash2 size={14} /> Eliminar
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                ))}
                {providers.length === 0 && (
                    <div className="text-center py-12 text-slate-500 italic bg-slate-900/10 rounded-2xl border border-white/5">
                        No hay especialistas registrados aún. ¡Registra uno arriba!
                    </div>
                )}
            </div>
        </div>
    );
}
