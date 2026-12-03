import { useState } from 'react';
import { request } from '../api.js';

export default function GoogleSetup({ identity, accessToken, initialRole = 'customer', onComplete }) {
  const [role, setRole] = useState(initialRole === 'artisan' ? 'artisan' : 'customer');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);

  async function submit(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    try {
      const result = await request('/auth/supabase', {
        method: 'POST',
        body: JSON.stringify({ accessToken, role, acceptedTerms }),
      });
      localStorage.token = result.token;
      localStorage.user = JSON.stringify(result.user);
      localStorage.removeItem('googleRole');
      localStorage.removeItem('googleAcceptedTerms');
      onComplete(result.user);
    } catch (requestError) {
      setError(requestError.message);
      setBusy(false);
    }
  }

  return (
    <div className="backdrop">
      <div className="modal auth-modal">
        <p className="eyebrow">One quick setup step</p>
        <h2>How will you use SkillConnect-LABS?</h2>
        <p className="muted">You are signing in as <strong>{identity?.email}</strong>. Choose the account type that matches you.</p>
        <form className="form" onSubmit={submit}>
          <div className="role-picker">
            <p className="pill-caption">I&apos;m signing up as a</p>
            <div className="role-pills" role="group" aria-label="Account type">
              <button type="button" className={`role-pill${role === 'customer' ? ' active' : ''}`} aria-pressed={role === 'customer'} onClick={() => setRole('customer')}>User</button>
              <button type="button" className={`role-pill${role === 'artisan' ? ' active' : ''}`} aria-pressed={role === 'artisan'} onClick={() => setRole('artisan')}>Artisan</button>
            </div>
          </div>
          <label className="terms-accept">
            <input type="checkbox" checked={acceptedTerms} onChange={(event) => setAcceptedTerms(event.target.checked)} required />
            <span>I have read and agree to the <a href="#terms" target="_blank" rel="noreferrer">Terms and Conditions</a>.</span>
          </label>
          <button className="primary full" disabled={busy}>{busy ? 'Setting up…' : 'Continue'}</button>
        </form>
        {error && <p className="error">{error}</p>}
      </div>
    </div>
  );
}
