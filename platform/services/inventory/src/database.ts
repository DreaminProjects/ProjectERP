import { Pool } from 'pg';
import type { PoolConfig } from 'pg';

/** SSL for hosted Postgres (Neon requires it). Local compose leaves PGSSLMODE unset. */
export function pgSslConfig(env: NodeJS.ProcessEnv = process.env): PoolConfig['ssl'] {
  const mode = (env.PGSSLMODE ?? '').toLowerCase();
  if (mode === 'require' || mode === 'prefer' || mode === 'allow') {
    return { rejectUnauthorized: false };
  }
  if (mode === 'verify-ca' || mode === 'verify-full') {
    return { rejectUnauthorized: true };
  }
  return undefined;
}

let sharedPool: Pool | undefined;

/**
 * One pool per process. Health + controllers each used to create their own
 * pool (max 3 each), multiplying Neon connections and queueing readiness
 * SELECT 1 behind business queries until the gateway timed out at 5s.
 */
export function createPool(applicationName: string, database?: string): Pool {
  if (sharedPool) return sharedPool;
  const pool = new Pool({
    database: database ?? process.env.PGDATABASE,
    ssl: pgSslConfig(),
    max: Math.max(1, Math.min(Number(process.env.PGPOOL_MAX ?? 2), 5)),
    // Neon compute scales to zero: first connect after idle can take >10s.
    connectionTimeoutMillis: 15000,
    idleTimeoutMillis: 60000,
    keepAlive: true,
    query_timeout: 30000,
    statement_timeout: 30000,
    application_name: applicationName,
  });
  // An idle client dropped by Neon emits 'error' on the pool; without a
  // listener Node crashes the whole service and supervisor restart leaves
  // a multi-second unavailable window.
  pool.on('error', (error) => {
    console.error('[inventory-database] idle pool client error (pool will reconnect):', error.message);
  });
  pool.once('end', () => { if (sharedPool === pool) sharedPool = undefined; });
  sharedPool = pool;
  return pool;
}
