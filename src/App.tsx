import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, apiFetch, setAuthToken } from './lib/api';
import { readLocalDraft, writeLocalDraft } from './lib/draftStorage';
import type { AuthSuccessOptions, SessionUser } from './components/AuthView';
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
const POST_AUTH_TAB_KEY = 'ub_post_auth_tab';

function initialViewFromPath(): AppView {
  if (typeof window === 'undefined') return 'landing';
  const p = window.location.pathname.replace(/\/+$/, '') || '/';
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
  const [mustSetPassword, setMustSetPassword] = useState(false);
  const [forceSettingsTab, setForceSettingsTab] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.sessionStorage.getItem(POST_AUTH_TAB_KEY) === 'settings';
    } catch {
      return false;
    }
  });
  const authEpochRef = useRef(0);

  const navigate = useCallback((next: AppView, replace = false) => {
    setView(next);
    const path = next === 'landing' ? '/' : `/${next}`;
    if (typeof window !== 'undefined' && window.location.pathname !== path) {
      if (replace) {
        window.history.replaceState({}, '', path);
      } else {
        window.history.pushState({}, '', path);
      }
    }
  }, []);

  useEffect(() => {
    const onPopState = () => setView(initialViewFromPath());
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  // Keep URL synced when an authenticated user lands on /login or /register
  useEffect(() => {
    if (user && (view === 'login' || view === 'register')) {
      if (forceSettingsTab || mustSetPassword) {
        navigate('dashboard', true);
      } else {
        navigate(user.role === 'admin' ? 'admin' : 'dashboard', true);
      }
    }
  }, [user, view, navigate, forceSettingsTab, mustSetPassword]);

  useEffect(() => {
    let active = true;
    const epochAtStart = authEpochRef.current;
    apiFetch<{ authenticated?: boolean; user: SessionUser | null; mustSetPassword?: boolean }>('/api/auth/me')
      .then((res) => {
        if (!active || authEpochRef.current !== epochAtStart) return;
        if (res.user && res.user.id) {
          setUser(res.user);
          setMustSetPassword(Boolean(res.mustSetPassword));
          if (res.mustSetPassword) {
            setForceSettingsTab(true);
          }
          writeLocalDraft(SESSION_HINT_KEY, res.user, false);
        } else {
          setAuthToken(null);
          setUser(null);
          setMustSetPassword(false);
          writeLocalDraft(SESSION_HINT_KEY, null, false);
        }
      })
      .catch((err) => {
        if (!active || authEpochRef.current !== epochAtStart) return;
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setAuthToken(null);
          setUser(null);
          setMustSetPassword(false);
          writeLocalDraft(SESSION_HINT_KEY, null, false);
        }
      })
      .finally(() => {
        if (active && authEpochRef.current === epochAtStart) {
          setCheckingSession(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const handleAuthSuccess = useCallback(
    (authed: SessionUser, options?: AuthSuccessOptions) => {
      authEpochRef.current += 1;
      setCheckingSession(false);
      setUser(authed);
      writeLocalDraft(SESSION_HINT_KEY, authed, false);

      if (options?.redirectTo === 'settings' || options?.mustSetPassword) {
        setMustSetPassword(Boolean(options?.mustSetPassword));
        setForceSettingsTab(true);
        try {
          window.sessionStorage.setItem(POST_AUTH_TAB_KEY, 'settings');
        } catch {
          // ignore
        }
        navigate('dashboard');
        return;
      }

      navigate(authed.role === 'admin' ? 'admin' : 'dashboard');
    },
    [navigate]
  );

  const handlePasswordUpdated = useCallback(() => {
    setMustSetPassword(false);
    setForceSettingsTab(false);
    try {
      window.sessionStorage.removeItem(POST_AUTH_TAB_KEY);
    } catch {
      // ignore
    }
  }, []);

  const handleLogout = useCallback(async () => {
    authEpochRef.current += 1;
    await apiFetch('/api/auth/logout', { method: 'POST' }).catch(() => {});
    setAuthToken(null);
    setUser(null);
    setMustSetPassword(false);
    setForceSettingsTab(false);
    try {
      window.sessionStorage.removeItem(POST_AUTH_TAB_KEY);
    } catch {
      // ignore
    }
    writeLocalDraft(SESSION_HINT_KEY, null, false);
    navigate('login');
  }, [navigate]);

  let content: React.ReactNode;
  let suspenseFallback: React.ReactNode = <CustomerWorkspaceSkeleton />;

  if (view === 'landing') {
    suspenseFallback = <NeonBootLoader label="Opening Ultimate Bot..." sublabel="Loading overview" />;
    content = (
      <LandingView
        isAuthenticated={Boolean(user)}
        isAdmin={user?.role === 'admin'}
        onNavigate={(v) => navigate(v)}
      />
    );
  } else if (view === 'login' || view === 'register') {
    if (user) {
      suspenseFallback = user.role === 'admin' && !forceSettingsTab ? <AdminWorkspaceSkeleton /> : <CustomerWorkspaceSkeleton />;
      content =
        user.role === 'admin' && !forceSettingsTab && !mustSetPassword ? (
          <AdminDashboard onBackToClient={() => navigate('dashboard')} onLogout={handleLogout} />
        ) : (
          <CustomerDashboard
            user={user}
            onLogout={handleLogout}
            onOpenAdmin={user.role === 'admin' ? () => navigate('admin') : undefined}
            initialTabOverride={forceSettingsTab || mustSetPassword ? 'settings' : undefined}
            mustSetPassword={mustSetPassword}
            onPasswordUpdated={handlePasswordUpdated}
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
      content = (
        <CustomerDashboard
          user={user}
          onLogout={handleLogout}
          initialTabOverride={forceSettingsTab || mustSetPassword ? 'settings' : undefined}
          mustSetPassword={mustSetPassword}
          onPasswordUpdated={handlePasswordUpdated}
        />
      );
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
          initialTabOverride={forceSettingsTab || mustSetPassword ? 'settings' : undefined}
          mustSetPassword={mustSetPassword}
          onPasswordUpdated={handlePasswordUpdated}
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
