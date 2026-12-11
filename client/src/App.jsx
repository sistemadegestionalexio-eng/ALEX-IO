import { BrowserRouter as Router, Routes, Route, Navigate, useLocation, useParams } from 'react-router-dom';
import { lazy, Suspense, useEffect, useState } from 'react';
import { supabase } from './supabaseClient';
import { AuthProvider } from './auth/AuthContext';
import { ThemeProvider } from './contexts/ThemeContext';
import ErrorBoundary from './components/ErrorBoundary';
const Login = lazy(() => import('./components/Login'));
const AcceptInvite = lazy(() => import('./components/AcceptInvite'));
const LandingPage = lazy(() => import('./components/LandingPage'));
const ComparisonPage = lazy(() => import('./components/ComparisonPage'));
const BlogPage = lazy(() => import('./components/BlogPage'));
const BlogPostPage = lazy(() => import('./components/BlogPostPage'));
const VerticalLandingPage = lazy(() => import('./components/VerticalLandingPage'));
const AdminDashboard = lazy(() => import('./components/AdminDashboard'));
const OnboardingWizard = lazy(() => import('./components/Onboarding/OnboardingWizard'));
const PaymentSetup = lazy(() => import('./components/PaymentSetup'));
const SaasDashboard = lazy(() => import('./components/SaasDashboard'));
const WhiteLabelDashboard = lazy(() => import('./components/WhiteLabelDashboard'));
const SuperAdminDashboard = lazy(() => import('./components/SuperAdminDashboard'));
const SuperAdminLogin = lazy(() => import('./components/SuperAdminLogin'));
const MemoryManager = lazy(() => import('./components/MemoryManager'));
const PartnerDashboard = lazy(() => import('./components/PartnerDashboard'));
const StudentApp = lazy(() => import('./components/StudentApp'));
const InterviewCoachApp = lazy(() => import('./components/InterviewCoachApp'));

// Componente WebChat de prueba
import WebChatWidget from './components/WebChatWidget';
import WhatsAppFloat from './components/WhatsAppFloat';

if (import.meta.env.DEV) {
  console.log('📦 [ALEX IO] App loaded in development mode');
}

// Único slug dinámico del blog -- lee el param de la URL y se lo pasa a
// BlogPostPage, que a su vez resuelve el contenido desde blogPostsContent.js.
const BlogPostRoute = () => {
  const { slug } = useParams();
  return <BlogPostPage slug={slug} />;
};

const FullPageLoader = ({ label = 'CARGANDO ALEX IO...' }) => (
  <div
    style={{
      minHeight: '100vh',
      background: '#050510',
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'center',
      justifyContent: 'center',
      color: 'white',
    }}
  >
    <div
      style={{
        width: 48,
        height: 48,
        border: '3px solid rgba(6, 182, 212, 0.2)',
        borderTopColor: '#06b6d4',
        borderRadius: '50%',
        animation: 'spin 1s linear infinite',
      }}
    />
    <p style={{ marginTop: 16, color: 'rgba(255,255,255,0.25)', fontSize: 11, letterSpacing: 3, fontWeight: 600 }}>{label}</p>
    <style>{`@keyframes spin { to { transform: rotate(360deg) } }`}</style>
  </div>
);

const BotManager = () => {
  const location = useLocation();
  
  // Landing page: Bot de ventas
  if (location.pathname === '/') {
    return <WebChatWidget tenantId="tenant_superadmin" instanceId="bot_ventas_landing" />;
  }
  
  // Dashboard y rutas internas: Bot de atención al cliente -- autenticado
  // (usa el JWT del usuario logueado, sin captcha) y conectado a
  // /api/saas/support/ask (18 julio 2026: repuntado desde /support-chat,
  // que nunca podía escalar a un ticket humano real -- ver commit de esa
  // fecha).
  if (location.pathname.startsWith('/dashboard') || location.pathname.startsWith('/settings') || location.pathname.startsWith('/onboarding')) {
    return <WebChatWidget tenantId="tenant_superadmin" instanceId="bot_soporte_dashboard" useAuthenticatedApi={true} />;
  }

  // No mostrar bot en login, registro, etc.
  return null;
};

// 18 julio 2026: el botón de WhatsApp de ventas ("Hola! Quiero más
// información sobre ALEX IO", a un número personal) se estaba mostrando
// GLOBALMENTE en toda la app, incluido el dashboard autenticado -- ahí
// quedaba apilado justo encima de la burbuja real de soporte
// (BotManager, arriba), confundiendo a un cliente que ya paga y busca
// soporte con un botón de ventas para gente que todavía no es cliente.
// Restringido a la landing pública, único lugar donde tiene sentido.
const MarketingWhatsAppFloat = () => {
  const location = useLocation();
  if (location.pathname !== '/') return null;
  return <WhatsAppFloat phoneNumber="541151043050" />;
};

function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);
  // SECURITY FIX (ISSUE-005): isDemoMode must be declared BEFORE useEffect so the
  // closure captures the correct value. Previously declared after the hook at line 212.
  const isDemoMode = localStorage.getItem('demo_mode') === 'true';
  // SECURITY FIX: Server-validated claims from /api/auth/me — NOT from localStorage
  const [serverClaims, setServerClaims] = useState(null);

  // Fetch validated claims from backend
  const fetchServerClaims = async () => {
    const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
    if (!token) return null;
    try {
      const API = (typeof window !== 'undefined' && (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')) ? window.location.origin : (import.meta.env.VITE_API_URL || '');
      const res = await fetch(`${API}/api/auth/me`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      if (!res.ok) {
        // Token invalid/expired — clear session
        if (res.status === 401 || res.status === 403) {
          localStorage.removeItem('alex_io_token');
          sessionStorage.removeItem('alex_io_token');
          localStorage.removeItem('alex_io_role');
          localStorage.removeItem('alex_io_is_white_label');
          localStorage.removeItem('alex_io_tenant');
          localStorage.removeItem('demo_mode');
          return null;
        }
        return null;
      }
      return await res.json();
    } catch {
      return null;
    }
  };

  useEffect(() => {
    let didCancel = false;

    const finishLoading = (sess) => {
      if (!didCancel) {
        setSession(sess);
        setLoading(false);
      }
    };

    const buildJwtSession = () => {
      try {
        const token = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
        if (!token) return null;
        return {
          user: null, // SECURITY FIX: Only trust backend /api/auth/me for user claims
          access_token: token,
        };
      } catch {
        return null;
      }
    };

    // SECURITY FIX: Demo mode isolated — only works if no production token exists
    if (localStorage.getItem('demo_mode') === 'true' && !localStorage.getItem('alex_io_token')) {
      finishLoading({ user: { id: 'demo', email: 'admin@demo.com', role: 'SUPERADMIN' } });
      return;
    }

    if (!supabase) {
      finishLoading(buildJwtSession());
      return;
    }

    const safetyTimer = setTimeout(() => {
      console.warn('⏰ Safety timeout');
      finishLoading(buildJwtSession());
    }, 3000);

    try {
      supabase.auth
        .getSession()
        .then(async ({ data }) => {
          clearTimeout(safetyTimer);
          const s = data?.session;
          const jwtSess = buildJwtSession();
          let sess = jwtSess || s;
          
          // SECURITY FIX: Fetch server-validated claims BEFORE finishing load
          if (sess && !isDemoMode) {
            const claims = await fetchServerClaims();
            if (!didCancel) setServerClaims(claims);
            if (!claims) {
               // Fail-closed: si no hay claims, invalidar sesion
               localStorage.removeItem('alex_io_token');
               sessionStorage.removeItem('alex_io_token');
               sess = null;
            }
          }
          
          finishLoading(sess);
        })
        .catch(() => {
          clearTimeout(safetyTimer);
          finishLoading(null);
        });
    } catch {
      clearTimeout(safetyTimer);
      finishLoading(buildJwtSession());
    }

    let subscription;
    try {
      const result = supabase.auth.onAuthStateChange((_event, newSession) => {
        if (newSession) {
          const jwtSess = buildJwtSession();
          setSession(jwtSess || newSession);
        } else {
          setSession(buildJwtSession());
        }
      });
      subscription = result?.data?.subscription;
    } catch {
      // no-op
    }

    const handleAuthExpired = () => {
      setSession(null);
      setServerClaims(null);
    };
    window.addEventListener('auth_expired', handleAuthExpired);

    return () => {
      didCancel = true;
      window.removeEventListener('auth_expired', handleAuthExpired);
      try {
        subscription?.unsubscribe();
      } catch {
        // no-op
      }
    };
  }, []);

  if (loading) {
    return <FullPageLoader label="CARGANDO ALEX IO..." />;
  }

  const backendToken = localStorage.getItem('alex_io_token') || sessionStorage.getItem('alex_io_token');
  // isDemoMode is declared at the top of App() — removed duplicate here (ISSUE-005 fix)
  const claimsReady = serverClaims !== null;
  const isAuthenticated = isDemoMode ? !!session : (!!session && !!backendToken && !!serverClaims);

  // SECURITY FIX: Use server-validated claims EXCLUSIVELY for route guards.
  const getValidatedRole = () => {
    if (!serverClaims?.role) return 'OWNER';
    return String(serverClaims.role).trim().toUpperCase();
  };

  const getValidatedIsWL = () => !!serverClaims?.isWhiteLabelUser;

  // Multi-usuario por tenant (ver CLAUDE.md): true si esta sesión es un
  // miembro de equipo invitado, no el dueño real de la cuenta -- server
  // side (GET /api/auth/me), nunca del JWT decodificado client-side.
  const getValidatedIsTeamMember = () => !!serverClaims?.isTeamMember;

  // 2 sep 2026: "Plan Closer" -- ve el dashboard completo (menú entero,
  // para que conozca y recomiende ALEX IO) pero cada pestaña salvo
  // Canales/Campañas queda bloqueada. Mismo criterio de siempre: server
  // side (GET /api/auth/me), nunca inferido en el cliente.
  const getValidatedIsCloserMode = () => !!serverClaims?.closerMode;

  const ProtectedRoute = ({ children }) => {
    if (!isAuthenticated) return <Navigate to="/login" />;
    return children;
  };

  const WhiteLabelRoute = ({ children }) => {
    // SECURITY FIX: Use server-validated WL status, not localStorage
    if (!getValidatedIsWL()) return <Navigate to="/dashboard" />;
    return children;
  };

  const NormalDashboardRoute = ({ children }) => {
    // SECURITY FIX: Use server-validated WL status, not localStorage
    if (getValidatedIsWL()) return <Navigate to="/whitelabel" />;
    return children;
  };

  const RoleRoute = ({ children, allowedRoles }) => {
    // SECURITY FIX: Use server-validated role, not localStorage
    const role = getValidatedRole();
    if (!isAuthenticated) return <Navigate to="/login" />;
    if (!allowedRoles.includes(role)) return <Navigate to="/dashboard" />;
    return children;
  };

  const defaultPath = (() => {
    const role = getValidatedRole();
    const isWL = getValidatedIsWL();
    if (role === 'SUPERADMIN') return '/superadmin';
    if (role === 'PARTNER')    return '/partners';
    if (isWL)                  return '/whitelabel';
    return '/dashboard';
  })();

  return (
    <ThemeProvider>
      <AuthProvider>
        <ErrorBoundary>
        <Router>
        <div className="min-h-screen selection:bg-cyan-500/30" style={{ background: '#050510' }}>
          <Suspense fallback={<FullPageLoader />}>
            <Routes>
              <Route path="/login" element={!isAuthenticated ? <Login /> : <Navigate to={defaultPath} />} />
              <Route path="/superadmin-login" element={<SuperAdminLogin />} />
              <Route path="/accept-invite" element={<AcceptInvite />} />

              <Route
                path="/dashboard"
                element={
                  <ProtectedRoute>
                    <NormalDashboardRoute>
                      <SaasDashboard isTeamMember={getValidatedIsTeamMember()} isCloserMode={getValidatedIsCloserMode()} />
                    </NormalDashboardRoute>
                  </ProtectedRoute>
                }
              />
              <Route
                path="/whitelabel"
                element={
                  <ProtectedRoute>
                    <WhiteLabelRoute>
                      <WhiteLabelDashboard />
                    </WhiteLabelRoute>
                  </ProtectedRoute>
                }
              />

              <Route
                path="/admin"
                element={
                  <RoleRoute allowedRoles={['SUPERADMIN']}>
                    <AdminDashboard />
                  </RoleRoute>
                }
              />

              <Route
                path="/superadmin"
                element={
                  <RoleRoute allowedRoles={['SUPERADMIN']}>
                    <SuperAdminDashboard />
                  </RoleRoute>
                }
              />

              <Route
                path="/saas"
                element={<Navigate to="/dashboard" replace />}
              />
              <Route
                path="/payment-setup"
                element={
                  <ProtectedRoute>
                    <PaymentSetup />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/memories"
                element={
                  <ProtectedRoute>
                    <MemoryManager />
                  </ProtectedRoute>
                }
              />
              <Route
                path="/onboarding"
                element={
                  <ProtectedRoute>
                    <OnboardingWizard session={session} onComplete={() => { }} />
                  </ProtectedRoute>
                }
              />

              <Route
                path="/partners"
                element={
                  <RoleRoute allowedRoles={['PARTNER', 'SUPERADMIN']}>
                    <PartnerDashboard />
                  </RoleRoute>
                }
              />
              <Route
                path="/whitelabel-admin"
                element={
                  <RoleRoute allowedRoles={['PARTNER', 'SUPERADMIN']}>
                    <PartnerDashboard />
                  </RoleRoute>
                }
              />

              <Route path="/" element={<LandingPage />} />
              {/* 4 dic 2026: /es, /en, /pt -- mismo LandingPage, lang tomado de
                  la URL (ver LandingPage.jsx). "/" sigue existiendo tal cual
                  (es el mismo contenido que /es, canonical apunta a /es). */}
              <Route path="/es" element={<LandingPage />} />
              <Route path="/en" element={<LandingPage />} />
              <Route path="/pt" element={<LandingPage />} />
              <Route path="/tutor/:tenantId" element={<StudentApp />} />
              <Route path="/entrevistas/:tenantId" element={<InterviewCoachApp />} />
              <Route path="/blog" element={<BlogPage />} />
              <Route path="/blog/:slug" element={<BlogPostRoute />} />
              <Route path="/ia-gratis-de-whatsapp-vs-alexio" element={<ComparisonPage pageKey="ia-gratis-whatsapp" />} />
              <Route path="/comparativas/alexio-vs-respondio" element={<ComparisonPage pageKey="vs-respondio" />} />
              <Route path="/comparativas/alexio-vs-cliengo" element={<ComparisonPage pageKey="vs-cliengo" />} />
              <Route path="/comparativas/alexio-vs-whaticket" element={<ComparisonPage pageKey="vs-whaticket" />} />
              <Route path="/comparativas/alexio-vs-wati" element={<ComparisonPage pageKey="vs-wati" />} />
              {/* 4 dic 2026: landings de adquisición por vertical (copy real
                  de server/config/plans.js + capacidades confirmadas, ver
                  data/verticalPagesContent.js) -- en: EE.UU., pt: Brasil. */}
              <Route path="/en/med-spas" element={<VerticalLandingPage pageKey="en/med-spas" />} />
              <Route path="/en/dentists" element={<VerticalLandingPage pageKey="en/dentists" />} />
              <Route path="/en/real-estate" element={<VerticalLandingPage pageKey="en/real-estate" />} />
              <Route path="/en/gyms" element={<VerticalLandingPage pageKey="en/gyms" />} />
              <Route path="/pt/clinicas-de-estetica" element={<VerticalLandingPage pageKey="pt/clinicas-de-estetica" />} />
              <Route path="/pt/dentistas" element={<VerticalLandingPage pageKey="pt/dentistas" />} />
              <Route path="/pt/imobiliarias" element={<VerticalLandingPage pageKey="pt/imobiliarias" />} />
              <Route path="/pt/academias" element={<VerticalLandingPage pageKey="pt/academias" />} />
              <Route path="*" element={<Navigate to="/" />} />
            </Routes>
            <BotManager />
            <MarketingWhatsAppFloat />
          </Suspense>
        </div>
      </Router>
        </ErrorBoundary>
    </AuthProvider>
    </ThemeProvider>
  );
}

export default App;
