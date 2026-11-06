import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, CheckCircle, XCircle } from 'lucide-react';

// Vista semanal de calendario para AppointmentsTab -- 5 nov 2026, a
// pedido del dueño ("que sea bonito y fácil de usar"). Grid liviano
// hecho a mano (sin librería nueva, mismo criterio de este proyecto de
// no sumar una dependencia pesada solo para esto) -- cada cita se
// posiciona por minutos exactos dentro de su columna de día, no por
// filas de hora fijas, así una cita de 14:30 no queda pegada a las de
// 14:00.
const DAY_START_HOUR = 7;
const DAY_END_HOUR = 21;
const PX_PER_MIN = 1.3;
const DAY_LABELS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function startOfWeek(date) {
    const d = new Date(date);
    const day = d.getDay(); // 0=Dom
    const diffToMonday = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diffToMonday);
    d.setHours(0, 0, 0, 0);
    return d;
}

function sameDay(a, b) {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
}

export default function CalendarWeekView({ appointments, onConfirm, onCancel }) {
    const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()));

    const days = useMemo(() => Array.from({ length: 7 }, (_, i) => {
        const d = new Date(weekStart);
        d.setDate(d.getDate() + i);
        return d;
    }), [weekStart]);

    const totalMinutes = (DAY_END_HOUR - DAY_START_HOUR) * 60;
    const gridHeight = totalMinutes * PX_PER_MIN;

    const hourMarks = useMemo(() => Array.from({ length: DAY_END_HOUR - DAY_START_HOUR + 1 }, (_, i) => DAY_START_HOUR + i), []);

    const appointmentsByDay = useMemo(() => {
        const map = days.map(() => []);
        for (const apt of appointments) {
            const start = new Date(apt.start_time);
            const dayIndex = days.findIndex(d => sameDay(d, start));
            if (dayIndex === -1) continue;
            map[dayIndex].push(apt);
        }
        return map;
    }, [appointments, days]);

    const weekLabel = `${days[0].toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })} – ${days[6].toLocaleDateString('es-MX', { day: '2-digit', month: 'short' })}`;

    const goToWeek = (offsetWeeks) => {
        const next = new Date(weekStart);
        next.setDate(next.getDate() + offsetWeeks * 7);
        setWeekStart(next);
    };

    const today = new Date();

    return (
        <div className="bg-white border border-slate-200 rounded-3xl shadow-sm overflow-hidden">
            {/* Navegación de semana */}
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-100">
                <div className="flex items-center gap-2">
                    <button onClick={() => goToWeek(-1)} className="p-1.5 rounded-lg text-slate-400 hover:text-[#0F172A] hover:bg-slate-50 transition-colors" title="Semana anterior">
                        <ChevronLeft size={16} />
                    </button>
                    <button onClick={() => setWeekStart(startOfWeek(new Date()))} className="px-3 py-1 rounded-full text-[11px] font-semibold bg-slate-50 text-slate-500 border border-slate-200 hover:border-slate-300 transition-colors">
                        Hoy
                    </button>
                    <button onClick={() => goToWeek(1)} className="p-1.5 rounded-lg text-slate-400 hover:text-[#0F172A] hover:bg-slate-50 transition-colors" title="Semana siguiente">
                        <ChevronRight size={16} />
                    </button>
                </div>
                <span className="text-sm font-bold text-[#0F172A] capitalize">{weekLabel}</span>
            </div>

            {/* Encabezado de días */}
            <div className="grid" style={{ gridTemplateColumns: '56px repeat(7, 1fr)' }}>
                <div />
                {days.map((d, i) => {
                    const isToday = sameDay(d, today);
                    return (
                        <div key={i} className={`px-2 py-3 text-center border-l border-slate-100 ${isToday ? 'bg-orange-50/60' : ''}`}>
                            <div className="text-[10px] uppercase font-semibold text-slate-400 tracking-wider">{DAY_LABELS[i]}</div>
                            <div className={`text-sm font-bold mt-0.5 ${isToday ? 'text-[#F97316]' : 'text-[#0F172A]'}`}>{d.getDate()}</div>
                        </div>
                    );
                })}
            </div>

            {/* Grilla de horas + citas */}
            <div className="overflow-y-auto" style={{ maxHeight: 560 }}>
                <div className="grid relative" style={{ gridTemplateColumns: '56px repeat(7, 1fr)', height: gridHeight }}>
                    {/* Columna de horas */}
                    <div className="relative">
                        {hourMarks.map(h => (
                            <div
                                key={h}
                                className="absolute right-2 -translate-y-1/2 text-[10px] font-mono text-slate-400"
                                style={{ top: (h - DAY_START_HOUR) * 60 * PX_PER_MIN }}
                            >
                                {String(h).padStart(2, '0')}:00
                            </div>
                        ))}
                    </div>

                    {/* Columnas de días con líneas de hora + bloques de citas */}
                    {days.map((d, dayIndex) => (
                        <div key={dayIndex} className="relative border-l border-slate-100">
                            {hourMarks.map(h => (
                                <div
                                    key={h}
                                    className="absolute left-0 right-0 border-t border-slate-100"
                                    style={{ top: (h - DAY_START_HOUR) * 60 * PX_PER_MIN }}
                                />
                            ))}

                            {appointmentsByDay[dayIndex].map(apt => {
                                const start = new Date(apt.start_time);
                                const end = new Date(apt.end_time);
                                const startMin = Math.max(0, (start.getHours() - DAY_START_HOUR) * 60 + start.getMinutes());
                                const durationMin = Math.max(20, (end - start) / 60000);
                                const color = apt.services?.color || '#F97316';
                                const isCancelled = apt.status === 'cancelled';
                                const isNoShow = apt.status === 'no-show';
                                const isDimmed = isCancelled || isNoShow;

                                return (
                                    <div
                                        key={apt.id}
                                        className={`absolute left-1 right-1 rounded-lg px-2 py-1 overflow-hidden group transition-shadow hover:shadow-md ${isDimmed ? 'opacity-40' : ''}`}
                                        style={{
                                            top: startMin * PX_PER_MIN,
                                            height: Math.max(22, durationMin * PX_PER_MIN) - 2,
                                            backgroundColor: `${color}1A`,
                                            borderLeft: `3px solid ${color}`
                                        }}
                                        title={`${apt.customer_name} · ${apt.services?.name || 'Servicio'}${isNoShow ? ' · No se presentó' : ''}`}
                                    >
                                        <div className="flex items-center justify-between gap-1">
                                            <span className="text-[10px] font-bold truncate" style={{ color }}>
                                                {start.toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', hour12: false })} {apt.customer_name}
                                            </span>
                                            {!isDimmed && (
                                                <span className="hidden group-hover:flex items-center gap-0.5 shrink-0">
                                                    {apt.status === 'pending' && (
                                                        <button onClick={() => onConfirm(apt.id)} className="text-emerald-600 hover:text-emerald-700" title="Confirmar">
                                                            <CheckCircle size={12} />
                                                        </button>
                                                    )}
                                                    <button onClick={() => onCancel(apt.id)} className="text-rose-500 hover:text-rose-600" title="Cancelar">
                                                        <XCircle size={12} />
                                                    </button>
                                                </span>
                                            )}
                                        </div>
                                        <div className="text-[10px] text-slate-500 truncate">{apt.services?.name || 'Servicio'}{isNoShow ? ' · No se presentó' : ''}</div>
                                    </div>
                                );
                            })}
                        </div>
                    ))}
                </div>
            </div>
        </div>
    );
}
