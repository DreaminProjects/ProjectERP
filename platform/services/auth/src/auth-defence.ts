import { createHash } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';

/**
 * Auth defence for credential endpoints (tenant login + platform-admin login).
 * See docs/AUTH-DEFENCE.md for the design, thresholds and operator setup.
 *
 * Layers, in order, for every login attempt:
 *  1. Per-account exponential backoff (next-allowed-at; 1s,2s,4s,... cap 60s).
 *     There is deliberately NO hard lockout: the longest forced wait is 60s.
 *  2. Token buckets consumed atomically BEFORE the password is checked, so
 *     parallel requests cannot race past the limit:
 *       account bucket: capacity 5, refills 1 token / 60s
 *       IP bucket:      capacity 20, refills 1 token / 6s (password spraying)
 *     The account bucket follows the account across rotating IPs; the IP
 *     bucket follows the source across many accounts.
 *  3. Cloudflare Turnstile step-up after 3 consecutive failures, only when
 *     TURNSTILE_SECRET_KEY is configured (dormant otherwise).
 * A successful login resets the account bucket, failure count and backoff.
 * The IP bucket is not reset by a success (one valid account must not be
 * usable to refill a spraying budget).
 *
 * State lives in Postgres (auth_defence_buckets) behind AuthDefenceStore so
 * it can be swapped for Redis later without touching the policy. Account and
 * IP keys are SHA-256 hashes of the normalized identifier; raw passwords and
 * captcha tokens are never stored or logged.
 */

export const AUTH_DEFENCE = {
  accountBucketCapacity: 5,
  accountRefillSecondsPerToken: 60,
  ipBucketCapacity: 20,
  ipRefillSecondsPerToken: 6,
  captchaAfterFailures: 3,
  backoffCapSeconds: 60,
  // Consecutive-failure memory decays after a quiet day, so a captcha
  // misconfiguration can never become a permanent lockout.
  failureMemoryMs: 24 * 60 * 60 * 1000,
} as const;

export type LoginScope = 'login' | 'admin-login';

export interface BucketState {
  tokens: number;
  updatedAtMs: number;
  consecutiveFailures: number;
  nextAllowedAtMs: number | null;
  lastFailureAtMs: number | null;
}

export interface AttemptDecision {
  allowed: boolean;
  reason?: 'backoff' | 'account-bucket' | 'ip-bucket';
  retryAfterSeconds: number;
  consecutiveFailures: number;
  captchaRequired: boolean;
}

export interface AuditEvent {
  eventType:
    | 'login_succeeded'
    | 'login_failed'
    | 'login_throttled'
    | 'captcha_required'
    | 'captcha_failed';
  scope: LoginScope;
  accountKeyHash: string;
  maskedEmail: string;
  ip: string;
  outcome: string;
}

export interface AuthDefenceStore {
  /** Atomically refill, check backoff + both buckets, consume 1 token each. */
  attempt(accountKey: string, ipKey: string, nowMs: number): Promise<AttemptDecision>;
  peekAccount(accountKey: string, nowMs: number): Promise<{ consecutiveFailures: number; captchaRequired: boolean }>;
  recordFailure(accountKey: string, nowMs: number): Promise<{ consecutiveFailures: number; retryAfterSeconds: number }>;
  resetAccount(accountKey: string, nowMs: number): Promise<void>;
  audit(event: AuditEvent): Promise<void>;
}

export class LoginDefenceError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly retryAfterSeconds?: number;
  readonly captchaRequired: boolean;

  constructor(options: {
    statusCode: number;
    code: string;
    message: string;
    retryAfterSeconds?: number;
    captchaRequired?: boolean;
  }) {
    super(options.message);
    this.name = 'LoginDefenceError';
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.retryAfterSeconds = options.retryAfterSeconds;
    this.captchaRequired = options.captchaRequired ?? false;
  }
}

/** Wait imposed after the n-th consecutive failure: 1,2,4,8,16,32,60,60... */
export function backoffSeconds(consecutiveFailures: number): number {
  if (consecutiveFailures <= 0) return 0;
  return Math.min(2 ** (consecutiveFailures - 1), AUTH_DEFENCE.backoffCapSeconds);
}

export function accountKeyFor(scope: LoginScope, identifier: string): string {
  return createHash('sha256').update(`${scope}:${identifier.trim().toLowerCase()}`, 'utf8').digest('hex');
}

export function ipKeyFor(ip: string): string {
  return createHash('sha256').update(`ip:${ip.trim().toLowerCase()}`, 'utf8').digest('hex');
}

/** a***@example.com — enough to recognise an account in audit, not to harvest. */
export function maskEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf('@');
  if (at <= 0) return '***';
  return `${normalized[0]}***@${normalized.slice(at + 1)}`;
}

function freshAccount(nowMs: number): BucketState {
  return {
    tokens: AUTH_DEFENCE.accountBucketCapacity,
    updatedAtMs: nowMs,
    consecutiveFailures: 0,
    nextAllowedAtMs: null,
    lastFailureAtMs: null,
  };
}

function freshIp(nowMs: number): BucketState {
  return {
    tokens: AUTH_DEFENCE.ipBucketCapacity,
    updatedAtMs: nowMs,
    consecutiveFailures: 0,
    nextAllowedAtMs: null,
    lastFailureAtMs: null,
  };
}

function refill(state: BucketState, capacity: number, secondsPerToken: number, nowMs: number): BucketState {
  const elapsedSeconds = Math.max(0, (nowMs - state.updatedAtMs) / 1000);
  return {
    ...state,
    tokens: Math.min(capacity, state.tokens + elapsedSeconds / secondsPerToken),
    updatedAtMs: nowMs,
  };
}

/** Failure memory (and therefore captcha step-up) expires after a quiet day. */
function decayFailures(account: BucketState, nowMs: number): BucketState {
  if (
    account.consecutiveFailures > 0 &&
    account.lastFailureAtMs !== null &&
    nowMs - account.lastFailureAtMs > AUTH_DEFENCE.failureMemoryMs
  ) {
    return { ...account, consecutiveFailures: 0, nextAllowedAtMs: null, lastFailureAtMs: null };
  }
  return account;
}

/**
 * Pure attempt evaluation shared by every store implementation. Returns the
 * decision plus the states to persist (refilled, and consumed when allowed).
 * A throttled attempt consumes nothing, so hammering during a backoff wait
 * cannot extend the wait.
 */
export function evaluateAttempt(
  accountInput: BucketState,
  ipInput: BucketState,
  nowMs: number,
): { decision: AttemptDecision; account: BucketState; ip: BucketState } {
  const account = decayFailures(
    refill(accountInput, AUTH_DEFENCE.accountBucketCapacity, AUTH_DEFENCE.accountRefillSecondsPerToken, nowMs),
    nowMs,
  );
  const ip = refill(ipInput, AUTH_DEFENCE.ipBucketCapacity, AUTH_DEFENCE.ipRefillSecondsPerToken, nowMs);
  const captchaRequired = account.consecutiveFailures >= AUTH_DEFENCE.captchaAfterFailures;
  const base = { consecutiveFailures: account.consecutiveFailures, captchaRequired };

  if (account.nextAllowedAtMs !== null && account.nextAllowedAtMs > nowMs) {
    return {
      decision: {
        ...base,
        allowed: false,
        reason: 'backoff',
        retryAfterSeconds: Math.max(1, Math.ceil((account.nextAllowedAtMs - nowMs) / 1000)),
      },
      account,
      ip,
    };
  }

  const accountWait = account.tokens < 1
    ? Math.ceil((1 - account.tokens) * AUTH_DEFENCE.accountRefillSecondsPerToken)
    : 0;
  const ipWait = ip.tokens < 1
    ? Math.ceil((1 - ip.tokens) * AUTH_DEFENCE.ipRefillSecondsPerToken)
    : 0;
  if (accountWait > 0 || ipWait > 0) {
    return {
      decision: {
        ...base,
        allowed: false,
        reason: accountWait >= ipWait ? 'account-bucket' : 'ip-bucket',
        retryAfterSeconds: Math.max(1, accountWait, ipWait),
      },
      account,
      ip,
    };
  }

  return {
    decision: { ...base, allowed: true, retryAfterSeconds: 0 },
    account: { ...account, tokens: account.tokens - 1 },
    ip: { ...ip, tokens: ip.tokens - 1 },
  };
}

export function applyFailure(accountInput: BucketState, nowMs: number): { account: BucketState; retryAfterSeconds: number } {
  const account = decayFailures(accountInput, nowMs);
  const consecutiveFailures = account.consecutiveFailures + 1;
  const wait = backoffSeconds(consecutiveFailures);
  return {
    account: {
      ...account,
      consecutiveFailures,
      lastFailureAtMs: nowMs,
      nextAllowedAtMs: nowMs + wait * 1000,
      updatedAtMs: nowMs,
    },
    retryAfterSeconds: wait,
  };
}

/**
 * In-memory store. Used by tests; also the reference implementation of the
 * store contract. Mutations are synchronous, so each call is atomic with
 * respect to other calls in the same process. Production uses Postgres so
 * limits hold across restarts and instances.
 */
export class InMemoryAuthDefenceStore implements AuthDefenceStore {
  readonly auditEvents: AuditEvent[] = [];
  private readonly accounts = new Map<string, BucketState>();
  private readonly ips = new Map<string, BucketState>();

  async attempt(accountKey: string, ipKey: string, nowMs: number): Promise<AttemptDecision> {
    const { decision, account, ip } = evaluateAttempt(
      this.accounts.get(accountKey) ?? freshAccount(nowMs),
      this.ips.get(ipKey) ?? freshIp(nowMs),
      nowMs,
    );
    this.accounts.set(accountKey, account);
    this.ips.set(ipKey, ip);
    return decision;
  }

  async peekAccount(accountKey: string, nowMs: number): Promise<{ consecutiveFailures: number; captchaRequired: boolean }> {
    const account = decayFailures(this.accounts.get(accountKey) ?? freshAccount(nowMs), nowMs);
    return {
      consecutiveFailures: account.consecutiveFailures,
      captchaRequired: account.consecutiveFailures >= AUTH_DEFENCE.captchaAfterFailures,
    };
  }

  async recordFailure(accountKey: string, nowMs: number): Promise<{ consecutiveFailures: number; retryAfterSeconds: number }> {
    const { account, retryAfterSeconds } = applyFailure(this.accounts.get(accountKey) ?? freshAccount(nowMs), nowMs);
    this.accounts.set(accountKey, account);
    return { consecutiveFailures: account.consecutiveFailures, retryAfterSeconds };
  }

  async resetAccount(accountKey: string, nowMs: number): Promise<void> {
    this.accounts.set(accountKey, freshAccount(nowMs));
  }

  async audit(event: AuditEvent): Promise<void> {
    this.auditEvents.push(event);
  }
}

interface BucketRow {
  scope: string;
  tokens: number;
  updated_at: Date;
  consecutive_failures: number;
  next_allowed_at: Date | null;
  last_failure_at: Date | null;
}

function rowToState(row: BucketRow): BucketState {
  return {
    tokens: Number(row.tokens),
    updatedAtMs: row.updated_at.getTime(),
    consecutiveFailures: row.consecutive_failures,
    nextAllowedAtMs: row.next_allowed_at?.getTime() ?? null,
    lastFailureAtMs: row.last_failure_at?.getTime() ?? null,
  };
}

/**
 * Postgres store. attempt() runs in one transaction: both bucket rows are
 * created if absent, locked with SELECT ... FOR UPDATE in a fixed order
 * (account before ip, so concurrent attempts cannot deadlock), evaluated by
 * the same pure policy as the in-memory store, and written back before
 * commit. Parallel requests therefore serialize on the row locks and cannot
 * spend the same token twice. Table: migration 008_auth_defence.sql.
 */
export class PostgresAuthDefenceStore implements AuthDefenceStore {
  constructor(private readonly pool: Pool) {}

  async attempt(accountKey: string, ipKey: string, nowMs: number): Promise<AttemptDecision> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.ensureRow(client, 'account', accountKey, AUTH_DEFENCE.accountBucketCapacity, nowMs);
      await this.ensureRow(client, 'ip', ipKey, AUTH_DEFENCE.ipBucketCapacity, nowMs);
      const account = await this.lockRow(client, 'account', accountKey);
      const ip = await this.lockRow(client, 'ip', ipKey);
      const { decision, account: nextAccount, ip: nextIp } = evaluateAttempt(account, ip, nowMs);
      await this.writeRow(client, 'account', accountKey, nextAccount);
      await this.writeRow(client, 'ip', ipKey, nextIp);
      await client.query('COMMIT');
      return decision;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async peekAccount(accountKey: string, nowMs: number): Promise<{ consecutiveFailures: number; captchaRequired: boolean }> {
    const result = await this.pool.query<BucketRow>(
      `SELECT scope, tokens, updated_at, consecutive_failures, next_allowed_at, last_failure_at
       FROM auth_defence_buckets WHERE scope = 'account' AND key_hash = $1`,
      [Buffer.from(accountKey, 'hex')],
    );
    const account = decayFailures(result.rows[0] ? rowToState(result.rows[0]) : freshAccount(nowMs), nowMs);
    return {
      consecutiveFailures: account.consecutiveFailures,
      captchaRequired: account.consecutiveFailures >= AUTH_DEFENCE.captchaAfterFailures,
    };
  }

  async recordFailure(accountKey: string, nowMs: number): Promise<{ consecutiveFailures: number; retryAfterSeconds: number }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await this.ensureRow(client, 'account', accountKey, AUTH_DEFENCE.accountBucketCapacity, nowMs);
      const current = await this.lockRow(client, 'account', accountKey);
      const { account, retryAfterSeconds } = applyFailure(current, nowMs);
      await this.writeRow(client, 'account', accountKey, account);
      await client.query('COMMIT');
      return { consecutiveFailures: account.consecutiveFailures, retryAfterSeconds };
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async resetAccount(accountKey: string, nowMs: number): Promise<void> {
    await this.pool.query(
      `INSERT INTO auth_defence_buckets
         (scope, key_hash, tokens, updated_at, consecutive_failures, next_allowed_at, last_failure_at)
       VALUES ('account', $1, $2, to_timestamp($3 / 1000.0), 0, NULL, NULL)
       ON CONFLICT (scope, key_hash) DO UPDATE SET
         tokens = EXCLUDED.tokens, updated_at = EXCLUDED.updated_at,
         consecutive_failures = 0, next_allowed_at = NULL, last_failure_at = NULL`,
      [Buffer.from(accountKey, 'hex'), AUTH_DEFENCE.accountBucketCapacity, nowMs],
    );
  }

  async audit(event: AuditEvent): Promise<void> {
    await this.pool.query(
      `INSERT INTO auth_audit_log (event_type, scope, account_key_hash, masked_email, ip, outcome)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [event.eventType, event.scope, Buffer.from(event.accountKeyHash, 'hex'), event.maskedEmail, event.ip, event.outcome],
    );
  }

  /** Bounded retention: idle buckets after a day, audit rows after 90 days. */
  async cleanup(): Promise<void> {
    await this.pool.query(
      `DELETE FROM auth_defence_buckets WHERE updated_at < now() - interval '1 day'`,
    );
    await this.pool.query(
      `DELETE FROM auth_audit_log WHERE created_at < now() - interval '90 days'`,
    );
  }

  private async ensureRow(
    client: PoolClient,
    scope: 'account' | 'ip',
    key: string,
    capacity: number,
    nowMs: number,
  ): Promise<void> {
    await client.query(
      `INSERT INTO auth_defence_buckets (scope, key_hash, tokens, updated_at)
       VALUES ($1, $2, $3, to_timestamp($4 / 1000.0))
       ON CONFLICT (scope, key_hash) DO NOTHING`,
      [scope, Buffer.from(key, 'hex'), capacity, nowMs],
    );
  }

  private async lockRow(client: PoolClient, scope: 'account' | 'ip', key: string): Promise<BucketState> {
    const result = await client.query<BucketRow>(
      `SELECT scope, tokens, updated_at, consecutive_failures, next_allowed_at, last_failure_at
       FROM auth_defence_buckets WHERE scope = $1 AND key_hash = $2 FOR UPDATE`,
      [scope, Buffer.from(key, 'hex')],
    );
    return rowToState(result.rows[0]);
  }

  private async writeRow(
    client: PoolClient,
    scope: 'account' | 'ip',
    key: string,
    state: BucketState,
  ): Promise<void> {
    await client.query(
      `UPDATE auth_defence_buckets SET
         tokens = $3, updated_at = to_timestamp($4 / 1000.0),
         consecutive_failures = $5,
         next_allowed_at = CASE WHEN $6::bigint IS NULL THEN NULL ELSE to_timestamp($6 / 1000.0) END,
         last_failure_at = CASE WHEN $7::bigint IS NULL THEN NULL ELSE to_timestamp($7 / 1000.0) END
       WHERE scope = $1 AND key_hash = $2`,
      [
        scope,
        Buffer.from(key, 'hex'),
        state.tokens,
        state.updatedAtMs,
        state.consecutiveFailures,
        state.nextAllowedAtMs,
        state.lastFailureAtMs,
      ],
    );
  }
}

export interface AuthDefenceOptions {
  env?: Record<string, string | undefined>;
  fetchFn?: typeof fetch;
  now?: () => number;
}

export interface LoginAttemptContext {
  scope: LoginScope;
  /** Normalized identity the account bucket follows, e.g. "tenant-slug:email". */
  identifier: string;
  email: string;
  ip: string;
  captchaToken?: string;
}

const GENERIC_THROTTLE_MESSAGE = 'Too many sign-in attempts. Please wait before trying again.';
const GENERIC_CAPTCHA_MESSAGE = 'Additional verification is required before signing in.';
const GENERIC_CREDENTIALS_MESSAGE = 'Invalid credentials';

export class AuthDefence {
  private readonly env: Record<string, string | undefined>;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => number;

  constructor(
    private readonly store: AuthDefenceStore,
    options: AuthDefenceOptions = {},
  ) {
    this.env = options.env ?? process.env;
    this.fetchFn = options.fetchFn ?? fetch;
    this.now = options.now ?? Date.now;
  }

  /** Turnstile step-up is dormant until the server secret is configured. */
  turnstileConfigured(): boolean {
    return Boolean(this.env.TURNSTILE_SECRET_KEY?.trim());
  }

  /**
   * Runs one credential check behind the defence layers. `authenticate`
   * resolves { ok: true, value } on success and { ok: false } on bad
   * credentials (unknown account and wrong password must look identical to
   * the caller — the credential services already dummy-verify unknown
   * accounts). Any other error from `authenticate` propagates untouched and
   * is not counted as a failure.
   */
  async attemptLogin<T>(
    context: LoginAttemptContext,
    authenticate: () => Promise<{ ok: true; value: T } | { ok: false; value?: never }>,
  ): Promise<T> {
    const accountKey = accountKeyFor(context.scope, context.identifier);
    const ipKey = ipKeyFor(context.ip);
    const auditBase = {
      scope: context.scope,
      accountKeyHash: accountKey,
      maskedEmail: maskEmail(context.email),
      ip: context.ip,
    };
    const captchaConfigured = this.turnstileConfigured();
    const token = context.captchaToken?.trim() ? context.captchaToken.trim() : undefined;

    // Cheap early reject: captcha already required but no token supplied.
    // This consumes no bucket tokens, so it cannot be used to drain a
    // victim's bucket. The atomic attempt() below re-checks everything.
    if (captchaConfigured && !token) {
      const peek = await this.store.peekAccount(accountKey, this.now());
      if (peek.captchaRequired) {
        await this.audit({ ...auditBase, eventType: 'captcha_required', outcome: 'token_missing' });
        throw new LoginDefenceError({
          statusCode: 401,
          code: 'captcha_required',
          message: GENERIC_CAPTCHA_MESSAGE,
          captchaRequired: true,
        });
      }
    }

    const decision = await this.store.attempt(accountKey, ipKey, this.now());
    if (!decision.allowed) {
      await this.audit({
        ...auditBase,
        eventType: 'login_throttled',
        outcome: decision.reason ?? 'throttled',
      });
      throw new LoginDefenceError({
        statusCode: 429,
        code: 'too_many_attempts',
        message: GENERIC_THROTTLE_MESSAGE,
        retryAfterSeconds: decision.retryAfterSeconds,
        captchaRequired: decision.captchaRequired,
      });
    }

    if (decision.captchaRequired && captchaConfigured) {
      if (!token) {
        await this.audit({ ...auditBase, eventType: 'captcha_required', outcome: 'token_missing' });
        throw new LoginDefenceError({
          statusCode: 401,
          code: 'captcha_required',
          message: GENERIC_CAPTCHA_MESSAGE,
          captchaRequired: true,
        });
      }
      const verdict = await this.verifyTurnstile(token, context.ip);
      if (verdict !== 'valid') {
        // Password was never checked, so this does not add a failure or
        // extend backoff; the bucket token spent above rate-limits retries.
        await this.audit({ ...auditBase, eventType: 'captcha_failed', outcome: verdict });
        throw new LoginDefenceError({
          statusCode: 401,
          code: 'captcha_failed',
          message: GENERIC_CAPTCHA_MESSAGE,
          captchaRequired: true,
        });
      }
    }

    const result = await authenticate();
    if (result.ok) {
      await this.store.resetAccount(accountKey, this.now());
      await this.audit({ ...auditBase, eventType: 'login_succeeded', outcome: 'ok' });
      return result.value;
    }

    const failure = await this.store.recordFailure(accountKey, this.now());
    await this.audit({ ...auditBase, eventType: 'login_failed', outcome: 'invalid_credentials' });
    throw new LoginDefenceError({
      statusCode: 401,
      code: 'invalid_credentials',
      message: GENERIC_CREDENTIALS_MESSAGE,
      retryAfterSeconds: failure.retryAfterSeconds,
      captchaRequired: failure.consecutiveFailures >= AUTH_DEFENCE.captchaAfterFailures,
    });
  }

  /**
   * Cloudflare siteverify. Fails closed when configured: an unreachable or
   * erroring verifier rejects the attempt (backoff/buckets still bound the
   * wait, and failure memory decays after a day). The secret and token are
   * sent only to Cloudflare and never logged.
   */
  private async verifyTurnstile(token: string, ip: string): Promise<'valid' | 'invalid' | 'verify_error'> {
    const secret = this.env.TURNSTILE_SECRET_KEY?.trim();
    if (!secret) return 'verify_error';
    const body = new URLSearchParams({ secret, response: token });
    if (ip && ip !== 'unknown') body.set('remoteip', ip);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const response = await this.fetchFn('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
        signal: controller.signal,
      });
      if (!response.ok) return 'verify_error';
      const payload: unknown = await response.json().catch(() => undefined);
      const success = typeof payload === 'object' && payload !== null && 'success' in payload
        ? (payload as { success?: unknown }).success
        : undefined;
      return success === true ? 'valid' : 'invalid';
    } catch {
      return 'verify_error';
    } finally {
      clearTimeout(timer);
    }
  }

  private async audit(event: AuditEvent): Promise<void> {
    // Audit must never break sign-in; a failed insert is reported, not thrown.
    try {
      await this.store.audit(event);
    } catch (error) {
      console.error('Auth audit log write failed:', error instanceof Error ? error.message : 'unknown error');
    }
  }
}
