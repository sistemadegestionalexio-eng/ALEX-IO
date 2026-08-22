/**
 * WebBotConnect.jsx — Conector "Bot en tu Web" para ALEX IO v5
 *
 * El cliente puede:
 * 1. Activar el módulo (incluido en Pro, addon para Starter)
 * 2. Personalizar colores, título, posición y mensaje de bienvenida
 * 3. Copiar el código embed listo para WordPress/Shopify/cualquier web
 * 4. Ver preview en vivo del widget
 * 5. Ver instrucciones de instalación para cada plataforma
 */

import React, { useState, useEffect, useRef } from 'react';
import { Copy, Check, ExternalLink, Globe, Palette, MessageSquare, Code2, Play, ChevronDown, ChevronUp, Zap, Lock } from 'lucide-react';
import { useAuth } from '../auth/AuthContext';
import api from '../api';

const PLATFORMS = [
    {
        id:    'wordpress',
        name:  'WordPress',
        icon:  '🔵',
        steps: [
            'Ir a Apariencia → Editor de temas → footer.php',
            'Pegar el código justo antes de </body>',
            'Guardar y verificar en el sitio'
        ]
    },
    {
        id:    'shopify',
        name:  'Shopify',
        icon:  '🟢',
        steps: [
            'Ir a Tienda online → Temas → Editar código',
            'Abrir layout/theme.liquid',
            'Pegar el código justo antes de </body>',
            'Guardar'
        ]
    },
    {
        id:    'wix',
        name:  'Wix',
        icon:  '⚡',
        steps: [
            'Ir a Configuración → Código personalizado',
            'Agregar código en la sección "Cuerpo - final"',
            'Pegar el código embed',
            'Publicar'
        ]
    },
    {
        id:    'html',
        name:  'HTML puro',
        icon:  '📄',
        steps: [
            'Abrir tu archivo HTML',
            'Pegar el código justo antes de </body>',
            'Subir el archivo actualizado'
        ]
    }
];

export default function WebBotConnect({ instanceId, botName }) {
    const { user }  = useAuth();
    const iframeRef = useRef(null);

    const [enabled,      setEnabled]      = useState(false);
    const [loading,      setLoading]      = useState(true);
    const [saving,       setSaving]       = useState(false);
    const [copied,       setCopied]       = useState(false);
    const [activePlatform, setActivePlatform] = useState('wordpress');
    const [showPreview,  setShowPreview]  = useState(false);
    const [msg,          setMsg]          = useState('');

    const [config, setConfig] = useState({
        color:    '#6366f1',
        title:    '¡Hola! 👋',
        subtitle: '¿En qué te puedo ayudar?',
        position: 'right',
        welcome:  '¡Hola! Soy tu asistente virtual. ¿En qué te puedo ayudar hoy?'
    });

    // Get tenantId safely from auth
    const tenantId = user?.tenantId
        || user?.id
        || user?.user_metadata?.tenantId
        || localStorage.getItem('alex_io_tenant')
        || '';

    const backendUrl = import.meta.env.VITE_API_URL
        || import.meta.env.VITE_RENDER_BACKEND_URL
        || import.meta.env.VITE_API_URL || '';

    // Load current config
    useEffect(() => {
        const load = async () => {
        try {
            const { data } = await api.get('/api/billing/status');
            setEnabled(!!data.webchat_enabled);
            // Auto-enable for Pro/Enterprise tenants who haven't activated yet
            // 22 agosto 2026: data.plan viene de users.plan tal cual está en la
            // base -- SuperAdmin lo guarda en MAYÚSCULA a propósito
            // (superadmin.js /set-plan), así que hay que normalizar acá antes
            // de comparar. Mismo bug/fix ya aplicado hoy en BillingTab.jsx.
            const normalizedPlan = String(data.plan || '').toLowerCase();
            if (!data.webchat_enabled && ['pro', 'enterprise'].includes(normalizedPlan)) {
                setEnabled(true); // Show as enabled — they're entitled to it
                // 22 agosto 2026: lo de arriba es solo estado local de React --
                // el gate real (POST /api/widget/message, el que de verdad
                // atiende al cliente final) chequea la columna cruda
                // users.webchat_enabled en la base, no el plan. Sin este POST,
                // la pantalla mostraba "activo" y dejaba copiar el código, pero
                // el widget embebido real respondía 403 "Módulo WebChat no
                // activado" apenas alguien le escribía -- confirmado en vivo
                // con un tenant Enterprise real. Fire-and-forget: no bloquea
                // el render, y activate() ya es idempotente (solo prende el
                // booleano) si por algún motivo corre más de una vez.
                api.post('/api/saas/webchat-activate', { instanceId }).catch(() => {});
            }
            if (data.webchat_config) {
                setConfig(prev => ({ ...prev, ...data.webchat_config }));
            }
        } catch (e) {
            console.warn('WebBotConnect: could not load billing status');
            // Default to enabled so dashboard doesn't block Pro users
            setEnabled(true);
        } finally {
            setLoading(false);
        }
    };
        load();
    }, []);

    const saveConfig = async () => {
        setSaving(true);
        try {
            await api.post('/api/saas/webchat-config', { config, instanceId });
            setMsg('✅ Configuración guardada');
            setTimeout(() => setMsg(''), 3000);
        } catch (e) {
            setMsg('❌ Error al guardar');
        } finally {
            setSaving(false);
        }
    };

    const activate = async () => {
        setSaving(true);
        try {
            await api.post('/api/saas/webchat-activate', { instanceId });
            setEnabled(true);
            setMsg('✅ ¡Módulo activado! Ya podés copiar el código.');
        } catch (e) {
            setMsg('❌ Error al activar. Contactá soporte.');
        } finally {
            setSaving(false);
        }
    };

    // Build embed code
    const embedCode = `<!-- 🤖 Bot IA en tu Web — powered by ALEX IO -->
<script
  src="${backendUrl}/widget.js"
  data-tenant="${tenantId}"
  data-instance="${instanceId || ''}"
  data-color="${config.color}"
  data-title="${config.title}"
  data-subtitle="${config.subtitle}"
  data-position="${config.position}"
></script>`;

    const handleCopy = () => {
        navigator.clipboard.writeText(embedCode);
        setCopied(true);
        setTimeout(() => setCopied(false), 2500);
    };

    if (loading) return (
        <div className="flex items-center justify-center py-16">
            <div className="w-6 h-6 border-2 border-indigo-500 border-t-transparent rounded-full animate-spin" />
        </div>
    );

    return (
        <div className="space-y-6 max-w-3xl">

            {/* Header */}
            <div className="flex items-center gap-4 p-5 bg-gradient-to-r from-indigo-900/30 to-purple-900/20 border border-indigo-800/40 rounded-2xl">
                <div className="w-14 h-14 rounded-2xl bg-indigo-600 flex items-center justify-center text-2xl flex-shrink-0">
                    🌐
                </div>
                <div className="flex-1">
                    <h3 className="text-lg font-black text-white">Bot en tu Web</h3>
                    <p className="text-sm text-slate-400">
                        Instalá tu asistente IA en cualquier sitio web en 2 minutos. Sin costos de API. Sin límites técnicos.
                    </p>
                </div>
                <div className="flex-shrink-0">
                    {enabled
                        ? <span className="flex items-center gap-1.5 text-emerald-400 text-xs font-black uppercase bg-emerald-900/30 px-3 py-1.5 rounded-full border border-emerald-800">
                            <span className="w-2 h-2 bg-emerald-400 rounded-full animate-pulse" />
                            Activo
                          </span>
                        : <span className="text-xs font-black uppercase bg-slate-800 text-slate-400 px-3 py-1.5 rounded-full border border-slate-700">
                            Inactivo
                          </span>
                    }
                </div>
            </div>

            {/* Action message */}
            {msg && (
                <div className={`p-3 rounded-xl text-sm font-bold ${msg.startsWith('✅') ? 'bg-emerald-900/30 text-emerald-400 border border-emerald-800' : 'bg-red-900/30 text-red-400 border border-red-800'}`}>
                    {msg}
                </div>
            )}

            {/* Not enabled — upsell */}
            {!enabled && (
                <div className="p-6 bg-slate-900 border border-slate-700 rounded-2xl">
                    <div className="flex items-start gap-4">
                        <div className="text-3xl">🎁</div>
                        <div className="flex-1">
                            <h4 className="font-black text-white text-lg mb-1">¿Comprás hoy? Te regalamos este módulo.</h4>
                            <p className="text-slate-400 text-sm mb-4">
                                El módulo <strong className="text-white">Bot en tu Web</strong> está incluido gratis si activás tu plan <strong className="text-indigo-400">Pro</strong> hoy.
                                Sin costos adicionales. Sin configuración técnica. Listo en 2 minutos.
                            </p>
                            <div className="grid grid-cols-3 gap-3 mb-4">
                                {[
                                    { icon: '🚫', label: 'Sin costos de API' },
                                    { icon: '⚡', label: 'Instalación en 2 min' },
                                    { icon: '🤖', label: 'Misma IA que WhatsApp' }
                                ].map((f, i) => (
                                    <div key={i} className="bg-slate-800 rounded-xl p-3 text-center">
                                        <div className="text-xl mb-1">{f.icon}</div>
                                        <p className="text-[10px] font-bold text-slate-400">{f.label}</p>
                                    </div>
                                ))}
                            </div>
                            <button onClick={activate} disabled={saving}
                                className="flex items-center gap-2 px-6 py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold text-sm transition-all disabled:opacity-50">
                                <Zap size={16} />
                                {saving ? 'Activando...' : 'Activar módulo gratis'}
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Configuration (only if enabled) */}
            {enabled && (
                <>
                    {/* Customization */}
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
                        <h4 className="text-sm font-black text-white uppercase tracking-widest mb-4 flex items-center gap-2">
                            <Palette size={16} className="text-indigo-400" />
                            Personalizar apariencia
                        </h4>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div>
                                <label className="block text-[10px] text-slate-500 uppercase tracking-widest mb-1.5">Color principal</label>
                                <div className="flex items-center gap-3">
                                    <input type="color" value={config.color}
                                        onChange={e => setConfig({...config, color: e.target.value})}
                                        className="w-10 h-10 rounded-lg border-0 cursor-pointer bg-transparent" />
                                    <input type="text" value={config.color}
                                        onChange={e => setConfig({...config, color: e.target.value})}
                                        className="flex-1 bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-indigo-500 font-mono" />
                                </div>
                            </div>
                            <div>
                                <label className="block text-[10px] text-slate-500 uppercase tracking-widest mb-1.5">Posición</label>
                                <div className="flex gap-2">
                                    {['right', 'left'].map(p => (
                                        <button key={p} onClick={() => setConfig({...config, position: p})}
                                            className={`flex-1 py-2 rounded-lg text-sm font-bold transition-all ${config.position === p ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}>
                                            {p === 'right' ? '→ Derecha' : '← Izquierda'}
                                        </button>
                                    ))}
                                </div>
                            </div>
                            <div>
                                <label className="block text-[10px] text-slate-500 uppercase tracking-widest mb-1.5">Título del chat</label>
                                <input type="text" value={config.title}
                                    onChange={e => setConfig({...config, title: e.target.value})}
                                    placeholder="¡Hola! 👋"
                                    className="w-full bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-indigo-500" />
                            </div>
                            <div>
                                <label className="block text-[10px] text-slate-500 uppercase tracking-widest mb-1.5">Subtítulo</label>
                                <input type="text" value={config.subtitle}
                                    onChange={e => setConfig({...config, subtitle: e.target.value})}
                                    placeholder="¿En qué te puedo ayudar?"
                                    className="w-full bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-indigo-500" />
                            </div>
                            <div className="md:col-span-2">
                                <label className="block text-[10px] text-slate-500 uppercase tracking-widest mb-1.5">Mensaje de bienvenida</label>
                                <input type="text" value={config.welcome}
                                    onChange={e => setConfig({...config, welcome: e.target.value})}
                                    placeholder="¡Hola! Soy tu asistente virtual..."
                                    className="w-full bg-slate-800 border border-slate-700 text-white px-3 py-2 rounded-lg text-sm focus:outline-none focus:border-indigo-500" />
                            </div>
                        </div>
                        <div className="flex justify-between items-center mt-4">
                            <button onClick={() => setShowPreview(!showPreview)}
                                className="flex items-center gap-2 text-sm text-indigo-400 hover:text-indigo-300 font-bold">
                                <Play size={14} />
                                {showPreview ? 'Ocultar preview' : 'Ver preview'}
                            </button>
                            <button onClick={saveConfig} disabled={saving}
                                className="px-5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl font-bold text-sm disabled:opacity-50">
                                {saving ? 'Guardando...' : 'Guardar configuración'}
                            </button>
                        </div>

                        {/* Live preview */}
                        {showPreview && (
                            <div className="mt-4 p-4 bg-slate-800 rounded-xl border border-slate-700">
                                <p className="text-[10px] text-slate-500 uppercase tracking-widest mb-3">Preview del widget</p>
                                <div className="relative bg-slate-700 rounded-xl overflow-hidden" style={{ height: 320 }}>
                                    {/* Simulated website background */}
                                    <div className="p-4 space-y-2">
                                        <div className="h-4 bg-slate-600 rounded w-3/4" />
                                        <div className="h-3 bg-slate-600/50 rounded w-1/2" />
                                        <div className="h-3 bg-slate-600/50 rounded w-2/3" />
                                    </div>
                                    {/* Widget preview */}
                                    <div className={`absolute bottom-4 ${config.position === 'right' ? 'right-4' : 'left-4'} flex flex-col items-${config.position === 'right' ? 'end' : 'start'} gap-2`}>
                                        {/* Chat bubble */}
                                        <div className="bg-slate-900 border border-slate-600 rounded-2xl p-3 w-56 shadow-xl">
                                            <div className="flex items-center gap-2 mb-2 pb-2 border-b border-slate-700">
                                                <div className="w-7 h-7 rounded-full flex items-center justify-center text-sm" style={{ background: config.color }}>🤖</div>
                                                <div>
                                                    <p className="text-white text-[11px] font-bold">{config.title}</p>
                                                    <p className="text-slate-500 text-[9px]">{config.subtitle}</p>
                                                </div>
                                            </div>
                                            <p className="text-slate-300 text-[10px] bg-slate-800 px-2 py-1.5 rounded-lg">{config.welcome}</p>
                                        </div>
                                        {/* Button */}
                                        <div className="w-10 h-10 rounded-full shadow-lg flex items-center justify-center" style={{ background: config.color }}>
                                            <MessageSquare size={18} color="white" />
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Embed Code */}
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
                        <h4 className="text-sm font-black text-white uppercase tracking-widest mb-4 flex items-center gap-2">
                            <Code2 size={16} className="text-indigo-400" />
                            Código para instalar en tu web
                        </h4>
                        <div className="relative">
                            <pre className="bg-black/50 border border-slate-700 rounded-xl p-4 text-xs text-emerald-400 font-mono overflow-x-auto whitespace-pre-wrap">
                                {embedCode}
                            </pre>
                            <button onClick={handleCopy}
                                className="absolute top-3 right-3 flex items-center gap-1.5 px-3 py-1.5 bg-slate-700 hover:bg-slate-600 text-white rounded-lg text-xs font-bold transition-all">
                                {copied ? <><Check size={12} /> Copiado!</> : <><Copy size={12} /> Copiar</>}
                            </button>
                        </div>
                    </div>

                    {/* Installation instructions */}
                    <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6">
                        <h4 className="text-sm font-black text-white uppercase tracking-widest mb-4 flex items-center gap-2">
                            <Globe size={16} className="text-indigo-400" />
                            Instrucciones de instalación
                        </h4>
                        <div className="flex gap-2 mb-4 flex-wrap">
                            {PLATFORMS.map(p => (
                                <button key={p.id} onClick={() => setActivePlatform(p.id)}
                                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-bold transition-all ${activePlatform === p.id ? 'bg-indigo-600 text-white' : 'bg-slate-800 text-slate-400 hover:bg-slate-700'}`}>
                                    {p.icon} {p.name}
                                </button>
                            ))}
                        </div>
                        {PLATFORMS.filter(p => p.id === activePlatform).map(p => (
                            <ol key={p.id} className="space-y-2">
                                {p.steps.map((step, i) => (
                                    <li key={i} className="flex items-start gap-3">
                                        <span className="w-6 h-6 rounded-full bg-indigo-900 text-indigo-400 flex items-center justify-center text-xs font-black flex-shrink-0 mt-0.5">
                                            {i + 1}
                                        </span>
                                        <span className="text-sm text-slate-300">{step}</span>
                                    </li>
                                ))}
                                <li className="flex items-start gap-3 mt-4 pt-4 border-t border-slate-800">
                                    <span className="w-6 h-6 rounded-full bg-emerald-900 text-emerald-400 flex items-center justify-center text-xs font-black flex-shrink-0 mt-0.5">✓</span>
                                    <span className="text-sm text-emerald-400 font-bold">¡Listo! El bot aparece automáticamente en tu web.</span>
                                </li>
                            </ol>
                        ))}
                    </div>
                </>
            )}
        </div>
    );
}
