import { input, password, select } from '@inquirer/prompts';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { createDatabasePool } from './database';
import type { BusinessType } from './permissions';

async function seedUser(): Promise<void> {
  if (process.env.NODE_ENV === 'production' || process.env.ALLOW_DEV_USER_SEED !== 'true') {
    throw new Error('User seeding is available only in local development.');
  }

  const tenantName = (await input({
    message: 'Test business name',
    validate: (value) => value.trim().length >= 2 || 'Enter at least 2 characters.',
  })).trim();
  const tenantSlug = (await input({
    message: 'Test business URL slug',
    validate: (value) =>
      /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(value) ||
      'Use 3-63 lowercase letters, numbers, or hyphens.',
  })).toLowerCase();
  const businessType = await select<BusinessType>({
    message: 'Choose the business dashboard',
    choices: [
      { name: 'Furniture', value: 'furniture' },
      { name: 'Tiles & Marble', value: 'tiles_marble' },
      { name: 'Hardware', value: 'hardware' },
    ],
  });
  const planCode = await select<string>({
    message: 'Choose a test trial plan',
    choices: [
      { name: 'Starter', value: 'starter' },
      { name: 'Business', value: 'business' },
      { name: 'Enterprise', value: 'enterprise' },
    ],
  });
  const email = (await input({
    message: 'Test owner email',
    validate: (value) =>
      (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254) ||
      'Enter a valid email address.',
  })).trim().toLowerCase();
  const displayName = (await input({
    message: 'Test owner name',
    validate: (value) =>
      (value.trim().length > 0 && value.trim().length <= 160) ||
      'Enter a name up to 160 characters.',
  })).trim();
  const ownerPassword = await password({
    message: 'Test owner password (minimum 12 characters with upper, lower, number, and symbol)',
    mask: '*',
    validate: (value) =>
      (value.length >= 12 &&
        value.length <= 256 &&
        /[a-z]/.test(value) &&
        /[A-Z]/.test(value) &&
        /\d/.test(value) &&
        /[^A-Za-z0-9]/.test(value)) ||
      'Password does not meet the required complexity.',
  });

  const passwordHash = await argon2.hash(ownerPassword, {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });
  const database = createDatabasePool();
  try {
    const client = await database.connect();
    try {
      await client.query('BEGIN');
      const planResult = await client.query(
        'SELECT id, monthly_price_npr FROM billing_plans WHERE code = $1 AND active = true FOR SHARE',
        [planCode],
      );
      if (planResult.rowCount !== 1) {
        throw new Error(`The active "${planCode}" plan was not found. Run the auth migrations first.`);
      }

      const tenantId = randomUUID();
      const ownerId = randomUUID();
      await client.query(
        'INSERT INTO tenants (id, name, slug, business_type) VALUES ($1, $2, $3, $4)',
        [tenantId, tenantName, tenantSlug, businessType],
      );
      await client.query(
        `INSERT INTO users (id, tenant_id, email, display_name, password_hash, role)
         VALUES ($1, $2, $3, $4, $5, 'owner')`,
        [ownerId, tenantId, email, displayName, passwordHash],
      );
      await client.query(
        `INSERT INTO tenant_subscriptions (
           id, tenant_id, plan_id, status, trial_started_at, trial_ends_at, monthly_price_snapshot_npr, offer_months_remaining
         )
         VALUES ($1, $2, $3, 'trialing', now(), now() + interval '15 days', $4, 3)`,
        [randomUUID(), tenantId, planResult.rows[0].id, planResult.rows[0].monthly_price_npr],
      );
      await client.query('COMMIT');
      console.info(`Local test owner seeded. Sign in with workspace "${tenantSlug}" and email "${email}".`);
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back user seeding:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await database.end();
  }
}

void seedUser().catch((error: unknown) => {
  console.error('Local test user seeding failed:', error);
  process.exitCode = 1;
});
