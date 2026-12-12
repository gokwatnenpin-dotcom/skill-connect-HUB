import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverEnvPath = path.join(root, 'server', '.env');
const rootEnvPath = path.join(root, '.env');
const dryRun = process.argv.includes('--dry-run');

function fromClipboard() {
  const readers = [
    ['wl-paste', ['--no-newline']],
    ['xclip', ['-selection', 'clipboard', '-o']],
    ['xsel', ['--clipboard', '--output']],
  ];
  for (const [command, args] of readers) {
    try {
      const value = execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
      if (value) return value;
    } catch {
      // Try the next clipboard tool.
    }
  }
  return '';
}

const argument = process.argv.slice(2).find((value) => !value.startsWith('-'));
const raw = (argument || process.env.DATABASE_URL || fromClipboard()).trim();

let parsed;
try {
  parsed = new URL(raw);
} catch {
  parsed = null;
}

if (!parsed || !['postgres:', 'postgresql:'].includes(parsed.protocol) || !parsed.hostname) {
  console.error('\nNo valid PostgreSQL connection string found.');
  console.error('Copy the full Neon connection string first (it starts with postgresql://), then run:');
  console.error('  npm run db:use\n');
  console.error('Or pass it directly:');
  console.error('  npm run db:use -- "postgresql://USER:PASSWORD@ep-xxxx.neon.tech/neondb?sslmode=require"\n');
  process.exit(1);
}

if (/dpg-[a-z0-9-]+-a$/i.test(parsed.hostname)) {
  console.error('\nThat is the old Render-internal host, not Neon. Copy the Neon URL instead.\n');
  process.exit(1);
}

const connectionLine = `DATABASE_URL=${raw}`;
const eol = '\n';

function updateServerEnv() {
  const existing = fs.existsSync(serverEnvPath) ? fs.readFileSync(serverEnvPath, 'utf8') : '';
  const lines = existing.split(/\r?\n/);
  let replaced = false;
  const next = lines.map((line) => {
    if (/^\s*DATABASE_URL\s*=/.test(line)) {
      replaced = true;
      return connectionLine;
    }
    return line;
  });
  if (!replaced) next.push(connectionLine);
  const output = next.join(eol).replace(/\n{3,}/g, '\n\n');
  if (dryRun) {
    console.log(`[dry-run] Would write DATABASE_URL to ${serverEnvPath}`);
  } else {
    fs.writeFileSync(serverEnvPath, output);
    console.log(`Updated server/.env`);
  }
}

function removeRootDuplicate() {
  if (!fs.existsSync(rootEnvPath)) return;
  const existing = fs.readFileSync(rootEnvPath, 'utf8');
  const next = existing.split(/\r?\n/).map((line) => (
    /^\s*DATABASE_URL\s*=/.test(line) ? '# DATABASE_URL is set in server/.env' : line
  )).join(eol);
  if (next === existing) return;
  if (dryRun) {
    console.log(`[dry-run] Would remove the duplicate DATABASE_URL from ${rootEnvPath}`);
  } else {
    fs.writeFileSync(rootEnvPath, next);
    console.log('Removed the duplicate DATABASE_URL from the root .env');
  }
}

updateServerEnv();
removeRootDuplicate();

const ssl = parsed.searchParams.get('sslmode') || 'auto';
console.log(`Target: ${parsed.hostname}${parsed.pathname} (SSL ${ssl})`);
console.log('\nNext:');
console.log('  npm run db:check');
console.log('  npm run db:setup');
console.log('  npm run dev\n');
