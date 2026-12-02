import React, { useState, useEffect } from 'react';
import { motion } from 'framer-motion';
import { MessageCircle, Mail, Instagram, Facebook, Smartphone, PhoneCall, Send, X } from 'lucide-react';
import { fetchJsonWithApiFallback, getAuthHeaders } from '../../api';
import { getChannelLabel } from '../../utils/channelIcons';

// Panel lateral de lectura de conversación real + reclasificación manual
// de temperatura -- reusa el mismo endpoint que ya usa Live Chat
// (GET /api/saas/messages?instance_id=X&remote_jid=Y), sin construir un
// endpoint nuevo. Arregla la queja "no se puede leer los mensajes" (antes
// el botón de mensaje no tenía onClick).
//
// Extraído de CrmProTab.jsx (refactor de estructura, sin cambio de
// comportamiento) -- ver CLAUDE.md.
export default function ConversationDrawer({ lead, onClose, onSetTemperature, channelLabels }) {
  const [messages, setMessages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [composeChannel, setComposeChannel] = useState(null);
  const [composeText, setComposeText] = useState('');
  const [composeSending, setComposeSending] = useState(false);
  const [composeError, setComposeError] = useState(null);

  const leadChannel = String(lead.channel || '').toLowerCase();
  const hasConversation = !!(lead.instance_id && lead.remote_jid);

  const openCompose = (channel) => {
    setComposeChannel(channel);
    setComposeText('');
    setComposeError(null);
  };

  const handleSendQuickMessage = async () => {
    if (!composeText.trim() || !hasConversation) return;
    setComposeSending(true);
    setComposeError(null);
    try {
      const res = await fetchJsonWithApiFallback('/api/saas/messages/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...getAuthHeaders() },
        body: JSON.stringify({ instanceId: lead.instance_id, remoteJid: lead.remote_jid, text: composeText.trim() })
      });
      if (!res.response.ok) throw new Error(res.data?.error || 'No se pudo enviar el mensaje');
      setComposeChannel(null);
      setComposeText('');
    } catch (err) {
      setComposeError(err.message);
    } finally {
      setComposeSending(false);
    }
  };

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      try {
        if (!lead.instance_id || !lead.remote_jid) {
          setMessages([]);
          return;
        }
        const { data } = await fetchJsonWithApiFallback(
          `/api/saas/messages?instance_id=${encodeURIComponent(lead.instance_id)}&remote_jid=${encodeURIComponent(lead.remote_jid)}&limit=100`,
          { headers: getAuthHeaders() }
        );
        // El endpoint devuelve más reciente primero -- se invierte para
        // mostrar la conversación en orden cronológico (más viejo arriba).
        const raw = data.messages || data || [];
        if (!cancelled) setMessages([...raw].reverse());
      } catch (e) {
        console.error('Error cargando conversación:', e.message);
        if (!cancelled) setMessages([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, [lead.id]);

  return (
    <motion.div
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      className="fixed inset-0 bg-black/40 z-50 flex items-center justify-end"
      onClick={onClose}
    >
      <motion.div
        initial={{ x: 400, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 400, opacity: 0 }}
        onClick={e => e.stopPropagation()}
        className="bg-white border-l border-slate-200 shadow-2xl h-full w-full max-w-md flex flex-col"
      >
        <div className="p-5 border-b border-slate-200 flex items-center justify-between">
          <div>
            <h3 className="text-sm font-bold text-[#0F172A]">{lead.name || 'Lead Anónimo'}</h3>
            <p className="text-xs text-slate-400 font-mono">{lead.phone ? `+${lead.phone}` : 'Sin teléfono identificado'}</p>
            {lead.email && <p className="text-xs text-slate-400">{lead.email}</p>}
          </div>
          <button onClick={onClose} aria-label="Cerrar conversación" className="text-slate-400 hover:text-[#0F172A]">
            <X size={18} />
          </button>
        </div>

        <div className="p-4 border-b border-slate-200">
          <p className="text-[10px] font-semibold text-slate-500 mb-2">Reclasificar manualmente</p>
          <div className="flex gap-2">
            <button onClick={() => onSetTemperature(lead, 'COLD')} className="flex-1 px-2 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-600 hover:bg-slate-200 transition-all">❄️ Frío</button>
            <button onClick={() => onSetTemperature(lead, 'WARM')} className="flex-1 px-2 py-1.5 rounded-lg text-xs font-semibold bg-amber-50 text-amber-700 hover:bg-amber-100 transition-all">⚡ Tibio</button>
            <button onClick={() => onSetTemperature(lead, 'HOT')} className="flex-1 px-2 py-1.5 rounded-lg text-xs font-semibold bg-emerald-50 text-emerald-700 hover:bg-emerald-100 transition-all">🔥 Caliente</button>
          </div>
        </div>

        <div className="p-4 border-b border-slate-200">
          <p className="text-[10px] font-semibold text-slate-500 mb-2">Contactar por</p>
          <div className="flex gap-1.5">
            <a
              href={lead.phone ? `https://wa.me/${lead.phone}` : undefined}
              target="_blank" rel="noreferrer"
              title={lead.phone ? 'Abrir WhatsApp' : 'Sin teléfono identificado'}
              aria-label="Contactar por WhatsApp"
              className={`flex-1 flex items-center justify-center p-2 rounded-lg transition-all ${lead.phone ? 'text-emerald-600 bg-emerald-50 hover:bg-emerald-100' : 'text-slate-200 pointer-events-none bg-slate-50'}`}
            >
              <MessageCircle size={16} />
            </a>
            <a
              href={lead.email ? `mailto:${lead.email}` : undefined}
              title={lead.email ? 'Enviar email' : 'Sin email identificado'}
              aria-label="Contactar por email"
              className={`flex-1 flex items-center justify-center p-2 rounded-lg transition-all ${lead.email ? 'text-blue-600 bg-blue-50 hover:bg-blue-100' : 'text-slate-200 pointer-events-none bg-slate-50'}`}
            >
              <Mail size={16} />
            </a>
            <button
              onClick={() => leadChannel === 'instagram' && openCompose('instagram')}
              title={leadChannel === 'instagram' ? 'Mandar un mensaje por Instagram' : 'Este lead no llegó por Instagram'}
              aria-label="Contactar por Instagram"
              disabled={leadChannel !== 'instagram'}
              className={`flex-1 flex items-center justify-center p-2 rounded-lg transition-all ${leadChannel === 'instagram' ? 'text-pink-600 bg-pink-50 hover:bg-pink-100' : 'text-slate-200 bg-slate-50 cursor-not-allowed'}`}
            >
              <Instagram size={16} />
            </button>
            <button
              onClick={() => leadChannel === 'messenger' && openCompose('messenger')}
              title={leadChannel === 'messenger' ? 'Mandar un mensaje por Facebook' : 'Este lead no llegó por Facebook'}
              aria-label="Contactar por Facebook"
              disabled={leadChannel !== 'messenger'}
              className={`flex-1 flex items-center justify-center p-2 rounded-lg transition-all ${leadChannel === 'messenger' ? 'text-blue-700 bg-blue-50 hover:bg-blue-100' : 'text-slate-200 bg-slate-50 cursor-not-allowed'}`}
            >
              <Facebook size={16} />
            </button>
            <button
              onClick={() => leadChannel === 'tiktok' && openCompose('tiktok')}
              title={leadChannel === 'tiktok' ? 'Mandar un mensaje por TikTok' : 'Este lead no llegó por TikTok'}
              aria-label="Contactar por TikTok"
              disabled={leadChannel !== 'tiktok'}
              className={`flex-1 flex items-center justify-center p-2 rounded-lg transition-all ${leadChannel === 'tiktok' ? 'text-slate-800 bg-slate-100 hover:bg-slate-200' : 'text-slate-200 bg-slate-50 cursor-not-allowed'}`}
            >
              <Smartphone size={16} />
            </button>
            <button
              disabled
              title="Llamada saliente por IA -- próximamente"
              aria-label="Telnyx -- próximamente"
              className="flex-1 flex items-center justify-center p-2 rounded-lg text-slate-200 bg-slate-50 cursor-not-allowed"
            >
              <PhoneCall size={16} />
            </button>
          </div>

          {composeChannel && (
            <div className="mt-2.5 pt-2.5 border-t border-slate-100">
              <p className="text-[10px] font-semibold text-slate-500 mb-1.5">Mensaje por {getChannelLabel(composeChannel, channelLabels)}</p>
              <textarea
                value={composeText}
                onChange={(e) => setComposeText(e.target.value)}
                placeholder="Escribí el mensaje..."
                rows={3}
                className="w-full text-xs border border-slate-200 rounded-lg p-2 focus:outline-none focus:border-[#F97316] resize-none"
              />
              {composeError && <p className="text-[10px] text-red-500 mt-1">{composeError}</p>}
              <div className="flex gap-2 mt-1.5">
                <button
                  onClick={handleSendQuickMessage}
                  disabled={composeSending || !composeText.trim()}
                  className="flex-1 flex items-center justify-center gap-1.5 px-2 py-1.5 rounded-lg text-xs font-semibold bg-[#F97316] text-white hover:bg-orange-600 disabled:opacity-50 transition-all"
                >
                  <Send size={12} /> {composeSending ? 'Enviando...' : 'Enviar'}
                </button>
                <button
                  onClick={() => setComposeChannel(null)}
                  className="px-2 py-1.5 rounded-lg text-xs font-semibold text-slate-500 hover:bg-slate-100 transition-all"
                >
                  Cancelar
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3">
          {loading ? (
            <div className="text-center text-slate-400 text-sm py-8">Cargando conversación...</div>
          ) : messages.length === 0 ? (
            <div className="text-center text-slate-400 text-sm py-8 italic">Sin mensajes registrados para esta conversación.</div>
          ) : (
            messages.map((m, i) => (
              <div key={m.id || i} className={`flex ${m.direction === 'OUTBOUND' || m.direction === 'outbound' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[80%] px-3 py-2 rounded-2xl text-xs ${m.direction === 'OUTBOUND' || m.direction === 'outbound' ? 'bg-[#F97316] text-white' : 'bg-slate-100 text-[#0F172A]'}`}>
                  {m.content}
                </div>
              </div>
            ))
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}
