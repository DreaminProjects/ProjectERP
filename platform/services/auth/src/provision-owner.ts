import { input, password, select } from '@inquirer/prompts';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { createDatabasePool } from './database';
import type { BusinessType } from './permissions';

async function provisionOwner(): Promise<void> {
  const database = createDatabasePool();
  try {
    const tenantName = (await input({
      message: 'Business name',
      validate: (value) => value.trim().length >= 2 || 'Enter at least 2 characters.',
    })).trim();
    const tenantSlug = (await input({
      message: 'Business URL slug',
      validate: (value) =>
        /^[a-z0-9](?:[a-z0-9-]{1,61}[a-z0-9])$/.test(value) || 'Use 3-63 lowercase letters, numbers, or hyphens.',
    })).toLowerCase();
    const businessType = await select<BusinessType>({
      message: 'Choose the business dashboard to start with',
      choices: [
        { name: 'Furniture', value: 'furniture' },
        { name: 'Tiles & Marble', value: 'tiles_marble' },
        { name: 'Hardware', value: 'hardware' },
      ],
    });
    const email = (await input({
      message: 'Owner email',
      validate: (value) =>
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254 || 'Enter a valid email address.',
    })).trim().toLowerCase();
    const displayName = (await input({
      message: 'Owner name',
      validate: (value) => value.trim().length > 0 && value.trim().length <= 160 || 'Enter a name up to 160 characters.',
    })).trim();
    const ownerPassword = await password({
      message: 'Owner password (minimum 12 characters with upper, lower, number, and symbol)',
      mask: '*',
      validate: (value) =>
        value.length >= 12 &&
        value.length <= 256 &&
        /[a-z]/.test(value) &&
        /[A-Z]/.test(value) &&
        /\d/.test(value) &&
        /[^A-Za-z0-9]/.test(value) || 'Password does not meet the required complexity.',
    });

    const client = await database.connect();
    try {
      await client.query('BEGIN');
      const tenantId = randomUUID();
      const userId = randomUUID();
      const passwordHash = await argon2.hash(ownerPassword, {
        type: argon2.argon2id,
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1,
      });
      await client.query(
        'INSERT INTO tenants (id, name, slug, business_type) VALUES ($1, $2, $3, $4)',
        [tenantId, tenantName, tenantSlug, businessType],
      );
      await client.query(
        `INSERT INTO users (id, tenant_id, email, display_name, password_hash, role)
         VALUES ($1, $2, $3, $4, $5, 'owner')`,
        [userId, tenantId, email, displayName, passwordHash],
      );
      await client.query('COMMIT');
      console.info(`Owner account provisioned for ${email} in tenant "${tenantSlug}" (${businessType}).`);
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back owner provisioning:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  } finally {
    await database.end();
  }
}

void provisionOwner().catch((error: unknown) => {
  console.error('Owner provisioning failed:', error);
  process.exitCode = 1;
});
