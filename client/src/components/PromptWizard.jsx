import React, { useState, useEffect, useMemo } from 'react';
import { Wand2, ChevronRight, ChevronLeft, MessageSquare, BarChart3, Search, Zap } from 'lucide-react';
import { fetchJsonWithApiFallback } from '../api';
import { buildSteps } from './promptWizard/wizardSteps';
import { buildPromptFromMeta, generateLocalPromptMeta } from './promptWizard/localPromptFallback';
import ResultScreen from './promptWizard/ResultScreen';
import ReviewStep from './promptWizard/ReviewStep';
import QuestionStep from './promptWizard/QuestionStep';
import TextIntakeStep from './promptWizard/TextIntakeStep';

// 21 octubre 2026: refactor puro de estructura (archivo venía de 1.061
// líneas -- lote de refactor de archivos monolíticos, ver CLAUDE.md).
// BASE_STEPS/INDUSTRY_STEPS/buildSteps -> promptWizard/wizardSteps.js.
// Las funciones del fallback local de generación -> promptWizard/localPromptFallback.js.
// Las 3 pantallas (resultado / revisión / pregunta genérica) -> sus
// propios componentes en promptWizard/. Este archivo queda como el
// orquestador de estado real (step actual, respuestas acumuladas,
// llamadas a la API) -- cero cambio de comportamiento ni de copy.

const BRAIN_MODES = [
    { id: 'messaging', icon: <MessageSquare size={20} />, title: 'Messaging', subtitle: 'Ventas, chat, soporte al cliente', color: 'from-blue-600 to-cyan-600', border: 'border-blue-500', bg: 'bg-blue-900', text: 'text-blue-300' },
    { id: 'productivity', icon: <BarChart3 size={20} />, title: 'Productivity', subtitle: 'Operaciones, automatización, tareas', color: 'from-amber-600 to-orange-600', border: 'border-amber-500', bg: 'bg-amber-900', text: 'text-amber-300' },
    { id: 'research', icon: <Search size={20} />, title: 'Research', subtitle: 'Análisis de mercado, insights, datos', color: 'from-purple-600 to-pink-600', border: 'border-purple-500', bg: 'bg-purple-900', text: 'text-purple-300' },
];

export default function PromptWizard({ onClose, onPromptGenerated, instanceName, initialBusinessType, instanceId }) {
    // 22 agosto 2026: el wizard no guardaba nada -- cualquier interrupción
    // (pestaña descartada por el navegador en mobile, refresh accidental,
    // cerrar el modal sin querer) tiraba todo el progreso a cero. Se
    // autoguarda step+answers en localStorage, scopeado por instanceId (o
    // 'new' si todavía no existe un bot, caso típico del onboarding) para
    // no mezclar el borrador de un bot con el de otro.
    const draftKey = `alexio_prompt_wizard_draft_${instanceId || 'new'}`;
    const [initialDraft] = useState(() => {
        try {
            const raw = localStorage.getItem(draftKey);
            return raw ? JSON.parse(raw) : null;
        } catch {
            return null;
        }
    });
    const [draftRestored, setDraftRestored] = useState(!!initialDraft && (initialDraft.step > 0 || !!initialDraft.generatedPrompt));

    const [step, setStep] = useState(() => initialDraft?.step ?? 0);
    // 23 octubre 2026: el borrador guardaba step+answers (fix del 22 de
    // agosto) pero NUNCA el resultado ya generado -- si alguien
    // refrescaba justo después de esperar los 15-30s de la llamada a IA
    // (o mientras esperaba), volvía a la pantalla de Revisión en blanco y
    // tenía que generar todo de nuevo, aunque las respuestas sí se
    // conservaban. Se agrega el prompt generado al mismo borrador.
    const [generatedPrompt, setGeneratedPrompt] = useState(() => initialDraft?.generatedPrompt || '');
    const [generatedPromptMeta, setGeneratedPromptMeta] = useState(() => initialDraft?.generatedPromptMeta || null);
    const [hardValidation, setHardValidation] = useState(() => initialDraft?.hardValidation || null);
    const [needsHumanReview, setNeedsHumanReview] = useState(() => !!initialDraft?.needsHumanReview);
    const [answers, setAnswers] = useState(() => ({
        businessType: initialBusinessType || '',
        objective: '',
        tone: '',
        formality: 'Tutear (vos/tú)',
        emojis: 'Sí, moderado 😊',
        faqs: [{ question: '', answer: '' }],
        hotLeadKeywords: '',
        hotLeadQuestions: '',
        limits: [],
        humanHandoff: '',
        // Bloque 3 -- lo que el bot puede prometer (precio/promo/restricciones)
        pricing: '', pricingFixedDetail: '', pricingFromDetail: '',
        promo: '', promoDetail: '',
        hardRestrictions: '',
        businessName: instanceName || '',
        hours: '',
        location: '',
        socials: '',
        extra: '',
        targetCustomer: '',
        // Clínica/Salud
        medicalSpecialties: '', insuranceAcceptance: '', insuranceDetails: '', medicalDisclosureLevel: '', emergencyProtocol: '',
        // Restaurante/Gastronomía
        serviceModes: [], menuHighlights: '', dietaryOptions: [],
        // E-commerce/Tienda Online
        catalogChannel: '', catalogLink: '', shippingPolicy: '', paymentMethods: [], returnPolicy: '',
        // Inmobiliaria
        operationTypes: [], zonesCovered: '', qualificationCriteria: [],
        // Fitness/Gym
        membershipTypes: [], classHighlights: '', membershipPolicy: '',
        // Belleza/Estética
        serviceMenu: '', bookingPolicy: '', depositAmount: '', cancellationPolicy: '',
        // Educación/Cursos
        courseCatalog: '', courseModality: [], enrollmentPolicy: '',
        // Taller Mecánico/Reparación
        repairServices: [], quotePolicy: '', quoteRequirements: [],
        ...(initialDraft?.answers || {})
    }));
    const [generating, setGenerating] = useState(false);
    // generatedPrompt/generatedPromptMeta/hardValidation/needsHumanReview
    // ya se declaran arriba (restaurados desde el borrador si existía).
    // Etapa 2 del pipeline aprobado (hardValidator.js) -- por ahora solo un
    // aviso visual, no bloquea "Usar este Prompt" (el gate real de bloqueo
    // es la Etapa 4, needs_human_review).
    // Etapa 4 del pipeline aprobado -- a diferencia del aviso de la Etapa 2
    // (que nunca bloqueaba nada), esto SÍ bloquea "Usar este Prompt": el
    // dueño confirmó explícitamente que si el prompt sigue violando una
    // regla dura después del reintento automático del backend, no se
    // entrega para uso directo -- se muestra igual para que se pueda
    // revisar/corregir a mano, pero no se activa con un click.
    const [copied, setCopied] = useState(false);
    const [customInput, setCustomInput] = useState('');
    const [qaResult, setQaResult] = useState(null);
    const [qaLoading, setQaLoading] = useState(false);
    const [brainMode, setBrainMode] = useState('messaging');

    // 12 dic 2026 -- entrada natural (intent-compiler). Se salta de
    // entrada si se está retomando un borrador CON PROGRESO REAL (ya
    // pasó del paso 0, o ya hay un prompt generado) o si ya vino un
    // businessType (ej. "Regenerar Kernel" de un bot existente) -- en esos
    // casos no tiene sentido pedir de nuevo una descripción desde cero.
    //
    // BUG encontrado el 12 dic 2026 (el dueño probó en producción y seguía
    // viendo el wizard viejo siempre): el autoguardado de más abajo escribe
    // un borrador en localStorage a los pocos ms de abrir el modal, aun si
    // no se tocó nada -- así que CUALQUIER uso previo del wizard para un
    // mismo instanceId deja un `initialDraft` truthy para siempre, y la
    // condición vieja (`!!initialDraft`) salteaba este paso en TODAS las
    // aperturas futuras, no solo cuando había algo real que retomar.
    const [textIntakeSkipped, setTextIntakeSkipped] = useState(
        (!!initialDraft && (initialDraft.step > 0 || !!initialDraft.generatedPrompt)) || !!initialBusinessType
    );
    const [textIntakeUnavailable, setTextIntakeUnavailable] = useState(false);
    const [textIntakeText, setTextIntakeText] = useState('');
    const [textIntakeLoading, setTextIntakeLoading] = useState(false);
    const [textIntakeError, setTextIntakeError] = useState(null);
    const [textIntakeClarify, setTextIntakeClarify] = useState(null);
    const [textIntakeRawIntent, setTextIntakeRawIntent] = useState(null);
    const showTextIntake = step === 0 && !textIntakeSkipped && !textIntakeUnavailable;

    const handleTextIntakeSubmit = async () => {
        setTextIntakeLoading(true);
        setTextIntakeError(null);
        setTextIntakeClarify(null);
        try {
            const { data } = await fetchJsonWithApiFallback('/api/saas/prompt-wizard/from-text', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ text: textIntakeText })
            });
            if (data?.notConfigured) {
                setTextIntakeUnavailable(true);
                return;
            }
            if (data?.blocked) {
                setTextIntakeClarify(data.clarifyingQuestion || 'Contanos un poco más para poder ayudarte.');
                return;
            }
            if (data?.draft) {
                setAnswers(prev => ({
                    ...prev,
                    businessType: data.draft.businessType || prev.businessType,
                    objective: data.draft.objective || prev.objective,
                    tone: data.draft.tone || prev.tone,
                    extra: data.draft.extra || prev.extra
                }));
                setTextIntakeRawIntent(data.rawIntent || {});
            }
        } catch (err) {
            setTextIntakeError('No pudimos interpretar la descripción. Podés completar el formulario manualmente.');
        } finally {
            setTextIntakeLoading(false);
        }
    };

    const steps = useMemo(() => buildSteps(answers.businessType), [answers.businessType]);
    const currentStep = steps[step];
    const isLastStep = step === steps.length - 1;
    const isReviewStep = step === steps.length;

    const setAnswer = (field, value) => setAnswers(prev => ({ ...prev, [field]: value }));

    // Autoguardado del borrador -- corre en cada cambio de step/answers,
    // así una interrupción real (pestaña descartada en mobile, refresh
    // accidental) recupera exactamente donde quedó, no desde cero.
    useEffect(() => {
        try {
            localStorage.setItem(draftKey, JSON.stringify({
                step, answers, generatedPrompt, generatedPromptMeta, hardValidation, needsHumanReview,
                savedAt: Date.now()
            }));
        } catch {
            // localStorage lleno/deshabilitado -- no bloquea el uso del wizard.
        }
    }, [draftKey, step, answers, generatedPrompt, generatedPromptMeta, hardValidation, needsHumanReview]);

    const clearDraft = () => {
        try { localStorage.removeItem(draftKey); } catch {}
    };

    const handleDiscardDraft = () => {
        clearDraft();
        setStep(0);
        setGeneratedPrompt('');
        setGeneratedPromptMeta(null);
        setHardValidation(null);
        setNeedsHumanReview(false);
        setAnswers(prev => ({
            ...prev,
            businessType: initialBusinessType || '',
            objective: '', tone: '', formality: 'Tutear (vos/tú)', emojis: 'Sí, moderado 😊',
            faqs: [{ question: '', answer: '' }], hotLeadKeywords: '', hotLeadQuestions: '',
            limits: [], humanHandoff: '', businessName: instanceName || '', hours: '',
            location: '', socials: '', extra: '', targetCustomer: '',
            pricing: '', pricingFixedDetail: '', pricingFromDetail: '', promo: '', promoDetail: '', hardRestrictions: ''
        }));
        setDraftRestored(false);
    };

    // Clínica/Salud: pre-marcar la restricción médica en el paso de Reglas
    // (el usuario puede sacarla igual) para que no quede en blanco por
    // default en el rubro donde más importa -- ver medicalDisclosureLevel,
    // que aclara que esto no la reemplaza.
    useEffect(() => {
        if (answers.businessType === 'Clínica/Salud' && !answers.limits.includes('No dar asesoría legal/médica')) {
            setAnswer('limits', [...answers.limits, 'No dar asesoría legal/médica']);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [answers.businessType]);

    const handleOptionSelect = (option) => {
        if (currentStep.multiSelect) {
            setAnswer(currentStep.field,
                answers[currentStep.field]?.includes(option)
                    ? answers[currentStep.field].filter(o => o !== option)
                    : [...(answers[currentStep.field] || []), option]
            );
        } else {
            setAnswer(currentStep.field, option);
        }
    };

    const handleCustomInputChange = (value) => {
        setCustomInput(value);
        setAnswer(currentStep.field, value || 'Otro');
    };

    const addFaq = () => setAnswer('faqs', [...answers.faqs, { question: '', answer: '' }]);
    const updateFaq = (idx, key, val) => {
        const updated = [...answers.faqs];
        updated[idx][key] = val;
        setAnswer('faqs', updated);
    };
    const removeFaq = (idx) => setAnswer('faqs', answers.faqs.filter((_, i) => i !== idx));

    const canProceed = () => {
        if (!currentStep) return true;
        if (currentStep.type === 'faq_list') return answers.faqs.some(f => f.question.trim());
        if (currentStep.type === 'hot_lead') return true;
        if (currentStep.type === 'key_info') {
            // 17 julio 2026: antes exigía siempre answers.businessName -- eso
            // rompía cualquier step key_info nuevo insertado ANTES del paso
            // "info" real (ej. las preguntas por industria). Ahora cada step
            // key_info solo bloquea el avance si tiene campos marcados
            // required: true (hoy, solo businessName en el paso "info"
            // original) -- el resto son opcionales, mismo criterio ya usado
            // para las FAQs ("podés dejarlas en blanco").
            const requiredFields = currentStep.fields.filter(f => f.required);
            return requiredFields.length === 0 || requiredFields.every(f => (answers[f.field] || '').trim());
        }
        if (currentStep.multiSelect) return true;
        return answers[currentStep.field];
    };

    const handleGenerate = async () => {
        setGenerating(true);
        try {
            const { data } = await fetchJsonWithApiFallback('/api/saas/generate-prompt', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ ...answers, brainMode }),
                timeoutMs: 30000
            });

            setHardValidation(data.hard_validation || null);
            setNeedsHumanReview(!!data.needs_human_review);

            if (data.super_prompt_json) {
                const promptText = data.prompt || buildPromptFromMeta(data.super_prompt_json);
                setGeneratedPrompt(promptText);
                setGeneratedPromptMeta(data.super_prompt_json);
                return;
            }

            if (data.prompt) {
                setGeneratedPrompt(data.prompt);
                setGeneratedPromptMeta(null);
                return;
            }

            throw new Error(data.error || 'No se generó el prompt');
        } catch (err) {
            setHardValidation(null);
            setNeedsHumanReview(false);
            const fallbackMeta = generateLocalPromptMeta(answers);
            setGeneratedPromptMeta(fallbackMeta);
            setGeneratedPrompt(buildPromptFromMeta(fallbackMeta));
        } finally {
            setGenerating(false);
        }
    };

    const handleCopy = () => {
        navigator.clipboard.writeText(generatedPrompt);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const handleQA = async () => {
        setQaLoading(true);
        try {
            const { data } = await fetchJsonWithApiFallback('/api/saas/prompt-qa', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt: generatedPrompt })
            });
            if (data && data.qa) {
                setQaResult(data.qa);
            }
        } catch (err) {
            console.error(err);
            alert("No se pudo validar el prompt en este momento.");
        } finally {
            setQaLoading(false);
        }
    };

    // 22 agosto 2026: el sistema de versiones (POST/GET/PATCH
    // /api/saas/prompt-versions*, server/services/promptService.js) ya
    // existía completo del lado del backend -- tabla real en Supabase,
    // guardar/listar/promover/archivar -- pero ningún componente del
    // frontend lo llamaba nunca (confirmado con grep). Se conecta acá: al
    // adoptar un prompt generado, se guarda como versión 'test' y se
    // promueve a 'active' en el mismo paso (reusa promotePromptVersion, que
    // ya archiva cualquier versión activa previa -- no se duplica esa
    // lógica). Sin instanceId (bot nuevo, todavía no existe) se salta
    // directo -- mismo criterio que ya usa el propio backend
    // (savePromptVersion exige instanceId). Nunca bloquea ni rompe el flujo
    // principal si falla -- es un historial auxiliar, no el dato real (el
    // dato real sigue siendo customPrompt en el draft del bot).
    const handleUsePrompt = async () => {
        const criteria = {
            keywords: answers.hotLeadKeywords ? answers.hotLeadKeywords.split(',').map(k => k.trim()).filter(Boolean) : [],
            questions: answers.hotLeadQuestions ? answers.hotLeadQuestions.split(',').map(q => q.trim()).filter(Boolean) : []
        };

        if (instanceId) {
            try {
                const { data: saveRes } = await fetchJsonWithApiFallback('/api/saas/prompt-versions', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ instanceId, prompt: generatedPrompt, super_prompt_json: generatedPromptMeta, status: 'test' })
                });
                if (saveRes?.version?.id) {
                    await fetchJsonWithApiFallback(`/api/saas/prompt-versions/${instanceId}/${saveRes.version.id}/promote`, { method: 'PATCH' });
                }
            } catch (err) {
                console.warn('[PromptWizard] No se pudo guardar el historial de versiones (no bloquea el uso del prompt):', err.message);
            }
        }

        clearDraft();
        onPromptGenerated(generatedPrompt, criteria);
        onClose();
    };

    const handleStartOver = () => {
        setGeneratedPrompt('');
        setGeneratedPromptMeta(null);
        setHardValidation(null);
        setNeedsHumanReview(false);
        setStep(0);
        setQaResult(null);
    };

    return (
        <div className="fixed inset-0 bg-slate-950 flex items-center justify-center z-50 p-4">
            <div className="bg-slate-800 border border-slate-700 rounded-2xl w-full max-w-2xl max-h-[90vh] overflow-hidden flex flex-col shadow-2xl">
                {/* Header */}
                <div className="bg-gradient-to-r from-blue-600 to-purple-600 p-5 flex items-center justify-between">
                    <div className="flex items-center gap-3">
                        <Wand2 size={24} className="text-white" />
                        <div>
                            <h2 className="text-lg font-bold text-white">Asistente de Implementación IA</h2>
                            {/* 18 julio 2026: "7 minutos" era fijo, pero
                                buildSteps() agrega pasos extra por industria
                                (Clínica/Salud llega a 11) -- el subtítulo
                                mentía en esos casos. Ahora escala con la
                                cantidad real de pasos (steps.length viene de
                                buildSteps(), definido más arriba en el
                                componente). */}
                            <p className="text-blue-100 text-xs">Configurá tu bot en ~{steps.length} minutos</p>
                        </div>
                    </div>
                    <button onClick={onClose} aria-label="Cerrar" className="text-blue-100 hover:text-white text-sm">✕</button>
                </div>

                {draftRestored && (
                    <div className="px-5 py-2 bg-amber-500/10 border-b border-amber-500/20 flex items-center justify-between gap-3">
                        <p className="text-xs text-amber-300">📝 Recuperamos tu progreso anterior de este asistente.</p>
                        <button
                            onClick={handleDiscardDraft}
                            className="text-[10px] font-bold uppercase tracking-widest text-amber-400 hover:text-amber-200 whitespace-nowrap"
                        >
                            Empezar de cero
                        </button>
                    </div>
                )}

                {/* Brain Mode Selector */}
                <div className="px-5 pt-4 pb-2">
                    <p className="text-xs text-slate-500 mb-2 font-medium uppercase tracking-wider flex items-center gap-1.5">
                        <Zap size={12} className="text-amber-400" /> Brain Mode del Orchestrator
                    </p>
                    <div className="grid grid-cols-3 gap-2">
                        {BRAIN_MODES.map(mode => (
                            <button
                                key={mode.id}
                                onClick={() => setBrainMode(mode.id)}
                                className={`flex flex-col items-center gap-1 p-2.5 rounded-xl border-2 text-xs font-bold transition-all ${brainMode === mode.id
                                    ? `${mode.bg} ${mode.border} ${mode.text}`
                                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:border-slate-500'
                                }`}
                            >
                                <div className={`${brainMode === mode.id ? '' : 'opacity-50'} transition-opacity`}>{mode.icon}</div>
                                <span>{mode.title}</span>
                                <span className="text-[10px] font-normal opacity-70 leading-tight text-center">{mode.subtitle}</span>
                            </button>
                        ))}
                    </div>
                </div>

                {/* Progress Bar */}
                <div className="px-5 pt-4">
                    <div className="flex items-center gap-1 mb-1">
                        {steps.map((_, i) => (
                            <div key={i} className={`flex-1 h-1.5 rounded-full transition-all ${i <= step ? 'bg-blue-500' : 'bg-slate-700'}`} />
                        ))}
                    </div>
                    <p className="text-xs text-slate-500">Paso {Math.min(step + 1, steps.length)} de {steps.length}</p>
                </div>

                {/* Content */}
                <div className="flex-1 overflow-auto p-5">
                    {generatedPrompt ? (
                        <ResultScreen
                            generatedPrompt={generatedPrompt}
                            generatedPromptMeta={generatedPromptMeta}
                            hardValidation={hardValidation}
                            needsHumanReview={needsHumanReview}
                            copied={copied}
                            onCopy={handleCopy}
                            qaResult={qaResult}
                            qaLoading={qaLoading}
                            onQA={handleQA}
                            onUsePrompt={handleUsePrompt}
                            onStartOver={handleStartOver}
                            businessName={answers.businessName}
                        />
                    ) : showTextIntake ? (
                        <TextIntakeStep
                            text={textIntakeText}
                            onTextChange={setTextIntakeText}
                            loading={textIntakeLoading}
                            error={textIntakeError}
                            clarifyingQuestion={textIntakeClarify}
                            rawIntent={textIntakeRawIntent}
                            onSubmit={handleTextIntakeSubmit}
                            onSkip={() => setTextIntakeSkipped(true)}
                            onContinueToWizard={() => setTextIntakeSkipped(true)}
                    instanceId={instanceId}
                />
                    ) : isReviewStep ? (
                        <ReviewStep answers={answers} generating={generating} onGenerate={handleGenerate} />
                    ) : (
                        <QuestionStep
                            currentStep={currentStep}
                            answers={answers}
                            setAnswer={setAnswer}
                            onOptionSelect={handleOptionSelect}
                            customInput={customInput}
                            onCustomInputChange={handleCustomInputChange}
                            onAddFaq={addFaq}
                            onUpdateFaq={updateFaq}
                            onRemoveFaq={removeFaq}
                        />
                    )}
                </div>

                {/* Footer Navigation */}
                {!generatedPrompt && !showTextIntake && (
                    <div className="border-t border-slate-700 p-4 flex items-center justify-between bg-slate-800/50">
                        <button
                            onClick={() => setStep(s => Math.max(0, s - 1))}
                            disabled={step === 0}
                            className="flex items-center gap-1 text-slate-400 hover:text-white text-sm disabled:opacity-30 transition-colors"
                        >
                            <ChevronLeft size={16} /> Anterior
                        </button>

                        {!isReviewStep && (
                            <button
                                onClick={() => setStep(s => s + 1)}
                                disabled={!canProceed()}
                                className="flex items-center gap-1 bg-blue-600 hover:bg-blue-500 px-5 py-2 rounded-lg font-bold text-sm disabled:opacity-50 transition-colors"
                            >
                                {isLastStep ? 'Revisar' : 'Siguiente'} <ChevronRight size={16} />
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
