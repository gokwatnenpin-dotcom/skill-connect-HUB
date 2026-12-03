import { useState } from 'react';
import { request } from '../api.js';
import { supabase } from '../supabase.js';

export default function AuthModal({ onClose, onLogin }) {
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState('');
  const [verificationEmail, setVerificationEmail] = useState('');
  const [verificationSent, setVerificationSent] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [suspended, setSuspended] = useState(false);
  const [otpRequired, setOtpRequired] = useState(false);
  const [otp, setOtp] = useState('');
  const [role, setRole] = useState('customer');
  const [busy, setBusy] = useState(false);

  function resetMessages() {
    setError('');
    setSuspended(false);
  }

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    resetMessages();
    setBusy(true);

    try {
      const data = await request(`/auth/${signup ? 'signup' : 'login'}`, {
        method: 'POST',
        body: JSON.stringify({
          name: form.get('name'),
          email: form.get('email'),
          password: form.get('password'),
          ...(signup ? { role } : {}),
          acceptedTerms: form.get('acceptedTerms') === 'on',
        }),
      });
      if (data.verificationRequired) {
        setVerificationEmail(data.email);
        setVerificationSent(true);
        setOtpRequired(Boolean(data.otpRequired));
        setOtp('');
        setError(data.message || '');
      } else {
        localStorage.token = data.token;
        onLogin(data.user);
      }
    } catch (requestError) {
      setError(requestError.message || 'Something went wrong. Please try again.');
      setSuspended(requestError.code === 'ACCOUNT_SUSPENDED');
      if (requestError.code === 'EMAIL_NOT_VERIFIED') {
        setVerificationEmail(String(form.get('email') || '').trim());
        setOtpRequired(true);
      }
    } finally {
      setBusy(false);
    }
  }

  async function resendVerification() {
    if (!verificationEmail) return;
    resetMessages();
    setBusy(true);
    try {
      const data = await request('/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email: verificationEmail }),
      });
      setVerificationSent(true);
      setOtpRequired(true);
      setError(data.message || 'A new verification code was sent.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function continueWithGoogle() {
    if (!supabase) {
      setError('Google sign-in is not configured. Add the Supabase frontend variables.');
      return;
    }
    resetMessages();

    if (signup) {
      const terms = document.querySelector('input[name="acceptedTerms"]');
      if (!terms?.checked) {
        setError('Accept the Terms and Conditions before continuing with Google.');
        return;
      }
      localStorage.googleRole = role;
      localStorage.googleAcceptedTerms = '1';
    } else {
      localStorage.googleRole = role;
      localStorage.removeItem('googleAcceptedTerms');
    }

    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: window.location.origin },
    });
    if (oauthError) setError(oauthError.message);
  }

  async function verifyOTP(event) {
    event?.preventDefault();
    const code = otp.trim();
    if (!/^\d{6}$/.test(code)) {
      setError('Please enter a valid 6-digit OTP');
      return;
    }
    resetMessages();
    setBusy(true);
    try {
      const data = await request('/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ otp: code, email: verificationEmail }),
      });
      if (data.emailVerified && data.token && data.user) {
        localStorage.token = data.token;
        localStorage.user = JSON.stringify(data.user);
        onLogin(data.user);
        return;
      }
      setError(data.message || 'OTP verification failed.');
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  function switchMode() {
    setSignup((value) => !value);
    resetMessages();
    setVerificationSent(false);
    setVerificationEmail('');
    setOtpRequired(false);
    setOtp('');
  }

  return (
    <div className="backdrop">
      <div className="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-modal-title">
        <button type="button" className="close" onClick={onClose} aria-label="Close">×</button>
        <p className="eyebrow">SkillConnectLABS</p>
        <h2 id="auth-modal-title">{signup ? 'Create your account' : 'Welcome back'}</h2>

        {verificationSent && otpRequired ? (
          <form className="form" onSubmit={verifyOTP}>
            <p className="verification-notice">
              We sent a 6-digit OTP to <strong>{verificationEmail}</strong>. Enter it below to activate your account.
              Google sign-in skips this step and is active immediately.
            </p>
            <label>
              Verification code
              <input
                name="otp"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                pattern="\d{6}"
                placeholder="Enter 6-digit OTP"
                value={otp}
                onChange={(event) => setOtp(event.target.value.replace(/\D/g, '').slice(0, 6))}
                required
              />
            </label>
            <button className="primary full" type="submit" disabled={busy}>{busy ? 'Verifying…' : 'Verify OTP'}</button>
            <button type="button" className="link full" onClick={resendVerification} disabled={busy}>Resend OTP</button>
            {error && <p className="error">{error}</p>}
          </form>
        ) : (
          <>
            {signup && (
              <div className="role-picker">
                <p className="pill-caption">I&apos;m signing up as a</p>
                <div className="role-pills" role="group" aria-label="Account type">
                  <button
                    type="button"
                    className={`role-pill${role === 'customer' ? ' active' : ''}`}
                    aria-pressed={role === 'customer'}
                    onClick={() => setRole('customer')}
                  >
                    User
                  </button>
                  <button
                    type="button"
                    className={`role-pill${role === 'artisan' ? ' active' : ''}`}
                    aria-pressed={role === 'artisan'}
                    onClick={() => setRole('artisan')}
                  >
                    Artisan
                  </button>
                </div>
              </div>
            )}

            <form className="form" onSubmit={submit}>
              {signup && (
                <label>
                  Name
                  <input name="name" required minLength={2} maxLength={120} pattern="[A-Za-zÀ-ÖØ-öø-ÿ .'-]+" title="Use 2 to 120 letters, spaces, apostrophes, periods, or hyphens." autoComplete="name" />
                </label>
              )}
              <label>
                Email
                <input name="email" type="email" required maxLength={254} autoComplete="email" />
              </label>
              <label>
                Password
                <span className="password-control">
                  <input
                    name="password"
                    type={showPassword ? 'text' : 'password'}
                    minLength={8}
                    maxLength={128}
                    pattern={signup ? '(?=.*[A-Za-z])(?=.*[0-9]).{8,128}' : undefined}
                    title="Use 8 to 128 characters with at least one letter and one number."
                    required
                    autoComplete={signup ? 'new-password' : 'current-password'}
                  />
                  <button
                    type="button"
                    className="password-toggle"
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((value) => !value)}
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </span>
              </label>
              {signup && (
                <label className="terms-accept">
                  <input name="acceptedTerms" type="checkbox" required />
                  <span>
                    I have read and agree to the <a href="#terms" rel="noreferrer">Terms and Conditions</a>.
                  </span>
                </label>
              )}
              <button className="primary full" type="submit" disabled={busy}>
                {busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'}
              </button>
            </form>

            {suspended && <p className="error"><strong>Account suspended</strong><br />{error}</p>}
            {!suspended && error && <p className="error">{error}</p>}
            {verificationEmail && !verificationSent && (
              <button type="button" className="link full" onClick={resendVerification}>Resend verification OTP</button>
            )}

            <div className="or-continue">
              <div className="my-3 text-center text-sm text-slate">or continue with</div>
              <button type="button" className="google-button" onClick={continueWithGoogle} disabled={busy}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path fill="currentColor" d="M21.35 12.27c0-.72-.06-1.26-.2-1.82H12v3.45h5.37a4.58 4.58 0 0 1-1.99 3.01v2.5h3.22c1.88-1.73 2.75-4.28 2.75-7.14Z" />
                  <path fill="currentColor" d="M12 21.75c2.7 0 4.97-.9 6.63-2.44l-3.22-2.5c-.9.6-2.04.96-3.41.96-2.62 0-4.84-1.77-5.64-4.15H3.03v2.58A10 10 0 0 0 12 21.75Z" />
                  <path fill="currentColor" d="M6.36 13.62a6 6 0 0 1 0-3.24V7.8H3.03a10 10 0 0 0 0 8.4l3.33-2.58Z" />
                  <path fill="currentColor" d="M12 6.23c1.47 0 2.79.5 3.83 1.49l2.87-2.87C16.96 3.23 14.7 2.25 12 2.25a10 10 0 0 0-8.97 5.55l3.33 2.58C7.16 8 9.38 6.23 12 6.23Z" />
                </svg>
                Continue with Google
              </button>
              <p className="google-hint">Google accounts are active immediately — no email OTP.</p>
            </div>

            <button type="button" className="link switch" onClick={switchMode}>
              {signup ? 'Already have an account? Log in' : 'Create an account'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}
