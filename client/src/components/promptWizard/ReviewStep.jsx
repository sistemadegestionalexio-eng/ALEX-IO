import React from 'react';
import { Sparkles, Wand2, Loader } from 'lucide-react';

// Paso final de revisión + botón "Generar Prompt con IA" -- extraído de
// PromptWizard.jsx (refactor puro de estructura, sin cambio de
// comportamiento ni de copy).
export default function ReviewStep({ answers, generating, onGenerate }) {
    return (
        <div className="space-y-4">
            <h3 className="text-lg font-bold flex items-center gap-2">
                <Sparkles size={20} className="text-purple-400" /> Revisar y Generar
            </h3>
            <div className="bg-slate-900 rounded-lg p-4 space-y-2 text-sm">
                <p><span className="text-slate-400">Negocio:</span> <span className="text-white">{answers.businessName || '-'}</span></p>
                <p><span className="text-slate-400">Tipo:</span> <span className="text-white">{answers.businessType || '-'}</span></p>
                <p><span className="text-slate-400">Objetivo:</span> <span className="text-white">{answers.objective || '-'}</span></p>
                <p><span className="text-slate-400">Tono:</span> <span className="text-white">{answers.tone || '-'} ({answers.formality})</span></p>
                <p><span className="text-slate-400">FAQs:</span> <span className="text-white">{answers.faqs.filter(f => f.question.trim()).length} preguntas</span></p>
                <p><span className="text-slate-400">Reglas:</span> <span className="text-white">{answers.limits?.length || 0} límites</span></p>
                <p><span className="text-slate-400">Precio:</span> <span className="text-white">{answers.pricing ? (answers.pricing === 'No, siempre se cotiza a medida' ? 'A medida (sin monto)' : (answers.pricingFixedDetail || answers.pricingFromDetail || answers.pricing)) : 'No confirmado -- el bot no va a inventar uno'}</span></p>
                <p><span className="text-slate-400">Promoción activa:</span> <span className="text-white">{answers.promo === 'Sí' ? (answers.promoDetail || 'Sí (sin detalle)') : 'No'}</span></p>
            </div>
            <button
                onClick={onGenerate}
                disabled={generating}
                className="w-full bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500 py-3 rounded-xl font-bold text-lg flex items-center justify-center gap-3 disabled:opacity-50 transition-all"
            >
                {generating ? (
                    <><Loader className="animate-spin" size={20} /> Generando con IA...</>
                ) : (
                    <><Wand2 size={20} /> Generar Prompt con IA</>
                )}
            </button>
        </div>
    );
}
