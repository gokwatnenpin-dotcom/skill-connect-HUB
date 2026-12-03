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
  const [userType, setUserType] = useState('user');

  async function submit(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSuspended(false);

    try {
      const data = await request(`/auth/${signup ? 'signup' : 'login'}`, {
        method: 'POST',
        body: JSON.stringify({
          name: form.get('name'),
          email: form.get('email'),
          password: form.get('password'),
          ...(signup ? { role: userType } : {}),
          acceptedTerms: form.get('acceptedTerms') === 'on',
        }),
      });
      if (data.verificationRequired) {
        setVerificationEmail(data.email);
        setVerificationSent(true);
        setOtpRequired(data.otpRequired || false);
      } else {
        localStorage.token = data.token;
        onLogin(data.user);
      }
    } catch (requestError) {
      setError(requestError.message);
      setSuspended(requestError.code === 'ACCOUNT_SUSPENDED');
      if (requestError.code === 'EMAIL_NOT_VERIFIED') setVerificationEmail(String(form.get('email') || '').trim());
    }
  }

  async function resendVerification() {
    try {
      const data = await request('/auth/resend-verification', { method: 'POST', body: JSON.stringify({ email: verificationEmail }) });
      setVerificationSent(true);
      setError(data.message);
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function verifyOTP() {
    const otp = document.querySelector('input[name="otp"]').value;
    if (!otp || otp.length !== 6) return setError('Please enter a valid 6-digit OTP');
    try {
      const data = await request('/auth/verify-otp', { method: 'POST', body: JSON.stringify({ otp }) });
      if (data.emailVerified) {
        localStorage.token = data.token;
        localStorage.user = JSON.stringify(data.user);
        onLogin(data.user);
        setVerificationSent(false);
        setVerificationEmail('');
        setOtpRequired(false);
        setError('');
        setSignup(false);
        setSignup(true);
      } else {
        setError(data.message || 'OTP verification failed.');
      }
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function continueWithGoogle(userType) {
    if (!supabase) { setError('Google sign-in is not configured. Add the Supabase frontend variables.'); return; }
    const { error: oauthError } = await supabase.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: window.location.origin } });
    if (oauthError) setError(oauthError.message);
  }

  return (
    <div className="backdrop">
      <div className="modal">
        <button className="close" onClick={onClose}>×</button>
        <p className="eyebrow">SkillConnectLABS</p>
        <h2>{signup ? 'Create your account' : 'Welcome back'}</h2>

        {verificationSent && <p className="verification-notice">We sent a verification link to <strong>{verificationEmail}</strong>. Open it to verify your email, then log in. The link expires in 24 hours.</p>}
        {verificationSent && otpRequired && <>
  <p className="verification-notice">We sent a 6-digit OTP to <strong>{verificationEmail}</strong>. Enter the OTP below to complete registration.</p>
  <input type="text" name="otp" maxlength="6" placeholder="Enter OTP" required />
  <button className="primary full" onClick={() => verifyOTP()}>Verify OTP</button>
</>}

        <div className="auth-tabs">
          <div className={userType === 'user' ? 'auth-tab active' : 'auth-tab'} onClick={() => setUserType('user')}>
            <span>User</span>
          </div>
          <div className={userType === 'admin' ? 'auth-tab active' : 'auth-tab'} onClick={() => setUserType('admin')}>
            <span>Admin</span>
          </div>
        </div>

        {userType === 'user' && (
          <div className="auth-content user-content">
            {signup && !verificationSent && <div className="role-selection">
              <p className="role-label">I'm signing up as a</p>
              <label className="role-radio"><input type="radio" name="role" value="customer" checked={role === 'customer'} onClick={() => setRole('customer')} /> Customer</label>
              <label className="role-radio"><input type="radio" name="role" value="artisan" checked={role === 'artisan'} onClick={() => setRole('artisan')} /> Artisan</label>
            </div>}

            <form className="form" onSubmit={submit}>
              {signup && <label>Name<input name="name" required minLength="2" maxLength="120" pattern="[A-Za-zÀ-ÖØ-öø-ÿ .'-]+" title="Use 2 to 120 letters, spaces, apostrophes, periods, or hyphens." autoComplete="name" /></label>}
              <label>Email<input name="email" type="email" required maxLength="254" autoComplete="email" /></label>
              <label>Password<span className="password-control"><input name="password" type={showPassword ? 'text' : 'password'} minLength="8" maxLength="128" pattern={signup ? '(?=.*[A-Za-z])(?=.*[0-9]).{8,128}' : undefined} title="Use 8 to 128 characters with at least one letter and one number." required autoComplete={signup ? 'new-password' : 'current-password'} /><button type="button" className="password-toggle" aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword} onClick={() => setShowPassword((value) => !value)}>{showPassword ? 'Hide' : 'Show'}</button></span></label>
              {signup && <label className="terms-accept"><input name="acceptedTerms" type="checkbox" required onClick={(e) => e.stopPropagation()} /> <span>I have read and agree to the <a href="#terms" rel="noreferrer">Terms and Conditions</a>.</span></label>}
              <button className="primary full">{signup ? 'Create account' : 'Log in'}</button>
            </form>
          </div>)
        }

        {userType === 'admin' && (
          <div className="auth-content admin-content">
            <h3>Admin Login</h3>
            <p>Admin credentials are managed separately. Please use the admin dashboard for login.</p>
            <button className="primary full">Admin Login Placeholder</button>
          </div>
        )}

        {suspended && <p className="error"><strong>Account suspended</strong><br />{error}</p>}
        {!suspended && error && <p className="error">{error}</p>}
        {verificationEmail && !verificationSent && <button type="button" className="link full" onClick={resendVerification}>Resend verification email</button>}
        {verificationSent && <button type="button" className="link full" onClick={resendVerification}>Send another verification link</button>}
        <button className="link switch" onClick={() => { setSignup(!signup); setError(''); }}>
          {signup ? 'Already have an account? Log in' : 'Create an account'}
        </button>
      </div>
    </div>
  );
}