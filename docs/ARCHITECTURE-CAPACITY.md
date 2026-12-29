# ProjectERP architecture map and honest capacity

## Is the architecture weak?

No. The domain architecture is sound: multi-tenant workspaces, gateway-verified
RS256 sessions, tenant/role/permission/entitlement checks, separate auth,
catalog, inventory and sales services, Postgres system of record, confirm-before-
post assistant drafts, and idempotent money/stock postings.

The weak part is the **free deployment shape**, not the product design: gateway
plus four Node services share one 512 MB Render instance and Neon free compute.
That is a pilot bridge. It can sleep, wake slowly, and flap during deploys.
Do not sell it as high-availability infrastructure.

## Folder map

```text
platform/
  apps/
    web/src/
      main.tsx              browser entry, global recovery, style order
      app/                  shell, routing composition, signed-in layout
      features/
        admin/              platform control, billing, trial, activation
        assistant/          chat, voice, floating assistant, draft actions
        crm/                leads, pipeline, follow-ups
        dashboard/          overview, preview, setup checklist
        documents/          quotations/orders documents, receipts
        finance/            payments, accounting, cheques
        hr/                 employees, attendance, leave, holidays, payroll UI
        inventory/          products, stock, equipment, workshop, production
        marketing/          landing site, brand, Turnstile
        notifications/      realtime bell (SSE + polling fallback)
        parties/            customer/supplier selector
        transactions/       sales and purchases
      components/           shared controls, modal, toasts, validation
      lib/                  API client, routing, login, calendar, recovery
      styles/               ordered CSS layers; import order is in main.tsx
    api-gateway/            public API, auth verification, proxy, readiness
  services/
    auth/                   users, tenants, billing, email, platform admin
    catalog/                products, categories, images
    inventory/              stock, parties, finance, HR, CRM, notifications
    sales/                  sales-domain service boundary
  infra/render/             all-in-one supervisor for the free pilot host
  tests/                    cross-service contract and deployment tests
docs/                       product, deployment, security and design guides
```

Tests stay beside the feature they prove. New UI belongs in its feature folder;
only genuinely shared controls go in `components/`, and only framework/API
helpers go in `lib/`.

## Measured evidence (2026-12-30)

- Frontend production bundle: about 1.3 MB total dist; main shell about
  524 KB minified / 223 KB gzip, feature pages code-split.
- Safe local static load test: 200 requests, concurrency 20, 641 req/s,
  p50 14 ms, p95 71 ms, 0 errors. This proves the static shell is not the
  bottleneck; it does **not** prove API capacity.
- Backend database pools are deliberately small for the free host: max 2
  clients per service by default. Inventory is the hot service.
- Five Node processes previously measured about 523 MB summed RSS locally
  before heap caps, against Render free 512 MB. Heap caps and shared pages
  make it fit, with little headroom.

## Capacity estimate

Assumption for one furniture shop: 2–5 named users, usually 1–3 active at
once, a few sales/purchases per hour, page loads in bursts. Average API load
is far below 1 request/second per shop; peaks matter more than averages.

| Deployment | Honest sellable range | Expected experience |
| --- | ---: | --- |
| Current free Render + Neon free | 5–10 pilot clients, 10–15 concurrently active users if staggered | Works for pilots; cold wake, deploy flaps and occasional 503 possible |
| Paid 2 GB single host / small VPS, same containers | 30–60 small shops | Stable daytime use, much less memory pressure |
| Split gateway/services + paid Postgres | 100+ small shops | Scale inventory/auth independently, proper backups/monitoring |

These are planning estimates, not load-test guarantees. Before selling beyond
10 paying clients, run a staging load test with seeded tenants: 25 concurrent
users doing login, dashboard, sales save, payments and notifications for
15 minutes; require p95 API under 800 ms, error rate under 0.5%, and no
container restart.

## Upgrade triggers

Move off the free bridge when any one happens: 10 paying clients, repeated
daytime 503s, p95 API over 800 ms in normal use, Neon storage/compute limits,
or a client requires uptime/backup guarantees. First upgrade is one paid
always-on host with at least 2 GB RAM; splitting services comes after that.


## Performance roadmap

1. **Now (free pilot):** keep gateway + services in one container; heap caps,
   singleton DB pools (max 2/service), readiness cache, notification backoff,
   stale-chunk recovery, code-split feature pages.
2. **Next:** add tenant/date indexes for hot queries, paginate every list
   (leads, parties, receipts, notifications), cache plan/settings/read-only
   reference data for 30–60s, move product images to Cloudflare R2 + CDN and
   store only URLs/keys in Postgres.
3. **Paid host:** 2 GB always-on host first; raise pools gradually (5–10),
   add structured logs, uptime/error alerts, daily Postgres backups and a
   restore test. Observability before micro-optimisation.
4. **Scale split:** only when one service is proven hot, split inventory/auth
   from catalog/sales; keep gateway contract and tenant checks unchanged.
   Consolidating into a monolith is not recommended now—the boundaries are
   useful; the deployment packaging is what changes.


## Modular monolith (2026-12-30)

Render runs gateway + auth/catalog/inventory/sales Nest modules in ONE
Node process (`BACKEND_MODE=monolith`, default). Same routes, schemas,
env and loopback module ports; only gateway binds public $PORT. Local
boot measured RSS ~126 MB vs ~523 MB summed for five processes.
Rollback: set Render env `BACKEND_MODE=services` and redeploy (previous
five-process supervisor), or revert the monolith merge commit.
