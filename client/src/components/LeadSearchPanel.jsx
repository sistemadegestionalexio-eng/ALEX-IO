import React, { useState, useEffect, useCallback } from 'react';
import { Search, MapPin, Linkedin, Lock, Loader, AlertTriangle } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';

/**
 * Buscador de Leads (21 octubre 2026) -- feature de plan PRO/ENTERPRISE
 * (ver server/utils/leadSearchGate.js), 2 modos:
 *  - "maps": Google Places API (oficial), con 50 leads gratis de por vida.
 *  - "linkedin": Apify/LinkedIn (API no oficial), solo con créditos ya
 *    comprados -- y sin teléfono, así que no se puede importar a una
 *    campaña de WhatsApp (se avisa explícito en el panel).
 * Se monta dentro de BroadcastCampaign.jsx, mismo contexto de
 * `selectedBot` (instanceId) que ya usa el import de CSV.
 */
export default function LeadSearchPanel({ selectedBot, onImported }) {
    const [status, setStatus] = useState(null);
    const [loadingStatus, setLoadingStatus] = useState(true);
    const [mode, setMode] = useState('maps');
    const [query, setQuery] = useState('');
    const [location, setLocation] = useState('');
    const [searching, setSearching] = useState(false);
    const [results, setResults] = useState([]);
    const [selected, setSelected] = useState(new Set());
    const [error, setError] = useState('');
    const [truncatedWarning, setTruncatedWarning] = useState(false);
    const [importing, setImporting] = useState(false);

    const fetchStatus = useCallback(async () => {
        try {
            const { data } = await fetchJsonWithApiFallback('/api/saas/lead-search/status', { headers: getAuthHeaders() });
            setStatus(data);
        } catch {
            // noop -- se muestra bloqueado por default si no se puede confirmar el plan
        } finally {
            setLoadingStatus(false);
        }
    }, []);

    useEffect(() => { fetchStatus(); }, [fetchStatus]);

    const toggleSelected = (idx) => {
        setSelected((prev) => {
            const next = new Set(prev);
            if (next.has(idx)) next.delete(idx); else next.add(idx);
            return next;
        });
    };

    const handleSearch = async () => {
        if (!query.trim()) return;
        setSearching(true);
        setError('');
        setResults([]);
        setSelected(new Set());
        setTruncatedWarning(false);
        try {
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/lead-search/search', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ mode, query: query.trim(), location: location.trim() })
            });
            if (!response.ok) {
                setError(data?.error || 'No se pudo buscar.');
                return;
            }
            const found = data.results || [];
            setResults(found);
            setTruncatedWarning(!!data.truncated);
            setSelected(new Set(found.map((r, i) => (r.phone ? i : null)).filter((i) => i !== null)));
            fetchStatus();
        } catch {
            setError('Fallo de conexión al buscar.');
        } finally {
            setSearching(false);
        }
    };

    const handleImport = async () => {
        const chosen = results.filter((r, i) => selected.has(i) && r.phone);
        if (chosen.length === 0) return;
        if (!selectedBot || selectedBot === 'all') {
            alert('Elegí un Bot Origen específico (arriba, en el filtro de Campaña) antes de importar.');
            return;
        }
        setImporting(true);
        try {
            const leads = chosen.map((r) => ({ phone: r.phone, name: r.name, tags: [mode === 'maps' ? 'Lead_Maps' : 'Lead_LinkedIn'] }));
            const { response, data } = await fetchJsonWithApiFallback('/api/saas/leads/bulk', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
                body: JSON.stringify({ leads, instanceId: selectedBot })
            });
            if (response.ok) {
                alert(`Importados ${data.count} leads.`);
                setResults((prev) => prev.filter((_, i) => !selected.has(i)));
                setSelected(new Set());
                onImported?.();
            } else {
                alert(`Error: ${data.error}`);
            }
        } catch {
            alert('Fallo de conexión al importar.');
        } finally {
            setImporting(false);
        }
    };

    if (loadingStatus) {
        return (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 text-center">
                <Loader className="animate-spin text-fuchsia-400 mx-auto" size={20} />
            </div>
        );
    }

    if (!status?.allowedByPlan) {
        return (
            <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden opacity-80">
                <div className="p-4 flex items-center gap-4">
                    <div className="p-2.5 rounded-xl bg-slate-800 text-slate-500"><Lock size={18} /></div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h2 className="text-xs font-bold text-slate-300">Buscador de Leads</h2>
                            <span className="px-2 py-0.5 rounded-full text-[9px] font-semibold bg-slate-800 text-slate-500 border border-slate-700">Bloqueado</span>
                        </div>
                        <p className="text-xs text-slate-500 mt-1">Disponible en los planes Pro y Enterprise.</p>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div className="bg-slate-900 border border-slate-800 rounded-2xl overflow-hidden">
            <div className="p-4 border-b border-slate-800 bg-slate-900/30 flex items-center justify-between flex-wrap gap-2">
                <div className="flex items-center gap-2">
                    <Search size={16} className="text-fuchsia-400" />
                    <span className="text-sm font-bold text-slate-200">Buscador de Leads</span>
                </div>
                <div className="text-[10px] text-slate-500">
                    {status.freeLeadsRemaining > 0
                        ? `${status.freeLeadsRemaining} leads gratis restantes`
                        : `${status.creditsBalance} créditos disponibles`}
                </div>
            </div>

            <div className="p-5 space-y-4">
                <div className="flex gap-2">
                    <button
                        onClick={() => { setMode('maps'); setResults([]); setError(''); }}
                        className={`flex-1 flex items-center justify-center gap-1.5 text-xs font-bold py-2 rounded-lg border transition-all ${mode === 'maps' ? 'bg-fuchsia-500/10 border-fuchsia-500/40 text-fuchsia-300' : 'bg-slate-950 border-slate-700 text-slate-400'}`}
                    >
                        <MapPin size={13} /> Negocios locales
                    </button>
                    <button
                        onClick={() => { setMode('linkedin'); setResults([]); setError(''); }}
                        className={`flex-1 flex items-center justify-center gap-1.5 text-xs font-bold py-2 rounded-lg border transition-all ${mode === 'linkedin' ? 'bg-indigo-500/10 border-indigo-500/40 text-indigo-300' : 'bg-slate-950 border-slate-700 text-slate-400'}`}
                    >
                        <Linkedin size={13} /> Perfiles profesionales
                    </button>
                </div>

                {mode === 'linkedin' && (
                    <p className="text-[10px] text-amber-400/80 bg-amber-500/5 border border-amber-500/20 rounded-lg p-2">
                        LinkedIn no expone teléfono en búsqueda pública -- estos resultados no se pueden importar a una campaña de WhatsApp. Sirven para otro canal (email).
                    </p>
                )}

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={mode === 'maps' ? 'Rubro (ej. dentista)' : 'Cargo/industria (ej. gerente de RRHH)'}
                        className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-slate-200 focus:border-fuchsia-500 outline-none"
                    />
                    {mode === 'maps' && (
                        <input
                            value={location}
                            onChange={(e) => setLocation(e.target.value)}
                            placeholder="Ciudad/zona (ej. Palermo, Buenos Aires)"
                            className="w-full bg-slate-950 border border-slate-700 rounded-lg p-2 text-xs text-slate-200 focus:border-fuchsia-500 outline-none"
                        />
                    )}
                </div>

                <button
                    onClick={handleSearch}
                    disabled={searching || !query.trim()}
                    className="w-full flex items-center justify-center gap-2 text-xs font-bold py-2.5 rounded-lg bg-fuchsia-600 hover:bg-fuchsia-500 disabled:opacity-50 text-white transition-all"
                >
                    {searching ? <Loader size={14} className="animate-spin" /> : <Search size={14} />}
                    {searching ? 'Buscando...' : 'Buscar'}
                </button>

                {error && (
                    <p className="text-[11px] text-red-400 bg-red-500/5 border border-red-500/20 rounded-lg p-2 flex items-center gap-1.5">
                        <AlertTriangle size={12} /> {error}
                    </p>
                )}

                {truncatedWarning && (
                    <p className="text-[10px] text-amber-400/80">Se encontraron más resultados de los que tu cuota/créditos cubren -- se muestran solo los que se pudieron pagar.</p>
                )}

                {results.length > 0 && (
                    <div className="border border-slate-800 rounded-lg overflow-hidden">
                        <table className="w-full text-xs">
                            <thead className="bg-slate-950 text-slate-500">
                                <tr>
                                    <th className="p-2 text-left w-6"></th>
                                    <th className="p-2 text-left">Nombre</th>
                                    <th className="p-2 text-left">Teléfono</th>
                                    <th className="p-2 text-left">Web/Email</th>
                                </tr>
                            </thead>
                            <tbody>
                                {results.map((r, i) => (
                                    <tr key={i} className="border-t border-slate-800">
                                        <td className="p-2">
                                            <input type="checkbox" disabled={!r.phone} checked={selected.has(i)} onChange={() => toggleSelected(i)} />
                                        </td>
                                        <td className="p-2 text-slate-200">{r.name}</td>
                                        <td className="p-2 text-slate-400">
                                            {r.phone || <span className="text-slate-600 italic">sin teléfono</span>}
                                        </td>
                                        <td className="p-2 text-slate-400 truncate max-w-[180px]">{r.website || r.email || '-'}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <div className="p-2 bg-slate-950 flex justify-end">
                            <button
                                onClick={handleImport}
                                disabled={importing || selected.size === 0}
                                className="text-xs font-bold px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-50 text-white transition-all"
                            >
                                {importing ? 'Importando...' : `Importar seleccionados (${selected.size})`}
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
