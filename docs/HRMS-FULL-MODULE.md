# HRMS full module trial

Segmented sidebar: MAIN, OPERATIONS, FINANCE, PEOPLE / HRMS,
COMMUNICATION, SETTINGS.

Live in this slice: departments/designations, employee profiles,
attendance manual + QR kiosk code, leave policies/requests/approval/
balances, holidays calendar with BS labels + user import, shift
templates/roster/publish, salary structures (configurable NPR tax/SSF/
PF/CIT amounts, no statutory compliance claim), payroll runs/payslips/
advances ledger linked to Payments due, reimbursements, internal
messages, announcements, WhatsApp/SMS templates + outbox, HR reports,
business/HR settings (Nepal Saturday weekend default).

Honest limits: WhatsApp/SMS provider is not configured — outbox rows are
`provider_not_configured`; WhatsApp share link is the fallback. CRM
Pipeline is labelled Coming soon. GPS/biometric are settings only.
Holiday import is user-supplied and labelled `user-import`.

Revert: revert the HRMS full-module PR and redeploy. Previous point:
PR #43 merge / local tag `revert-before-hrms-full-2026-12-29`.
Migration 016 only adds tables/columns; reverting the frontend/API does
not delete business or HR records.
