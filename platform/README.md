# Smart Business Nepal platform

This folder contains the Nepal-focused ERP microservices. The existing BRD, PRD, and TRD remain at the repository root.

## Service boundaries

| Deployable | Owns | Local port |
|---|---|---:|
| `apps/web` | Tenant workspace UI and same-origin Nginx reverse proxy | 8080 |
| `apps/api-gateway` | Internal HTTP entry point and service routing | 3000 |
| `services/auth` | Tenant identity, login, trial onboarding, plans, subscriptions, manual payment review, and access-token signing | 3004 (internal) |
| `services/catalog` | Tenant-scoped products and unit conversions | 3001 |
| `services/inventory` | Tenant-scoped stock balances, movement ledger, weighted-average valuation, purchase receiving, sales receipts, supplier/customer balances, people and payees, attendance, cashbook, custom workshop orders, repair jobs, and stock adjustments | 3002 |
| `services/sales` | Quotes and sales workflows; sales receipts are posted by the inventory service so stock and account entries commit together | 3003 |

Each domain service has an independent process and PostgreSQL database. The local Compose environment uses one PostgreSQL server with separate databases to keep setup lightweight; production deployments can move these databases to separate instances without changing service ownership. Each service uses a distinct database login; migration-owner credentials are not used by application processes. Services must not query another service's database. Only the web proxy is published to the host; the gateway and domain services remain on private Docker networks.

## Run locally

1. Copy `.env.example` to `.env` and replace every example password with a different long random value. The sample host port is `55432` to avoid colliding with a local PostgreSQL on `5432`.
2. Generate an RSA key pair with `npm run keys:generate`. Keep `secrets/auth-jwt-private.pem` private and never commit or share it.
3. Run `docker compose up --build --wait`.
4. Open `http://localhost:8080` (or the configured `WEB_PORT`). Check `http://localhost:8080/health/live`.
5. In another terminal, create the initial platform administrator using the Compose auth container. This avoids connecting to a different PostgreSQL server on the host:
   ```sh
   npm run provision:platform-admin:local
   ```
   The command prompts for the admin email, display name, and password. Sign in at `http://localhost:8080/admin`; then approve clients from their submitted trial requests.
6. Submit a tenant trial at `http://localhost:8080/request-trial`. Do not use the legacy `provision:owner` bootstrap command for new clients; it does not create an approved subscription.

To create a local-only test owner and tenant with a 15-day trial, run:
   ```sh
   docker compose up -d --build auth
   npm run seed:user
   ```
The seed command prompts for test account details and does not create a payment record. It is explicitly blocked when `NODE_ENV=production`; use it only for local dashboard testing, not for onboarding real clients. Sign in at `http://localhost:8080` with the workspace slug, email, and password entered during seeding.

The authentication schema migration runs as a one-shot Compose job before the auth service starts, using the separate `auth_migrator` database role. For local, non-Compose development, set `PGHOST`, `PGPORT`, `PGDATABASE=auth`, `PGUSER=auth_migrator`, and `PGPASSWORD` to the migration role's password, then run `npm run migrate:auth`. Start the service and run owner provisioning with the restricted `auth_service` role. To compile without Docker, run `npm install` followed by `npm run build`; `npm test` builds all workspaces, runs the auth/gateway tests, and checks the web components. With the Compose stack and generated local signing key available, run the persisted browser workflow with `npm run test:e2e --workspace @smart-business/web`; it uses an isolated random tenant and removes its test rows afterward.

If provisioning reports `role "auth_service" does not exist`, use `npm run provision:platform-admin:local` from this `platform` directory. The host command `npm run provision:platform-admin` requires explicitly loaded `.env` values and the `POSTGRES_PORT` from `.env`; otherwise it may connect to an unrelated local PostgreSQL instance. The database initialization script runs only when PostgreSQL creates a new data directory; do not delete the Compose volume to try to fix a missing role, because that can erase stored data.

## Authentication and tenant boundaries

- Argon2id password hashing; input validation; generic login failures; per-account lockout and database-backed per-IP/account limits that work across auth replicas.
- Short-lived RS256 access tokens; the gateway verifies signature, issuer, audience, required claims, and expiry before forwarding business requests.
- Refresh tokens are random, stored only as SHA-256 hashes, and rotated transactionally. Reuse of a rotated token revokes its session family.
- The gateway removes client-supplied identity headers and writes identity/tenant/role/permission headers only from verified claims. Domain services are internal-only in Compose.
- Tenant owners are created only after an administrator approves a trial request and the owner activates a one-time link. The local `provision:owner` command is retained for bootstrap/testing only.

The current release is a **security foundation with an initial live catalog, inventory, purchase-receiving, and sales-receipt slice, not production-ready ERP software**. It does not yet include MFA, user/role administration, per-service tenant database policies, deployment-grade TLS termination, a managed secret store, key rotation, or complete business workflows. Do not expose it to public traffic or production tenant data until those controls are implemented and reviewed. `NODE_ENV` must be `production` behind HTTPS before deployment so refresh cookies receive the `Secure` attribute. The gateway is intentionally not published to the host; its single trusted Nginx proxy sets the client address headers. Keep `TRUST_PROXY_HOPS=1` only while that topology is unchanged, and never trust arbitrary client forwarding headers.

## Trials, subscriptions, and billing

- Prospective clients submit a request at `/request-trial`. Platform admins sign in at `/admin`, review requests, configure three monthly NPR plans, and approve or reject trials.
- Approval creates a tenant-scoped owner account and a 15-day trial without creating a payment record. The admin receives a one-time activation link, valid for 48 hours; it must currently be shared manually because an email provider has not been configured. Admins can issue a replacement link for an owner who has not activated yet.
- The owner activates the account at `/activate`, then signs in with the generated workspace slug and submitted email. Administer platform accounts with `npm run provision:platform-admin`; the command prompts for credentials locally.
- Owners can open Billing from the workspace. Payment proof accepts JPEG, PNG, or PDF files up to 5 MB and a transaction reference. A platform admin verifies payments manually; business access is restored on the owner's next sign-in/token refresh.
- Prices, discount calculations, and payment snapshots are stored in decimal NPR amounts. Platform admins can apply fixed or percentage discounts and configure plan feature bundles. The default Starter, Business, and Enterprise bundles include customer collections and supplier payments; custom plan feature settings remain enforced by the gateway. The API gateway blocks expired/inactive subscriptions and routes whose feature is not in the signed plan entitlements; billing remains available to the owner.
- Existing tenants without a subscription receive a one-time 15-day Starter migration trial to preserve local access. Later owner workspaces must be approved through the trial workflow.
- Email delivery, recurring payment collection, user-seat administration, and production payment reconciliation are not implemented. Inactive modules show an explicit status and no sample business records.

The authenticated workspace is locked to the business type selected for its tenant during trial onboarding. Product entry, stock balances/movements, purchase receiving, sales receipts, and linked supplier/customer balances are live and tenant-scoped. Purchases increase stock using weighted-average valuation and create a payable for the unpaid amount; sales issue stock at average cost and create a customer receivable for the unpaid amount. Each document, its line items, stock movements, and linked account entry commit atomically in the inventory database, with tenant-scoped idempotency keys and negative-stock rejection. Later customer collections and supplier payments are recorded as settlements against open transactions; balance updates and settlement history commit together, with overpayment checks and idempotent retries. Employee and payee records, dated attendance, manual pay-period obligations, and partial payroll payments are also stored in the tenant inventory database and require the matching plan entitlements. Payroll amounts are entered manually; there is no automatic wage calculation, tax withholding, statutory deduction, bank transfer, or payroll compliance. The Finance pages provide a database-backed operational summary and cashbook, including manually entered cash movements. The overview intentionally shows no metrics; these finance pages are not a double-entry general ledger. Sales receipts are internal records only, not issued tax invoices.

The purchase/sales slice supports creating suppliers and customers with phone and email, selecting saved parties in later transactions, and recording up to 100 product lines with product SKU/name search, quantity, unit, price, warehouse, external reference, and amount paid at posting. Sales choices are restricted to products with positive stock in the selected warehouse, and the API independently locks/checks stock before posting. Products, contacts, balances, and transaction history come from tenant-scoped database records; empty databases show empty states rather than seeded sample business data. Record opening stock for purchased finished goods or completed in-house products; use purchase receiving and sales receipts for subsequent stock movement. Furniture custom orders support material requirements and parametric estimates; estimates do not issue or change stock. Customer repair jobs and manual stock adjustments are also recorded. Known limitations: transaction editing or voiding, returns, taxes/discounts, purchase orders, invoice numbering, and line-detail drill-down in the history table are not implemented. Tile/marble breakage quotes and other industry-specific warehouse workflows remain future work. Sales receipts are internal records only; invoice issuance and CBMS synchronization remain excluded pending IRD requirements.

Invoice issuance and CBMS synchronization remain excluded until IRD enlistment, taxpayer permission, numbering, and offline-operation requirements are verified. No claim of IRD compliance is made.

## Scaling approach

- Scale the gateway and each stateless service independently; rate-limit state is in PostgreSQL so gateway/auth replicas share it.
- Keep each service's migrations, data ownership, and API contract with that service.
- Add asynchronous integration using an outbox and a broker only when a concrete cross-service workflow requires it; do not use cross-database transactions.
- Introduce service-specific resource limits, deployment replicas, backups, and monitoring as the product moves beyond local pilots.

## Feature sequence

1. Tenant-aware authentication foundation and industry-locked workspace shell (implemented; no placeholder metrics).
2. Live shared product catalog with unit conversions and inventory ledger, opening stock, weighted-average costing, and negative-stock protection (initial slice implemented; variants, shade/batch/lot fields, warehouses, transfers, and breakage workflows remain future work).
3. Live purchase receiving, supplier/customer contacts, internal sales receipts, linked balances, and later payment settlements (initial slice implemented; returns, order management, and taxes remain future work).
4. Employee/payee records, dated attendance, manual pay periods, and partial staff payments (initial database-backed workflow implemented; automatic calculations and statutory payroll compliance are excluded).
5. Cashbook and database-backed operational reports implemented; furniture custom orders with estimate-only material requirements, customer repair jobs, and manual stock adjustments are also available. Full double-entry accounting, quotes, sales orders, and other industry-specific workflows remain future work. Invoice issuance only after compliance requirements are confirmed.
