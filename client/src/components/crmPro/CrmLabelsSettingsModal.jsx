import React, { useState } from 'react';
import { motion } from 'framer-motion';
import { Settings, X } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../../api';

// Modal para personalizar los textos del CRM -- 2 dic 2026, pedido
// explícito del dueño: "no decidas los nombres por mí, que sea
// configurable". Edita las 5 etiquetas de columna del Kanban y los
// nombres de canal mostrados en las tarjetas/drawer. Guarda overrides
// parciales en business_settings.crm_labels vía POST /api/crm/labels
// (ver server/services/crmLabelsService.js) -- un campo vacío vuelve
// a usar el default, nunca rompe los otros.
//
// Extraído con el mismo patrón visual que GeneralReportModal.jsx.
export default function CrmLabelsSettingsModal({ onClose, columnDefs, channelKeys, labels, onSaved }) {
  const [columnValues, setColumnValues] = useState(
    Object.fromEntries(columnDefs.map(c => [c.id, labels.columns?.[c.id] || '']))
  );
  const [channelValues, setChannelValues] = useState(
    Object.fromEntries(channelKeys.map(k => [k.id, labels.channels?.[k.id] || '']))
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    try {
      const res = await fetchJsonWithApiFallback('/api/crm/labels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ columns: columnValues, channels: channelValues })
      });
      if (!res.response.ok) throw new Error(res.data?.error || 'No se pudo guardar');
      onSaved({ columns: res.data.columns, channels: res.data.channels });
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.95 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.95 }}
        onClick={e => e.stopPropagation()}
        className="bg-white border border-slate-200 rounded-3xl shadow-2xl w-full max-w-lg max-h-[85vh] overflow-y-auto p-6 space-y-5"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Settings className="text-slate-500" size={20} />
            <h3 className="text-sm font-bold text-[#0F172A]">Personalizar nombres del CRM</h3>
          </div>
          <button onClick={onClose} aria-label="Cerrar" className="text-slate-400 hover:text-[#0F172A] transition-colors">
            <X size={18} />
          </button>
        </div>
        <p className="text-xs text-slate-400">Dejá un campo vacío para volver a usar el nombre de siempre.</p>

        <div>
          <p className="text-[11px] font-bold text-slate-500 mb-2">Columnas del tablero</p>
          <div className="space-y-2">
            {columnDefs.map(c => (
              <div key={c.id} className="flex items-center gap-2">
                <span className={`w-2 h-2 rounded-full shrink-0 ${c.accent}`} />
                <input
                  value={columnValues[c.id]}
                  onChange={(e) => setColumnValues(prev => ({ ...prev, [c.id]: e.target.value }))}
                  placeholder={c.label}
                  aria-label={`Nombre de la columna ${c.label}`}
                  maxLength={40}
                  className="flex-1 text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-[#F97316]"
                />
              </div>
            ))}
          </div>
        </div>

        <div>
          <p className="text-[11px] font-bold text-slate-500 mb-2">Nombres de canal</p>
          <div className="space-y-2">
            {channelKeys.map(ch => (
              <div key={ch.id} className="flex items-center gap-2">
                <input
                  value={channelValues[ch.id]}
                  onChange={(e) => setChannelValues(prev => ({ ...prev, [ch.id]: e.target.value }))}
                  placeholder={ch.label}
                  aria-label={`Nombre del canal ${ch.label}`}
                  maxLength={40}
                  className="flex-1 text-xs border border-slate-200 rounded-lg px-2.5 py-1.5 focus:outline-none focus:border-[#F97316]"
                />
              </div>
            ))}
          </div>
        </div>

        {error && <p className="text-[10px] text-red-500">{error}</p>}

        <div className="flex gap-2 pt-1">
          <button
            onClick={handleSave}
            disabled={saving}
            className="flex-1 px-3 py-2 rounded-xl text-xs font-semibold bg-[#F97316] text-white hover:bg-orange-600 disabled:opacity-50 transition-all"
          >
            {saving ? 'Guardando...' : 'Guardar'}
          </button>
          <button
            onClick={onClose}
            className="px-3 py-2 rounded-xl text-xs font-semibold text-slate-500 hover:bg-slate-100 transition-all"
          >
            Cancelar
          </button>
        </div>
      </motion.div>
    </motion.div>
  );
}
