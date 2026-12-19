import { Logger } from '@nestjs/common';
import { Pool } from 'pg';

const logger = new Logger('AuthDatabase');

export function createDatabasePool(): Pool {
  const required = ['PGHOST', 'PGDATABASE', 'PGUSER', 'PGPASSWORD'];
  const missing = required.filter((name) => !process.env[name]);
  if (missing.length > 0) {
    throw new Error(`Missing database configuration: ${missing.join(', ')}`);
  }

  return new Pool({
    host: process.env.PGHOST,
    port: Number(process.env.PGPORT ?? 5432),
    database: process.env.PGDATABASE,
    user: process.env.PGUSER,
    password: process.env.PGPASSWORD,
    max: Number(process.env.PGPOOL_MAX ?? 10),
    connectionTimeoutMillis: 5000,
    idleTimeoutMillis: 30000,
    application_name: 'smart-business-auth',
  });
}

export async function assertDatabaseConnection(pool: Pool): Promise<void> {
  try {
    await pool.query('SELECT 1');
  } catch (error) {
    logger.error('Database connection check failed', error instanceof Error ? error.stack : String(error));
    throw error;
  }
}
