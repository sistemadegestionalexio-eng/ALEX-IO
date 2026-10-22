import React from 'react';

// Renderer genérico de un paso del wizard (options/extras/faq_list/
// hot_lead/key_info, según el `type`/`options`/`fields` del step actual
// -- ver wizardSteps.js) -- extraído de PromptWizard.jsx (refactor puro
// de estructura, sin cambio de comportamiento ni de copy).
export default function QuestionStep({
    currentStep,
    answers,
    setAnswer,
    onOptionSelect,
    customInput,
    onCustomInputChange,
    onAddFaq,
    onUpdateFaq,
    onRemoveFaq
}) {
    return (
        <div className="space-y-4">
            <div>
                <h3 className="text-lg font-bold text-white">{currentStep.title}</h3>
                <p className="text-sm text-slate-400 mt-1">{currentStep.subtitle}</p>
            </div>

            {/* Options grid */}
            {currentStep.options && (
                <div className="grid grid-cols-2 gap-2">
                    {currentStep.options.map(opt => (
                        <button
                            key={opt}
                            onClick={() => onOptionSelect(opt)}
                            className={`text-left p-3 rounded-lg border text-sm transition-all ${currentStep.multiSelect
                                ? answers[currentStep.field]?.includes(opt)
                                    ? 'bg-blue-900 border-blue-500 text-blue-200'
                                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                                : answers[currentStep.field] === opt
                                    ? 'bg-blue-900 border-blue-500 text-blue-200'
                                    : 'bg-slate-900 border-slate-700 text-slate-300 hover:border-slate-500'
                                }`}
                        >
                            {opt}
                        </button>
                    ))}
                </div>
            )}

            {/* Custom input for "Otro" */}
            {currentStep.allowCustom && answers[currentStep.field] === 'Otro' && (
                <input
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-sm text-white"
                    placeholder="Describí tu tipo de negocio..."
                    value={customInput}
                    onChange={(e) => onCustomInputChange(e.target.value)}
                />
            )}

            {/* Extra sub-questions */}
            {currentStep.extras?.filter(extra => !extra.showIf || extra.showIf(answers)).map((extra, idx) => (
                <div key={idx} className="mt-3">
                    <label className="block text-sm text-slate-400 mb-2">{extra.label}</label>
                    {extra.options ? (
                        <div className="flex gap-2 flex-wrap">
                            {extra.options.map(opt => (
                                <button
                                    key={opt}
                                    onClick={() => setAnswer(extra.field, opt)}
                                    className={`px-3 py-1.5 rounded-lg border text-xs transition-all ${answers[extra.field] === opt
                                        ? 'bg-purple-900 border-purple-500 text-purple-200'
                                        : 'bg-slate-900 border-slate-700 text-slate-400 hover:border-slate-500'
                                        }`}
                                >
                                    {opt}
                                </button>
                            ))}
                        </div>
                    ) : (
                        <input
                            className="w-full bg-slate-900 border border-slate-700 rounded-lg p-2 text-sm text-white"
                            placeholder={extra.placeholder}
                            value={answers[extra.field] || ''}
                            onChange={(e) => setAnswer(extra.field, e.target.value)}
                        />
                    )}
                </div>
            ))}

            {/* FAQ List editor */}
            {currentStep.type === 'faq_list' && (
                <div className="space-y-3">
                    {answers.faqs.map((faq, idx) => (
                        <div key={idx} className="bg-slate-900 rounded-lg p-3 border border-slate-700 space-y-2">
                            <div className="flex items-center justify-between">
                                <span className="text-xs text-slate-500 font-bold">FAQ #{idx + 1}</span>
                                {answers.faqs.length > 1 && (
                                    <button onClick={() => onRemoveFaq(idx)} className="text-red-400 text-xs hover:text-red-300">Eliminar</button>
                                )}
                            </div>
                            <input
                                className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-sm text-white"
                                placeholder="¿Qué pregunta hacen los clientes?"
                                value={faq.question}
                                onChange={(e) => onUpdateFaq(idx, 'question', e.target.value)}
                            />
                            <textarea
                                className="w-full bg-slate-800 border border-slate-700 rounded p-2 text-sm h-16 text-white"
                                placeholder="¿Cuál es la respuesta?"
                                value={faq.answer}
                                onChange={(e) => onUpdateFaq(idx, 'answer', e.target.value)}
                            />
                        </div>
                    ))}
                    <button onClick={onAddFaq} className="text-blue-400 text-sm hover:text-blue-300 flex items-center gap-1">
                        + Agregar otra pregunta
                    </button>
                    <p className="text-xs text-slate-500 italic">Tip: Podés dejar las que no sepas en blanco. La IA te ayudará.</p>
                </div>
            )}

            {/* Hot Lead Criteria editor */}
            {currentStep.type === 'hot_lead' && (
                <div className="space-y-4">
                    <div>
                        <label className="block text-xs text-slate-400 mb-1">
                            Palabras clave de alta intención (separadas por coma)
                        </label>
                        <input
                            className="w-full bg-slate-900 border border-slate-700 rounded p-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
                            placeholder="Ej: precio, turno, disponibilidad, contratar, envío"
                            value={answers.hotLeadKeywords || ''}
                            onChange={(e) => setAnswer('hotLeadKeywords', e.target.value)}
                        />
                        <p className="text-[10px] text-slate-500 mt-1 italic">
                            Si el cliente menciona alguna de estas palabras, su calificación de lead caliente subirá.
                        </p>
                    </div>
                    <div>
                        <label className="block text-xs text-slate-400 mb-1">
                            Acciones o preguntas de alta intención (separadas por coma)
                        </label>
                        <input
                            className="w-full bg-slate-900 border border-slate-700 rounded p-2.5 text-sm text-white focus:outline-none focus:border-blue-500"
                            placeholder="Ej: ¿cómo agendo?, ¿tienen lugar hoy?, ¿cómo contrato?"
                            value={answers.hotLeadQuestions || ''}
                            onChange={(e) => setAnswer('hotLeadQuestions', e.target.value)}
                        />
                        <p className="text-[10px] text-slate-500 mt-1 italic">
                            Preguntas o requisitos específicos del cliente que significan que está listo para avanzar.
                        </p>
                    </div>
                </div>
            )}

            {/* Key Info fields */}
            {currentStep.type === 'key_info' && (
                <div className="space-y-3">
                    {currentStep.fields.map((f) => (
                        <div key={f.field}>
                            <label className="block text-xs text-slate-400 mb-1">{f.label}</label>
                            {f.multiline ? (
                                <textarea
                                    className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm h-20 text-white"
                                    placeholder={f.placeholder}
                                    value={answers[f.field] || ''}
                                    onChange={(e) => setAnswer(f.field, e.target.value)}
                                />
                            ) : (
                                <input
                                    className="w-full bg-slate-900 border border-slate-700 rounded p-2 text-sm text-white"
                                    placeholder={f.placeholder}
                                    value={answers[f.field] || ''}
                                    onChange={(e) => setAnswer(f.field, e.target.value)}
                                />
                            )}
                        </div>
                    ))}
                </div>
            )}
        </div>
    );
}
