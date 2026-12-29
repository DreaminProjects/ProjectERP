/**
 * Clean pathname routing for the signed-in workspace.
 *
 * The route guard here is user experience only. Real security is enforced by
 * the API gateway/services: short-lived RS256 access JWTs verified server-side,
 * tenant/role/entitlement claims checked on every protected API request, and
 * rotating refresh tokens held only in an HttpOnly cookie. No signing key or
 * other secret is ever shipped to the browser.
 */

export const APP_PAGES = [
  'overview', 'orders', 'sales', 'inventory', 'workflow', 'adjustments',
  'customers', 'suppliers', 'purchases', 'employees', 'payroll', 'accounting',
  'reports', 'compliance', 'settings', 'review', 'scanner', 'copilot',
  'crm', 'designations', 'attendance', 'leave', 'holidays', 'shifts',
  'hr-payroll', 'salary', 'reimbursements', 'messages', 'whatsapp', 'sms',
  'announcements', 'hr-settings',
] as const;

export type AppPage = (typeof APP_PAGES)[number];
export const DEFAULT_PAGE: AppPage = 'overview';
export const DEFAULT_PATH = '/dashboard';

export const PAGE_PATHS: Record<AppPage, string> = {
  overview: '/dashboard',
  crm: '/crm',
  sales: '/sales',
  customers: '/customers',
  inventory: '/inventory',
  purchases: '/purchases',
  suppliers: '/suppliers',
  workflow: '/custom-orders',
  orders: '/orders',
  adjustments: '/returns',
  payroll: '/payments',
  accounting: '/accounting',
  reports: '/reports',
  employees: '/employees',
  designations: '/designations',
  attendance: '/attendance',
  leave: '/leave',
  holidays: '/holidays',
  shifts: '/shifts',
  'hr-payroll': '/payroll',
  salary: '/salary-structure',
  reimbursements: '/reimbursements',
  messages: '/messages',
  whatsapp: '/whatsapp',
  sms: '/sms',
  announcements: '/announcements',
  'hr-settings': '/settings',
  compliance: '/compliance',
  settings: '/workspace-settings',
  review: '/review',
  scanner: '/scanner',
  copilot: '/copilot',
};

const PATH_PAGES = new Map<string, AppPage>([
  ...Object.entries(PAGE_PATHS).map(([page, path]) => [path, page as AppPage] as const),
  ['/overview', 'overview'],
  ['/workflow', 'workflow'],
  ['/adjustments', 'adjustments'],
  ['/hr-payroll', 'hr-payroll'],
  ['/payments-due', 'payroll'],
  ['/salary', 'salary'],
  ['/hr-settings', 'hr-settings'],
]);

export const PUBLIC_PATHS = ['/', '/login', '/request-trial', '/activate', '/admin'] as const;

export function normalizePath(pathname: string): string {
  const clean = `/${pathname.split(/[?#]/)[0] ?? ''}`.replace(/\/{2,}/g, '/');
  return clean.length > 1 ? clean.replace(/\/+$/, '').toLowerCase() : clean;
}

export function isAppPage(value: string): value is AppPage {
  return (APP_PAGES as readonly string[]).includes(value);
}

export function pageFromPath(pathname: string): AppPage | null {
  return PATH_PAGES.get(normalizePath(pathname)) ?? null;
}

export function pathForPage(page: AppPage): string {
  return PAGE_PATHS[page];
}

export function isPublicPath(pathname: string): boolean {
  return (PUBLIC_PATHS as readonly string[]).includes(normalizePath(pathname));
}

export function isProtectedPath(pathname: string): boolean {
  return pageFromPath(pathname) !== null;
}

/** Legacy `#/sales` links map to the clean `/sales` route. */
export function pageFromHash(hash: string): AppPage | null {
  const slug = hash.replace(/^#\/?/, '').split(/[/?]/)[0]?.trim().toLowerCase() ?? '';
  if (isAppPage(slug)) return slug;
  return pageFromPath(`/${slug}`);
}

export function hashForPage(page: AppPage): string {
  return `#/${page}`;
}

export function canSeeFeatureReview(role: string | null | undefined): boolean {
  return role === 'owner' || role === 'admin';
}

export function resolvePageForPath(pathname: string, role: string | null | undefined): AppPage | null {
  const page = pageFromPath(pathname);
  // Reports removed from the workspace sidebar; the route redirects to the dashboard.
  if (page === 'reports') return DEFAULT_PAGE;
  if (page === 'attendance') return 'employees';
  if (page === 'review' && !canSeeFeatureReview(role)) return DEFAULT_PAGE;
  return page;
}

/** Back-compat helper for older callers. */
export function resolvePage(hash: string, role: string | null | undefined): AppPage {
  const page = pageFromHash(hash) ?? DEFAULT_PAGE;
  return page === 'review' && !canSeeFeatureReview(role) ? DEFAULT_PAGE : page;
}

/**
 * Only same-site protected app paths may be used after login. This blocks
 * open redirects (`//evil.example`, `https://…`, backslash tricks) and loops
 * back to public auth pages.
 */
export function safeReturnTo(value: string | null | undefined): string {
  if (!value) return DEFAULT_PATH;
  let decoded = value;
  try { decoded = decodeURIComponent(value); } catch { return DEFAULT_PATH; }
  if (!decoded.startsWith('/') || decoded.startsWith('//') || decoded.includes('\\')) return DEFAULT_PATH;
  const [pathname, query = ''] = decoded.split('?', 2);
  const page = pageFromPath(pathname ?? '');
  if (!page) return DEFAULT_PATH;
  const cleanQuery = query && !/(^|&)(token|password|accessToken|refreshToken)=/i.test(query)
    ? `?${query}` : '';
  if (page === 'attendance') return '/employees?tab=attendance';
  return `${pathForPage(page)}${cleanQuery}`;
}

export function loginPath(returnTo?: string | null): string {
  const safe = safeReturnTo(returnTo);
  return safe === DEFAULT_PATH ? '/login' : `/login?returnTo=${encodeURIComponent(safe)}`;
}
