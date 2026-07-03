import React, { useState, useEffect } from 'react';
import { DollarSign, BarChart3, Download, Loader2 } from 'lucide-react';
import apiClient from '../../api/apiClient';

export default function AICostsDashboard() {
    const [costs, setCosts] = useState([]);
    const [totalUsd, setTotalUsd] = useState(0);
    const [period, setPeriod] = useState('month');
    const [loading, setLoading] = useState(true);

    const fetchCosts = async () => {
        setLoading(true);
        try {
            const { data } = await apiClient.get(`/api/saas/partner-ai-costs?period=${period}`);
            setCosts(data.costs || []);
            setTotalUsd(data.total_usd || 0);
        } catch (error) {
            console.error('Error fetching AI costs:', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchCosts();
    }, [period]);

    const exportCsv = () => {
        const header = 'Tenant,Costo (USD),Tokens Totales,Mensajes\n';
        const rows = costs.map(c => `${c.company_name},${c.cost_usd},${c.tokens_total},${c.messages}`).join('\n');
        const blob = new Blob([header + rows], { type: 'text/csv' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `ai-costs-${period}.csv`;
        a.click();
    };

    return (
        <div className="bg-[var(--bg-surface-1)] border border-[var(--border)] rounded-2xl p-6">
            <div className="flex justify-between items-center mb-6">
                <div className="flex items-center gap-3">
                    <div className="p-3 bg-indigo-500/10 rounded-xl text-indigo-500">
                        <DollarSign size={24} />
                    </div>
                    <div>
                        <h2 className="text-xl font-bold text-[var(--text-primary)]">Costos de IA (Desglosado)</h2>
                        <p className="text-[var(--text-secondary)] text-sm">Gasto total: ${(totalUsd ?? 0).toFixed(4)} USD</p>
                    </div>
                </div>

                <div className="flex gap-4 items-center">
                    <select 
                        value={period} 
                        onChange={e => setPeriod(e.target.value)}
                        className="bg-[var(--bg-surface-2)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg px-3 py-2 text-sm focus:outline-none"
                    >
                        <option value="week">Esta Semana</option>
                        <option value="month">Este Mes</option>
                        <option value="all">Histórico Completo</option>
                    </select>

                    <button 
                        onClick={exportCsv}
                        className="flex items-center gap-2 px-4 py-2 bg-[var(--bg-surface-2)] text-[var(--text-primary)] border border-[var(--border)] rounded-lg hover:border-indigo-500 transition-all text-sm"
                    >
                        <Download size={16} /> Exportar CSV
                    </button>
                </div>
            </div>

            {loading ? (
                <div className="flex justify-center py-10">
                    <Loader2 className="animate-spin text-indigo-500" size={32} />
                </div>
            ) : (
                <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                        <thead>
                            <tr className="border-b border-[var(--border)] text-[var(--text-secondary)] text-xs uppercase tracking-wider">
                                <th className="py-3 px-4">Cliente</th>
                                <th className="py-3 px-4">Gasto (USD)</th>
                                <th className="py-3 px-4">Tokens Totales</th>
                                <th className="py-3 px-4">Mensajes</th>
                                <th className="py-3 px-4 w-1/3">Impacto</th>
                            </tr>
                        </thead>
                        <tbody>
                            {costs.length === 0 ? (
                                <tr>
                                    <td colSpan="5" className="text-center py-6 text-[var(--text-secondary)]">
                                        No hay consumo de IA en este período.
                                    </td>
                                </tr>
                            ) : (
                                costs.map(c => {
                                    const pct = totalUsd > 0 ? (c.cost_usd / totalUsd) * 100 : 0;
                                    return (
                                        <tr key={c.tenant_id} className="border-b border-[var(--border)]/50 hover:bg-[var(--bg-surface-2)]/50 transition-colors">
                                            <td className="py-3 px-4 text-sm font-medium text-[var(--text-primary)]">{c.company_name}</td>
                                            <td className="py-3 px-4 text-sm font-mono text-indigo-400">${(c.cost_usd ?? 0).toFixed(4)}</td>
                                            <td className="py-3 px-4 text-sm font-mono text-[var(--text-secondary)]">{(c.tokens_total ?? 0).toLocaleString()}</td>
                                            <td className="py-3 px-4 text-sm text-[var(--text-secondary)]">{c.messages}</td>
                                            <td className="py-3 px-4">
                                                <div className="flex items-center gap-2">
                                                    <div className="w-full h-2 bg-[var(--bg-surface-2)] rounded-full overflow-hidden">
                                                        <div 
                                                            className="h-full bg-indigo-500" 
                                                            style={{ width: `${pct}%` }}
                                                        />
                                                    </div>
                                                    <span className="text-xs text-[var(--text-secondary)] w-10 text-right">{(pct ?? 0).toFixed(1)}%</span>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            )}
        </div>
    );
}
