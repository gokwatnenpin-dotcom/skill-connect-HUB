import '../server/config/env.js';
import { pool, databaseTarget } from '../src/db.js';
import { databaseUrlSource, loadedEnvFilesList } from '../server/config/env.js';

const line = (label, value) => console.log(`${label.padEnd(18)} ${value}`);

console.log('\nSkillConnect-LABS database check\n');
line('Env files', loadedEnvFilesList.length ? loadedEnvFilesList.join(', ') : '(none found)');
line('DATABASE_URL from', databaseUrlSource || '(not set)');
line('Host', databaseTarget.host);
line('Database', databaseTarget.database || '(unknown)');
line('SSL', databaseTarget.ssl ? 'on' : 'off');

if (!process.env.DATABASE_URL) {
  console.error('\nFAIL: DATABASE_URL is not set. Add your Neon connection string to server/.env.\n');
  process.exitCode = 1;
} else {
  const started = Date.now();
  try {
    const info = await pool.query('SELECT current_database() AS database, current_user AS "user", version() AS version');
    line('Connected as', `${info.rows[0].user} (${Date.now() - started} ms)`);
    line('Server', info.rows[0].version.split(',')[0]);

    const tables = await pool.query(`SELECT
      to_regclass('public.users') AS users,
      to_regclass('public.artisans') AS artisans,
      to_regclass('public.orders') AS orders,
      to_regclass('public.messages') AS messages`);
    const row = tables.rows[0];
    const missing = Object.entries(row).filter(([, value]) => !value).map(([key]) => key);

    if (missing.length) {
      console.error(`\nFAIL: Connected, but these tables are missing: ${missing.join(', ')}.`);
      console.error('Run "npm run db:setup" to create the schema in this database.\n');
      process.exitCode = 1;
    } else {
      const counts = await pool.query(`SELECT
        (SELECT COUNT(*)::int FROM users) AS users,
        (SELECT COUNT(*)::int FROM artisans) AS artisans,
        (SELECT COUNT(*)::int FROM orders) AS orders`);
      line('Rows', `users=${counts.rows[0].users} artisans=${counts.rows[0].artisans} orders=${counts.rows[0].orders}`);
      console.log('\nOK: Neon is reachable and the schema is ready.\n');
    }
  } catch (error) {
    console.error(`\nFAIL: ${error.message}`);
    if (error.code) console.error(`Code: ${error.code}`);
    console.error('\nCheck that DATABASE_URL is the full connection string from the Neon dashboard');
    console.error('(it should include the password and ?sslmode=require), then try again.\n');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
