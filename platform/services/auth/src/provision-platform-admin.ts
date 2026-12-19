import { input, password } from '@inquirer/prompts';
import * as argon2 from 'argon2';
import { randomUUID } from 'node:crypto';
import { createDatabasePool } from './database';

async function provisionPlatformAdmin(): Promise<void> {
  const database = createDatabasePool();
  try {
    const email = (await input({
      message: 'Platform administrator email',
      validate: (value) =>
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254 ||
        'Enter a valid email address.',
    })).trim().toLowerCase();
    const displayName = (await input({
      message: 'Platform administrator name',
      validate: (value) =>
        value.trim().length > 0 && value.trim().length <= 160 ||
        'Enter a name up to 160 characters.',
    })).trim();
    const adminPassword = await password({
      message: 'Administrator password (minimum 12 characters with upper, lower, number, and symbol)',
      mask: '*',
      validate: (value) =>
        value.length >= 12 &&
        value.length <= 256 &&
        /[a-z]/.test(value) &&
        /[A-Z]/.test(value) &&
        /\d/.test(value) &&
        /[^A-Za-z0-9]/.test(value) ||
        'Password does not meet the required complexity.',
    });

    const passwordHash = await argon2.hash(adminPassword, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    await database.query(
      `INSERT INTO platform_admins (id, email, display_name, password_hash)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), email, displayName, passwordHash],
    );
    console.info(`Platform administrator provisioned for ${email}.`);
  } finally {
    await database.end();
  }
}

void provisionPlatformAdmin().catch((error: unknown) => {
  console.error('Platform administrator provisioning failed:', error);
  process.exitCode = 1;
});
