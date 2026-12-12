import dotenv from 'dotenv';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const serverDirectory = path.dirname(fileURLToPath(import.meta.url));
const rootDirectory = path.join(serverDirectory, '..', '..');
const initialDatabaseUrl = process.env.DATABASE_URL;

// `server/.env` is the documented backend file. The repository root `.env` is
// still read for older setups, but it must not silently override server/.env.
const envFiles = [
  { label: 'server/.env', path: path.join(rootDirectory, 'server', '.env') },
  { label: '.env', path: path.join(rootDirectory, '.env') },
];

const loadedEnvFiles = [];
const envSources = {};
const parsedEnvFiles = [];

for (const file of envFiles) {
  let parsed;
  try {
    parsed = dotenv.parse(fs.readFileSync(file.path));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    continue;
  }
  loadedEnvFiles.push(file.label);
  parsedEnvFiles.push({ label: file.label, values: parsed });
  for (const [key, value] of Object.entries(parsed)) {
    if (envSources[key] === undefined) envSources[key] = file.label;
    // Match dotenv's default: real environment variables win over files, and
    // the first file in the list wins over later files.
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export const databaseUrlSource = initialDatabaseUrl
  ? 'the process environment'
  : (envSources.DATABASE_URL || null);

const databaseDefinitions = parsedEnvFiles
  .map((file) => ({ label: file.label, value: file.values.DATABASE_URL }))
  .filter((entry) => entry.value);

if (!initialDatabaseUrl && new Set(databaseDefinitions.map((entry) => entry.value)).size > 1) {
  console.warn(`[env] DATABASE_URL is set in more than one file (${databaseDefinitions.map((entry) => entry.label).join(', ')}). Using ${databaseUrlSource}. Remove the duplicate so you always edit the right file.`);
}

export const loadedEnvFilesList = loadedEnvFiles;

export const env = {
  port: Number(process.env.PORT || 5000),
  clientUrl: (process.env.CLIENT_URL || 'http://localhost:5173').replace(/\/+$/, ''),
  paystackFeePercent: Number(process.env.PAYSTACK_FEE_PERCENT || 10),
  disputeMonthlyLimit: Number(process.env.DISPUTE_MONTHLY_LIMIT || 2),
  appealDays: Number(process.env.APPEAL_DAYS || 7),
  autoReleaseHours: Number(process.env.AUTO_RELEASE_HOURS || 48),
  newCustomerMaxOrderAmount: Number(process.env.NEW_CUSTOMER_MAX_ORDER_AMOUNT || 100000),
  newCustomerMaxOpenOrders: Number(process.env.NEW_CUSTOMER_MAX_OPEN_ORDERS || 2),
  raisedCustomerMaxOpenOrders: Number(process.env.RAISED_CUSTOMER_MAX_OPEN_ORDERS || 10),
  twoStrikeMaxOrderAmount: Number(process.env.TWO_STRIKE_MAX_ORDER_AMOUNT || 50000),
  completedOrdersToRaiseLimit: Number(process.env.COMPLETED_ORDERS_TO_RAISE_LIMIT || 3),
  raisedCustomerMaxOrderAmount: Number(process.env.RAISED_CUSTOMER_MAX_ORDER_AMOUNT || 1000000),
};
