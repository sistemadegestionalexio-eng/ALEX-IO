import React, { useState, useEffect } from 'react';
import { FileText, CheckCircle, Clock, XCircle, ExternalLink, Plus } from 'lucide-react';
import api from '../../api';

export default function MetaTemplates() {
    const [templates, setTemplates] = useState([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        // En un MVP simulamos la carga, idealmente llama a /api/meta/templates
        setTimeout(() => {
            setTemplates([
                { id: '1', name: 'bienvenida_cliente', status: 'approved', language: 'es', category: 'MARKETING', created_at: new Date().toISOString() },
                { id: '2', name: 'recordatorio_pago', status: 'pending', language: 'es', category: 'UTILITY', created_at: new Date().toISOString() },
                { id: '3', name: 'promocion_verano', status: 'rejected', language: 'es', category: 'MARKETING', created_at: new Date(Date.now() - 86400000).toISOString() }
            ]);
            setLoading(false);
        }, 800);
    }, []);

    const StatusBadge = ({ status }) => {
        switch (status) {
            case 'approved': return <span className="flex items-center gap-1 text-xs font-bold text-emerald-400 bg-emerald-900/30 px-2 py-1 rounded border border-emerald-800"><CheckCircle size={12}/> Aprobada</span>;
            case 'pending': return <span className="flex items-center gap-1 text-xs font-bold text-amber-400 bg-amber-900/30 px-2 py-1 rounded border border-amber-800"><Clock size={12}/> En Revisión</span>;
            case 'rejected': return <span className="flex items-center gap-1 text-xs font-bold text-red-400 bg-red-900/30 px-2 py-1 rounded border border-red-800"><XCircle size={12}/> Rechazada</span>;
            default: return null;
        }
    };

    if (loading) return <div className="p-8 text-slate-400 text-center">Cargando plantillas...</div>;

    return (
        <div className="max-w-5xl mx-auto p-6">
            <div className="flex justify-between items-center mb-6">
                <div>
                    <h2 className="text-2xl font-black text-white flex items-center gap-2">
                        <FileText className="text-blue-500" /> Plantillas de Meta
                    </h2>
                    <p className="text-sm text-slate-400 mt-1">Gestiona los mensajes pre-aprobados para iniciar conversaciones o campañas.</p>
                </div>
                <button className="bg-blue-600 hover:bg-blue-500 text-white font-bold py-2 px-4 rounded-lg flex items-center gap-2 transition-colors text-sm">
                    <Plus size={16} /> Sincronizar Plantillas
                </button>
            </div>

            <div className="bg-blue-900/20 border border-blue-900/50 rounded-xl p-4 mb-6 flex items-start gap-3">
                <ExternalLink className="text-blue-400 flex-shrink-0 mt-0.5" size={18} />
                <div className="text-sm text-blue-200">
                    <p className="font-bold text-blue-300 mb-1">Importante sobre las plantillas</p>
                    <p>La creación y edición de plantillas debe realizarse directamente en el <a href="https://business.facebook.com/wa/manage/message-templates/" target="_blank" rel="noreferrer" className="text-blue-400 underline hover:text-blue-300 font-bold">Administrador de WhatsApp de Meta</a>. Una vez creadas allá, sincronízalas aquí para usarlas en tus envíos masivos.</p>
                </div>
            </div>

            <div className="bg-slate-900 border border-slate-700 rounded-xl overflow-hidden">
                <table className="w-full text-left text-sm text-slate-400">
                    <thead className="bg-slate-800/80 text-slate-300 border-b border-slate-700">
                        <tr>
                            <th className="px-6 py-4 font-bold">Nombre de Plantilla</th>
                            <th className="px-6 py-4 font-bold">Categoría</th>
                            <th className="px-6 py-4 font-bold">Idioma</th>
                            <th className="px-6 py-4 font-bold">Estado en Meta</th>
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-800">
                        {templates.map(t => (
                            <tr key={t.id} className="hover:bg-slate-800/30 transition-colors">
                                <td className="px-6 py-4 font-mono text-white">{t.name}</td>
                                <td className="px-6 py-4">{t.category}</td>
                                <td className="px-6 py-4 uppercase">{t.language}</td>
                                <td className="px-6 py-4">
                                    <StatusBadge status={t.status} />
                                </td>
                            </tr>
                        ))}
                        {templates.length === 0 && (
                            <tr>
                                <td colSpan="4" className="px-6 py-12 text-center text-slate-500">
                                    No tienes plantillas sincronizadas.
                                </td>
                            </tr>
                        )}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
