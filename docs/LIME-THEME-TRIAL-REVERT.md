# Lime theme + dashboard arrangement trial and revert

Trial approved by Krishna on 2026-12-31 after seeing a Stockloop
dashboard screenshot. Patterns only (needs-attention strip, compact KPI
rows, square quick actions, sidebar badges, lime accent on warm
off-white with black primary buttons) — no Stockloop code, assets,
copy or branding. The supplied Softvisory logo is unchanged.

## What changed

- `platform/apps/web/src/styles/lime-theme.css` — final theme layer,
  imported last in `main.tsx`. Lime `#A3D635` is an accent surface with
  black text; dark lime `#3F6212` carries text links for AA contrast.
- Dashboard: Needs Attention strip, eight compact KPI cards (sales,
  gross profit, stock value, receivables, payables, pending orders,
  low-stock items, open leads), revenue chart beside square quick
  actions, sidebar badges for low stock / CRM follow-ups / pending
  custom orders. Every number comes from saved records; failures hide
  badges and show dashes instead of invented values.
- Backend summary adds `gross_profit_month_npr` (sale line totals minus
  weighted-average cost), `low_stock_products` (stocked products at 5
  or fewer) and `pending_custom_orders`. No migration, no data change.

## Revert path

Fastest: remove the `lime-theme.css` import line from
`platform/apps/web/src/main.tsx`, commit, merge, one production
deploy — colours return to the previous deep-green/slate theme while
keeping the dashboard arrangement.

Full revert: on GitHub open the trial pull request and choose
**Revert**, or branch from current `main` and run
`git revert -m 1 <trial-merge-commit-sha>`, merge the revert PR, and
verify the live site, backend health and signed-in dashboard. Records
are untouched either way.
