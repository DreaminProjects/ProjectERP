import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  CalendarCheck,
  ClipboardList,
  Target,
  ArrowDownLeft,
  ArrowRight,
  ArrowUpRight,
  Boxes,
  BriefcaseBusiness,
  CreditCard,
  Hammer,
  Package,
  Plus,
  ReceiptText,
  RefreshCw,
  ShoppingCart,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import { apiFetchRaw } from '../../lib/api-client';
import { EmptyState, ErrorState } from '../../components/ui-states';
import { dismissSetup, isSetupDismissed, nextSetupStep, setupSteps, type SetupCounts } from './setup-checklist';
import { Check, X } from 'lucide-react';
import { dashboards, type BusinessType } from './dashboard-data';
import type { PreviewPageId } from './PagePreview';

interface SummaryData {
  stocked_products: string;
  inventory_value_npr: string;
  sales_month_npr: string;
  purchases_month_npr: string;
  customer_credit_npr: string;
  supplier_credit_npr: string;
  gross_profit_month_npr: string;
  low_stock_products: string;
  pending_custom_orders: string;
}

interface RecentTransaction {
  id: string;
  type: 'sale' | 'purchase';
  reference: string;
  partyName: string;
  totalNpr: string;
  balanceNpr: string;
  createdAt: string;
}

interface OverviewDashboardProps {
  accessToken: string;
  tenantId?: string;
  businessType: BusinessType;
  displayName: string;
  onNavigate: (page: PreviewPageId) => void;
}

const workflowStages: Record<BusinessType, { title: string; subtitle: string; steps: string[] }> = {
  furniture: {
    title: 'Furniture end-to-end flow',
    subtitle: 'Track showroom inquiries through workshop delivery & after-sales.',
    steps: ['Showroom Quote', 'Custom Order', 'BOM & Materials', 'Workshop Build', 'Delivery', 'Repair & Care'],
  },
  tiles_marble: {
    title: 'Tiles, marble & sanitary flow',
    subtitle: 'Manage room estimates, matching shade lots, breakage & site billing.',
    steps: ['Room Area', 'Project Quote', 'Shade & Slab Lots', 'Box Dispatch', 'Breakage Log', 'Final Billing'],
  },
  hardware: {
    title: 'Hardware end-to-end flow',
    subtitle: 'High-volume multi-unit purchasing, godown dispatch & contractor credit.',
    steps: ['Purchase Receive', 'Multi-Unit Stock', 'Godown & Transit', 'Counter Sale', 'Credit Ledger', 'Collection'],
  },
};

const emptySummary: SummaryData = {
  stocked_products: '0',
  inventory_value_npr: '0.00',
  sales_month_npr: '0.00',
  purchases_month_npr: '0.00',
  customer_credit_npr: '0.00',
  supplier_credit_npr: '0.00',
  gross_profit_month_npr: '0.00',
  low_stock_products: '0',
  pending_custom_orders: '0',
};

function toNumber(value: string | undefined): number {
  const parsed = Number(value ?? '0');
  return Number.isFinite(parsed) ? parsed : 0;
}

function formatNpr(value: string | number): string {
  const num = typeof value === 'number' ? value : toNumber(value);
  return `Rs. ${num.toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function formatCompactDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('en-NP', {
    month: 'short',
    day: 'numeric',
    timeZone: 'Asia/Kathmandu',
  }).format(date);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function OverviewDashboard({
  accessToken,
  tenantId = '',
  businessType,
  displayName,
  onNavigate,
}: OverviewDashboardProps) {
  const [summary, setSummary] = useState<SummaryData>(emptySummary);
  const [recentTransactions, setRecentTransactions] = useState<RecentTransaction[]>([]);
  const [chartTransactions, setChartTransactions] = useState<RecentTransaction[]>([]);
  const [openOrdersCount, setOpenOrdersCount] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [summaryUnavailable, setSummaryUnavailable] = useState(false);
  const [setupCounts, setSetupCounts] = useState<SetupCounts | null>(null);
  const [setupDismissed, setSetupDismissed] = useState(() => isSetupDismissed(tenantId));
  const [crm, setCrm] = useState<{ kpis: any; leads: any[] } | null>(null);

  const profile = dashboards[businessType];
  const workflow = workflowStages[businessType];

  async function loadOverview(isRefresh = false): Promise<void> {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    const headers = { authorization: `Bearer ${accessToken}` };
    const results = await Promise.allSettled([
      apiFetchRaw('/api/v1/inventory/reports/summary', { headers }),
      apiFetchRaw('/api/v1/inventory/transactions/sale', { headers }),
      apiFetchRaw('/api/v1/inventory/transactions/purchase', { headers }),
      apiFetchRaw('/api/v1/inventory/custom-orders', { headers }),
      apiFetchRaw('/api/v1/catalog/products', { headers }),
      apiFetchRaw('/api/v1/inventory/crm/overview', { headers }),
    ]);

    const crmResult = results[5];
    if (crmResult.status === 'fulfilled' && crmResult.value.ok) {
      const payload: unknown = await crmResult.value.json().catch(() => null);
      if (isRecord(payload)) setCrm({ kpis: payload.kpis ?? {}, leads: Array.isArray(payload.leads) ? payload.leads : [] });
    }

    // 1. Summary KPIs
    let stockedCount: number | null = null;
    let saleCount: number | null = null;
    const summaryResult = results[0];
    if (summaryResult.status === 'fulfilled' && summaryResult.value.ok) {
      const payload: unknown = await summaryResult.value.json();
      if (isRecord(payload) && isRecord(payload.summary)) {
        const s = payload.summary;
        setSummary({
          stocked_products: String(s.stocked_products ?? '0'),
          inventory_value_npr: String(s.inventory_value_npr ?? '0.00'),
          sales_month_npr: String(s.sales_month_npr ?? '0.00'),
          purchases_month_npr: String(s.purchases_month_npr ?? '0.00'),
          customer_credit_npr: String(s.customer_credit_npr ?? '0.00'),
          supplier_credit_npr: String(s.supplier_credit_npr ?? '0.00'),
          gross_profit_month_npr: String(s.gross_profit_month_npr ?? '0.00'),
          low_stock_products: String(s.low_stock_products ?? '0'),
          pending_custom_orders: String(s.pending_custom_orders ?? '0'),
        });
        stockedCount = toNumber(String(s.stocked_products ?? '0'));
        setSummaryUnavailable(false);
      }
    } else {
      setSummaryUnavailable(true);
    }

    // 2. Recent Sales & Purchases
    const merged: RecentTransaction[] = [];
    for (const [index, type] of ([[1, 'sale'], [2, 'purchase']] as const)) {
      const res = results[index];
      if (res.status === 'fulfilled' && res.value.ok) {
        const payload: unknown = await res.value.json();
        const rows = isRecord(payload) && Array.isArray(payload.transactions) ? payload.transactions : [];
        if (type === 'sale') saleCount = rows.length;
        for (const row of rows) {
          if (!isRecord(row)) continue;
          merged.push({
            id: String(row.id ?? ''),
            type,
            reference: String(row.reference ?? ''),
            partyName: String(row.party_name ?? '—'),
            totalNpr: String(row.total_npr ?? '0.00'),
            balanceNpr: String(row.balance_npr ?? '0.00'),
            createdAt: String(row.created_at ?? ''),
          });
        }
      }
    }
    merged.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    setChartTransactions(merged);
    setRecentTransactions(merged.slice(0, 6));

    // 3. Open custom/workshop orders
    const ordersResult = results[3];
    if (ordersResult.status === 'fulfilled' && ordersResult.value.ok) {
      const payload: unknown = await ordersResult.value.json();
      const orders = isRecord(payload) && Array.isArray(payload.orders) ? payload.orders : [];
      const active = orders.filter((order) => {
        if (!isRecord(order)) return false;
        const status = String(order.status ?? '').toLowerCase();
        return status !== 'delivered' && status !== 'completed' && status !== 'cancelled';
      }).length;
      setOpenOrdersCount(active);
    } else {
      setOpenOrdersCount(null);
    }

    // Setup checklist counts come from the same real records: catalog size,
    // stocked products from the summary, and saved sales receipts. If any
    // source failed, counts stay unknown and no checklist is shown rather
    // than guessing a new tenant is not set up.
    const productsResult = results[4];
    if (stockedCount !== null && saleCount !== null &&
        productsResult.status === 'fulfilled' && productsResult.value.ok) {
      const productsPayload: unknown = await productsResult.value.json().catch(() => null);
      const productRows = isRecord(productsPayload) && Array.isArray(productsPayload.products)
        ? productsPayload.products : [];
      setSetupCounts({
        productCount: productRows.length,
        stockedProductCount: stockedCount,
        saleCount,
      });
    }

    setLastUpdated(new Date());
    setLoading(false);
    setRefreshing(false);
  }

  useEffect(() => {
    void loadOverview();
  }, [accessToken, businessType]);

  const financialBars = useMemo(() => {
    const sales = toNumber(summary.sales_month_npr);
    const purchases = toNumber(summary.purchases_month_npr);
    const receivables = toNumber(summary.customer_credit_npr);
    const payables = toNumber(summary.supplier_credit_npr);
    const maxFlow = Math.max(sales, purchases, 1);
    const maxCredit = Math.max(receivables, payables, 1);
    return {
      sales,
      purchases,
      receivables,
      payables,
      salesPct: Math.min(100, Math.round((sales / maxFlow) * 100)),
      purchasesPct: Math.min(100, Math.round((purchases / maxFlow) * 100)),
      receivablesPct: Math.min(100, Math.round((receivables / maxCredit) * 100)),
      payablesPct: Math.min(100, Math.round((payables / maxCredit) * 100)),
      netPosition: sales - purchases,
    };
  }, [summary]);

  // Real daily sales/purchase totals for the last 14 days, from the same
  // saved transaction records as Recent activity. No sample data.
  const dailyFlow = useMemo(() => {
    const days: { label: string; sales: number; purchases: number }[] = [];
    const now = new Date();
    for (let offset = 13; offset >= 0; offset -= 1) {
      const day = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      const key = day.toDateString();
      let sales = 0; let purchases = 0;
      for (const tx of chartTransactions) {
        if (new Date(tx.createdAt).toDateString() !== key) continue;
        if (tx.type === 'sale') sales += toNumber(tx.totalNpr);
        else purchases += toNumber(tx.totalNpr);
      }
      days.push({ label: formatCompactDate(day.toISOString()), sales, purchases });
    }
    const max = Math.max(1, ...days.flatMap((d) => [d.sales, d.purchases]));
    const points = (pick: (d: typeof days[number]) => number) => days.map((d, i) =>
      `${(i / (days.length - 1)) * 560 + 20},${170 - (pick(d) / max) * 140}`).join(' ');
    return { days, salesPoints: points((d) => d.sales), purchasePoints: points((d) => d.purchases),
      hasData: days.some((d) => d.sales > 0 || d.purchases > 0) };
  }, [chartTransactions]);

  const firstName = displayName.trim().split(/\s+/)[0] || displayName;
  const lowStockCount = toNumber(summary.low_stock_products);
  const followUpsDue = crm ? Number(crm.kpis.followUpsToday ?? 0) + Number(crm.kpis.overdue ?? 0) : 0;
  const attentionItems = [
    ...(lowStockCount > 0 ? [{ label: `${lowStockCount} product${lowStockCount === 1 ? '' : 's'} at low stock (5 or fewer)`, page: 'inventory' as PreviewPageId }] : []),
    ...(followUpsDue > 0 ? [{ label: `${followUpsDue} CRM follow-up${followUpsDue === 1 ? '' : 's'} due`, page: 'crm' as PreviewPageId }] : []),
    ...(toNumber(summary.customer_credit_npr) > 0 ? [{ label: `Customer udharo ${formatNpr(summary.customer_credit_npr)} to collect`, page: 'customers' as PreviewPageId }] : []),
    ...((openOrdersCount ?? toNumber(summary.pending_custom_orders)) > 0 ? [{ label: `${openOrdersCount ?? toNumber(summary.pending_custom_orders)} pending custom order${(openOrdersCount ?? toNumber(summary.pending_custom_orders)) === 1 ? '' : 's'}`, page: 'workflow' as PreviewPageId }] : []),
  ];
  const grossMargin = toNumber(summary.sales_month_npr) > 0
    ? Math.round((toNumber(summary.gross_profit_month_npr) / toNumber(summary.sales_month_npr)) * 100)
    : null;
  const kpis = [
    { label: 'Sales this month', value: formatNpr(summary.sales_month_npr), note: 'View sales', page: 'sales' as PreviewPageId, icon: TrendingUp },
    { label: 'Gross profit', value: formatNpr(summary.gross_profit_month_npr), note: grossMargin === null ? 'From saved sale costs' : `${grossMargin}% margin`, page: 'accounting' as PreviewPageId, icon: Banknote },
    { label: 'Stock value', value: formatNpr(summary.inventory_value_npr), note: `${summary.stocked_products} stocked products`, page: 'inventory' as PreviewPageId, icon: Package },
    { label: 'Receivables', value: formatNpr(summary.customer_credit_npr), note: 'Customer udharo due', page: 'customers' as PreviewPageId, icon: Users },
    { label: 'Payables', value: formatNpr(summary.supplier_credit_npr), note: 'Supplier amount due', page: 'suppliers' as PreviewPageId, icon: Wallet },
    { label: 'Pending orders', value: String(openOrdersCount ?? summary.pending_custom_orders), note: 'Custom orders open', page: 'workflow' as PreviewPageId, icon: ClipboardList },
    { label: 'Low-stock items', value: summary.low_stock_products, note: lowStockCount > 0 ? '5 or fewer in stock' : 'Nothing at 5 or fewer', page: 'inventory' as PreviewPageId, icon: AlertTriangle, danger: lowStockCount > 0 },
    { label: 'Open leads', value: crm ? String(crm.kpis.openLeads ?? 0) : '—', note: followUpsDue > 0 ? `${followUpsDue} follow-ups due` : 'CRM pipeline', page: 'crm' as PreviewPageId, icon: Target },
  ];
  const checklistSteps = setupCounts ? setupSteps(setupCounts) : [];
  const checklistNext = setupCounts ? nextSetupStep(setupCounts) : null;
  const showChecklist = Boolean(setupCounts && checklistNext && !setupDismissed);

  return (
    <div className="overview-stack">
      <section className="welcome-row" id="overview">
        <div>
          <h1>Dashboard</h1>
          <p className="welcome-subtitle">Welcome, {firstName}. {profile.description}</p>
        </div>
        <div className="overview-header-actions">
          <button
            type="button"
            className="refresh-chip"
            onClick={() => void loadOverview(true)}
            disabled={refreshing}
            aria-label="Refresh overview"
          >
            <RefreshCw size={14} className={refreshing ? 'spin' : ''} />
            <span>{refreshing ? 'Refreshing…' : 'Refresh'}</span>
          </button>
          <div className="date-card">
            <span className="date-label">TODAY</span>
            <strong>{new Intl.DateTimeFormat('en-NP', { dateStyle: 'medium', timeZone: 'Asia/Kathmandu' }).format(new Date())}</strong>
          </div>
        </div>
      </section>

      <section className="dashboard-heading overview-business-bar" id="operations">
        <div className="dashboard-title-line">
          <span className={`business-mark ${businessType}`}>{profile.shortLabel.slice(0, 1)}</span>
          <div>
            <h2>{profile.label}</h2>
            <p>
              Live workspace metrics
              {lastUpdated ? ` · Updated ${lastUpdated.toLocaleTimeString('en-NP', { hour: '2-digit', minute: '2-digit' })}` : ''}
            </p>
          </div>
        </div>
        <div className="quick-actions" aria-label="Quick actions">
          <button type="button" className="primary-action" onClick={() => onNavigate('sales')}>
            <Plus size={15} /> New sale
          </button>
          <button type="button" className="secondary-action" onClick={() => onNavigate('suppliers')}>
            <ShoppingCart size={14} /> Receive stock
          </button>
          <button type="button" className="secondary-action" onClick={() => onNavigate('inventory')}>
            <Boxes size={14} /> Inventory
          </button>
          <button type="button" className="secondary-action" onClick={() => onNavigate('workflow')}>
            <Hammer size={14} /> Workflow
          </button>
        </div>
      </section>


      {!loading && !summaryUnavailable && (
        <section className={`needs-attention-strip ${attentionItems.length ? 'has-items' : 'all-clear'}`} aria-label="Needs attention">
          <strong><AlertTriangle size={16} aria-hidden /> Needs Attention <span>{attentionItems.length}</span></strong>
          {attentionItems.length ? attentionItems.slice(0, 3).map((item) => (
            <button type="button" key={item.label} onClick={() => onNavigate(item.page)}>{item.label} <ArrowRight size={13} aria-hidden /></button>
          )) : <span>Nothing urgent in stock, udharo, orders or follow-ups.</span>}
        </section>
      )}

      {showChecklist && checklistNext && (
        <section className="panel setup-checklist" aria-label="Set up your workspace">
          <div className="setup-checklist-head">
            <div>
              <h2>Set up your workspace</h2>
              <p>{checklistSteps.filter((step) => step.done).length} of {checklistSteps.length} steps done. Finish these to start selling with live stock.</p>
            </div>
            <button
              type="button"
              className="setup-checklist-dismiss"
              onClick={() => { dismissSetup(tenantId); setSetupDismissed(true); }}
            >
              <X size={14} aria-hidden /> Dismiss
            </button>
          </div>
          <ol className="setup-steps">
            {checklistSteps.map((step, index) => (
              <li key={step.id} className={`setup-step ${step.done ? 'done' : ''}`}>
                <span className="setup-step-marker" aria-hidden>
                  {step.done ? <Check size={15} /> : index + 1}
                </span>
                <span className="setup-step-copy">
                  <strong>{step.label}{step.done ? ' — done' : ''}</strong>
                  <span>{step.description}</span>
                </span>
              </li>
            ))}
          </ol>
          <button
            type="button"
            className="primary-action"
            onClick={() => onNavigate(checklistNext.page as PreviewPageId)}
          >
            {checklistNext.actionLabel} <ArrowRight size={15} aria-hidden />
          </button>
        </section>
      )}

      {summaryUnavailable && (
        <section className="panel" aria-label="Summary availability">
          <ErrorState
            title="Operational summary unavailable"
            description="The totals could not be loaded just now. Your sales, inventory, and party records below are unaffected."
            onRetry={() => void loadOverview(true)}
            retrying={refreshing}
          />
        </section>
      )}

      <section className="overview-kpi-grid" aria-label="Key business metrics">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          return (
            <article className={`metric-card ${kpi.danger ? 'metric-card-danger' : ''}`} key={kpi.label}>
              <div className="metric-top"><span className="metric-icon"><Icon size={16} /></span></div>
              <p className="metric-label">{kpi.label}</p>
              <strong className="metric-value">{loading ? <span className="ui-skeleton-line metric-skeleton" role="status" aria-label="Loading" /> : kpi.value}</strong>
              <button type="button" className="metric-link" onClick={() => onNavigate(kpi.page)}>{kpi.note} <ArrowRight size={12} /></button>
            </article>
          );
        })}
      </section>

      <section className="hrms-panels dashboard-main-grid" aria-label="Business overview panels">
        <article className="panel overview-panel hrms-chart-panel">
          <div className="panel-heading">
            <div><h3>Sales overview</h3><p>Daily sales and purchases, last 14 days</p></div>
          </div>
          <div className="hrms-legend"><span><i className="dot-sales" /> Sales</span><span><i className="dot-purchases" /> Purchases</span></div>
          {dailyFlow.hasData ? (
            <svg className="hrms-chart" viewBox="0 0 600 190" role="img" aria-label="Daily sales and purchases chart">
              <polyline points={dailyFlow.salesPoints} fill="none" stroke="#4D7C0F" strokeWidth="3" strokeLinejoin="round" />
              <polyline points={dailyFlow.purchasePoints} fill="none" stroke="#111827" strokeWidth="3" strokeLinejoin="round" />
            </svg>
          ) : (
            <EmptyState title="No sales or purchases in the last 14 days" description="Saved sale and purchase receipts will draw this chart automatically." />
          )}
          <div className="chart-footer">
            <span>Monthly sales minus purchases: <strong className={financialBars.netPosition >= 0 ? 'text-positive' : 'text-negative'}>{formatNpr(financialBars.netPosition)}</strong></span>
            <button type="button" className="inline-link-btn" onClick={() => onNavigate('accounting')}><CreditCard size={13} /> Open cashbook</button>
          </div>
        </article>

        <article className="panel overview-panel dashboard-quick-panel">
          <div className="panel-heading"><div><h3>Quick actions</h3><p>Start common work</p></div></div>
          <div className="quick-action-grid">
            <button type="button" onClick={() => onNavigate('sales')}><Plus size={18} /> New sale</button>
            <button type="button" onClick={() => onNavigate('purchases')}><ShoppingCart size={18} /> New purchase</button>
            <button type="button" onClick={() => onNavigate('customers')}><Users size={18} /> Customers</button>
            <button type="button" onClick={() => onNavigate('inventory')}><Boxes size={18} /> Inventory</button>
            <button type="button" onClick={() => onNavigate('employees')}><CalendarCheck size={18} /> Attendance</button>
            <button type="button" onClick={() => onNavigate('accounting')}><Wallet size={18} /> Accounting</button>
            <button type="button" onClick={() => onNavigate('suppliers')}><ShoppingCart size={18} /> Receive stock</button>
            <button type="button" onClick={() => onNavigate('crm' as PreviewPageId)}><Target size={18} /> Add lead</button>
            <button type="button" onClick={() => onNavigate('workflow')}><Hammer size={18} /> Custom order</button>
          </div>
        </article>
        <article className="panel overview-panel">
          <div className="panel-heading"><div><h3>Needs attention</h3><p>Real balances and open work</p></div></div>
          <div className="attention-list">
            <button type="button" onClick={() => onNavigate('customers')}><span>Customer udharo due</span><strong>{formatNpr(summary.customer_credit_npr)}</strong></button>
            <button type="button" onClick={() => onNavigate('suppliers')}><span>Supplier payable due</span><strong>{formatNpr(summary.supplier_credit_npr)}</strong></button>
            <button type="button" onClick={() => onNavigate('workflow')}><span>Active custom orders</span><strong>{openOrdersCount === null ? '—' : openOrdersCount}</strong></button>
            <button type="button" onClick={() => onNavigate('crm' as PreviewPageId)}><span>CRM follow-ups due</span><strong>{crm ? Number(crm.kpis.followUpsToday ?? 0) + Number(crm.kpis.overdue ?? 0) : '—'}</strong></button>
            <button type="button" onClick={() => onNavigate('inventory')}><span>Stocked products</span><strong>{summary.stocked_products}</strong></button>
          </div>
        </article>

        <article className="panel overview-panel">
          <div className="panel-heading"><div><h3>CRM pipeline</h3><p>Open leads and follow-ups</p></div>
            <button type="button" className="inline-link-btn" onClick={() => onNavigate('crm' as PreviewPageId)}>Open CRM <ArrowRight size={13} /></button></div>
          {crm && crm.leads.filter((l: any) => !['won','lost'].includes(l.stage)).length ? (
            <div className="attention-list">
              <button type="button" onClick={() => onNavigate('crm' as PreviewPageId)}><span>Open leads</span><strong>{crm.kpis.openLeads ?? 0}</strong></button>
              <button type="button" onClick={() => onNavigate('crm' as PreviewPageId)}><span>Pipeline value</span><strong>{formatNpr(crm.kpis.pipelineValueNpr ?? 0)}</strong></button>
              {crm.leads.filter((l: any) => !['won','lost'].includes(l.stage) && l.next_follow_up_at)
                .sort((a: any, b: any) => String(a.next_follow_up_at).localeCompare(String(b.next_follow_up_at)))
                .slice(0, 3).map((lead: any) => (
                  <button type="button" key={lead.id} onClick={() => onNavigate('crm' as PreviewPageId)}>
                    <span>{lead.name}{lead.product_interest ? ` · ${lead.product_interest}` : ''}</span>
                    <strong>{formatCompactDate(lead.next_follow_up_at)}</strong></button>))}
            </div>
          ) : <EmptyState title="No open leads yet" description="Add an enquiry in CRM Pipeline and follow-ups will appear here." />}
        </article>
      </section>

      <section className="hrms-bottom dashboard-bottom-grid" aria-label="Recent activity and announcements">
        <article className="panel overview-panel">
          <div className="panel-heading">
            <div>
              <h3>Recent activity</h3>
              <p>Latest saved sales receipts and purchase receipts</p>
            </div>
            <span className="queue-count">{recentTransactions.length}</span>
          </div>

          {recentTransactions.length === 0 ? (
            <EmptyState
              title="No transactions recorded yet"
              description="Record your first purchase receipt to bring stock in, then sales will appear here."
              action={(
                <button type="button" className="primary-action" onClick={() => onNavigate('suppliers')}>
                  Receive purchase
                </button>
              )}
            />
          ) : (
            <div className="work-queue">
              {recentTransactions.map((tx) => {
                const isSale = tx.type === 'sale';
                const due = toNumber(tx.balanceNpr);
                return (
                  <button
                    key={`${tx.type}-${tx.id}`}
                    type="button"
                    className="queue-item queue-item-btn"
                    onClick={() => onNavigate(isSale ? 'sales' : 'suppliers')}
                  >
                    <span className={`tx-badge ${isSale ? 'sale' : 'purchase'}`}>
                      {isSale ? <ArrowDownLeft size={14} /> : <ArrowUpRight size={14} />}
                    </span>
                    <div className="queue-item-copy">
                      <strong>{tx.partyName}</strong>
                      <p>
                        {isSale ? 'Sale' : 'Purchase'}
                        {tx.reference ? ` · ${tx.reference}` : ''}
                        {' · '}
                        {formatCompactDate(tx.createdAt)}
                      </p>
                    </div>
                    <div className="queue-item-amount">
                      <strong>{formatNpr(tx.totalNpr)}</strong>
                      <small className={due > 0 ? 'due-pill' : 'paid-pill'}>
                        {due > 0 ? `Due ${formatNpr(due)}` : 'Settled'}
                      </small>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </article>

        <article className="panel overview-panel">
          <div className="panel-heading"><div><h3>Announcements</h3><p>Workspace updates</p></div><span className="coming-soon-pill">Coming soon</span></div>
          <EmptyState title="No announcements yet" description="Team announcements will appear here when this module is active. Nothing is posted automatically." />
        </article>

      </section>

      <section className="panel workflow-strip">
        <div className="workflow-strip-head">
          <div>
            <h3>{workflow.title}</h3>
            <p>{workflow.subtitle}</p>
          </div>
          <button type="button" className="inline-link-btn" onClick={() => onNavigate('workflow')}>
            Launch workflow <ArrowRight size={13} />
          </button>
        </div>
        <div className="workflow-steps">
          {workflow.steps.map((step, index) => (
            <div className="workflow-step" key={step}>
              <span className="workflow-step-num">{index + 1}</span>
              <span className="workflow-step-label">{step}</span>
              {index < workflow.steps.length - 1 && <ArrowRight size={12} className="workflow-step-arrow" />}
            </div>
          ))}
        </div>
      </section>

      <section className="module-strip panel">
        <div className="module-intro">
          <span className="module-icon"><BriefcaseBusiness size={17} /></span>
          <div><h3>Business modules</h3><p>Active & planned modules for {profile.shortLabel}</p></div>
        </div>
        <div className="module-chips">
          {profile.modules.map((module) => (
            <button
              type="button"
              className="module-chip module-chip-btn"
              key={module}
              onClick={() => onNavigate('workflow')}
            >
              {module}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
