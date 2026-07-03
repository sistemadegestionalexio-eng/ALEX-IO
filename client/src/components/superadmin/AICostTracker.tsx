import React from 'react';

const AICostTracker = ({ aiCosts }) => {
    // Determine the expected revenue based on plan
    const getPlanRevenue = (plan) => {
        const p = (plan || '').toUpperCase();
        if (p === 'PRO') return 147;
        if (p === 'ENTERPRISE') return 297;
        if (p === 'STARTER') return 39;
        return 0; // FREE
    };

    return (
        <div className="bg-slate-800 rounded-lg border border-slate-700 p-6">
            <h3 className="text-lg font-bold text-white mb-4">Monitor de Costos IA por Cliente</h3>
            
            <div className="overflow-x-auto">
                <table className="w-full text-left text-sm text-slate-300">
                    <thead className="bg-slate-900 text-slate-400">
                        <tr>
                            <th className="px-4 py-2">Cliente</th>
                            <th className="px-4 py-2">Plan (Ingreso)</th>
                            <th className="px-4 py-2">Costo IA</th>
                            <th className="px-4 py-2">Tokens</th>
                            <th className="px-4 py-2 text-right">Margen</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-700">
                        {aiCosts.map(c => {
                            const rev = getPlanRevenue(c.plan);
                            const cost = parseFloat(c.cost_usd || 0);
                            const margin = rev - cost;
                            const isDeficit = rev > 0 && cost > (rev * 0.4); // Warn if cost > 40% of revenue
                            
                            return (
                                <tr key={c.tenant_id} className={`hover:bg-slate-750 ${isDeficit ? 'bg-red-900/10' : ''}`}>
                                    <td className="px-4 py-2 font-medium text-white">{c.nombre}</td>
                                    <td className="px-4 py-2 text-xs text-blue-400">
                                        {c.plan} <span className="text-slate-500">(${rev})</span>
                                    </td>
                                    <td className={`px-4 py-2 font-bold ${isDeficit ? 'text-red-400' : 'text-slate-300'}`}>
                                        ${cost.toFixed(4)}
                                    </td>
                                    <td className="px-4 py-2 text-xs text-slate-500">{(c.tokens ?? 0).toLocaleString()}</td>
                                    <td className="px-4 py-2 text-right">
                                        <span className={`px-2 py-1 rounded text-xs font-bold ${margin > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                                            ${margin.toFixed(2)}
                                        </span>
                                    </td>
                                </tr>
                            );
                        })}
                        {aiCosts.length === 0 && (
                            <tr><td colSpan="5" className="text-center py-6 text-slate-500">No hay datos de costos IA.</td></tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
};

export default AICostTracker;
