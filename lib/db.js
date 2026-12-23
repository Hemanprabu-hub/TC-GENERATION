import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const { Pool } = pg;
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

let pool = null;
let dbActive = false;

export function isDatabaseConfigured() {
  return Boolean(String(process.env.DATABASE_URL || '').trim());
}

export function isDatabaseActive() {
  return dbActive && pool !== null;
}

export function getPool() {
  if (!isDatabaseConfigured()) return null;
  if (pool) return pool;

  const connectionString = String(process.env.DATABASE_URL).trim();
  const isLocal =
    connectionString.includes('localhost') ||
    connectionString.includes('127.0.0.1') ||
    connectionString.includes('sslmode=disable');

  pool = new Pool({
    connectionString,
    ssl: isLocal ? false : { rejectUnauthorized: true },
    max: 5,
    idleTimeoutMillis: 30000,
    connectionTimeoutMillis: 8000,
  });

  pool.on('error', (err) => {
    console.error('[DB] Unexpected idle pool error:', err.message);
  });

  return pool;
}

export async function initDatabase() {
  if (!isDatabaseConfigured()) {
    dbActive = false;
    console.warn('[DB] DATABASE_URL is not configured — running in temporary in-memory mode.');
    return { active: false, reason: 'DATABASE_URL not set' };
  }

  try {
    const p = getPool();
    // Verify connectivity with a lightweight query (never logs credentials)
    await p.query('SELECT 1');

    // Run idempotent schema migration (CREATE TABLE IF NOT EXISTS / ADD COLUMN IF NOT EXISTS)
    const migrationPath = path.join(__dirname, '..', 'migrations', '001_init.sql');
    const sql = fs.readFileSync(migrationPath, 'utf-8');
    await p.query(sql);

    dbActive = true;
    console.log('[DB] PostgreSQL connected and schema verified.');
    return { active: true };
  } catch (err) {
    dbActive = false;
    console.error('[DB] Failed to connect to PostgreSQL:', err.message);
    if (process.env.NODE_ENV === 'production' && process.env.ALLOW_IN_MEMORY_FALLBACK !== 'true') {
      throw new Error('PostgreSQL connection failed in production. Refusing to fall back to ephemeral memory storage.', { cause: err });
    }
    return { active: false, reason: err.message };
  }
}

export async function query(text, params = []) {
  const p = getPool();
  if (!p || !dbActive) {
    throw new Error('Database is not connected');
  }
  try {
    return await p.query(text, params);
  } catch (err) {
    console.error('[DB] Query error:', err.code || 'UNKNOWN', err.message);
    throw new Error('Database operation failed', { cause: err });
  }
}

export async function withTransaction(fn) {
  const p = getPool();
  if (!p || !dbActive) {
    throw new Error('Database is not connected');
  }
  const client = await p.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    console.error('[DB] Transaction error:', err.code || 'UNKNOWN', err.message);
    throw new Error('Database transaction failed', { cause: err });
  } finally {
    client.release();
  }
}
