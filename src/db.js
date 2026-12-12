import '../server/config/env.js';
import pg from 'pg';

const { Pool } = pg;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', 'host.docker.internal']);
const DATABASE_URL = process.env.DATABASE_URL || '';

if (!DATABASE_URL) {
  console.error('[db] DATABASE_URL is missing. Add your Neon connection string to server/.env.');
}

// Neon, Render, Supabase, and most hosted Postgres providers require TLS.
// Deciding this from NODE_ENV alone breaks Neon in local development, because
// the database is remote even when NODE_ENV is "development". A remote host now
// gets SSL automatically; localhost does not.
function sslConfig(connectionString = '') {
  const override = String(process.env.PGSSLMODE || process.env.PG_SSL || '').trim().toLowerCase();
  if (['disable', 'disabled', 'off', 'false', 'no'].includes(override)) return false;

  let hostname = '';
  let sslmode = '';
  try {
    const url = new URL(connectionString);
    hostname = url.hostname;
    sslmode = String(url.searchParams.get('sslmode') || '').trim().toLowerCase();
  } catch {
    return process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false;
  }

  if (sslmode === 'disable') return false;
  if (sslmode === 'verify-full' || sslmode === 'verify-ca') return { rejectUnauthorized: true };
  if (sslmode) return { rejectUnauthorized: false };
  if (['require', 'required', 'on', 'true', 'yes', 'no-verify'].includes(override)) return { rejectUnauthorized: false };
  if (LOCAL_HOSTS.has(hostname)) return false;
  return { rejectUnauthorized: false };
}

function describeTarget(connectionString) {
  if (!connectionString) return { host: '(missing DATABASE_URL)', database: '', ssl: false };
  try {
    const url = new URL(connectionString);
    return {
      host: url.hostname,
      database: url.pathname.replace(/^\//, '') || '(default)',
      ssl: Boolean(sslConfig(connectionString)),
    };
  } catch {
    return { host: '(invalid DATABASE_URL)', database: '', ssl: false };
  }
}

// pg reads `sslmode` from the URL and prints a deprecation warning about future
// semantics. We set `ssl` explicitly above, so drop that one parameter before
// handing the URL to pg. Other options (channel_binding, options, etc.) stay.
function connectionStringForPg(connectionString) {
  try {
    const url = new URL(connectionString);
    url.searchParams.delete('sslmode');
    return url.toString();
  } catch {
    return connectionString;
  }
}

export const databaseTarget = describeTarget(DATABASE_URL);

export const pool = new Pool({
  connectionString: connectionStringForPg(DATABASE_URL),
  ssl: sslConfig(DATABASE_URL),
  max: Number(process.env.PG_POOL_MAX || 10),
  // Neon free databases pause when idle. Waking them can take longer than the
  // old 4 second timeout, which looked like "the database is down".
  connectionTimeoutMillis: Number(process.env.PG_CONNECTION_TIMEOUT_MS || 15000),
  query_timeout: Number(process.env.PG_QUERY_TIMEOUT_MS || 15000),
  idleTimeoutMillis: 30000,
  keepAlive: true,
  allowExitOnIdle: true,
});
