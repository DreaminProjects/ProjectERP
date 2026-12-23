import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { DatabaseService } from './database.service';
import type { BusinessType, TenantRole } from './permissions';
import type { AuthenticatedUser } from './token.service';
import { TokenService } from './token.service';
import type { PoolClient } from 'pg';

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;
// No hard account lockout: repeated failures are handled by bounded
// exponential backoff + token buckets + Turnstile step-up in AuthDefence
// (docs/AUTH-DEFENCE.md). failed_login_attempts below is informational only.
const logger = new Logger('AuthService');

interface LoginRecord {
  id: string;
  tenant_id: string;
  tenant_status: string;
  business_type: BusinessType;
  tenant_name: string;
  email: string;
  display_name: string;
  password_hash: string;
  role: TenantRole;
  user_status: string;
  subscription_status: AuthenticatedUser['subscriptionStatus'];
  subscription_access_until: Date | null;
  feature_codes: string[];
  max_users: number;
  active_user_count: number;
}

interface SessionRecord {
  id: string;
  family_id: string;
  tenant_id: string;
  user_id: string;
  expires_at: Date;
  revoked_at: Date | null;
  user_status: string;
  tenant_status: string;
  business_type: BusinessType;
  tenant_name: string;
  email: string;
  display_name: string;
  role: TenantRole;
  subscription_status: AuthenticatedUser['subscriptionStatus'];
  subscription_access_until: Date | null;
  feature_codes: string[];
  max_users: number;
  active_user_count: number;
}

@Injectable()
export class AuthService {
  private readonly dummyPasswordHash = argon2.hash(randomBytes(32).toString('hex'), {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
  });

  constructor(
    private readonly database: DatabaseService,
    private readonly tokens: TokenService,
  ) {}

  async login(tenantSlug: string, email: string, password: string): Promise<{
    accessToken: string;
    tokenType: 'Bearer';
    expiresIn: number;
    user: AuthenticatedUser;
    refreshToken: string;
  }> {
    const normalizedEmail = email.trim().toLowerCase();
    const result = await this.database.pool.query<LoginRecord>(
      `SELECT u.id, u.tenant_id, t.status AS tenant_status, t.business_type, t.name AS tenant_name,
              u.email, u.display_name,
              u.password_hash, u.role, u.status AS user_status,
              COALESCE(
                CASE
                  WHEN s.status = 'trialing' AND s.trial_ends_at <= now() THEN 'expired'
                  WHEN s.status = 'active' AND (s.period_ends_at IS NULL OR s.period_ends_at <= now())
                    THEN 'expired'
                  ELSE s.status
                END,
                'unconfigured'
              ) AS subscription_status,
              CASE
                WHEN s.status = 'trialing' THEN s.trial_ends_at
                WHEN s.status = 'active' THEN s.period_ends_at
                ELSE NULL
              END AS subscription_access_until,
              COALESCE(features.feature_codes, ARRAY[]::text[]) AS feature_codes,
              COALESCE(p.max_users, 0) AS max_users,
              (SELECT count(*)::int FROM users active_user
               WHERE active_user.tenant_id = t.id AND active_user.status = 'active') AS active_user_count
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       LEFT JOIN tenant_subscriptions s ON s.tenant_id = t.id
       LEFT JOIN billing_plans p ON p.id = s.plan_id
       LEFT JOIN LATERAL (
         SELECT array_agg(pf.feature_code ORDER BY pf.feature_code) AS feature_codes
         FROM billing_plan_features pf
         WHERE pf.plan_id = s.plan_id AND pf.enabled
       ) features ON true
       WHERE t.slug = $1 AND u.email = $2`,
      [tenantSlug.trim().toLowerCase(), normalizedEmail],
    );
    const account = result.rows[0];
    // Enumeration resistance: unknown accounts verify against a dummy hash
    // so response body and timing match the wrong-password case.
    const passwordHash = account?.password_hash ?? (await this.dummyPasswordHash);
    const passwordIsValid = await argon2.verify(passwordHash, password);

    if (
      !account ||
      account.tenant_status !== 'active' ||
      account.user_status !== 'active' ||
      !passwordIsValid
    ) {
      if (
        account &&
        account.user_status === 'active' &&
        account.tenant_status === 'active' &&
        !passwordIsValid
      ) {
        await this.recordFailedLogin(account.id);
      }
      throw new UnauthorizedException('Invalid credentials');
    }

    await this.database.pool.query(
      'UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login_at = now() WHERE id = $1',
      [account.id],
    );
    await this.database.pool.query(
      `INSERT INTO security_events (tenant_id, user_id, event_type)
       VALUES ($1, $2, 'login_succeeded')`,
      [account.tenant_id, account.id],
    );

    const user = {
      id: account.id,
      tenantId: account.tenant_id,
      email: account.email,
      displayName: account.display_name,
      role: account.role,
      businessType: account.business_type,
      tenantName: account.tenant_name,
      ...subscriptionClaims(account),
    };
    const refreshToken = randomBytes(32).toString('base64url');
    await this.createSession(user, refreshToken);

    return {
      accessToken: await this.tokens.createAccessToken(user),
      tokenType: 'Bearer',
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user,
      refreshToken,
    };
  }

  async refresh(refreshToken: string): Promise<{
    accessToken: string;
    tokenType: 'Bearer';
    expiresIn: number;
    user: AuthenticatedUser;
    refreshToken: string;
  }> {
    const client = await this.database.pool.connect();
    const tokenHash = hashRefreshToken(refreshToken);
    let user: ReturnType<typeof toAuthenticatedUser> | undefined;
    let newRefreshToken: string | undefined;
    let denied = false;

    try {
      await client.query('BEGIN');
      const sessionResult = await client.query<SessionRecord>(
        `SELECT s.id, s.family_id, s.tenant_id, s.user_id, s.expires_at, s.revoked_at,
                u.status AS user_status, t.status AS tenant_status, t.business_type, t.name AS tenant_name,
                u.email, u.display_name, u.role,
                COALESCE(
                  CASE
                    WHEN subscription.status = 'trialing' AND subscription.trial_ends_at <= now()
                      THEN 'expired'
                    WHEN subscription.status = 'active' AND
                         (subscription.period_ends_at IS NULL OR subscription.period_ends_at <= now())
                      THEN 'expired'
                    ELSE subscription.status
                  END,
                  'unconfigured'
                ) AS subscription_status,
                CASE
                  WHEN subscription.status = 'trialing' THEN subscription.trial_ends_at
                  WHEN subscription.status = 'active' THEN subscription.period_ends_at
                  ELSE NULL
                END AS subscription_access_until,
                COALESCE(features.feature_codes, ARRAY[]::text[]) AS feature_codes,
                COALESCE(plan.max_users, 0) AS max_users,
                (SELECT count(*)::int FROM users active_user
                 WHERE active_user.tenant_id = t.id AND active_user.status = 'active') AS active_user_count
         FROM refresh_sessions s
         JOIN users u ON u.id = s.user_id AND u.tenant_id = s.tenant_id
         JOIN tenants t ON t.id = s.tenant_id
         LEFT JOIN tenant_subscriptions subscription ON subscription.tenant_id = t.id
         LEFT JOIN billing_plans plan ON plan.id = subscription.plan_id
         LEFT JOIN LATERAL (
           SELECT array_agg(pf.feature_code ORDER BY pf.feature_code) AS feature_codes
           FROM billing_plan_features pf
           WHERE pf.plan_id = subscription.plan_id AND pf.enabled
         ) features ON true
         WHERE s.token_hash = $1
         FOR UPDATE OF s`,
        [tokenHash],
      );
      const session = sessionResult.rows[0];

      if (!session) {
        denied = true;
      } else if (session.revoked_at) {
        await client.query(
          'UPDATE refresh_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE family_id = $1',
          [session.family_id],
        );
        await this.recordSecurityEvent(client, session.tenant_id, session.user_id, 'refresh_reuse_detected');
        denied = true;
      } else if (
        session.expires_at.getTime() <= Date.now() ||
        session.user_status !== 'active' ||
        session.tenant_status !== 'active'
      ) {
        await client.query('UPDATE refresh_sessions SET revoked_at = now() WHERE id = $1', [session.id]);
        denied = true;
      } else {
        user = toAuthenticatedUser(session);
        newRefreshToken = randomBytes(32).toString('base64url');
        const newSessionId = randomUUID();
        await client.query(
          `INSERT INTO refresh_sessions (id, tenant_id, user_id, family_id, token_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            newSessionId,
            session.tenant_id,
            session.user_id,
            session.family_id,
            hashRefreshToken(newRefreshToken),
            new Date(Date.now() + REFRESH_TOKEN_TTL_MILLISECONDS),
          ],
        );
        await client.query(
          'UPDATE refresh_sessions SET revoked_at = now(), replaced_by = $2 WHERE id = $1',
          [session.id, newSessionId],
        );
      }

      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        logger.error('Failed to roll back refresh-token rotation', String(rollbackError));
      });
      throw error;
    } finally {
      client.release();
    }

    if (denied || !user || !newRefreshToken) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    return {
      accessToken: await this.tokens.createAccessToken(user),
      tokenType: 'Bearer',
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      user,
      refreshToken: newRefreshToken,
    };
  }

  async logout(refreshToken: string): Promise<void> {
    const result = await this.database.pool.query<{ tenant_id: string; user_id: string }>(
      `UPDATE refresh_sessions
       SET revoked_at = COALESCE(revoked_at, now())
       WHERE token_hash = $1
       RETURNING tenant_id, user_id`,
      [hashRefreshToken(refreshToken)],
    );
    const session = result.rows[0];
    if (session) {
      await this.database.pool.query(
        `INSERT INTO security_events (tenant_id, user_id, event_type)
         VALUES ($1, $2, 'logout')`,
        [session.tenant_id, session.user_id],
      );
    }
  }

  private async createSession(
    user: { id: string; tenantId: string },
    refreshToken: string,
  ): Promise<void> {
    await this.database.pool.query(
      `INSERT INTO refresh_sessions (id, tenant_id, user_id, family_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        randomUUID(),
        user.tenantId,
        user.id,
        randomUUID(),
        hashRefreshToken(refreshToken),
        new Date(Date.now() + REFRESH_TOKEN_TTL_MILLISECONDS),
      ],
    );
  }

  private async recordFailedLogin(userId: string): Promise<void> {
    // Informational counter only (column is capped at 5 by its CHECK);
    // throttling/backoff state lives in auth_defence_buckets.
    const result = await this.database.pool.query<{ tenant_id: string }>(
      `UPDATE users
       SET failed_login_attempts = LEAST(failed_login_attempts + 1, 5)
       WHERE id = $1
       RETURNING tenant_id`,
      [userId],
    );
    const user = result.rows[0];
    if (user) {
      await this.database.pool.query(
        `INSERT INTO security_events (tenant_id, user_id, event_type)
         VALUES ($1, $2, 'login_failed')`,
        [user.tenant_id, userId],
      );
    }
  }

  private async recordSecurityEvent(
    client: PoolClient,
    tenantId: string,
    userId: string,
    eventType: 'refresh_reuse_detected',
  ): Promise<void> {
    await client.query(
      'INSERT INTO security_events (tenant_id, user_id, event_type) VALUES ($1, $2, $3)',
      [tenantId, userId, eventType],
    );
  }
}

function hashRefreshToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

function subscriptionClaims(user: {
  subscription_status: AuthenticatedUser['subscriptionStatus'];
  subscription_access_until: Date | null;
  feature_codes: string[];
  max_users: number;
  active_user_count: number;
}): Pick<AuthenticatedUser, 'subscriptionStatus' | 'billingAccessUntil' | 'entitlements' | 'maxUsers' | 'activeUserCount'> {
  return {
    subscriptionStatus: user.subscription_status,
    billingAccessUntil: user.subscription_access_until
      ? Math.floor(user.subscription_access_until.getTime() / 1000)
      : null,
    entitlements: user.feature_codes,
    maxUsers: user.max_users,
    activeUserCount: user.active_user_count,
  };
}

function toAuthenticatedUser(user: {
  user_id: string;
  tenant_id: string;
  email: string;
  display_name: string;
  role: TenantRole;
  business_type: BusinessType;
  tenant_name: string;
  subscription_status: AuthenticatedUser['subscriptionStatus'];
  subscription_access_until: Date | null;
  feature_codes: string[];
  max_users: number;
  active_user_count: number;
}): AuthenticatedUser {
  return {
    id: user.user_id,
    tenantId: user.tenant_id,
    email: user.email,
    displayName: user.display_name,
    role: user.role,
    businessType: user.business_type,
    tenantName: user.tenant_name,
    ...subscriptionClaims(user),
  };
}
