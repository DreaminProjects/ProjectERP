/**
 * Hash routing for the signed-in workspace: `#/sales`, `#/inventory`, …
 *
 * Hash (not pathname) routing is deliberate: the public routes `/`,
 * `/request-trial`, `/activate`, `/admin` keep their exact pathname meaning,
 * the Vercel `/api` rewrite is untouched, and a refresh or shared link lands
 * back on the same page. The browser back button walks page history because
 * each navigation pushes a hash entry and `hashchange` drives the page.
 */

export const APP_PAGES = [
  'overview',
  'orders',
  'sales',
  'inventory',
  'workflow',
  'adjustments',
  'customers',
  'suppliers',
  'purchases',
  'employees',
  'payroll',
  'accounting',
  'reports',
  'compliance',
  'settings',
  'review',
  'scanner',
  'copilot',
  'crm', 'designations', 'attendance', 'leave', 'holidays', 'shifts',
  'hr-payroll', 'salary', 'reimbursements', 'messages', 'whatsapp', 'sms',
  'announcements', 'hr-settings',
] as const;

export type AppPage = (typeof APP_PAGES)[number];

export const DEFAULT_PAGE: AppPage = 'overview';

export function isAppPage(value: string): value is AppPage {
  return (APP_PAGES as readonly string[]).includes(value);
}

/** `#/sales` → 'sales'; anything unknown or empty → overview. */
export function pageFromHash(hash: string): AppPage {
  const slug = hash.replace(/^#\/?/, '').split(/[/?]/)[0]?.trim().toLowerCase() ?? '';
  return isAppPage(slug) ? slug : DEFAULT_PAGE;
}

export function hashForPage(page: AppPage): string {
  return `#/${page}`;
}

/** Feature review is an internal proposal tool: owner/admin only. */
export function canSeeFeatureReview(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

/**
 * Resolve the page to actually show: unknown hashes already fell back to
 * overview in pageFromHash; a role without review access who deep-links to
 * `#/review` also lands on overview instead of the proposal cards.
 */
export function resolvePage(hash: string, role: string | null | undefined): AppPage {
  const page = pageFromHash(hash);
  if (page === 'review' && !canSeeFeatureReview(role)) return DEFAULT_PAGE;
  return page;
}
