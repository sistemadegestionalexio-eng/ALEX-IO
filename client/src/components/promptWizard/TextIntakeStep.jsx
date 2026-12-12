import React from 'react';
import { Sparkles, Loader2, ArrowRight } from 'lucide-react';

// 12 dic 2026 -- entrada natural del Prompt Wizard (pedido explícito del
// dueño: "agregamos una capa que entienda lo que quiere el lead y lo
// convierte en prompt"). El emprendedor cuenta su negocio con sus propias
// palabras; el backend (routes/saas/promptWizardRoutes.js -> /from-text,
// que usa el paquete intent-compiler solo para la extracción) devuelve un
// borrador de los campos del wizard estructurado. Este paso NUNCA decide
// nada por sí solo -- siempre hay que confirmar/ajustar en el wizard de
// siempre, que sigue siendo la fuente de verdad.
export default function TextIntakeStep({
    text, onTextChange,
    loading, error, clarifyingQuestion, rawIntent,
    onSubmit, onSkip, onContinueToWizard
}) {
    return (
        <div className="flex flex-col gap-4">
            <div className="text-center">
                <div className="inline-flex bg-blue-500/10 p-2.5 rounded-xl mb-2">
                    <Sparkles size={22} className="text-blue-400" />
                </div>
                <h3 className="text-base font-bold text-white">Contanos tu negocio con tus palabras</h3>
                <p className="text-xs text-slate-400 mt-1">
                    Te pre-llenamos el resto del formulario. Después lo revisás y ajustás vos, paso a paso, como siempre.
                </p>
            </div>

            {rawIntent ? (
                <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-4 text-sm text-slate-200 space-y-1.5">
                    <p className="text-[10px] font-black uppercase tracking-widest text-emerald-400/80 mb-1">Esto entendimos</p>
                    {rawIntent.rubro && <p><span className="text-slate-400">Rubro:</span> {rawIntent.rubro}</p>}
                    {rawIntent.objetivo && <p><span className="text-slate-400">Objetivo:</span> {rawIntent.objetivo}</p>}
                    {rawIntent.tono && <p><span className="text-slate-400">Tono:</span> {rawIntent.tono}</p>}
                    {rawIntent.restricciones?.length > 0 && (
                        <p><span className="text-slate-400">Restricciones:</span> {rawIntent.restricciones.join(', ')}</p>
                    )}
                    <button
                        onClick={onContinueToWizard}
                        className="mt-3 w-full flex items-center justify-center gap-1.5 bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm py-2.5 rounded-lg transition-colors"
                    >
                        Continuar y revisar <ArrowRight size={16} />
                    </button>
                </div>
            ) : (
                <>
                    <textarea
                        value={text}
                        onChange={(e) => onTextChange(e.target.value)}
                        placeholder="Ej: Tengo una verdulería en Palermo, quiero que el bot tome pedidos por WhatsApp y avise cuando no tengamos algo en stock..."
                        rows={5}
                        className="w-full bg-slate-900 border border-slate-700 rounded-xl p-3 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 resize-none"
                        disabled={loading}
                    />

                    {clarifyingQuestion && (
                        <p className="text-xs text-amber-300 bg-amber-500/10 border border-amber-500/20 rounded-lg p-3">
                            {clarifyingQuestion}
                        </p>
                    )}
                    {error && (
                        <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg p-3">{error}</p>
                    )}

                    <button
                        onClick={onSubmit}
                        disabled={loading || text.trim().length < 10}
                        className="w-full flex items-center justify-center gap-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white font-bold text-sm py-2.5 rounded-lg transition-colors"
                    >
                        {loading ? <Loader2 size={16} className="animate-spin" /> : <Sparkles size={16} />}
                        {loading ? 'Interpretando...' : 'Pre-llenar con esto'}
                    </button>
                </>
            )}

            <button
                onClick={onSkip}
                className="text-xs text-slate-500 hover:text-slate-300 text-center underline underline-offset-2"
            >
                Prefiero completarlo yo mismo, paso a paso
            </button>
        </div>
    );
}
