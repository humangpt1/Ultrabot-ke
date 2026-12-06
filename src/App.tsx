import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { apiFetch, setAuthToken } from './lib/api';
import { readLocalDraft, writeLocalDraft } from './lib/draftStorage';
import type { SessionUser } from './components/AuthView';
import {
  AdminWorkspaceSkeleton,
  CustomerWorkspaceSkeleton,
} from './components/LoadingSkeletons';
import NeonBootLoader from './components/NeonBootLoader';
import { OfflineIndicator } from './components/PWAInstallButton';

const LandingView = lazy(() => import('./components/LandingView'));
const AuthView = lazy(() => import('./components/AuthView'));
const CustomerDashboard = lazy(() => import('./components/CustomerDashboard'));
const AdminDashboard = lazy(() => import('./components/AdminDashboard'));
const HelperAiWidget = lazy(() => import('./components/HelperAiWidget'));

type AppView = 'landing' | 'login' | 'register' | 'dashboard' | 'admin';

const SESSION_HINT_KEY = 'ub_session_hint';

function initialViewFromPath(): AppView {
  if (typeof window === 'undefined') return 'landing';
  const p = window.location.pathname;
  if (p === '/login') return 'login';
  if (p === '/register') return 'register';
  if (p === '/dashboard') return 'dashboard';
  if (p === '/admin') return 'admin';
  return 'landing';
}

export default function App() {
  const [view, setView] = useState<AppView>(initialViewFromPath);
  const [user, setUser] = useState<SessionUser | null>(
    () => readLocalDraft<SessionUser>(SESSION_HINT_KEY)?.data ?? null
  );
  const [checkingSession, setCheckingSession] = useState(true);

  const navigate = useCallback((next: AppView) => {
    setView(next);
    const path = next === 'landing' ? '/' : `/${next}`;
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      window.history.pushState({}, '', path);
    }
  }, []);

  useEffect(() => {
    const onPopState = () => setView(initialViewFromPath());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    let active = true;
    apiFetch<{ user: SessionUser }>('/api/auth/me')
      .then((res) => {
        if (!active) return;
        setUser(res.user);
        writeLocalDraft(SESSION_HINT_KEY, res.user, false);
      })
      .catch(() => {
        if (!active) return;
        setUser(null);
        writeLocalDraft(SESSION_HINT_KEY, null, false);
      })
      .finally(() => {
        if (active) setCheckingSession(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleAuthSuccess = useCallback(
    (authed: SessionUser) => {
      setUser(authed);
      writeLocalDraft(SESSION_HINT_KEY, authed, false);
      navigate(authed.role === 'admin' ? 'admin' : 'dashboard');
    },
    [navigate]
  );

  async function handleLogout() {
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setUser(null);
    writeLocalDraft(SESSION_HINT_KEY, null, false);
    navigate('login');
  }

  let content: React.ReactNode;
  let suspenseFallback: React.ReactNode = <CustomerWorkspaceSkeleton />;

  if (view === 'landing') {
    suspenseFallback = <NeonBootLoader label="Opening Ultimate Bot..." sublabel="Loading overview" />;
    content = (
      <LandingView
        isAuthenticated={Boolean(user)}
        isAdmin={user?.role === 'admin'}
        onNavigate={navigate}
      />
    );
  } else if (view === 'login' || view === 'register') {
    if (user) {
      suspenseFallback = user.role === 'admin' ? <AdminWorkspaceSkeleton /> : <CustomerWorkspaceSkeleton />;
      content =
        user.role === 'admin' ? (
          <AdminDashboard onBackToClient={() => navigate('dashboard')} onLogout={handleLogout} />
        ) : (
          <CustomerDashboard user={user} onLogout={handleLogout} />
        );
    } else if (checkingSession) {
      suspenseFallback = <NeonBootLoader label="Checking session..." sublabel="Securing workspace" />;
      content = (
        <AuthView
          mode={view}
          onSwitchMode={(m) => navigate(m)}
          onSuccess={handleAuthSuccess}
        />
      );
    } else {
      suspenseFallback = <NeonBootLoader label="Opening Sign In..." sublabel="Almost ready" />;
      content = (
        <AuthView
          mode={view}
          onSwitchMode={(m) => navigate(m)}
          onSuccess={handleAuthSuccess}
        />
      );
    }
  } else if (view === 'admin') {
    suspenseFallback = <AdminWorkspaceSkeleton />;
    if (!user && checkingSession) {
      content = <AdminWorkspaceSkeleton />;
    } else if (!user) {
      content = (
        <AuthView
          mode="login"
          onSwitchMode={(m) => navigate(m)}
          onSuccess={handleAuthSuccess}
        />
      );
    } else if (user.role === 'admin') {
      content = <AdminDashboard onBackToClient={() => navigate('dashboard')} onLogout={handleLogout} />;
    } else {
      suspenseFallback = <CustomerWorkspaceSkeleton />;
      content = <CustomerDashboard user={user} onLogout={handleLogout} />;
    }
  } else {
    suspenseFallback = <CustomerWorkspaceSkeleton />;
    if (!user && checkingSession) {
      content = <CustomerWorkspaceSkeleton />;
    } else if (!user) {
      content = (
        <AuthView
          mode="login"
          onSwitchMode={(m) => navigate(m)}
          onSuccess={handleAuthSuccess}
        />
      );
    } else {
      content = (
        <CustomerDashboard
          user={user}
          onLogout={handleLogout}
          onOpenAdmin={user.role === 'admin' ? () => navigate('admin') : undefined}
        />
      );
    }
  }

  return (
    <>
      <OfflineIndicator />
      <Suspense fallback={suspenseFallback}>{content}</Suspense>
      <Suspense fallback={null}>
        <HelperAiWidget contextHint={view} />
      </Suspense>
    </>
  );
}
