/**
 * interview-coach-widget.js — Widget flotante embebible del Coach de
 * Entrevistas IA (ALEX IO), 1 oct 2026 -- clon exacto de
 * tutor-widget.js (mismo patrón que widget.js/WebChat B2B): un <script>
 * que se pega en CUALQUIER sitio, sin backend propio, conectando directo
 * a la API real de ALEX IO. El alumno se loguea (email + código) para que
 * su progreso persista entre sesiones.
 *
 * Uso en el sitio del cliente:
 * <script src="https://tuservidor.onrender.com/interview-coach-widget.js"
 *   data-tenant="TU_TENANT_ID"
 *   data-track="general"
 *   data-color="#FF6A00"
 *   data-title="Coach de Entrevistas IA"
 * ></script>
 */
(function () {
  'use strict';

  if (window.__ALEXIO_COACH_WIDGET_LOADED__) return;
  window.__ALEXIO_COACH_WIDGET_LOADED__ = true;

  const scriptTag = document.currentScript || document.querySelector('script[data-tenant][src*="interview-coach-widget"]');

  const CONFIG = {
    tenantId: scriptTag?.getAttribute('data-tenant') || '',
    track:    scriptTag?.getAttribute('data-track')  || 'general',
    color:    scriptTag?.getAttribute('data-color')  || '#FF6A00',
    title:    scriptTag?.getAttribute('data-title')  || 'Coach de Entrevistas IA',
    subtitle: scriptTag?.getAttribute('data-subtitle') || 'Practicá tu próxima entrevista',
    position: scriptTag?.getAttribute('data-position') || 'right',
    apiUrl:   scriptTag?.getAttribute('data-api-url') || (scriptTag?.src ? new URL(scriptTag.src).origin : window.location.origin),
  };

  if (!CONFIG.tenantId) {
    console.warn('[ALEX IO Coach Widget] data-tenant no configurado. El widget no cargará.');
    return;
  }

  const TOKEN_KEY = `alexio_coach_token_${CONFIG.tenantId}`;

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
    #alexio-coach-btn {
      position: fixed; bottom: 24px; ${CONFIG.position === 'left' ? 'left: 24px;' : 'right: 24px;'}
      width: 56px; height: 56px; border-radius: 50%; background: ${CONFIG.color};
      border: none; cursor: pointer; box-shadow: 0 4px 20px rgba(0,0,0,0.3); z-index: 999998;
      display: flex; align-items: center; justify-content: center; transition: transform .2s, box-shadow .2s;
    }
    #alexio-coach-btn:hover { transform: scale(1.1); box-shadow: 0 6px 25px rgba(0,0,0,0.4); }
    #alexio-coach-btn svg { width: 26px; height: 26px; fill: white; }
    #alexio-coach-panel {
      position: fixed; bottom: 90px; ${CONFIG.position === 'left' ? 'left: 24px;' : 'right: 24px;'}
      width: 380px; max-width: calc(100vw - 32px); height: 580px; max-height: calc(100vh - 120px);
      background: #F4EDE4; border-radius: 20px; box-shadow: 0 20px 60px rgba(0,0,0,0.3); z-index: 999997;
      display: none; flex-direction: column; overflow: hidden;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
    }
    #alexio-coach-panel.open { display: flex; }
    .ac-header { background: #080808; padding: 16px 18px; display: flex; align-items: center; gap: 10px; flex-shrink: 0; }
    .ac-header-info h3 { color: #fff; font-size: 14px; font-weight: 700; margin: 0; }
    .ac-header-info p { color: rgba(255,255,255,0.55); font-size: 11px; margin: 2px 0 0; }
    .ac-close { margin-left: auto; background: none; border: none; color: rgba(255,255,255,0.7); cursor: pointer; font-size: 20px; }
    .ac-body { flex: 1; overflow-y: auto; padding: 20px; display: flex; flex-direction: column; }
    .ac-input { width: 100%; padding: 11px 13px; border-radius: 10px; border: 1px solid #DDD2C2; font-size: 14px; margin-bottom: 10px; box-sizing: border-box; background: #fff; }
    .ac-btn { width: 100%; padding: 12px; border-radius: 10px; border: none; background: ${CONFIG.color}; color: #fff; font-weight: 700; font-size: 13px; cursor: pointer; }
    .ac-btn:disabled { opacity: .55; cursor: default; }
    .ac-error { color: #dc2626; font-size: 12px; margin-top: 8px; }
    .ac-label { font-size: 12px; color: #6F6A65; margin-bottom: 14px; }
    .ac-messages { flex: 1; overflow-y: auto; display: flex; flex-direction: column; gap: 8px; margin-bottom: 10px; }
    .ac-msg { max-width: 82%; padding: 9px 12px; border-radius: 13px; font-size: 13px; line-height: 1.45; word-break: break-word; }
    .ac-msg.bot { background: #fff; color: #080808; align-self: flex-start; border-bottom-left-radius: 4px; }
    .ac-msg.user { background: ${CONFIG.color}; color: #fff; align-self: flex-end; border-bottom-right-radius: 4px; }
    .ac-msg.typing { opacity: .6; font-style: italic; }
    .ac-progress { font-size: 11px; color: #6F6A65; padding: 8px 20px; border-top: 1px solid #DDD2C2; flex-shrink: 0; }
    .ac-progress strong { color: #080808; }
    .ac-chatbar { display: flex; gap: 8px; padding: 0 20px 16px; flex-shrink: 0; }
    .ac-chatbar input { flex: 1; padding: 10px 12px; border-radius: 10px; border: 1px solid #DDD2C2; font-size: 13px; }
    .ac-send { width: 38px; height: 38px; border-radius: 50%; background: ${CONFIG.color}; border: none; cursor: pointer; display:flex; align-items:center; justify-content:center; flex-shrink: 0; }
    .ac-send svg { width: 16px; height: 16px; fill: white; }
    .ac-powered { text-align: center; padding: 6px; font-size: 9px; color: #999; flex-shrink: 0; }
  `;
  document.head.appendChild(style);

  // ── DOM ──────────────────────────────────────────────────────────────────
  const btn = document.createElement('button');
  btn.id = 'alexio-coach-btn';
  btn.setAttribute('aria-label', 'Abrir coach de entrevistas');
  btn.innerHTML = `<svg viewBox="0 0 24 24"><path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z"/></svg>`;

  const panel = document.createElement('div');
  panel.id = 'alexio-coach-panel';
  panel.setAttribute('role', 'dialog');
  panel.innerHTML = `
    <div class="ac-header">
      <div class="ac-header-info"><h3>${CONFIG.title}</h3><p>${CONFIG.subtitle}</p></div>
      <button class="ac-close" aria-label="Cerrar">&times;</button>
    </div>
    <div class="ac-body" id="ac-body"></div>
    <div class="ac-powered">Powered by ALEX IO</div>
  `;
  document.body.appendChild(btn);
  document.body.appendChild(panel);

  const bodyEl = panel.querySelector('#ac-body');
  let isOpen = false;

  function togglePanel() {
    isOpen = !isOpen;
    panel.classList.toggle('open', isOpen);
    if (isOpen && bodyEl.children.length === 0) render();
  }
  btn.addEventListener('click', togglePanel);
  panel.querySelector('.ac-close').addEventListener('click', togglePanel);
  document.addEventListener('click', (e) => {
    if (isOpen && !panel.contains(e.target) && !btn.contains(e.target)) togglePanel();
  });

  // ── Vistas ───────────────────────────────────────────────────────────────
  function renderLoginEmail() {
    bodyEl.innerHTML = `
      <p class="ac-label">Ingresá tu email para empezar o continuar tu práctica de entrevistas.</p>
      <input class="ac-input" id="ac-name" type="text" placeholder="Tu nombre" />
      <input class="ac-input" id="ac-email" type="email" placeholder="tu@email.com" />
      <button class="ac-btn" id="ac-start-btn">Mandarme el código</button>
      <p class="ac-error" id="ac-error" style="display:none"></p>
    `;
    bodyEl.querySelector('#ac-start-btn').addEventListener('click', handleStart);
  }

  let pendingId = null;
  let lastEmail = '';

  async function handleStart() {
    const email = bodyEl.querySelector('#ac-email').value.trim();
    const name = bodyEl.querySelector('#ac-name').value.trim();
    const errEl = bodyEl.querySelector('#ac-error');
    errEl.style.display = 'none';
    if (!email) return;
    const startBtn = bodyEl.querySelector('#ac-start-btn');
    startBtn.disabled = true;
    startBtn.textContent = 'Enviando...';
    try {
      const { res, data } = await api('/api/interview-coach/auth/start', {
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
      <p class="ac-label">Te mandamos un código a <strong>${lastEmail}</strong>. Pegalo acá:</p>
      <input class="ac-input" id="ac-code" type="text" maxlength="6" placeholder="123456" style="text-align:center;font-size:18px;letter-spacing:4px" />
      <button class="ac-btn" id="ac-verify-btn">Entrar</button>
      <p class="ac-error" id="ac-error" style="display:none"></p>
    `;
    bodyEl.querySelector('#ac-verify-btn').addEventListener('click', handleVerify);
  }

  async function handleVerify() {
    const code = bodyEl.querySelector('#ac-code').value.trim();
    const errEl = bodyEl.querySelector('#ac-error');
    errEl.style.display = 'none';
    if (!code) return;
    const verifyBtn = bodyEl.querySelector('#ac-verify-btn');
    verifyBtn.disabled = true;
    verifyBtn.textContent = 'Verificando...';
    try {
      const { res, data } = await api('/api/interview-coach/auth/verify', {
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

  let chatMessages = [];

  function renderChat() {
    bodyEl.innerHTML = `
      <div class="ac-messages" id="ac-messages"></div>
      <div class="ac-progress" id="ac-progress">Cargando progreso...</div>
    `;
    bodyEl.style.display = 'flex';
    bodyEl.style.flexDirection = 'column';
    bodyEl.style.padding = '16px 0 0';

    let chatbar = panel.querySelector('.ac-chatbar');
    if (!chatbar) {
      chatbar = document.createElement('div');
      chatbar.className = 'ac-chatbar';
      chatbar.innerHTML = `
        <input type="text" id="ac-chat-input" placeholder="Escribí tu respuesta..." maxlength="1000" />
        <button class="ac-send" id="ac-chat-send" aria-label="Enviar"><svg viewBox="0 0 24 24"><path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z"/></svg></button>
      `;
      panel.insertBefore(chatbar, panel.querySelector('.ac-powered'));
    }
    chatbar.style.display = 'flex';

    chatbar.querySelector('#ac-chat-send').onclick = sendChatMessage;
    chatbar.querySelector('#ac-chat-input').onkeydown = (e) => {
      if (e.key === 'Enter') { e.preventDefault(); sendChatMessage(); }
    };

    renderMessages();
    loadProgress();
  }

  function renderMessages() {
    const msgsEl = bodyEl.querySelector('#ac-messages');
    if (!msgsEl) return;
    msgsEl.innerHTML = '';
    chatMessages.forEach((m) => {
      const div = document.createElement('div');
      div.className = `ac-msg ${m.role === 'user' ? 'user' : 'bot'}`;
      div.textContent = m.content;
      msgsEl.appendChild(div);
    });
    msgsEl.scrollTop = msgsEl.scrollHeight;
  }

  async function loadProgress() {
    const progEl = bodyEl.querySelector('#ac-progress');
    if (!progEl) return;
    try {
      const { res, data } = await api(`/api/interview-coach/chat/progress?track=${encodeURIComponent(CONFIG.track)}`);
      if (!res.ok) throw new Error('err');
      progEl.innerHTML = data.currentRound
        ? `Ronda actual: <strong>${data.currentRound.title}</strong> (${data.currentRound.difficulty_tier}) -- ${data.completedCount} completadas`
        : 'Todavía no hay rondas de entrevista cargadas para este track.';
    } catch (_) {
      progEl.textContent = '';
    }
  }

  async function sendChatMessage() {
    const inputEl = panel.querySelector('#ac-chat-input');
    const text = (inputEl.value || '').trim();
    if (!text) return;
    inputEl.value = '';
    chatMessages.push({ role: 'user', content: text });
    renderMessages();
    chatMessages.push({ role: 'assistant', content: 'Escribiendo...', typing: true });
    renderMessages();

    try {
      const { res, data } = await api('/api/interview-coach/chat/message', {
        method: 'POST',
        body: JSON.stringify({ message: text, track: CONFIG.track }),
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
