import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BadgePercent, Bell, Building2, CalendarClock, Check, ChevronDown, Clock3, CreditCard,
  Download, FileBarChart, FlaskConical, Home, Layers, LayoutGrid, LogOut, Mail, Menu,
  MoreVertical, Pencil, PlayCircle, Plus, ReceiptText, Search, Settings, Tag, TimerOff,
  Trash2, TrendingDown, TrendingUp, Users, Wallet, X, Zap,
} from 'lucide-react';
import { BrandLogo } from '../marketing/brand';
import { CustomSelect, DateField } from '../../components/controls';
import { ModalShell } from '../../components/modal';
import { showToast } from '../../components/ui-states';
import { apiFetchRaw, errorMessage } from '../../lib/api-client';
import { apiErrorFromBody } from '../../lib/api-error';

type Page = 'dashboard' | 'workspaces' | 'clients' | 'trials' | 'subscriptions' | 'payments'
  | 'plans' | 'activations' | 'discounts' | 'email' | 'reports' | 'settings';

interface Kpi { value: number; period: number; previous: number; percent: number | null }
interface Overview {
  days: number;
  kpis: { clients: Kpi; trialRequests: Kpi; activeTrials: Kpi; expiredTrials: Kpi; paidSubscriptions: Kpi };
  pendingPayments: number;
  revenue: { periodNpr: string; totalNpr: string; pendingNpr: string };
  trialStatus: { activeTrials: number; avgDaysLeft: number };
  series: { day: string; clients: number; trials: number; subscriptions: number }[];
  planDistribution: { code: string; name: string; clients: number }[];
  activity: { kind: string; entity_type: string; details: Record<string, unknown>; created_at: string }[];
}
interface Plan { code: string; name: string; monthly_price_npr: string; max_users: number; active?: boolean;
  features: { code: string; name: string; category?: string; enabled?: boolean }[] }
interface Trial { id: string; company_name: string; company_domain: string | null; business_type: string;
  location: string; owner_email: string; owner_name: string; status: string; submitted_at: string;
  plan_code: string; plan_name: string; monthly_price_npr: string; rejection_reason?: string | null }
interface Client { id: string; name: string; slug: string; business_type: string; created_at: string;
  tenant_status: string; subscription_status: string | null; trial_started_at: string | null;
  trial_ends_at: string | null; period_started_at: string | null; period_ends_at: string | null;
  monthly_price_snapshot_npr: string | null; plan_code: string | null; plan_name: string | null;
  active_users: number; owner_email: string | null; owner_name: string | null; owner_activated: boolean;
  discount_type: 'fixed' | 'percentage' | null; discount_value: string | null }
interface Payment { id: string; company_name: string; slug: string; base_amount_npr: string;
  discount_amount_npr: string; payable_amount_npr: string; discount_code: string | null;
  transaction_reference: string; receipt_file_name: string; status: string; submitted_at: string; plan_code: string }
interface Activation { id: string; created_at: string; expires_at: string; used_at: string | null;
  revoked_at: string | null; tenant_id: string; company_name: string; slug: string;
  owner_email: string; owner_name: string; status: string }
interface DiscountCode { id: string; code: string; discount_type: 'fixed' | 'percentage';
  discount_value: string; plan_code: string | null; starts_at: string | null; ends_at: string | null;
  max_uses: number | null; used_count: number; active: boolean }
interface EmailLog { id: number; recipient: string; subject: string; status: string;
  provider_id: string | null; error: string | null; created_at: string }
interface Settings { platform_name: string; support_email: string; trial_days: number; activation_expiry_hours: number }

const NAV: { page: Page; label: string; Icon: typeof Home; group?: string }[] = [
  { page: 'dashboard', label: 'Dashboard', Icon: Home },
  { page: 'workspaces', label: 'Workspaces', Icon: LayoutGrid },
  { page: 'clients', label: 'Clients', Icon: Users },
  { page: 'trials', label: 'Trial Requests', Icon: Clock3 },
  { page: 'subscriptions', label: 'Subscriptions', Icon: ReceiptText },
  { page: 'payments', label: 'Payments', Icon: Wallet },
  { page: 'plans', label: 'Plans & Pricing', Icon: Tag },
  { page: 'activations', label: 'Activations', Icon: PlayCircle, group: 'PLATFORM' },
  { page: 'discounts', label: 'Discounts', Icon: BadgePercent },
  { page: 'email', label: 'Email Delivery', Icon: Mail },
  { page: 'reports', label: 'Reports', Icon: FileBarChart },
  { page: 'settings', label: 'Settings', Icon: Settings },
];

function money(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  return `NPR ${n.toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function dateText(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}
function ago(value: string): string {
  const mins = Math.max(0, Math.round((Date.now() - new Date(value).getTime()) / 60000));
  if (mins < 60) return `${mins}m ago`;
  if (mins < 1440) return `${Math.round(mins / 60)}h ago`;
  return `${Math.round(mins / 1440)}d ago`;
}
function clientStatus(c: Client): { label: string; tone: string } {
  if (c.tenant_status === 'suspended' || c.subscription_status === 'suspended') return { label: 'Suspended', tone: 'bad' };
  if (!c.owner_activated) return { label: 'Not Activated', tone: 'muted' };
  if (c.subscription_status === 'active' && c.period_ends_at && new Date(c.period_ends_at) > new Date()) return { label: 'Active', tone: 'ok' };
  if (c.subscription_status === 'trialing' && c.trial_ends_at && new Date(c.trial_ends_at) > new Date()) return { label: 'Trialing', tone: 'trial' };
  if (c.subscription_status) return { label: 'Expired', tone: 'bad' };
  return { label: 'No plan', tone: 'muted' };
}
function downloadCsv(name: string, rows: string[][]): void {
  const esc = (v: string) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const blob = new Blob([rows.map((r) => r.map(esc).join(',')).join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a'); a.href = url; a.download = name; a.click();
  URL.revokeObjectURL(url);
}

export function AdminControlCenter({ accessToken, adminName, onLogout }: {
  accessToken: string; adminName: string; onLogout: () => void;
}) {
  const [page, setPage] = useState<Page>('dashboard');
  const [days, setDays] = useState(30);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [trials, setTrials] = useState<Trial[]>([]);
  const [clients, setClients] = useState<Client[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [activations, setActivations] = useState<Activation[]>([]);
  const [discounts, setDiscounts] = useState<DiscountCode[]>([]);
  const [emailLog, setEmailLog] = useState<EmailLog[]>([]);
  const [emailStatus, setEmailStatus] = useState<{ configured: boolean; from: string | null; appUrl: string } | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState('');
  const [navOpen, setNavOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [activationLink, setActivationLink] = useState<{ url: string; slug: string; note: string } | null>(null);
  const [modal, setModal] = useState<string>('');
  const [selectedClient, setSelectedClient] = useState<Client | null>(null);
  const [clientDetail, setClientDetail] = useState<{ users: Record<string, unknown>[]; payments: Record<string, unknown>[] } | null>(null);
  const [editingDiscount, setEditingDiscount] = useState<DiscountCode | null>(null);
  const [chartTab, setChartTab] = useState<'clients' | 'trials' | 'subscriptions'>('clients');
  const [menuId, setMenuId] = useState('');

  const call = useCallback(async <T,>(path: string, init?: RequestInit): Promise<T> => {
    const response = await apiFetchRaw(`/api/v1/auth/billing/admin/${path}`, {
      ...init,
      headers: { authorization: `Bearer ${accessToken}`, ...(init?.body ? { 'content-type': 'application/json' } : {}) },
    });
    const body: unknown = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    if (!response.ok) throw new Error(apiErrorFromBody(response.status, body).message);
    return body as T;
  }, [accessToken]);

  const load = useCallback(async () => {
    setBusy(true);
    try {
      const [ov, pl, tr, cl, pay, act, disc, elog, estatus, set] = await Promise.all([
        call<Overview>(`overview?days=${days}`), call<Plan[]>('plans'), call<Trial[]>('trial-requests'),
        call<Client[]>('clients'), call<Payment[]>('payments'), call<Activation[]>('activations'),
        call<DiscountCode[]>('discount-codes'), call<EmailLog[]>('email-log'),
        call<{ configured: boolean; from: string | null; appUrl: string }>('email-status').catch(() => null),
        call<Settings>('settings'),
      ]);
      setOverview(ov); setPlans(pl); setTrials(tr); setClients(cl); setPayments(pay);
      setActivations(act); setDiscounts(disc); setEmailLog(elog); setEmailStatus(estatus); setSettings(set);
      setError('');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setBusy(false);
    }
  }, [call, days]);

  useEffect(() => { void load(); }, [load]);

  const act = useCallback(async (fn: () => Promise<void>, success: string) => {
    try {
      await fn();
      showToast('success', success);
      await load();
    } catch (cause) {
      showToast('error', errorMessage(cause));
      setError(errorMessage(cause));
    }
  }, [load]);

  const pendingTrials = trials.filter((t) => t.status === 'pending');
  const pendingPayments = payments.filter((p) => p.status === 'pending');
  const notifyCount = pendingTrials.length + pendingPayments.length;
  const query = search.trim().toLowerCase();
  const visibleClients = useMemo(() => clients.filter((c) => !query
    || [c.name, c.slug, c.owner_email ?? '', c.owner_name ?? '', c.plan_name ?? ''].join(' ').toLowerCase().includes(query)),
  [clients, query]);

  async function decideTrial(trial: Trial, approve: boolean, reason?: string): Promise<void> {
    if (approve) {
      const result = await call<{ activationPath: string; tenantSlug: string; deliveryStatus?: string }>(
        `trial-requests/${trial.id}/approve`, { method: 'POST' });
      setActivationLink({
        url: new URL(result.activationPath, window.location.origin).toString(),
        slug: result.tenantSlug,
        note: result.deliveryStatus === 'sent' ? 'Activation email sent to the owner.' : 'Email was not sent — share this secure link with the owner.',
      });
    } else {
      await call(`trial-requests/${trial.id}/reject`, { method: 'POST', body: JSON.stringify({ reason }) });
    }
  }

  async function resendActivation(client: Client): Promise<void> {
    const result = await call<{ activationPath: string; tenantSlug: string; deliveryStatus?: string }>(
      `clients/${client.id}/owner-invite`, { method: 'POST' });
    setActivationLink({
      url: new URL(result.activationPath, window.location.origin).toString(),
      slug: result.tenantSlug,
      note: result.deliveryStatus === 'sent' ? 'Activation email sent to the owner.' : 'Email was not sent — share this secure link with the owner.',
    });
  }

  async function openClientDetail(client: Client): Promise<void> {
    setSelectedClient(client);
    setClientDetail(null);
    setModal('client-detail');
    try {
      const detail = await call<{ users: Record<string, unknown>[]; payments: Record<string, unknown>[] }>(`clients/${client.id}`);
      setClientDetail(detail);
    } catch (cause) {
      showToast('error', errorMessage(cause));
    }
  }

  const initials = adminName.trim().split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase() || 'A';

  return (
    <div className="admin-shell">
      <aside className={`admin-sidebar ${navOpen ? 'open' : ''}`}>
        <div className="admin-brand"><BrandLogo /></div>
        <nav aria-label="Platform admin">
          {NAV.map(({ page: p, label, Icon, group }) => (
            <span key={p}>
              {group && <span className="admin-nav-group">{group}</span>}
              <button type="button" className={page === p ? 'active' : ''}
                onClick={() => { setPage(p); setNavOpen(false); }}>
                <Icon size={18} /> {label}
                {p === 'trials' && pendingTrials.length > 0 && <span className="admin-nav-badge">{pendingTrials.length}</span>}
                {p === 'payments' && pendingPayments.length > 0 && <span className="admin-nav-badge">{pendingPayments.length}</span>}
              </button>
            </span>
          ))}
        </nav>
      </aside>
      {navOpen && <button type="button" className="admin-scrim" aria-label="Close menu" onClick={() => setNavOpen(false)} />}
      <div className="admin-main">
        <header className="admin-topbar">
          <button type="button" className="admin-icon-btn admin-menu-btn" aria-label="Open menu" onClick={() => setNavOpen(true)}><Menu size={19} /></button>
          <button type="button" className="admin-control-chip" onClick={() => setPage('dashboard')}>
            <Layers size={16} /> Platform control center <ChevronDown size={14} />
          </button>
          <label className="admin-search"><Search size={16} />
            <input aria-label="Search workspaces, clients, plans" placeholder="Search workspaces, clients, plans..."
              value={search} onChange={(e) => { setSearch(e.target.value); if (page === 'dashboard') setPage('clients'); }} />
            <kbd>⌘K</kbd>
          </label>
          <span className="admin-topbar-spacer" />
          <button type="button" className="admin-icon-btn" aria-label={`Notifications: ${notifyCount} pending`}
            onClick={() => setPage(pendingTrials.length > 0 ? 'trials' : 'payments')}>
            <Bell size={19} />{notifyCount > 0 && <span className="admin-bell-badge">{notifyCount}</span>}
          </button>
          <span className="admin-profile-wrap">
            <button type="button" className="admin-profile" aria-expanded={profileOpen} onClick={() => setProfileOpen((o) => !o)}>
              <span className="admin-avatar">{initials}</span>
              <span className="admin-profile-text"><strong>{adminName}</strong><small>Platform Admin</small></span>
              <ChevronDown size={15} />
            </button>
            {profileOpen && (
              <span className="admin-profile-menu">
                <button type="button" onClick={() => { setPage('settings'); setProfileOpen(false); }}><Settings size={14} /> Platform settings</button>
                <button type="button" onClick={onLogout}><LogOut size={14} /> Sign out</button>
              </span>
            )}
          </span>
        </header>
        <main className="admin-content">
          {error && <p className="portal-error" role="alert">{error}</p>}
          {activationLink && (
            <section className="admin-alert">
              <strong>Owner activation link created</strong>
              <p>Workspace: <b>{activationLink.slug}</b>. {activationLink.note}</p>
              <a href={activationLink.url}>{activationLink.url}</a>
              <button type="button" className="secondary-action" onClick={() => setActivationLink(null)}>Dismiss</button>
            </section>
          )}
          {busy && !overview ? <p className="portal-loading">Loading platform data…</p> : overview && (
            <>
              {page === 'dashboard' && <Dashboard overview={overview} days={days} setDays={setDays}
                chartTab={chartTab} setChartTab={setChartTab} pendingTrials={pendingTrials}
                clients={clients} settings={settings} go={setPage}
                onApprove={(t) => void act(() => decideTrial(t, true), 'Trial approved — activation link created.')}
                onReject={(t) => { setSelectedClient(null); setModal(`reject:${t.id}`); }}
                onAddClient={() => setModal('add-client')}
                onCreateDiscount={() => { setEditingDiscount(null); setModal('discount'); }}
                onTestEmail={() => void act(async () => {
                  const r = await call<{ status: string; to: string; error?: string }>('email-test', { method: 'POST' });
                  if (r.status !== 'sent') throw new Error(r.status === 'not_configured' ? 'Email is not configured in Render.' : `Email failed: ${r.error ?? 'unknown'}`);
                }, 'Test email sent. Check inbox and spam.')}
                clientMenu={menuId} setClientMenu={setMenuId}
                onClientAction={(action, client) => void clientAction(action, client)}
              />}
              {(page === 'workspaces' || page === 'clients') && (
                <ClientsPage mode={page} clients={visibleClients} search={search} setSearch={setSearch}
                  menuId={menuId} setMenuId={setMenuId}
                  onAdd={() => setModal('add-client')}
                  onAction={(action, client) => void clientAction(action, client)} />
              )}
              {page === 'trials' && (
                <section className="admin-panel">
                  <div className="admin-panel-head"><div><h2>Trial Requests</h2><p>Approve to create the workspace and send the activation link.</p></div>
                    <span className="list-status trial">{pendingTrials.length} pending</span></div>
                  {trials.length === 0 && <p className="admin-empty-text">No trial requests yet.</p>}
                  <div className="admin-table-wrap"><table className="admin-table"><thead><tr>
                    <th>Business</th><th>Owner</th><th>Plan</th><th>Submitted</th><th>Status</th><th>Actions</th>
                  </tr></thead><tbody>
                    {trials.map((t) => <tr key={t.id}>
                      <td><strong>{t.company_name}</strong><small>{t.business_type.replace('_', ' ')} · {t.location}{t.company_domain ? ` · ${t.company_domain}` : ''}</small></td>
                      <td>{t.owner_name}<small>{t.owner_email}</small></td>
                      <td>{t.plan_name}<small>{money(t.monthly_price_npr)}/month</small></td>
                      <td>{dateText(t.submitted_at)}</td>
                      <td><span className={`list-status ${t.status === 'approved' ? 'settled' : t.status === 'rejected' ? 'due' : 'trial'}`}>{t.status}</span></td>
                      <td>{t.status === 'pending' && <span className="admin-row-actions">
                        <button type="button" className="admin-approve" onClick={() => void act(() => decideTrial(t, true), 'Trial approved — activation link created.')}><Check size={14} /> Approve</button>
                        <button type="button" className="admin-reject" onClick={() => setModal(`reject:${t.id}`)}><X size={14} /> Reject</button>
                      </span>}</td>
                    </tr>)}
                  </tbody></table></div>
                </section>
              )}
              {page === 'subscriptions' && (
                <section className="admin-panel">
                  <div className="admin-panel-head"><div><h2>Subscriptions</h2><p>Trial and paid status, renewal dates and conversions.</p></div></div>
                  <div className="admin-table-wrap"><table className="admin-table"><thead><tr>
                    <th>Workspace</th><th>Plan</th><th>Status</th><th>Trial ends</th><th>Paid until</th><th>Price</th><th>Actions</th>
                  </tr></thead><tbody>
                    {visibleClients.map((c) => { const st = clientStatus(c); return <tr key={c.id}>
                      <td><strong>{c.name}</strong><small>{c.slug}</small></td>
                      <td>{c.plan_name ?? 'No plan'}</td>
                      <td><span className={`list-status ${st.tone === 'ok' ? 'settled' : st.tone === 'trial' ? 'trial' : st.tone === 'bad' ? 'due' : 'muted'}`}>{st.label}</span></td>
                      <td>{dateText(c.trial_ends_at)}</td>
                      <td>{dateText(c.period_ends_at)}</td>
                      <td>{money(c.monthly_price_snapshot_npr)}/mo</td>
                      <td><span className="admin-row-actions">
                        <button type="button" className="secondary-action" onClick={() => { setSelectedClient(c); setModal('extend-trial'); }}>Extend trial</button>
                        <button type="button" className="secondary-action" onClick={() => { setSelectedClient(c); setModal('convert-paid'); }}>Convert paid</button>
                        <button type="button" className="secondary-action" onClick={() => { setSelectedClient(c); setModal('change-plan'); }}>Change plan</button>
                      </span></td>
                    </tr>; })}
                  </tbody></table></div>
                </section>
              )}
              {page === 'payments' && (
                <section className="admin-panel">
                  <div className="admin-panel-head"><div><h2>Payments</h2><p>Manual payment proof from workspace owners. Verify to activate one paid month.</p></div>
                    <span className="list-status trial">{pendingPayments.length} to verify</span></div>
                  {payments.length === 0 && <p className="admin-empty-text">No payment submissions yet.</p>}
                  <div className="admin-table-wrap"><table className="admin-table"><thead><tr>
                    <th>Workspace</th><th>Amount</th><th>Reference</th><th>Submitted</th><th>Status</th><th>Actions</th>
                  </tr></thead><tbody>
                    {payments.map((p) => <tr key={p.id}>
                      <td><strong>{p.company_name}</strong><small>{p.slug} · {p.plan_code}{p.discount_code ? ` · code ${p.discount_code}` : ''}</small></td>
                      <td><strong>{money(p.payable_amount_npr)}</strong>{Number(p.discount_amount_npr) > 0 && <small>base {money(p.base_amount_npr)} − {money(p.discount_amount_npr)}</small>}</td>
                      <td>{p.transaction_reference}</td>
                      <td>{dateText(p.submitted_at)}</td>
                      <td><span className={`list-status ${p.status === 'verified' ? 'settled' : p.status === 'rejected' ? 'due' : 'trial'}`}>{p.status}</span></td>
                      <td><span className="admin-row-actions">
                        <button type="button" className="secondary-action" onClick={() => void downloadReceipt(p)}>Receipt</button>
                        {p.status === 'pending' && <>
                          <button type="button" className="admin-approve" onClick={() => setModal(`pay-verify:${p.id}`)}><Check size={14} /> Verify</button>
                          <button type="button" className="admin-reject" onClick={() => setModal(`pay-reject:${p.id}`)}><X size={14} /> Reject</button>
                        </>}
                      </span></td>
                    </tr>)}
                  </tbody></table></div>
                </section>
              )}
              {page === 'plans' && <PlansPage plans={plans} setPlans={setPlans}
                onSave={(plan) => void act(async () => {
                  await call(`plans/${plan.code}`, { method: 'PATCH', body: JSON.stringify({
                    monthlyPriceNpr: plan.monthly_price_npr, maxUsers: Number(plan.max_users),
                    enabledFeatures: plan.features.filter((f) => f.enabled).map((f) => f.code),
                  }) });
                }, `${plan.name} plan saved.`)} />}
              {page === 'activations' && (
                <section className="admin-panel">
                  <div className="admin-panel-head"><div><h2>Activations</h2><p>Owner activation links. Resend creates a fresh link and revokes the old one.</p></div></div>
                  {activations.length === 0 && <p className="admin-empty-text">No activation links issued yet.</p>}
                  <div className="admin-table-wrap"><table className="admin-table"><thead><tr>
                    <th>Workspace</th><th>Owner</th><th>Created</th><th>Expires</th><th>Status</th><th>Actions</th>
                  </tr></thead><tbody>
                    {activations.map((a) => <tr key={a.id}>
                      <td><strong>{a.company_name}</strong><small>{a.slug}</small></td>
                      <td>{a.owner_name}<small>{a.owner_email}</small></td>
                      <td>{dateText(a.created_at)}</td><td>{dateText(a.expires_at)}</td>
                      <td><span className={`list-status ${a.status === 'used' ? 'settled' : a.status === 'pending' ? 'trial' : 'due'}`}>{a.status}</span></td>
                      <td><span className="admin-row-actions">
                        {a.status !== 'used' && <button type="button" className="secondary-action"
                          onClick={() => { const c = clients.find((x) => x.id === a.tenant_id); if (c) void act(() => resendActivation(c), 'New activation link created.'); }}>Resend</button>}
                        {a.status === 'pending' && <button type="button" className="admin-reject"
                          onClick={() => void act(async () => { await call(`activations/${a.id}/revoke`, { method: 'POST' }); }, 'Activation link revoked.')}>Revoke</button>}
                      </span></td>
                    </tr>)}
                  </tbody></table></div>
                </section>
              )}
              {page === 'discounts' && (
                <section className="admin-panel">
                  <div className="admin-panel-head"><div><h2>Discounts</h2><p>Codes owners enter when submitting payment. Uses count when a payment is verified.</p></div>
                    <button type="button" className="primary-action" onClick={() => { setEditingDiscount(null); setModal('discount'); }}><Plus size={15} /> Create Discount</button></div>
                  {discounts.length === 0 && <p className="admin-empty-text">No discount codes yet. Create one for a New Year or first-10 offer.</p>}
                  <div className="admin-table-wrap"><table className="admin-table"><thead><tr>
                    <th>Code</th><th>Discount</th><th>Plan</th><th>Window</th><th>Uses</th><th>Status</th><th>Actions</th>
                  </tr></thead><tbody>
                    {discounts.map((d) => <tr key={d.id}>
                      <td><strong>{d.code}</strong></td>
                      <td>{d.discount_type === 'percentage' ? `${Number(d.discount_value)}% off` : `${money(d.discount_value)} off`}</td>
                      <td>{d.plan_code ?? 'All plans'}</td>
                      <td>{dateText(d.starts_at)} → {dateText(d.ends_at)}</td>
                      <td>{d.used_count}{d.max_uses ? ` / ${d.max_uses}` : ' / ∞'}</td>
                      <td><span className={`list-status ${d.active ? 'settled' : 'muted'}`}>{d.active ? 'Active' : 'Inactive'}</span></td>
                      <td><span className="admin-row-actions">
                        <button type="button" className="row-action" aria-label={`Edit ${d.code}`} onClick={() => { setEditingDiscount(d); setModal('discount'); }}><Pencil size={15} /></button>
                        <button type="button" className="row-action" aria-label={`Delete ${d.code}`}
                          onClick={() => void act(async () => { await call(`discount-codes/${d.id}`, { method: 'DELETE' }); }, `Discount ${d.code} deleted.`)}><Trash2 size={15} /></button>
                      </span></td>
                    </tr>)}
                  </tbody></table></div>
                </section>
              )}
              {page === 'email' && (
                <section className="admin-panel">
                  <div className="admin-panel-head"><div><h2>Email Delivery</h2>
                    <p>{emailStatus?.configured ? `Resend configured · From ${emailStatus.from}` : 'Not configured — add RESEND_API_KEY and EMAIL_FROM in Render, then redeploy.'}</p></div>
                    <button type="button" className="primary-action" onClick={() => void act(async () => {
                      const r = await call<{ status: string; to: string; error?: string }>('email-test', { method: 'POST' });
                      if (r.status !== 'sent') throw new Error(r.status === 'not_configured' ? 'Email is not configured in Render.' : `Email failed: ${r.error ?? 'unknown'}`);
                    }, 'Test email sent. Check inbox and spam.')}><Mail size={15} /> Send Test Email</button></div>
                  {emailLog.length === 0 && <p className="admin-empty-text">No emails logged yet. Trial, activation and payment emails will appear here.</p>}
                  <div className="admin-table-wrap"><table className="admin-table"><thead><tr>
                    <th>Recipient</th><th>Subject</th><th>Status</th><th>When</th>
                  </tr></thead><tbody>
                    {emailLog.map((e) => <tr key={e.id}>
                      <td>{e.recipient}</td><td>{e.subject}{e.error && <small>{e.error}</small>}</td>
                      <td><span className={`list-status ${e.status === 'sent' ? 'settled' : 'due'}`}>{e.status}</span></td>
                      <td>{dateText(e.created_at)} · {ago(e.created_at)}</td>
                    </tr>)}
                  </tbody></table></div>
                </section>
              )}
              {page === 'reports' && (
                <section className="admin-panel">
                  <div className="admin-panel-head"><div><h2>Reports</h2><p>Download real platform records as CSV.</p></div></div>
                  <div className="admin-report-grid">
                    {[
                      { label: 'Clients & workspaces', count: clients.length, run: () => downloadCsv('clients.csv', [['Workspace', 'Slug', 'Type', 'Owner', 'Owner email', 'Plan', 'Status', 'Users', 'Trial ends', 'Paid until', 'Created'],
                        ...clients.map((c) => [c.name, c.slug, c.business_type, c.owner_name ?? '', c.owner_email ?? '', c.plan_name ?? '', clientStatus(c).label, String(c.active_users), c.trial_ends_at ?? '', c.period_ends_at ?? '', c.created_at])]) },
                      { label: 'Trial requests', count: trials.length, run: () => downloadCsv('trial-requests.csv', [['Business', 'Owner', 'Email', 'Location', 'Plan', 'Price', 'Status', 'Submitted'],
                        ...trials.map((t) => [t.company_name, t.owner_name, t.owner_email, t.location, t.plan_name, t.monthly_price_npr, t.status, t.submitted_at])]) },
                      { label: 'Payments', count: payments.length, run: () => downloadCsv('payments.csv', [['Workspace', 'Slug', 'Plan', 'Base', 'Discount', 'Code', 'Payable', 'Reference', 'Status', 'Submitted'],
                        ...payments.map((p) => [p.company_name, p.slug, p.plan_code, p.base_amount_npr, p.discount_amount_npr, p.discount_code ?? '', p.payable_amount_npr, p.transaction_reference, p.status, p.submitted_at])]) },
                      { label: 'Discount codes', count: discounts.length, run: () => downloadCsv('discount-codes.csv', [['Code', 'Type', 'Value', 'Plan', 'Starts', 'Ends', 'Used', 'Max uses', 'Active'],
                        ...discounts.map((d) => [d.code, d.discount_type, d.discount_value, d.plan_code ?? 'all', d.starts_at ?? '', d.ends_at ?? '', String(d.used_count), d.max_uses ? String(d.max_uses) : '', String(d.active)])]) },
                      { label: 'Activations', count: activations.length, run: () => downloadCsv('activations.csv', [['Workspace', 'Slug', 'Owner email', 'Status', 'Created', 'Expires'],
                        ...activations.map((a) => [a.company_name, a.slug, a.owner_email, a.status, a.created_at, a.expires_at])]) },
                      { label: 'Email delivery log', count: emailLog.length, run: () => downloadCsv('email-log.csv', [['Recipient', 'Subject', 'Status', 'Error', 'When'],
                        ...emailLog.map((e) => [e.recipient, e.subject, e.status, e.error ?? '', e.created_at])]) },
                    ].map((r) => (
                      <button key={r.label} type="button" className="admin-report-card" onClick={() => { r.run(); showToast('success', `${r.label} CSV downloaded.`); }}>
                        <Download size={18} /><span><strong>{r.label}</strong><small>{r.count} records</small></span>
                      </button>
                    ))}
                  </div>
                </section>
              )}
              {page === 'settings' && settings && (
                <SettingsForm settings={settings} onSave={(next) => void act(async () => {
                  await call('settings', { method: 'PATCH', body: JSON.stringify(next) });
                }, 'Platform settings saved. New trials use the updated length.')} />
              )}
            </>
          )}
        </main>
      </div>
      {renderModal()}
    </div>
  );

  async function clientAction(action: string, client: Client): Promise<void> {
    setMenuId('');
    if (action === 'detail') { await openClientDetail(client); return; }
    if (action === 'resend') { await act(() => resendActivation(client), 'New activation link created.'); return; }
    if (action === 'suspend') { await act(async () => { await call(`clients/${client.id}/suspend`, { method: 'POST' }); }, `${client.name} suspended.`); return; }
    if (action === 'reactivate') { await act(async () => { await call(`clients/${client.id}/reactivate`, { method: 'POST' }); }, `${client.name} reactivated.`); return; }
    setSelectedClient(client);
    setModal(action);
  }

  async function downloadReceipt(payment: Payment): Promise<void> {
    try {
      const response = await apiFetchRaw(`/api/v1/auth/billing/admin/payments/${payment.id}/receipt`, {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) throw new Error('Receipt download failed.');
      const url = URL.createObjectURL(await response.blob());
      const a = document.createElement('a'); a.href = url; a.download = payment.receipt_file_name; a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (cause) {
      showToast('error', errorMessage(cause));
    }
  }

  function renderModal() {
    if (!modal) return null;
    const close = () => setModal('');
    if (modal.startsWith('reject:')) {
      const trial = trials.find((t) => t.id === modal.slice(7));
      return <ReasonModal title="Reject trial request" label="Reason (emailed to the owner)"
        placeholder="e.g. We could not verify the business details."
        onClose={close} submitLabel="Reject request"
        onSubmit={(reason) => { close(); if (trial) void act(() => decideTrial(trial, false, reason), 'Trial request rejected.'); }} />;
    }
    if (modal.startsWith('pay-verify:') || modal.startsWith('pay-reject:')) {
      const verify = modal.startsWith('pay-verify:');
      const id = modal.split(':')[1];
      return <ReasonModal title={verify ? 'Verify payment' : 'Reject payment'}
        label={verify ? 'Note (optional)' : 'Reason for rejecting'}
        placeholder={verify ? 'e.g. Matched eSewa statement.' : 'e.g. Receipt amount does not match.'}
        required={!verify} onClose={close} submitLabel={verify ? 'Verify payment' : 'Reject payment'}
        onSubmit={(note) => { close(); void act(async () => {
          await call(`payments/${id}/${verify ? 'verify' : 'reject'}`, { method: 'POST', body: JSON.stringify({ note }) });
        }, verify ? 'Payment verified — one paid month added.' : 'Payment rejected.'); }} />;
    }
    if (modal === 'add-client') {
      return <AddClientModal plans={plans} onClose={close} onSubmit={(input) => {
        close();
        void act(async () => {
          const result = await call<{ activationPath: string; tenantSlug: string; deliveryStatus: string }>(
            'clients', { method: 'POST', body: JSON.stringify(input) });
          setActivationLink({
            url: new URL(result.activationPath, window.location.origin).toString(),
            slug: result.tenantSlug,
            note: result.deliveryStatus === 'sent' ? 'Activation email sent to the owner.' : 'Email was not sent — share this secure link with the owner.',
          });
        }, 'Client workspace created.');
      }} />;
    }
    if (modal === 'discount') {
      return <DiscountModal plans={plans} existing={editingDiscount} onClose={close} onSubmit={(input) => {
        close();
        void act(async () => {
          if (editingDiscount) await call(`discount-codes/${editingDiscount.id}`, { method: 'PATCH', body: JSON.stringify(input) });
          else await call('discount-codes', { method: 'POST', body: JSON.stringify(input) });
        }, editingDiscount ? 'Discount code updated.' : 'Discount code created.');
      }} />;
    }
    if (modal === 'extend-trial' && selectedClient) {
      return <NumberModal title={`Extend trial — ${selectedClient.name}`} label="Extra trial days"
        hint="Added from today or the current trial end, whichever is later." min={1} max={90} initial={7}
        onClose={close} submitLabel="Extend trial"
        onSubmit={(days) => { close(); void act(async () => {
          await call(`clients/${selectedClient.id}/extend-trial`, { method: 'POST', body: JSON.stringify({ days }) });
        }, `Trial extended by ${days} days.`); }} />;
    }
    if (modal === 'convert-paid' && selectedClient) {
      return <NumberModal title={`Convert to paid — ${selectedClient.name}`} label="Paid months"
        hint="Marks the subscription active without a payment record. Use after offline payment."
        min={1} max={24} initial={1} onClose={close} submitLabel="Convert to paid"
        onSubmit={(months) => { close(); void act(async () => {
          await call(`clients/${selectedClient.id}/convert-paid`, { method: 'POST', body: JSON.stringify({ months }) });
        }, `Converted to paid for ${months} month${months === 1 ? '' : 's'}.`); }} />;
    }
    if (modal === 'change-plan' && selectedClient) {
      return <ChangePlanModal client={selectedClient} plans={plans} onClose={close}
        onSubmit={(planCode) => { close(); void act(async () => {
          await call(`clients/${selectedClient.id}/plan`, { method: 'PATCH', body: JSON.stringify({ planCode }) });
        }, 'Plan changed.'); }} />;
    }
    if (modal === 'client-detail' && selectedClient) {
      const st = clientStatus(selectedClient);
      return (
        <ModalShell title={selectedClient.name} subtitle={`${selectedClient.slug} · ${selectedClient.business_type.replace('_', ' ')}`}
          icon={<Building2 size={18} />} size="lg" onClose={close}
          footer={<button type="button" className="secondary-action" onClick={close}>Close</button>}>
          <div className="admin-detail-grid">
            <div><span>Status</span><strong>{st.label}</strong></div>
            <div><span>Plan</span><strong>{selectedClient.plan_name ?? 'No plan'} · {money(selectedClient.monthly_price_snapshot_npr)}/mo</strong></div>
            <div><span>Owner</span><strong>{selectedClient.owner_name ?? '—'} · {selectedClient.owner_email ?? '—'}</strong></div>
            <div><span>Users</span><strong>{selectedClient.active_users} active</strong></div>
            <div><span>Trial</span><strong>{dateText(selectedClient.trial_started_at)} → {dateText(selectedClient.trial_ends_at)}</strong></div>
            <div><span>Paid period</span><strong>{dateText(selectedClient.period_started_at)} → {dateText(selectedClient.period_ends_at)}</strong></div>
            <div><span>Discount</span><strong>{selectedClient.discount_type ? `${selectedClient.discount_type} ${selectedClient.discount_value}` : 'None'}</strong></div>
            <div><span>Created</span><strong>{dateText(selectedClient.created_at)}</strong></div>
          </div>
          <h3>Users</h3>
          {!clientDetail ? <p>Loading users…</p> : clientDetail.users.length === 0 ? <p>No users.</p> : (
            <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th>Last login</th></tr></thead>
              <tbody>{clientDetail.users.map((u, i) => <tr key={i}>
                <td><strong>{String(u.display_name)}</strong></td><td>{String(u.email)}</td><td>{String(u.role)}</td>
                <td>{String(u.status)}{u.email_verified_at ? '' : ' · not activated'}</td>
                <td>{dateText(u.last_login_at as string | null)}</td></tr>)}</tbody></table></div>
          )}
          <h3>Payments</h3>
          {!clientDetail ? <p>Loading payments…</p> : clientDetail.payments.length === 0 ? <p>No payments yet.</p> : (
            <div className="admin-table-wrap"><table className="admin-table"><thead><tr><th>Amount</th><th>Reference</th><th>Status</th><th>Submitted</th></tr></thead>
              <tbody>{clientDetail.payments.map((p, i) => <tr key={i}>
                <td>{money(p.payable_amount_npr as string)}</td><td>{String(p.transaction_reference)}</td>
                <td>{String(p.status)}</td><td>{dateText(p.submitted_at as string)}</td></tr>)}</tbody></table></div>
          )}
        </ModalShell>
      );
    }
    return null;
  }
}

function KpiCard({ label, kpi, Icon, days }: { label: string; kpi: Kpi; Icon: typeof Users; days: number }) {
  return (
    <article className="admin-kpi">
      <span className="admin-kpi-icon"><Icon size={19} /></span>
      <span className="admin-kpi-label">{label}</span>
      <strong>{kpi.value}</strong>
      {kpi.percent !== null ? (
        <small className={kpi.percent >= 0 ? 'up' : 'down'}>
          {kpi.percent >= 0 ? <TrendingUp size={13} /> : <TrendingDown size={13} />}
          {kpi.percent >= 0 ? '+' : ''}{kpi.percent}% <span>vs previous {days} days</span>
        </small>
      ) : kpi.period > 0 ? (
        <small className="up"><TrendingUp size={13} /> +{kpi.period} <span>new in last {days} days</span></small>
      ) : (
        <small className="flat">→ 0 <span>new in last {days} days</span></small>
      )}
    </article>
  );
}

function GrowthChart({ series, tab }: { series: Overview['series']; tab: 'clients' | 'trials' | 'subscriptions' }) {
  const width = 640; const height = 240; const pad = 34;
  const values = series.map((s) => s[tab]);
  const max = Math.max(1, ...values);
  const stepX = series.length > 1 ? (width - pad * 2) / (series.length - 1) : 0;
  const points = values.map((v, i) => [pad + i * stepX, height - pad - (v / max) * (height - pad * 2)] as const);
  const line = points.map((p) => p.join(',')).join(' ');
  const area = `${pad},${height - pad} ${line} ${width - pad},${height - pad}`;
  const ticks = [0, Math.ceil(max / 2), max].filter((v, i, a) => a.indexOf(v) === i);
  const labelIdx = series.map((_, i) => i).filter((i) => i % Math.ceil(series.length / 7) === 0 || i === series.length - 1);
  return (
    <svg className="admin-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Platform growth: ${tab}`}>
      {ticks.map((t) => {
        const y = height - pad - (t / max) * (height - pad * 2);
        return <g key={t}><line x1={pad} x2={width - pad} y1={y} y2={y} className="admin-chart-grid" />
          <text x={pad - 8} y={y + 4} textAnchor="end" className="admin-chart-text">{t}</text></g>;
      })}
      <polygon points={area} className="admin-chart-area" />
      <polyline points={line} className="admin-chart-line" />
      {points.filter((_, i) => labelIdx.includes(i)).map(([x, y], i) => (
        <circle key={i} cx={x} cy={y} r={4} className="admin-chart-dot" />
      ))}
      {labelIdx.map((i) => (
        <text key={i} x={pad + i * stepX} y={height - 10} textAnchor="middle" className="admin-chart-text">
          {new Date(`${series[i].day}T00:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}
        </text>
      ))}
    </svg>
  );
}

function PlanDonut({ distribution }: { distribution: Overview['planDistribution'] }) {
  const total = distribution.reduce((sum, d) => sum + d.clients, 0);
  const colors = ['#166534', '#22c55e', '#86efac', '#bbf7d0'];
  const radius = 62; const circumference = 2 * Math.PI * radius;
  let offset = 0;
  return (
    <div className="admin-donut-wrap">
      <svg viewBox="0 0 160 160" className="admin-donut" role="img" aria-label="Plan distribution">
        <circle cx={80} cy={80} r={radius} className="admin-donut-track" />
        {total > 0 && distribution.map((d, i) => {
          const frac = d.clients / total;
          const el = <circle key={d.code} cx={80} cy={80} r={radius} fill="none"
            stroke={colors[i % colors.length]} strokeWidth={20}
            strokeDasharray={`${frac * circumference} ${circumference}`}
            strokeDashoffset={-offset * circumference}
            transform="rotate(-90 80 80)" />;
          offset += frac;
          return el;
        })}
        <text x={80} y={78} textAnchor="middle" className="admin-donut-total">{total}</text>
        <text x={80} y={98} textAnchor="middle" className="admin-donut-label">Clients</text>
      </svg>
      <ul className="admin-donut-legend">
        {distribution.map((d, i) => (
          <li key={d.code}><span className="admin-dot" style={{ background: colors[i % colors.length] }} />
            {d.name} <strong>{d.clients}</strong>
            <span>{total > 0 ? `${Math.round((d.clients / total) * 100)}%` : '0%'}</span></li>
        ))}
      </ul>
    </div>
  );
}

function ClientMenu({ client, open, setOpen, onAction }: {
  client: Client; open: boolean; setOpen: (id: string) => void;
  onAction: (action: string, client: Client) => void;
}) {
  const suspended = client.tenant_status === 'suspended';
  return (
    <span className="list-menu-wrap">
      <button type="button" className="row-action" aria-label={`Actions for ${client.name}`} aria-expanded={open}
        onClick={() => setOpen(open ? '' : client.id)}><MoreVertical size={16} /></button>
      {open && (
        <span className="list-menu">
          <button type="button" onClick={() => onAction('detail', client)}>View detail</button>
          {!client.owner_activated && <button type="button" onClick={() => onAction('resend', client)}>Resend activation</button>}
          <button type="button" onClick={() => onAction('change-plan', client)}>Change plan</button>
          <button type="button" onClick={() => onAction('extend-trial', client)}>Extend trial</button>
          <button type="button" onClick={() => onAction('convert-paid', client)}>Convert to paid</button>
          {suspended
            ? <button type="button" onClick={() => onAction('reactivate', client)}>Reactivate workspace</button>
            : <button type="button" onClick={() => onAction('suspend', client)}>Suspend workspace</button>}
        </span>
      )}
    </span>
  );
}

function Dashboard(props: {
  overview: Overview; days: number; setDays: (d: number) => void;
  chartTab: 'clients' | 'trials' | 'subscriptions'; setChartTab: (t: 'clients' | 'trials' | 'subscriptions') => void;
  pendingTrials: Trial[]; clients: Client[]; settings: Settings | null; go: (p: Page) => void;
  onApprove: (t: Trial) => void; onReject: (t: Trial) => void;
  onAddClient: () => void; onCreateDiscount: () => void; onTestEmail: () => void;
  clientMenu: string; setClientMenu: (id: string) => void;
  onClientAction: (action: string, client: Client) => void;
}) {
  const { overview, days } = props;
  const trialDays = props.settings?.trial_days ?? 15;
  const avgLeft = overview.trialStatus.avgDaysLeft;
  const trialPct = overview.trialStatus.activeTrials > 0
    ? Math.min(100, Math.max(0, ((trialDays - avgLeft) / trialDays) * 100)) : 0;
  return (
    <>
      <div className="admin-page-head">
        <div><h1>Platform Control Center</h1>
          <p>Manage clients, trials, subscriptions, payments and platform settings.</p></div>
        <CustomSelect aria-label="Dashboard period" value={String(days)}
          onChange={(e) => props.setDays(Number(e.target.value))}>
          <option value="7">Last 7 days</option>
          <option value="30">Last 30 days</option>
          <option value="90">Last 90 days</option>
        </CustomSelect>
      </div>
      <div className="admin-dash-grid">
        <div className="admin-dash-main">
          <div className="admin-kpis">
            <KpiCard label="Clients" kpi={overview.kpis.clients} Icon={Users} days={days} />
            <KpiCard label="Trial Requests" kpi={overview.kpis.trialRequests} Icon={FlaskConical} days={days} />
            <KpiCard label="Active Trials" kpi={overview.kpis.activeTrials} Icon={PlayCircle} days={days} />
            <KpiCard label="Expired Trials" kpi={overview.kpis.expiredTrials} Icon={TimerOff} days={days} />
            <KpiCard label="Paid Subscriptions" kpi={overview.kpis.paidSubscriptions} Icon={CreditCard} days={days} />
          </div>
          <div className="admin-dash-row">
            <section className="admin-panel admin-growth">
              <div className="admin-panel-head"><h2>Platform Growth</h2>
                <div className="list-tabs" role="tablist" aria-label="Growth series">
                  {(['clients', 'trials', 'subscriptions'] as const).map((t) => (
                    <button key={t} type="button" role="tab" aria-selected={props.chartTab === t}
                      className={props.chartTab === t ? 'active' : ''} onClick={() => props.setChartTab(t)}>
                      {t[0].toUpperCase() + t.slice(1)}
                    </button>
                  ))}
                </div></div>
              <GrowthChart series={overview.series} tab={props.chartTab} />
            </section>
            <section className="admin-panel">
              <div className="admin-panel-head"><h2>Plan Distribution</h2></div>
              <PlanDonut distribution={overview.planDistribution} />
            </section>
          </div>
          <section className="admin-panel">
            <div className="admin-panel-head"><h2><FlaskConical size={18} /> Trial Requests</h2>
              <button type="button" className="admin-view-all" onClick={() => props.go('trials')}>View All →</button></div>
            {props.pendingTrials.length === 0 && <p className="admin-empty-text">No pending trial requests.</p>}
            {props.pendingTrials.slice(0, 4).map((t) => (
              <article className="admin-list-row" key={t.id}>
                <span className="list-party-icon"><Building2 size={16} /></span>
                <div className="admin-list-main"><strong>{t.company_name}</strong>
                  <small>{t.business_type.replace('_', ' ')} · {t.location} · {t.owner_name}</small></div>
                <strong className="admin-list-amount">{money(t.monthly_price_npr)} / month</strong>
                <span className="admin-row-actions">
                  <button type="button" className="admin-approve" onClick={() => props.onApprove(t)}><Check size={14} /> Approve</button>
                  <button type="button" className="admin-reject" onClick={() => props.onReject(t)}><X size={14} /> Reject</button>
                </span>
              </article>
            ))}
          </section>
          <div className="admin-dash-row admin-dash-row-2">
            <section className="admin-panel">
              <div className="admin-panel-head"><h2><Building2 size={18} /> Clients &amp; Workspaces</h2>
                <button type="button" className="admin-view-all" onClick={() => props.go('clients')}>View All →</button></div>
              {props.clients.length === 0 && <p className="admin-empty-text">No client workspaces yet.</p>}
              {props.clients.slice(0, 5).map((c) => { const st = clientStatus(c); return (
                <article className="admin-list-row" key={c.id}>
                  <span className="list-party-icon"><Building2 size={16} /></span>
                  <div className="admin-list-main"><strong>{c.name}</strong>
                    <small>{c.plan_name ?? 'No plan'} · {c.active_users} user{c.active_users === 1 ? '' : 's'}</small></div>
                  <span className={`list-status ${st.tone === 'ok' ? 'settled' : st.tone === 'trial' ? 'trial' : st.tone === 'bad' ? 'due' : 'muted'}`}>{st.label}</span>
                  <ClientMenu client={c} open={props.clientMenu === c.id} setOpen={props.setClientMenu} onAction={props.onClientAction} />
                </article>); })}
            </section>
            <section className="admin-panel">
              <div className="admin-panel-head"><h2><Clock3 size={18} /> Recent Activity</h2>
                <button type="button" className="admin-view-all" onClick={() => props.go('reports')}>View All →</button></div>
              {overview.activity.length === 0 && <p className="admin-empty-text">No platform activity yet.</p>}
              <ul className="admin-activity">
                {overview.activity.slice(0, 6).map((a, i) => (
                  <li key={i}><span className="admin-activity-dot" />
                    <div><strong>{activityLabel(a.kind)}</strong>
                      <small>{activityDetail(a)}</small></div>
                    <time>{ago(a.created_at)}</time></li>
                ))}
              </ul>
            </section>
          </div>
        </div>
        <aside className="admin-dash-side">
          <section className="admin-panel">
            <div className="admin-panel-head"><h2><Zap size={18} /> Quick Actions</h2></div>
            <div className="admin-quick">
              <button type="button" onClick={props.onAddClient}><Plus size={15} /> Add Client</button>
              <button type="button" onClick={props.onAddClient}><Plus size={15} /> Create Workspace</button>
              <button type="button" onClick={props.onTestEmail}><Mail size={15} /> Send Test Email</button>
              <button type="button" onClick={props.onCreateDiscount}><Tag size={15} /> Create Discount</button>
              <button type="button" onClick={() => props.go('settings')}><Settings size={15} /> Platform Settings</button>
            </div>
          </section>
          <section className="admin-panel">
            <div className="admin-panel-head"><h2><FlaskConical size={18} /> Trial Status</h2></div>
            {overview.trialStatus.activeTrials > 0 ? <>
              <p className="admin-trial-line"><strong>{overview.trialStatus.activeTrials}</strong> active trial{overview.trialStatus.activeTrials === 1 ? '' : 's'} · avg {avgLeft} of {trialDays} days left</p>
              <div className="admin-progress"><span style={{ width: `${trialPct}%` }} /></div>
              <small>{avgLeft} days remaining on average</small>
            </> : <p className="admin-empty-text">No active trials right now.</p>}
          </section>
          <section className="admin-panel">
            <div className="admin-panel-head"><h2><Wallet size={18} /> Revenue &amp; Collections</h2></div>
            <dl className="admin-revenue">
              <div><dt>Collected (last {days} days)</dt><dd>{money(overview.revenue.periodNpr)}</dd></div>
              <div><dt>Collected (all time)</dt><dd>{money(overview.revenue.totalNpr)}</dd></div>
              <div><dt>Pending verification</dt><dd>{money(overview.revenue.pendingNpr)} · {overview.pendingPayments} payment{overview.pendingPayments === 1 ? '' : 's'}</dd></div>
            </dl>
            <button type="button" className="secondary-action admin-wide-btn" onClick={() => props.go('payments')}>Review Payments</button>
          </section>
        </aside>
      </div>
    </>
  );
}

function activityLabel(kind: string): string {
  const labels: Record<string, string> = {
    trial_request_received: 'Trial request received',
    trial_approved: 'Trial approved — activation link created',
    trial_rejected: 'Trial request rejected',
    owner_invite_issued: 'Workspace activation link created',
    client_created: 'Client added',
    client_suspended: 'Workspace suspended',
    client_reactivated: 'Workspace reactivated',
    client_plan_changed: 'Client plan changed',
    trial_extended: 'Trial extended',
    converted_to_paid: 'Converted to paid',
    payment_submitted: 'Payment submitted',
    payment_verifyd: 'Payment verified',
    payment_rejectd: 'Payment rejected',
    plan_updated: 'Plan updated',
    subscription_discount_updated: 'Client discount updated',
    discount_code_created: 'Discount code created',
    discount_code_updated: 'Discount code updated',
    discount_code_deleted: 'Discount code deleted',
    activation_revoked: 'Activation link revoked',
    platform_settings_updated: 'Platform settings updated',
    email_test_sent: 'Test email sent',
  };
  return labels[kind] ?? kind.replace(/_/g, ' ');
}
function activityDetail(a: Overview['activity'][number]): string {
  const d = a.details ?? {};
  const parts = [d.companyName, d.tenantSlug, d.planCode, d.code, d.amountNpr ? money(String(d.amountNpr)) : '']
    .filter(Boolean).map(String);
  return parts.join(' · ') || a.entity_type.replace(/_/g, ' ');
}

function ClientsPage({ mode, clients, search, setSearch, menuId, setMenuId, onAdd, onAction }: {
  mode: 'workspaces' | 'clients'; clients: Client[]; search: string; setSearch: (s: string) => void;
  menuId: string; setMenuId: (id: string) => void; onAdd: () => void;
  onAction: (action: string, client: Client) => void;
}) {
  const [statusFilter, setStatusFilter] = useState('all');
  const visible = clients.filter((c) => statusFilter === 'all' || clientStatus(c).label === statusFilter);
  return (
    <section className="admin-panel">
      <div className="admin-panel-head">
        <div><h2>{mode === 'workspaces' ? 'Workspaces' : 'Clients'}</h2>
          <p>{mode === 'workspaces' ? 'Every tenant workspace on the platform.' : 'Workspace owners, plans and account status.'}</p></div>
        <button type="button" className="primary-action" onClick={onAdd}><Plus size={15} /> {mode === 'workspaces' ? 'Create Workspace' : 'Add Client'}</button>
      </div>
      <div className="admin-toolbar">
        <label className="list-search"><Search size={16} />
          <input aria-label="Search clients" placeholder="Search name, slug, owner, plan..." value={search}
            onChange={(e) => setSearch(e.target.value)} /></label>
        <CustomSelect aria-label="Filter by status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="all">All statuses</option>
          <option value="Active">Active</option>
          <option value="Trialing">Trialing</option>
          <option value="Expired">Expired</option>
          <option value="Suspended">Suspended</option>
          <option value="Not Activated">Not Activated</option>
        </CustomSelect>
        <span className="admin-count">{visible.length} of {clients.length}</span>
      </div>
      {visible.length === 0 && <p className="admin-empty-text">No {mode} match.</p>}
      <div className="admin-table-wrap"><table className="admin-table"><thead><tr>
        {mode === 'workspaces'
          ? <><th>Workspace</th><th>Type</th><th>Plan</th><th>Users</th><th>Status</th><th>Created</th><th>Actions</th></>
          : <><th>Client</th><th>Owner</th><th>Plan</th><th>Users</th><th>Status</th><th>Trial / Paid until</th><th>Actions</th></>}
      </tr></thead><tbody>
        {visible.map((c) => { const st = clientStatus(c); return <tr key={c.id}>
          <td><span className="list-party-cell"><span className="list-party-icon"><Building2 size={16} /></span>
            <span><strong className="record-primary">{c.name}</strong><small className="record-sub">{c.slug}</small></span></span></td>
          {mode === 'workspaces'
            ? <td>{c.business_type.replace('_', ' ')}</td>
            : <td>{c.owner_name ?? '—'}<small>{c.owner_email ?? ''}</small></td>}
          <td>{c.plan_name ?? 'No plan'}{c.monthly_price_snapshot_npr && <small>{money(c.monthly_price_snapshot_npr)}/mo</small>}</td>
          <td>{c.active_users}</td>
          <td><span className={`list-status ${st.tone === 'ok' ? 'settled' : st.tone === 'trial' ? 'trial' : st.tone === 'bad' ? 'due' : 'muted'}`}>{st.label}</span></td>
          <td>{mode === 'workspaces' ? dateText(c.created_at) : dateText(c.period_ends_at ?? c.trial_ends_at)}</td>
          <td><ClientMenu client={c} open={menuId === c.id} setOpen={setMenuId} onAction={onAction} /></td>
        </tr>; })}
      </tbody></table></div>
    </section>
  );
}

function PlansPage({ plans, setPlans, onSave }: {
  plans: Plan[]; setPlans: (p: Plan[]) => void; onSave: (p: Plan) => void;
}) {
  return (
    <section className="admin-panel">
      <div className="admin-panel-head"><div><h2>Plans &amp; Pricing</h2>
        <p>Monthly price, user limit and included features. Existing subscriptions keep their price snapshot until plan change.</p></div></div>
      <div className="admin-plans">
        {plans.map((plan) => (
          <article className="admin-plan-card" key={plan.code}>
            <h3>{plan.name}</h3>
            <label>Monthly price (NPR)<input aria-label={`${plan.name} monthly price`} inputMode="decimal"
              placeholder="e.g. 1900" value={plan.monthly_price_npr}
              onChange={(e) => setPlans(plans.map((p) => p.code === plan.code ? { ...p, monthly_price_npr: e.target.value } : p))} /></label>
            <label>Max users<input aria-label={`${plan.name} max users`} type="number" min={1} max={500}
              value={plan.max_users}
              onChange={(e) => setPlans(plans.map((p) => p.code === plan.code ? { ...p, max_users: Number(e.target.value) } : p))} /></label>
            <div className="admin-plan-features">
              {plan.features.map((f) => (
                <label key={f.code} className={f.enabled ? 'enabled' : ''}>
                  <input type="checkbox" checked={Boolean(f.enabled)}
                    onChange={(e) => setPlans(plans.map((p) => p.code === plan.code
                      ? { ...p, features: p.features.map((x) => x.code === f.code ? { ...x, enabled: e.target.checked } : x) } : p))} />
                  {f.name}
                </label>
              ))}
            </div>
            <button type="button" className="primary-action" onClick={() => onSave(plan)}>Save {plan.name}</button>
          </article>
        ))}
      </div>
    </section>
  );
}

function SettingsForm({ settings, onSave }: {
  settings: Settings;
  onSave: (next: { platformName: string; supportEmail: string; trialDays: number; activationExpiryHours: number }) => void;
}) {
  const [form, setForm] = useState({
    platformName: settings.platform_name, supportEmail: settings.support_email,
    trialDays: settings.trial_days, activationExpiryHours: settings.activation_expiry_hours,
  });
  return (
    <section className="admin-panel admin-settings">
      <div className="admin-panel-head"><div><h2>Platform Settings</h2>
        <p>Applied to new trial approvals, manual clients and activation links.</p></div></div>
      <form noValidate onSubmit={(e) => { e.preventDefault(); onSave(form); }}>
        <div className="live-form-grid">
          <label>Platform name<input placeholder="e.g. Softvisory" maxLength={80} value={form.platformName}
            onChange={(e) => setForm({ ...form, platformName: e.target.value })} />
            <small className="field-hint">Shown in admin and emails.</small></label>
          <label>Support email<input placeholder="e.g. support@softvisory.com" type="email" maxLength={254}
            value={form.supportEmail} onChange={(e) => setForm({ ...form, supportEmail: e.target.value })} />
            <small className="field-hint">Optional contact for clients.</small></label>
          <label>Trial length (days)<input type="number" min={1} max={90} value={form.trialDays}
            onChange={(e) => setForm({ ...form, trialDays: Number(e.target.value) })} />
            <small className="field-hint">1–90 days for new trials.</small></label>
          <label>Activation link expiry (hours)<input type="number" min={1} max={336} value={form.activationExpiryHours}
            onChange={(e) => setForm({ ...form, activationExpiryHours: Number(e.target.value) })} />
            <small className="field-hint">1–336 hours (48 = 2 days).</small></label>
        </div>
        <button type="submit" className="primary-action">Save settings</button>
      </form>
    </section>
  );
}

function ReasonModal({ title, label, placeholder, required = true, submitLabel, onClose, onSubmit }: {
  title: string; label: string; placeholder: string; required?: boolean; submitLabel: string;
  onClose: () => void; onSubmit: (value: string) => void;
}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  return (
    <ModalShell title={title} icon={<CalendarClock size={18} />} onClose={onClose} noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (required && value.trim().length < 2) { setError('Enter at least 2 characters.'); return; }
        onSubmit(value.trim());
      }}
      footer={<><button type="button" className="secondary-action" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-action">{submitLabel}</button></>}>
      <label>{label}<textarea placeholder={placeholder} maxLength={500} value={value}
        onChange={(e) => setValue(e.target.value)} /></label>
      {error && <p className="portal-error" role="alert">{error}</p>}
    </ModalShell>
  );
}

function NumberModal({ title, label, hint, min, max, initial, submitLabel, onClose, onSubmit }: {
  title: string; label: string; hint: string; min: number; max: number; initial: number;
  submitLabel: string; onClose: () => void; onSubmit: (value: number) => void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState('');
  return (
    <ModalShell title={title} icon={<CalendarClock size={18} />} onClose={onClose} noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!Number.isInteger(value) || value < min || value > max) { setError(`Enter a whole number between ${min} and ${max}.`); return; }
        onSubmit(value);
      }}
      footer={<><button type="button" className="secondary-action" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-action">{submitLabel}</button></>}>
      <label>{label}<input type="number" min={min} max={max} value={value}
        onChange={(e) => setValue(Number(e.target.value))} />
        <small className="field-hint">{hint}</small></label>
      {error && <p className="portal-error" role="alert">{error}</p>}
    </ModalShell>
  );
}

function ChangePlanModal({ client, plans, onClose, onSubmit }: {
  client: Client; plans: Plan[]; onClose: () => void; onSubmit: (planCode: string) => void;
}) {
  const [planCode, setPlanCode] = useState(client.plan_code ?? plans[0]?.code ?? '');
  return (
    <ModalShell title={`Change plan — ${client.name}`} subtitle="Price snapshot updates to the new plan price."
      icon={<Tag size={18} />} onClose={onClose} noValidate
      onSubmit={(e) => { e.preventDefault(); onSubmit(planCode); }}
      footer={<><button type="button" className="secondary-action" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-action">Save plan</button></>}>
      <label>Plan<CustomSelect aria-label="Plan" value={planCode} onChange={(e) => setPlanCode(e.target.value)}>
        {plans.map((p) => <option key={p.code} value={p.code}>{p.name} — {money(p.monthly_price_npr)}/month · {p.max_users} users</option>)}
      </CustomSelect></label>
    </ModalShell>
  );
}

function AddClientModal({ plans, onClose, onSubmit }: {
  plans: Plan[]; onClose: () => void;
  onSubmit: (input: Record<string, string>) => void;
}) {
  const [form, setForm] = useState({ companyName: '', businessType: 'furniture', location: '', ownerName: '', ownerEmail: '', planCode: plans[1]?.code ?? plans[0]?.code ?? 'business' });
  const [error, setError] = useState('');
  const set = (key: string, value: string) => setForm({ ...form, [key]: value });
  return (
    <ModalShell title="Add Client" subtitle="Creates the workspace, trial subscription and owner activation link."
      icon={<Building2 size={18} />} size="lg" onClose={onClose} noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (form.companyName.trim().length < 2) { setError('Enter the business name, e.g. Daunne Furniture.'); return; }
        if (!form.ownerName.trim()) { setError('Enter the owner name.'); return; }
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.ownerEmail.trim())) { setError('Enter a valid owner email, e.g. owner@business.com.'); return; }
        onSubmit(form);
      }}
      footer={<><button type="button" className="secondary-action" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-action">Create workspace</button></>}>
      <div className="live-form-grid">
        <label>Business name<input placeholder="e.g. Daunne Furniture" maxLength={160} value={form.companyName} onChange={(e) => set('companyName', e.target.value)} /></label>
        <label>Business type<CustomSelect aria-label="Business type" value={form.businessType} onChange={(e) => set('businessType', e.target.value)}>
          <option value="furniture">Furniture</option>
          <option value="tiles_marble">Tiles &amp; Marble</option>
          <option value="hardware">Hardware</option>
        </CustomSelect></label>
        <label>Owner name<input placeholder="e.g. Ram Gaihre" maxLength={160} value={form.ownerName} onChange={(e) => set('ownerName', e.target.value)} /></label>
        <label>Owner email<input placeholder="e.g. owner@business.com" type="email" maxLength={254} value={form.ownerEmail} onChange={(e) => set('ownerEmail', e.target.value)} />
          <small className="field-hint">Activation link is emailed here.</small></label>
        <label>Location<input placeholder="e.g. Kawasoti-3, Nawalpur" maxLength={160} value={form.location} onChange={(e) => set('location', e.target.value)} /></label>
        <label>Plan<CustomSelect aria-label="Plan" value={form.planCode} onChange={(e) => set('planCode', e.target.value)}>
          {plans.map((p) => <option key={p.code} value={p.code}>{p.name} — {money(p.monthly_price_npr)}/month</option>)}
        </CustomSelect></label>
      </div>
      {error && <p className="portal-error" role="alert">{error}</p>}
    </ModalShell>
  );
}

function DiscountModal({ plans, existing, onClose, onSubmit }: {
  plans: Plan[]; existing: DiscountCode | null; onClose: () => void;
  onSubmit: (input: Record<string, unknown>) => void;
}) {
  const [form, setForm] = useState({
    code: existing?.code ?? '', discountType: existing?.discount_type ?? 'percentage',
    discountValue: existing ? String(Number(existing.discount_value)) : '50',
    planCode: existing?.plan_code ?? '',
    startsAt: existing?.starts_at ? existing.starts_at.slice(0, 10) : '',
    endsAt: existing?.ends_at ? existing.ends_at.slice(0, 10) : '',
    maxUses: existing?.max_uses ? String(existing.max_uses) : '',
    active: existing ? existing.active : true,
  });
  const [error, setError] = useState('');
  const set = (key: string, value: string | boolean) => setForm({ ...form, [key]: value });
  return (
    <ModalShell title={existing ? `Edit discount — ${existing.code}` : 'Create Discount'}
      subtitle="Owners enter this code when submitting payment."
      icon={<BadgePercent size={18} />} size="lg" onClose={onClose} noValidate
      onSubmit={(e) => {
        e.preventDefault();
        if (!/^[A-Za-z0-9][A-Za-z0-9-]{2,31}$/.test(form.code.trim())) { setError('Code must be 3–32 letters, numbers or hyphens, e.g. NEWYEAR50.'); return; }
        const value = Number(form.discountValue);
        if (!value || value <= 0) { setError('Enter a discount value above zero.'); return; }
        if (form.discountType === 'percentage' && value > 100) { setError('Percentage discounts cannot exceed 100%.'); return; }
        if (form.startsAt && form.endsAt && form.endsAt <= form.startsAt) { setError('End date must be after the start date.'); return; }
        onSubmit({
          code: form.code.trim().toUpperCase(), discountType: form.discountType,
          discountValue: form.discountValue, planCode: form.planCode || null,
          startsAt: form.startsAt ? `${form.startsAt}T00:00:00.000Z` : null,
          endsAt: form.endsAt ? `${form.endsAt}T23:59:59.000Z` : null,
          maxUses: form.maxUses ? Number(form.maxUses) : null, active: form.active,
        });
      }}
      footer={<><button type="button" className="secondary-action" onClick={onClose}>Cancel</button>
        <button type="submit" className="primary-action">{existing ? 'Save discount' : 'Create discount'}</button></>}>
      <div className="live-form-grid">
        <label>Code<input placeholder="e.g. NEWYEAR50" maxLength={32} value={form.code}
          onChange={(e) => set('code', e.target.value.toUpperCase())} />
          <small className="field-hint">Letters, numbers, hyphens.</small></label>
        <label>Discount type<CustomSelect aria-label="Discount type" value={form.discountType} onChange={(e) => set('discountType', e.target.value)}>
          <option value="percentage">Percentage (%)</option>
          <option value="fixed">Fixed amount (NPR)</option>
        </CustomSelect></label>
        <label>{form.discountType === 'percentage' ? 'Percent off' : 'Amount off (NPR)'}
          <input placeholder={form.discountType === 'percentage' ? 'e.g. 50' : 'e.g. 950'} inputMode="decimal"
            value={form.discountValue} onChange={(e) => set('discountValue', e.target.value)} /></label>
        <label>Plan<CustomSelect aria-label="Plan" value={form.planCode} onChange={(e) => set('planCode', e.target.value)}>
          <option value="">All plans</option>
          {plans.map((p) => <option key={p.code} value={p.code}>{p.name}</option>)}
        </CustomSelect></label>
        <label>Starts<DateField aria-label="Starts" value={form.startsAt} onChange={(e) => set('startsAt', e.target.value)} />
          <small className="field-hint">Optional.</small></label>
        <label>Ends<DateField aria-label="Ends" value={form.endsAt} onChange={(e) => set('endsAt', e.target.value)} />
          <small className="field-hint">Optional.</small></label>
        <label>Max uses<input placeholder="e.g. 10 — blank = unlimited" inputMode="numeric" value={form.maxUses}
          onChange={(e) => set('maxUses', e.target.value.replace(/[^0-9]/g, ''))} /></label>
        <label className="admin-check"><input type="checkbox" checked={form.active}
          onChange={(e) => set('active', e.target.checked)} /> Active</label>
      </div>
      {error && <p className="portal-error" role="alert">{error}</p>}
    </ModalShell>
  );
}
