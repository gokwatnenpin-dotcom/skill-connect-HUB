import '../server/config/env.js';
import { pool, databaseTarget } from '../src/db.js';
import { databaseUrlSource } from '../server/config/env.js';
import { runMigrations } from '../server/migrations/index.js';

console.log(`Applying schema to ${databaseTarget.host}/${databaseTarget.database} (SSL ${databaseTarget.ssl ? 'on' : 'off'}) from ${databaseUrlSource || 'DATABASE_URL'}.`);

try {
  await runMigrations();
  console.log('SkillConnect-LABS database schema is ready.');
} catch (error) {
  console.error(`Database setup failed: ${error.message}`);
  if (error.code === '28P01' || /password|SASL/i.test(error.message || '')) {
    console.error('The password in DATABASE_URL was rejected. Copy the full connection string from Neon again.');
  } else if (error.code === '42P01') {
    console.error('A table referenced by the schema is missing. Re-run this command after checking DATABASE_URL.');
  } else if (/timeout|terminated/i.test(error.message || '')) {
    console.error('Neon may still be waking up. Run the command again in a few seconds.');
  } else if (/permission|42501/i.test(error.message || '')) {
    console.error('The database user needs permission to create tables and extensions in this database.');
  }
  process.exitCode = 1;
} finally {
  await pool.end();
}
