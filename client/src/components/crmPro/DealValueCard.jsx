import React, { useState, useEffect } from 'react';
import { TrendingUp, Pencil, Save as SaveIcon } from 'lucide-react';
import { safeCurrency } from '../../utils/format';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../../api';

// "Valor Estimado" -- (leads en "Agendó llamada") × precio real promedio
// configurado por el propio tenant (business_settings.avg_deal_value,
// migración 36). Reusa el endpoint de settings ya usado por
// AppointmentsTab.jsx para currency/timezone. Nunca muestra un número
// inventado: si todavía no está configurado, pide el dato en vez de
// estimar solo.
//
// Extraído de CrmProTab.jsx (refactor de estructura, sin cambio de
// comportamiento) -- antes era leads.length * 150 (número inventado),
// corregido a este cálculo real. Este componente es autocontenido: carga
// y guarda su propio avg_deal_value, el padre solo le pasa cuántos leads
// convertidos hay.
export default function DealValueCard({ convertedCount }) {
  const [avgDealValue, setAvgDealValue] = useState(null);
  const [loadingDealValue, setLoadingDealValue] = useState(true);
  const [editingDealValue, setEditingDealValue] = useState(false);
  const [dealValueInput, setDealValueInput] = useState('');
  const [savingDealValue, setSavingDealValue] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingDealValue(true);
      try {
        const { data } = await fetchJsonWithApiFallback('/api/saas/appointments/settings', {
          headers: getAuthHeaders()
        });
        const val = data?.settings?.avg_deal_value;
        if (!cancelled) setAvgDealValue(val === null || val === undefined ? null : Number(val));
      } catch (e) {
        console.error('Error fetching avg deal value:', e.message);
      } finally {
        if (!cancelled) setLoadingDealValue(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const handleSaveDealValue = async () => {
    setSavingDealValue(true);
    try {
      const res = await fetchJsonWithApiFallback('/api/saas/appointments/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ avg_deal_value: dealValueInput })
      });
      if (!res.response.ok) throw new Error(res.data?.error || 'No se pudo guardar');
      setAvgDealValue(dealValueInput === '' ? null : Number(dealValueInput));
      setEditingDealValue(false);
    } catch (err) {
      alert('No se pudo guardar el valor promedio por cliente: ' + err.message);
    } finally {
      setSavingDealValue(false);
    }
  };

  return (
    <div className="p-5 rounded-2xl bg-white border border-slate-200 shadow-sm">
      <div className="flex items-center justify-between mb-3">
        <div className="flex items-center gap-3">
          <div className="p-2 rounded-lg bg-orange-50 text-[#F97316]">
            <TrendingUp size={18} />
          </div>
          <span className="text-xs font-semibold text-slate-500">Valor Estimado</span>
        </div>
        {!editingDealValue && !loadingDealValue && (
          <button
            onClick={() => { setDealValueInput(avgDealValue ?? ''); setEditingDealValue(true); }}
            title="Configurar precio promedio por cliente"
            aria-label="Configurar precio promedio por cliente"
            className="text-slate-400 hover:text-[#F97316] transition-colors"
          >
            <Pencil size={14} />
          </button>
        )}
      </div>
      {loadingDealValue ? (
        <h3 className="text-sm text-slate-400">Cargando...</h3>
      ) : editingDealValue ? (
        <div className="flex items-center gap-2">
          <input
            type="number"
            min="0"
            step="0.01"
            autoFocus
            value={dealValueInput}
            onChange={(e) => setDealValueInput(e.target.value)}
            placeholder="Precio promedio por cliente"
            className="w-full bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-sm text-[#0F172A] focus:outline-none focus:border-[#F97316]"
          />
          <button
            onClick={handleSaveDealValue}
            disabled={savingDealValue}
            title="Guardar"
            aria-label="Guardar precio promedio por cliente"
            className="p-2 rounded-lg bg-[#F97316] text-white hover:bg-orange-600 transition-all disabled:opacity-40 shrink-0"
          >
            <SaveIcon size={14} className={savingDealValue ? 'animate-pulse' : ''} />
          </button>
        </div>
      ) : avgDealValue === null ? (
        <button
          onClick={() => { setDealValueInput(''); setEditingDealValue(true); }}
          className="text-xs text-[#F97316] font-semibold hover:underline"
        >
          Configurar precio promedio por cliente →
        </button>
      ) : (
        <h3 className="text-2xl font-extrabold text-[#0F172A]">
          {safeCurrency(convertedCount * avgDealValue)}
        </h3>
      )}
    </div>
  );
}
