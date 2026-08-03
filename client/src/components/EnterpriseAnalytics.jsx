import { safeNumber, safePercent, safeCurrency } from '../utils/format';
import React, { useState, useEffect } from 'react';
import { 
  BarChart3, 
  TrendingUp, 
  Zap, 
  Target, 
  Users, 
  DollarSign,
  ShieldCheck,
  Cpu,
  Sparkles
} from 'lucide-react';
import api from '../services/api';

const EnterpriseAnalytics = ({ tenantId }) => {
  const [telemetry, setTelemetry] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [report, setReport] = useState(null);
  const [loadingReport, setLoadingReport] = useState(true);
  const [topLeads, setTopLeads] = useState([]);
  const [loadingLeads, setLoadingLeads] = useState(true);

  const timeAgo = (isoString) => {
    if (!isoString) return '';
    const diffMs = Date.now() - new Date(isoString).getTime();
    const mins = Math.floor(diffMs / 60000);
    if (mins < 1) return 'ahora';
    if (mins < 60) return `hace ${mins}m`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `hace ${hours}h`;
    return `hace ${Math.floor(hours / 24)}d`;
  };

  useEffect(() => {
    const fetchTopLeads = async () => {
      try {
        setLoadingLeads(true);
        const res = await api.get('/api/saas/top-intent-leads');
        setTopLeads(res.data?.leads || []);
      } catch (err) {
        console.error('Error fetching top intent leads:', err);
        setTopLeads([]);
      } finally {
        setLoadingLeads(false);
      }
    };

    fetchTopLeads();

    const fetchTelemetry = async () => {
      try {
        setLoading(true);
        const res = await api.get('/api/saas/telemetry/stats?days=30');
        // Sort telemetry chronologically for the chart
        const sortedData = (res.data || []).sort((a, b) => new Date(a.day) - new Date(b.day));
        setTelemetry(sortedData);
        setError(null);
      } catch (err) {
        console.error('Error fetching telemetry:', err);
        setError('No se pudieron cargar las métricas de telemetría.');
      } finally {
        setLoading(false);
      }
    };

    const fetchReport = async () => {
      try {
        setLoadingReport(true);
        const res = await api.get('/api/saas/conversation-analyses/report');
        if (res.data?.success) {
          setReport(res.data.report);
        }
      } catch (err) {
        console.error('Error fetching weekly report:', err);
      } finally {
        setLoadingReport(false);
      }
    };

    fetchTelemetry();
    fetchReport();
  }, [tenantId]);

  // Aggregate stats from the retrieved telemetry list
  const totalMessages = telemetry.reduce((sum, d) => sum + (d.total_messages || 0), 0);
  const totalTokens = telemetry.reduce((sum, d) => sum + (d.total_tokens || 0), 0);
  const totalCost = telemetry.reduce((sum, d) => sum + (Number(d.cost_usd) || 0), 0);
  const avgLatency = telemetry.length > 0 
    ? Math.round(telemetry.reduce((sum, d) => sum + (d.avg_latency_ms || 0), 0) / telemetry.length) 
    : 0;

  // Custom SVG Area Chart Helper
  const getSvgCoordinates = (width, height, padding) => {
    if (telemetry.length === 0) return { linePath: '', areaPath: '', points: [] };
    
    const maxVal = Math.max(...telemetry.map(d => d.total_messages || 0), 10);
    const stepX = (width - padding * 2) / (telemetry.length - 1 || 1);
    
    const points = telemetry.map((d, i) => {
      const x = padding + i * stepX;
      const y = height - padding - (((d.total_messages || 0) / maxVal) * (height - padding * 2));
      return { x, y, day: d.day, val: d.total_messages };
    });

    const linePath = points.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
    
    const firstX = padding;
    const lastX = width - padding;
    const bottomY = height - padding;
    const areaPath = `${linePath} L ${lastX} ${bottomY} L ${firstX} ${bottomY} Z`;

    return { linePath, areaPath, points };
  };

  const chartWidth = 600;
  const chartHeight = 200;
  const chartPadding = 20;
  const { linePath, areaPath, points } = getSvgCoordinates(chartWidth, chartHeight, chartPadding);

  return (
    <div className="p-6 space-y-8 animate-in fade-in duration-500">
      <div className="flex justify-between items-end">
        <div>
          <h2 className="text-3xl font-bold bg-gradient-to-r from-blue-400 to-emerald-400 bg-clip-text text-transparent">
            Intelligence Overview
          </h2>
          <p className="text-slate-400 mt-1">Real-time performance and usage metrics from your bots.</p>
        </div>
        <div className="flex gap-2">
          <span className="px-3 py-1 bg-blue-500/10 text-blue-400 rounded-full text-xs font-mono border border-blue-500/20">
            {loading ? 'Sincronizando...' : 'Live Feed: Active'}
          </span>
        </div>
      </div>

      {/* Hero Stats */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Conversations (30d)', value: safeNumber(totalMessages, 0), icon: Users, color: 'text-blue-400' },
          { label: 'Total Tokens (30d)', value: safeNumber(totalTokens, 0), icon: ShieldCheck, color: 'text-emerald-400' },
          { label: 'Avg Latency (30d)', value: `${avgLatency}ms`, icon: Zap, color: 'text-amber-400' },
          { label: 'AI Cost (30d)', value: safeCurrency(totalCost), icon: DollarSign, color: 'text-rose-400' },
        ].map((stat, i) => (
          <div key={i} className="bg-slate-900 border border-white/5 p-6 rounded-2xl hover:border-blue-500/30 transition-all group">
            <div className="flex justify-between items-start">
              <div className={`p-2 rounded-lg bg-slate-800 ${stat.color} group-hover:scale-110 transition-transform`}>
                <stat.icon size={20} />
              </div>
              <TrendingUp size={16} className="text-emerald-500" />
            </div>
            <div className="mt-4">
              <p className="text-slate-400 text-sm font-medium">{stat.label}</p>
              <h3 className="text-2xl font-bold text-white mt-1">{stat.value}</h3>
            </div>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Real Dynamic Area Chart */}
        <div className="lg:col-span-2 bg-slate-900/50 border border-white/5 p-6 rounded-2xl flex flex-col justify-between">
          <div className="flex items-center justify-between mb-4">
            <div className="flex items-center gap-2">
              <BarChart3 className="text-blue-400" size={20} />
              <h3 className="text-lg font-semibold text-white">Daily Traffic (Messages)</h3>
            </div>
            <span className="text-[10px] text-slate-500 font-mono">LAST 30 DAYS</span>
          </div>

          <div className="flex-1 w-full flex items-center justify-center min-h-[180px]">
            {loading ? (
              <span className="text-slate-500 text-sm">Cargando datos de telemetría...</span>
            ) : error ? (
              <span className="text-rose-500 text-sm">{error}</span>
            ) : telemetry.length === 0 ? (
              <div className="text-center space-y-2">
                <p className="text-slate-500 text-sm">No hay mensajes registrados aún en este periodo.</p>
                <p className="text-xs text-slate-600">Las métricas se reflejarán a medida que los bots respondan chats.</p>
              </div>
            ) : (
              <svg viewBox={`0 0 ${chartWidth} ${chartHeight}`} className="w-full h-full">
                <defs>
                  <linearGradient id="chartGradient" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.4" />
                    <stop offset="100%" stopColor="#3b82f6" stopOpacity="0.0" />
                  </linearGradient>
                </defs>
                {/* Shaded Area */}
                <path d={areaPath} fill="url(#chartGradient)" />
                {/* Stroke Line */}
                <path d={linePath} fill="none" stroke="#3b82f6" strokeWidth="2.5" strokeLinecap="round" />
                {/* Data Points */}
                {points.map((p, i) => (
                  <g key={i} className="group/point">
                    <circle 
                      cx={p.x} 
                      cy={p.y} 
                      r="4" 
                      fill="#1e293b" 
                      stroke="#3b82f6" 
                      strokeWidth="2" 
                      className="transition-all hover:r-6 cursor-pointer"
                    />
                    <title>{`${p.day}: ${p.val} msgs`}</title>
                  </g>
                ))}
              </svg>
            )}
          </div>
          <div className="flex justify-between mt-2 text-[10px] text-slate-500 font-mono">
            {telemetry.length > 0 ? (
              <>
                <span>{telemetry[0].day}</span>
                <span>{telemetry[telemetry.length - 1].day}</span>
              </>
            ) : (
              <>
                <span>Hace 30 días</span>
                <span>Hoy</span>
              </>
            )}
          </div>
        </div>

        {/* Lead Intelligence */}
        <div className="bg-slate-900/50 border border-white/5 p-6 rounded-2xl flex flex-col">
          <div className="flex items-center gap-2 mb-6">
            <Target className="text-rose-400" size={20} />
            <h3 className="text-lg font-semibold text-white">Top Intent Leads</h3>
          </div>
          <div className="space-y-4 flex-1">
            {loadingLeads ? (
              <p className="text-slate-500 text-sm text-center py-8">Cargando leads...</p>
            ) : topLeads.length === 0 ? (
              <div className="text-center py-8 space-y-2">
                <p className="text-slate-500 text-sm">Todavía no hay leads con score calculado.</p>
                <p className="text-xs text-slate-600">Aparecerán acá a medida que tus clientes conversen con el bot.</p>
              </div>
            ) : (
              topLeads.map((lead, i) => (
                <div key={i} className="flex items-center justify-between p-3 bg-white/5 rounded-xl border border-white/5">
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center text-[10px] font-bold">
                      {lead.name.slice(0, 3)}
                    </div>
                    <div>
                      <p className="text-sm font-medium text-white">{lead.name}</p>
                      <p className="text-[10px] text-slate-500">{timeAgo(lead.lastMessageAt)}</p>
                    </div>
                  </div>
                  <div className="text-right">
                    <p className="text-emerald-400 text-xs font-bold">{safeNumber(lead.score * 100, 0)}%</p>
                    <div className="w-12 h-1 bg-slate-800 rounded-full mt-1 overflow-hidden">
                      <div className="h-full bg-emerald-500" style={{ width: `${lead.score * 100}%` }} />
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
          <button className="mt-6 w-full py-2 bg-white/5 hover:bg-white/10 text-white rounded-xl text-sm transition-colors border border-white/5">
            View All Leads
          </button>
        </div>
      </div>

      {/* Módulo Predictivo: Reporte Semanal */}
      {report && report.total > 0 && (
        <div className="bg-slate-900 border border-white/5 p-6 rounded-2xl space-y-6">
          <div className="flex justify-between items-center">
            <div className="flex items-center gap-2">
              <Sparkles className="text-amber-400 animate-pulse" size={20} />
              <h3 className="text-lg font-semibold text-white">Reporte Predictivo Semanal</h3>
            </div>
            <button 
              onClick={() => window.print()} 
              className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-xs font-bold transition-all border-none cursor-pointer"
            >
              Exportar / Imprimir Reporte
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div className="p-4 rounded-xl bg-white/5 border border-white/5">
              <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest block">Chats Analizados (7d)</span>
              <span className="text-2xl font-black text-white mt-1 block">{report.total}</span>
            </div>
            <div className="p-4 rounded-xl bg-white/5 border border-white/5">
              <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest block">Probabilidad Promedio de Cierre</span>
              <span className="text-2xl font-black text-emerald-400 mt-1 block">{report.avgCloseProbability}%</span>
            </div>
            <div className="p-4 rounded-xl bg-white/5 border border-white/5">
              <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest block">Distribución de Temperatura</span>
              <div className="flex gap-3 mt-1.5 text-xs font-bold font-mono">
                <span className="text-red-400">🔥 Hot: {report.temperatureDistribution?.hot || 0}</span>
                <span className="text-amber-400">⚡ Warm: {report.temperatureDistribution?.warm || 0}</span>
                <span className="text-blue-400">❄️ Cold: {report.temperatureDistribution?.cold || 0}</span>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Objeciones */}
            <div className="p-5 rounded-xl bg-white/5 border border-white/5 space-y-4">
              <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest">Top Objeciones Detectadas</h4>
              {Object.keys(report.topObjections || {}).length === 0 ? (
                <p className="text-xs text-slate-500 italic">No se registraron objeciones en este periodo.</p>
              ) : (
                <div className="space-y-2">
                  {Object.entries(report.topObjections || {}).map(([type, count], idx) => (
                    <div key={idx} className="flex justify-between items-center text-xs">
                      <span className="text-slate-300 font-medium capitalize">{type === 'price' ? 'precio' : type === 'trust' ? 'confianza' : type === 'shipping' ? 'envío' : type === 'timing' ? 'tiempo' : type}</span>
                      <span className="px-2 py-0.5 bg-slate-800 text-white rounded font-mono font-bold">{count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Fugas del Funnel */}
            <div className="p-5 rounded-xl bg-white/5 border border-white/5 space-y-4">
              <h4 className="text-xs font-black text-slate-400 uppercase tracking-widest">Puntos de Abandono (Fugas)</h4>
              {Object.keys(report.funnelDropouts || {}).length === 0 ? (
                <p className="text-xs text-slate-500 italic">No hay datos de abandono disponibles.</p>
              ) : (
                <div className="space-y-2">
                  {Object.entries(report.funnelDropouts || {}).map(([stage, count], idx) => (
                    <div key={idx} className="flex justify-between items-center text-xs">
                      <span className="text-slate-300 font-medium capitalize">
                        {stage === 'greeting' ? 'Saludo' : stage === 'price_reveal' ? 'Revelación de Precio' : stage === 'closing' ? 'Cierre de Venta' : stage === 'qualification' ? 'Calificación' : stage === 'product_presentation' ? 'Presentación de Producto' : stage}
                      </span>
                      <span className="px-2 py-0.5 bg-red-500/10 text-red-400 rounded font-mono font-bold border border-red-500/20">{count}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Autonomous Status */}
      <div className="bg-gradient-to-r from-blue-600/10 to-indigo-600/10 border border-blue-500/20 p-4 rounded-2xl flex items-center gap-4">
        <div className="relative">
          <Cpu className="text-blue-400 animate-pulse" size={24} />
          <div className="absolute -top-1 -right-1 w-2 h-2 bg-emerald-500 rounded-full" />
        </div>
        <div className="flex-1">
          <p className="text-sm font-semibold text-white">Autonomous Agents Active</p>
          <p className="text-xs text-slate-400">Optimizer is currently scaling Gemini-1.5-Flash for 85% of traffic.</p>
        </div>
        <button className="text-blue-400 text-xs font-bold hover:underline">
          View Audit Logs
        </button>
      </div>
    </div>
  );
};

export default EnterpriseAnalytics;
