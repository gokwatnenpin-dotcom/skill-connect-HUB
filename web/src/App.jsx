import { lazy, Suspense, useEffect, useState } from 'react';
import { go, request } from './api.js';
import AuthModal from './components/AuthModal.jsx';
import AppErrorBoundary from './components/AppErrorBoundary.jsx';
import Home from './pages/Home.jsx';
const ArtisanPage = lazy(() => import('./pages/ArtisanPage.jsx'));
const AdminPage = lazy(() => import('./pages/AdminPage.jsx'));
const Dashboard = lazy(() => import('./pages/Dashboard.jsx'));
const Inbox = lazy(() => import('./pages/Inbox.jsx'));
const Orders = lazy(() => import('./pages/Orders.jsx'));
const ProductPage = lazy(() => import('./pages/ProductPage.jsx'));
const Rules = lazy(() => import('./pages/Rules.jsx'));
const Terms = lazy(() => import('./pages/Terms.jsx'));
import GoogleSetup from './components/GoogleSetup.jsx';
import Logo from './components/Logo.jsx';
import { supabase } from './supabase.js';

export default function App() {
  const [user, setUser] = useState(null);
  const [profileImage, setProfileImage] = useState('');
  const [route, setRoute] = useState(window.location.hash.slice(1) || 'home');
  const [authOpen, setAuthOpen] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [googleSetup, setGoogleSetup] = useState(null);
  const [cookieNotice, setCookieNotice] = useState(() => !document.cookie.split('; ').some((item) => item.startsWith('sch_cookie_notice=') || item.startsWith('scl_cookie_notice=')));

  useEffect(() => {
    const onHashChange = () => setRoute(window.location.hash.slice(1) || 'home');
    window.addEventListener('hashchange', onHashChange);

    let cancelled = false;

    async function finishGoogleSession(accessToken) {
      const storedRole = localStorage.googleRole;
      const acceptedTerms = localStorage.googleAcceptedTerms === '1';
      const body = { accessToken };
      if (storedRole && acceptedTerms && ['customer', 'artisan'].includes(storedRole)) {
        body.role = storedRole;
        body.acceptedTerms = true;
      }
      const result = await request('/auth/supabase', { method: 'POST', body: JSON.stringify(body) });
      if (cancelled) return;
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
      request('/me').then((data) => { if (!cancelled) setProfileImage(data.artisan?.image_url || ''); }).catch(() => {});
    }

    if (localStorage.token) {
      try {
        const cachedUser = JSON.parse(localStorage.user || 'null');
        if (cachedUser?.id && cachedUser?.role) setUser(cachedUser);
      } catch {
        localStorage.removeItem('user');
      }
      request('/me')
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
      supabase.auth.getSession().then(async ({ data }) => {
        const accessToken = data.session?.access_token;
        if (!accessToken) {
          if (!cancelled) setAuthLoading(false);
          return;
        }
        try {
          await finishGoogleSession(accessToken);
        } catch (error) {
          console.error('Supabase sign-in exchange failed:', error.message);
        } finally {
          if (!cancelled) setAuthLoading(false);
        }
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
    setUser(null);
    go('home');
  }

  const askLogin = () => setAuthOpen(true);
  function handleLogin(nextUser) {
    localStorage.user = JSON.stringify(nextUser);
    setUser(nextUser);
    request('/me').then((data) => setProfileImage(data.artisan?.image_url || '')).catch(() => setProfileImage(''));
  }

  return (
    <>
      <header>
        <div className="container nav">
          <a className="logo" href="#home"><Logo /></a>
          <nav>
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
        {route.startsWith('artisan/') && <ArtisanPage id={route.split('/')[1]} user={user} askLogin={askLogin} />}
        {route.startsWith('product/') && <ProductPage id={route.split('/')[1]} user={user} askLogin={askLogin} />}
      </Suspense>
      </AppErrorBoundary>

      {authOpen && (
        <AuthModal
          onClose={() => setAuthOpen(false)}
          onLogin={(nextUser) => {
            handleLogin(nextUser);
            setAuthOpen(false);
          }}
        />
      )}
      {googleSetup && (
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
      )}
      {cookieNotice && <aside className="cookie-notice" aria-label="Cookie notice"><p><strong>Cookie notice</strong><br />We use an essential cookie to remember that you have seen this notice. SkillConnect-LABS does not use advertising cookies. See the <a href="#terms">Terms and Conditions</a>.</p><button className="primary small" onClick={() => { document.cookie = `scl_cookie_notice=seen; Max-Age=31536000; Path=/; SameSite=Lax${location.protocol === 'https:' ? '; Secure' : ''}`; setCookieNotice(false); }}>Got it</button></aside>}
    </>
  );
}
