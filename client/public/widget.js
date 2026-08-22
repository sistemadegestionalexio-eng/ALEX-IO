/**
 * alexio-widget.js — B2B Webchat Flotante para ALEX IO v5
 *
 * Uso en sitio del cliente (WordPress, Shopify, etc.):
 * <script src="https://tuservidor.onrender.com/widget.js"
 *   data-tenant="TU_TENANT_ID"
 *   data-instance="TU_INSTANCE_ID"
 *   data-color="#6366f1"
 *   data-title="Hola 👋"
 *   data-subtitle="¿En qué te puedo ayudar?"
 *   data-position="right"
 * ></script>
 */
(function () {
  'use strict';

  // ── Prevent double load ─────────────────────────────────────────────────────
  if (window.__ALEXIO_WIDGET_LOADED__) return;
  window.__ALEXIO_WIDGET_LOADED__ = true;

  // ── Config from script tag attributes ──────────────────────────────────────
  const scriptTag = document.currentScript ||
    document.querySelector('script[data-tenant]');

  const CONFIG = {
    tenantId:   scriptTag?.getAttribute('data-tenant')   || '',
    instanceId: scriptTag?.getAttribute('data-instance') || '',
    color:      scriptTag?.getAttribute('data-color')    || '#6366f1',
    title:      scriptTag?.getAttribute('data-title')    || '¡Hola! 👋',
    subtitle:   scriptTag?.getAttribute('data-subtitle') || '¿En qué te puedo ayudar?',
    position:   scriptTag?.getAttribute('data-position') || 'right',
    welcome:    scriptTag?.getAttribute('data-welcome')  || '¡Hola! 👋 Soy tu asistente virtual. ¿En qué te puedo ayudar hoy?',
    apiUrl:     scriptTag?.getAttribute('data-api-url')  ||
                (scriptTag?.src ? new URL(scriptTag.src).origin : window.location.origin),
  };

  if (!CONFIG.tenantId) {
    console.warn('[ALEX IO Widget] data-tenant no configurado. El widget no cargará.');
    return;
  }

  // ── Unique session sender ID ────────────────────────────────────────────────
  const STORAGE_KEY = `alexio_sender_${CONFIG.tenantId}`;
  let senderId = sessionStorage.getItem(STORAGE_KEY);
  if (!senderId) {
    senderId = 'web_' + Math.random().toString(36).substr(2, 9) + '_' + Date.now();
    sessionStorage.setItem(STORAGE_KEY, senderId);
  }

  // ── Inject CSS ─────────────────────────────────────────────────────────────
  const style = document.createElement('style');
  style.textContent = `
    #alexio-widget-btn {
      position: fixed;
      bottom: 24px;
      ${CONFIG.position === 'left' ? 'left: 24px;' : 'right: 24px;'}
      width: 56px; height: 56px;
      border-radius: 50%;
      background: ${CONFIG.color};
      border: none; cursor: pointer;
      box-shadow: 0 4px 20px rgba(0,0,0,0.3);
      z-index: 999998;
      display: flex; align-items: center; justify-content: center;
      transition: transform 0.2s, box-shadow 0.2s;
    }
    #alexio-widget-btn:hover { transform: scale(1.1); box-shadow: 0 6px 25px rgba(0,0,0,0.4); }
    #alexio-widget-btn svg { width: 28px; height: 28px; fill: white; }

    #alexio-widget-panel {
      position: fixed;
      bottom: 90px;
      ${CONFIG.position === 'left' ? 'left: 24px;' : 'right: 24px;'}
      width: 370px; max-width: calc(100vw - 32px);
      height: 560px; max-height: calc(100vh - 120px);
      background: #0f172a;
      border-radius: 20px;
      box-shadow: 0 20px 60px rgba(0,0,0,0.5);
      z-index: 999997;
      display: none;
      flex-direction: column;
      overflow: hidden;
      border: 1px solid rgba(255,255,255,0.1);
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }
    #alexio-widget-panel.open { display: flex; }

    .alexio-header {
      background: ${CONFIG.color};
      padding: 16px 18px;
      display: flex; align-items: center; gap: 12px;
    }
    .alexio-avatar {
      width: 42px; height: 42px; border-radius: 50%;
      background: rgba(255,255,255,0.2);
      display: flex; align-items: center; justify-content: center;
      font-size: 20px;
    }
    .alexio-header-info h3 { color: white; font-size: 15px; font-weight: 700; margin: 0; }
    .alexio-header-info p  { color: rgba(255,255,255,0.8); font-size: 12px; margin: 2px 0 0; }
    .alexio-close {
      margin-left: auto; background: none; border: none;
      color: rgba(255,255,255,0.8); cursor: pointer; font-size: 20px; line-height: 1;
    }

    .alexio-messages {
      flex: 1; overflow-y: auto; padding: 16px;
      display: flex; flex-direction: column; gap: 10px;
    }
    .alexio-messages::-webkit-scrollbar { width: 4px; }
    .alexio-messages::-webkit-scrollbar-track { background: transparent; }
    .alexio-messages::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.1); border-radius: 2px; }

    .alexio-msg {
      max-width: 80%; padding: 10px 14px;
      border-radius: 16px; font-size: 14px; line-height: 1.5;
      word-break: break-word;
    }
    .alexio-msg.bot {
      background: rgba(255,255,255,0.08);
      color: #e2e8f0; border-bottom-left-radius: 4px; align-self: flex-start;
    }
    .alexio-msg.user {
      background: ${CONFIG.color};
      color: white; border-bottom-right-radius: 4px; align-self: flex-end;
    }
    .alexio-msg.typing { opacity: 0.6; font-style: italic; }

    .alexio-input-row {
      padding: 12px 16px;
      border-top: 1px solid rgba(255,255,255,0.07);
      display: flex; gap: 10px; align-items: center; background: #0f172a;
    }
    .alexio-input {
      flex: 1; background: rgba(255,255,255,0.07);
      border: 1px solid rgba(255,255,255,0.1);
      border-radius: 12px; padding: 10px 14px;
      color: white; font-size: 14px; outline: none;
      resize: none; height: 40px; line-height: 20px;
    }
    .alexio-input::placeholder { color: rgba(255,255,255,0.3); }
    .alexio-input:focus { border-color: ${CONFIG.color}; }
    .alexio-send {
      width: 40px; height: 40px; border-radius: 50%;
      background: ${CONFIG.color}; border: none;
      cursor: pointer; display: flex; align-items: center; justify-content: center;
      transition: opacity 0.2s; flex-shrink: 0;
    }
    .alexio-send:hover { opacity: 0.85; }
    .alexio-send svg { width: 18px; height: 18px; fill: white; }

    .alexio-powered {
      text-align: center; padding: 6px;
      font-size: 10px; color: rgba(255,255,255,0.2);
    }
  `;
  document.head.appendChild(style);

  // ── Build DOM ───────────────────────────────────────────────────────────────
  const btn = document.createElement('button');
  btn.id = 'alexio-widget-btn';
  btn.setAttribute('aria-label', 'Abrir chat');
  btn.innerHTML = `<svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
    <path d="M20 2H4c-1.1 0-2 .9-2 2v18l4-4h14c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2z"/>
  </svg>`;

  const panel = document.createElement('div');
  panel.id = 'alexio-widget-panel';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', 'Chat');
  panel.innerHTML = `
    <div class="alexio-header">
      <div class="alexio-avatar">🤖</div>
      <div class="alexio-header-info">
        <h3>${CONFIG.title}</h3>
        <p>${CONFIG.subtitle}</p>
      </div>
      <button class="alexio-close" aria-label="Cerrar">&times;</button>
    </div>
    <div class="alexio-messages" id="alexio-messages"></div>
    <div class="alexio-input-row">
      <input type="text" class="alexio-input" id="alexio-input"
        placeholder="Escribí tu mensaje..." maxlength="1000" autocomplete="off" />
      <button class="alexio-send" id="alexio-send" aria-label="Enviar">
        <svg viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg>
      </button>
    </div>
    <div class="alexio-powered">Powered by ALEX IO</div>
  `;

  document.body.appendChild(btn);
  document.body.appendChild(panel);

  // ── State ───────────────────────────────────────────────────────────────────
  let isOpen    = false;
  let isLoading = false;
  let history   = [];

  const messagesEl = document.getElementById('alexio-messages');
  const inputEl    = document.getElementById('alexio-input');
  const sendEl     = document.getElementById('alexio-send');

  // ── Helpers ─────────────────────────────────────────────────────────────────
  function addMessage(text, role, options = {}) {
    const div = document.createElement('div');
    div.className = `alexio-msg ${role}`;
    div.textContent = text;
    
    // Aplicar accesibilidad si el backend la devuelve
    if (options.fontSizeMultiplier && options.fontSizeMultiplier > 1) {
      div.style.fontSize = `${14 * options.fontSizeMultiplier}px`;
      div.style.lineHeight = '1.8';
    }
    if (options.highContrast) {
      div.style.fontWeight = '500';
      div.style.letterSpacing = '0.02em';
    }
    
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;
    return div;
  }

  function setTyping(show) {
    let dot = document.getElementById('alexio-typing');
    if (show && !dot) {
      dot = addMessage('Escribiendo...', 'bot typing');
      dot.id = 'alexio-typing';
    } else if (!show && dot) {
      dot.remove();
    }
  }

  // ── Send message ────────────────────────────────────────────────────────────
  async function sendMessage() {
    const text = (inputEl.value || '').trim();
    if (!text || isLoading) return;

    inputEl.value = '';
    isLoading = true;
    sendEl.disabled = true;

    addMessage(text, 'user');
    history.push({ role: 'user', content: text });
    setTyping(true);

    try {
      const res = await fetch(`${CONFIG.apiUrl}/api/widget/message`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          senderId,
          tenantId:   CONFIG.tenantId,
          instanceId: CONFIG.instanceId,
          history:    history.slice(-10)
        })
      });

      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();

      const reply = data.reply || data.response || 'Lo siento, no pude procesar tu mensaje.';
      history.push({ role: 'assistant', content: reply });
      setTyping(false);
      
      const accessibility = data.accessibility || {};
      addMessage(reply, 'bot', accessibility);

      // Si hay quick replies, mostrarlos como botones
      if (data.quickReplies && data.quickReplies.length > 0) {
        const qrDiv = document.createElement('div');
        qrDiv.className = 'alexio-quick-replies';
        qrDiv.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;margin:8px 0;';
        
        data.quickReplies.forEach(qr => {
          const btn = document.createElement('button');
          btn.textContent = qr;
          btn.style.cssText = `
            padding: 12px 20px;
            background: ${CONFIG.color || '#3b82f6'};
            color: white;
            border: none;
            border-radius: 24px;
            font-size: 16px;
            cursor: pointer;
            min-height: 48px;
          `;
          btn.onclick = () => {
            inputEl.value = qr.replace(/[✅❌🔄]/gu, '').trim();
            sendMessage();
          };
          qrDiv.appendChild(btn);
        });
        
        messagesEl.appendChild(qrDiv);
        messagesEl.scrollTop = messagesEl.scrollHeight;
      }

    } catch (err) {
      setTyping(false);
      addMessage('Hubo un error. Por favor intentá de nuevo.', 'bot');
      console.error('[ALEX IO Widget] Error:', err.message);
    } finally {
      isLoading = false;
      sendEl.disabled = false;
      inputEl.focus();
    }
  }

  // ── Welcome message ─────────────────────────────────────────────────────────
  function showWelcome() {
    if (messagesEl.children.length === 0) {
      addMessage(CONFIG.welcome, 'bot');
    }
  }

  // ── Toggle panel ────────────────────────────────────────────────────────────
  function togglePanel() {
    isOpen = !isOpen;
    panel.classList.toggle('open', isOpen);
    btn.setAttribute('aria-expanded', isOpen);
    if (isOpen) {
      showWelcome();
      setTimeout(() => inputEl.focus(), 100);
    }
  }

  // ── Events ──────────────────────────────────────────────────────────────────
  btn.addEventListener('click', togglePanel);
  panel.querySelector('.alexio-close').addEventListener('click', togglePanel);

  sendEl.addEventListener('click', sendMessage);
  inputEl.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  });

  // Close on outside click
  // 22 agosto 2026: `e.target !== btn` solo matcheaba un click en el
  // <button> exacto -- pero btn contiene un <svg><path> (el ícono del
  // chat), y el click real del usuario cae sobre ESE elemento interno,
  // no sobre el <button> en sí. Resultado: el propio listener del botón
  // abría el panel y, en el MISMO evento (bubble hasta document), este
  // listener lo detectaba como "click afuera" y lo volvía a cerrar --
  // el panel abría y cerraba en el mismo click, sin que el usuario viera
  // nada. Confirmado real embebiendo el widget en un sitio de cliente
  // real. Fix: btn.contains(e.target) cubre cualquier click dentro del
  // botón, ícono incluido.
  document.addEventListener('click', (e) => {
    if (isOpen && !panel.contains(e.target) && !btn.contains(e.target)) {
      togglePanel();
    }
  });

})();
