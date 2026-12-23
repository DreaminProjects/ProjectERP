import { readdir, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createPool } from './database';

async function migrate(): Promise<void> {
  const pool = createPool('smart-business-inventory-migrate');
  const directory = process.env.MIGRATIONS_DIR ?? resolve(__dirname, '../migrations');
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        name TEXT PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const files = (await readdir(directory)).filter((file) => file.endsWith('.sql')).sort();
    for (const name of files) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query("SELECT pg_advisory_xact_lock(hashtext('smart-business-inventory-migrations'))");
        const applied = await client.query('SELECT 1 FROM schema_migrations WHERE name = $1', [name]);
        if (applied.rowCount === 0) {
          await client.query(await readFile(resolve(directory, name), 'utf8'));
          await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [name]);
        }
        await client.query('COMMIT');
      } catch (error) {
        await client.query('ROLLBACK').catch((rollbackError: unknown) => {
          console.error('Failed to roll back inventory migration:', rollbackError);
        });
        throw error;
      } finally {
        client.release();
      }
    }
    console.info(`Inventory database migrations are current (${files.length} migration files).`);
  } finally {
    await pool.end();
  }
}

void migrate().catch((error: unknown) => {
  console.error('Inventory database migration failed:', error);
  process.exitCode = 1;
});
