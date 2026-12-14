import React, { useRef, useState } from 'react';
import { Sparkles, Loader2, ArrowRight, Mic, Square, Paperclip } from 'lucide-react';
import { getAuthHeaders } from '../../api';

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
    onSubmit, onSkip, onContinueToWizard,
    instanceId,
}) {
    const [recording, setRecording] = useState(false);
    const [transcribing, setTranscribing] = useState(false);
    const [voiceError, setVoiceError] = useState(null);
    const [ragNote, setRagNote] = useState(null);
    const mediaRecorderRef = useRef(null);
    const chunksRef = useRef([]);
    const fileInputRef = useRef(null);

    const puedeGrabar = typeof window !== 'undefined'
        && typeof window.MediaRecorder !== 'undefined'
        && Boolean(navigator.mediaDevices?.getUserMedia);

    // Los dos caminos (grabar o subir un archivo) terminan en el mismo POST.
    const subirAudio = async (blob) => {
        if (!blob || blob.size < 1000) {
            setVoiceError('La grabación quedó muy corta, probá de nuevo.');
            return;
        }
        setVoiceError(null);
        setRagNote(null);
        setTranscribing(true);
        try {
            const form = new FormData();
            form.append('audio', blob, 'nota-de-voz.webm');
            if (instanceId) form.append('instanceId', instanceId);
            // fetch crudo SIN Content-Type: el browser arma el boundary.
            const resp = await fetch('/api/saas/prompt-wizard/voice-intake', {
                method: 'POST',
                headers: { ...getAuthHeaders() },
                body: form,
            });
            const datos = await resp.json().catch(() => ({}));
            if (!resp.ok) {
                setVoiceError(datos.error || 'No pudimos procesar el audio.');
                return;
            }
            const transcrito = (datos.text || '').trim();
            if (transcrito) onTextChange(text ? `${text} ${transcrito}` : transcrito);
            if (datos.ragIngested) setRagNote('📚 Guardado en la base de conocimiento');
        } catch (e) {
            setVoiceError('No pudimos procesar el audio.');
        } finally {
            setTranscribing(false);
        }
    };

    const empezarGrabacion = async () => {
        setVoiceError(null);
        setRagNote(null);
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const rec = new MediaRecorder(stream, { mimeType: 'audio/webm' });
            chunksRef.current = [];
            rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
            rec.onstop = async () => {
                stream.getTracks().forEach((t) => t.stop());
                setRecording(false);
                await subirAudio(new Blob(chunksRef.current, { type: 'audio/webm' }));
            };
            mediaRecorderRef.current = rec;
            rec.start();
            setRecording(true);
        } catch (e) {
            setVoiceError('No pudimos acceder al micrófono. Revisá los permisos del navegador.');
        }
    };

    const detenerGrabacion = () => {
        if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
            mediaRecorderRef.current.stop();
        }
    };

    const onArchivo = (e) => {
        const file = e.target.files?.[0];
        if (file) subirAudio(file);
        e.target.value = '';
    };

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

                    {/* Voz: grabar acá o subir un audio ya grabado. La
                        transcripción se AGREGA al texto; no se auto-envía. */}
                    <div className="flex items-center gap-2">
                        {puedeGrabar && (
                            <button
                                type="button"
                                onClick={recording ? detenerGrabacion : empezarGrabacion}
                                disabled={loading || transcribing}
                                className={`flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold disabled:opacity-50 ${recording ? 'bg-red-600 hover:bg-red-500 text-white' : 'bg-slate-800 hover:bg-slate-700 text-slate-200'}`}
                            >
                                {recording ? <Square size={14} /> : <Mic size={14} />}
                                {recording ? 'Detener' : 'Hablar'}
                            </button>
                        )}
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            disabled={loading || transcribing || recording}
                            className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200 disabled:opacity-50"
                        >
                            <Paperclip size={14} /> Subir audio
                        </button>
                        <input ref={fileInputRef} type="file" accept="audio/*" className="hidden" onChange={onArchivo} />
                        {transcribing && (
                            <span className="flex items-center gap-1.5 text-xs text-slate-400">
                                <Loader2 size={14} className="animate-spin" /> Transcribiendo...
                            </span>
                        )}
                    </div>

                    {voiceError && (
                        <p className="text-xs text-red-300 bg-red-500/10 border border-red-500/20 rounded-lg p-3">{voiceError}</p>
                    )}
                    {ragNote && (
                        <p className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg p-2">{ragNote}</p>
                    )}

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
