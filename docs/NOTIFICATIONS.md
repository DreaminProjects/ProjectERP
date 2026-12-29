# Notifications (realtime)

## Architecture: Server-Sent Events (SSE)
Chosen over WebSocket and Web Push for now:
- **SSE** — one-way server → browser, which is all notifications need. Plain
  HTTP, auto-reconnect, works through the existing authenticated gateway,
  cheaper/simpler than WebSocket (no upgrade handling, no socket state).
- **WebSocket** — two-way; only needed later for chat/presence/collaboration.
- **Web Push** — reaches a closed browser, but needs service worker, VAPID
  keys, per-device subscriptions and permission prompts. Planned later;
  the persisted `notifications` table is the same source it will read from.

## Flow
1. Gateway maps every successful mutation (sale/purchase saved, payment
   collected/settled, stock movement, customer/supplier/product added, CRM
   lead/activity/stage/convert, custom order, attendance, leave, payroll,
   reimbursement, announcement, message, equipment, cashbook, journal,
   document, repair, production, transfer, breakage, cheque, assistant
   confirm; platform: trial requested/approved, payment submitted/verified)
   to an event and posts it to `POST /inventory/notifications/internal`
   (loopback or `NOTIFICATIONS_INTERNAL_SECRET`), deduped by request id.
2. Inventory service persists it tenant-scoped (`notifications` +
   `notification_reads` for per-user read state), and raises low/out-of-stock
   (after sale/purchase/movement, deduped per product per day) and CRM
   follow-up-due alerts (on list, deduped per lead per day).
3. Browser opens `GET /api/v1/inventory/notifications/stream` (fetch-stream
   with Bearer token), receives `event: notification`, shows a toast (not for
   your own action) and increments the bell badge. Reconnects with backoff;
   polls the list every 30s as fallback.
4. Bell dropdown: unread highlight, mark read on click (deep link to the
   feature), mark all read. Permission-filtered server-side; owner sees all.
   No amounts or sensitive details are put in notification text.

## Limits
- Platform-audience notifications (trial/payment) are stored but the admin
  console bell is not wired yet (separate admin session).
- Closed-browser push needs Web Push (later).
- SSE through free Render: stream holds one connection; heartbeat 25s.
