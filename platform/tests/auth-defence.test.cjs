// Auth defence: token buckets + exponential backoff + Turnstile step-up.
// Mocked clock and mocked siteverify only — no network, no real keys.
// Invariants: no hard lockout (max wait 60s), account bucket follows the
// account across rotating IPs, IP bucket catches spraying, captcha is
// dormant without env, unknown account == wrong password, and parallel
// requests cannot race past the buckets. See docs/AUTH-DEFENCE.md.
const test = require('node:test');
const assert = require('node:assert/strict');
const argon2 = require('argon2');
const {
  AUTH_DEFENCE,
  AuthDefence,
  InMemoryAuthDefenceStore,
  LoginDefenceError,
  PostgresAuthDefenceStore,
  accountKeyFor,
  backoffSeconds,
  maskEmail,
} = require('../services/auth/dist/auth-defence.js');
const { AuthService } = require('../services/auth/dist/auth.service.js');

const FAKE_SECRET = 'fake-turnstile-secret-not-real';

function harness(options = {}) {
  let nowMs = 1_700_000_000_000;
  const store = new InMemoryAuthDefenceStore();
  const fetchCalls = [];
  const defence = new AuthDefence(store, {
    env: options.env ?? {},
    now: () => nowMs,
    fetchFn: options.fetchFn ?? (async (url, init) => {
      fetchCalls.push({ url, init });
      const body = new URLSearchParams(init.body);
      return {
        ok: true,
        json: async () => ({ success: body.get('response') === 'valid-token' }),
      };
    }),
  });
  return {
    store,
    defence,
    fetchCalls,
    advanceSeconds(seconds) { nowMs += seconds * 1000; },
    nowMs: () => nowMs,
  };
}

async function tryLogin(defence, { identifier = 'shop:owner@example.test', email = 'owner@example.test', ip = '203.0.113.10', token, ok = false, counter } = {}) {
  try {
    const value = await defence.attemptLogin(
      { scope: 'login', identifier, email, ip, captchaToken: token },
      async () => {
        if (counter) counter.calls += 1;
        return ok ? { ok: true, value: 'session' } : { ok: false };
      },
    );
    return { ok: true, value };
  } catch (error) {
    assert.ok(error instanceof LoginDefenceError, `expected LoginDefenceError, got ${error}`);
    return {
      ok: false,
      statusCode: error.statusCode,
      code: error.code,
      message: error.message,
      retryAfterSeconds: error.retryAfterSeconds,
      captchaRequired: error.captchaRequired,
    };
  }
}

/** Fails n times, waiting out each backoff, from rotating IPs by default. */
async function failTimes(h, n, overrides = {}) {
  const results = [];
  for (let i = 0; i < n; i += 1) {
    const result = await tryLogin(h.defence, { ip: `203.0.113.${10 + i}`, ...overrides });
    results.push(result);
    if (result.retryAfterSeconds) h.advanceSeconds(result.retryAfterSeconds);
  }
  return results;
}

test('backoff waits double 1,2,4,8,... and cap at 60s', async () => {
  assert.deepEqual([1, 2, 3, 4, 5, 6, 7, 8, 20].map(backoffSeconds), [1, 2, 4, 8, 16, 32, 60, 60, 60]);

  const h = harness();
  const waits = [];
  for (let i = 0; i < 8; i += 1) {
    const result = await tryLogin(h.defence, { ip: `198.51.100.${i}` });
    assert.equal(result.code, 'invalid_credentials');
    waits.push(result.retryAfterSeconds);
    // Immediate retry is throttled with the same wait, consuming nothing.
    const throttled = await tryLogin(h.defence, { ip: `198.51.100.${100 + i}` });
    assert.equal(throttled.statusCode, 429);
    assert.equal(throttled.code, 'too_many_attempts');
    assert.equal(throttled.retryAfterSeconds, result.retryAfterSeconds);
    h.advanceSeconds(result.retryAfterSeconds);
    // Let the account bucket refill one token so backoff stays the binding limit.
    h.advanceSeconds(60);
  }
  assert.deepEqual(waits, [1, 2, 4, 8, 16, 32, 60, 60]);
});

test('rotating-IP attack: account bucket throttles one account across many IPs', async () => {
  const h = harness();
  const counter = { calls: 0 };
  // 5 failures, each from a fresh IP, waiting out backoff but not bucket refill.
  for (let i = 0; i < 5; i += 1) {
    const result = await tryLogin(h.defence, { ip: `192.0.2.${i}`, counter });
    assert.equal(result.code, 'invalid_credentials');
    h.advanceSeconds(result.retryAfterSeconds);
  }
  assert.equal(counter.calls, 5);
  // 6th attempt from yet another IP: account bucket (5 tokens, 1/min) is empty.
  const throttled = await tryLogin(h.defence, { ip: '192.0.2.250', counter });
  assert.equal(throttled.statusCode, 429);
  assert.equal(counter.calls, 5, 'password must not be checked once throttled');
  const audit = h.store.auditEvents.at(-1);
  assert.equal(audit.eventType, 'login_throttled');
  assert.equal(audit.outcome, 'account-bucket');
  // After a minute one token has refilled and an attempt is allowed again.
  h.advanceSeconds(61);
  const allowed = await tryLogin(h.defence, { ip: '192.0.2.251', counter });
  assert.equal(allowed.code, 'invalid_credentials');
  assert.equal(counter.calls, 6);
});

test('password spraying: IP bucket throttles one IP across many accounts', async () => {
  const h = harness();
  const counter = { calls: 0 };
  for (let i = 0; i < AUTH_DEFENCE.ipBucketCapacity; i += 1) {
    const result = await tryLogin(h.defence, {
      identifier: `shop:user${i}@example.test`,
      email: `user${i}@example.test`,
      ip: '203.0.113.99',
      counter,
    });
    assert.equal(result.code, 'invalid_credentials');
  }
  assert.equal(counter.calls, 20);
  const throttled = await tryLogin(h.defence, {
    identifier: 'shop:another@example.test',
    email: 'another@example.test',
    ip: '203.0.113.99',
    counter,
  });
  assert.equal(throttled.statusCode, 429);
  assert.equal(counter.calls, 20);
  assert.equal(h.store.auditEvents.at(-1).outcome, 'ip-bucket');
  // A different IP is unaffected; the spraying IP refills 1 token / 6s.
  const otherIp = await tryLogin(h.defence, {
    identifier: 'shop:another@example.test',
    email: 'another@example.test',
    ip: '203.0.113.100',
    counter,
  });
  assert.equal(otherIp.code, 'invalid_credentials');
  h.advanceSeconds(6);
  const refilled = await tryLogin(h.defence, {
    identifier: 'shop:third@example.test',
    email: 'third@example.test',
    ip: '203.0.113.99',
    counter,
  });
  assert.equal(refilled.code, 'invalid_credentials');
});

test('successful login resets account bucket, failures and backoff', async () => {
  const h = harness();
  await failTimes(h, 3);
  const success = await tryLogin(h.defence, { ok: true });
  assert.equal(success.ok, true);
  const peek = await h.store.peekAccount(accountKeyFor('login', 'shop:owner@example.test'), h.nowMs());
  assert.equal(peek.consecutiveFailures, 0);
  assert.equal(peek.captchaRequired, false);
  // Next failure starts again at a 1s wait, and the bucket is full (5 tries).
  const counter = { calls: 0 };
  for (let i = 0; i < 5; i += 1) {
    const result = await tryLogin(h.defence, { ip: `203.0.113.${50 + i}`, counter });
    assert.equal(result.code, 'invalid_credentials');
    if (i === 0) assert.equal(result.retryAfterSeconds, 1);
    h.advanceSeconds(result.retryAfterSeconds);
  }
  assert.equal(counter.calls, 5);
});

test('no hard lockout: correct password works after the capped wait, however many failures', async () => {
  const h = harness();
  for (let i = 0; i < 12; i += 1) {
    const result = await tryLogin(h.defence, { ip: `198.51.100.${i}` });
    assert.equal(result.code, 'invalid_credentials');
    assert.ok(result.retryAfterSeconds <= 60, 'wait must never exceed the 60s cap');
    h.advanceSeconds(Math.max(result.retryAfterSeconds, 61)); // wait + bucket refill
  }
  const success = await tryLogin(h.defence, { ok: true, ip: '198.51.100.200' });
  assert.equal(success.ok, true);
});

test('captcha step-up after 3 failures when Turnstile is configured', async () => {
  const h = harness({ env: { TURNSTILE_SECRET_KEY: FAKE_SECRET } });
  const counter = { calls: 0 };
  const failures = await failTimes(h, 3, { counter });
  assert.equal(failures[2].captchaRequired, true, 'third failure must flag captcha for the next attempt');
  assert.equal(counter.calls, 3);
  assert.equal(h.fetchCalls.length, 0, 'no siteverify before the threshold');

  // No token: rejected before the password check, no siteverify call.
  const missing = await tryLogin(h.defence, { counter });
  assert.equal(missing.statusCode, 401);
  assert.equal(missing.code, 'captcha_required');
  assert.equal(missing.captchaRequired, true);
  assert.equal(counter.calls, 3);
  assert.equal(h.fetchCalls.length, 0);

  // Invalid token: siteverify rejects, password still not checked, and the
  // failure count does not grow (captcha failure is not a password failure).
  const invalid = await tryLogin(h.defence, { token: 'bogus-token', counter });
  assert.equal(invalid.code, 'captcha_failed');
  assert.equal(counter.calls, 3);
  assert.equal(h.fetchCalls.length, 1);
  assert.match(h.fetchCalls[0].url, /challenges\.cloudflare\.com\/turnstile\/v0\/siteverify/);
  const peek = await h.store.peekAccount(accountKeyFor('login', 'shop:owner@example.test'), h.nowMs());
  assert.equal(peek.consecutiveFailures, 3);

  // Valid token + wrong password: credential check runs and failure grows.
  const wrongPassword = await tryLogin(h.defence, { token: 'valid-token', counter });
  assert.equal(wrongPassword.code, 'invalid_credentials');
  assert.equal(counter.calls, 4);
  h.advanceSeconds(wrongPassword.retryAfterSeconds);

  // Valid token + correct password: success resets everything. (Wait for a
  // bucket token to refill first: 3 failures + 2 captcha attempts spent 5.)
  h.advanceSeconds(61);
  const success = await tryLogin(h.defence, { token: 'valid-token', ok: true, counter });
  assert.equal(success.ok, true);
  const after = await tryLogin(h.defence, { counter });
  assert.equal(after.code, 'invalid_credentials');
  assert.equal(after.captchaRequired, false);
});

test('captcha is dormant without env: login works with backoff only', async () => {
  const h = harness({ env: {} });
  const counter = { calls: 0 };
  await failTimes(h, 4, { counter });
  const result = await tryLogin(h.defence, { ok: true, counter });
  assert.equal(result.ok, true);
  assert.equal(h.fetchCalls.length, 0, 'siteverify must never be called when dormant');
});

test('captcha verifier outage fails closed but stays bounded', async () => {
  const h = harness({
    env: { TURNSTILE_SECRET_KEY: FAKE_SECRET },
    fetchFn: async () => { throw new Error('network down'); },
  });
  await failTimes(h, 3);
  const result = await tryLogin(h.defence, { token: 'valid-token' });
  assert.equal(result.code, 'captcha_failed');
  assert.equal(h.store.auditEvents.at(-1).outcome, 'verify_error');
});

test('failure memory decays after a quiet day (misconfiguration cannot lock out forever)', async () => {
  const h = harness({ env: { TURNSTILE_SECRET_KEY: FAKE_SECRET } });
  await failTimes(h, 3);
  h.advanceSeconds(24 * 60 * 60 + 1);
  const result = await tryLogin(h.defence, { ok: true });
  assert.equal(result.ok, true);
});

test('parallel requests cannot race past the account bucket', async () => {
  const h = harness();
  const counter = { calls: 0 };
  const results = await Promise.all(
    Array.from({ length: 50 }, (_, i) => tryLogin(h.defence, { ip: `192.0.2.${i}`, counter })),
  );
  assert.equal(counter.calls, AUTH_DEFENCE.accountBucketCapacity);
  assert.equal(results.filter((r) => r.code === 'invalid_credentials').length, 5);
  assert.equal(results.filter((r) => r.statusCode === 429).length, 45);
});

test('parallel spraying cannot race past the IP bucket', async () => {
  const h = harness();
  const counter = { calls: 0 };
  const results = await Promise.all(
    Array.from({ length: 50 }, (_, i) => tryLogin(h.defence, {
      identifier: `shop:spray${i}@example.test`,
      email: `spray${i}@example.test`,
      ip: '203.0.113.7',
      counter,
    })),
  );
  assert.equal(counter.calls, AUTH_DEFENCE.ipBucketCapacity);
  assert.equal(results.filter((r) => r.statusCode === 429).length, 30);
});

test('audit log records masked email, IP and outcome — never secrets', async () => {
  const h = harness({ env: { TURNSTILE_SECRET_KEY: FAKE_SECRET } });
  await failTimes(h, 3);
  await tryLogin(h.defence, {}); // captcha_required
  await tryLogin(h.defence, { token: 'bogus-token' }); // captcha_failed
  await tryLogin(h.defence, { token: 'valid-token', ok: true }); // success

  const types = h.store.auditEvents.map((e) => e.eventType);
  assert.deepEqual(types, [
    'login_failed', 'login_failed', 'login_failed',
    'captcha_required', 'captcha_failed', 'login_succeeded',
  ]);
  for (const event of h.store.auditEvents) {
    assert.equal(event.maskedEmail, 'o***@example.test');
    assert.ok(event.ip);
    assert.match(event.accountKeyHash, /^[0-9a-f]{64}$/);
  }
  const serialized = JSON.stringify(h.store.auditEvents);
  assert.ok(!serialized.includes(FAKE_SECRET));
  assert.ok(!serialized.includes('bogus-token'));
  assert.ok(!serialized.includes('valid-token'));
  assert.ok(!serialized.includes('owner@example.test'), 'raw email must not be audited');
});

test('account keys are normalized hashes, scoped per login type', () => {
  assert.equal(
    accountKeyFor('login', ' Shop:Owner@Example.Test '),
    accountKeyFor('login', 'shop:owner@example.test'),
  );
  assert.notEqual(
    accountKeyFor('login', 'shop:owner@example.test'),
    accountKeyFor('admin-login', 'owner@example.test'),
  );
  assert.equal(maskEmail('Owner@Example.Test'), 'o***@example.test');
  assert.equal(maskEmail('not-an-email'), '***');
});

test('enumeration: unknown account and wrong password are indistinguishable', async () => {
  const passwordHash = await argon2.hash('correct-password', {
    type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1,
  });
  const knownRow = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    tenant_id: '6ba7b810-9dad-41d1-80b4-00c04fd430c8',
    tenant_status: 'active',
    business_type: 'furniture',
    email: 'owner@example.test',
    display_name: 'Owner',
    password_hash: passwordHash,
    role: 'owner',
    user_status: 'active',
    subscription_status: 'trialing',
    subscription_access_until: new Date(Date.now() + 3600_000),
    feature_codes: [],
    max_users: 1,
    active_user_count: 1,
  };
  const database = {
    pool: {
      query: async (sql, params = []) => {
        if (sql.includes('FROM users u')) {
          return { rows: params[1] === 'owner@example.test' ? [knownRow] : [] };
        }
        if (sql.includes('UPDATE users')) return { rows: [{ tenant_id: knownRow.tenant_id }] };
        return { rows: [] };
      },
    },
  };
  const service = new AuthService(database, { createAccessToken: async () => 'token' });

  const wrongPassword = await service.login('shop', 'owner@example.test', 'wrong-password')
    .then(() => null, (error) => error);
  const unknownAccount = await service.login('shop', 'ghost@example.test', 'wrong-password')
    .then(() => null, (error) => error);
  const unknownTenant = await service.login('no-such-shop', 'owner@example.test', 'wrong-password')
    .then(() => null, (error) => error);

  for (const error of [wrongPassword, unknownAccount, unknownTenant]) {
    assert.equal(error.getStatus(), 401);
    assert.equal(error.message, 'Invalid credentials');
  }

  // Defence layer: failure sequence (waits + captcha flag) is identical for
  // an identifier that has never existed.
  const h = harness({ env: { TURNSTILE_SECRET_KEY: FAKE_SECRET } });
  const ghost = await failTimes(h, 3, {
    identifier: 'shop:ghost@example.test', email: 'ghost@example.test',
  });
  assert.deepEqual(ghost.map((r) => [r.code, r.retryAfterSeconds, r.captchaRequired]), [
    ['invalid_credentials', 1, false],
    ['invalid_credentials', 2, false],
    ['invalid_credentials', 4, true],
  ]);
});

test('postgres store: attempt is one transaction with row locks and hashed keys', async () => {
  const queries = [];
  const row = (scope) => ({
    scope,
    tokens: scope === 'account' ? 5 : 20,
    updated_at: new Date(1_700_000_000_000),
    consecutive_failures: 0,
    next_allowed_at: null,
    last_failure_at: null,
  });
  const client = {
    query: async (sql, params = []) => {
      queries.push({ sql, params });
      if (sql.includes('FOR UPDATE')) return { rows: [row(params[0])] };
      return { rows: [] };
    },
    release: () => {},
  };
  const pool = { connect: async () => client, query: async () => ({ rows: [] }) };
  const store = new PostgresAuthDefenceStore(pool);
  const decision = await store.attempt(
    accountKeyFor('login', 'shop:owner@example.test'),
    accountKeyFor('login', 'ip:203.0.113.10'),
    1_700_000_000_000,
  );
  assert.equal(decision.allowed, true);
  const sql = queries.map((q) => q.sql);
  assert.equal(sql[0], 'BEGIN');
  assert.equal(sql.at(-1), 'COMMIT');
  assert.equal(sql.filter((s) => s.includes('FOR UPDATE')).length, 2);
  assert.equal(sql.filter((s) => s.includes('ON CONFLICT (scope, key_hash) DO NOTHING')).length, 2);
  for (const query of queries) {
    assert.ok(!query.sql.includes('owner@example.test'));
    assert.ok(!query.sql.includes('203.0.113.10'));
    for (const param of query.params) {
      if (Buffer.isBuffer(param)) assert.equal(param.length, 32);
      if (typeof param === 'string') {
        assert.ok(!param.includes('owner@example.test') && !param.includes('203.0.113.10'));
      }
    }
  }
});
