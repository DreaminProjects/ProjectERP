# Can Softvisory CRM and ProjectERP merge into one?

Short answer: **yes — as one product with CRM as a module inside ProjectERP**,
not as an iframe, and not as a rewrite of either system. This note is
conditional: the CRM repositories (`sperostudionepal/softvisory-crm-web`,
`softvisory-crm-api`) returned 404 to the connected GitHub account, so their
stack, schema, license, and ownership are unverified. Re-check every
"CRM (assumed)" row once access is granted.

## What each system owns today

| Area | ProjectERP (verified in repo) | CRM (assumed, unverified) |
|---|---|---|
| Core entities | tenants, users, business_parties (customers/suppliers), products, stock balances/movements, sales/purchase documents, custom orders, employees, attendance, payroll, journal/cashbook, equipment | leads, contacts, companies, deals/opportunities, pipeline stages, activities, tasks, notes, follow-ups |
| Money truth | invoices/receipts, udharo balances, supplier payables, payments due, accounting | deal value estimates only — must never become a second ledger |
| Auth/tenancy | multi-tenant workspaces, owner/staff roles, platform admin, trial approval, subscriptions/entitlements, auth defence, email reset/activation | unknown: possibly single-company users/roles |
| API | gateway + auth/catalog/inventory/sales services, Postgres per service (Neon), `/api` same-origin rewrite | unknown stack/database |
| Frontend | React/Vite SPA, hash routes, floating supervised assistant (Nepali/English, confirm-before-post) | unknown; Krishna likes its clean minimal UI |
| Billing | NPR plans 900/1,900/2,900, 15-day trial, manual payment verification | unknown |

## Overlap and conflicts

- **Customers vs contacts/companies:** the same real person. Two records =
  split history, wrong udharo. Merge rule: one party record; CRM adds
  lead/pipeline fields around it, never a duplicate customer table.
- **Quotes/orders:** ProjectERP already has Orders & quotes and custom
  orders. A CRM "deal won" must convert into those, then into a sale —
  not create a parallel order/invoice.
- **Auth/tenancy:** two logins, two role models, two password resets is the
  fastest way to break trust. ProjectERP auth/tenancy/billing stays the
  single identity; CRM screens inherit workspace + role + entitlements.
- **Database:** merging two databases row-by-row is the risky path. Keep
  ProjectERP Postgres as system of record; import CRM leads/contacts once
  with dedupe on phone/email, keep the CRM DB read-only during cutover.
- **API:** two APIs behind one UI means two error shapes, two permission
  checks, double latency on free hosting. One gateway, CRM endpoints as a
  new service/module beside catalog/inventory/sales.
- **Frontend:** iframe/link keeps both alive fastest but gives two
  navigations, two design systems, broken mobile back-button, and no shared
  assistant context. Acceptable only as a 2–4 week bridge.

## Recommended route

**One product, CRM as a module.** Keep from ProjectERP: auth, tenancy,
billing/trials, parties, products/stock, sales/purchases, accounting,
assistant, email system, deployment. Keep from CRM (once verified): its
clean minimal UI patterns (already adapted in `minimal.css`), pipeline
board, lead capture fields, activity/follow-up workflow — recreated inside
ProjectERP's design system, code copied only if license/ownership allows.

New CRM module scope, in order:

1. **Leads** — name, phone, source, interest, stage (New → Contacted →
   Quoted → Won/Lost), next follow-up date, notes. One-tap call/WhatsApp.
2. **Pipeline board** — drag between stages; won lead converts to customer
   (existing party if phone matches) + quote/custom order draft.
3. **Activities/tasks** — follow-up reminders on Overview, overdue list,
   assign to staff.
4. **Customer timeline** — leads, quotes, sales, payments, notes in one
   history on the existing customer record.
5. **Assistant intents** — "aja ko follow-up kati chha?", "Ram lai bholi
   call garne reminder rakha" as confirm-before-post drafts, same safety
   rule as sales.

## Phased plan

- **Phase 0 (access):** Saugat grants repo access or shares screenshots/
  schema export; confirm license/ownership and whether CRM has live users
  or data worth migrating. No merge decision is final before this.
- **Phase 1 (bridge, optional):** link from ProjectERP sidebar to CRM with
  shared branding; measure whether Krishna/clients actually use both.
- **Phase 2 (module):** leads + pipeline + follow-ups inside ProjectERP
  (new tables in sales service: `crm_leads`, `crm_activities`; party link
  nullable until conversion). Entitlement flag `crm` on Business plan up.
- **Phase 3 (migration):** import CRM contacts/leads with phone/email
  dedupe report, Krishna reviews conflicts, CRM goes read-only, then off.
- **Phase 4 (assistant + reports):** follow-up intents, conversion report
  (lead → quote → sale), source report.

## Risks

- Unknown CRM license/ownership — copying code without rights is the main
  legal risk; patterns are safe, code is not.
- Duplicate customers and double-counted money if CRM keeps its own
  invoices/balances during transition.
- Scope creep delaying the furniture-shop pitch: CRM must not block
  ProjectERP selling. Phase 2 is days of work, not a rewrite, only if the
  module stays leads/pipeline/follow-ups.
- Free-tier hosting: one more service in the same container is fine;
  a second always-on backend is not (750 shared Render hours).
- Data migration without dedupe poisons udharo history — import is a
  reviewed step, never automatic.

## Decision needed from Krishna/Saugat

1. Grant access to both CRM repos (or export schema + screenshots).
2. Confirm who owns the CRM code and whether it has live client data.
3. Choose: bridge link first, or straight to Phase 2 module.
