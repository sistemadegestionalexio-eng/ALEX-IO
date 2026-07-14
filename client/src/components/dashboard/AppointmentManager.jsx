import React, { useState, useEffect } from 'react';
import { Calendar, Clock, UserX, XCircle, AlertTriangle, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import apiClient from '../../api/apiClient';

export default function AppointmentManager({ providerId }) {
    const [appointments, setAppointments] = useState([]);
    const [loading, setLoading] = useState(true);
    const [selectedDate, setSelectedDate] = useState(new Date().toISOString().split('T')[0]);
    const [error, setError] = useState('');
    const [actionLoading, setActionLoading] = useState(null);
    const [actionMessage, setActionMessage] = useState(null);

    const fetchAppointments = async () => {
        setLoading(true);
        setError('');
        try {
            const res = await apiClient.get(`/api/appointments/my-appointments?date=${selectedDate}${providerId ? `&providerId=${providerId}` : ''}`);
            setAppointments(res.data.appointments || []);
        } catch (err) {
            console.error('Error fetching appointments:', err);
            setError('No se pudieron cargar los turnos del día.');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchAppointments();
    }, [selectedDate, providerId]);

    const handleAction = async (aptId, actionType) => {
        setActionLoading(aptId);
        try {
            if (actionType === 'no_show') {
                const res = await apiClient.post(`/api/appointments/mark-no-show/${aptId}`);
                if (res.data.warning) {
                    setActionMessage({ type: 'warning', text: res.data.warning });
                } else {
                    setActionMessage({ type: 'success', text: 'Paciente marcado como No-Show.' });
                }
            } else if (actionType === 'cancel') {
                await apiClient.post(`/api/appointments/cancel/${aptId}`, { reason: 'provider_request' });
                setActionMessage({ type: 'success', text: 'Cita cancelada correctamente.' });
            }
            
            // Refrescar lista localmente
            setAppointments(prev => prev.map(a => 
                a.id === aptId 
                    ? { ...a, status: actionType === 'no_show' ? 'no_show' : 'cancelled' } 
                    : a
            ));
        } catch (err) {
            setActionMessage({ type: 'error', text: err.response?.data?.error || 'Ocurrió un error al procesar la acción.' });
        } finally {
            setActionLoading(null);
            setTimeout(() => setActionMessage(null), 5000);
        }
    };

    const getStatusBadge = (status) => {
        switch (status) {
            case 'confirmed': return <span className="bg-emerald-500/20 text-emerald-400 px-2 py-1 rounded text-xs font-bold border border-emerald-500/30">Confirmado</span>;
            case 'cancelled': return <span className="bg-red-500/20 text-red-400 px-2 py-1 rounded text-xs font-bold border border-red-500/30">Cancelado</span>;
            case 'no_show': return <span className="bg-orange-500/20 text-orange-400 px-2 py-1 rounded text-xs font-bold border border-orange-500/30">No Show</span>;
            case 'completed': return <span className="bg-blue-500/20 text-blue-400 px-2 py-1 rounded text-xs font-bold border border-blue-500/30">Completado</span>;
            default: return <span className="bg-gray-500/20 text-gray-400 px-2 py-1 rounded text-xs font-bold border border-gray-500/30">{status}</span>;
        }
    };

    return (
        <div className="bg-[#111111] border border-white/10 rounded-2xl p-6 w-full max-w-4xl mx-auto">
            <div className="flex flex-col md:flex-row md:items-center justify-between mb-8 gap-4">
                <div>
                    <h2 className="text-xl font-bold text-white flex items-center gap-2">
                        <Calendar className="text-[#00B900]" />
                        Agenda Médica
                    </h2>
                    <p className="text-sm text-slate-400 mt-1">Gestiona tus turnos y asistencias</p>
                </div>

                <div className="flex items-center gap-3">
                    <input 
                        type="date" 
                        value={selectedDate}
                        onChange={(e) => setSelectedDate(e.target.value)}
                        className="bg-black/50 border border-white/10 text-white text-sm rounded-lg px-4 py-2 focus:outline-none focus:border-[#00B900] transition-colors"
                    />
                    <button
                        onClick={fetchAppointments}
                        className="p-2 bg-white/5 hover:bg-white/10 border border-white/10 rounded-lg text-white transition-colors"
                        title="Actualizar"
                        aria-label="Actualizar"
                    >
                        <RefreshCw size={18} className={loading ? "animate-spin" : ""} />
                    </button>
                </div>
            </div>

            {actionMessage && (
                <div className={`mb-6 p-4 rounded-xl flex items-center gap-3 border ${
                    actionMessage.type === 'success' ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-400' :
                    actionMessage.type === 'warning' ? 'bg-yellow-500/10 border-yellow-500/20 text-yellow-400' :
                    'bg-red-500/10 border-red-500/20 text-red-400'
                }`}>
                    {actionMessage.type === 'success' && <CheckCircle2 size={18} />}
                    {actionMessage.type === 'warning' && <AlertTriangle size={18} />}
                    {actionMessage.type === 'error' && <XCircle size={18} />}
                    <span className="text-sm font-medium">{actionMessage.text}</span>
                </div>
            )}

            {loading ? (
                <div className="flex flex-col items-center justify-center py-20 text-slate-400">
                    <Loader2 size={32} className="animate-spin mb-4 text-[#00B900]" />
                    <p>Cargando agenda...</p>
                </div>
            ) : error ? (
                <div className="text-center py-12 text-red-400 bg-red-500/5 rounded-xl border border-red-500/10">
                    <AlertTriangle size={32} className="mx-auto mb-3 opacity-50" />
                    <p>{error}</p>
                </div>
            ) : appointments.length === 0 ? (
                <div className="text-center py-16 bg-white/5 rounded-xl border border-white/5">
                    <Calendar size={48} className="mx-auto mb-4 text-slate-500 opacity-50" />
                    <h3 className="text-white font-medium mb-1">No hay turnos agendados</h3>
                    <p className="text-slate-400 text-sm">No tienes citas para la fecha seleccionada.</p>
                </div>
            ) : (
                <div className="grid gap-4">
                    {appointments.map((apt) => (
                        <div key={apt.id} className="group bg-black/40 border border-white/5 hover:border-white/10 rounded-xl p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 transition-all">
                            
                            <div className="flex-1">
                                <div className="flex items-center gap-3 mb-2">
                                    <div className="flex items-center gap-1.5 text-[#00B900] bg-[#00B900]/10 px-2 py-1 rounded border border-[#00B900]/20 text-sm font-mono font-bold">
                                        <Clock size={14} />
                                        {apt.appointment_time?.substring(0,5)}
                                    </div>
                                    {getStatusBadge(apt.status)}
                                </div>
                                
                                <h4 className="text-white font-bold text-lg">{apt.customer_name || apt.patient_name || 'Paciente sin nombre'}</h4>
                                <div className="text-sm text-slate-400 mt-1 flex flex-col gap-0.5">
                                    <span>📱 {apt.customer_phone || apt.patient_phone}</span>
                                    <span>🩺 {apt.services?.name || 'Consulta Médica'}</span>
                                    {!providerId && <span>👨‍⚕️ {apt.providers?.name}</span>}
                                </div>
                            </div>

                            {apt.status === 'confirmed' && (
                                <div className="flex items-center gap-2 shrink-0 border-t md:border-t-0 border-white/10 pt-4 md:pt-0">
                                    <button 
                                        onClick={() => handleAction(apt.id, 'no_show')}
                                        disabled={actionLoading === apt.id}
                                        className="flex items-center gap-2 bg-orange-500/10 hover:bg-orange-500/20 text-orange-400 border border-orange-500/20 px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors disabled:opacity-50"
                                    >
                                        {actionLoading === apt.id ? <Loader2 size={14} className="animate-spin" /> : <UserX size={14} />}
                                        No Show
                                    </button>
                                    
                                    <button 
                                        onClick={() => handleAction(apt.id, 'cancel')}
                                        disabled={actionLoading === apt.id}
                                        className="flex items-center gap-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/20 px-4 py-2 rounded-lg text-xs font-bold uppercase tracking-wider transition-colors disabled:opacity-50"
                                    >
                                        {actionLoading === apt.id ? <Loader2 size={14} className="animate-spin" /> : <XCircle size={14} />}
                                        Cancelar
                                    </button>
                                </div>
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
