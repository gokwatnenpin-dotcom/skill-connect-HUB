import { useEffect, useId, useRef, useState } from 'react';
import { request, storeSession } from '../api.js';
import { supabase } from '../supabase.js';

const RESEND_COOLDOWN_SEC = 45;

export default function AuthModal({ onClose, onLogin, oauthError = '' }) {
  const titleId = useId();
  const firstFieldRef = useRef(null);
  const [signup, setSignup] = useState(false);
  const [error, setError] = useState(oauthError);

  // Keep the error state in sync when the parent updates oauthError after mount
  // (e.g. Google redirect returns an error while the modal is already open).
  const prevOauthError = useRef(oauthError);
  useEffect(() => {
    if (oauthError && oauthError !== prevOauthError.current) {
      setError(oauthError);
    }
    prevOauthError.current = oauthError;
  }, [oauthError]);
  const [info, setInfo] = useState('');
  const [accountNotFound, setAccountNotFound] = useState(false);
  const [useGoogle, setUseGoogle] = useState(false);
  const [alreadyRegistered, setAlreadyRegistered] = useState(false);
  const onCloseRef = useRef(onClose);
  const [verificationEmail, setVerificationEmail] = useState('');
  const [otpStep, setOtpStep] = useState(false);
  const [showPassword, setShowPassword] = useState(false);
  const [suspended, setSuspended] = useState(false);
  const [otp, setOtp] = useState('');
  const [role, setRole] = useState('customer');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resendIn, setResendIn] = useState(0);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKeyDown = (event) => {
      if (event.key === 'Escape' && !busy) onCloseRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    queueMicrotask(() => firstFieldRef.current?.focus());
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [busy, otpStep, signup]);

  useEffect(() => {
    if (resendIn <= 0) return undefined;
    const timer = setTimeout(() => setResendIn((value) => value - 1), 1000);
    return () => clearTimeout(timer);
  }, [resendIn]);

  function clearAlerts() {
    setError('');
    setInfo('');
    setAccountNotFound(false);
    setUseGoogle(false);
    setAlreadyRegistered(false);
    setSuspended(false);
  }

  function startOtpStep(email, message = '', { cooldown = true } = {}) {
    setVerificationEmail(email);
    setOtpStep(true);
    setOtp('');
    setError('');
    setInfo(message);
    setResendIn(cooldown ? RESEND_COOLDOWN_SEC : 0);
  }

  async function submit(event) {
    event.preventDefault();
    clearAlerts();
    setBusy(true);

    const form = new FormData(event.currentTarget);
    try {
      const data = await request(`/auth/${signup ? 'signup' : 'login'}`, {
        method: 'POST',
        body: JSON.stringify({
          name: form.get('name'),
          email: form.get('email'),
          password: form.get('password'),
          ...(signup ? { role, acceptedTerms } : {}),
        }),
        timeout: 12000,
      });

      if (data.verificationRequired) {
        startOtpStep(data.email, data.message || 'Enter the 6-digit code from your email.');
        return;
      }

      storeSession(data.token, data.user);
      onLogin(data.user);
    } catch (requestError) {
      if (requestError.code === 'EMAIL_NOT_VERIFIED') {
        startOtpStep(String(form.get('email') || '').trim(), 'Verify your email with the OTP to continue. Resend the code if it expired.', { cooldown: false });
        return;
      }
      if (requestError.code === 'ACCOUNT_NOT_FOUND') {
        setAccountNotFound(true);
      } else if (requestError.status === 409) {
        setAlreadyRegistered(true);
        setError(requestError.message || 'That email is already registered.');
      } else       if (requestError.code === 'USE_GOOGLE') {
        setUseGoogle(true);
      } else {
        setError(requestError.message || 'Something went wrong. Please try again.');
      }
      setSuspended(requestError.code === 'ACCOUNT_SUSPENDED' || requestError.code === 'ACCOUNT_PENDING_DELETION');
    } finally {
      setBusy(false);
    }
  }

  async function resendVerification() {
    if (!verificationEmail || resendIn > 0) return;
    clearAlerts();
    setBusy(true);
    try {
      const data = await request('/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email: verificationEmail }),
        timeout: 12000,
      });
      setInfo(data.message || 'A new verification code was sent.');
      setResendIn(RESEND_COOLDOWN_SEC);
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
    clearAlerts();

    if (signup) {
      if (!acceptedTerms) {
        setError('Accept the Terms and Conditions before continuing with Google.');
        return;
      }
      localStorage.googleRole = role;
      localStorage.googleAcceptedTerms = '1';
    } else {
      localStorage.removeItem('googleRole');
      localStorage.removeItem('googleAcceptedTerms');
    }

    setBusy(true);
    try {
      await Promise.race([
        supabase.auth.signOut({ scope: 'local' }).catch(() => {}),
        new Promise((resolve) => { setTimeout(resolve, 2000); }),
      ]);
      const { error: signInError } = await Promise.race([
        supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: window.location.origin,
            queryParams: { prompt: 'select_account' },
          },
        }),
        new Promise((_, reject) => {
          setTimeout(() => reject(new Error('Google sign-in is taking too long. Refresh the page and try again.')), 12000);
        }),
      ]);
      if (signInError) throw signInError;
      // signInWithOAuth triggers a redirect; if the page is still alive after a
      // short wait it means the redirect did not fire (e.g. popup blocked).
      await new Promise((resolve) => { setTimeout(resolve, 3000); });
      setBusy(false);
      setError('Google sign-in did not redirect. Check that pop-ups are not blocked and try again.');
    } catch (signInError) {
      setBusy(false);
      setError(signInError.message || 'Google sign-in could not start. Please try again.');
    }
  }

  async function verifyOTP(event) {
    event?.preventDefault();
    const code = otp.trim();
    if (!/^\d{6}$/.test(code)) {
      setError('Please enter the 6-digit OTP from your email.');
      return;
    }
    clearAlerts();
    setBusy(true);
    try {
      const data = await request('/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ otp: code, email: verificationEmail }),
        timeout: 12000,
      });
      if (data.emailVerified && data.token && data.user) {
        storeSession(data.token, data.user);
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

  function onOtpChange(value) {
    const next = value.replace(/\D/g, '').slice(0, 6);
    setOtp(next);
    if (next.length === 6 && !busy) {
      queueMicrotask(() => {
        const form = document.getElementById('auth-otp-form');
        form?.requestSubmit();
      });
    }
  }

  function switchMode(nextSignup) {
    setSignup(nextSignup);
    clearAlerts();
    setOtpStep(false);
    setVerificationEmail('');
    setOtp('');
    setAcceptedTerms(false);
    setShowPassword(false);
  }

  return (
    <div className="backdrop" role="presentation">
      <div className="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <button type="button" className="close" onClick={onClose} aria-label="Close" disabled={busy}>×</button>

        <div className="auth-brand">
          <p className="eyebrow">SkillConnectLABS</p>
          <h2 id={titleId}>{otpStep ? 'Verify your email' : signup ? 'Create your account' : 'Welcome back'}</h2>
          {!otpStep && (
            <p className="auth-subtitle">
              {signup ? 'Choose how you will use SkillConnect, then finish signup.' : 'Log in to message artisans and manage orders.'}
            </p>
          )}
        </div>

        {!otpStep && (
          <div className="auth-tabs" role="tablist" aria-label="Auth mode">
            <button type="button" role="tab" aria-selected={!signup} className={`auth-tab${!signup ? ' active' : ''}`} onClick={() => switchMode(false)} disabled={busy}>
              Log in
            </button>
            <button type="button" role="tab" aria-selected={signup} className={`auth-tab${signup ? ' active' : ''}`} onClick={() => switchMode(true)} disabled={busy}>
              Sign up
            </button>
          </div>
        )}

        {otpStep ? (
          <form id="auth-otp-form" className="form auth-form" onSubmit={verifyOTP}>
            <p className="verification-notice">
              We sent a 6-digit code to <strong>{verificationEmail}</strong>. Enter it to activate your account.
            </p>
            <label>
              Verification code
              <input
                ref={firstFieldRef}
                name="otp"
                className="otp-input"
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                pattern="\d{6}"
                placeholder="••••••"
                value={otp}
                onChange={(event) => onOtpChange(event.target.value)}
                required
              />
            </label>
            {info && !error && <p className="success">{info}</p>}
            {error && <p className="error" role="alert">{error}</p>}
            <button className="primary full" type="submit" disabled={busy || otp.length !== 6}>
              {busy ? 'Verifying…' : 'Verify and continue'}
            </button>
            <button type="button" className="link full" onClick={resendVerification} disabled={busy || resendIn > 0}>
              {resendIn > 0 ? `Resend code in ${resendIn}s` : 'Resend code'}
            </button>
            <button type="button" className="link switch" onClick={() => switchMode(true)} disabled={busy}>
              Use a different email
            </button>
          </form>
        ) : (
          <>
            {signup && (
              <div className="role-picker">
                <p className="pill-caption">I&apos;m signing up as</p>
                <div className="role-pills" role="group" aria-label="Account type">
                  <button type="button" className={`role-pill${role === 'customer' ? ' active' : ''}`} aria-pressed={role === 'customer'} onClick={() => setRole('customer')} disabled={busy}>
                    <strong>User</strong>
                    <span>Find and hire artisans</span>
                  </button>
                  <button type="button" className={`role-pill${role === 'artisan' ? ' active' : ''}`} aria-pressed={role === 'artisan'} onClick={() => setRole('artisan')} disabled={busy}>
                    <strong>Artisan</strong>
                    <span>Offer skills and products</span>
                  </button>
                </div>
              </div>
            )}

            <form className="form auth-form" onSubmit={submit}>
              {signup && (
                <label key="name">
                  Name
                  <input ref={firstFieldRef} name="name" required minLength={2} maxLength={120} pattern="[A-Za-zÀ-ÖØ-öø-ÿ .'-]+" title="Use 2 to 120 letters, spaces, apostrophes, periods, or hyphens." autoComplete="name" />
                </label>
              )}
              <label key="email">
                Email
                <input ref={signup ? undefined : firstFieldRef} name="email" type="email" required maxLength={254} autoComplete="email" />
              </label>
              <label key="password">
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
                  <input name="acceptedTerms" type="checkbox" checked={acceptedTerms} onChange={(event) => setAcceptedTerms(event.target.checked)} required />
                  <span>
                    I have read and agree to the <a href="#terms" target="_blank" rel="noreferrer">Terms and Conditions</a>.
                  </span>
                </label>
              )}

              {accountNotFound && (
                <div className="auth-notice" role="status">
                  <p><strong>Account not found.</strong> That email is not registered yet.</p>
                  <button type="button" className="secondary small" onClick={() => switchMode(true)}>Sign up instead</button>
                </div>
              )}
              {useGoogle && (
                <div className="auth-notice" role="status">
                  <p><strong>This account uses Google.</strong> Continue with Google below. This email does not have a password.</p>
                </div>
              )}
              {suspended && <p className="error" role="alert"><strong>Account suspended</strong><br />{error}</p>}
              {!suspended && error && <p className="error" role="alert">{error}</p>}
              {info && !error && <p className="success">{info}</p>}

              <button className="primary full" type="submit" disabled={busy}>
                {busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'}
              </button>
            </form>

            <div className="auth-divider" aria-hidden="true"><span>or</span></div>

            <button type="button" className="google-button" onClick={continueWithGoogle} disabled={busy}>
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path fill="currentColor" d="M21.35 12.27c0-.72-.06-1.26-.2-1.82H12v3.45h5.37a4.58 4.58 0 0 1-1.99 3.01v2.5h3.22c1.88-1.73 2.75-4.28 2.75-7.14Z" />
                <path fill="currentColor" d="M12 21.75c2.7 0 4.97-.9 6.63-2.44l-3.22-2.5c-.9.6-2.04.96-3.41.96-2.62 0-4.84-1.77-5.64-4.15H3.03v2.58A10 10 0 0 0 12 21.75Z" />
                <path fill="currentColor" d="M6.36 13.62a6 6 0 0 1 0-3.24V7.8H3.03a10 10 0 0 0 0 8.4l3.33-2.58Z" />
                <path fill="currentColor" d="M12 6.23c1.47 0 2.79.5 3.83 1.49l2.87-2.87C16.96 3.23 14.7 2.25 12 2.25a10 10 0 0 0-8.97 5.55l3.33 2.58C7.16 8 9.38 6.23 12 6.23Z" />
              </svg>
              {busy ? 'Redirecting…' : 'Continue with Google'}
            </button>
            <p className="google-hint">Google sign-in is instant — no email code required.</p>
          </>
        )}
      </div>
    </div>
  );
}
