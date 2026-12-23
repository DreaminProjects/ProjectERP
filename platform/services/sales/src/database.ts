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

export function createPool(applicationName: string): Pool {
  return new Pool({
    ssl: pgSslConfig(),
    max: Number(process.env.PGPOOL_MAX ?? 10),
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 30000,
    application_name: applicationName,
  });
}
