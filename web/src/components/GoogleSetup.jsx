import { useEffect, useRef, useState } from 'react';
import { request, storeSession } from '../api.js';

export default function GoogleSetup({ identity, accessToken, initialRole = 'customer', onComplete }) {
  const firstRef = useRef(null);
  const [role, setRole] = useState(initialRole === 'artisan' ? 'artisan' : 'customer');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    queueMicrotask(() => firstRef.current?.focus());
    return () => { document.body.style.overflow = previous; };
  }, []);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await request('/auth/supabase', {
        method: 'POST',
        body: JSON.stringify({ accessToken, role, acceptedTerms }),
        timeout: 12000,
      });
      if (!result.token || !result.user) {
        setError(result.message || 'Google sign-in did not return a session. Try again.');
        setBusy(false);
        return;
      }
      storeSession(result.token, result.user);
      localStorage.removeItem('googleRole');
      localStorage.removeItem('googleAcceptedTerms');
      onComplete(result.user);
    } catch (requestError) {
      setError(requestError.message);
      setBusy(false);
    }
  }

  return (
    <div className="backdrop" role="presentation">
      <div className="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="google-setup-title">
        <div className="auth-brand">
          <p className="eyebrow">Almost done</p>
          <h2 id="google-setup-title">Choose your account type</h2>
          <p className="auth-subtitle">Signing in as <strong>{identity?.email}</strong>. Google accounts activate immediately.</p>
        </div>
        <form className="form auth-form" onSubmit={submit}>
          <div className="role-picker">
            <p className="pill-caption">I&apos;m signing up as</p>
            <div className="role-pills" role="group" aria-label="Account type">
              <button ref={firstRef} type="button" className={`role-pill${role === 'customer' ? ' active' : ''}`} aria-pressed={role === 'customer'} onClick={() => setRole('customer')} disabled={busy}>
                <strong>User</strong>
                <span>Find and hire artisans</span>
              </button>
              <button type="button" className={`role-pill${role === 'artisan' ? ' active' : ''}`} aria-pressed={role === 'artisan'} onClick={() => setRole('artisan')} disabled={busy}>
                <strong>Artisan</strong>
                <span>Offer skills and products</span>
              </button>
            </div>
          </div>
          <label className="terms-accept">
            <input type="checkbox" checked={acceptedTerms} onChange={(event) => setAcceptedTerms(event.target.checked)} required />
            <span>I have read and agree to the <a href="#terms" target="_blank" rel="noreferrer">Terms and Conditions</a>.</span>
          </label>
          {error && <p className="error" role="alert">{error}</p>}
          <button className="primary full" disabled={busy}>{busy ? 'Setting up…' : 'Continue'}</button>
        </form>
      </div>
    </div>
  );
}
