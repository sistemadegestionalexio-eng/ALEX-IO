import React, { useState, useEffect, useCallback } from 'react';
import { History, RefreshCw, RotateCcw, Archive, CheckCircle2 } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../api';
import { safeDateTime } from '../utils/format';

const STATUS_LABELS = {
    active: { label: 'Activa', cls: 'bg-emerald-900/40 text-emerald-400 border-emerald-500/30' },
    test: { label: 'Borrador', cls: 'bg-amber-900/40 text-amber-400 border-amber-500/30' },
    archived: { label: 'Archivada', cls: 'bg-slate-800 text-slate-500 border-slate-700' }
};

// 22 agosto 2026: el backend (POST/GET/PATCH /api/saas/prompt-versions*,
// server/services/promptService.js) ya existía completo -- tabla real,
// guardar/listar/promover/archivar -- pero ningún componente del frontend
// lo llamaba nunca (informe técnico del Prompt Wizard). Este panel lo
// conecta: PromptWizard.jsx ya guarda una versión real cada vez que se
// adopta un prompt generado; acá se ve el historial y se puede volver a
// una versión anterior con un click.
export default function PromptVersionHistory({ instanceId, onRestore }) {
    const [versions, setVersions] = useState([]);
    const [loading, setLoading] = useState(true);
    const [actingOn, setActingOn] = useState(null);

    const loadVersions = useCallback(async () => {
        if (!instanceId) { setLoading(false); return; }
        setLoading(true);
        try {
            const { response, data } = await fetchJsonWithApiFallback(`/api/saas/prompt-versions/${instanceId}`);
            if (response.ok) setVersions(data.versions || []);
        } catch (e) {
            console.error('[PromptVersionHistory] Error cargando versiones:', e);
        } finally {
            setLoading(false);
        }
    }, [instanceId]);

    useEffect(() => { loadVersions(); }, [loadVersions]);

    const handlePromote = async (version) => {
        setActingOn(version.id);
        try {
            const { response, data } = await fetchJsonWithApiFallback(`/api/saas/prompt-versions/${instanceId}/${version.id}/promote`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo restaurar esta versión');
            if (onRestore) onRestore(version.prompt_text);
            await loadVersions();
        } catch (e) {
            alert(e.message || 'No se pudo restaurar esta versión');
        } finally {
            setActingOn(null);
        }
    };

    const handleArchive = async (version) => {
        setActingOn(version.id);
        try {
            const { response, data } = await fetchJsonWithApiFallback(`/api/saas/prompt-versions/${instanceId}/${version.id}/archive`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json', ...getAuthHeaders() }
            });
            if (!response.ok) throw new Error(data?.error || 'No se pudo archivar');
            await loadVersions();
        } catch (e) {
            alert(e.message || 'No se pudo archivar esta versión');
        } finally {
            setActingOn(null);
        }
    };

    if (!instanceId) return null;

    return (
        <div className="rounded-3xl bg-slate-900 border border-white/5 shadow-2xl overflow-hidden">
            <div className="p-6 border-b border-white/5 bg-white/5 flex items-center justify-between">
                <div className="flex items-center gap-3">
                    <History size={16} className="text-indigo-400" />
                    <h2 className="text-xs font-black text-slate-400 uppercase tracking-[0.2em]">Historial de Versiones de Prompt</h2>
                </div>
                <button
                    onClick={loadVersions}
                    className="flex items-center gap-2 text-[10px] font-black text-slate-500 hover:text-white uppercase tracking-widest transition-all"
                >
                    <RefreshCw size={12} className={loading ? 'animate-spin' : ''} /> Actualizar
                </button>
            </div>

            <div className="p-6">
                {loading ? (
                    <div className="text-center py-6"><RefreshCw className="animate-spin text-indigo-500 mx-auto" size={20} /></div>
                ) : versions.length === 0 ? (
                    <p className="text-xs text-slate-500 italic text-center py-6">
                        Sin versiones guardadas todavía -- se crean automáticamente cada vez que generás un prompt con el Asistente de Prompt.
                    </p>
                ) : (
                    <div className="space-y-3">
                        {versions.map(v => {
                            const status = STATUS_LABELS[v.status] || STATUS_LABELS.test;
                            return (
                                <div key={v.id} className="p-4 rounded-2xl bg-black/20 border border-white/5 space-y-2">
                                    <div className="flex items-center justify-between flex-wrap gap-2">
                                        <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-widest border ${status.cls}`}>
                                            {v.status === 'active' && <CheckCircle2 size={10} className="inline mr-1 -mt-0.5" />}
                                            {status.label}
                                        </span>
                                        <span className="text-[9px] text-slate-600">{safeDateTime(v.updated_at || v.created_at)}</span>
                                    </div>
                                    <p className="text-[10px] text-slate-400 line-clamp-2 font-mono">{(v.prompt_text || '').slice(0, 180)}</p>
                                    <div className="flex items-center gap-2 pt-1">
                                        {v.status !== 'active' && (
                                            <button
                                                onClick={() => handlePromote(v)}
                                                disabled={actingOn === v.id}
                                                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-indigo-900/40 text-indigo-400 border border-indigo-500/30 text-[10px] font-black uppercase tracking-widest hover:bg-indigo-900/60 transition-all disabled:opacity-50"
                                            >
                                                <RotateCcw size={12} /> Usar esta versión
                                            </button>
                                        )}
                                        {v.status !== 'archived' && v.status !== 'active' && (
                                            <button
                                                onClick={() => handleArchive(v)}
                                                disabled={actingOn === v.id}
                                                className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 text-slate-400 border border-slate-700 text-[10px] font-black uppercase tracking-widest hover:bg-slate-700 transition-all disabled:opacity-50"
                                            >
                                                <Archive size={12} /> Archivar
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
        </div>
    );
}
