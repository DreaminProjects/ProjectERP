# ProjectERP auth defence

Login protection for the two credential endpoints — tenant login
(`POST /api/v1/auth/login`) and platform-admin login
(`POST /api/v1/auth/billing/admin/login`). There is no self-registration or
forgot-password endpoint in ProjectERP today; when one is added it must go
through the same `AuthDefence.attemptLogin` wrapper.

Design goal: make online password guessing slow and expensive **without ever
hard-locking a legitimate user out**. The longest forced wait is 60 seconds.

## Layers (in order, every attempt)

| Layer | Threshold | What it stops |
|---|---|---|
| Per-account exponential backoff | After failure *n*, next attempt allowed after 1s, 2s, 4s, 8s, 16s, 32s, then capped at **60s**. Early attempts get `429` + `Retry-After` and consume nothing. | Fast guessing against one account; hammering cannot extend the wait. |
| Account token bucket | Capacity **5**, refills **1 token / 60s**. Key = SHA-256 of `login:<tenant-slug>:<email>` (admin: `admin-login:<email>`), normalized lowercase. | Rotating-IP / botnet guessing against one account — the bucket follows the account, not the IP. |
| IP token bucket | Capacity **20**, refills **1 token / 6s** (10/min sustained). Key = SHA-256 of the client IP. | Password spraying: one IP trying a few passwords against many accounts. |
| Turnstile step-up | After **3 consecutive failures**, a valid Cloudflare Turnstile token is required before the password is checked — **only if configured** (see below). | Automated guessing that survives throttling. |
| Outer IP fixed window (pre-existing) | 60 requests / minute / IP across all auth routes (login, refresh, logout, activation, admin login). Kept unchanged. | General auth-endpoint flooding. |

Details that matter:

- **Buckets are consumed atomically before the password is checked**, in one
  Postgres transaction with `SELECT ... FOR UPDATE` row locks
  (`auth_defence_buckets`, migration `008_auth_defence.sql`). Parallel
  requests serialize on the locks and cannot spend the same token twice.
- **Success resets** the account bucket to full and clears the failure count
  and backoff. The IP bucket is *not* reset by a success, so one valid
  account cannot refill a spraying budget.
- **No hard lockout.** The old 30-minute account lock after 5 failures was
  removed; migration 008 clears any lock still in force. A correct password
  always works after at most the 60s capped wait (plus a solved captcha when
  Turnstile is on).
- **Captcha failures are not password failures**: they don't increase the
  failure count or backoff (the password was never checked), but the bucket
  token spent on the attempt rate-limits captcha retries. A missing token is
  rejected before any token is spent, so it can't be used to drain a
  victim's bucket.
- **Failure memory decays after 24 quiet hours**, so even a Turnstile
  misconfiguration (secret set, site key missing) cannot lock anyone out
  permanently.
- **Enumeration resistance**: unknown tenant/email and wrong password return
  the identical generic `401 Invalid credentials`; unknown accounts verify
  against a dummy Argon2id hash so timing matches. Backoff/captcha state is
  keyed by the *submitted* identifier, so its behaviour is identical for
  accounts that don't exist.
- **Audit log** (`auth_audit_log`, 90-day retention): `login_succeeded`,
  `login_failed`, `login_throttled`, `captcha_required`, `captcha_failed`
  with masked email (`o***@example.com`), account-key hash, IP and outcome.
  Passwords and captcha tokens are never stored or logged. Idle bucket rows
  are deleted after a day.
- Responses carry a machine-readable `code` (`invalid_credentials`,
  `too_many_attempts`, `captcha_required`, `captcha_failed`),
  `captchaRequired`, and `retryAfterSeconds` + `Retry-After` header when a
  wait applies. The web client shows the exact wait and renders the
  Turnstile widget only when the server asks for it.

The old fixed account window (10 attempts / 15 min) was **subsumed** by the
account bucket + backoff + captcha: it could hard-block a legitimate user
for up to 15 minutes even after solving a captcha, which contradicts the
no-hard-lockout rule. Burst allowance dropped from 10 to 5; sustained
guessing is bounded by 1 attempt/minute *and* the 60s backoff cap *and*
captcha after 3 failures.

## Turnstile setup (optional, free)

Captcha is **dormant until both keys are set**. With no keys, login works
with buckets + backoff only. Set both or neither — secret without site key
means users who fail 3 times can't solve a widget that never renders (they
recover after the 24h decay, but don't do this to yourself).

1. Go to the Cloudflare dashboard → **Turnstile** → **Add widget**.
2. Name it e.g. `ProjectERP login`. Add every hostname the web app is served
   from (your production domain; add `localhost` too if you want to test
   locally). Widget mode: **Managed** (recommended).
3. Cloudflare shows a **Site Key** (public) and a **Secret Key** (private).
4. Set environment variables — never paste either key into chat or GitHub:
   - **Web frontend (build time)**: `VITE_TURNSTILE_SITE_KEY=<site key>`
     - Local Docker: put it in `platform/.env`, then rebuild the web image
       (`docker compose up --build web`) — it is baked into the bundle.
     - Vercel: Project → Settings → Environment Variables → add
       `VITE_TURNSTILE_SITE_KEY`, then redeploy.
   - **Auth service (server only)**: `TURNSTILE_SECRET_KEY=<secret key>`
     - Local Docker: put it in `platform/.env`, restart the auth service.
     - Render: auth service → Environment → add `TURNSTILE_SECRET_KEY`,
       then redeploy.
5. Verify: sign in with a wrong password 3 times (waiting out the short
   backoff between tries). The 4th attempt should show the Turnstile widget
   and require solving it. A correct password then signs in and resets the
   counter.

Notes:

- The site key is public by design; the secret key must only ever exist in
  the auth service environment. If the secret leaks, rotate it in the
  Cloudflare dashboard (Turnstile → your widget → Settings) and update the
  auth service env.
- Server verification calls Cloudflare `siteverify` with a 5s timeout and
  **fails closed**: if Cloudflare is unreachable, captcha-gated attempts are
  rejected (bounded by backoff/decay as above) rather than let through.
- The web nginx CSP allows scripts/frames/connections to
  `https://challenges.cloudflare.com` only, for the widget.

## Deployment

- Run auth migrations before starting the new auth service (compose already
  does this via `auth-migrate`; on Render run the migrate command / job
  first). Migration `008_auth_defence.sql` is idempotent
  (`CREATE TABLE IF NOT EXISTS`) and clears legacy lockouts. The runtime
  service role has no DDL rights, so tables are *not* created at runtime.
- No new paid services: Postgres already runs the platform; Turnstile's free
  tier covers this use.

## Redis migration path (later, if ever needed)

All state access goes through the `AuthDefenceStore` interface in
`platform/services/auth/src/auth-defence.ts`; the policy
(`evaluateAttempt`, `applyFailure`, backoff, captcha) is pure and shared.
To move to Redis: implement the same five methods with a Lua script (or
`WATCH`/`MULTI`) so `attempt()` stays atomic, keep the same key hashes and
thresholds, and swap the store constructed in `auth-defence.service.ts`.
Nothing else changes. Postgres row locks are fine at this scale; only move
if login traffic ever makes the auth database a bottleneck.

## What this does and doesn't stop

Does stop / slow down:

- Credential stuffing and brute force against one account, including from
  rotating IPs (account bucket + backoff + captcha).
- Password spraying from one IP across many accounts (IP bucket).
- Parallel-request races against the limits (atomic consume).
- Account enumeration via error message or obvious timing.

Doesn't stop:

- A correct password that was leaked elsewhere and typed in first try
  (use unique passwords; consider MFA later — not in this slice).
- Slow, distributed spraying that stays under every bucket (e.g. 1 attempt
  per account per hour from many IPs) — bounded to a very low rate, and
  visible in `auth_audit_log`, but not zero.
- Phishing, session-token theft, or a compromised database.
- Denial of service against the gateway/host itself (that's the host/CDN
  layer; the outer IP window only covers auth routes).

## Tests

`platform/tests/auth-defence.test.cjs` (mocked clock, mocked siteverify):
backoff progression + cap, rotating-IP account throttling, IP spraying,
success reset, no-hard-lockout, captcha required/invalid/dormant/verifier
outage, 24h decay, parallel races on both buckets, audit contents,
enumeration (unknown vs wrong password), and the Postgres store's
transaction/locking SQL shape. Web tests cover the generic error, dormant
widget, and exact wait message.
