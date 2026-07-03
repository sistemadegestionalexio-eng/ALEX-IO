import React, { useState, useEffect } from 'react';
import { Ticket, Clock, CheckCircle2, AlertCircle, RefreshCw, ChevronDown, ChevronUp } from 'lucide-react';
import api from '../../api';

export default function SupportTickets({ tickets: initialTickets, onRefresh, showMsg }) {
    const [tickets, setTickets] = useState(initialTickets || []);
    const [loading, setLoading] = useState(false);
    const [expandedTicketId, setExpandedTicketId] = useState(null);
    const [filterStatus, setFilterStatus] = useState('all');

    const fetchTickets = async () => {
        setLoading(true);
        try {
            const url = filterStatus === 'all' 
                ? '/api/superadmin/support-tickets' 
                : `/api/superadmin/support-tickets?status=${filterStatus}`;
            const { data } = await api.get(url);
            setTickets(data.tickets || []);
        } catch (err) {
            console.error('Error fetching tickets', err);
            if (showMsg) showMsg('❌ Error al cargar los tickets de soporte');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchTickets();
    }, [filterStatus]);

    const updateTicketStatus = async (ticketId, newStatus) => {
        try {
            const { data } = await api.patch(`/api/superadmin/support-tickets/${ticketId}`, { status: newStatus });
            if (data.ticket) {
                setTickets(prev => prev.map(t => t.id === ticketId ? { ...t, status: data.ticket.status } : t));
                if (showMsg) showMsg(`✅ Ticket actualizado a ${newStatus.toUpperCase()}`);
                if (onRefresh) onRefresh(); // Refresh parent stats if needed
            }
        } catch (err) {
            console.error('Error updating ticket status', err);
            if (showMsg) showMsg('❌ Error al actualizar el estado del ticket');
        }
    };

    const getStatusBadge = (status) => {
        const base = "px-3 py-1 rounded-full text-xs font-black uppercase tracking-wider border ";
        if (status === 'open') {
            return base + "bg-rose-500/10 text-rose-400 border-rose-500/20";
        }
        if (status === 'pending') {
            return base + "bg-amber-500/10 text-amber-400 border-amber-500/20";
        }
        return base + "bg-emerald-500/10 text-emerald-400 border-emerald-500/20";
    };

    return (
        <div className="bg-[var(--bg-card)] border border-[var(--border)] rounded-[2.5rem] p-6 md:p-8 shadow-2xl backdrop-blur-xl animate-in fade-in duration-500">
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 mb-8">
                <div>
                    <h3 className="text-xl font-black text-white tracking-tight flex items-center gap-3">
                        <Ticket className="text-indigo-400" size={24} />
                        Historial de Tickets de Soporte
                    </h3>
                    <p className="text-xs text-slate-500 mt-1">Administra y responde los tickets autogenerados por el soporte IA.</p>
                </div>
                
                <div className="flex items-center gap-3 w-full md:w-auto">
                    <select
                        value={filterStatus}
                        onChange={(e) => setFilterStatus(e.target.value)}
                        className="bg-slate-900 text-slate-300 border border-white/5 rounded-xl px-4 py-2.5 text-xs font-bold focus:outline-none focus:border-indigo-500/50"
                    >
                        <option value="all">Todos los Estados</option>
                        <option value="open">Abiertos</option>
                        <option value="pending">Pendientes</option>
                        <option value="closed">Cerrados</option>
                    </select>

                    <button 
                        onClick={fetchTickets}
                        disabled={loading}
                        className="p-2.5 bg-slate-900 hover:bg-slate-800 border border-white/5 text-slate-400 hover:text-white rounded-xl transition-colors active:scale-95 disabled:opacity-50"
                        title="Actualizar"
                    >
                        <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
                    </button>
                </div>
            </div>

            {loading && tickets.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-20 text-slate-500 gap-3">
                    <RefreshCw className="animate-spin text-indigo-500" size={28} />
                    <p className="text-sm font-bold tracking-widest uppercase">Cargando tickets...</p>
                </div>
            ) : tickets.length === 0 ? (
                <div className="text-center py-20 bg-slate-950/20 rounded-3xl border border-white/5 p-8 flex flex-col items-center">
                    <AlertCircle className="text-slate-600 mb-4" size={48} />
                    <h4 className="text-white font-bold text-base mb-1">Sin Tickets</h4>
                    <p className="text-slate-500 text-xs max-w-xs">No hay tickets de soporte registrados que coincidan con el filtro seleccionado.</p>
                </div>
            ) : (
                <div className="overflow-hidden border border-white/5 rounded-3xl bg-slate-950/20">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left border-collapse">
                            <thead>
                                <tr className="border-b border-white/5 bg-slate-950/40 text-[10px] font-black uppercase tracking-widest text-slate-500">
                                    <th className="px-6 py-4">Usuario / Empresa</th>
                                    <th className="px-6 py-4">Asunto</th>
                                    <th className="px-6 py-4">Fecha</th>
                                    <th className="px-6 py-4">Estado</th>
                                    <th className="px-6 py-4 text-right">Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                {tickets.map(ticket => {
                                    const isExpanded = expandedTicketId === ticket.id;
                                    const userEmail = ticket.users?.email || '—';
                                    const companyName = ticket.users?.company_name || '—';
                                    
                                    return (
                                        <React.Fragment key={ticket.id}>
                                            <tr 
                                                className={`border-b border-white/5 hover:bg-slate-800/10 transition-colors cursor-pointer ${isExpanded ? 'bg-indigo-600/5' : ''}`}
                                                onClick={() => setExpandedTicketId(isExpanded ? null : ticket.id)}
                                            >
                                                <td className="px-6 py-4">
                                                    <p className="text-sm font-bold text-white truncate max-w-[200px]">{userEmail}</p>
                                                    <p className="text-[10px] text-slate-500 truncate max-w-[200px]">{companyName}</p>
                                                </td>
                                                <td className="px-6 py-4 align-middle">
                                                    <div className="flex items-center gap-2">
                                                        <span className="text-slate-300 text-sm font-semibold truncate max-w-[280px]">{ticket.subject}</span>
                                                        {isExpanded ? <ChevronUp size={14} className="text-slate-500" /> : <ChevronDown size={14} className="text-slate-500" />}
                                                    </div>
                                                </td>
                                                <td className="px-6 py-4 text-xs font-mono text-slate-400">
                                                    {new Date(ticket.created_at).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short' })}
                                                </td>
                                                <td className="px-6 py-4">
                                                    <span className={getStatusBadge(ticket.status)}>
                                                        {ticket.status}
                                                    </span>
                                                </td>
                                                <td className="px-6 py-4 text-right" onClick={(e) => e.stopPropagation()}>
                                                    <div className="flex items-center justify-end gap-1.5">
                                                        {ticket.status !== 'closed' && (
                                                            <button 
                                                                onClick={() => updateTicketStatus(ticket.id, 'closed')}
                                                                className="p-1.5 bg-emerald-950 hover:bg-emerald-900 border border-emerald-800/20 text-emerald-400 rounded-lg text-xs font-bold transition-all active:scale-95 flex items-center gap-1"
                                                                title="Cerrar Ticket"
                                                            >
                                                                <CheckCircle2 size={12} />
                                                                Cerrar
                                                            </button>
                                                        )}
                                                        {ticket.status === 'open' && (
                                                            <button 
                                                                onClick={() => updateTicketStatus(ticket.id, 'pending')}
                                                                className="p-1.5 bg-amber-950 hover:bg-amber-900 border border-amber-800/20 text-amber-400 rounded-lg text-xs font-bold transition-all active:scale-95 flex items-center gap-1"
                                                                title="Marcar Pendiente"
                                                            >
                                                                <Clock size={12} />
                                                                Pendiente
                                                            </button>
                                                        )}
                                                        {ticket.status !== 'open' && (
                                                            <button 
                                                                onClick={() => updateTicketStatus(ticket.id, 'open')}
                                                                className="p-1.5 bg-slate-900 hover:bg-slate-800 border border-white/5 text-slate-300 rounded-lg text-xs font-bold transition-all active:scale-95"
                                                                title="Reabrir Ticket"
                                                            >
                                                                Abrir
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                            {isExpanded && (
                                                <tr className="border-b border-white/5 bg-slate-950/40">
                                                    <td colSpan={5} className="px-8 py-6 text-slate-300">
                                                        <div className="space-y-4 max-w-4xl">
                                                            <div>
                                                                <h5 className="text-[10px] font-black text-slate-500 uppercase tracking-widest mb-1.5">Detalle del Ticket</h5>
                                                                <div className="bg-black/40 border border-white/5 p-4 rounded-2xl whitespace-pre-wrap text-sm leading-relaxed font-mono">
                                                                    {ticket.message}
                                                                </div>
                                                            </div>
                                                            <div className="flex gap-6 text-xs text-slate-500">
                                                                <p>ID: <span className="font-mono text-slate-400">{ticket.id}</span></p>
                                                                {ticket.partner_id && <p>Partner ID: <span className="font-mono text-slate-400">{ticket.partner_id}</span></p>}
                                                                <p>Prioridad: <span className="font-bold text-slate-400 capitalize">{ticket.priority}</span></p>
                                                            </div>
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}
        </div>
    );
}
