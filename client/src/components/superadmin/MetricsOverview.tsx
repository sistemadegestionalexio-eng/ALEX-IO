import React from 'react';

const MetricsOverview = ({ tenants = [], workers = [], aiCosts = [] }) => {
    // 1. Tenants Stats
    const activeTenants = tenants.filter(t => t.status === 'active').length;
    const blockedTenants = tenants.filter(t => t.status === 'blocked').length;
    
    // 2. Revenue estimation
    // Starter: $39, Pro: $147, Enterprise: $297
    const revenue = tenants.filter(t => t.status === 'active').reduce((acc, t) => {
        if (t.plan?.toUpperCase() === 'PRO') return acc + 147;
        if (t.plan?.toUpperCase() === 'ENTERPRISE') return acc + 297;
        return acc + 39; // Starter or free
    }, 0);

    // 3. AI Costs
    const totalAiCost = aiCosts.reduce((acc, c) => acc + parseFloat(c.cost_usd || 0), 0);

    // 4. Infrastructure fixed cost
    const infraCost = workers.length * 25 + 55; // $25 per worker + $55 for router/db approx (totaling 80 if 1 worker)

    const margin = revenue - totalAiCost - infraCost;

    return (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
            <div className="bg-slate-800 p-6 rounded-lg border border-slate-700 shadow-sm">
                <h3 className="text-slate-400 text-sm font-medium mb-1">Clientes Activos</h3>
                <div className="flex items-end gap-2">
                    <span className="text-3xl font-bold text-white">{activeTenants}</span>
                    <span className="text-xs text-red-400 mb-1">{blockedTenants} bloqueados</span>
                </div>
            </div>

            <div className="bg-slate-800 p-6 rounded-lg border border-slate-700 shadow-sm">
                <h3 className="text-slate-400 text-sm font-medium mb-1">Ingreso Recurrente</h3>
                <div className="flex items-end gap-2">
                    <span className="text-3xl font-bold text-emerald-400">${revenue}</span>
                    <span className="text-xs text-slate-500 mb-1">/mes</span>
                </div>
            </div>

            <div className="bg-slate-800 p-6 rounded-lg border border-slate-700 shadow-sm">
                <h3 className="text-slate-400 text-sm font-medium mb-1">Costo Operativo (IA + Infra)</h3>
                <div className="flex items-end gap-2">
                    <span className="text-3xl font-bold text-rose-400">
                        ${(totalAiCost + infraCost).toFixed(2)}
                    </span>
                    <span className="text-xs text-slate-500 mb-1">IA: ${totalAiCost.toFixed(2)}</span>
                </div>
            </div>

            <div className="bg-slate-800 p-6 rounded-lg border border-emerald-900 shadow-sm">
                <h3 className="text-slate-400 text-sm font-medium mb-1">Margen Neto Estimado</h3>
                <div className="flex items-end gap-2">
                    <span className="text-3xl font-bold text-white">${margin.toFixed(2)}</span>
                </div>
            </div>
        </div>
    );
};

export default MetricsOverview;
