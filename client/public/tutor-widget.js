/**
 * tutor-widget.js — Widget flotante embebible del Tutor de Idiomas IA
 * (ALEX IO), 1 oct 2026 -- mismo patrón exacto que widget.js (WebChat
 * B2B): un <script> que se pega en CUALQUIER sitio (WordPress, Shopify,
 * HTML plano, lo que sea), sin backend propio del sitio, conectando
 * directo a la API real de ALEX IO. A diferencia del WebChat normal
 * (anónimo), acá el alumno necesita loguearse (email + código, ver
 * routes/studentAuth.js) para que su progreso persista entre sesiones --
 * el widget maneja esos 2 pasos (login -> chat) antes de mostrar la
 * conversación.
 *
 * Uso en el sitio del cliente:
 * <script src="https://tuservidor.onrender.com/tutor-widget.js"
 *   data-tenant="TU_TENANT_ID"
 *   data-color="#FF6A00"
 *   data-title="Tutor de Idiomas IA"
 * ></script>
 */
(function () {
  'use strict';

  if (window.__ALEXIO_TUTOR_WIDGET_LOADED__) return;
  window.__ALEXIO_TUTOR_WIDGET_LOADED__ = true;

  const scriptTag = document.currentScript || document.querySelector('script[data-tenant]');

  const CONFIG = {
    tenantId: scriptTag?.getAttribute('data-tenant') || '',
    color:    scriptTag?.getAttribute('data-color')  || '#FF6A00',
    title:    scriptTag?.getAttribute('data-title')  || 'Tutor de Idiomas IA',
    subtitle: scriptTag?.getAttribute('data-subtitle') || 'Practicá idiomas en tiempo real',
    position: scriptTag?.getAttribute('data-position') || 'right',
    apiUrl:   scriptTag?.getAttribute('data-api-url') || (scriptTag?.src ? new URL(scriptTag.src).origin : window.location.origin),
  };

  if (!CONFIG.tenantId) {
    console.warn('[ALEX IO Tutor Widget] data-tenant no configurado. El widget no cargará.');
    return;
  }

  const LANGUAGES = [
    { code: 'en', label: 'Inglés' },
    { code: 'de', label: 'Alemán' },
    { code: 'fr', label: 'Francés' },
    { code: 'pt', label: 'Portugués' },
  ];

  const TOKEN_KEY = `alexio_student_token_${CONFIG.tenantId}`;

  function authHeaders() {
    const t = localStorage.getItem(TOKEN_KEY);
    return t ? { Authorization: `Bearer ${t}` } : {};
  }

  async function api(path, options = {}) {
    const res = await fetch(`${CONFIG.apiUrl}${path}`, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...authHeaders(), ...(options.headers || {}) },
    });
    const data = await res.json().catch(() => ({}));
    return { res, data };
  }

  // ── CSS ──────────────────────────────────────────────────────────────────
  const style = document.createElement('style');
  style.textContent = `
    #alexio-tutor-btn {
      position: fixed; bottom: 24px; ${CONFIG.position === 'left' ? 'left: 24px;' : 'right: 24px;'}
      width: 56px; height: 56px; border-radius: 50%; background: ${CONFIG.color};
      border: none; cursor: pointer; box-shadow: 0 4px 20px rgba(0,0,0,0.3); z-index: 999998;
      display: flex; align-items: center; justify-content: center; transition: transform .2s, box-shadow .2s;
    }
    #alexio-tutor-btn:hover { transform: scale(1.1); box-shadow: 0 6px 25px rgba(0,0,0,0.4); }
    #alexio-tutor-btn svg { width: 26px; height: 26px; fill: white; }
    #alexio-tutor-panel {
      position: fixed; bottom: 90px; ${CONFIG.position === 'left' ? 'left: 24px;' : 'right: 24px;'}
      width: 380px; max-width: calc(100vw - 32px); height: 580px; max-height: calc(100vh - 120px);
      background: #F4EDE4; border-radius: 20px; box-shadow: 0 20px 60px rgba(0,0,0,0.3); z-index: 999997;
      display: none; flex-direction: column; overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }
    #alexio-tutor-panel.open { display: flex; }
    .at-header { background: #080808; padding: 16px 18px; display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
    .at-header-info h3 { color: #fff; font-size: 14px; font-weight: 700; margin: 0; }
    .at-header-info p { color: rgba(255,255,255,0.55); font-size: 11px; margin: 2px 0 0; }
    .at-close { margin-left: auto; background: none; border: none; color: rgba(255,255,255,0.7); cursor: pointer; font-size: 20px; }
    .at-body { flex: 1; overflow-y: auto; padding: 20px; display: flex; flex-direction: column; }
    .at-input, .at-select { width: 100%; padding: 11px 13px; border-radius: 10px; border: 1px solid #DDD2C2; font-size: 14px; margin-bottom: 10px; box-sizing: border-box; background: #fff; }
    .at-btn { width: 100%; padding: 12px; border-radius: 10px; border: none; background: ${CONFIG.color}; color: #fff; font-weight: 700; font-size: 13px; cursor: pointer; }
    .at-btn:disabled { opacity: .55; cursor: default; }
    .at-error { color: #dc2626; font-size: 12px; margin-top: 8px; }
    .at-label { font-size: 12px; color: #6F6A65; margin-bottom: 14px; }
    .at-messages { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px; }
    .at-msg { max-width: 82%; padding: 9px 12px; border-radius: 13px; font-size: 13px; line-height: 1.45; word-break: break-word; }
    .at-msg.bot { background: #fff; color: #080808; align-self: flex-start; border-bottom-left-radius: 4px; }
    .at-msg.user { background: ${CONFIG.color}; color: #fff; align-self: flex-end; border-bottom-right-radius: 4px; }
    .at-msg.typing { opacity: .6; font-style: italic; }
    .at-progress { font-size: 11px; color: #6F6A65; padding: 8px 20px; border-top: 1px solid #DDD2C2; flex-shrink: 0; }
    .at-progress strong { color: #080808; }
    .at-chatbar { display: flex; gap: 8px; padding: 0 20px 16px; flex-shrink: 0; }
    .at-chatbar input { flex: 1; padding: 10px 12px; border-radius: 10px; border: 1px solid #DDD2C2; font-size: 13px; }
    .at-send { width: 38px; height: 38px; border-radius: 50%; background: ${CONFIG.color}; border: none; cursor: pointer; display:flex; align-items:center; justify-content:center; flex-shrink: 0; }
    .at-send svg { width: 16px; height: 16px; fill: white; }
    .at-powered { text-align: center; padding: 6px; font-size: 9px; color: #999; flex-shrink: 0; }
  `;
  document.head.appendChild(style);

  // ── DOM ──────────────────────────────────────────────────────────────────
  const btn = document.createElement('button');
  btn.id = 'alexio-tutor-btn';
  btn.setAttribute('aria-label', 'Abrir tutor de idiomas');
  btn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M12.87 15.07l-2.54-2.51.03-.03c1.74-1.94 2.98-4.17 3.71-6.53H17V4h-7V2H8v2H1v1.99h11.17C11.5 7.92 10.44 9.75 9 11.35 8.07 10.32 7.3 9.19 6.69 8h-2c.73 1.63 1.73 3.17 2.98 4.56l-5.02 4.95L4 19l5-5 3.11 3.11.76-2.04zM18.5 10h-2L12 22h2l1.12-3h4.75L21 22h2l-4.5-12zm-2.62 7l1.62-4.33L19.12 17h-3.24z"/></svg>`;

  const panel = document.createElement('div');
  panel.id = 'alexio-tutor-panel';
  panel.setAttribute('role', 'dialog');
  panel.innerHTML = `
    <div class="at-header">
      <div class="at-header-info"><h3>${CONFIG.title}</h3><p>${CONFIG.subtitle}</p></div>
      <button class="at-close" aria-label="Cerrar">&times;</button>
    </div>
    <div class="at-body" id="at-body"></div>
    <div class="at-powered">Powered by ALEX IO</div>
  `;
  document.body.appendChild(btn);
  document.body.appendChild(panel);

  const bodyEl = panel.querySelector('#at-body');
  let isOpen = false;

  function togglePanel() {
    isOpen = !isOpen;
    panel.classList.toggle('open', isOpen);
    if (isOpen && bodyEl.children.length === 0) render();
  }
  btn.addEventListener('click', togglePanel);
  panel.querySelector('.at-close').addEventListener('click', togglePanel);
  document.addEventListener('click', (e) => {
    if (isOpen && !panel.contains(e.target) && !btn.contains(e.target)) togglePanel();
  });

  // ── Vistas ───────────────────────────────────────────────────────────────
  function renderLoginEmail() {
    bodyEl.innerHTML = `
      <p class="at-label">Ingresá tu email para empezar o continuar tus clases.</p>
      <input class="at-input" id="at-name" type="text" placeholder="Tu nombre" />
      <input class="at-input" id="at-email" type="email" placeholder="tu@email.com" />
      <button class="at-btn" id="at-start-btn">Mandarme el código</button>
      <p class="at-error" id="at-error" style="display:none"></p>
    `;
    bodyEl.querySelector('#at-start-btn').addEventListener('click', handleStart);
  }

  let pendingId = null;
  let lastEmail = '';

  async function handleStart() {
    const email = bodyEl.querySelector('#at-email').value.trim();
    const name = bodyEl.querySelector('#at-name').value.trim();
    const errEl = bodyEl.querySelector('#at-error');
    errEl.style.display = 'none';
    if (!email) return;
    const startBtn = bodyEl.querySelector('#at-start-btn');
    startBtn.disabled = true;
    startBtn.textContent = 'Enviando...';
    try {
      const { res, data } = await api('/api/student/auth/start', {
        method: 'POST',
        body: JSON.stringify({ tenantId: CONFIG.tenantId, email, name: name || undefined }),
      });
      if (!res.ok) throw new Error(data?.error || 'No se pudo enviar el código');
      pendingId = data.pendingId;
      lastEmail = email;
      renderLoginOtp();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
      startBtn.disabled = false;
      startBtn.textContent = 'Mandarme el código';
    }
  }

  function renderLoginOtp() {
    bodyEl.innerHTML = `
      <p class="at-label">Te mandamos un código a <strong>${lastEmail}</strong>. Pegalo acá:</p>
      <input class="at-input" id="at-code" type="text" maxlength="6" placeholder="123456" style="text-align:center;font-size:18px;letter-spacing:4px" />
      <button class="at-btn" id="at-verify-btn">Entrar</button>
      <p class="at-error" id="at-error" style="display:none"></p>
    `;
    bodyEl.querySelector('#at-verify-btn').addEventListener('click', handleVerify);
  }

  async function handleVerify() {
    const code = bodyEl.querySelector('#at-code').value.trim();
    const errEl = bodyEl.querySelector('#at-error');
    errEl.style.display = 'none';
    if (!code) return;
    const verifyBtn = bodyEl.querySelector('#at-verify-btn');
    verifyBtn.disabled = true;
    verifyBtn.textContent = 'Verificando...';
    try {
      const { res, data } = await api('/api/student/auth/verify', {
        method: 'POST',
        body: JSON.stringify({ pendingId, code }),
      });
      if (!res.ok) throw new Error(data?.error || 'Código incorrecto');
      localStorage.setItem(TOKEN_KEY, data.token);
      renderChat();
    } catch (err) {
      errEl.textContent = err.message;
      errEl.style.display = 'block';
      verifyBtn.disabled = false;
      verifyBtn.textContent = 'Entrar';
    }
  }

  let currentLanguage = 'en';
  let chatMessages = [];

  function renderChat() {
    bodyEl.innerHTML = `
      <select class="at-select" id="at-lang-select">
        ${LANGUAGES.map((l) => `<option value="${l.code}" ${l.code === currentLanguage ? 'selected' : ''}>${l.label}</option>`).join('')}
      </select>
      <div class="at-messages" id="at-messages"></div>
      <div class="at-progress" id="at-progress">Cargando progreso...</div>
    `;
    bodyEl.style.display = 'flex';
    bodyEl.style.flexDirection = 'column';
    bodyEl.style.padding = '16px 0 0';

    // La barra de chat va fuera de .at-body para que quede siempre visible
    // (igual que widget.js) -- se agrega como hermano, no adentro del scroll.
    let chatbar = panel.querySelector('.at-chatbar');
    if (!chatbar) {
      chatbar = document.createElement('div');
      chatbar.className = 'at-chatbar';
      chatbar.innerHTML = `
        <input type="text" id="at-chat-input" placeholder="Escribí tu respuesta..." maxlength="1000" />
        <button class="at-send" id="at-chat-send" aria-label="Enviar"><svg viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg></button>
      `;
      panel.insertBefore(chatbar, panel.querySelector('.at-powered'));
    }
    chatbar.style.display = 'flex';

    bodyEl.querySelector('#at-lang-select').addEventListener('change', (e) => {
      currentLanguage = e.target.value;
      chatMessages = [];
      renderMessages();
      loadProgress();
    });
    chatbar.querySelector('#at-chat-send').onclick = sendChatMessage;
    chatbar.querySelector('#at-chat-input').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); sendChatMessage(); }
    };

    renderMessages();
    loadProgress();
  }

  function renderMessages() {
    const msgsEl = bodyEl.querySelector('#at-messages');
    if (!msgsEl) return;
    msgsEl.innerHTML = '';
    chatMessages.forEach((m) => {
      const div = document.createElement('div');
      div.className = `at-msg ${m.role === 'user' ? 'user' : 'bot'}`;
      div.textContent = m.content;
      msgsEl.appendChild(div);
    });
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  async function loadProgress() {
    const progEl = bodyEl.querySelector('#at-progress');
    if (!progEl) return;
    try {
      const { res, data } = await api(`/api/student/chat/progress?language=${currentLanguage}`);
      if (!res.ok) throw new Error('err');
      progEl.innerHTML = data.currentLesson
        ? `Lección actual: <strong>${data.currentLesson.title}</strong> (${data.currentLesson.cefr_level}) -- ${data.completedCount} completadas`
        : 'Todavía no hay lecciones cargadas para este idioma.';
    } catch (_) {
      progEl.textContent = '';
    }
  }

  async function sendChatMessage() {
    const inputEl = panel.querySelector('#at-chat-input');
    const text = (inputEl.value || '').trim();
    if (!text) return;
    inputEl.value = '';
    chatMessages.push({ role: 'user', content: text });
    renderMessages();
    chatMessages.push({ role: 'assistant', content: 'Escribiendo...', typing: true });
    renderMessages();

    try {
      const { res, data } = await api('/api/student/chat/message', {
        method: 'POST',
        body: JSON.stringify({ message: text, language: currentLanguage }),
      });
      chatMessages = chatMessages.filter((m) => !m.typing);
      if (!res.ok) throw new Error(data?.error || 'Error');
      chatMessages.push({ role: 'assistant', content: data.reply });
      renderMessages();
      loadProgress();
    } catch (err) {
      chatMessages = chatMessages.filter((m) => !m.typing);
      chatMessages.push({ role: 'assistant', content: `⚠️ ${err.message}` });
      renderMessages();
    }
  }

  function render() {
    const token = localStorage.getItem(TOKEN_KEY);
    if (token) renderChat(); else renderLoginEmail();
  }
})();
