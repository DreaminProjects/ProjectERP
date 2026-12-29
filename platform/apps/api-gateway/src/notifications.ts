/**
 * Central notification emission: the gateway maps successful mutations to
 * notification events and posts them to the inventory service, which
 * persists them and pushes them to browsers over SSE.
 * See docs/NOTIFICATIONS.md.
 */
export interface NotificationEvent {
  type: string;
  title: string;
  link: string;
  permission?: string;
  audience?: 'tenant' | 'platform';
}

const RULES: Array<{ method: string; pattern: RegExp; event: NotificationEvent }> = [
  { method: 'POST', pattern: /\/inventory\/transactions\/sale$/, event: { type: 'sale_saved', title: 'Sale saved', link: '/sales', permission: 'sales:read' } },
  { method: 'POST', pattern: /\/inventory\/transactions\/purchase$/, event: { type: 'purchase_saved', title: 'Purchase saved', link: '/purchases', permission: 'purchases:read' } },
  { method: 'POST', pattern: /\/inventory\/settlements\/customer$/, event: { type: 'payment_collected', title: 'Customer payment collected', link: '/payments?tab=customer' } },
  { method: 'POST', pattern: /\/inventory\/settlements\/supplier$/, event: { type: 'payment_settled', title: 'Supplier payment settled', link: '/payments?tab=supplier' } },
  { method: 'POST', pattern: /\/inventory\/movements$/, event: { type: 'stock_movement', title: 'Stock movement recorded', link: '/inventory', permission: 'inventory:read' } },
  { method: 'POST', pattern: /\/inventory\/parties$/, event: { type: 'party_added', title: 'Customer / supplier added', link: '/customers' } },
  { method: 'POST', pattern: /\/catalog\/products$/, event: { type: 'product_added', title: 'Product added', link: '/inventory', permission: 'inventory:read' } },
  { method: 'POST', pattern: /\/inventory\/crm\/leads$/, event: { type: 'crm_lead_added', title: 'New CRM lead', link: '/crm', permission: 'crm:read' } },
  { method: 'POST', pattern: /\/inventory\/crm\/leads\/[^/]+\/activities$/, event: { type: 'crm_activity', title: 'CRM follow-up / activity added', link: '/crm', permission: 'crm:read' } },
  { method: 'POST', pattern: /\/inventory\/crm\/leads\/[^/]+\/convert$/, event: { type: 'crm_lead_converted', title: 'CRM lead converted', link: '/crm', permission: 'crm:read' } },
  { method: 'POST', pattern: /\/inventory\/crm\/leads\/[^/]+\/stage$/, event: { type: 'crm_stage_changed', title: 'CRM lead stage changed', link: '/crm', permission: 'crm:read' } },
  { method: 'POST', pattern: /\/inventory\/custom-orders$/, event: { type: 'custom_order_created', title: 'Custom order created', link: '/custom-orders' } },
  { method: 'PATCH', pattern: /\/inventory\/custom-orders\/[^/]+$/, event: { type: 'custom_order_updated', title: 'Custom order status updated', link: '/custom-orders' } },
  { method: 'POST', pattern: /\/inventory\/people\/attendance$/, event: { type: 'attendance_marked', title: 'Attendance marked', link: '/attendance' } },
  { method: 'POST', pattern: /\/inventory\/people\/payroll$/, event: { type: 'payroll_run', title: 'Payroll updated', link: '/payroll' } },
  { method: 'POST', pattern: /\/inventory\/people\/payments$/, event: { type: 'employee_payment', title: 'Employee payment recorded', link: '/payments?tab=employee' } },
  { method: 'POST', pattern: /\/inventory\/people\/records$/, event: { type: 'employee_added', title: 'Employee record added', link: '/employees' } },
  { method: 'POST', pattern: /\/inventory\/hr\/leave/, event: { type: 'leave_updated', title: 'Leave request updated', link: '/leave' } },
  { method: 'POST', pattern: /\/inventory\/hr\/reimbursements/, event: { type: 'reimbursement_updated', title: 'Reimbursement updated', link: '/reimbursements' } },
  { method: 'POST', pattern: /\/inventory\/hr\/announcements/, event: { type: 'announcement', title: 'New announcement', link: '/announcements' } },
  { method: 'POST', pattern: /\/inventory\/hr\/messages/, event: { type: 'message', title: 'New message', link: '/messages' } },
  { method: 'POST', pattern: /\/inventory\/hr\//, event: { type: 'hr_updated', title: 'HR record updated', link: '/employees' } },
  { method: 'POST', pattern: /\/inventory\/equipment$/, event: { type: 'equipment_added', title: 'Equipment added', link: '/inventory' } },
  { method: 'POST', pattern: /\/inventory\/cashbook$/, event: { type: 'cashbook_entry', title: 'Cashbook entry recorded', link: '/accounting' } },
  { method: 'POST', pattern: /\/inventory\/accounting\/journals$/, event: { type: 'journal_posted', title: 'Journal posted', link: '/accounting' } },
  { method: 'POST', pattern: /\/inventory\/documents$/, event: { type: 'document_created', title: 'Document created', link: '/orders' } },
  { method: 'PATCH', pattern: /\/inventory\/documents\/[^/]+\/status$/, event: { type: 'document_status', title: 'Document status updated', link: '/orders' } },
  { method: 'POST', pattern: /\/inventory\/draft-actions\/[^/]+\/confirm$/, event: { type: 'assistant_action', title: 'Assistant action confirmed', link: '/dashboard' } },
  { method: 'POST', pattern: /\/inventory\/repairs$/, event: { type: 'repair_created', title: 'Repair job created', link: '/custom-orders' } },
  { method: 'POST', pattern: /\/inventory\/production-orders$/, event: { type: 'production_order', title: 'Production order created', link: '/custom-orders' } },
  { method: 'POST', pattern: /\/inventory\/transfers$/, event: { type: 'stock_transfer', title: 'Stock transfer recorded', link: '/inventory' } },
  { method: 'POST', pattern: /\/inventory\/breakage-logs$/, event: { type: 'breakage_logged', title: 'Breakage logged', link: '/inventory' } },
  { method: 'POST', pattern: /\/inventory\/cheques$/, event: { type: 'cheque_recorded', title: 'Cheque recorded', link: '/accounting' } },
  // Platform / billing (auth service; stored for the platform audience).
  { method: 'POST', pattern: /\/auth\/trial-requests$/, event: { type: 'trial_requested', title: 'New trial request', link: '/admin', audience: 'platform' } },
  { method: 'POST', pattern: /\/auth\/admin\/trial-requests\/[^/]+\/approve$/, event: { type: 'trial_approved', title: 'Trial approved', link: '/admin', audience: 'platform' } },
  { method: 'POST', pattern: /\/auth\/admin\/payments\/[^/]+\/verify$/, event: { type: 'payment_verified', title: 'Payment verified', link: '/admin', audience: 'platform' } },
  { method: 'POST', pattern: /\/auth\/me\/payments$/, event: { type: 'payment_submitted', title: 'Payment submitted for verification', link: '/admin', audience: 'platform' } },
];

const SKIP = /\/notifications|\/parse$|\/predict-materials$|\/login$|\/refresh$|\/logout$|\/forgot-password$|\/reset-password$/;

export function notificationFor(method: string, path: string): NotificationEvent | null {
  if (!['POST', 'PATCH', 'PUT', 'DELETE'].includes(method)) return null;
  if (SKIP.test(path)) return null;
  return RULES.find((rule) => rule.method === method && rule.pattern.test(path))?.event ?? null;
}

export async function emitNotification(
  inventoryBaseUrl: string,
  event: NotificationEvent,
  context: { tenantId?: string; actorId?: string; requestId?: string },
): Promise<void> {
  try {
    await fetch(`${inventoryBaseUrl.replace(/\/$/, '')}/inventory/notifications/internal`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(process.env.NOTIFICATIONS_INTERNAL_SECRET
          ? { 'x-internal-secret': process.env.NOTIFICATIONS_INTERNAL_SECRET }
          : {}),
      },
      body: JSON.stringify({
        ...event,
        tenantId: context.tenantId ?? null,
        actorId: context.actorId ?? null,
        dedupeKey: context.requestId ? `req:${context.requestId}` : null,
      }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    // Notifications must never break the business action that triggered them.
  }
}
