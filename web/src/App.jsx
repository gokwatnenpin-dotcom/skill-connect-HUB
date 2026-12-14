import { lazy, Suspense, useEffect, useState } from 'react';
import { clearSession, go, request, sessionToken, storeSession } from './api.js';
import AppErrorBoundary from './components/AppErrorBoundary.jsx';
import Home from './pages/Home.jsx';
import Logo from './components/Logo.jsx';
import { supabase } from './supabase.js';

const AuthModal = lazy(() => import('./components/AuthModal.jsx'));
const GoogleSetup = lazy(() => import('./components/GoogleSetup.jsx'));
const ArtisanPage = lazy(() => import('./pages/ArtisanPage.jsx'));
const AdminPage = lazy(() => import('./pages/AdminPage.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Inbox = lazy(() => import('./pages/Inbox.jsx'));
const Orders = lazy(() => import('./pages/Orders.jsx'));
const ProductPage = lazy(() => import('./pages/ProductPage.jsx'));
const Rules = lazy(() => import('./pages/Rules.jsx'));
const Terms = lazy(() => import('./pages/Terms.jsx'));
const Complaints = lazy(() => import('./pages/Complaints.jsx'));

function currentRoute() {
  const hash = window.location.hash.replace(/^#/, '');
  if (!hash || hash.includes('access_token=') || hash.includes('refresh_token=') || hash.startsWith('error=')) return 'home';
  return hash;
}

function oauthReturnPending() {
  const url = new URL(window.location.href);
  if (['code', 'error', 'error_description'].some((key) => url.searchParams.has(key))) return true;
  const hash = url.hash;
  return hash.includes('access_token=') || hash.includes('refresh_token=') || hash.includes('error_description=');
}

function dropOAuthParams() {
  const url = new URL(window.location.href);
  let dirty = false;
  for (const key of ['code', 'state', 'error', 'error_description']) {
    if (url.searchParams.has(key)) {
      url.searchParams.delete(key);
      dirty = true;
    }
  }
  const hash = url.hash.replace(/^#/, '');
  if (hash.includes('access_token=') || hash.includes('refresh_token=') || hash.startsWith('error=')) {
    url.hash = '#home';
    dirty = true;
  }
  if (!dirty) return false;
  window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`);
  return true;
}

function oauthErrorMessage() {
  const url = new URL(window.location.href);
  const hash = url.hash.replace(/^#/, '');
  const hashParams = new URLSearchParams(hash.includes('=') ? hash : '');
  const raw = url.searchParams.get('error_description')
    || hashParams.get('error_description')
    || url.searchParams.get('error')
    || hashParams.get('error');
  if (!raw) return '';
  try {
    const message = decodeURIComponent(raw.replace(/\+/g, ' '));
    if (message === 'access_denied') return 'Google sign-in was cancelled. Try again when you are ready.';
    return message;
  } catch {
    return raw;
  }
}

function sessionRejected(error) {
  return error?.status === 401
    || error?.code === 'SESSION_EXPIRED'
    || error?.code === 'ACCOUNT_SUSPENDED'
    || error?.code === 'ACCOUNT_PENDING_DELETION';
}

export default function App() {
  const [user, setUser] = useState(null);
  const [profileImage, setProfileImage] = useState('');
  const [route, setRoute] = useState(currentRoute);
  const [authOpen, setAuthOpen] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [googleSetup, setGoogleSetup] = useState(null);
  const [googleAuthError, setGoogleAuthError] = useState('');
  const [cookieNotice, setCookieNotice] = useState(() => !document.cookie.split('; ').some((item) => item.startsWith('sch_cookie_notice=') || item.startsWith('scl_cookie_notice=')));

  useEffect(() => {
    const onHashChange = () => {
      setRoute(currentRoute());
      setMenuOpen(false);
    };
    window.addEventListener('hashchange', onHashChange);

    let cancelled = false;

    async function refreshProfile(nextUser) {
      if (!nextUser || nextUser.role !== 'artisan') {
        if (!cancelled) setProfileImage('');
        return;
      }
      try {
        const data = await request('/me', { timeout: 8000 });
        if (!cancelled) setProfileImage(data.artisan?.image_url || '');
      } catch {
        if (!cancelled) setProfileImage('');
      }
    }

    async function finishGoogleSession(accessToken) {
      const storedRole = localStorage.googleRole;
      const acceptedTerms = localStorage.googleAcceptedTerms === '1';
      const body = { accessToken };
      if (storedRole && acceptedTerms && ['customer', 'artisan'].includes(storedRole)) {
        body.role = storedRole;
        body.acceptedTerms = true;
      }

      let result;
      try {
        result = await request('/auth/supabase', {
          method: 'POST',
          body: JSON.stringify(body),
          timeout: 12000,
        });
      } catch (error) {
        supabase?.auth.signOut({ scope: 'local' }).catch(() => {});
        if (!cancelled) {
          setAuthOpen(true);
          setGoogleAuthError(error.message || 'Google sign-in could not be completed. Please try again.');
          console.error('Google sign-in exchange failed:', error.message);
        }
        return;
      }

      if (cancelled) return;

      if (result.setupRequired) {
        setGoogleSetup({
          accessToken,
          identity: result.identity,
          initialRole: ['customer', 'artisan'].includes(storedRole) ? storedRole : 'customer',
        });
        return;
      }

      try {
        storeSession(result.token, result.user);
      } catch (error) {
        supabase?.auth.signOut({ scope: 'local' }).catch(() => {});
        if (!cancelled) {
          setAuthOpen(true);
          setGoogleAuthError(error.message);
        }
        return;
      }
      localStorage.removeItem('googleRole');
      localStorage.removeItem('googleAcceptedTerms');
      supabase?.auth.signOut({ scope: 'local' }).catch(() => {});
      setUser(result.user);
      setAuthOpen(false);
      refreshProfile(result.user);
    }

    async function restoreSavedSession() {
      if (!sessionToken()) {
        if (localStorage.token) clearSession();
        return false;
      }
      try {
        const cachedUser = JSON.parse(localStorage.user || 'null');
        if (cachedUser?.id && cachedUser?.role && !cancelled) {
          setUser(cachedUser);
          if (cachedUser.role === 'artisan') refreshProfile(cachedUser);
        }
      } catch {
        localStorage.removeItem('user');
      }
      try {
        const data = await request('/me', { timeout: 8000 });
        if (cancelled) return true;
        try {
          storeSession(sessionToken(), data.user);
        } catch {
          // /me returned a user we can't store (should not happen, but don't crash).
        }
        setUser(data.user);
        setProfileImage(data.artisan?.image_url || '');
      } catch (error) {
        if (sessionRejected(error)) {
          clearSession();
          supabase?.auth.signOut({ scope: 'local' }).catch(() => {});
          if (!cancelled) {
            setUser(null);
            setProfileImage('');
            setAuthOpen(true);
            setGoogleAuthError(error.message || 'Your session has expired. Please log in again.');
          }
        }
      }
      return true;
    }

    async function resumeGoogleSession() {
      if (!supabase) return;
      if (!cancelled) setAuthLoading(true);
      try {
        const returnedError = oauthErrorMessage();
        if (returnedError) throw new Error(returnedError);
        const { data, error } = await Promise.race([
          supabase.auth.getSession(),
          new Promise((_, reject) => {
            setTimeout(() => reject(new Error('Google sign-in is taking too long. Try again.')), 12000);
          }),
        ]);
        if (error) throw error;
        const accessToken = data.session?.access_token;
        if (!accessToken) throw new Error('Google sign-in did not return a session. Try again.');
        await finishGoogleSession(accessToken);
      } catch (error) {
        supabase.auth.signOut({ scope: 'local' }).catch(() => {});
        if (!cancelled) {
          setGoogleAuthError(error.message || 'Google sign-in could not be completed. Please try again.');
          setAuthOpen(true);
          if (sessionToken()) await restoreSavedSession();
        }
      } finally {
        if (dropOAuthParams() && !cancelled) setRoute('home');
        if (!cancelled) setAuthLoading(false);
      }
    }

    if (oauthReturnPending()) {
      if (supabase) resumeGoogleSession();
      else if (!cancelled) {
        setGoogleAuthError('Google sign-in is not configured. Add the Supabase frontend variables.');
        setAuthOpen(true);
        if (dropOAuthParams()) setRoute('home');
      }
    } else if (sessionToken()) {
      restoreSavedSession();
    }

    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  async function logout() {
    try {
      if (sessionToken()) await request('/auth/logout', { method: 'POST', timeout: 8000 });
    } catch {
      /* The local session is cleared either way. */
    }
    clearSession();
    supabase?.auth.signOut({ scope: 'local' }).catch(() => {});
    setUser(null);
    setProfileImage('');
    go('home');
  }

  const askLogin = () => {
    setMenuOpen(false);
    setGoogleAuthError('');
    setAuthOpen(true);
  };

  function handleLogin(nextUser) {
    if (nextUser?.id && sessionToken()) {
      try { storeSession(sessionToken(), nextUser); } catch (storeError) {
        // The token already in localStorage is bad (e.g. the string "undefined").
        // Clear everything so the user gets a clean login prompt instead of a
        // phantom session that fails on every API call.
        clearSession();
        setUser(null);
        setProfileImage('');
        setGoogleAuthError(storeError.message || 'Sign-in did not return a valid session. Please try again.');
        setAuthOpen(true);
        return false;
      }
    }
    setUser(nextUser);
    if (nextUser?.role === 'artisan') {
      request('/me', { timeout: 8000 })
        .then((data) => setProfileImage(data.artisan?.image_url || ''))
        .catch(() => setProfileImage(''));
    } else {
      setProfileImage('');
    }
    return true;
  }

  return (
    <>
      <header>
        <div className="container nav">
          <a className="logo" href="#home" aria-label="SkillConnect-LABS home" onClick={() => setMenuOpen(false)}><Logo /></a>
          <button
            type="button"
            className="nav-toggle"
            aria-label={menuOpen ? 'Close menu' : 'Open menu'}
            aria-expanded={menuOpen}
            aria-controls="site-nav"
            onClick={() => setMenuOpen((open) => !open)}
          >
            <span aria-hidden="true">{menuOpen ? '×' : '☰'}</span>
          </button>
          <nav id="site-nav" className={menuOpen ? 'open' : ''} onClick={() => setMenuOpen(false)}>
            {user ? (
              <>
                <a href="#profile" className="profile-nav">{profileImage ? <img src={profileImage} alt="" /> : <span className="profile-initial">{user.name?.charAt(0)?.toUpperCase()}</span>}<span>Profile</span></a>
                <a href="#inbox">Inbox</a>
                <a href="#orders">My orders</a>
                {user.role === 'admin' && <a href="#admin">Admin</a>}
              </>
            ) : (
              <button className="primary small" onClick={askLogin}>Log in / sign up</button>
            )}
          </nav>
        </div>
      </header>

      {authLoading && (
        <div className="auth-loading" role="status">
          <div className="auth-loading-card"><span className="loading-dot" />Signing you in securely…</div>
        </div>
      )}

      <AppErrorBoundary route={route}>
        <Suspense fallback={<main className="container content"><p>Loading page…</p></main>}>
          {route === 'home' && <Home />}
          {route.startsWith('inbox') && <Inbox user={user} askLogin={askLogin} />}
          {route === 'orders' && <Orders user={user} askLogin={askLogin} />}
          {(route === 'profile' || route === 'dashboard') && <Dashboard user={user} onLogout={logout} onProfileUpdated={setProfileImage} />}
          {route === 'admin' && <AdminPage user={user} />}
          {route === 'rules' && <Rules />}
          {route === 'terms' && <Terms />}
          {route === 'complaints' && <Complaints />}
          {route.startsWith('artisan/') && <ArtisanPage id={route.split('/')[1]} user={user} askLogin={askLogin} />}
          {route.startsWith('product/') && <ProductPage id={route.split('/')[1]} user={user} askLogin={askLogin} />}
        </Suspense>
      </AppErrorBoundary>

      {authOpen && (
        <Suspense fallback={null}>
          <AuthModal
            oauthError={googleAuthError}
            onClose={() => setAuthOpen(false)}
            onLogin={(nextUser) => {
              if (handleLogin(nextUser)) setAuthOpen(false);
            }}
          />
        </Suspense>
      )}
      {googleSetup && (
        <Suspense fallback={null}>
          <GoogleSetup
            identity={googleSetup.identity}
            accessToken={googleSetup.accessToken}
            initialRole={googleSetup.initialRole}
            onComplete={(nextUser) => {
              localStorage.removeItem('googleRole');
              localStorage.removeItem('googleAcceptedTerms');
              supabase?.auth.signOut({ scope: 'local' }).catch(() => {});
              if (handleLogin(nextUser)) {
                setGoogleSetup(null);
                setAuthOpen(false);
              }
            }}
          />
        </Suspense>
      )}
      {cookieNotice && (
        <aside className="cookie-notice" aria-label="Cookie notice">
          <p>
            <strong>Cookie notice</strong><br />
            We use an essential cookie to remember that you have seen this notice. SkillConnect-LABS does not use advertising cookies. See the <a href="#terms">Terms and Conditions</a>.
          </p>
          <button
            className="primary small"
            onClick={() => {
              document.cookie = `scl_cookie_notice=seen; Max-Age=31536000; Path=/; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`;
              setCookieNotice(false);
            }}
          >
            Got it
          </button>
        </aside>
      )}
    </>
  );
}
