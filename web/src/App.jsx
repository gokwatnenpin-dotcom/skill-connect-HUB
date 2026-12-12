import { lazy, Suspense, useEffect, useState } from 'react';
import { go, request } from './api.js';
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

export default function App() {
  const [user, setUser] = useState(null);
  const [profileImage, setProfileImage] = useState('');
  const [route, setRoute] = useState(window.location.hash.slice(1) || 'home');
  const [authOpen, setAuthOpen] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [googleSetup, setGoogleSetup] = useState(null);
  const [googleAuthError, setGoogleAuthError] = useState('');
  const [cookieNotice, setCookieNotice] = useState(() => !document.cookie.split('; ').some((item) => item.startsWith('sch_cookie_notice=') || item.startsWith('scl_cookie_notice=')));

  useEffect(() => {
    const onHashChange = () => {
      setRoute(window.location.hash.slice(1) || 'home');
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
        // Sign-out the dangling Supabase session so the user can try again cleanly.
        supabase?.auth.signOut({ scope: 'local' }).catch(() => {});
        if (!cancelled) {
          setAuthOpen(true);
          setGoogleAuthError(error.message || 'Google sign-in could not be completed. Please try again.');
          console.error('Google sign-in exchange failed:', error.message);
        }
        return;
      }

      if (cancelled) return;

      // Clear Supabase session so refresh does not re-exchange endlessly.
      supabase?.auth.signOut({ scope: 'local' }).catch(() => {});

      if (result.setupRequired) {
        setGoogleSetup({
          accessToken,
          identity: result.identity,
          initialRole: ['customer', 'artisan'].includes(storedRole) ? storedRole : 'customer',
        });
        return;
      }

      localStorage.token = result.token;
      localStorage.user = JSON.stringify(result.user);
      localStorage.removeItem('googleRole');
      localStorage.removeItem('googleAcceptedTerms');
      setUser(result.user);
      setAuthOpen(false);
      refreshProfile(result.user);
    }

    if (localStorage.token) {
      try {
        const cachedUser = JSON.parse(localStorage.user || 'null');
        if (cachedUser?.id && cachedUser?.role) {
          setUser(cachedUser);
          if (cachedUser.role === 'artisan') refreshProfile(cachedUser);
        }
      } catch {
        localStorage.removeItem('user');
      }
      request('/me', { timeout: 8000 })
        .then((data) => {
          if (cancelled) return;
          setUser(data.user);
          localStorage.user = JSON.stringify(data.user);
          setProfileImage(data.artisan?.image_url || '');
        })
        .catch(() => {
          /* Keep cached session; only clear on explicit logout. */
        });
    } else if (supabase) {
      setAuthLoading(true);
      supabase.auth.getSession()
        .then(async ({ data, error }) => {
          if (error) throw error;
          const accessToken = data.session?.access_token;
          if (!accessToken) return;
          await finishGoogleSession(accessToken);
        })
        .catch((error) => {
          supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          if (!cancelled) {
            setAuthOpen(true);
            setGoogleAuthError(error.message || 'Google sign-in could not be completed. Please try again.');
          }
        })
        .finally(() => {
          if (!cancelled) setAuthLoading(false);
        });
    }

    return () => {
      cancelled = true;
      window.removeEventListener('hashchange', onHashChange);
    };
  }, []);

  function logout() {
    localStorage.removeItem('token');
    localStorage.removeItem('user');
    localStorage.removeItem('googleRole');
    localStorage.removeItem('googleAcceptedTerms');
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
    localStorage.user = JSON.stringify(nextUser);
    setUser(nextUser);
    if (nextUser?.role === 'artisan') {
      request('/me', { timeout: 8000 })
        .then((data) => setProfileImage(data.artisan?.image_url || ''))
        .catch(() => setProfileImage(''));
    } else {
      setProfileImage('');
    }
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
              handleLogin(nextUser);
              setAuthOpen(false);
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
              handleLogin(nextUser);
              setGoogleSetup(null);
              setAuthOpen(false);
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
