const normalize = (url) => (url || '').replace(/\/$/, '');

// `code` values that middleware/auth.js sends for genuine token failures
// (see server/middleware/auth.js buildAuthError). Any other 403 (role/plan
// gates, channel-activation gates, etc.) must NOT trigger a client logout.
const AUTH_FAILURE_CODES = new Set([
  'INVALID_TOKEN', 'TOKEN_EXPIRED', 'INVALID_SIGNATURE',
  'USER_NOT_FOUND', 'MALFORMED_TOKEN', 'SUPABASE_TOKEN_INVALID',
]);

const DEFAULT_TIMEOUT_MS = Number(import.meta.env.VITE_API_TIMEOUT_MS || 45000);
let lastResolvedApiBase = null;

const getApiBases = () => {
  let envBase = normalize(import.meta.env.VITE_API_URL);
  
  if (envBase && envBase.includes('supabase.co')) {
    console.warn('[API] VITE_API_URL points to Supabase. Ignoring for Backend routing.');
    envBase = null;
  }
  
  const originBase = typeof window !== 'undefined' ? window.location.origin : '';
  
  // En producción (Vercel, Netlify, o Render estático), el frontend no tiene los endpoints del backend.
  // Siempre forzamos la URL del backend real si no hay envBase válido.
  const isLocalhost = typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1');
  const backendUrl = import.meta.env.VITE_API_URL || '';
  
  const primaryBase = isLocalhost ? originBase : (envBase || backendUrl);

  return [primaryBase];
};

export const getPreferredApiBase = () => getApiBases()[0] || null;
export const getLastResolvedApiBase = () => lastResolvedApiBase;

// 18 julio 2026: 404 se sacó de esta lista -- getApiBases() siempre
// devuelve UNA sola URL (no hay "siguiente base" real que probar), así
// que un 404 legítimo del propio backend (ej. "Instancia no encontrada")
// agotaba el loop y caía siempre en el mensaje genérico de "No se pudo
// conectar al backend", enmascarando el error real y confundiendo varias
// veces en la misma sesión un simple 404 de negocio con una falla de red.
// Solo 502/503/504 (señales reales de gateway/servicio caído) ameritan
// reintentar; un 404 es una respuesta real del servidor real y debe
// llegar tal cual a throwIfError()/el caller.
const shouldTryNextBase = (response) => {
  if (!response) return true;
  return [502, 503, 504].includes(response.status);
};

export const fetchWithApiFallback = async (path, options = {}) => {
  const { timeoutMs = DEFAULT_TIMEOUT_MS, headers = {}, ...fetchOptions } = options;
  const bases = getApiBases();
  const errors = [];

  // Inject Authorization header globally -- pero un Authorization explícito
  // pasado por el caller (ej. StudentApp.jsx con el JWT del alumno, role
  // STUDENT) tiene que ganar: si no, un dueño de negocio con sesión activa
  // en el mismo navegador (alex_io_token en localStorage) pisa en silencio
  // el token del alumno y cada request del tutor falla con 401 "Token
  // inválido" -- bug real encontrado al revisar este archivo antes de
  // commitear la feature del tutor de idiomas.
  const authHeaders = getAuthHeaders();
  const mergedHeaders = { 'Content-Type': 'application/json', ...authHeaders, ...headers };

  // Debug log for the 401 loop investigation
  if (path.includes('/api/saas/status')) {
    console.log(`[API Debug] Fetching ${path}. Auth Header present: ${!!authHeaders['Authorization']}`);
  }

  for (const base of bases) {
    const url = `${base}${path}`;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);

    try {
      console.log(`[API] Fetching: ${url}`);
      const response = await fetch(url, { ...fetchOptions, headers: mergedHeaders, signal: controller.signal });
      clearTimeout(timeout);

      if (!response.ok && shouldTryNextBase(response)) {
        errors.push(`${url} → HTTP ${response.status}`);
        continue;
      }

      lastResolvedApiBase = base;

      // Auto-logout on auth failures (stale/invalid tokens).
      // IMPORTANT: 403 is also used for non-auth business rules (e.g. role/plan
      // gates, channel-activation gates) — only treat it as a session failure
      // when the backend explicitly tags it as a token problem via `code`.
      // A 401 always means "no/malformed token", so it's always a real auth failure.
      let isAuthFailure = response.status === 401;
      if (!isAuthFailure && response.status === 403) {
        try {
          const body = await response.clone().json();
          isAuthFailure = AUTH_FAILURE_CODES.has(body?.code);
        } catch (_) {
          isAuthFailure = false;
        }
      }

      if (isAuthFailure && !path.includes('/api/auth/')) {
        // Hard guard: redirect only once per app lifecycle to avoid infinite flicker.
        if (!window.__alexLogoutRedirecting) {
          console.warn('🔒 Token rechazado por el backend (HTTP', response.status, '). Limpiando sesión...');
          window.__alexLogoutRedirecting = true;
          localStorage.removeItem('alex_io_token');
          localStorage.removeItem('alex_io_role');
          localStorage.removeItem('demo_email');
          localStorage.removeItem('alex_io_tenant');
          sessionStorage.removeItem('alex_io_token');

          // Important: do NOT force reload() here, it can trigger repeated mount/unmount
          // loops while multiple requests fail simultaneously.
          if (typeof window !== 'undefined' && !window.location.hash.includes('/login')) {
            window.location.replace(`${window.location.pathname}#/login`);
          }
        }
      }

      return response;
    } catch (error) {
      clearTimeout(timeout);
      errors.push(`${url} → ${error.name === 'AbortError' ? `timeout ${timeoutMs}ms` : error.message}`);
    }
  }

  throw new Error(`No se pudo conectar al backend. Intentos: ${errors.join(' | ')}`);
};

export const fetchJsonWithApiFallback = async (path, options = {}) => {
  const response = await fetchWithApiFallback(path, options);
  const contentType = response.headers.get('content-type') || '';

  if (!contentType.includes('application/json')) {
    const bodyPreview = (await response.text()).slice(0, 80).replace(/\s+/g, ' ').trim();
    throw new Error(`El backend respondió sin JSON (HTTP ${response.status}). Preview: ${bodyPreview || 'vacío'}`);
  }

  const data = await response.json();
  return { response, data };
};

export const getAuthHeaders = () => {
  const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
  return token ? { 'Authorization': `Bearer ${token}` } : {};
};

// 17 julio 2026: "tipo axios" pero nunca tiraba en 4xx/5xx -- fetch() no
// lanza excepción por un status de error, solo por fallo de red real,
// y estos métodos devolvían igual `{ data }` con lo que sea que mandó el
// backend (incluido `{error: "..."}` de un 500) como si fuera éxito.
// Encontrado investigando un caso real: SuperAdmin cambiaba el plan de un
// tenant, el backend fallaba con un error real de columna inexistente,
// pero el frontend mostraba "Cliente actualizado" igual porque nunca
// revisaba `response.ok`. Se arregla acá, en el wrapper compartido, en
// vez de parchear cada componente -- 36 archivos usan este mismo cliente.
// El error lanzado lleva `.response.status`/`.response.data` (forma
// axios) porque todos los catch existentes ya esperan ese shape
// (`err.response?.data?.error || err.message`).
const throwIfError = (response, data) => {
  if (!response.ok) {
    const err = new Error(data?.error || `HTTP ${response.status}`);
    err.response = { status: response.status, data };
    throw err;
  }
};

// Objeto de conveniencia (tipo axios)
const api = {
  get: async (url) => {
    const { response, data } = await fetchJsonWithApiFallback(url, { method: 'GET' });
    throwIfError(response, data);
    return { data };
  },
  post: async (url, body) => {
    const { response, data } = await fetchJsonWithApiFallback(url, { method: 'POST', body: JSON.stringify(body) });
    throwIfError(response, data);
    return { data };
  },
  patch: async (url, body) => {
    const { response, data } = await fetchJsonWithApiFallback(url, { method: 'PATCH', body: JSON.stringify(body) });
    throwIfError(response, data);
    return { data };
  },
  delete: async (url) => {
    const { response, data } = await fetchJsonWithApiFallback(url, { method: 'DELETE' });
    throwIfError(response, data);
    return { data };
  }
};

export default api;
