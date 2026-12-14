import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

function oauthCallbackPending() {
  if (typeof window === 'undefined') return false;
  const current = new URL(window.location.href);
  if (['code', 'error', 'error_description'].some((key) => current.searchParams.has(key))) return true;
  const hash = current.hash;
  return hash.includes('access_token=') || hash.includes('refresh_token=') || hash.includes('error_description=') || hash.includes('error=');
}

// A leftover Supabase session is not our app session. Refreshing it on startup
// holds the auth client until the dead refresh finishes, which blocks Google sign-in.
function clearLeftoverSupabaseSession() {
  if (typeof localStorage === 'undefined') return;
  const keepVerifier = oauthCallbackPending();
  const keys = [];
  for (let index = 0; index < localStorage.length; index += 1) {
    const key = localStorage.key(index);
    if (!key || !key.startsWith('sb-') || !key.includes('auth-token')) continue;
    if (keepVerifier && key.includes('code-verifier')) continue;
    keys.push(key);
  }
  for (const key of keys) localStorage.removeItem(key);
}

clearLeftoverSupabaseSession();

export const supabase = url && anonKey
  ? createClient(url, anonKey, {
    auth: {
      flowType: 'pkce',
      detectSessionInUrl: true,
      persistSession: true,
      autoRefreshToken: false,
    },
  })
  : null;
