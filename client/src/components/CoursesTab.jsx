import React, { useState, useEffect, useMemo, useRef } from 'react';
import { GraduationCap, Plus, X, Search, RefreshCw, Trash2, Phone, Mail, Upload, Send } from 'lucide-react';
import apiClient from '../api/apiClient';

const EMPTY_FORM = { name: '', phone: '', email: '', course_name: '', expires_at: '' };

// 5 nov 2026: antes la única forma de cargar un alumno era un script de
// consola (seed_course_enrollees_demo.js). Esta pantalla usa el CRUD
// real agregado en routes/courses.js -- mismo motor de recordatorios
// (courseReminderService.js) que ya se probó de punta a punta.
function daysUntil(dateStr) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const target = new Date(`${dateStr}T00:00:00`);
    return Math.round((target - today) / 86400000);
}

function ExpiryBadge({ expiresAt }) {
    const days = daysUntil(expiresAt);
    let classes = 'bg-emerald-50 text-emerald-700 border-emerald-200';
    let label = `Vence en ${days} días`;
    if (days < 0) {
        classes = 'bg-slate-100 text-slate-500 border-slate-200';
        label = 'Vencido';
    } else if (days <= 7) {
        classes = 'bg-rose-50 text-rose-600 border-rose-200';
    } else if (days <= 30) {
        classes = 'bg-amber-50 text-amber-700 border-amber-200';
    }
    return (
        <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold border ${classes}`}>
            {label}
        </span>
    );
}

export default function CoursesTab() {
    const [enrollees, setEnrollees] = useState([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [showNewForm, setShowNewForm] = useState(false);
    const [newForm, setNewForm] = useState(EMPTY_FORM);
    const [saving, setSaving] = useState(false);
    // 25 nov 2026 (demo de recordatorios de curso): carga por CSV + botón
    // de envío manual -- ver POST /enrollees/bulk (ahora también acepta
    // multipart con un archivo) y POST /enrollees/send-now.
    const [uploadingCsv, setUploadingCsv] = useState(false);
    const [sendingNow, setSendingNow] = useState(false);
    const fileInputRef = useRef(null);

    useEffect(() => {
        fetchEnrollees();
    }, []);

    const fetchEnrollees = async () => {
        setLoading(true);
        try {
            const { data } = await apiClient.get('/api/saas/courses/enrollees');
            setEnrollees(data.enrollees || []);
        } catch (err) {
            console.error('Failed to fetch course enrollees:', err.message);
        } finally {
            setLoading(false);
        }
    };

    const handleCreate = async (e) => {
        e.preventDefault();
        setSaving(true);
        try {
            await apiClient.post('/api/saas/courses/enrollees', newForm);
            setNewForm(EMPTY_FORM);
            setShowNewForm(false);
            fetchEnrollees();
        } catch (err) {
            alert('Error al cargar alumno: ' + (err.response?.data?.error || err.message));
        } finally {
            setSaving(false);
        }
    };

    const handleDeactivate = async (id, name) => {
        if (!window.confirm(`¿Dar de baja a ${name}? Se cancelan sus recordatorios pendientes.`)) return;
        try {
            await apiClient.put(`/api/saas/courses/enrollees/${id}/deactivate`);
            fetchEnrollees();
        } catch (err) {
            alert('Error al dar de baja: ' + (err.response?.data?.error || err.message));
        }
    };

    const handleCsvSelected = async (e) => {
        const file = e.target.files?.[0];
        e.target.value = ''; // permite re-subir el mismo archivo dos veces seguidas
        if (!file) return;

        setUploadingCsv(true);
        try {
            const formData = new FormData();
            formData.append('file', file);
            const { data } = await apiClient.post('/api/saas/courses/enrollees/bulk', formData);
            alert(
                `CSV procesado: ${data.created} cargado(s), ${data.skipped} duplicado(s), ${data.failed} con error` +
                    (data.recordatorios_fallidos ? ` (${data.recordatorios_fallidos} recordatorio(s) no se pudieron agendar)` : '')
            );
            fetchEnrollees();
        } catch (err) {
            alert('Error subiendo el CSV: ' + (err.response?.data?.error || err.message));
        } finally {
            setUploadingCsv(false);
        }
    };

    const handleSendNow = async () => {
        if (!window.confirm('¿Enviar YA los recordatorios pendientes a todos los alumnos de la lista? Sale un WhatsApp real a cada uno, sin esperar su fecha programada.')) return;
        setSendingNow(true);
        try {
            const { data } = await apiClient.post('/api/saas/courses/enrollees/send-now');
            if (data.total === 0) {
                alert('No hay recordatorios pendientes para enviar.');
            } else {
                alert(`Enviados: ${data.sent} de ${data.total}${data.failed ? ` (${data.failed} fallaron)` : ''}.`);
            }
        } catch (err) {
            alert('Error enviando los recordatorios: ' + (err.response?.data?.error || err.message));
        } finally {
            setSendingNow(false);
        }
    };

    const filtered = useMemo(() => {
        const term = search.toLowerCase();
        return enrollees.filter(e => {
            if (!e.active) return false;
            if (!term) return true;
            return e.name.toLowerCase().includes(term) ||
                e.course_name.toLowerCase().includes(term) ||
                e.phone.includes(search);
        }).sort((a, b) => new Date(a.expires_at) - new Date(b.expires_at));
    }, [enrollees, search]);

    return (
        <div className="p-6 space-y-6 bg-[#F8FAFC] min-h-full animate-in fade-in duration-500">
            <div className="flex justify-between items-end flex-wrap gap-4">
                <div>
                    <h2 className="text-3xl font-extrabold text-[#0F172A] tracking-tight flex items-center gap-3">
                        <GraduationCap className="text-[#F97316]" size={30} />
                        Cursos y Capacitaciones
                    </h2>
                    <p className="text-slate-500 mt-1 text-sm">Alumnos con un curso que vence, y los recordatorios automáticos por WhatsApp y mail antes de la fecha.</p>
                </div>
                <div className="flex gap-2 flex-wrap shrink-0">
                    <input ref={fileInputRef} type="file" accept=".csv" onChange={handleCsvSelected} className="hidden" />
                    <button
                        onClick={() => fileInputRef.current?.click()}
                        disabled={uploadingCsv}
                        title="CSV con columnas: name,phone,email,course_name,expires_at"
                        className="px-4 py-2.5 bg-white border border-slate-200 hover:border-slate-300 text-[#0F172A] rounded-xl flex items-center gap-2 font-semibold transition-all disabled:opacity-60"
                    >
                        <Upload size={16} /> {uploadingCsv ? 'Subiendo...' : 'Subir CSV'}
                    </button>
                    <button
                        onClick={handleSendNow}
                        disabled={sendingNow}
                        title="Manda ya los recordatorios pendientes, sin esperar su fecha programada"
                        className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl flex items-center gap-2 font-semibold transition-all disabled:opacity-60"
                    >
                        <Send size={16} /> {sendingNow ? 'Enviando...' : 'Enviar Recordatorios Ahora'}
                    </button>
                    {!showNewForm && (
                        <button
                            onClick={() => setShowNewForm(true)}
                            className="px-4 py-2.5 bg-[#F97316] hover:bg-orange-600 text-white rounded-xl flex items-center gap-2 font-semibold transition-all shrink-0"
                        >
                            <Plus size={16} /> Cargar Alumno
                        </button>
                    )}
                </div>
            </div>

            {showNewForm && (
                <form onSubmit={handleCreate} className="bg-white border border-slate-200 shadow-sm p-6 rounded-3xl space-y-4 animate-in slide-in-from-top duration-300">
                    <div className="flex justify-between items-center">
                        <h4 className="font-bold text-[#0F172A]">Cargar Alumno</h4>
                        <button type="button" onClick={() => setShowNewForm(false)} aria-label="Cerrar formulario" className="text-slate-400 hover:text-[#0F172A]"><X size={18} /></button>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-4">
                        <div className="lg:col-span-2">
                            <label className="text-xs font-semibold text-slate-500 block mb-2">Nombre completo</label>
                            <input type="text" required value={newForm.name} onChange={e => setNewForm({ ...newForm, name: e.target.value })}
                                placeholder="Ej: Lucía Fernández"
                                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]" />
                        </div>
                        <div>
                            <label className="text-xs font-semibold text-slate-500 block mb-2">WhatsApp</label>
                            <input type="text" required value={newForm.phone} onChange={e => setNewForm({ ...newForm, phone: e.target.value })}
                                placeholder="+549..."
                                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316] font-mono" />
                        </div>
                        <div>
                            <label className="text-xs font-semibold text-slate-500 block mb-2">Email (opcional)</label>
                            <input type="email" value={newForm.email} onChange={e => setNewForm({ ...newForm, email: e.target.value })}
                                placeholder="alumno@mail.com"
                                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]" />
                        </div>
                        <div>
                            <label className="text-xs font-semibold text-slate-500 block mb-2">Fecha de vencimiento</label>
                            <input type="date" required value={newForm.expires_at} onChange={e => setNewForm({ ...newForm, expires_at: e.target.value })}
                                className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]" />
                        </div>
                    </div>
                    <div>
                        <label className="text-xs font-semibold text-slate-500 block mb-2">Curso / Capacitación</label>
                        <input type="text" required value={newForm.course_name} onChange={e => setNewForm({ ...newForm, course_name: e.target.value })}
                            placeholder="Ej: Seguridad e Higiene"
                            className="w-full px-4 py-3 bg-slate-50 border border-slate-200 rounded-xl text-[#0F172A] text-sm focus:outline-none focus:border-[#F97316]" />
                    </div>
                    <button type="submit" disabled={saving} className="px-5 py-3 bg-[#F97316] hover:bg-orange-600 disabled:opacity-60 text-white rounded-xl font-semibold transition-colors">
                        {saving ? 'Guardando...' : 'Guardar y Agendar Recordatorios'}
                    </button>
                </form>
            )}

            <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-sm flex flex-col sm:flex-row gap-4 justify-between">
                <div className="relative flex-1">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
                    <input
                        type="text"
                        placeholder="Buscar por alumno, curso o teléfono..."
                        value={search}
                        onChange={e => setSearch(e.target.value)}
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2.5 text-xs text-[#0F172A] placeholder:text-slate-400 focus:outline-none focus:border-[#F97316]"
                    />
                </div>
                <button
                    onClick={fetchEnrollees}
                    className="px-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-500 hover:text-[#0F172A] hover:border-slate-300 flex items-center gap-2 text-xs font-semibold transition-all shrink-0"
                >
                    <RefreshCw size={14} /> Refrescar
                </button>
            </div>

            <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
                {loading ? (
                    <div className="text-center py-16 text-slate-400 animate-pulse">Cargando alumnos...</div>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs text-slate-600">
                            <thead className="bg-slate-50 text-[10px] uppercase font-semibold text-slate-500 tracking-wider">
                                <tr>
                                    <th className="px-6 py-4">Alumno</th>
                                    <th className="px-6 py-4">Curso</th>
                                    <th className="px-6 py-4">Contacto</th>
                                    <th className="px-6 py-4 text-center">Vencimiento</th>
                                    <th className="px-6 py-4 text-right">Acciones</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100">
                                {filtered.map(en => (
                                    <tr key={en.id} className="hover:bg-slate-50 transition-colors">
                                        <td className="px-6 py-4 font-semibold text-[#0F172A]">{en.name}</td>
                                        <td className="px-6 py-4">{en.course_name}</td>
                                        <td className="px-6 py-4">
                                            <div className="flex items-center gap-1.5 text-slate-500 font-mono text-[10px]"><Phone size={11} /> {en.phone}</div>
                                            {en.email && <div className="flex items-center gap-1.5 text-slate-400 text-[10px] mt-0.5"><Mail size={11} /> {en.email}</div>}
                                        </td>
                                        <td className="px-6 py-4 text-center">
                                            <div className="font-mono text-[10px] text-slate-400 mb-1">{new Date(`${en.expires_at}T12:00:00`).toLocaleDateString('es-MX', { day: '2-digit', month: '2-digit', year: 'numeric' })}</div>
                                            <ExpiryBadge expiresAt={en.expires_at} />
                                        </td>
                                        <td className="px-6 py-4 text-right">
                                            <button
                                                onClick={() => handleDeactivate(en.id, en.name)}
                                                className="p-1.5 hover:bg-rose-50 rounded-lg text-slate-400 hover:text-rose-600 transition-colors"
                                                title="Dar de baja"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                                {filtered.length === 0 && (
                                    <tr>
                                        <td colSpan="5" className="px-6 py-12 text-center text-slate-400 italic">No hay alumnos cargados todavía.</td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
