import React, { useState } from 'react';
import { HelpCircle, MessageSquare, AlertCircle, Settings, Book, Bot, Send } from 'lucide-react';
import ReactMarkdown from 'react-markdown';

const manualContent = `
# 🚀 Manual Super Fácil de ALEX IO

¡Hola! Bienvenido a tu nuevo panel de control. Aquí vas a crear a tu propio asistente virtual (un bot super inteligente) para que responda los mensajes de tu negocio automáticamente. ¡No necesitas saber programar, es más fácil que armar un perfil en redes sociales!

Sigue estos pasos y tendrás a tu bot trabajando en minutos.

---

## 1️⃣ Entrar al Panel (Tu Centro de Control)
1. **Inicia sesión** con tu correo y contraseña.
2. Al entrar, verás el **Dashboard** (tu pantalla principal). Aquí podrás ver cuántos mensajes ha respondido tu bot y cuántos clientes nuevos tienes.

---

## 2️⃣ Crear a tu Asistente (El Cerebro)
¡Vamos a darle vida a tu bot!
1. Ve a la sección **1. Inicializar Bot**.
2. Dale un **Nombre** (por ejemplo: "Asistente de Ventas").
3. **Elige cómo quieres que hable:** ¿Quieres que sea súper profesional o más amigable y relajado?
4. **Instrucciones (El Prompt):** Aquí le dices qué tiene que hacer. Ejemplo: *"Eres el asistente de mi tienda de zapatillas. Tienes que responder dudas sobre tallas y pedir el nombre del cliente para agendar su compra."*
5. ¡Guarda los cambios! Tu bot ya tiene cerebro.

---

## 3️⃣ Conectar los Canales (Por dónde va a hablar)
Ahora tenemos que enchufar el bot a tus redes sociales para que empiece a responder. Ve a la pestaña de **3. Conectar Canales**:

### 🟢 WhatsApp
Tienes tres opciones, elige la que más te guste:
*   **Baileys (Código QR):** ¡Es gratis! Solo escaneas un código QR con tu celular (como si abrieras WhatsApp Web) y listo.
*   **Meta Cloud:** Es la forma oficial de Facebook. Ideal si tienes una empresa grande.
*   **360Dialog:** Otra forma oficial y súper rápida.

### 🟣 Instagram y Facebook (Meta)
1. Haz clic en **Conectar con Meta**.
2. Inicia sesión con tu Facebook.
3. Elige tu página de Facebook y tu cuenta de Instagram. ¡Y ya está! El bot responderá los mensajes directos (DMs) y los comentarios.

### 🔵 WebChat (El chat para tu página web)
¿Tienes una página web? Puedes poner una burbuja de chat ahí.
1. Ve a **WebChat**.
2. Copia un pequeño código que te damos.
3. Pégalo en tu página web. ¡Aparecerá una burbuja de chat mágica para tus visitantes!

### 📧 Correo Electrónico (Email Inteligente)
El bot también puede leer y responder correos. Solo pon la dirección de correo de tu negocio y el bot se encargará de los clientes que escriban por ahí.

### 👾 Discord
¿Quieres que el bot responda en tu servidor de Discord?
1. Ve a la página **Discord Developer Portal** en tu navegador.
2. Crea una "New Application" (Nueva Aplicación) y ponle el nombre de tu bot.
3. Ve a la pestaña **"Bot"** en el menú de la izquierda y haz clic en "Reset Token" o "Copy Token".
4. Pega ese código largo (tu Token) aquí en la plataforma. ¡Y listo!

### 🎵 TikTok
Si vendes por TikTok Shop y quieres que el bot responda los mensajes de la tienda:
1. Entra a tu cuenta de **TikTok Seller Center**.
2. Ve a la sección de **"App & Service"** (Aplicaciones y Servicios) y busca Integraciones / API.
3. Ahí podrás generar un "Access Token" (Token de Acceso) y copiar tu "Seller ID" (Tu código de vendedor).
4. Pega esos dos datos aquí. ¡Magia, tu tienda está conectada!

---

## 🎧 4️⃣ ¡NUEVO! Sección de Atención al Cliente
A veces las cosas fallan o quizás quieres que tu bot haga algo diferente y no sabes cómo configurarlo. ¡No te preocupes, no estás solo!

Si estás en el panel de control (Dashboard) y tienes una duda, encuentras un error o quieres pedirnos una modificación especial, haz click en el botón "Contactar con Soporte" abajo.
`;

const CustomerSupport = () => {
  const [showChat, setShowChat] = useState(false);
  const [chatMessage, setChatMessage] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [chatHistory, setChatHistory] = useState([
    { role: 'bot', content: '¡Hola! Soy el bot de soporte técnico de ALEX IO. ¿En qué te puedo ayudar hoy? Si encontraste un error o necesitas una modificación a tu bot, escríbelo aquí y yo abriré un ticket con el equipo de humanos.' }
  ]);

  const handleSendMessage = async (e) => {
    e.preventDefault();
    const text = chatMessage.trim();
    if (!text || isLoading) return;

    const userMsg = { role: 'user', content: text };
    const updatedHistory = [...chatHistory, userMsg];
    setChatHistory(updatedHistory);
    setChatMessage('');
    setIsLoading(true);

    try {
      const token = localStorage.getItem('alex_io_token')
        || localStorage.getItem('alex_token')
        || sessionStorage.getItem('alex_io_token')
        || '';

      const res = await fetch('/api/saas/support/ask', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { 'Authorization': `Bearer ${token}` } : {})
        },
        body: JSON.stringify({ 
          question: text,
          history: chatHistory.map(m => ({ role: m.role, content: m.content }))
        })
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      let botResponse = data.answer || data.message || 'Lo siento, no pude procesar tu consulta.';
      if (data.resolved === false && data.ticket_id) {
        botResponse += `\n\n**ID del Ticket:** ${data.ticket_id}`;
      } else if (data.resolved === true) {
        botResponse += `\n\n---\n*¿Esto no te ayudó? Escribe tu consulta detallada para abrir un ticket.*`;
      }

      setChatHistory(prev => [...prev, {
        role: 'bot',
        content: botResponse
      }]);
    } catch (err) {
      console.error('[Support Chat]', err.message);
      setChatHistory(prev => [...prev, {
        role: 'bot',
        content: 'Hubo un error al conectar con el soporte. Por favor escribinos a alexio@gmail.com o intentá de nuevo.'
      }]);
    } finally {
      setIsLoading(false);
    }
  };

  const getMsgContainerClass = (role) => {
    return 'flex ' + (role === 'user' ? 'justify-end' : 'justify-start');
  };

  const getMsgBubbleClass = (role) => {
    const base = 'max-w-[80%] rounded-2xl p-4 ';
    if (role === 'user') {
      return base + 'bg-indigo-600 text-white rounded-tr-none';
    }
    return base + 'bg-white/5 border border-white/10 text-slate-300 rounded-tl-none';
  };

  return (
    <div className="p-8 space-y-8 animate-in fade-in duration-700 h-full overflow-y-auto">
      <div className="flex justify-between items-center mb-8">
        <div>
          <h1 className="text-4xl font-black text-white tracking-tighter uppercase italic flex items-center gap-4">
            <HelpCircle size={36} className="text-indigo-500" />
            Atención al Cliente
          </h1>
          <p className="text-slate-500 mt-2 text-lg">Guía de usuario paso a paso y soporte técnico en vivo.</p>
        </div>
        <button 
          onClick={() => setShowChat(!showChat)}
          className="flex items-center gap-3 px-6 py-4 bg-indigo-600 hover:bg-indigo-500 text-white rounded-2xl font-black uppercase tracking-widest transition-all shadow-xl shadow-indigo-600/20 active:scale-95 border-none"
        >
          {showChat ? <Book size={20} /> : <MessageSquare size={20} />}
          {showChat ? 'Ver Manual' : 'Soporte en Vivo'}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {!showChat ? (
          <div className="lg:col-span-3 bg-slate-900/60 border border-white/5 rounded-[3rem] p-10 prose prose-invert max-w-none prose-headings:font-black prose-headings:uppercase prose-headings:tracking-widest prose-h1:text-indigo-400 prose-h2:text-indigo-300">
            <ReactMarkdown>{manualContent}</ReactMarkdown>
          </div>
        ) : (
          <>
            <div className="lg:col-span-1 space-y-6">
              <div className="bg-slate-900/60 border border-white/5 rounded-[2rem] p-8">
                <div className="flex items-center gap-4 mb-6">
                  <div className="w-12 h-12 bg-rose-500/10 rounded-2xl flex items-center justify-center text-rose-500">
                    <AlertCircle size={24} />
                  </div>
                  <div>
                    <h3 className="font-black text-white uppercase tracking-widest">¿Errores?</h3>
                    <p className="text-xs text-slate-500">Repórtalos aquí y los arreglaremos enseguida.</p>
                  </div>
                </div>
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-emerald-500/10 rounded-2xl flex items-center justify-center text-emerald-500">
                    <Settings size={24} />
                  </div>
                  <div>
                    <h3 className="font-black text-white uppercase tracking-widest">¿Modificaciones?</h3>
                    <p className="text-xs text-slate-500">Pídenos cambios específicos para tu bot.</p>
                  </div>
                </div>
              </div>
            </div>

            <div className="lg:col-span-2 bg-slate-900/60 border border-white/5 rounded-[3rem] p-6 flex flex-col h-[600px]">
              <div className="flex-1 overflow-y-auto space-y-4 mb-6 pr-4 custom-scrollbar">
                {chatHistory.map((msg, idx) => (
                  <div key={idx} className={getMsgContainerClass(msg.role)}>
                    <div className={getMsgBubbleClass(msg.role)}>
                      <div className="flex items-center gap-2 mb-2 opacity-60">
                        {msg.role === 'bot' ? <Bot size={14} /> : <span className="text-[10px] uppercase font-black tracking-widest">TÚ</span>}
                      </div>
                      <div className="leading-relaxed prose prose-invert max-w-none">
                        <ReactMarkdown>{msg.content}</ReactMarkdown>
                      </div>
                    </div>
                  </div>
                ))}
                {isLoading && (
                  <div className="flex justify-start">
                    <div className="flex items-center gap-1.5 px-4 py-3 bg-slate-800 rounded-2xl rounded-bl-sm">
                      <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{animationDelay:'0ms'}} />
                      <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{animationDelay:'150ms'}} />
                      <span className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{animationDelay:'300ms'}} />
                    </div>
                  </div>
                )}
              </div>

              <form onSubmit={handleSendMessage} className="relative mt-auto">
                <input 
                  type="text" 
                  value={chatMessage}
                  onChange={(e) => setChatMessage(e.target.value)}
                  placeholder="Describe tu error o la modificación que necesitas..."
                  className="w-full bg-black/50 border border-white/10 rounded-2xl pl-6 pr-16 py-4 text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500/50 transition-colors"
                />
                <button 
                  type="submit"
                  disabled={!chatMessage.trim() || isLoading}
                  className="absolute right-2 top-2 bottom-2 aspect-square bg-indigo-600 hover:bg-indigo-500 disabled:bg-slate-800 disabled:text-slate-600 text-white rounded-xl flex items-center justify-center transition-colors"
                >
                  <Send size={18} />
                </button>
              </form>
            </div>
          </>
        )}
      </div>
    </div>
  );
};

export default CustomerSupport;
