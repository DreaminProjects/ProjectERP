import { Logger } from '@nestjs/common';
import { Pool } from 'pg';
import type { PoolConfig } from 'pg';

export function pgSslConfig(env: NodeJS.ProcessEnv = process.env): PoolConfig['ssl'] {
  const mode = (env.PGSSLMODE ?? '').toLowerCase();
  if (mode === 'require' || mode === 'prefer' || mode === 'allow') return { rejectUnauthorized: false };
  if (mode === 'verify-ca' || mode === 'verify-full') return { rejectUnauthorized: true };
  return undefined;
}

const logger = new Logger('AuthDatabase');

let sharedPool: Pool | undefined;

export function createDatabasePool(database?: string): Pool {
  if (sharedPool) return sharedPool;
  const required = ['PGHOST', 'PGUSER', 'PGPASSWORD'];
  if (!database && !process.env.PGDATABASE) required.push('PGDATABASE');
  const missing = required.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`Missing database configuration: ${missing.join(', ')}`);
  }

  const pool = new Pool({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT ?? 5432),
    database: database ?? process.env.PGDATABASE,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    ssl: pgSslConfig(),
    max: Math.max(1, Math.min(Number(process.env.PGPOOL_MAX ?? 2), 5)),
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 60000,
    keepAlive: true,
    query_timeout: 30000,
    statement_timeout: 30000,
    application_name: 'smart-business-auth',
  });
  // Idle Neon disconnects must not crash auth (see catalog database.ts).
  pool.on('error', (error) => {
    logger.error(`Idle pool client error (pool will reconnect): ${error.message}`);
  });
  pool.once('end', () => { if (sharedPool === pool) sharedPool = undefined; });
  sharedPool = pool;
  return pool;
}

export async function assertDatabaseConnection(pool: Pool): Promise<void> {
  try {
    await pool.query('SELECT 1');
  } catch (error) {
    logger.error('Database connection check failed', error instanceof Error ? error.stack : String(error));
    throw error;
  }
}
