import React, { useState } from 'react';
import { Sparkles, Copy, CheckCircle2, Shield, Loader, MessageCircle, Send } from 'lucide-react';
import { safeDateTime } from '../../utils/format';
import { fetchJsonWithApiFallback } from '../../api';

// Pantalla de resultado tras generar el prompt -- extraído de
// PromptWizard.jsx (refactor puro de estructura, sin cambio de
// comportamiento ni de copy).
export default function ResultScreen({
    generatedPrompt,
    generatedPromptMeta,
    hardValidation,
    needsHumanReview,
    copied,
    onCopy,
    qaResult,
    qaLoading,
    onQA,
    onUsePrompt,
    onStartOver,
    businessName
}) {
    // 12 dic 2026 -- loop de prueba y corrección (pedido explícito del
    // dueño: "los prompts no siempre son perfectos, hay que corregirlos
    // hasta conseguir el ideal"). Antes de este cambio, lo único que el
    // emprendedor veía era el texto crudo del prompt + el puntaje QA --
    // nunca una respuesta real simulada. No guarda nada: llama a
    // /api/saas/prompt-preview, que corre el prompt recién generado (ni
    // siquiera guardado todavía) contra el mismo motor de producción.
    const [testMessage, setTestMessage] = useState('');
    const [testTurns, setTestTurns] = useState([]);
    const [testLoading, setTestLoading] = useState(false);
    const [testError, setTestError] = useState(null);

    const handleSendTest = async () => {
        const message = testMessage.trim();
        if (!message || testLoading) return;
        setTestLoading(true);
        setTestError(null);
        const history = testTurns.flatMap(t => ([{ role: 'user', content: t.user }, { role: 'assistant', content: t.reply }]));
        try {
            const { data } = await fetchJsonWithApiFallback('/api/saas/prompt-preview', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ prompt: generatedPrompt, message, businessName, history })
            });
            if (data?.success) {
                setTestTurns(prev => [...prev, { user: message, reply: data.reply }]);
                setTestMessage('');
            } else {
                setTestError(data?.error || 'No se pudo probar el prompt.');
            }
        } catch (err) {
            setTestError('No se pudo probar el prompt en este momento.');
        } finally {
            setTestLoading(false);
        }
    };
    return (
        <div className="space-y-4">
            <div className="flex items-center gap-2 text-green-400">
                <Sparkles size={20} />
                <h3 className="text-lg font-bold">¡Super Prompt generado!</h3>
            </div>
            {hardValidation && !hardValidation.passed && (
                <div className={`rounded-lg p-3 space-y-1.5 border ${needsHumanReview ? 'bg-red-950/40 border-red-600' : 'bg-amber-950/40 border-amber-600'}`}>
                    <p className={`text-sm font-bold flex items-center gap-1.5 ${needsHumanReview ? 'text-red-300' : 'text-amber-300'}`}>
                        <Shield size={14} />
                        {needsHumanReview
                            ? `Bloqueado: el chequeo automático (y un reintento) no lograron corregir ${hardValidation.violations.length} problema${hardValidation.violations.length === 1 ? '' : 's'}`
                            : `El chequeo automático encontró ${hardValidation.violations.length} posible${hardValidation.violations.length === 1 ? '' : 's'} problema${hardValidation.violations.length === 1 ? '' : 's'}`}
                    </p>
                    <ul className={`text-xs space-y-1 pl-5 list-disc ${needsHumanReview ? 'text-red-200/90' : 'text-amber-200/90'}`}>
                        {hardValidation.violations.map((v, i) => (
                            <li key={i}>
                                {v.rule === 'dato_inventado_precio' && 'Menciona un precio que no confirmaste en el paso de Precio.'}
                                {v.rule === 'dato_inventado_promo' && 'Menciona una promoción/trial/garantía que no confirmaste.'}
                                {v.rule === 'dato_inventado_link_agenda' && 'Menciona un link/reserva sin que hayas confirmado un proceso real.'}
                                {v.rule === 'bucle_insistencia' && 'El flujo puede insistir aunque el cliente ya dijo que no.'}
                                {' '}(en "{v.blockKey}": "{v.evidence}")
                            </li>
                        ))}
                    </ul>
                    <p className={`text-[10px] italic ${needsHumanReview ? 'text-red-400/80' : 'text-amber-400/80'}`}>
                        {needsHumanReview
                            ? 'No podés usar este prompt tal cual -- corregí manualmente el texto de abajo (o volvé a generar) antes de activarlo.'
                            : 'Revisá el texto abajo antes de usarlo -- esto es un aviso, no bloquea el uso del prompt.'}
                    </p>
                </div>
            )}
            <div className="bg-slate-900 border border-slate-700 rounded-lg p-4 max-h-64 overflow-auto">
                {generatedPromptMeta?.version && (
                    <p className="text-xs text-cyan-300 mb-2">Versión: {generatedPromptMeta.version} · {generatedPromptMeta?.fecha_creacion ? safeDateTime(generatedPromptMeta.fecha_creacion) : ''}</p>
                )}
                <pre className="text-sm text-slate-200 whitespace-pre-wrap font-mono">{generatedPrompt}</pre>
            </div>
            <div className="flex gap-3">
                <button onClick={onCopy} className="flex items-center gap-2 bg-slate-700 hover:bg-slate-600 px-4 py-2 rounded-lg text-sm font-bold transition-colors">
                    {copied ? <CheckCircle2 size={16} className="text-green-400" /> : <Copy size={16} />}
                    {copied ? 'Copiado' : 'Copiar'}
                </button>
                <button onClick={onQA} disabled={qaLoading} className="flex flex-col md:flex-row items-center justify-center gap-2 bg-indigo-700 hover:bg-indigo-600 px-4 py-2 rounded-lg text-sm font-bold transition-colors disabled:opacity-50">
                    {qaLoading ? <Loader size={16} className="animate-spin" /> : <Shield size={16} />}
                    Validar Prompt (QA)
                </button>
                <button
                    onClick={onUsePrompt}
                    disabled={needsHumanReview}
                    title={needsHumanReview ? 'Bloqueado -- corregí el texto o volvé a generar antes de usarlo' : undefined}
                    className={`flex-1 px-4 py-2 rounded-lg font-bold transition-all line-clamp-1 ${needsHumanReview
                        ? 'bg-slate-700 text-slate-400 cursor-not-allowed'
                        : 'bg-gradient-to-r from-blue-600 to-purple-600 hover:from-blue-500 hover:to-purple-500'}`}
                >
                    {needsHumanReview ? '🔒 Revisá el prompt antes de usarlo' : '✨ Usar este Prompt'}
                </button>
            </div>
            {qaResult && (
                <div className="bg-slate-900 border border-indigo-500 rounded-lg p-4 mt-2 text-sm animate-in fade-in slide-in-from-top-2">
                    <div className="flex justify-between items-center mb-2">
                        <span className="font-bold text-indigo-400 flex items-center gap-2">Puntaje IA: <span className="text-xl text-white">{qaResult.score}/10</span></span>
                        {qaResult.is_safe ? <span className="bg-emerald-900 text-emerald-400 px-2 py-1 rounded text-xs font-bold border border-emerald-500">✅ Seguro PII</span> : <span className="bg-red-900 text-red-400 px-2 py-1 rounded text-xs font-bold border border-red-500">⚠️ Riesgoso PII</span>}
                    </div>
                    <div className="bg-indigo-950 p-3 rounded border border-indigo-900">
                        <p className="text-indigo-200 italic font-medium leading-relaxed">"{qaResult.feedback}"</p>
                    </div>
                </div>
            )}
            <div className="bg-slate-900 border border-slate-700 rounded-lg p-4 space-y-3">
                <p className="text-sm font-bold text-white flex items-center gap-1.5">
                    <MessageCircle size={16} className="text-blue-400" /> Probá tu bot antes de activarlo
                </p>
                <p className="text-xs text-slate-500">
                    Escribí como si fueras tu propio cliente y mirá la respuesta real que daría el bot con este prompt. No se guarda nada todavía.
                </p>

                {testTurns.length > 0 && (
                    <div className="space-y-2 max-h-48 overflow-auto">
                        {testTurns.map((t, i) => (
                            <div key={i} className="space-y-1">
                                <p className="text-xs text-slate-400 bg-slate-800 rounded-lg px-3 py-1.5 inline-block">{t.user}</p>
                                <p className="text-sm text-slate-100 bg-blue-900/40 border border-blue-800 rounded-lg px-3 py-2">{t.reply}</p>
                            </div>
                        ))}
                    </div>
                )}

                {testError && <p className="text-xs text-red-300">{testError}</p>}

                <div className="flex gap-2">
                    <input
                        value={testMessage}
                        onChange={(e) => setTestMessage(e.target.value)}
                        onKeyDown={(e) => { if (e.key === 'Enter') handleSendTest(); }}
                        placeholder="Ej: ¿tienen envío a domicilio?"
                        disabled={testLoading}
                        className="flex-1 bg-slate-800 border border-slate-700 rounded-lg px-3 py-2 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-blue-500"
                    />
                    <button
                        onClick={handleSendTest}
                        disabled={testLoading || !testMessage.trim()}
                        className="bg-blue-600 hover:bg-blue-500 disabled:opacity-40 text-white px-3 rounded-lg transition-colors"
                    >
                        {testLoading ? <Loader size={16} className="animate-spin" /> : <Send size={16} />}
                    </button>
                </div>
                <p className="text-[10px] text-slate-500">
                    ¿No te convence la respuesta? Usá "Validar Prompt (QA)" o "Empezar de nuevo" para corregirlo y probá otra vez.
                </p>
            </div>

            <button onClick={onStartOver} className="text-slate-500 text-sm hover:text-white transition-colors w-full text-center">
                Empezar de nuevo
            </button>
        </div>
    );
}
