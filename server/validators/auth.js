export { normalizeEmail, validateEmail, validateSignup } from './input.js';

export const OAUTH_PASSWORD = { salt: 'oauth-disabled', hash: '00'.repeat(64) };

export function isGoogleOnlyAccount(user) {
  if (!user) return false;
  const salt = String(user.password_salt || '');
  const hash = String(user.password_hash || '');
  if (salt === OAUTH_PASSWORD.salt || hash === OAUTH_PASSWORD.hash) return true;
  if (!user.google_sub) return false;
  return !/^[a-f0-9]{32}$/.test(salt) || !/^[a-f0-9]{128}$/.test(hash);
}

export function googleSignInError(identity) {
  if (!identity || typeof identity !== 'object') return 'Google did not return account details. Please try again.';
  if (!identity.id || !identity.email) return 'Google did not return account details. Please try again.';
  const providers = [identity.app_metadata?.provider];
  if (Array.isArray(identity.identities)) {
    for (const item of identity.identities) providers.push(item?.provider);
  }
  if (!providers.includes('google')) return 'Sign in with Google to continue.';
  if (!identity.email_confirmed_at) return 'Google did not confirm this email address. Try another Google account.';
  return null;
}

export function googleDisplayName(identity, email = '') {
  const raw = String(identity?.user_metadata?.full_name || identity?.user_metadata?.name || String(email).split('@')[0] || '');
  const cleaned = raw.replace(/[^\p{L}\p{M} .'-]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
  return cleaned.length >= 2 ? cleaned : 'Google user';
}
