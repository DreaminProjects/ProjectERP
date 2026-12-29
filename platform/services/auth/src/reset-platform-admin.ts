import { input, password } from '@inquirer/prompts';
import * as argon2 from 'argon2';
import { createDatabasePool } from './database';

// Local recovery when the platform-admin password is forgotten and email
// reset is not configured. Run from your own computer against Neon; the
// new password is typed at a masked prompt and never leaves this machine
// except as an argon2 hash. See docs/DEPLOY.md "Reset the platform-admin
// password".
async function resetPlatformAdmin(): Promise<void> {
  const database = createDatabasePool();
  try {
    const email = (await input({
      message: 'Platform administrator email',
      validate: (value) =>
        (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254) ||
        'Enter a valid email address.',
    })).trim().toLowerCase();
    const newPassword = await password({
      message: 'New administrator password (minimum 12 characters with upper, lower, number, and symbol)',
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
    const passwordHash = await argon2.hash(newPassword, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    const updated = await database.query<{ id: string }>(
      `UPDATE platform_admins SET password_hash = $2
       WHERE email = $1 AND status = 'active' RETURNING id`,
      [email, passwordHash],
    );
    if (!updated.rows[0]) {
      throw new Error(`No active platform administrator found for ${email}. Check the email and try again.`);
    }
    // Revoke every existing admin session so the old password's sessions die.
    await database.query(
      `UPDATE platform_admin_sessions SET revoked_at = COALESCE(revoked_at, now())
       WHERE admin_id = $1`,
      [updated.rows[0].id],
    );
    console.info(`Platform administrator password reset for ${email}. Sign in at /admin with the new password.`);
  } finally {
    await database.end();
  }
}

void resetPlatformAdmin().catch((error: unknown) => {
  console.error('Platform administrator password reset failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
