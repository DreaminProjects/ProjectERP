import { BrandLogo } from '../features/marketing/brand';
import { NotificationsBell } from '../features/notifications/NotificationsBell';
import { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  Boxes,
  CalendarCheck2,
  ClipboardList,
  Check,
  CircleHelp,
  CreditCard,
  FileSpreadsheet,
  Gauge,
  Hammer,
  HandCoins,
  LayoutDashboard,
  LockKeyhole,
  LogOut,
  Menu,
  NotebookText,
  PackageSearch,
  ReceiptText,
  Search,
  Settings,
  ChevronDown,
  ShieldCheck,
  Store,
  Truck,
  Building2,
  Users,
  Undo2,
  Wallet,
  X,
  BriefcaseBusiness, CalendarDays, Clock3, MessageSquare, Megaphone, Phone, Mail, BadgeDollarSign, Landmark,
} from 'lucide-react';
import { apiFetchRaw } from '../lib/api-client';
import {
  fetchWithTimeout, isRetryableLoginError, isRetryableLoginStatus, loginErrorMessage,
  loginPhaseLabel, retryAfterSeconds, LOGIN_ATTEMPT_TIMEOUT_MS, LOGIN_DEADLINE_MS,
  LOGIN_HEALTH_TIMEOUT_MS, LOGIN_RETRY_DELAY_MS, type LoginPhase,
} from '../lib/login-flow';
import { ActivationPage, AdminPortal, OwnerBillingPage, TrialRequestPage } from '../features/admin/BillingPortal';
import {
  dashboards,
  getReviewFeatures,
  type BusinessType,
  type ReviewChoice,
  type ReviewFeature,
} from '../features/dashboard/dashboard-data';
import type { PreviewPageId } from '../features/dashboard/PagePreview';
import { TurnstileWidget, turnstileSiteKey } from '../features/marketing/Turnstile';
import { FieldError } from '../components/ui-states';
import { lazyWithChunkRecovery as lazy } from '../lib/chunk-recovery';
import { canSeeFeatureReview, isProtectedPath, isPublicPath, loginPath, normalizePath, pageFromHash, pathForPage, resolvePageForPath, safeReturnTo, type AppPage } from '../lib/routing';

const MarketingSite = lazy(() => import('../features/marketing/MarketingSite').then((module) => ({ default: module.MarketingSite })));
// Signed-in pages load on demand: the login/landing shell stays small and
// fast on mobile data instead of shipping every module up front.
const BusinessTransactionsPage = lazy(() => import('../features/transactions/BusinessTransactionsPage').then((m) => ({ default: m.BusinessTransactionsPage })));
const PeoplePage = lazy(() => import('../features/hr/PeoplePage').then((m) => ({ default: m.PeoplePage })));
const PaymentsPage = lazy(() => import('../features/finance/PaymentsPage').then((m) => ({ default: m.PaymentsPage })));
const PagePreview = lazy(() => import('../features/dashboard/PagePreview').then((m) => ({ default: m.PagePreview })));
const OverviewDashboard = lazy(() => import('../features/dashboard/OverviewDashboard').then((m) => ({ default: m.OverviewDashboard })));
const ErpDocumentsPage = lazy(() => import('../features/documents/ErpDocumentsPage').then((m) => ({ default: m.ErpDocumentsPage })));
const HrPage = lazy(() => import('../features/hr/HrPage').then((m) => ({ default: m.HrPage })));
const CrmPage = lazy(() => import('../features/crm/CrmPage').then((m) => ({ default: m.CrmPage })));
const FloatingAssistant = lazy(() => import('../features/assistant/FloatingAssistant').then((m) => ({ default: m.FloatingAssistant })));

interface AuthUser {
  id: string;
  tenantId: string;
  email: string;
  displayName: string;
  tenantName?: string;
  role: string;
  businessType: BusinessType;
  subscriptionStatus: 'trialing' | 'active' | 'expired' | 'suspended' | 'unconfigured';
  billingAccessUntil: number | null;
  entitlements: string[];
  maxUsers: number;
  activeUserCount: number;
}

interface AuthResponse {
  accessToken: string;
  user: AuthUser;
}

const reviewChoices: { value: ReviewChoice; label: string }[] = [
  { value: 'keep', label: 'Keep' },
  { value: 'discuss', label: 'Discuss' },
  { value: 'remove', label: 'Remove' },
];

type PageId = AppPage;

// HRMS-style grouped sidebar (2026-12-29 trial). Krishna-approved item
// ranking/order is preserved exactly; only group headings were added.
const navigationGroups: {
  label: string;
  items: { id: PageId; label: string; icon: typeof LayoutDashboard; tone: string }[];
}[] = [
  { label: 'MAIN', items: [
    { id: 'overview', label: 'Dashboard', icon: Gauge, tone: 'green' },
    { id: 'crm', label: 'CRM Pipeline', icon: Users, tone: 'emerald' },
    { id: 'sales', label: 'Sales', icon: ReceiptText, tone: 'emerald' },
    { id: 'customers', label: 'Customers', icon: HandCoins, tone: 'amber' },
  ] },
  { label: 'OPERATIONS', items: [
    { id: 'inventory', label: 'Inventory', icon: PackageSearch, tone: 'teal' },
    { id: 'purchases', label: 'Purchases', icon: Truck, tone: 'orange' },
    { id: 'suppliers', label: 'Suppliers', icon: Building2, tone: 'coral' },
    { id: 'workflow', label: 'Custom Orders', icon: Hammer, tone: 'brown' },
    { id: 'orders', label: 'Orders & Quotes', icon: FileSpreadsheet, tone: 'gold' },
    { id: 'adjustments', label: 'Returns', icon: Undo2, tone: 'sage' },
  ] },
  { label: 'FINANCE', items: [
    { id: 'payroll', label: 'Payments', icon: Wallet, tone: 'rose' },
    { id: 'accounting', label: 'Accounting', icon: NotebookText, tone: 'olive' },
  ] },
  { label: 'PEOPLE / HRMS', items: [
    { id: 'employees', label: 'Employees', icon: Users, tone: 'lime' },
    { id: 'designations', label: 'Designations', icon: BriefcaseBusiness, tone: 'green' },
    { id: 'leave', label: 'Leave Management', icon: CalendarDays, tone: 'amber' },
    { id: 'holidays', label: 'Holidays', icon: CalendarDays, tone: 'gold' },
    { id: 'shifts', label: 'Shift & Schedule', icon: Clock3, tone: 'teal' },
    { id: 'hr-payroll', label: 'Payroll', icon: BadgeDollarSign, tone: 'rose' },
    { id: 'salary', label: 'Salary Structure', icon: Landmark, tone: 'olive' },
    { id: 'reimbursements', label: 'Reimbursements', icon: Wallet, tone: 'coral' },
  ] },
  { label: 'COMMUNICATION', items: [
    { id: 'messages', label: 'Messages', icon: MessageSquare, tone: 'green' },
    { id: 'whatsapp', label: 'WhatsApp', icon: Phone, tone: 'emerald' },
    { id: 'sms', label: 'SMS', icon: Mail, tone: 'amber' },
    { id: 'announcements', label: 'Announcements', icon: Megaphone, tone: 'gold' },
  ] },
  { label: 'SETTINGS', items: [
    { id: 'hr-settings', label: 'Business / HR Settings', icon: Settings, tone: 'sage' },
  ] },
];

export function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const [loginPhase, setLoginPhase] = useState<LoginPhase>({ kind: 'idle' });
  const loginCancelRef = useRef<AbortController | null>(null);
  const [captchaRequired, setCaptchaRequired] = useState(false);
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaReset, setCaptchaReset] = useState(0);
  const [previewType, setPreviewType] = useState<BusinessType>('furniture');
  const [routePath, setRoutePath] = useState(() => normalizePath(window.location.pathname));
  const [activePage, setActivePage] = useState<PageId>(() => resolvePageForPath(window.location.pathname, undefined) ?? pageFromHash(window.location.hash) ?? 'overview');
  const [review, setReview] = useState<Record<string, ReviewChoice>>({});
  const [reviewMessage, setReviewMessage] = useState('');
  const [billingOpen, setBillingOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const [commandQuery, setCommandQuery] = useState('');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [navBadges, setNavBadges] = useState<Record<string, number>>({});
  const profileMenuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        setCommandOpen((open) => !open);
        setCommandQuery('');
      } else if (event.key === 'Escape') {
        setCommandOpen(false);
        setMobileNavOpen(false);
        setProfileMenuOpen(false);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    if (!profileMenuOpen) return;
    function onPointerDown(event: MouseEvent): void {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [profileMenuOpen]);

  // Sidebar badges come from the same real summary/CRM records as the
  // dashboard. Failures leave badges hidden rather than showing a guess.
  useEffect(() => {
    if (!user || !accessToken) { setNavBadges({}); return; }
    let active = true;
    const headers = { authorization: `Bearer ${accessToken}` };
    void Promise.allSettled([
      apiFetchRaw('/api/v1/inventory/reports/summary', { headers }),
      apiFetchRaw('/api/v1/inventory/crm/overview', { headers }),
    ]).then(async ([summaryResult, crmResult]) => {
      if (!active) return;
      const badges: Record<string, number> = {};
      if (summaryResult.status === 'fulfilled' && summaryResult.value.ok) {
        const payload = await summaryResult.value.json().catch(() => null) as { summary?: Record<string, string> } | null;
        const low = Number(payload?.summary?.low_stock_products ?? 0);
        const pending = Number(payload?.summary?.pending_custom_orders ?? 0);
        if (low > 0) badges.inventory = low;
        if (pending > 0) badges.workflow = pending;
      }
      if (crmResult.status === 'fulfilled' && crmResult.value.ok) {
        const payload = await crmResult.value.json().catch(() => null) as { kpis?: Record<string, number> } | null;
        const due = Number(payload?.kpis?.followUpsToday ?? 0) + Number(payload?.kpis?.overdue ?? 0);
        if (due > 0) badges.crm = due;
      }
      if (active) setNavBadges(badges);
    }).catch(() => { if (active) setNavBadges({}); });
    return () => { active = false; };
  }, [user, accessToken]);

  useEffect(() => {
    const syncRoute = () => {
      const legacyPage = pageFromHash(window.location.hash);
      // Migrate old #/sales links (including the dashboard-on-/login bug) to
      // clean pathnames without adding a history entry.
      if (legacyPage && normalizePath(window.location.pathname) !== '/activate') {
        window.history.replaceState(null, '', pathForPage(legacyPage));
      }
      let pathname = normalizePath(window.location.pathname);
      // Reports was removed from the workspace (2026-12-29): old links land on the dashboard.
      if (pathname === '/reports') {
        window.history.replaceState(null, '', pathForPage('overview'));
        pathname = pathForPage('overview');
      }
      // Attendance merged into Employees (2026-12-30).
      if (pathname === '/attendance') {
        window.history.replaceState(null, '', '/employees?tab=attendance');
        pathname = '/employees';
      }
      setRoutePath(pathname);
      const page = resolvePageForPath(pathname, user?.role);
      if (page) setActivePage(page);
    };
    syncRoute();
    window.addEventListener('popstate', syncRoute);
    window.addEventListener('hashchange', syncRoute);
    return () => {
      window.removeEventListener('popstate', syncRoute);
      window.removeEventListener('hashchange', syncRoute);
    };
  }, [user?.role]);

  // A staff/member deep-linking to #/review lands on overview, not the
  // internal proposal cards.
  useEffect(() => {
    if (user && activePage === 'review' && !canSeeFeatureReview(user.role)) {
      setActivePage('overview');
      window.history.replaceState(null, '', pathForPage('overview')); setRoutePath(pathForPage('overview'));
    }
  }, [user, activePage]);

  useEffect(() => {
    const onSession = (event: Event) => {
      const session = (event as CustomEvent<AuthResponse>).detail;
      if (session?.accessToken) setAccessToken(session.accessToken);
      if (session?.user && isBusinessType(session.user.businessType)) setUser(session.user);
    };
    window.addEventListener('projecterp:session', onSession);
    return () => window.removeEventListener('projecterp:session', onSession);
  }, []);

  const sessionExpiredRedirected = useRef(false);
  useEffect(() => {
    const onExpired = () => {
      if (sessionExpiredRedirected.current) return;
      sessionExpiredRedirected.current = true;
      const returnTo = `${window.location.pathname}${window.location.search}`;
      setUser(null);
      setAccessToken(null);
      setAuthError('Your session expired. Please sign in again.');
      window.history.replaceState(null, '', loginPath(returnTo));
      setRoutePath('/login');
    };
    window.addEventListener('projecterp:session-expired', onExpired);
    return () => window.removeEventListener('projecterp:session-expired', onExpired);
  }, []);

  useEffect(() => {
    let active = true;
    if (['/', '/request-trial', '/activate', '/admin'].includes(normalizePath(window.location.pathname)) || (!isProtectedPath(window.location.pathname) && normalizePath(window.location.pathname) !== '/login')) {
      setLoading(false);
      return () => {
        active = false;
      };
    }
    // Session restore is best-effort: any failure (401, misrouted 404,
    // waking 502, timeout) simply means "show the login form" — it must
    // never surface an error or block signing in manually.
    void fetchWithTimeout(
      (signal) => apiFetchRaw('/api/v1/auth/refresh', { method: 'POST', credentials: 'include', signal }),
      8_000,
    )
      .then(async (response) => {
        if (!response.ok) return null;
        return (await response.json()) as AuthResponse;
      })
      .then((session) => {
        if (!active) return;
        if (session && isBusinessType(session.user?.businessType)) {
          setUser(session.user);
          setAccessToken(session.accessToken);
          setPreviewType(session.user.businessType);
        }
      })
      .catch(() => {
        // Silent: manual sign-in below is the recovery path.
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, []);

  // Route guard (UX only; APIs enforce auth server-side).
  useEffect(() => {
    if (loading) return;
    const pathname = normalizePath(window.location.pathname);
    if (user && accessToken && pathname === '/login') {
      const target = safeReturnTo(new URLSearchParams(window.location.search).get('returnTo'));
      window.history.replaceState(null, '', target);
      setRoutePath(normalizePath(target));
      const page = resolvePageForPath(target, user.role);
      if (page) setActivePage(page);
    } else if ((!user || !accessToken) && isProtectedPath(pathname)) {
      const target = loginPath(`${pathname}${window.location.search}`);
      window.history.replaceState(null, '', target);
      setRoutePath('/login');
    }
  }, [loading, user, accessToken, routePath]);

  const currentDashboard = dashboards[previewType];
  const reviewFeatures = useMemo(() => getReviewFeatures(previewType), [previewType]);
  const groupedFeatures = useMemo(
    () => groupReviewFeatures(reviewFeatures),
    [reviewFeatures],
  );
  const visibleNavGroups = useMemo(
    () => navigationGroups.map((group) => ({
      ...group,
      items: group.items.filter((item) => item.id !== 'review' || canSeeFeatureReview(user?.role)),
    })),
    [user?.role],
  );
  const allNavItems = useMemo(
    () => visibleNavGroups.flatMap((group) =>
      group.items.map((item) => ({
        ...item,
        group: group.label,
        resolvedLabel: item.label,
      })),
    ),
    [previewType, visibleNavGroups],
  );
  const filteredCommands = useMemo(() => {
    const q = commandQuery.trim().toLowerCase();
    if (!q) return allNavItems;
    return allNavItems.filter(
      (item) => item.resolvedLabel.toLowerCase().includes(q) || item.group.toLowerCase().includes(q),
    );
  }, [allNavItems, commandQuery]);

  async function handleLogin(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setAuthError('');
    const formData = new FormData(event.currentTarget);
    const payload = {
      tenantSlug: String(formData.get('tenantSlug') ?? '').trim(),
      email: String(formData.get('email') ?? '').trim(),
      password: String(formData.get('password') ?? ''),
      ...(captchaToken ? { turnstileToken: captchaToken } : {}),
    };

    const cancel = new AbortController();
    loginCancelRef.current = cancel;
    try {
      // Preflight: only claim "waking" when health actually fails/slow.
      setLoginPhase({ kind: 'signing' });
      let serverReady = false;
      try {
        const health = await fetchWithTimeout(
          (signal) => apiFetchRaw('/health/ready', { signal }),
          LOGIN_HEALTH_TIMEOUT_MS,
          cancel.signal,
        );
        serverReady = health.ok;
      } catch {
        serverReady = false;
      }
      // Retry only a waking upstream (502/503/504/network/timeout), bounded
      // by a visible countdown, cancellable, 15s per attempt. 401/404/429
      // answer immediately with their real message.
      let result: AuthResponse | undefined;
      const deadline = Date.now() + LOGIN_DEADLINE_MS;
      const secondsLeft = () => Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
      if (!serverReady) setLoginPhase({ kind: 'waking', secondsLeft: secondsLeft() });
      for (;;) {
        try {
          const response = await fetchWithTimeout(
            (signal) => apiFetchRaw('/api/v1/auth/login', {
              method: 'POST',
              credentials: 'include',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify(payload),
              signal,
            }),
            LOGIN_ATTEMPT_TIMEOUT_MS,
            cancel.signal,
          );
          if (isRetryableLoginStatus(response.status) && Date.now() < deadline) {
            setLoginPhase({ kind: serverReady ? 'retrying' : 'waking', secondsLeft: secondsLeft() });
            await new Promise((resolve) => setTimeout(resolve, LOGIN_RETRY_DELAY_MS));
            if (cancel.signal.aborted) throw new DOMException('Sign-in cancelled.', 'AbortError');
            continue;
          }
          result = await readResponse(response);
          break;
        } catch (error) {
          if (error instanceof Error && error.name === 'AbortError') throw error;
          const retryable = !(error instanceof LoginError) && isRetryableLoginError(error) && Date.now() < deadline;
          if (!retryable) throw error;
          setLoginPhase({ kind: serverReady ? 'retrying' : 'waking', secondsLeft: secondsLeft() });
          await new Promise((resolve) => setTimeout(resolve, LOGIN_RETRY_DELAY_MS));
          if (cancel.signal.aborted) throw new DOMException('Sign-in cancelled.', 'AbortError');
        }
      }
      if (!isBusinessType(result.user?.businessType) || typeof result.accessToken !== 'string') {
        throw new Error('The sign-in service returned an invalid session.');
      }
      setUser(result.user);
      setAccessToken(result.accessToken);
      setPreviewType(result.user.businessType);
      setCaptchaRequired(false);
      setCaptchaToken('');
      sessionExpiredRedirected.current = false;
      const target = safeReturnTo(new URLSearchParams(window.location.search).get('returnTo'));
      window.history.replaceState(null, '', target);
      setRoutePath(normalizePath(target));
      const page = resolvePageForPath(target, result.user.role);
      if (page) setActivePage(page);
    } catch (error) {
      if (error instanceof LoginError && error.captchaRequired) setCaptchaRequired(true);
      setCaptchaToken('');
      setCaptchaReset((value) => value + 1);
      setAuthError(
        error instanceof Error && error.name === 'AbortError'
          ? 'Sign-in cancelled.'
          : error instanceof Error ? error.message : 'Sign-in failed. Please try again.',
      );
    } finally {
      setLoginPhase({ kind: 'idle' });
      loginCancelRef.current = null;
    }
  }

  async function handleLogout(): Promise<void> {
    try {
      await apiFetchRaw('/api/v1/auth/logout', { method: 'POST', credentials: 'include' });
    } catch {
      // Local session is cleared regardless; the refresh cookie is revoked
      // server-side when reachable and expires on its own otherwise.
    } finally {
      setUser(null);
      setAccessToken(null);
      setReview({});
      setReviewMessage('');
      setActivePage('overview');
      setBillingOpen(false);
      window.history.replaceState(null, '', '/login');
      setRoutePath('/login');
    }
  }

  function chooseReview(featureId: string, choice: ReviewChoice): void {
    setReview((current) => ({ ...current, [featureId]: choice }));
    setReviewMessage('');
  }

  async function copyReview(): Promise<void> {
    const lines = [
      `Dashboard review: ${currentDashboard.label}`,
      ...reviewFeatures.map((feature) => `${review[feature.id] ?? 'discuss'} - ${feature.title}`),
    ];
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setReviewMessage('Your review list was copied. Paste it into your reply when ready.');
    } catch {
      setReviewMessage('Clipboard access is unavailable in this browser. You can still review the choices on screen.');
    }
  }

  const route = routePath;
  if (route === '/') {
    return (
      <Suspense fallback={<LoadingScreen />}>
        <MarketingSite />
      </Suspense>
    );
  }
  if (route === '/request-trial') return <TrialRequestPage />;
  if (route === '/activate') return <ActivationPage />;
  if (route === '/admin') return <AdminPortal />;
  if (!isPublicPath(route) && !isProtectedPath(route)) {
    return (
      <main className="portal-page">
        <section className="portal-card">
          <div className="portal-heading"><span className="portal-icon"><CircleHelp size={18} /></span><h1>Page not found</h1></div>
          <p>That address does not exist in this workspace.</p>
          <a className="portal-primary" href={user ? '/dashboard' : '/login'}>{user ? 'Go to dashboard' : 'Go to sign in'}</a>
        </section>
      </main>
    );
  }
  if (isProtectedPath(route) && loading && !user) return <LoadingScreen />;

  // Show the sign-in form immediately: on the free tier the session-restore
  // request can wait for the sleeping API to wake, and a spinner-only screen
  // for that long reads as broken. If a session exists it swaps in.
  if (!user || !accessToken) {
    return (
      <LoginScreen
        error={authError}
        captchaRequired={captchaRequired}
        captchaReset={captchaReset}
        onCaptchaToken={setCaptchaToken}
        onSubmit={handleLogin}
        onClearError={() => setAuthError('')}
        checkingSession={loading}
        loginPhase={loginPhase}
        onCancelLogin={() => loginCancelRef.current?.abort()}
      />
    );
  }

  const businessAccessActive =
    (user.subscriptionStatus === 'trialing' || user.subscriptionStatus === 'active') &&
    user.billingAccessUntil !== null &&
    user.billingAccessUntil > Math.floor(Date.now() / 1000);
  if (!businessAccessActive) {
    if (user.role === 'owner') {
      return (
        <OwnerBillingPage
          accessToken={accessToken}
          displayName={user.displayName}
          onLogout={() => void handleLogout()}
        />
      );
    }
    return (
      <main className="portal-page">
        <section className="portal-card">
          <div className="portal-heading"><span className="portal-icon"><LockKeyhole size={18} /></span><h1>Workspace access is paused</h1></div>
          <p>Your workspace subscription has expired or is inactive. Ask the workspace owner to renew access.</p>
          <button className="portal-primary" type="button" onClick={() => void handleLogout()}>Sign out</button>
        </section>
      </main>
    );
  }
  if (billingOpen) {
    return (
      <OwnerBillingPage
        accessToken={accessToken}
        displayName={user.displayName}
        onBack={() => setBillingOpen(false)}
        onLogout={() => void handleLogout()}
      />
    );
  }

  function navigateTo(page: PageId): void {
    const target = page === 'review' && !canSeeFeatureReview(user?.role) ? 'overview' : page;
    setActivePage(target);
    const targetPath = pathForPage(target);
    if (normalizePath(window.location.pathname) !== targetPath) {
      window.history.pushState(null, '', targetPath);
      setRoutePath(targetPath);
    }
    setMobileNavOpen(false);
    setCommandOpen(false);
    setCommandQuery('');
  }

  return (
    <div className="app-shell" data-business={previewType}>
      {mobileNavOpen && (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setMobileNavOpen(false)}
        />
      )}
      <aside className={`sidebar ${mobileNavOpen ? 'open' : ''}`}>
        <a className="brand" href="/" aria-label="Softvisory home">
          <BrandLogo className="brand-logo-sidebar" />
        </a>

        
        <div className="workspace-switcher">
          <span className="workspace-icon"><Store size={17} /></span>
          <span className="workspace-copy">
            <strong>{user.tenantName || user.displayName}</strong>
            <small>{currentDashboard.shortLabel} workspace</small>
          </span>
        </div>

        <nav className="primary-nav" aria-label="Main navigation">
          {visibleNavGroups.map((group) => (
            <div className="nav-group" key={group.label}>
              <div className="nav-group-label" aria-hidden="true">{group.label}</div>
              {group.items.map((item) => {
                const Icon = item.icon;
                const label = item.label;
                return (
                  <button
                    className={`nav-item ${activePage === item.id ? 'active' : ''}`}
                    type="button"
                    aria-current={activePage === item.id ? 'page' : undefined}
                    key={item.id}
                    onClick={() => navigateTo(item.id)}
                  >
                    <span className={`nav-icon nav-tone-${item.tone}`} aria-hidden="true"><Icon size={21} strokeWidth={2.5} /></span>
                    <span className="nav-label-text">{label}</span>
                    {navBadges[item.id] ? <span className="nav-badge" aria-label={`${navBadges[item.id]} need attention`}>{navBadges[item.id]}</span> : null}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="mobile-menu-button"
              aria-label="Toggle navigation menu"
              onClick={() => setMobileNavOpen((open) => !open)}
            >
              <Menu size={18} />
            </button>
          </div>
          <div className="topbar-actions">
            <div className="topbar-workspace" title={user.tenantName || user.displayName}>
              <Store size={15} aria-hidden="true" />
              <span>{user.tenantName || user.displayName}</span>
            </div>
            <button
              type="button"
              className="command-trigger"
              onClick={() => {
                setCommandOpen(true);
                setCommandQuery('');
              }}
              aria-label="Quick search"
            >
              <Search size={14} />
              <span>Search customers, suppliers, invoices, payments...</span>
              <kbd>⌘K</kbd>
            </button>
            <div className="topbar-date" aria-label="Today">
              <CalendarDays size={16} aria-hidden="true" />
              {new Intl.DateTimeFormat('en-NP', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kathmandu' }).format(new Date())}
            </div>
            <NotificationsBell accessToken={accessToken} currentUserId={user.id} />
            <div className="profile-menu-wrap" ref={profileMenuRef}>
              <button
                className="top-profile"
                type="button"
                aria-haspopup="menu"
                aria-expanded={profileMenuOpen}
                aria-label={`Account menu for ${user.displayName}`}
                onClick={() => setProfileMenuOpen((open) => !open)}
              >
                <span className="avatar small-avatar">{initials(user.displayName)}</span>
                <span className="top-profile-copy"><strong>{user.displayName}</strong><small>{formatRole(user.role)}</small></span>
                <ChevronDown size={15} aria-hidden="true" />
              </button>
              {profileMenuOpen && (
                <div className="profile-menu" role="menu" aria-label="Account">
                  <div className="profile-menu-head">
                    <span className="avatar">{initials(user.displayName)}</span>
                    <span className="profile-copy"><strong>{user.displayName}</strong><small>{user.email}</small><small>{formatRole(user.role)} · {user.tenantName || ''}</small></span>
                  </div>
                  <button type="button" role="menuitem" onClick={() => { setProfileMenuOpen(false); navigateTo('settings'); }}>
                    <Settings size={16} aria-hidden="true" /> Workspace settings
                  </button>
                  {user.role === 'owner' && (
                    <button type="button" role="menuitem" onClick={() => { setProfileMenuOpen(false); setBillingOpen(true); }}>
                      <CreditCard size={16} aria-hidden="true" /> Billing
                    </button>
                  )}
                  <button type="button" role="menuitem" className="profile-menu-logout" onClick={() => { setProfileMenuOpen(false); void handleLogout(); }}>
                    <LogOut size={16} aria-hidden="true" /> Sign out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        <div className="page-wrap">
          <Suspense fallback={<p className="page-loading" role="status">Loading…</p>}>
          {activePage === 'overview' && (
            <OverviewDashboard
              accessToken={accessToken}
              tenantId={user.tenantId}
              businessType={previewType}
              displayName={user.displayName}
              onNavigate={(page) => navigateTo(page)}
            />
          )}

          {activePage === 'review' && <section className="review-section" id="review">
            <div className="review-header">
              <div>
                <h2>Which features should we build?</h2>
                <p>Choose Keep, Discuss, or Remove. Your choices stay in this browser; nothing is submitted automatically.</p>
              </div>
              <button className="copy-review-button" type="button" onClick={() => void copyReview()}>
                <ClipboardList size={16} /> Copy review
              </button>
            </div>

            <div className="review-columns">
              {groupedFeatures.map(([group, features]) => (
                <section className="review-group" key={group}>
                  <div className="review-group-title">
                    {group === 'People & pay' ? <Users size={16} /> : group === 'Credit & collections' ? <CreditCard size={16} /> : <Store size={16} />}
                    <h3>{group}</h3>
                  </div>
                  {features.map((feature) => (
                    <FeatureReviewCard
                      feature={feature}
                      choice={review[feature.id] ?? 'discuss'}
                      onChoose={chooseReview}
                      key={feature.id}
                    />
                  ))}
                </section>
              ))}
            </div>
            <div className={`review-footer ${reviewMessage ? 'has-message' : ''}`}>
              <span><ShieldCheck size={15} /> These are proposals, not active payroll or credit features.</span>
              <span aria-live="polite">{reviewMessage}</span>
            </div>
          </section>}

          {activePage === 'orders' && (
            <ErpDocumentsPage accessToken={accessToken} businessLabel={currentDashboard.label} />
          )}
          {activePage === 'sales' && <BusinessTransactionsPage key="sales" accessToken={accessToken} mode="sale" title="Sales" businessName={user.tenantName || user.displayName} />}
          {activePage === 'purchases' && <BusinessTransactionsPage key="purchase" accessToken={accessToken} mode="purchase" title="Purchases" businessName={user.tenantName || user.displayName} />}
          {activePage === 'suppliers' && <BusinessTransactionsPage key="suppliers" accessToken={accessToken} mode="supplier" title="Suppliers" />}
          {activePage === 'customers' && <BusinessTransactionsPage key="customers" accessToken={accessToken} mode="customer" title="Customers" />}
          {activePage === 'employees' && <PeoplePage key="employees" accessToken={accessToken} mode="employees" onNavigate={(page) => navigateTo(page as PageId)} />}
          {activePage === 'payroll' && <PaymentsPage key="payments" accessToken={accessToken} businessName={user.tenantName || user.displayName} />}
          {activePage === 'crm' && <CrmPage accessToken={accessToken} businessName={currentDashboard.label} onNavigate={(page) => navigateTo(page as PageId)} />}
          {isHrPage(activePage) && activePage !== 'crm' && <HrPage key={activePage} accessToken={accessToken} section={activePage as never} />}

          {activePage !== 'overview' && activePage !== 'orders' && activePage !== 'review' && !isTransactionPage(activePage) && !isPeoplePage(activePage) && !isHrPage(activePage) && (
            <PagePreview
              key={`${activePage}-${previewType}`}
              page={activePage as PreviewPageId}
              businessType={previewType}
              accessToken={accessToken}
              workspace={{ tenantName: user.tenantName, displayName: user.displayName, email: user.email, role: user.role, subscriptionStatus: user.subscriptionStatus, maxUsers: user.maxUsers, activeUserCount: user.activeUserCount }}
            />
          )}

          </Suspense>
          <footer className="page-footer">
            <span>Smart Business Nepal <span className="footer-dot">·</span> {isLiveBusinessPage(activePage) ? 'Live ERP workspace' : 'ERP workspace'}</span>
            <span>Built for Nepal's growing businesses</span>
          </footer>
        </div>
      </main>

      <Suspense fallback={null}>
        <FloatingAssistant
          accessToken={accessToken}
          businessName={user.tenantName || user.displayName}
          onOpenTool={(page) => navigateTo(page)}
        />
      </Suspense>

      {commandOpen && (
        <div
          className="command-overlay"
          role="dialog"
          aria-modal="true"
          aria-label="Quick navigation"
          onClick={() => setCommandOpen(false)}
        >
          <div className="command-modal" onClick={(event) => event.stopPropagation()}>
            <div className="command-input-row">
              <Search size={16} />
              <input
                type="text"
                autoFocus
                placeholder="Jump to a module or page…"
                value={commandQuery}
                onChange={(event) => setCommandQuery(event.target.value)}
              />
              <button type="button" className="icon-button" aria-label="Close search" onClick={() => setCommandOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <div className="command-results">
              {filteredCommands.length === 0 ? (
                <div className="command-empty">No matching pages found.</div>
              ) : (
                filteredCommands.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`command-item ${activePage === item.id ? 'active' : ''}`}
                      onClick={() => navigateTo(item.id)}
                    >
                      <Icon size={16} />
                      <span>{item.resolvedLabel}</span>
                      <small>{item.group}</small>
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function isLiveBusinessPage(page: PageId): boolean {
  return page === 'inventory' || page === 'orders' || page === 'sales' || page === 'customers' ||
    page === 'suppliers' || page === 'purchases' || page === 'employees' || page === 'payroll' ||
    page === 'workflow' || page === 'adjustments';
}

function isTransactionPage(page: PageId): boolean {
  return page === 'sales' || page === 'customers' || page === 'suppliers' || page === 'purchases';
}

function isPeoplePage(page: PageId): boolean {
  return page === 'employees' || page === 'payroll';
}
function isHrPage(page: PageId): boolean {
  return ['crm','designations','leave','holidays','shifts','hr-payroll','salary','reimbursements','messages','whatsapp','sms','announcements','reports','hr-settings'].includes(page);
}

function LoginScreen({
  error,
  captchaRequired,
  captchaReset,
  onCaptchaToken,
  onSubmit,
  onClearError,
  checkingSession,
  loginPhase,
  onCancelLogin,
}: {
  checkingSession?: boolean;
  loginPhase: LoginPhase;
  onCancelLogin: () => void;
  error: string;
  captchaRequired: boolean;
  captchaReset: number;
  onCaptchaToken: (token: string) => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
  onClearError: () => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [forgotOpen, setForgotOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const resetToken = new URLSearchParams(window.location.search).get('reset') ?? '';

  // Inline validation (Postel): say what is wrong beside the field, in plain
  // words, instead of a native browser bubble. Forgiving input: trim spaces,
  // accept the slug exactly as the owner typed it otherwise.
  function validate(form: HTMLFormElement): boolean {
    const data = new FormData(form);
    const slug = String(data.get('tenantSlug') ?? '').trim();
    const email = String(data.get('email') ?? '').trim();
    const password = String(data.get('password') ?? '');
    const errors: Record<string, string> = {};
    if (slug.length < 3) errors.tenantSlug = 'Enter your business workspace name (at least 3 characters).';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.email = 'Enter a valid email address, like name@business.com.';
    if (!password) errors.password = 'Enter your password.';
    setFieldErrors(errors);
    const firstInvalid = ['tenantSlug', 'email', 'password'].find((name) => errors[name]);
    if (firstInvalid) form.querySelector<HTMLInputElement>(`#${firstInvalid}`)?.focus();
    return !firstInvalid;
  }

  async function submit(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!validate(event.currentTarget)) return;
    setSubmitting(true);
    try {
      await onSubmit(event);
    } finally {
      setSubmitting(false);
    }
  }

  async function forgot(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault(); const form = new FormData(event.currentTarget); setSubmitting(true); setNotice('');
    try {
      const response = await apiFetchRaw('/api/v1/auth/billing/owner/forgot-password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ tenantSlug: String(form.get('tenantSlug') ?? '').trim(), email: String(form.get('email') ?? '').trim() }) });
      if (!response.ok) throw new Error('Could not request a reset link. Check the workspace and email, then try again.');
      setNotice('If that workspace and email match an account, a reset link is on its way. Check your inbox.');
      setForgotOpen(false);
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Could not request a reset link.'); } finally { setSubmitting(false); }
  }
  async function reset(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault(); const form = new FormData(event.currentTarget); setSubmitting(true); setNotice('');
    try {
      const response = await apiFetchRaw('/api/v1/auth/billing/owner/reset-password', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: resetToken, password: String(form.get('password') ?? '') }) });
      if (!response.ok) throw new Error('This reset link is invalid or has expired, or the password is too weak. Use at least 12 characters with upper, lower, number, and symbol.');
      window.history.replaceState(null, '', '/login');
      setNotice('Password updated. Sign in with your new password.');
    } catch (cause) { setNotice(cause instanceof Error ? cause.message : 'Could not update password.'); } finally { setSubmitting(false); }
  }
  return (
    <main className="login-page">
      <div className="login-backdrop" />
      <div className="login-card">
        <a className="brand login-brand" href="/" aria-label="Softvisory home">
          <BrandLogo className="brand-logo-login" />
        </a>
        <div className="login-heading">
          <h1>Welcome back</h1>
          <p>Sign in to continue to your Smart Business Nepal workspace.</p>
        </div>
        {notice && <p className="field-hint" role="status">{notice}</p>}
        {resetToken ? (
          <form className="login-form" noValidate onSubmit={(event) => void reset(event)}>
            <label htmlFor="newPassword">New password</label>
            <div className="input-wrap"><LockKeyhole size={17} /><input id="newPassword" name="password" type="password" autoComplete="new-password" placeholder="At least 12 characters" maxLength={256} /></div>
            <p className="field-hint">Use upper, lower, number, and symbol.</p>
            <button className="sign-in-button" type="submit" disabled={submitting}>{submitting ? 'Updating…' : 'Set new password'}</button>
          </form>
        ) : forgotOpen ? (
          <form className="login-form" noValidate onSubmit={(event) => void forgot(event)}>
            <label htmlFor="forgotTenantSlug">Business workspace</label>
            <div className="input-wrap"><Store size={17} /><input id="forgotTenantSlug" name="tenantSlug" autoComplete="organization" placeholder="e.g. kalika-furniture" maxLength={64} /></div>
            <label htmlFor="forgotEmail">Email address</label>
            <div className="input-wrap"><Users size={17} /><input id="forgotEmail" name="email" type="email" autoComplete="username" placeholder="name@business.com" maxLength={254} /></div>
            <button className="sign-in-button" type="submit" disabled={submitting}>{submitting ? 'Sending…' : 'Email me a reset link'}</button>
            <button type="button" onClick={() => setForgotOpen(false)}>Back to sign in</button>
          </form>
        ) : (
        <form className="login-form" noValidate onSubmit={(event) => void submit(event)}>
          <label htmlFor="tenantSlug">Business workspace</label>
          <div className="input-wrap"><Store size={17} /><input id="tenantSlug" name="tenantSlug" autoComplete="organization" placeholder="e.g. kalika-furniture" maxLength={64} aria-invalid={fieldErrors.tenantSlug ? true : undefined} aria-describedby={fieldErrors.tenantSlug ? 'tenantSlug-error' : 'tenantSlug-hint'} onChange={() => setFieldErrors((e) => ({ ...e, tenantSlug: '' }))} /></div>
          {fieldErrors.tenantSlug
            ? <FieldError id="tenantSlug-error">{fieldErrors.tenantSlug}</FieldError>
            : <p className="field-hint" id="tenantSlug-hint">Workspace short name.</p>}
          <label htmlFor="email">Email address</label>
          <div className="input-wrap"><Users size={17} /><input id="email" name="email" type="email" autoComplete="username" placeholder="name@business.com" maxLength={254} aria-invalid={fieldErrors.email ? true : undefined} aria-describedby={fieldErrors.email ? 'email-error' : undefined} onChange={() => setFieldErrors((e) => ({ ...e, email: '' }))} /></div>
          <FieldError id="email-error">{fieldErrors.email}</FieldError>
          <div className="password-label"><label htmlFor="password">Password</label><span><LockKeyhole size={13} /> Protected sign-in</span></div>
          <div className="input-wrap"><LockKeyhole size={17} /><input id="password" name="password" type="password" autoComplete="current-password" placeholder="Enter your password" maxLength={256} aria-invalid={fieldErrors.password ? true : undefined} aria-describedby={fieldErrors.password ? 'password-error' : undefined} onChange={() => setFieldErrors((e) => ({ ...e, password: '' }))} /></div>
          <FieldError id="password-error">{fieldErrors.password}</FieldError>
          {error && <div className="login-error" role="alert"><span>{error}</span><button type="button" onClick={onClearError} aria-label="Dismiss error"><X size={15} /></button></div>}
          {captchaRequired && turnstileSiteKey && (
            <TurnstileWidget onToken={onCaptchaToken} resetSignal={captchaReset} />
          )}
          <button className="sign-in-button" type="submit" disabled={submitting} aria-live="polite">
            {submitting ? loginPhaseLabel(loginPhase) : 'Sign in'} {!submitting && <ArrowRight size={17} />}
          </button>
          {submitting && (loginPhase.kind === 'waking' || loginPhase.kind === 'retrying') && (
            <>
              <p className="field-hint" role="status">The server is waking up. Your details are safe — this stops automatically, or cancel and try again.</p>
              <button type="button" onClick={onCancelLogin}>Cancel sign-in</button>
            </>
          )}
          {!submitting && checkingSession && (
            <p className="field-hint" role="status">Checking for an existing sign-in…</p>
          )}
          <button type="button" onClick={() => setForgotOpen(true)}>Forgot password?</button>
        </form>)}
        <div className="login-security"><ShieldCheck size={16} /><span>Encrypted sign-in</span></div>
        <div className="login-links"><a href="/request-trial">Request a 15-day trial</a><a href="/">Softvisory website</a><a href="/admin">Platform administrator</a></div>
      </div>
      <p className="login-footnote">For first-time setup, ask your administrator to provision your business workspace.</p>
    </main>
  );
}

function LoadingScreen() {
  return (
    <main className="loading-screen" aria-label="Restoring your session">
      <span className="brand-mark loading-mark">sb</span>
      <span className="loading-spinner" />
      <p>Securely restoring your workspace…</p>
    </main>
  );
}

function FeatureReviewCard({
  feature,
  choice,
  onChoose,
}: {
  feature: ReviewFeature;
  choice: ReviewChoice;
  onChoose: (featureId: string, choice: ReviewChoice) => void;
}) {
  return (
    <article className="feature-review-card">
      <div className="feature-copy">
        <strong>{feature.title}</strong>
        <p>{feature.description}</p>
      </div>
      <div className="choice-group" aria-label={`Review ${feature.title}`}>
        {reviewChoices.map((option) => (
          <button
            type="button"
            className={`choice-button ${choice === option.value ? `choice-${option.value}` : ''}`}
            aria-pressed={choice === option.value}
            key={option.value}
            onClick={() => onChoose(feature.id, option.value)}
          >
            {option.value === 'keep' ? <Check size={12} /> : option.value === 'remove' ? <X size={12} /> : <CircleHelp size={12} />}
            {option.label}
          </button>
        ))}
      </div>
    </article>
  );
}

function groupReviewFeatures(features: ReviewFeature[]): [ReviewFeature['group'], ReviewFeature[]][] {
  const order: ReviewFeature['group'][] = ['Industry workflow', 'People & pay', 'Credit & collections'];
  return order
    .map((group) => [group, features.filter((feature) => feature.group === group)] as [ReviewFeature['group'], ReviewFeature[]])
    .filter(([, groupFeatures]) => groupFeatures.length > 0);
}

class LoginError extends Error {
  readonly captchaRequired: boolean;

  constructor(message: string, captchaRequired = false) {
    super(message);
    this.name = 'LoginError';
    this.captchaRequired = captchaRequired;
  }
}

async function readResponse(response: Response): Promise<AuthResponse> {
  const body: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const detail = (typeof body === 'object' && body !== null ? body : {}) as {
      code?: unknown;
      captchaRequired?: unknown;
      retryAfterSeconds?: unknown;
    };
    const captchaRequired = detail.captchaRequired === true;
    const retryAfter = retryAfterSeconds(response.headers, detail.retryAfterSeconds);
    if (detail.code === 'captcha_required' || detail.code === 'captcha_failed') {
      throw new LoginError('Please complete the verification below, then sign in again.', true);
    }
    if (response.status === 429 || response.status === 401) {
      throw new LoginError(loginErrorMessage(response.status, retryAfter), captchaRequired);
    }
    throw new Error(loginErrorMessage(response.status, retryAfter));
  }
  if (!isAuthResponse(body)) throw new Error('The sign-in service returned an invalid response.');
  return body;
}

function isAuthResponse(value: unknown): value is AuthResponse {
  if (typeof value !== 'object' || value === null || !('user' in value) || !('accessToken' in value)) return false;
  const response = value as { accessToken?: unknown; user?: Partial<AuthUser> };
  return typeof response.accessToken === 'string' &&
    typeof response.user?.id === 'string' &&
    typeof response.user.tenantId === 'string' &&
    typeof response.user.email === 'string' &&
    typeof response.user?.displayName === 'string' &&
    typeof response.user.role === 'string' &&
    isSubscriptionStatus(response.user.subscriptionStatus) &&
    (response.user.billingAccessUntil === null ||
      (typeof response.user.billingAccessUntil === 'number' && Number.isSafeInteger(response.user.billingAccessUntil))) &&
    Array.isArray(response.user.entitlements) &&
    response.user.entitlements.every((feature) => typeof feature === 'string') &&
    typeof response.user.maxUsers === 'number' &&
    typeof response.user.activeUserCount === 'number' &&
    Number.isSafeInteger(response.user.activeUserCount) &&
    response.user.activeUserCount >= 0 &&
    isBusinessType(response.user.businessType);
}

function isSubscriptionStatus(value: unknown): value is AuthUser['subscriptionStatus'] {
  return value === 'trialing' ||
    value === 'active' ||
    value === 'expired' ||
    value === 'suspended' ||
    value === 'unconfigured';
}

function isBusinessType(value: unknown): value is BusinessType {
  return value === 'furniture' || value === 'tiles_marble' || value === 'hardware';
}

function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('');
}

function formatRole(role: string): string {
  return role.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}
