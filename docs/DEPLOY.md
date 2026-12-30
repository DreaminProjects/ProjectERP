# ProjectERP free deployment — Vercel + Render + Neon ($0)

Architecture on free tiers (verified Dec 2026):

- **Frontend**: Vercel (Vite build of `platform/apps/web`). HTTPS included, which
  the microphone/voice assistant requires.
- **Backend**: ONE Render free web service running gateway + auth + catalog +
  inventory + sales in a single container (`platform/Dockerfile.render` +
  supervisor). Five separate services do not fit Render's 750 free
  instance-hours/month per workspace; one service does.
- **Database**: Neon free Postgres — one project, four databases
  (`auth`, `catalog`, `inventory`, `sales`), SSL required. Free plan is about
  1 GB storage and 100 compute-unit-hours/month per project; compute scales
  to zero after ~5 idle minutes and wakes on the next query.
- **Product images (optional)**: Cloudflare R2 free tier via the existing S3
  env vars. Without them, uploads are disabled with a clear message and the
  rest of the catalog works.

Order matters: **Neon → JWT keys → Render → Vercel**. Do not start with
Vercel; the frontend rewrite needs the Render URL. If you are already on the
Vercel import screen, leave that tab open and come back at step 4.

Never paste keys/passwords into chat or GitHub. Every secret below goes
directly into Neon/Render/Vercel environment settings.

---

## Step 1 — Neon database (5 min)

1. neon.tech → sign in → **New Project**: name `projecterp`, Postgres 17/18,
   region **AWS Singapore (ap-southeast-1)** if offered (closest to Nepal).
2. In the project, open **Databases** (or SQL Editor) and create three more
   databases so you have four: `auth`, `catalog`, `inventory`, `sales`.
   SQL Editor equivalent:
   ```sql
   CREATE DATABASE auth; CREATE DATABASE catalog;
   CREATE DATABASE inventory; CREATE DATABASE sales;
   ```
3. Open **Connect** and copy the connection details. You need:
   host, user, password. **Use the direct host** — the one WITHOUT
   `-pooler` in it. Migrations use advisory locks, which need a direct
   connection. (Demo/pilot uses one Neon user owning all four databases;
   separate per-service users are a production hardening step later.)
4. Keep these three values for Step 3: `PGHOST`, `PGUSER`, `PGPASSWORD`.

## Step 2 — JWT keypair (2 min, on your computer)

In a terminal, in a folder that is NOT inside any git repo:

```bash
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:3072 -out auth-jwt-private.pem
openssl pkey -in auth-jwt-private.pem -pubout -out auth-jwt-public.pem
base64 -w0 auth-jwt-private.pem   # -> AUTH_JWT_PRIVATE_KEY value
base64 -w0 auth-jwt-public.pem    # -> GATEWAY_JWT_PUBLIC_KEY value
```

(macOS: use `base64 -i auth-jwt-private.pem | tr -d '\n'`.)
Store the `.pem` files in your password manager / safe place, then delete
the local copies if you like — Render env holds what the server needs.
Rotating later = generate a new pair, update both Render env vars, redeploy
(all existing logins are invalidated).

## Step 3 — Render backend (10 min + first build)

1. render.com → **New → Blueprint** → connect GitHub repo
   `DreaminProjects/ProjectERP`. Render reads `render.yaml` at the repo root
   and proposes one free Docker web service `projecterp-api`, region
   Singapore, health check `/health/live`.
2. It prompts for every `sync: false` variable. Fill the required ones:

   | Variable | Value |
   |---|---|
   | `PGHOST` | Neon direct host from Step 1 |
   | `PGUSER` | Neon user |
   | `PGPASSWORD` | Neon password |
   | `AUTH_JWT_PRIVATE_KEY` | base64 private key from Step 2 |
   | `GATEWAY_JWT_PUBLIC_KEY` | base64 public key from Step 2 |

   Leave optional ones blank for now (Turnstile, R2, AI keys — Step 6).
   `PGSSLMODE=require`, `NODE_ENV=production` etc. are preset by the Blueprint.
3. **Apply / Deploy.** First build takes several minutes. On boot the
   container runs all migrations (idempotent — safe on every restart),
   starts the four services, waits for each `/health/ready`, then starts the
   gateway. Logs are prefixed `[auth]`, `[inventory]`, `[gateway]`, …
4. Verify: open `https://projecterp-api.onrender.com/health/live`
   (your exact URL is on the Render service page) → `{"status":"ok"}`.
   `/health/ready` → `{"status":"ready"}` when all services + DB are up.
   First request after idle can take ~1 minute (free spin-down, see Limits).

### Create your owner account (one time)

No default passwords exist. Run the interactive provisioner from your own
computer against Neon (Render free has no shell/one-off jobs):

```bash
git clone https://github.com/DreaminProjects/ProjectERP.git
cd ProjectERP/platform && npm ci && npm run build --workspace @smart-business/auth-service
PGHOST=<neon-host> PGUSER=<neon-user> PGPASSWORD=<neon-password> \
PGDATABASE=auth PGSSLMODE=require \
node services/auth/dist/provision-owner.js
```

Answer the prompts (business name, slug, type, your email, name, strong
password ≥12 chars with upper/lower/number/symbol). Same pattern with
`provision-platform-admin.js` if you want the platform-admin/billing login.

## Step 4 — Vercel frontend (5 min)

1. The frontend already points at the live backend:
   `platform/apps/web/vercel.json` rewrites `/api/*` to
   `https://projecterp-api.onrender.com/api/*` (set 2026-12-23 after the
   Render service went live). If the Render service is ever renamed, update
   that host and push. The rewrite keeps the
   browser same-origin (`/api/...`), so no CORS config and the refresh
   cookie (SameSite=Strict) works.
2. Vercel → **Add New → Project** → import `DreaminProjects/ProjectERP`.
3. **Root Directory: `platform/apps/web`** (click Edit next to Root
   Directory, expand `platform` → `apps` → select `web`). NOT `platform`.
4. Framework preset: **Vite** (auto-detected). Build command and output
   (`dist`) stay default.
5. Environment variables: none required. Optional later:
   `VITE_TURNSTILE_SITE_KEY` (public site key, Step 6).
6. **Deploy.** Open the `*.vercel.app` URL, sign in with the owner account
   from Step 3. Allow microphone permission when testing voice — Vercel's
   HTTPS + the `microphone=(self)` header in `vercel.json` permit it.

## Step 5 — Smoke test checklist

- [ ] `GET /health/live` and `/health/ready` on the Render URL are OK
- [ ] Vercel site loads; owner login works; refresh keeps you signed in
- [ ] Create a product (e.g. Sofa) and a customer (Ram)
- [ ] Assistant chat: type `Ram le 65000 ko sofa kinyo` → sale draft card →
      **Confirm** → sales record saved, stock/balance updated
- [ ] Voice: push-to-talk on your phone browser, same sentence, confirm
- [ ] `aja ko hisab` and `Ram ko baki kati chha?` answer from real data
- [ ] Wrong password 3× → backoff message; correct password still works
      (no hard lockout — see docs/AUTH-DEFENCE.md)

## Step 6 — Optional switch-ons (any time, env only)

- **AI chatbot**: create FRESH Groq/Gemini/Mistral keys (rotate any key ever
  pasted in chat first), set `GROQ_API_KEY` / `GEMINI_API_KEY` /
  `MISTRAL_API_KEY` in Render and `CHAT_ENABLED=true`, redeploy. See
  docs/CHATBOT-AI.md. Deterministic parser works without AI.
- **Turnstile captcha**: Cloudflare → Turnstile → Add widget (Managed,
  hostname = your Vercel domain). `VITE_TURNSTILE_SITE_KEY` in Vercel +
  redeploy FIRST, then `TURNSTILE_SECRET_KEY` in Render. See
  docs/AUTH-DEFENCE.md.
- **Product images on R2**: Cloudflare → R2 → create bucket
  `projecterp-product-images` (separate from Kalpit) → API token scoped
  Object Read & Write to that bucket only. In Render set:
  `PRODUCT_IMAGE_S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com`,
  `PRODUCT_IMAGE_S3_PUBLIC_ENDPOINT` = same value,
  `PRODUCT_IMAGE_S3_REGION=auto`, `PRODUCT_IMAGE_S3_BUCKET=projecterp-product-images`,
  `PRODUCT_IMAGE_S3_ACCESS_KEY`, `PRODUCT_IMAGE_S3_SECRET_KEY`.
  Images are served via short-lived signed URLs, so the bucket stays
  private and no bucket CORS is needed (uploads go through the API).

## Free-tier limits — honest version

- **Vercel Hobby**: 100 deployments/day for the account. On 2026-12-30
  ProjectERP hit `api-deployments-free-per-day` after many branch/preview
  deployments, so production stayed on the previous bundle even though newer
  UI code was merged. `platform/apps/web/vercel.json` therefore sets
  `git.deploymentEnabled` to `{ "**": false, "main": true }`: only pushes to
  `main` auto-deploy; feature-branch and PR preview deployments are disabled.
  Do not use an Ignored Build Step as a quota workaround — a skipped/cancelled
  build still counts as a deployment. If the limit is hit, stop retrying and
  wait for the rolling 24-hour window to reset; then deploy `main` once and
  verify the live bundle before claiming the new UI is live. Batch merges
  where practical so `main` does not spend the daily quota on tiny slices.
- **Render free**: 750 instance-hours/month per workspace (shared with any
  other free services, e.g. Kalpit — one always-awake service ≈ 744h, so
  do not ping both awake 24/7). Spins down after ~15 min without traffic;
  next request waits ~1 minute while it wakes (browser may show a loading
  page / the app may show one failed request — retry). 512 MB RAM shared by
  five Node processes: fine for demo/pilot, not for heavy load. No
  persistent disk — nothing important is stored on disk by design.
- **Neon free**: ~1 GB storage, 100 CU-hours/month; compute sleeps after
  ~5 min idle (wakes in well under a second to a few seconds). Watch usage
  in the Neon console; a busy pilot shop is the signal to upgrade or move.
- **Single container = no high availability.** A crash restarts that process
  with backoff, but the whole backend shares one instance. This is a
  demo/pilot setup, not production HA.
- **Move later with zero rebuild**: Oracle Always Free / ~$5 Hetzner VM →
  run the existing `platform/compose.yaml` (separate containers, per-service
  DB users, MinIO or R2) and point the Vercel rewrite at it. Same images,
  same env names.

## Troubleshooting

- **502 / long first load**: backend waking from spin-down. Wait ~1 min,
  retry. Check Render logs for `[supervisor] gateway live`.
- **Login fails / generic error**: check Render logs `[auth]`; verify
  `PGHOST` is the direct (non-pooler) Neon host and `PGSSLMODE=require`.
  Wrong-password and unknown-account errors are intentionally identical.
- **Migration failure on boot**: logs show `[<service>-migrate]`. Usually
  wrong DB name/password or pooler host. Fix env in Render → Manual Deploy.
  Migrations are idempotent and advisory-locked; re-running is safe.
- **Frontend loads but API calls 404**: the `vercel.json` rewrite host doesn't match the live Render
  service (`projecterp-api.onrender.com`), or Root Directory is `platform` instead of
  `platform/apps/web`. Fix, push, redeploy.
- **Microphone blocked**: must be the HTTPS Vercel URL (not a LAN/IP
  address), and allow mic permission in the browser site settings.
- **Rollback**: Render → service → Deploys → previous deploy → Rollback.
  Vercel → Deployments → previous → Promote. Database migrations are
  forward-only; take a Neon branch/snapshot before risky changes.

### Reset the platform-admin password

Forgot the `/admin` password? Two routes:

1. **Email link** — works only when `RESEND_API_KEY` and `EMAIL_FROM` are
   set in the Render environment. Use "Forgot password?" on `/admin`; the
   response is generic either way, and the link expires in 1 hour.
2. **Local reset script** (works today, no email needed). From your own
   computer, with the Neon `auth` database values from the Neon console
   (never paste the password into chat):

```bash
cd ProjectERP/platform && npm ci && npm run build --workspace @smart-business/auth-service
PGHOST=<neon-host> PGUSER=<neon-user> PGPASSWORD=<neon-password> \
PGDATABASE=auth PGSSLMODE=require \
node services/auth/dist/reset-platform-admin.js
```

Answer the prompts: admin email, then the new password (masked, minimum
12 characters with upper, lower, number, and symbol). All existing admin
sessions are revoked; sign in at `/admin` with the new password.
