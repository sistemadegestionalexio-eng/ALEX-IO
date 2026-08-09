import React, { useState, useEffect } from 'react';
import { Plus, Trash2, Edit, Save, X, DollarSign, Clock, List } from 'lucide-react';
import apiClient from '../api/apiClient';

export default function ServicesTab() {
    const [services, setServices] = useState([]);
    const [loading, setLoading] = useState(true);
    const [editingId, setEditingId] = useState(null);
    const [editForm, setEditForm] = useState({ name: '', duration_minutes: 30, price: 0.00, color: '#F97316', description: '' });
    const [showNewForm, setShowNewForm] = useState(false);
    const [newForm, setNewForm] = useState({ name: '', duration_minutes: 30, price: 0.00, color: '#F97316', description: '' });

    useEffect(() => {
        fetchServices();
    }, []);

    const fetchServices = async () => {
        setLoading(true);
        try {
            const { data } = await apiClient.get('/api/saas/appointments/services');
            setServices(data.services || []);
        } catch (err) {
            console.error('Failed to fetch services:', err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleCreate = async (e) => {
        e.preventDefault();
        try {
            await apiClient.post('/api/saas/appointments/services', newForm);
            setNewForm({ name: '', duration_minutes: 30, price: 0.00, color: '#F97316', description: '' });
            setShowNewForm(false);
            fetchServices();
        } catch (err) {
            alert('Error al crear servicio: ' + err.message);
        }
    };

    const handleUpdate = async (e) => {
        e.preventDefault();
        try {
            await apiClient.put(`/api/saas/appointments/services/${editingId}`, editForm);
            setEditingId(null);
            fetchServices();
        } catch (err) {
            alert('Error al actualizar servicio: ' + err.message);
        }
    };

    const handleDelete = async (id) => {
        if (!window.confirm('¿Estás seguro de eliminar este servicio? Esto no cancelará citas existentes.')) return;
        try {
            await apiClient.delete(`/api/saas/appointments/services/${id}`);
            fetchServices();
        } catch (err) {
            alert('Error al eliminar servicio: ' + err.message);
        }
    };

    const startEdit = (svc) => {
        setEditingId(svc.id);
        setEditForm({
            name: svc.name,
            duration_minutes: svc.duration_minutes,
            price: svc.price,
            color: svc.color || '#F97316',
            description: svc.description || ''
        });
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center p-12 text-slate-400">
                <div className="w-6 h-6 border-2 border-slate-200 border-t-[#F97316] rounded-full animate-spin mr-3" />
                Cargando catálogo de servicios...
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="flex justify-between items-center bg-white p-6 rounded-2xl border border-slate-200 shadow-sm">
                <div>
                    <h3 className="text-xl font-bold text-[#0F172A] flex items-center gap-2">
                        <List className="text-[#F97316]" />
                        Catálogo de Servicios
                    </h3>
                    <p className="text-slate-500 text-sm mt-1">Configura las opciones que tus clientes pueden agendar en línea. Los precios acá también los usa Alex para generar cotizaciones en PDF automáticas por chat.</p>
                </div>
                {!showNewForm && (
                    <button
                        onClick={() => setShowNewForm(true)}
                        className="px-4 py-2.5 bg-[#F97316] hover:bg-orange-600 text-white rounded-xl flex items-center gap-2 font-semibold transition-all shrink-0"
                    >
                        <Plus size={16} /> Nuevo Servicio
                    </button>
                )}
            </div>

            {/* Formulario Nuevo Servicio */}
            {showNewForm && (
                <form onSubmit={handleCreate} className="bg-white border border-slate-200 shadow-sm p-6 rounded-3xl space-y-4 animate-in slide-in-from-top duration-300">
                    <div className="flex justify-between items-center">
                        <h4 className="font-bold text-[#0F172A]">Crear Nuevo Servicio</h4>
                        <button type="button" onClick={() => setShowNewForm(false)} aria-label="Cerrar formulario de nuevo servicio" className="text-slate-400 hover:text-[#0F172A]"><X size={18} /></button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                        <div>
                            <label className="text-xs font-semibold text-slate-500 block mb-2">Nombre del Servicio</label>
                            <input
                                type="text"
                                required
                                value={newForm.name}
                                onChange={e => setNewForm({ ...newForm, name: e.target.value })}
                                placeholder="Ej: Consulta General"
                                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                            />
                        </div>
                        <div>
                            <label className="text-xs font-semibold text-slate-500 block mb-2">Duración (Minutos)</label>
                            <input
                                type="number"
                                required
                                min="5"
                                value={newForm.duration_minutes}
                                onChange={e => setNewForm({ ...newForm, duration_minutes: parseInt(e.target.value) })}
                                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                            />
                        </div>
                        <div>
                            <label className="text-xs font-semibold text-slate-500 block mb-2">Precio ($)</label>
                            <input
                                type="number"
                                step="0.01"
                                required
                                value={newForm.price}
                                onChange={e => setNewForm({ ...newForm, price: parseFloat(e.target.value) })}
                                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                            />
                        </div>
                        <div>
                            <label className="text-xs font-semibold text-slate-500 block mb-2">Color Temático</label>
                            <div className="flex gap-2 items-center">
                                <input
                                    type="color"
                                    value={newForm.color}
                                    onChange={e => setNewForm({ ...newForm, color: e.target.value })}
                                    className="w-10 h-10 border-0 bg-transparent rounded cursor-pointer"
                                />
                                <input
                                    type="text"
                                    value={newForm.color}
                                    onChange={e => setNewForm({ ...newForm, color: e.target.value })}
                                    className="flex-1 px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316] font-mono"
                                />
                            </div>
                        </div>
                    </div>
                    <div>
                        <label className="text-xs font-semibold text-slate-500 block mb-2">Descripción (Opcional)</label>
                        <textarea
                            value={newForm.description}
                            onChange={e => setNewForm({ ...newForm, description: e.target.value })}
                            placeholder="Breve explicación del servicio..."
                            rows="2"
                            className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]"
                        />
                    </div>
                    <button type="submit" className="px-5 py-3 bg-[#F97316] hover:bg-orange-600 text-white rounded-xl font-semibold transition-colors">
                        Guardar Servicio
                    </button>
                </form>
            )}

            {/* Listado de Servicios */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {services.map(svc => (
                    <div key={svc.id} className="bg-white border border-slate-200 shadow-sm p-6 rounded-3xl relative overflow-hidden">
                        {editingId === svc.id ? (
                            <form onSubmit={handleUpdate} className="space-y-4">
                                <div>
                                    <input
                                        type="text"
                                        required
                                        value={editForm.name}
                                        onChange={e => setEditForm({ ...editForm, name: e.target.value })}
                                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[#0F172A] font-bold"
                                    />
                                </div>
                                <div className="grid grid-cols-2 gap-2">
                                    <div>
                                        <label className="text-[10px] text-slate-400 font-semibold uppercase">Minutos</label>
                                        <input
                                            type="number"
                                            required
                                            value={editForm.duration_minutes}
                                            onChange={e => setEditForm({ ...editForm, duration_minutes: parseInt(e.target.value) })}
                                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[#0F172A]"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-[10px] text-slate-400 font-semibold uppercase">Precio</label>
                                        <input
                                            type="number"
                                            step="0.01"
                                            required
                                            value={editForm.price}
                                            onChange={e => setEditForm({ ...editForm, price: parseFloat(e.target.value) })}
                                            className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[#0F172A]"
                                        />
                                    </div>
                                </div>
                                <div>
                                    <textarea
                                        value={editForm.description}
                                        onChange={e => setEditForm({ ...editForm, description: e.target.value })}
                                        className="w-full px-3 py-2 bg-slate-50 border border-slate-200 rounded-lg text-[#0F172A] text-xs"
                                        rows="2"
                                    />
                                </div>
                                <div className="flex gap-2">
                                    <button type="submit" className="px-4 py-2 bg-[#F97316] hover:bg-orange-600 text-white rounded-lg flex items-center gap-1.5 text-xs font-semibold"><Save size={14} /> Guardar</button>
                                    <button type="button" onClick={() => setEditingId(null)} className="px-4 py-2 bg-slate-100 text-slate-600 rounded-lg flex items-center gap-1.5 text-xs font-semibold"><X size={14} /> Cancelar</button>
                                </div>
                            </form>
                        ) : (
                            <>
                                {/* Decoración de color lateral */}
                                <div className="absolute left-0 top-0 bottom-0 w-2" style={{ backgroundColor: svc.color || '#F97316' }} />
                                <div className="flex justify-between items-start pl-3">
                                    <div>
                                        <h4 className="text-lg font-bold text-[#0F172A]">{svc.name}</h4>
                                        <p className="text-xs text-slate-500 mt-1 line-clamp-2">{svc.description || 'Sin descripción.'}</p>

                                        <div className="flex items-center gap-4 mt-4 text-xs text-slate-500">
                                            <div className="flex items-center gap-1.5">
                                                <Clock size={14} className="text-slate-400" />
                                                <span>{svc.duration_minutes} minutos</span>
                                            </div>
                                            <div className="flex items-center gap-1.5 font-semibold text-emerald-600">
                                                <DollarSign size={14} />
                                                <span>${parseFloat(svc.price).toFixed(2)}</span>
                                            </div>
                                        </div>
                                    </div>

                                    <div className="flex gap-1">
                                        <button
                                            onClick={() => startEdit(svc)}
                                            className="p-2 hover:bg-slate-50 rounded-lg text-slate-400 hover:text-[#0F172A] transition-colors"
                                            title="Editar"
                                        >
                                            <Edit size={16} />
                                        </button>
                                        <button
                                            onClick={() => handleDelete(svc.id)}
                                            className="p-2 hover:bg-red-50 rounded-lg text-slate-400 hover:text-red-600 transition-colors"
                                            title="Eliminar"
                                        >
                                            <Trash2 size={16} />
                                        </button>
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                ))}
                {services.length === 0 && (
                    <div className="col-span-2 text-center py-12 text-slate-400 italic bg-white rounded-2xl border border-slate-200">
                        No hay servicios registrados en tu catálogo. ¡Crea el primero arriba!
                    </div>
                )}
            </div>
        </div>
    );
}
