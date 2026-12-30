import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import * as argon2 from 'argon2';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import {
  calculateDiscount,
  calculateNewYearOffer,
  compareDecimalAmounts,
  isBillingFeature,
  isDecimalAmount,
  matchesReceiptType,
  type DiscountType,
} from './billing';
import { DatabaseService } from './database.service';
import { EmailService, type EmailDelivery } from './email';
import { TokenService } from './token.service';

const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
const REFRESH_TOKEN_TTL_MILLISECONDS = 7 * 24 * 60 * 60 * 1000;
const TRIAL_LENGTH_DAYS = 15;
const RECEIPT_MAX_BYTES = 5 * 1024 * 1024;
const dummyPasswordHash = argon2.hash(randomBytes(32).toString('base64url'), {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
});

export interface TrialRequestInput {
  companyName: string;
  companyDomain?: string;
  businessType: 'furniture' | 'tiles_marble' | 'hardware';
  location: string;
  expectedMonthlySalesNpr?: string;
  ownerEmail: string;
  ownerName: string;
  planCode: string;
}

export interface ReceiptInput {
  transactionReference: string;
  discountCode?: string;
  receiptContentType: 'image/jpeg' | 'image/png' | 'application/pdf';
  receiptFileName: string;
  receiptBase64: string;
}

interface TenantActor {
  userId: string;
  tenantId: string;
  role: string;
}

@Injectable()
export class BillingService {
  constructor(
    private readonly database: DatabaseService,
    private readonly tokens: TokenService,
    private readonly email: EmailService,
  ) {}

  async listPlans(): Promise<unknown[]> {
    const result = await this.database.pool.query<{
      code: string;
      name: string;
      monthly_price_npr: string;
      max_users: number;
      features: unknown;
    }>(
      `SELECT p.code, p.name, p.monthly_price_npr, p.max_users,
              COALESCE(
                jsonb_agg(jsonb_build_object('code', f.code, 'name', f.name, 'category', f.category)
                  ORDER BY f.category, f.name) FILTER (WHERE pf.enabled),
                '[]'::jsonb
              ) AS features
       FROM billing_plans p
       LEFT JOIN billing_plan_features pf ON pf.plan_id = p.id
       LEFT JOIN billing_features f ON f.code = pf.feature_code
       WHERE p.active
       GROUP BY p.id
       ORDER BY p.monthly_price_npr`,
    );
    return result.rows;
  }

  async submitTrialRequest(input: TrialRequestInput): Promise<{ id: string; status: 'pending' }> {
    const plan = await this.database.pool.query<{ id: string }>(
      'SELECT id FROM billing_plans WHERE code = $1 AND active',
      [input.planCode],
    );
    if (!plan.rows[0]) {
      throw new BadRequestException('Select an available plan.');
    }

    const id = randomUUID();
    await this.database.pool.query(
      `INSERT INTO trial_requests (
         id, company_name, company_domain, business_type, location,
         expected_monthly_sales_npr, owner_email, owner_name, selected_plan_id
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        id,
        input.companyName.trim(),
        normalizeDomain(input.companyDomain),
        input.businessType,
        input.location.trim(),
        input.expectedMonthlySalesNpr ?? null,
        input.ownerEmail.trim().toLowerCase(),
        input.ownerName.trim(),
        plan.rows[0].id,
      ],
    );

    return { id, status: 'pending' };
  }

  async loginPlatformAdmin(email: string, password: string): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    admin: { id: string; email: string; displayName: string };
  }> {
    const result = await this.database.pool.query<{
      id: string;
      email: string;
      display_name: string;
      password_hash: string;
      status: string;
    }>(
      `SELECT id, email, display_name, password_hash, status
       FROM platform_admins
       WHERE email = $1`,
      [email.trim().toLowerCase()],
    );
    const admin = result.rows[0];
    const valid = await argon2.verify(admin?.password_hash ?? await dummyPasswordHash, password);
    if (!admin || admin.status !== 'active' || !valid) {
      throw new UnauthorizedException('Invalid administrator credentials.');
    }

    const refreshToken = randomBytes(32).toString('base64url');
    await this.database.pool.query(
      `INSERT INTO platform_admin_sessions (id, admin_id, family_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4, $5)`,
      [
        randomUUID(),
        admin.id,
        randomUUID(),
        hashToken(refreshToken),
        new Date(Date.now() + REFRESH_TOKEN_TTL_MILLISECONDS),
      ],
    );
    await this.database.pool.query(
      'UPDATE platform_admins SET last_login_at = now() WHERE id = $1',
      [admin.id],
    );

    return {
      accessToken: await this.tokens.createPlatformAdminAccessToken(admin.id),
      refreshToken,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      admin: { id: admin.id, email: admin.email, displayName: admin.display_name },
    };
  }


  // Generic response always: never reveal whether the email is an admin.
  async requestAdminPasswordReset(email: string): Promise<void> {
    if (!this.email.status().configured) return;
    const result = await this.database.pool.query<{ id: string; email: string; display_name: string }>(
      `SELECT id, email, display_name FROM platform_admins WHERE email = $1 AND status = 'active'`,
      [email.trim().toLowerCase()],
    );
    const admin = result.rows[0];
    if (!admin) return;
    const token = randomBytes(32).toString('base64url');
    await this.database.pool.query(
      `INSERT INTO platform_admin_password_resets (id, admin_id, token_hash, expires_at)
       VALUES ($1, $2, $3, $4)`,
      [randomUUID(), admin.id, hashToken(token), new Date(Date.now() + 60 * 60 * 1000)],
    );
    await this.sendEmail({
      to: admin.email,
      subject: 'Reset your Softvisory platform administrator password',
      heading: 'Reset your administrator password',
      paragraphs: [`Namaste ${admin.display_name},`, 'Use this secure link within 1 hour to set a new platform administrator password.', 'If you did not request this, ignore this email. Your password will not change.'],
      actionLabel: 'Set a new password',
      actionUrl: `${this.email.appUrl()}/admin?reset=${token}`,
    });
  }

  emailStatus() { return this.email.status(); }

  async sendAdminEmailTest(adminId: string): Promise<EmailDelivery & { to: string }> {
    const result = await this.database.pool.query<{ email: string; display_name: string }>(
      'SELECT email, display_name FROM platform_admins WHERE id = $1 AND status = $2', [adminId, 'active']);
    const admin = result.rows[0];
    if (!admin) throw new NotFoundException('Platform administrator not found.');
    const delivery = await this.sendEmail({
      to: admin.email,
      subject: 'Softvisory email is working',
      heading: 'Email delivery test successful',
      paragraphs: [`Namaste ${admin.display_name},`, 'Resend email delivery is configured for Softvisory. Trial approvals, password resets, welcome messages and payment confirmations can now be emailed.'],
      actionLabel: 'Open platform admin',
      actionUrl: `${this.email.appUrl()}/admin`,
    });
    return { ...delivery, to: admin.email };
  }

  // Owner/user reset is workspace-scoped and always generic to the caller.
  async requestOwnerPasswordReset(tenantSlug: string, email: string): Promise<void> {
    if (!this.email.status().configured) return;
    const result = await this.database.pool.query<{ id: string; tenant_id: string; email: string; display_name: string; company_name: string }>(
      `SELECT u.id, u.tenant_id, u.email, u.display_name, t.name AS company_name
       FROM users u JOIN tenants t ON t.id = u.tenant_id
       WHERE t.slug = $1 AND u.email = $2 AND u.status = 'active' AND u.email_verified_at IS NOT NULL`,
      [tenantSlug.trim().toLowerCase(), email.trim().toLowerCase()],
    );
    const user = result.rows[0];
    if (!user) return;
    const token = randomBytes(32).toString('base64url');
    await this.database.pool.query(
      `INSERT INTO user_password_resets (id, tenant_id, user_id, token_hash, expires_at) VALUES ($1,$2,$3,$4,$5)`,
      [randomUUID(), user.tenant_id, user.id, hashToken(token), new Date(Date.now() + 60 * 60 * 1000)],
    );
    await this.sendEmail({
      to: user.email,
      subject: `Reset your ${user.company_name} password`,
      heading: 'Reset your workspace password',
      paragraphs: [`Namaste ${user.display_name},`, `Use this secure link within 1 hour to set a new password for ${user.company_name}.`, 'If you did not request this, ignore this email. Your password will not change.'],
      actionLabel: 'Set a new password',
      actionUrl: `${this.email.appUrl()}/login?reset=${token}`,
    });
  }

  async resetOwnerPassword(token: string, newPassword: string): Promise<void> {
    if (!isStrongPassword(newPassword)) throw new BadRequestException('Use at least 12 characters with upper, lower, number, and symbol.');
    const passwordHash = await argon2.hash(newPassword, { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 });
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query<{ id: string; tenant_id: string; user_id: string }>(
        `SELECT id, tenant_id, user_id FROM user_password_resets
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() FOR UPDATE`, [hashToken(token)]);
      const reset = found.rows[0];
      if (!reset) throw new BadRequestException('This reset link is invalid or has expired. Request a new one.');
      await client.query('UPDATE user_password_resets SET used_at = now() WHERE id = $1', [reset.id]);
      await client.query('UPDATE users SET password_hash = $3, failed_login_attempts = 0, locked_until = NULL WHERE tenant_id = $1 AND id = $2', [reset.tenant_id, reset.user_id, passwordHash]);
      await client.query('UPDATE refresh_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE tenant_id = $1 AND user_id = $2', [reset.tenant_id, reset.user_id]);
      await client.query('COMMIT');
    } catch (error) { await client.query('ROLLBACK'); throw error; } finally { client.release(); }
  }

  async resetAdminPassword(token: string, newPassword: string): Promise<void> {
    const passwordHash = await argon2.hash(newPassword, {
      type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1,
    });
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const found = await client.query<{ id: string; admin_id: string }>(
        `SELECT id, admin_id FROM platform_admin_password_resets
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() FOR UPDATE`,
        [hashToken(token)],
      );
      const reset = found.rows[0];
      if (!reset) throw new BadRequestException('This reset link is invalid or has expired. Request a new one.');
      await client.query('UPDATE platform_admin_password_resets SET used_at = now() WHERE id = $1', [reset.id]);
      await client.query('UPDATE platform_admins SET password_hash = $2 WHERE id = $1', [reset.admin_id, passwordHash]);
      await client.query(
        `UPDATE platform_admin_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE admin_id = $1`,
        [reset.admin_id],
      );
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async refreshPlatformAdmin(refreshToken: string): Promise<{
    accessToken: string;
    refreshToken: string;
    expiresIn: number;
    admin: { id: string; email: string; displayName: string };
  }> {
    const client = await this.database.pool.connect();
    let admin: { id: string; email: string; display_name: string } | undefined;
    let replacement: string | undefined;
    let denied = false;
    try {
      await client.query('BEGIN');
      const result = await client.query<{
        id: string;
        family_id: string;
        admin_id: string;
        expires_at: Date;
        revoked_at: Date | null;
        status: string;
        email: string;
        display_name: string;
      }>(
        `SELECT s.id, s.family_id, s.admin_id, s.expires_at, s.revoked_at,
                a.status, a.email, a.display_name
         FROM platform_admin_sessions s
         JOIN platform_admins a ON a.id = s.admin_id
         WHERE s.token_hash = $1
         FOR UPDATE OF s`,
        [hashToken(refreshToken)],
      );
      const session = result.rows[0];
      if (!session) {
        denied = true;
      } else if (session.revoked_at) {
        await client.query(
          `UPDATE platform_admin_sessions
           SET revoked_at = COALESCE(revoked_at, now())
           WHERE family_id = $1`,
          [session.family_id],
        );
        denied = true;
      } else if (session.expires_at.getTime() <= Date.now() || session.status !== 'active') {
        await client.query('UPDATE platform_admin_sessions SET revoked_at = now() WHERE id = $1', [session.id]);
        denied = true;
      } else {
        admin = { id: session.admin_id, email: session.email, display_name: session.display_name };
        replacement = randomBytes(32).toString('base64url');
        const replacementId = randomUUID();
        await client.query(
          `INSERT INTO platform_admin_sessions (id, admin_id, family_id, token_hash, expires_at)
           VALUES ($1, $2, $3, $4, $5)`,
          [
            replacementId,
            session.admin_id,
            session.family_id,
            hashToken(replacement),
            new Date(Date.now() + REFRESH_TOKEN_TTL_MILLISECONDS),
          ],
        );
        await client.query(
          `UPDATE platform_admin_sessions
           SET revoked_at = now(), replaced_by = $2
           WHERE id = $1`,
          [session.id, replacementId],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back administrator refresh rotation:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }

    if (denied || !admin || !replacement) {
      throw new UnauthorizedException('Invalid administrator refresh token.');
    }
    return {
      accessToken: await this.tokens.createPlatformAdminAccessToken(admin.id),
      refreshToken: replacement,
      expiresIn: ACCESS_TOKEN_TTL_SECONDS,
      admin: { id: admin.id, email: admin.email, displayName: admin.display_name },
    };
  }

  async logoutPlatformAdmin(refreshToken: string): Promise<void> {
    await this.database.pool.query(
      'UPDATE platform_admin_sessions SET revoked_at = COALESCE(revoked_at, now()) WHERE token_hash = $1',
      [hashToken(refreshToken)],
    );
  }

  async requirePlatformAdmin(authorization: string | undefined): Promise<string> {
    const token = readBearerToken(authorization);
    let payload: Record<string, unknown>;
    try {
      payload = await this.tokens.verifyAccessToken(token);
    } catch {
      throw new UnauthorizedException('Administrator sign-in is required.');
    }
    if (
      payload.role !== 'platform_admin' ||
      payload.tokenType !== 'platform_admin' ||
      typeof payload.sub !== 'string'
    ) {
      throw new UnauthorizedException('Administrator sign-in is required.');
    }
    const result = await this.database.pool.query(
      `SELECT 1 FROM platform_admins
       WHERE id = $1 AND status = 'active'`,
      [payload.sub],
    );
    if (!result.rows[0]) {
      throw new UnauthorizedException('Administrator account is unavailable.');
    }
    return payload.sub;
  }

  async requireTenantOwner(authorization: string | undefined): Promise<TenantActor> {
    const token = readBearerToken(authorization);
    let payload: Record<string, unknown>;
    try {
      payload = await this.tokens.verifyAccessToken(token);
    } catch {
      throw new UnauthorizedException('Sign-in is required.');
    }
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.tid !== 'string' ||
      payload.role !== 'owner'
    ) {
      throw new UnauthorizedException('An owner sign-in is required.');
    }
    const result = await this.database.pool.query<{ id: string }>(
      `SELECT u.id
       FROM users u
       JOIN tenants t ON t.id = u.tenant_id
       WHERE u.id = $1 AND u.tenant_id = $2
         AND u.role = 'owner' AND u.status = 'active' AND t.status = 'active'`,
      [payload.sub, payload.tid],
    );
    if (!result.rows[0]) {
      throw new UnauthorizedException('Owner account is unavailable.');
    }
    return { userId: payload.sub, tenantId: payload.tid, role: 'owner' };
  }

  async getAdminDashboard(): Promise<{
    totalClients: number;
    pendingTrials: number;
    activeTrials: number;
    expiredTrials: number;
    activeSubscriptions: number;
    pendingPayments: number;
  }> {
    const result = await this.database.pool.query<{
      total_clients: string;
      pending_trials: string;
      active_trials: string;
      expired_trials: string;
      active_subscriptions: string;
      pending_payments: string;
    }>(
      `SELECT
         (SELECT count(*) FROM tenants) AS total_clients,
         (SELECT count(*) FROM trial_requests WHERE status = 'pending') AS pending_trials,
         (SELECT count(*) FROM tenant_subscriptions
          WHERE status = 'trialing' AND trial_ends_at > now()) AS active_trials,
         (SELECT count(*) FROM tenant_subscriptions
          WHERE status = 'expired' OR (status = 'trialing' AND trial_ends_at <= now())) AS expired_trials,
         (SELECT count(*) FROM tenant_subscriptions
          WHERE status = 'active' AND period_ends_at > now()) AS active_subscriptions,
         (SELECT count(*) FROM subscription_payments WHERE status = 'pending') AS pending_payments`,
    );
    const row = result.rows[0];
    return {
      totalClients: Number(row.total_clients),
      pendingTrials: Number(row.pending_trials),
      activeTrials: Number(row.active_trials),
      expiredTrials: Number(row.expired_trials),
      activeSubscriptions: Number(row.active_subscriptions),
      pendingPayments: Number(row.pending_payments),
    };
  }

  async listAdminPlans(): Promise<unknown[]> {
    const result = await this.database.pool.query(
      `SELECT p.code, p.name, p.monthly_price_npr, p.max_users, p.active,
              COALESCE(
                jsonb_agg(jsonb_build_object(
                  'code', f.code, 'name', f.name, 'description', f.description,
                  'category', f.category, 'enabled', COALESCE(pf.enabled, false)
                ) ORDER BY f.category, f.name),
                '[]'::jsonb
              ) AS features
       FROM billing_plans p
       CROSS JOIN billing_features f
       LEFT JOIN billing_plan_features pf
         ON pf.plan_id = p.id AND pf.feature_code = f.code
       GROUP BY p.id
       ORDER BY p.monthly_price_npr`,
    );
    return result.rows;
  }

  async updatePlan(
    code: string,
    input: { monthlyPriceNpr: string; maxUsers: number; enabledFeatures: string[] },
    adminId: string,
  ): Promise<void> {
    if (!isDecimalAmount(input.monthlyPriceNpr) || !Number.isInteger(input.maxUsers) || input.maxUsers < 1) {
      throw new BadRequestException('Enter a valid monthly price and user limit.');
    }
    if (
      new Set(input.enabledFeatures).size !== input.enabledFeatures.length ||
      !input.enabledFeatures.every(isBillingFeature)
    ) {
      throw new BadRequestException('The feature selection contains an unsupported feature.');
    }
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{ id: string }>(
        'UPDATE billing_plans SET monthly_price_npr = $2, max_users = $3, updated_at = now() WHERE code = $1 RETURNING id',
        [code, input.monthlyPriceNpr, input.maxUsers],
      );
      const planId = result.rows[0]?.id;
      if (!planId) {
        throw new NotFoundException('Plan not found.');
      }
      await client.query(
        `UPDATE billing_plan_features SET enabled = false WHERE plan_id = $1`,
        [planId],
      );
      if (input.enabledFeatures.length > 0) {
        await client.query(
          `UPDATE billing_plan_features SET enabled = true
           WHERE plan_id = $1 AND feature_code = ANY($2::text[])`,
          [planId, input.enabledFeatures],
        );
      }
      await writeAudit(client, adminId, 'plan_updated', 'billing_plan', planId, {
        monthlyPriceNpr: input.monthlyPriceNpr,
        maxUsers: input.maxUsers,
        enabledFeatures: input.enabledFeatures,
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back plan update:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  async listTrialRequests(): Promise<unknown[]> {
    const result = await this.database.pool.query(
      `SELECT r.id, r.company_name, r.company_domain, r.business_type, r.location,
              r.expected_monthly_sales_npr, r.owner_email, r.owner_name, r.status,
              r.submitted_at, p.code AS plan_code, p.name AS plan_name,
              p.monthly_price_npr
       FROM trial_requests r
       JOIN billing_plans p ON p.id = r.selected_plan_id
       ORDER BY (r.status = 'pending') DESC, r.submitted_at DESC`,
    );
    return result.rows;
  }

  async decideTrialRequest(
    requestId: string,
    decision: 'approve' | 'reject',
    reason: string | undefined,
    adminId: string,
  ): Promise<{ status: string; activationPath?: string; tenantSlug?: string; deliveryStatus?: string }> {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{
        id: string;
        company_name: string;
        business_type: 'furniture' | 'tiles_marble' | 'hardware';
        owner_email: string;
        owner_name: string;
        selected_plan_id: string;
        plan_code: string;
        monthly_price_npr: string;
      }>(
        `SELECT r.id, r.company_name, r.business_type, r.owner_email, r.owner_name,
                r.selected_plan_id, p.code AS plan_code, p.monthly_price_npr
         FROM trial_requests r
         JOIN billing_plans p ON p.id = r.selected_plan_id
         WHERE r.id = $1 AND r.status = 'pending'
         FOR UPDATE OF r`,
        [requestId],
      );
      const trialRequest = result.rows[0];
      if (!trialRequest) {
        throw new NotFoundException('Pending trial request not found.');
      }

      if (decision === 'reject') {
        const rejectionReason = reason?.trim() ?? '';
        if (rejectionReason.length < 2 || rejectionReason.length > 500) {
          throw new BadRequestException('Provide a rejection reason between 2 and 500 characters.');
        }
        await client.query(
          `UPDATE trial_requests
           SET status = 'rejected', decided_at = now(), decided_by = $2, rejection_reason = $3
           WHERE id = $1`,
          [requestId, adminId, rejectionReason],
        );
        await writeAudit(client, adminId, 'trial_rejected', 'trial_request', requestId, {
          reason: rejectionReason,
        });
        await client.query('COMMIT');
        const delivery = await this.sendEmail({
          to: trialRequest.owner_email,
          subject: `Update on your Softvisory trial request for ${trialRequest.company_name}`,
          heading: 'Trial request update',
          paragraphs: [`Namaste ${trialRequest.owner_name},`, `Thank you for requesting a Softvisory trial for ${trialRequest.company_name}. We cannot approve this request at this time.`, `Reason: ${rejectionReason}`, 'You may reply to this email or submit a new request with updated details.'],
          actionLabel: 'Visit Softvisory', actionUrl: this.email.appUrl(),
        });
        return { status: 'rejected', deliveryStatus: delivery.status };
      }

      const tenantId = randomUUID();
      const userId = randomUUID();
      const subscriptionId = randomUUID();
      const inviteId = randomUUID();
      const inviteToken = randomBytes(32).toString('base64url');
      const slug = await createUniqueTenantSlug(client, trialRequest.company_name);
      const unusablePasswordHash = await argon2.hash(randomBytes(48).toString('base64url'), {
        type: argon2.argon2id,
        memoryCost: 19456,
        timeCost: 2,
        parallelism: 1,
      });

      await client.query(
        `INSERT INTO tenants (id, name, slug, business_type)
         VALUES ($1, $2, $3, $4)`,
        [tenantId, trialRequest.company_name, slug, trialRequest.business_type],
      );
      await client.query(
        `INSERT INTO users (id, tenant_id, email, display_name, password_hash, role)
         VALUES ($1, $2, $3, $4, $5, 'owner')`,
        [userId, tenantId, trialRequest.owner_email.trim().toLowerCase(), trialRequest.owner_name, unusablePasswordHash],
      );
      const settingsRow = await client.query<{ trial_days: number; activation_expiry_hours: number }>(
        'SELECT trial_days, activation_expiry_hours FROM platform_settings WHERE id = 1',
      ).catch(() => ({ rows: [] as { trial_days: number; activation_expiry_hours: number }[] }));
      const trialDays = settingsRow.rows[0]?.trial_days ?? TRIAL_LENGTH_DAYS;
      const expiryHours = settingsRow.rows[0]?.activation_expiry_hours ?? 48;
      await client.query(
        `INSERT INTO tenant_subscriptions (
           id, tenant_id, plan_id, status, trial_started_at, trial_ends_at, monthly_price_snapshot_npr, offer_months_remaining
         )
         VALUES ($1, $2, $3, 'trialing', now(), now() + ($4 * interval '1 day'), $5, 3)`,
        [
          subscriptionId,
          tenantId,
          trialRequest.selected_plan_id,
          trialDays,
          trialRequest.monthly_price_npr,
        ],
      );
      await client.query(
        `INSERT INTO owner_invites (id, tenant_id, user_id, token_hash, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + ($6 * interval '1 hour'))`,
        [inviteId, tenantId, userId, hashToken(inviteToken), adminId, expiryHours],
      );
      await client.query(
        `UPDATE trial_requests
         SET status = 'approved', decided_at = now(), decided_by = $2
         WHERE id = $1`,
        [requestId, adminId],
      );
      await writeAudit(client, adminId, 'trial_approved', 'trial_request', requestId, {
        tenantId,
        tenantSlug: slug,
        planCode: trialRequest.plan_code,
        trialLengthDays: trialDays,
      });
      await client.query('COMMIT');
      const activationPath = `/activate#token=${encodeURIComponent(inviteToken)}`;
      const delivery = await this.sendEmail({
        to: trialRequest.owner_email,
        subject: `Your Softvisory trial for ${trialRequest.company_name} is approved`,
        heading: `Your ${trialDays}-day free trial is approved`,
        paragraphs: [`Namaste ${trialRequest.owner_name},`, `${trialRequest.company_name} is approved for a ${trialDays}-day Softvisory free trial on the ${trialRequest.plan_code} plan.`, `Your workspace name is ${slug}. Activate your owner account within ${expiryHours} hours and set your password using the secure link below.`],
        actionLabel: 'Activate your workspace', actionUrl: `${this.email.appUrl()}${activationPath}`,
      });
      return { status: 'approved', activationPath, tenantSlug: slug, deliveryStatus: delivery.status };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back trial decision:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  async activateOwner(token: string, password: string): Promise<string> {
    if (!isStrongPassword(password)) {
      throw new BadRequestException('Password does not meet the required complexity.');
    }
    const tokenHash = hashToken(token);
    const passwordHash = await argon2.hash(password, {
      type: argon2.argon2id,
      memoryCost: 19456,
      timeCost: 2,
      parallelism: 1,
    });
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const lookup = await client.query<{
        id: string;
        user_id: string;
        tenant_id: string;
      }>(
        'SELECT id, user_id, tenant_id FROM owner_invites WHERE token_hash = $1',
        [tokenHash],
      );
      const inviteLookup = lookup.rows[0];
      if (!inviteLookup) {
        throw new BadRequestException('This activation link is invalid or expired.');
      }
      const ownerResult = await client.query<{
        email_verified_at: Date | null;
        tenant_slug: string;
        email: string;
        display_name: string;
        company_name: string;
      }>(
        `SELECT u.email_verified_at, u.email, u.display_name, t.slug AS tenant_slug, t.name AS company_name
         FROM users u
         JOIN tenants t ON t.id = u.tenant_id
         WHERE u.id = $1 AND u.tenant_id = $2 AND u.role = 'owner' AND u.status = 'active'
         FOR UPDATE OF u`,
        [inviteLookup.user_id, inviteLookup.tenant_id],
      );
      const owner = ownerResult.rows[0];
      if (!owner || owner.email_verified_at) {
        throw new BadRequestException('This activation link is invalid or expired.');
      }
      const inviteResult = await client.query<{ id: string }>(
        `SELECT id FROM owner_invites
         WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL AND expires_at > now()
         FOR UPDATE`,
        [inviteLookup.id],
      );
      const invite = inviteResult.rows[0];
      if (!invite) {
        throw new BadRequestException('This activation link is invalid or expired.');
      }
      const updatedOwner = await client.query(
        `UPDATE users SET password_hash = $2, email_verified_at = now()
         WHERE id = $1 AND tenant_id = $3 AND email_verified_at IS NULL`,
        [inviteLookup.user_id, passwordHash, inviteLookup.tenant_id],
      );
      if (updatedOwner.rowCount !== 1) {
        throw new NotFoundException('Owner account is unavailable.');
      }
      await client.query('UPDATE owner_invites SET used_at = now() WHERE id = $1', [invite.id]);
      await client.query('COMMIT');
      await this.sendEmail({
        to: owner.email,
        subject: `Welcome to Softvisory, ${owner.company_name}`,
        heading: 'Welcome to Softvisory',
        paragraphs: [`Namaste ${owner.display_name},`, `${owner.company_name} is activated. Your workspace name is ${owner.tenant_slug}.`, 'Sign in to add products, record sales and purchases, track udharo, and use the Nepali/English assistant.'],
        actionLabel: 'Sign in to your workspace', actionUrl: `${this.email.appUrl()}/login`,
      });
      return owner.tenant_slug;
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back owner activation:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  async issueOwnerInvite(
    tenantId: string,
    adminId: string,
  ): Promise<{ activationPath: string; tenantSlug: string; deliveryStatus: string }> {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{ user_id: string; tenant_slug: string; email: string; display_name: string; company_name: string }>(
        `SELECT u.id AS user_id, u.email, u.display_name, t.slug AS tenant_slug, t.name AS company_name
         FROM users u
         JOIN tenants t ON t.id = u.tenant_id
         WHERE t.id = $1 AND u.role = 'owner' AND u.status = 'active'
           AND u.email_verified_at IS NULL
         FOR UPDATE OF u`,
        [tenantId],
      );
      const owner = result.rows[0];
      if (!owner) {
        throw new NotFoundException('An unactivated owner account was not found for this workspace.');
      }
      await client.query(
        `UPDATE owner_invites
         SET revoked_at = now()
         WHERE user_id = $1 AND used_at IS NULL AND revoked_at IS NULL`,
        [owner.user_id],
      );
      const inviteToken = randomBytes(32).toString('base64url');
      const settingsRow = await client.query<{ activation_expiry_hours: number }>(
        'SELECT activation_expiry_hours FROM platform_settings WHERE id = 1',
      ).catch(() => ({ rows: [] as { activation_expiry_hours: number }[] }));
      const expiryHours = settingsRow.rows[0]?.activation_expiry_hours ?? 48;
      await client.query(
        `INSERT INTO owner_invites (id, tenant_id, user_id, token_hash, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + ($6 * interval '1 hour'))`,
        [randomUUID(), tenantId, owner.user_id, hashToken(inviteToken), adminId, expiryHours],
      );
      await writeAudit(client, adminId, 'owner_invite_issued', 'tenant', tenantId, {
        tenantSlug: owner.tenant_slug,
      });
      await client.query('COMMIT');
      const activationPath = `/activate#token=${encodeURIComponent(inviteToken)}`;
      const delivery = await this.sendEmail({
        to: owner.email,
        subject: `Activate your Softvisory workspace for ${owner.company_name}`,
        heading: 'Activate your workspace',
        paragraphs: [`Namaste ${owner.display_name},`, `Use this secure link within ${expiryHours} hours to activate ${owner.company_name}. Your workspace name is ${owner.tenant_slug}.`],
        actionLabel: 'Activate your workspace', actionUrl: `${this.email.appUrl()}${activationPath}`,
      });
      return { activationPath, tenantSlug: owner.tenant_slug, deliveryStatus: delivery.status };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back owner activation-link issue:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }

  async requireTenantOwnerBilling(authorization: string | undefined): Promise<TenantActor> {
    return this.requireTenantOwner(authorization);
  }

  async getTenantBilling(actor: TenantActor): Promise<unknown> {
    const result = await this.database.pool.query(
      `SELECT s.status, s.trial_started_at, s.trial_ends_at, s.period_started_at, s.period_ends_at,
              s.monthly_price_snapshot_npr, s.discount_type, s.discount_value, s.offer_months_remaining,
              p.code AS plan_code, p.name AS plan_name, p.max_users, p.monthly_price_npr AS current_plan_price_npr,
              (SELECT count(*) FROM users u WHERE u.tenant_id = s.tenant_id AND u.status = 'active') AS active_users
       FROM tenant_subscriptions s
       JOIN billing_plans p ON p.id = s.plan_id
       WHERE s.tenant_id = $1`,
      [actor.tenantId],
    );
    const subscription = result.rows[0];
    if (!subscription) {
      throw new NotFoundException('No subscription is configured for this workspace.');
    }
    const effectiveStatus =
      (subscription.status === 'trialing' && new Date(subscription.trial_ends_at).getTime() <= Date.now()) ||
      (subscription.status === 'active' &&
        (!subscription.period_ends_at || new Date(subscription.period_ends_at).getTime() <= Date.now()))
          ? 'expired'
        : subscription.status;
    const offerMonthsRemaining = Number(subscription.offer_months_remaining ?? 0);
    const offerApplied = offerMonthsRemaining > 0 && !subscription.discount_type;
    const amount = offerApplied
      ? calculateNewYearOffer(subscription.monthly_price_snapshot_npr as string)
      : calculateDiscount(
          subscription.monthly_price_snapshot_npr as string,
          subscription.discount_type as DiscountType | null,
          subscription.discount_value as string | null,
        );
    return {
      ...subscription,
      effectiveStatus,
      discountAmountNpr: amount.discount,
      payableAmountNpr: amount.payable,
      offerMonthsRemaining,
      offerApplied,
      canUseBusinessFeatures: effectiveStatus === 'trialing' || effectiveStatus === 'active',
    };
  }

  async submitPayment(actor: TenantActor, input: ReceiptInput): Promise<{ id: string; payableAmountNpr: string }> {
    const subscriptionResult = await this.database.pool.query<{
      id: string;
      status: string;
      plan_code: string;
      monthly_price_snapshot_npr: string;
      discount_type: DiscountType | null;
      discount_value: string | null;
      offer_months_remaining: number;
    }>(
      `SELECT s.id, s.status, p.code AS plan_code, s.monthly_price_snapshot_npr,
              s.discount_type, s.discount_value, s.offer_months_remaining
       FROM tenant_subscriptions s
       JOIN billing_plans p ON p.id = s.plan_id
       WHERE s.tenant_id = $1`,
      [actor.tenantId],
    );
    const subscription = subscriptionResult.rows[0];
    if (!subscription) {
      throw new NotFoundException('No subscription is configured for this workspace.');
    }

    const basePrice = subscription.monthly_price_snapshot_npr;
    if (!isDecimalAmount(basePrice) || compareDecimalAmounts(basePrice, '0.00') <= 0) {
      throw new BadRequestException('This plan does not have a payable monthly price.');
    }
    let discountType: DiscountType | null = subscription.discount_type;
    let discountValue: string | null = subscription.discount_value;
    let appliedCode: string | null = null;
    if (input.discountCode?.trim()) {
      const code = input.discountCode.trim().toUpperCase();
      const codeResult = await this.database.pool.query<{
        discount_type: DiscountType; discount_value: string; plan_code: string | null;
        starts_at: Date | null; ends_at: Date | null; max_uses: number | null;
        used_count: number; active: boolean;
      }>(
        `SELECT discount_type, discount_value, plan_code, starts_at, ends_at, max_uses, used_count, active
         FROM discount_codes WHERE code = $1`, [code],
      );
      const discount = codeResult.rows[0];
      const now = Date.now();
      if (!discount || !discount.active
        || (discount.starts_at && new Date(discount.starts_at).getTime() > now)
        || (discount.ends_at && new Date(discount.ends_at).getTime() <= now)
        || (discount.plan_code && discount.plan_code !== subscription.plan_code)
        || (discount.max_uses !== null && discount.used_count >= discount.max_uses)) {
        throw new BadRequestException('That discount code is not valid for this plan right now.');
      }
      discountType = discount.discount_type;
      discountValue = discount.discount_value;
      appliedCode = code;
    }
    const offerApplied = !appliedCode && !discountType && Number(subscription.offer_months_remaining ?? 0) > 0;
    const amounts = offerApplied
      ? calculateNewYearOffer(basePrice)
      : calculateDiscount(basePrice, discountType, discountValue);
    const receiptBytes = decodeReceipt(input.receiptBase64);
    const fileName = input.receiptFileName.split(/[\\/]/).pop()?.trim() ?? '';
    if (!fileName || fileName.length > 180) {
      throw new BadRequestException('Enter a valid receipt file name.');
    }
    if (!matchesReceiptType(receiptBytes, input.receiptContentType)) {
      throw new BadRequestException('The receipt file does not match its declared content type.');
    }

    const id = randomUUID();
    try {
      await this.database.pool.query(
        `INSERT INTO subscription_payments (
           id, tenant_id, subscription_id, submitted_by, base_amount_npr,
           discount_type, discount_value, discount_amount_npr, payable_amount_npr,
           transaction_reference, receipt_content_type, receipt_file_name, receipt_bytes, discount_code, offer_applied
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
        [
          id,
          actor.tenantId,
          subscription.id,
          actor.userId,
          basePrice,
          discountType,
          discountValue,
          amounts.discount,
          amounts.payable,
          input.transactionReference.trim(),
          input.receiptContentType,
          fileName,
          receiptBytes,
          appliedCode,
          offerApplied,
        ],
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictException('This transaction reference has already been submitted.');
      }
      throw error;
    }
    return { id, payableAmountNpr: amounts.payable };
  }

  async listClients(): Promise<unknown[]> {
    const result = await this.database.pool.query(
      `SELECT t.id, t.name, t.slug, t.business_type, t.created_at, t.status AS tenant_status,
              s.id AS subscription_id, s.status AS subscription_status, s.trial_started_at,
              s.trial_ends_at, s.period_started_at, s.period_ends_at,
              s.monthly_price_snapshot_npr, s.discount_type, s.discount_value,
              p.code AS plan_code, p.name AS plan_name,
              (SELECT count(*)::int FROM users u WHERE u.tenant_id = t.id AND u.status = 'active') AS active_users,
              owner.email AS owner_email, owner.display_name AS owner_name,
              (owner.email_verified_at IS NOT NULL) AS owner_activated
       FROM tenants t
       LEFT JOIN tenant_subscriptions s ON s.tenant_id = t.id
       LEFT JOIN billing_plans p ON p.id = s.plan_id
       LEFT JOIN LATERAL (
         SELECT u.email, u.display_name, u.email_verified_at
         FROM users u
         WHERE u.tenant_id = t.id AND u.role = 'owner' AND u.status = 'active'
         ORDER BY u.created_at
         LIMIT 1
       ) owner ON true
       ORDER BY t.created_at DESC`,
    );
    return result.rows;
  }

  async listPayments(): Promise<unknown[]> {
    const result = await this.database.pool.query(
      `SELECT p.id, p.tenant_id, t.name AS company_name, t.slug,
              p.base_amount_npr, p.discount_type, p.discount_value,
              p.discount_amount_npr, p.payable_amount_npr, p.transaction_reference,
              p.receipt_content_type, p.receipt_file_name, p.status, p.submitted_at, p.discount_code,
              p.verified_at, p.verified_by, p.admin_note,
              bp.code AS plan_code
       FROM subscription_payments p
       JOIN tenants t ON t.id = p.tenant_id
       JOIN tenant_subscriptions s ON s.id = p.subscription_id
       JOIN billing_plans bp ON bp.id = s.plan_id
       ORDER BY (p.status = 'pending') DESC, p.submitted_at DESC`,
    );
    return result.rows;
  }

  async readPaymentReceipt(paymentId: string): Promise<{
    contentType: string;
    fileName: string;
    bytes: Buffer;
  }> {
    const result = await this.database.pool.query<{
      receipt_content_type: string;
      receipt_file_name: string;
      receipt_bytes: Buffer;
    }>(
      `SELECT receipt_content_type, receipt_file_name, receipt_bytes
       FROM subscription_payments WHERE id = $1`,
      [paymentId],
    );
    const receipt = result.rows[0];
    if (!receipt) {
      throw new NotFoundException('Payment receipt not found.');
    }
    return {
      contentType: receipt.receipt_content_type,
      fileName: receipt.receipt_file_name,
      bytes: receipt.receipt_bytes,
    };
  }

  async decidePayment(
    paymentId: string,
    decision: 'verify' | 'reject',
    note: string | undefined,
    adminId: string,
  ): Promise<{ deliveryStatus: string }> {
    if (decision === 'reject' && (note?.trim().length ?? 0) < 2) {
      throw new BadRequestException('Provide a reason of at least 2 characters for rejecting a payment.');
    }
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{
        id: string; tenant_id: string; subscription_id: string; status: string;
        payable_amount_npr: string; discount_code: string | null; offer_applied: boolean; owner_email: string; owner_name: string;
        company_name: string; tenant_slug: string; period_ends_at: Date | null;
      }>(
        `SELECT p.id, p.tenant_id, p.subscription_id, p.status, p.payable_amount_npr, p.discount_code, p.offer_applied,
                u.email AS owner_email, u.display_name AS owner_name,
                t.name AS company_name, t.slug AS tenant_slug, s.period_ends_at
         FROM subscription_payments p
         JOIN tenants t ON t.id = p.tenant_id
         JOIN tenant_subscriptions s ON s.id = p.subscription_id
         JOIN users u ON u.id = p.submitted_by AND u.tenant_id = p.tenant_id
         WHERE p.id = $1 FOR UPDATE OF p`,
        [paymentId],
      );
      const payment = result.rows[0];
      if (!payment || payment.status !== 'pending') {
        throw new NotFoundException('Pending payment not found.');
      }
      if (decision === 'verify') {
        await client.query(
          `UPDATE subscription_payments
           SET status = 'verified', verified_at = now(), verified_by = $2, admin_note = $3
           WHERE id = $1`,
          [paymentId, adminId, note?.trim() || null],
        );
        if (payment.discount_code) {
          await client.query(
            'UPDATE discount_codes SET used_count = used_count + 1, updated_at = now() WHERE code = $1',
            [payment.discount_code],
          );
        }
        await client.query(
          `UPDATE tenant_subscriptions
           SET status = 'active',
               period_started_at = CASE
                 WHEN period_ends_at > now() THEN period_started_at
                 ELSE now()
               END,
               period_ends_at = GREATEST(COALESCE(period_ends_at, now()), now())
                 + interval '1 month',
               offer_months_remaining = CASE WHEN $3
                 THEN GREATEST(offer_months_remaining - 1, 0)
                 ELSE offer_months_remaining END,
               updated_at = now()
           WHERE id = $1 AND tenant_id = $2`,
          [payment.subscription_id, payment.tenant_id, payment.offer_applied],
        );
      } else {
        await client.query(
          `UPDATE subscription_payments
           SET status = 'rejected', verified_at = now(), verified_by = $2, admin_note = $3
           WHERE id = $1`,
          [paymentId, adminId, note?.trim() || null],
        );
      }
      await writeAudit(client, adminId, `payment_${decision}d`, 'subscription_payment', paymentId, {
        tenantId: payment.tenant_id,
        payableAmountNpr: payment.payable_amount_npr,
      });
      await client.query('COMMIT');
      if (decision !== 'verify') return { deliveryStatus: 'not_sent' };
      const delivery = await this.sendEmail({
        to: payment.owner_email,
        subject: `Payment verified for ${payment.company_name}`,
        heading: 'Payment verified',
        paragraphs: [`Namaste ${payment.owner_name},`, `We verified your Softvisory payment of NPR ${payment.payable_amount_npr} for ${payment.company_name}.`, 'Your subscription is active for one month from the later of today or your previous paid period end.', `Workspace: ${payment.tenant_slug}`],
        actionLabel: 'Sign in to your workspace', actionUrl: `${this.email.appUrl()}/login`,
      });
      return { deliveryStatus: delivery.status };
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back payment decision:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }


  private async sendEmail(message: {
    to: string; subject: string; heading: string; paragraphs: string[];
    actionLabel?: string; actionUrl?: string;
  }): Promise<EmailDelivery> {
    const delivery = await this.email.send(message);
    try {
      await this.database.pool.query(
        `INSERT INTO email_delivery_log (recipient, subject, status, provider_id, error)
         VALUES ($1, $2, $3, $4, $5)`,
        [message.to, message.subject.slice(0, 300), delivery.status, delivery.providerId ?? null, delivery.error ?? null],
      );
    } catch (error) {
      console.error('Could not record email delivery log:', error);
    }
    return delivery;
  }

  async getPlatformSettings(): Promise<unknown> {
    const result = await this.database.pool.query(
      `SELECT platform_name, support_email, trial_days, activation_expiry_hours, updated_at
       FROM platform_settings WHERE id = 1`,
    );
    return result.rows[0] ?? { platform_name: 'Softvisory', support_email: '', trial_days: TRIAL_LENGTH_DAYS, activation_expiry_hours: 48 };
  }

  async updatePlatformSettings(
    input: { platformName: string; supportEmail: string; trialDays: number; activationExpiryHours: number },
    adminId: string,
  ): Promise<unknown> {
    if (!input.platformName.trim() || input.platformName.trim().length > 80) {
      throw new BadRequestException('Enter a platform name up to 80 characters.');
    }
    if (input.supportEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.supportEmail.trim())) {
      throw new BadRequestException('Enter a valid support email or leave it blank.');
    }
    if (!Number.isInteger(input.trialDays) || input.trialDays < 1 || input.trialDays > 90) {
      throw new BadRequestException('Trial length must be between 1 and 90 days.');
    }
    if (!Number.isInteger(input.activationExpiryHours) || input.activationExpiryHours < 1 || input.activationExpiryHours > 336) {
      throw new BadRequestException('Activation expiry must be between 1 and 336 hours.');
    }
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `INSERT INTO platform_settings (id, platform_name, support_email, trial_days, activation_expiry_hours, updated_at)
         VALUES (1, $1, $2, $3, $4, now())
         ON CONFLICT (id) DO UPDATE SET platform_name = EXCLUDED.platform_name,
           support_email = EXCLUDED.support_email, trial_days = EXCLUDED.trial_days,
           activation_expiry_hours = EXCLUDED.activation_expiry_hours, updated_at = now()
         RETURNING platform_name, support_email, trial_days, activation_expiry_hours, updated_at`,
        [input.platformName.trim(), input.supportEmail.trim(), input.trialDays, input.activationExpiryHours],
      );
      await writeAudit(client, adminId, 'platform_settings_updated', 'platform_settings', null, { ...input });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async getAdminOverview(days: number): Promise<unknown> {
    const period = [7, 30, 90].includes(days) ? days : 30;
    const kpi = await this.database.pool.query(
      `SELECT
         (SELECT count(*) FROM tenants) AS total_clients,
         (SELECT count(*) FROM tenants WHERE created_at >= now() - ($1 * interval '1 day')) AS clients_period,
         (SELECT count(*) FROM tenants WHERE created_at >= now() - (2 * $1 * interval '1 day')
            AND created_at < now() - ($1 * interval '1 day')) AS clients_prev,
         (SELECT count(*) FROM trial_requests WHERE status = 'pending') AS pending_trials,
         (SELECT count(*) FROM trial_requests WHERE submitted_at >= now() - ($1 * interval '1 day')) AS trials_period,
         (SELECT count(*) FROM trial_requests WHERE submitted_at >= now() - (2 * $1 * interval '1 day')
            AND submitted_at < now() - ($1 * interval '1 day')) AS trials_prev,
         (SELECT count(*) FROM tenant_subscriptions WHERE status = 'trialing' AND trial_ends_at > now()) AS active_trials,
         (SELECT count(*) FROM tenant_subscriptions WHERE trial_started_at >= now() - ($1 * interval '1 day')) AS trial_starts_period,
         (SELECT count(*) FROM tenant_subscriptions WHERE trial_started_at >= now() - (2 * $1 * interval '1 day')
            AND trial_started_at < now() - ($1 * interval '1 day')) AS trial_starts_prev,
         (SELECT count(*) FROM tenant_subscriptions
           WHERE status = 'expired' OR (status = 'trialing' AND trial_ends_at <= now())) AS expired_trials,
         (SELECT count(*) FROM tenant_subscriptions WHERE status = 'active' AND period_ends_at > now()) AS paid_subscriptions,
         (SELECT count(*) FROM subscription_payments WHERE status = 'verified'
            AND verified_at >= now() - ($1 * interval '1 day')) AS payments_period,
         (SELECT count(*) FROM subscription_payments WHERE status = 'verified'
            AND verified_at >= now() - (2 * $1 * interval '1 day')
            AND verified_at < now() - ($1 * interval '1 day')) AS payments_prev,
         (SELECT count(*) FROM subscription_payments WHERE status = 'pending') AS pending_payments,
         (SELECT COALESCE(sum(payable_amount_npr), 0)::text FROM subscription_payments
           WHERE status = 'verified' AND verified_at >= now() - ($1 * interval '1 day')) AS revenue_period,
         (SELECT COALESCE(sum(payable_amount_npr), 0)::text FROM subscription_payments
           WHERE status = 'verified') AS revenue_total,
         (SELECT COALESCE(sum(payable_amount_npr), 0)::text FROM subscription_payments
           WHERE status = 'pending') AS pending_amount,
         (SELECT COALESCE(avg(EXTRACT(EPOCH FROM (trial_ends_at - now())) / 86400), 0)
           FROM tenant_subscriptions WHERE status = 'trialing' AND trial_ends_at > now()) AS avg_trial_days_left`,
      [period],
    );
    const series = await this.database.pool.query(
      `WITH days AS (
         SELECT generate_series(
           (now() - (($1 - 1) * interval '1 day'))::date, now()::date, interval '1 day'
         )::date AS day
       )
       SELECT d.day::text AS day,
         (SELECT count(*) FROM tenants t WHERE t.created_at::date <= d.day) AS clients,
         (SELECT count(*) FROM tenant_subscriptions s
           WHERE s.trial_started_at IS NOT NULL AND s.trial_started_at::date <= d.day) AS trials,
         (SELECT count(*) FROM tenant_subscriptions s
           WHERE s.period_started_at IS NOT NULL AND s.period_started_at::date <= d.day) AS subscriptions
       FROM days d ORDER BY d.day`,
      [period],
    );
    const distribution = await this.database.pool.query(
      `SELECT p.code, p.name, count(s.id)::int AS clients
       FROM billing_plans p
       LEFT JOIN tenant_subscriptions s ON s.plan_id = p.id
       GROUP BY p.id ORDER BY p.monthly_price_npr`,
    );
    const activity = await this.database.pool.query(
      `SELECT * FROM (
         SELECT a.action AS kind, a.entity_type, a.details, a.created_at
         FROM platform_admin_audit a
         UNION ALL
         SELECT 'trial_request_received', 'trial_request',
                jsonb_build_object('companyName', r.company_name), r.submitted_at
         FROM trial_requests r
         UNION ALL
         SELECT 'payment_submitted', 'subscription_payment',
                jsonb_build_object('companyName', t.name, 'amountNpr', p.payable_amount_npr::text), p.submitted_at
         FROM subscription_payments p JOIN tenants t ON t.id = p.tenant_id
       ) feed ORDER BY created_at DESC LIMIT 12`,
    );
    const row = kpi.rows[0] as Record<string, string>;
    const change = (current: string, previous: string) => {
      const c = Number(current); const prev = Number(previous);
      return { period: c, previous: prev, percent: prev > 0 ? Math.round(((c - prev) / prev) * 100) : null };
    };
    return {
      days: period,
      kpis: {
        clients: { value: Number(row.total_clients), ...change(row.clients_period, row.clients_prev) },
        trialRequests: { value: Number(row.pending_trials), ...change(row.trials_period, row.trials_prev) },
        activeTrials: { value: Number(row.active_trials), ...change(row.trial_starts_period, row.trial_starts_prev) },
        expiredTrials: { value: Number(row.expired_trials), period: 0, previous: 0, percent: null },
        paidSubscriptions: { value: Number(row.paid_subscriptions), ...change(row.payments_period, row.payments_prev) },
      },
      pendingPayments: Number(row.pending_payments),
      revenue: { periodNpr: row.revenue_period, totalNpr: row.revenue_total, pendingNpr: row.pending_amount },
      trialStatus: { activeTrials: Number(row.active_trials), avgDaysLeft: Math.round(Number(row.avg_trial_days_left) * 10) / 10 },
      series: series.rows.map((r: Record<string, unknown>) => ({
        day: r.day, clients: Number(r.clients), trials: Number(r.trials), subscriptions: Number(r.subscriptions),
      })),
      planDistribution: distribution.rows,
      activity: activity.rows,
    };
  }

  async createClient(
    input: { companyName: string; businessType: string; location?: string; ownerName: string; ownerEmail: string; planCode: string },
    adminId: string,
  ): Promise<{ tenantId: string; tenantSlug: string; activationPath: string; deliveryStatus: string }> {
    if (!['furniture', 'tiles_marble', 'hardware'].includes(input.businessType)) {
      throw new BadRequestException('Choose a business type: furniture, tiles_marble or hardware.');
    }
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const plan = await client.query<{ id: string; monthly_price_npr: string }>(
        'SELECT id, monthly_price_npr FROM billing_plans WHERE code = $1 AND active = true', [input.planCode],
      );
      if (!plan.rows[0]) throw new BadRequestException('Choose an active plan.');
      const settings = await client.query<{ trial_days: number; activation_expiry_hours: number }>(
        'SELECT trial_days, activation_expiry_hours FROM platform_settings WHERE id = 1',
      );
      const trialDays = settings.rows[0]?.trial_days ?? TRIAL_LENGTH_DAYS;
      const expiryHours = settings.rows[0]?.activation_expiry_hours ?? 48;
      const tenantId = randomUUID(); const userId = randomUUID();
      const slug = await createUniqueTenantSlug(client, input.companyName);
      const unusablePasswordHash = await argon2.hash(randomBytes(48).toString('base64url'), {
        type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1,
      });
      await client.query('INSERT INTO tenants (id, name, slug, business_type) VALUES ($1, $2, $3, $4)',
        [tenantId, input.companyName.trim(), slug, input.businessType]);
      await client.query(
        `INSERT INTO users (id, tenant_id, email, display_name, password_hash, role)
         VALUES ($1, $2, $3, $4, $5, 'owner')`,
        [userId, tenantId, input.ownerEmail.trim().toLowerCase(), input.ownerName.trim(), unusablePasswordHash],
      );
      await client.query(
        `INSERT INTO tenant_subscriptions (id, tenant_id, plan_id, status, trial_started_at, trial_ends_at, monthly_price_snapshot_npr, offer_months_remaining)
         VALUES ($1, $2, $3, 'trialing', now(), now() + ($4 * interval '1 day'), $5, 3)`,
        [randomUUID(), tenantId, plan.rows[0].id, trialDays, plan.rows[0].monthly_price_npr],
      );
      const inviteToken = randomBytes(32).toString('base64url');
      await client.query(
        `INSERT INTO owner_invites (id, tenant_id, user_id, token_hash, created_by, expires_at)
         VALUES ($1, $2, $3, $4, $5, now() + ($6 * interval '1 hour'))`,
        [randomUUID(), tenantId, userId, hashToken(inviteToken), adminId, expiryHours],
      );
      await writeAudit(client, adminId, 'client_created', 'tenant', tenantId, { tenantSlug: slug, planCode: input.planCode });
      await client.query('COMMIT');
      const activationPath = `/activate#token=${encodeURIComponent(inviteToken)}`;
      const delivery = await this.sendEmail({
        to: input.ownerEmail.trim().toLowerCase(),
        subject: `Activate your Softvisory workspace for ${input.companyName.trim()}`,
        heading: 'Activate your workspace',
        paragraphs: [`Namaste ${input.ownerName.trim()},`, `Your ${trialDays}-day Softvisory trial workspace ${slug} is ready. Activate your owner account within ${expiryHours} hours using the secure link below.`],
        actionLabel: 'Activate your workspace', actionUrl: `${this.email.appUrl()}${activationPath}`,
      });
      return { tenantId, tenantSlug: slug, activationPath, deliveryStatus: delivery.status };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async getClientDetail(tenantId: string): Promise<unknown> {
    const tenant = await this.database.pool.query(
      `SELECT t.id, t.name, t.slug, t.business_type, t.status AS tenant_status, t.created_at,
              s.id AS subscription_id, s.status AS subscription_status, s.trial_started_at,
              s.trial_ends_at, s.period_started_at, s.period_ends_at,
              s.monthly_price_snapshot_npr, s.discount_type, s.discount_value,
              p.code AS plan_code, p.name AS plan_name, p.max_users
       FROM tenants t
       LEFT JOIN tenant_subscriptions s ON s.tenant_id = t.id
       LEFT JOIN billing_plans p ON p.id = s.plan_id
       WHERE t.id = $1`,
      [tenantId],
    );
    if (!tenant.rows[0]) throw new NotFoundException('Client workspace not found.');
    const users = await this.database.pool.query(
      `SELECT id, email, display_name, role, status, email_verified_at, last_login_at, created_at
       FROM users WHERE tenant_id = $1 ORDER BY created_at`,
      [tenantId],
    );
    const payments = await this.database.pool.query(
      `SELECT id, payable_amount_npr, discount_code, transaction_reference, status, submitted_at, verified_at
       FROM subscription_payments WHERE tenant_id = $1 ORDER BY submitted_at DESC LIMIT 20`,
      [tenantId],
    );
    return { client: tenant.rows[0], users: users.rows, payments: payments.rows };
  }

  async setClientSuspended(tenantId: string, suspended: boolean, adminId: string): Promise<void> {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        'UPDATE tenants SET status = $2 WHERE id = $1 RETURNING id',
        [tenantId, suspended ? 'suspended' : 'active'],
      );
      if (!result.rows[0]) throw new NotFoundException('Client workspace not found.');
      if (suspended) {
        await client.query(
          `UPDATE tenant_subscriptions SET status = 'suspended', updated_at = now()
           WHERE tenant_id = $1 AND status IN ('trialing', 'active')`, [tenantId],
        );
        await client.query(
          `UPDATE refresh_sessions SET revoked_at = now()
           WHERE tenant_id = $1 AND revoked_at IS NULL`, [tenantId],
        ).catch(() => undefined);
      } else {
        await client.query(
          `UPDATE tenant_subscriptions
           SET status = CASE WHEN period_ends_at > now() THEN 'active'
                             WHEN trial_ends_at > now() THEN 'trialing' ELSE 'expired' END,
               updated_at = now()
           WHERE tenant_id = $1 AND status = 'suspended'`, [tenantId],
        );
      }
      await writeAudit(client, adminId, suspended ? 'client_suspended' : 'client_reactivated', 'tenant', tenantId, {});
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async changeClientPlan(tenantId: string, planCode: string, adminId: string): Promise<void> {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const plan = await client.query<{ id: string; monthly_price_npr: string }>(
        'SELECT id, monthly_price_npr FROM billing_plans WHERE code = $1 AND active = true', [planCode],
      );
      if (!plan.rows[0]) throw new BadRequestException('Choose an active plan.');
      const result = await client.query(
        `UPDATE tenant_subscriptions SET plan_id = $2, monthly_price_snapshot_npr = $3, updated_at = now()
         WHERE tenant_id = $1 RETURNING id`,
        [tenantId, plan.rows[0].id, plan.rows[0].monthly_price_npr],
      );
      if (!result.rows[0]) throw new NotFoundException('Workspace subscription not found.');
      await writeAudit(client, adminId, 'client_plan_changed', 'tenant', tenantId, { planCode });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async extendTrial(tenantId: string, days: number, adminId: string): Promise<void> {
    if (!Number.isInteger(days) || days < 1 || days > 90) {
      throw new BadRequestException('Extend the trial by 1 to 90 days.');
    }
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `UPDATE tenant_subscriptions
         SET status = 'trialing',
             trial_started_at = COALESCE(trial_started_at, now()),
             trial_ends_at = GREATEST(COALESCE(trial_ends_at, now()), now()) + ($2 * interval '1 day'),
             updated_at = now()
         WHERE tenant_id = $1 AND status IN ('trialing', 'expired') RETURNING id`,
        [tenantId, days],
      );
      if (!result.rows[0]) throw new NotFoundException('No trial subscription to extend for this workspace.');
      await writeAudit(client, adminId, 'trial_extended', 'tenant', tenantId, { days });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async convertToPaid(tenantId: string, months: number, adminId: string): Promise<void> {
    if (!Number.isInteger(months) || months < 1 || months > 24) {
      throw new BadRequestException('Convert to paid for 1 to 24 months.');
    }
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `UPDATE tenant_subscriptions
         SET status = 'active',
             period_started_at = CASE WHEN period_ends_at > now() THEN period_started_at ELSE now() END,
             period_ends_at = GREATEST(COALESCE(period_ends_at, now()), now()) + ($2 * interval '1 month'),
             updated_at = now()
         WHERE tenant_id = $1 RETURNING id`,
        [tenantId, months],
      );
      if (!result.rows[0]) throw new NotFoundException('Workspace subscription not found.');
      await writeAudit(client, adminId, 'converted_to_paid', 'tenant', tenantId, { months });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async listActivations(): Promise<unknown[]> {
    const result = await this.database.pool.query(
      `SELECT i.id, i.created_at, i.expires_at, i.used_at, i.revoked_at,
              t.id AS tenant_id, t.name AS company_name, t.slug,
              u.email AS owner_email, u.display_name AS owner_name,
              CASE WHEN i.used_at IS NOT NULL THEN 'used'
                   WHEN i.revoked_at IS NOT NULL THEN 'revoked'
                   WHEN i.expires_at <= now() THEN 'expired'
                   ELSE 'pending' END AS status
       FROM owner_invites i
       JOIN tenants t ON t.id = i.tenant_id
       JOIN users u ON u.id = i.user_id AND u.tenant_id = i.tenant_id
       ORDER BY i.created_at DESC LIMIT 200`,
    );
    return result.rows;
  }

  async revokeActivation(inviteId: string, adminId: string): Promise<void> {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `UPDATE owner_invites SET revoked_at = now()
         WHERE id = $1 AND used_at IS NULL AND revoked_at IS NULL RETURNING tenant_id`,
        [inviteId],
      );
      if (!result.rows[0]) throw new NotFoundException('Pending activation link not found.');
      await writeAudit(client, adminId, 'activation_revoked', 'owner_invite', inviteId, { tenantId: result.rows[0].tenant_id });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async listDiscountCodes(): Promise<unknown[]> {
    const result = await this.database.pool.query(
      `SELECT id, code, discount_type, discount_value, plan_code, starts_at, ends_at,
              max_uses, used_count, active, created_at, updated_at
       FROM discount_codes ORDER BY created_at DESC`,
    );
    return result.rows;
  }

  async saveDiscountCode(
    input: { code: string; discountType: 'fixed' | 'percentage'; discountValue: string;
      planCode?: string | null; startsAt?: string | null; endsAt?: string | null;
      maxUses?: number | null; active?: boolean },
    adminId: string,
    existingId?: string,
  ): Promise<unknown> {
    const code = input.code.trim().toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code)) {
      throw new BadRequestException('Discount code must be 3–32 characters: letters, numbers and hyphens, e.g. NEWYEAR50.');
    }
    if (!isDecimalAmount(input.discountValue) || compareDecimalAmounts(input.discountValue, '0.00') <= 0) {
      throw new BadRequestException('Enter a discount value above zero.');
    }
    if (input.discountType === 'percentage' && compareDecimalAmounts(input.discountValue, '100.00') > 0) {
      throw new BadRequestException('Percentage discounts cannot exceed 100%.');
    }
    if (input.maxUses != null && (!Number.isInteger(input.maxUses) || input.maxUses < 1)) {
      throw new BadRequestException('Maximum uses must be a positive whole number or blank for unlimited.');
    }
    if (input.startsAt && input.endsAt && new Date(input.endsAt) <= new Date(input.startsAt)) {
      throw new BadRequestException('End date must be after the start date.');
    }
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      let result;
      if (existingId) {
        result = await client.query(
          `UPDATE discount_codes SET code = $2, discount_type = $3, discount_value = $4, plan_code = $5,
             starts_at = $6, ends_at = $7, max_uses = $8, active = $9, updated_at = now()
           WHERE id = $1 RETURNING *`,
          [existingId, code, input.discountType, input.discountValue, input.planCode || null,
            input.startsAt || null, input.endsAt || null, input.maxUses ?? null, input.active !== false],
        );
        if (!result.rows[0]) throw new NotFoundException('Discount code not found.');
      } else {
        result = await client.query(
          `INSERT INTO discount_codes (id, code, discount_type, discount_value, plan_code, starts_at, ends_at, max_uses, active, created_by)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
          [randomUUID(), code, input.discountType, input.discountValue, input.planCode || null,
            input.startsAt || null, input.endsAt || null, input.maxUses ?? null, input.active !== false, adminId],
        );
      }
      await writeAudit(client, adminId, existingId ? 'discount_code_updated' : 'discount_code_created',
        'discount_code', result.rows[0].id, { code });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      if (isUniqueViolation(error)) throw new ConflictException('That discount code already exists.');
      throw error;
    } finally {
      client.release();
    }
  }

  async deleteDiscountCode(id: string, adminId: string): Promise<void> {
    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query('DELETE FROM discount_codes WHERE id = $1 RETURNING code', [id]);
      if (!result.rows[0]) throw new NotFoundException('Discount code not found.');
      await writeAudit(client, adminId, 'discount_code_deleted', 'discount_code', id, { code: result.rows[0].code });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async listEmailLog(): Promise<unknown[]> {
    const result = await this.database.pool.query(
      `SELECT id, recipient, subject, status, provider_id, error, created_at
       FROM email_delivery_log ORDER BY created_at DESC LIMIT 100`,
    );
    return result.rows;
  }

  async applyDiscount(
    tenantId: string,
    input: { discountType: DiscountType | null; discountValue: string | null; note: string },
    adminId: string,
  ): Promise<void> {
    if (
      input.discountType === null
        ? input.discountValue !== null
        : !input.discountValue || !isDecimalAmount(input.discountValue)
    ) {
      throw new BadRequestException('Enter a valid fixed or percentage discount.');
    }
    if (
      input.discountType === 'percentage' &&
      input.discountValue &&
      compareDecimalAmounts(input.discountValue, '100.00') > 0
    ) {
      throw new BadRequestException('Percentage discounts cannot exceed 100%.');
    }

    const client = await this.database.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query<{ id: string; monthly_price_snapshot_npr: string }>(
        `SELECT s.id, s.monthly_price_snapshot_npr
         FROM tenant_subscriptions s
         WHERE s.tenant_id = $1 FOR UPDATE`,
        [tenantId],
      );
      const subscription = result.rows[0];
      if (!subscription) {
        throw new NotFoundException('Workspace subscription not found.');
      }
      if (
        input.discountType === 'fixed' &&
        input.discountValue &&
        compareDecimalAmounts(input.discountValue, subscription.monthly_price_snapshot_npr) > 0
      ) {
        throw new BadRequestException('A fixed discount cannot exceed the monthly plan price.');
      }
      await client.query(
        `UPDATE tenant_subscriptions
         SET discount_type = $2, discount_value = $3, updated_at = now()
         WHERE id = $1`,
        [subscription.id, input.discountType, input.discountValue],
      );
      await writeAudit(client, adminId, 'subscription_discount_updated', 'tenant_subscription', subscription.id, {
        tenantId,
        discountType: input.discountType,
        discountValue: input.discountValue,
        note: input.note.trim(),
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK').catch((rollbackError: unknown) => {
        console.error('Failed to roll back subscription discount:', rollbackError);
      });
      throw error;
    } finally {
      client.release();
    }
  }
}

async function writeAudit(
  client: PoolClient,
  adminId: string,
  action: string,
  entityType: string,
  entityId: string | null,
  details: Record<string, unknown>,
): Promise<void> {
  await client.query(
    `INSERT INTO platform_admin_audit (admin_id, action, entity_type, entity_id, details)
     VALUES ($1, $2, $3, $4, $5::jsonb)`,
    [adminId, action, entityType, entityId, JSON.stringify(details)],
  );
}

async function createUniqueTenantSlug(client: PoolClient, companyName: string): Promise<string> {
  const base = companyName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 52) || 'business';
  await client.query("SELECT pg_advisory_xact_lock(hashtext('smart-business-tenant-slugs'))");
  for (let suffix = 1; suffix <= 100; suffix += 1) {
    const candidate = suffix === 1 ? base : `${base}-${suffix}`.slice(0, 63);
    if (candidate.length < 3) {
      continue;
    }
    const result = await client.query('SELECT 1 FROM tenants WHERE slug = $1', [candidate]);
    if (result.rowCount === 0) {
      return candidate;
    }
  }
  throw new ConflictException('Could not generate an available workspace URL.');
}

function readBearerToken(authorization: string | undefined): string {
  const match = typeof authorization === 'string' && /^Bearer ([^\s]+)$/.exec(authorization);
  if (!match || match[1].length > 4096) {
    throw new UnauthorizedException('Bearer sign-in is required.');
  }
  return match[1];
}

function hashToken(token: string): Buffer {
  return createHash('sha256').update(token, 'utf8').digest();
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'code' in error && error.code === '23505';
}

function normalizeDomain(domain: string | undefined): string | null {
  if (!domain?.trim()) {
    return null;
  }
  const normalized = domain.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
  if (!/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(normalized)) {
    throw new BadRequestException('Enter a valid company domain or leave it blank.');
  }
  return normalized;
}

function decodeReceipt(value: string): Buffer {
  if (
    value.length > Math.ceil(RECEIPT_MAX_BYTES / 3) * 4 ||
    !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)
  ) {
    throw new BadRequestException('Receipt must be a valid base64-encoded file up to 5 MB.');
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length === 0 || bytes.length > RECEIPT_MAX_BYTES) {
    throw new BadRequestException('Receipt must be a valid base64-encoded file up to 5 MB.');
  }
  return bytes;
}

function isStrongPassword(password: string): boolean {
  return (
    password.length >= 12 &&
    password.length <= 256 &&
    /[a-z]/.test(password) &&
    /[A-Z]/.test(password) &&
    /\d/.test(password) &&
    /[^A-Za-z0-9]/.test(password)
  );
}
