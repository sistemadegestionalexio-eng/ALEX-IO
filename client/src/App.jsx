import { HashRouter as Router, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { lazy, Suspense, useEffect, useState } from 'react';
import { supabase } from './supabaseClient';
import { AuthProvider } from './auth/AuthContext';

const Login = lazy(() => import('./components/Login'));
const LandingPage = lazy(() => import('./components/LandingPage'));
const AdminDashboard = lazy(() => import('./components/AdminDashboard'));
const OnboardingWizard = lazy(() => import('./components/Onboarding/OnboardingWizard'));
const PaymentSetup = lazy(() => import('./components/PaymentSetup'));
const SaasDashboard = lazy(() => import('./components/SaasDashboard'));
const WhiteLabelDashboard = lazy(() => import('./components/WhiteLabelDashboard'));
const SuperAdminDashboard = lazy(() => import('./components/SuperAdminDashboard'));
const SuperAdminLogin = lazy(() => import('./components/SuperAdminLogin'));
const MemoryManager = lazy(() => import('./components/MemoryManager'));
const PartnerDashboard = lazy(() => import('./components/PartnerDashboard'));

// Componente WebChat de prueba
import WebChatWidget from './components/WebChatWidget';
import WhatsAppFloat from './components/WhatsAppFloat';

if (import.meta.env.DEV) {
  console.log('📦 [ALEX IO] App loaded in development mode');
}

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
  
  // Dashboard y rutas internas: Bot de atención al cliente
  if (location.pathname.startsWith('/dashboard') || location.pathname.startsWith('/settings') || location.pathname.startsWith('/onboarding')) {
    return <WebChatWidget tenantId="tenant_superadmin" instanceId="bot_soporte_dashboard" />;
  }

  // No mostrar bot en login, registro, etc.
  return null;
};

function App() {
  const [session, setSession] = useState(null);
  const [loading, setLoading] = useState(true);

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
          user: {
            id: 'jwt-user',
            email: localStorage.getItem('demo_email') || 'user@app.com',
            role: localStorage.getItem('alex_io_role') || 'OWNER',
            tenantId: localStorage.getItem('alex_io_tenant') || '',
          },
          access_token: token,
        };
      } catch {
        return null;
      }
    };

    if (localStorage.getItem('demo_mode') === 'true') {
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
        .then(({ data }) => {
          clearTimeout(safetyTimer);
          const s = data?.session;
          if (s) {
            // Favor our custom backend JWT if it exists
            const jwtSess = buildJwtSession();
            finishLoading(jwtSess || s);
          } else {
            finishLoading(buildJwtSession());
          }
        })
        .catch(() => {
          clearTimeout(safetyTimer);
          finishLoading(buildJwtSession());
        });
    } catch {
      clearTimeout(safetyTimer);
      finishLoading(buildJwtSession());
    }

    let subscription;
    try {
      const result = supabase.auth.onAuthStateChange((_event, newSession) => {
        if (newSession) {
          // Verify if we have our backend token; if not, and we are not in Login, we might need exchange
          // For now, just ensure we don't overwrite our good token with raw Supabase token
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
  const isDemoMode = localStorage.getItem('demo_mode') === 'true';
  const isAuthenticated = isDemoMode ? !!session : (!!session && !!backendToken);

  const ProtectedRoute = ({ children }) => {
    if (!isAuthenticated) return <Navigate to="/login" />;
    return children;
  };

  const WhiteLabelRoute = ({ children }) => {
    const isWL = session?.user?.isWhiteLabelUser || 
                 localStorage.getItem('alex_io_is_white_label') === 'true';
    if (!isWL) return <Navigate to="/dashboard" />;
    return children;
  };

  const NormalDashboardRoute = ({ children }) => {
    const isWL = localStorage.getItem('alex_io_is_white_label') === 'true';
    if (isWL) return <Navigate to="/whitelabel" />;
    return children;
  };

  const RoleRoute = ({ children, allowedRoles }) => {
    const rawRole = localStorage.getItem('alex_io_role') || session?.user?.user_metadata?.role || 'OWNER';
    const role = String(rawRole).trim().toUpperCase();
    // STRICT SECURITY FIX: Si no está autenticado, no importa qué rol tenga en LocalStorage, debe ir a login
    // Demo mode bypasses this if handled specifically by session hydration above
    if (!isAuthenticated) return <Navigate to="/login" />;
    if (!allowedRoles.includes(role)) return <Navigate to="/dashboard" />;
    return children;
  };

  const defaultPath = (() => {
    const rawRole = localStorage.getItem('alex_io_role') || session?.user?.user_metadata?.role || 'OWNER';
    const role = String(rawRole).trim().toUpperCase();
    const isWL = localStorage.getItem('alex_io_is_white_label') === 'true';
    if (role === 'SUPERADMIN') return '/superadmin';
    if (role === 'PARTNER')    return '/partners';
    if (isWL)                  return '/whitelabel';
    return '/dashboard';
  })();

  return (
    <AuthProvider>
      <Router>
        <div className="min-h-screen selection:bg-cyan-500/30" style={{ background: '#050510' }}>
          <Suspense fallback={<FullPageLoader />}>
            <Routes>
              <Route path="/login" element={!isAuthenticated ? <Login /> : <Navigate to={defaultPath} />} />
              <Route path="/superadmin-login" element={<SuperAdminLogin />} />

              <Route
                path="/dashboard"
                element={
                  <ProtectedRoute>
                    <NormalDashboardRoute>
                      <SaasDashboard />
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

              <Route path="/" element={<LandingPage />} />
              <Route path="*" element={<Navigate to="/" />} />
            </Routes>
            <BotManager />
            <WhatsAppFloat phoneNumber="541151043050" />
          </Suspense>
        </div>
      </Router>
    </AuthProvider>
  );
}

export default App;
