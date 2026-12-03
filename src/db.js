import '../server/config/env.js';
import pg from 'pg';

const { Pool } = pg;
export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  max: Number(process.env.PG_POOL_MAX || 20),
  connectionTimeoutMillis: Number(process.env.PG_CONNECTION_TIMEOUT_MS || 4000),
  query_timeout: Number(process.env.PG_QUERY_TIMEOUT_MS || 8000),
  idleTimeoutMillis: 20000,
  allowExitOnIdle: true,
});
