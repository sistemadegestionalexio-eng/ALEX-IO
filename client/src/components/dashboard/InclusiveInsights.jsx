import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { Accessibility, Users, Eye, HelpCircle } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../../api';

export default function InclusiveInsights() {
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const fetchStats = async () => {
      try {
        setLoading(true);
        // 15 julio 2026: fetchJsonWithApiFallback devuelve { response, data },
        // no el body parseado directo -- "res" (el wrapper) siempre era
        // truthy, así que esto guardaba el wrapper entero como stats en vez
        // de los datos reales.
        const { data: res } = await fetchJsonWithApiFallback('/api/saas/inclusive-stats', {
          headers: getAuthHeaders()
        });
        if (res) {
          setStats(res);
        }
      } catch (err) {
        console.error('[InclusiveInsights] Error loading stats:', err);
      } finally {
        setLoading(false);
      }
    };
    fetchStats();
  }, []);

  if (loading) {
    return (
      <div className="bg-slate-900/50 border border-white/5 p-6 rounded-[3rem] animate-pulse h-48 flex items-center justify-center">
        <span className="text-xs text-slate-500 font-mono">Cargando ALEX Inclusive Stats...</span>
      </div>
    );
  }

  const total = stats?.total_users_analyzed || 0;
  const senior = stats?.senior_dual_count || 0;
  const pct = stats?.senior_pct || 0;

  return (
    <motion.div 
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      className="bg-slate-900 border border-white/5 p-8 rounded-[3rem] flex flex-col justify-between relative overflow-hidden group hover:border-indigo-500/20 transition-all duration-500"
    >
      {/* Decorative gradient overlay */}
      <div className="absolute -right-16 -top-16 w-36 h-36 bg-indigo-500/10 rounded-full blur-3xl pointer-events-none group-hover:bg-indigo-500/20 transition-all duration-500" />

      <div className="space-y-6">
        <div className="flex justify-between items-start">
          <div className="flex items-center gap-4">
            <div className="p-3.5 bg-indigo-500/10 text-indigo-400 rounded-2xl group-hover:scale-110 transition-transform duration-500 border border-indigo-500/20">
              <Accessibility size={24} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 bg-indigo-500/20 text-indigo-400 border border-indigo-500/30 rounded text-[9px] font-black uppercase tracking-widest">
                  ALEX Inclusive
                </span>
              </div>
              <h3 className="text-lg font-black text-white mt-1 tracking-tight uppercase italic">Accesibilidad Silenciosa</h3>
            </div>
          </div>
        </div>

        {/* Stats Grid */}
        <div className="grid grid-cols-2 gap-4">
          <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
            <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest block">Usuarios Analizados</span>
            <span className="text-xl font-black text-white mt-1 block font-mono">{total}</span>
          </div>
          <div className="bg-white/5 p-4 rounded-2xl border border-white/5">
            <span className="text-[9px] font-black text-slate-500 uppercase tracking-widest block">Perfil Senior Activo</span>
            <div className="flex items-baseline gap-2 mt-1">
              <span className="text-xl font-black text-indigo-400 font-mono">{senior}</span>
              <span className="text-[10px] text-slate-500 font-mono">({pct}%)</span>
            </div>
          </div>
        </div>

        {/* Informative text */}
        <div className="p-4 rounded-2xl bg-indigo-500/5 border border-indigo-500/10 text-[11px] text-indigo-300 leading-relaxed">
          ♿ <strong>Adaptación Activa:</strong> Se detectan en silencio patrones de presbiacusia y artritis táctil (mensajes cortos, pausas y typos). La interfaz web y el flujo de WhatsApp se ajustan automáticamente con tipografías ampliadas, alto contraste y respuestas rápidas.
        </div>
      </div>
    </motion.div>
  );
}
