# Routing and session security

## Routes
Public: `/`, `/login`, `/request-trial`, `/activate`, `/admin`.
Protected workspace routes are clean pathnames such as `/dashboard`, `/sales`,
`/customers`, `/inventory`, `/purchases`, `/suppliers`, `/custom-orders`,
`/orders`, `/returns`, `/payments-due`, `/accounting`, `/reports`,
`/employees`, `/designations`, `/attendance`, `/leave`, `/holidays`, `/shifts`,
`/payroll`, `/salary-structure`, `/reimbursements`, `/messages`, `/whatsapp`,
`/sms`, `/announcements`, `/settings`, and `/crm`.
Legacy `#/sales`-style links are replaced with the clean pathname. Unknown
paths show a 404 page. Vercel rewrites `/api/*` and `/health/*` to Render first,
then falls back to the SPA for app routes.

Unauthenticated protected routes redirect to `/login?returnTo=<safe-path>`.
Only same-site protected paths are accepted as `returnTo` (no open redirects).
Authenticated visits to `/login` redirect to the safe target or `/dashboard`.
Logout and unrecoverable 401/session expiry clear local state and go to
`/login` (expiry preserves a safe return target).

## Security model
The frontend guard is UX only. There is no secret key in the browser, URL, or
localStorage. Access JWTs are RS256-signed with the server-only
`AUTH_JWT_PRIVATE_KEY` (minimum 2048-bit RSA, fail-closed at startup), live
15 minutes, and are kept in memory only. The gateway verifies signature,
issuer, audience, expiry, tenant, role, permissions, subscription and
entitlements on protected APIs; services scope data by tenant.

Refresh tokens are random, hashed at rest, rotated on every refresh, revoked
on logout/password reset, and transported only in an HttpOnly, Secure
(production), SameSite=Strict cookie scoped to `/api/v1/auth`. Because the
access token is a Bearer header (not a cookie), business APIs are not exposed
to classic CSRF; the refresh cookie's SameSite=Strict + path scope protects
the cookie-authenticated refresh/logout endpoints. Platform-admin sessions use
a separate cookie/token type and `/admin` route.

Sign-in retries only network/502/503/504 failures for up to about 75 seconds
while the free Render instance wakes; credential, captcha and rate-limit
responses are never retried.
