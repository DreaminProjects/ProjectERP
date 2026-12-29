# Clean minimal UI (2026-12-29)

Krishna asked for the same clean, minimal UI feel as the Softvisory CRM
repositories shared by Saugat (`sperostudionepal/softvisory-crm-web` and
`softvisory-crm-api`).

## Reference audit — honest limits

- Both repositories returned **404** through the connected GitHub account and
  could not be cloned without credentials: they are private to this account
  or do not exist under those names. No code, assets, or text were copied.
- License/ownership therefore could not be verified. If Krishna or Saugat
  grants access later, re-audit the real screens before claiming parity.
- What was adopted is the generic clean-CRM pattern Krishna named: neutral
  canvas, white surfaces, hairline borders, one accent, monochrome icons,
  compact controls, dense tables. This is recreated, not copied.

## What changed

`platform/apps/web/src/minimal.css` loads last (screen only, so printed
receipts are untouched) and unifies landing, login, trial, admin, dashboard,
every app page, mobile, and the assistant:

- Canvas `#f7f7f5`, white surfaces, ink `#1a1a18`, one deep-green accent
  `#166534` for primary actions and active states only.
- Sidebar 248px, 14px medium nav labels, monochrome 20px icons (coloured
  icon tiles removed), soft-green active pill, no inset bar.
- One type scale: page title 22px, section 15px, body 13.5–14px, labels
  12–12.5px sans (mono eyebrows removed).
- Flat panels: 1px hairline border, 8px radius, no shadows.
- Compact 38px buttons/inputs on desktop; 44px targets and 16px inputs on
  phones (no iOS zoom), drawer and assistant sheet preserved.
- Dense ledger tables, neutral status pills, semantic colour only for
  success/warning/danger.
- Landing quietened: white header, smaller hero, flat product card, dark
  footer kept. Supplied Softvisory logo used exactly as supplied.

## Not adopted

- No CRM modules, routes, or data model changes; all ProjectERP
  functionality, validation, toasts, custom dropdowns/calendars, receipts,
  and the supervised assistant are preserved.
- No bright-green buttons, rainbow icon tiles, gradients, glows, or nested
  decorative cards.
