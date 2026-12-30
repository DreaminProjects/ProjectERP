import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Banknote, CalendarDays, Check, ChevronRight, Coins, CreditCard, Download, Eye, FileText, Landmark, LayoutGrid, MoreHorizontal, Search, Plus, Printer, Truck, User, Users, Wallet, X, Zap } from 'lucide-react';
import { apiFetch, ApiClientError, errorMessage } from '../../lib/api-client';
import { CustomSelect, DateField, todayIso } from '../../components/controls';
import { ReceiptDocument, type BusinessIdentity } from '../documents/ReceiptDocument';
import { EmptyState, ErrorState, showToast } from '../../components/ui-states';
import { ModalShell } from '../../components/modal';

type Segment = 'customer' | 'supplier' | 'employee';
type Tab = 'overview' | Segment;
interface Due { id: string; segment: Segment; name: string; phone?: string; pan?: string; source: string; receipt_no?: string; reference?: string; total_npr: string; paid_npr: string; balance_npr: string; due_date: string; age_days: number; }
interface History { id: string; segment: Segment; name: string; phone?: string; pan?: string; source: string; receipt_no?: string; amount_npr: string; payment_date: string; payment_method: string; reference?: string; status: string; }
interface ChartDay { day: string; cash_in_npr: string; cash_out_npr: string; }
interface Data { dues: Due[]; history: History[]; chart: ChartDay[]; employees: { id: string; name: string }[]; identity: BusinessIdentity; }
const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
  { id: 'overview', label: 'Overview', icon: <LayoutGrid size={18} /> }, { id: 'customer', label: 'Customers', icon: <Users size={18} /> },
  { id: 'supplier', label: 'Suppliers', icon: <Truck size={18} /> }, { id: 'employee', label: 'Employees', icon: <User size={18} /> },
];
const npr = (v: number | string) => `NPR ${Number(v || 0).toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sum = (rows: { balance_npr?: string; amount_npr?: string }[], key: 'balance_npr' | 'amount_npr') =>
  rows.reduce((total, row) => total + Number(row[key] || 0), 0);
const methodLabel = (m: string) => ({ cash: 'Cash', bank: 'Bank', esewa: 'eSewa', khalti: 'Khalti', cheque: 'Cheque', other: 'Other' }[m] ?? m);

export function PaymentsPage({ accessToken, businessName }: { accessToken: string; businessName: string }) {
  const initial = new URLSearchParams(window.location.search).get('tab');
  const [tab, setTab] = useState<Tab>(tabs.some((t) => t.id === initial) ? initial as Tab : 'overview');
  const [days, setDays] = useState(30);
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [settling, setSettling] = useState<Due | null>(null);
  const [receipt, setReceipt] = useState<History | null>(null);
  const [thermal, setThermal] = useState(false);
  const [showAllHistory, setShowAllHistory] = useState(false);
  const [query, setQuery] = useState('');
  const [ageFilter, setAgeFilter] = useState('all');
  const [retryIn, setRetryIn] = useState(0);
  const loadGeneration = useRef(0);

  async function load(autoRetry = false) {
    const generation = ++loadGeneration.current;
    setError(''); setRetryIn(0);
    // A waking/restarting backend used to dead-end here (2026-12-29).
    // Retry retryable failures with a visible countdown for ~1 minute.
    const delays = autoRetry ? [2, 3, 5, 8, 13, 21] : [];
    for (let attempt = 0; ; attempt += 1) {
      try {
        const response = await apiFetch(`/api/v1/inventory/payments/overview?days=${days}`, { accessToken });
        if (generation !== loadGeneration.current) return;
        const loaded = await response.json() as Data; setData(loaded); setError(''); setRetryIn(0);
        const dueId = new URLSearchParams(window.location.search).get('due');
        if (dueId) { const due = loaded.dues.find((d) => d.id === dueId); if (due) { setTab(due.segment); setSettling(due); } }
        return;
      } catch (cause) {
        if (generation !== loadGeneration.current) return;
        const retryable = cause instanceof ApiClientError && cause.retryable;
        if (!retryable || attempt >= delays.length) {
          setRetryIn(0);
          setError(errorMessage(cause, 'Payments could not be loaded.'));
          return;
        }
        setError(errorMessage(cause, 'Payments could not be loaded.'));
        for (let remaining = delays[attempt]; remaining > 0; remaining -= 1) {
          setRetryIn(remaining);
          await new Promise((resolve) => setTimeout(resolve, 1000));
          if (generation !== loadGeneration.current) return;
        }
        setRetryIn(0);
      }
    }
  }
  useEffect(() => {
    void load(true);
    return () => { loadGeneration.current += 1; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken, days]);

  function chooseTab(next: Tab) {
    setTab(next);
    window.history.replaceState(null, '', next === 'overview' ? '/payments' : `/payments?tab=${next}`);
  }
  function quickAction(segment: Segment) {
    chooseTab(segment);
    const firstDue = dues.filter((d) => d.segment === segment).sort((a, b) => b.age_days - a.age_days)[0];
    if (firstDue) setSettling(firstDue);
    else showToast('info', `No open ${segment} dues to settle.`);
  }
  async function post(path: string, body: unknown, message: string) {
    setBusy(true);
    try {
      await apiFetch(path, { accessToken, method: 'POST', body: JSON.stringify(body) });
      showToast('success', message); setSettling(null); await load(); return true;
    } catch (cause) { showToast('error', errorMessage(cause, 'Payment could not be recorded.')); return false; }
    finally { setBusy(false); }
  }
  async function settle(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (!settling) return;
    const form = new FormData(event.currentTarget);
    const amount = String(form.get('amountNpr') || '');
    const common = { amountNpr: amount, paymentDate: form.get('paymentDate'), paymentMethod: form.get('paymentMethod'), reference: form.get('reference'), idempotencyKey: crypto.randomUUID() };
    if (settling.segment === 'customer') await post('/api/v1/inventory/settlements/customer', { ...common, transactionId: settling.id }, 'Customer collection recorded.');
    else if (settling.segment === 'supplier') await post('/api/v1/inventory/settlements/supplier', { ...common, transactionId: settling.id }, 'Supplier payment recorded.');
    else if (settling.source.startsWith('Reimbursement')) {
      if (Number(amount) !== Number(settling.balance_npr)) { showToast('error', 'Reimbursement is settled in full.'); return; }
      await post(`/api/v1/inventory/hr/reimbursements/${settling.id}/action`, { action: 'paid', paymentMethod: common.paymentMethod, reference: common.reference }, 'Reimbursement paid.');
    } else await post('/api/v1/inventory/people/payments', { ...common, obligationId: settling.id }, 'Employee payment recorded.');
  }

  const dues = data?.dues ?? []; const history = data?.history ?? [];
  const month = todayIso().slice(0, 7);
  const monthHistory = history.filter((h) => h.payment_date.startsWith(month));
  const collectedMonth = sum(monthHistory.filter((h) => h.segment === 'customer'), 'amount_npr');
  const paidMonth = sum(monthHistory.filter((h) => h.segment !== 'customer'), 'amount_npr');
  const overdue = dues.filter((d) => d.age_days > 30);
  const segmentDues = (segment: Segment) => dues.filter((d) => d.segment === segment);
  const segmentHistory = (segment: Segment) => history.filter((h) => h.segment === segment);
  const matchesQuery = (name: string, extra = '') => !query.trim() || `${name} ${extra}`.toLowerCase().includes(query.trim().toLowerCase());
  const matchesAge = (age: number) => ageFilter==='all' || (ageFilter==='0-30' && age<=30) || (ageFilter==='31-60' && age>30 && age<=60) || (ageFilter==='61-90' && age>60 && age<=90) || (ageFilter==='90+' && age>90);
  const visibleDues = (segment: Segment) => segmentDues(segment).filter((d)=>matchesQuery(d.name, `${d.source} ${d.phone ?? ''}`) && matchesAge(d.age_days));
  const visibleHistory = (rows: History[]) => rows.filter((h)=>matchesQuery(h.name, `${h.source} ${h.reference ?? ''}`));

  const chartIn = data ? data.chart.reduce((t, d) => t + Number(d.cash_in_npr || 0), 0) : 0;
  const chartOut = data ? data.chart.reduce((t, d) => t + Number(d.cash_out_npr || 0), 0) : 0;
  return <section className="live-inventory-page payments-page" aria-label="Payments">
    <header className="payments-header"><div className="payments-heading"><span className="payments-title-icon"><Wallet size={28} /></span>
      <div><h1>Payments</h1><p>Track and manage customer collections, supplier payments and employee settlements.</p></div></div>
      <div className="payments-range" role="group" aria-label="Chart range">{[14, 30].map((d) =>
        <button key={d} type="button" aria-pressed={days === d} className={days === d ? 'active' : ''} onClick={() => setDays(d)}><CalendarDays size={17} /> Last {d} days</button>)}</div>
    </header>
    <nav className="payments-tabs" aria-label="Payment segments">{tabs.map((item) =>
      <button key={item.id} type="button" aria-pressed={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => chooseTab(item.id)}>{item.icon}{item.label}</button>)}</nav>
    {data && <div className={`needs-attention-strip${overdue.length ? '' : ' all-clear'}`} role="status">
      <strong><AlertTriangle size={16} /> Needs Attention <span>{overdue.length}</span></strong>
      {overdue.length ? <button type="button" onClick={() => { setAgeFilter('31-60'); chooseTab([...overdue].sort((a,b)=>b.age_days-a.age_days)[0].segment); }}>{overdue.length} dues overdue 30+ days · {npr(sum(overdue,'balance_npr'))} View →</button> : <span>No dues overdue 30+ days.</span>}
    </div>}
    {data && <div className="payments-tools">
      <label className="list-search payments-search"><Search size={16} /><input aria-label="Search payments" placeholder="Search party, source or reference..." value={query} onChange={(e)=>setQuery(e.target.value)} /></label>
      <div className="ageing-filter" role="group" aria-label="Due age filter">{[['all','All ages'],['0-30','0–30d'],['31-60','31–60d'],['61-90','61–90d'],['90+','90+d']].map(([value,label])=><button key={value} type="button" aria-pressed={ageFilter===value} className={ageFilter===value?'active':''} onClick={()=>setAgeFilter(value)}>{label}</button>)}</div>
    </div>}
    {data && <AgeingPanel dues={tab==='overview' ? dues : segmentDues(tab)} title={tab==='overview' ? 'All due ageing' : 'Due ageing'} />}
    {error && <ErrorState title="Payments need attention"
      description={retryIn > 0 ? `${error} Retrying automatically in ${retryIn}s…` : error}
      retrying={retryIn > 0} onRetry={() => void load(true)} />}
    {!data && !error && <p role="status">Loading payments…</p>}
    {data && tab === 'overview' && <>
      <div className="payments-kpis payments-kpis-overview">
        <Kpi icon={<Users size={20} />} label="Receivable (Customers)" value={npr(sum(segmentDues('customer'), 'balance_npr'))} sub={`${segmentDues('customer').length} open dues`} />
        <Kpi icon={<Truck size={20} />} label="Payable (Suppliers)" value={npr(sum(segmentDues('supplier'), 'balance_npr'))} sub={`${segmentDues('supplier').length} open dues`} />
        <Kpi icon={<User size={20} />} label="Employee Dues" value={npr(sum(segmentDues('employee'), 'balance_npr'))} sub={`${segmentDues('employee').length} open dues`} />
        <Kpi icon={<Coins size={20} />} label="Collected This Month" value={npr(collectedMonth)} />
        <Kpi icon={<CreditCard size={20} />} label="Paid This Month" value={npr(paidMonth)} />
      </div>
      <div className="payments-overview-grid">
        <CashChart chart={data.chart} days={days} />
        <PaymentDistribution cashIn={chartIn} cashOut={chartOut} />
        <section className="panel payments-quick" aria-label="Quick actions">
          <h2><span className="payments-panel-icon"><Zap size={19} /></span>Quick Actions</h2>
          <button type="button" onClick={() => quickAction('customer')}><span className="payments-quick-icon"><Plus size={18} /></span><span>Record Customer Receipt</span></button>
          <button type="button" onClick={() => quickAction('supplier')}><span className="payments-quick-icon"><Plus size={18} /></span><span>Record Supplier Payment</span></button>
          <button type="button" onClick={() => quickAction('employee')}><span className="payments-quick-icon"><Users size={18} /></span><span>Settle Employee Due</span></button>
          <button type="button" onClick={() => { setShowAllHistory(true); document.getElementById('payments-history')?.scrollIntoView({ behavior: 'smooth' }); }}><span className="payments-quick-icon"><FileText size={18} /></span><span>View All Payments</span><ChevronRight size={17} /></button>
        </section>
      </div>
      <HistoryTable rows={visibleHistory(showAllHistory ? history : history.slice(0, 10))} title="Recent Payment History" onReceipt={setReceipt}
        onViewAll={() => setShowAllHistory(true)} showViewAll />
    </>}
    {data && tab !== 'overview' && <SegmentDashboard segment={tab} dues={visibleDues(tab)} history={visibleHistory(segmentHistory(tab))}
      employees={data.employees} busy={busy} onSettle={setSettling} onReceipt={setReceipt} post={post} />}
    {settling && <ModalShell size="md" busy={busy} ariaLabel="Settle payment" icon={<Wallet size={18} />}
      title={settling.segment === 'customer' ? 'Record collection' : 'Settle payment'}
      subtitle={`${settling.name} · ${settling.source} · Balance ${npr(settling.balance_npr)}`}
      onClose={() => setSettling(null)} onSubmit={(e) => void settle(e)}
      footer={<><button type="button" className="secondary-action" disabled={busy} onClick={() => setSettling(null)}>Cancel</button>
        <button className="primary-action" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button></>}>
      <div className="live-form-grid">
          <label>Amount (NPR)<input name="amountNpr" required defaultValue={settling.balance_npr} inputMode="decimal" pattern="(?:0\.(?:0[1-9]|[1-9][0-9]?)|[1-9][0-9]{0,9}(?:\.[0-9]{1,2})?)" /></label>
          <label>Method<CustomSelect name="paymentMethod" defaultValue="cash">
            <option value="cash">Cash</option><option value="bank">Bank transfer</option><option value="esewa">eSewa</option>
            <option value="khalti">Khalti</option><option value="cheque">Cheque</option><option value="other">Other</option></CustomSelect></label>
          <label>Date<DateField name="paymentDate" required defaultValue={todayIso()} /></label>
          <label>Reference<input name="reference" placeholder="e.g. eSewa txn / cheque no." maxLength={120} /></label>
        </div>
            </ModalShell>}
    {receipt && data && <section className="panel detail-drawer" aria-label="Payment receipt">
      <div className="detail-drawer-head"><h2>Payment receipt {receipt.receipt_no ? `#${receipt.receipt_no}` : ''}</h2>
        <button type="button" className="row-action" aria-label="Close receipt" onClick={() => setReceipt(null)}><X size={15} /></button></div>
      <div className="receipt-actions">
        <button type="button" className="secondary-action" onClick={() => setThermal((v) => !v)}>{thermal ? 'A4 view' : 'Thermal view'}</button>
        <button type="button" className="secondary-action" onClick={() => window.print()}><Printer size={14} /> Print</button>
        <button type="button" className="primary-action" onClick={() => window.print()}><Download size={14} /> Download PDF</button>
      </div>
      <div className={thermal ? 'receipt-thermal-wrap' : ''}><ReceiptDocument data={{
        kind: 'payment', businessName, identity: data.identity,
        invoiceNo: receipt.receipt_no ? `PAY-${receipt.receipt_no}` : '—', dateIso: receipt.payment_date,
        partyName: receipt.name, partyPhone: receipt.phone, partyPan: receipt.pan,
        paymentMethod: methodLabel(receipt.payment_method),
        lines: [{ sku: '—', name: receipt.source, quantity: '1', unitCode: 'payment', unitPriceNpr: receipt.amount_npr, lineTotalNpr: receipt.amount_npr }],
        totalNpr: receipt.amount_npr, paidNpr: receipt.amount_npr, balanceNpr: '0',
      }} /></div>
    </section>}
  </section>;
}

function Kpi({ icon, label, value, sub }: { icon: React.ReactNode; label: string; value: string; sub?: string }) {
  return <div className="payments-kpi"><span className="payments-kpi-icon">{icon}</span><small>{label}</small><strong>{value}</strong>{sub && <span className="payments-kpi-sub">{sub}</span>}</div>;
}
function AgeingPanel({ dues, title }: { dues: Due[]; title: string }) {
  const buckets = [[0,30,'0–30 days'],[31,60,'31–60 days'],[61,90,'61–90 days'],[91,Infinity,'90+ days']].map(([min,max,label])=>{const rows=dues.filter(d=>d.age_days>=Number(min)&&d.age_days<=Number(max));return{label:String(label),count:rows.length,total:sum(rows,'balance_npr')};});
  return <section className="ageing-panel panel" aria-label={title}><div className="ageing-head"><h2>{title}</h2><span>Real open dues by age</span></div><div className="ageing-grid">{buckets.map(b=><div key={b.label} className={b.label==='90+ days'&&b.count?'ageing-bucket danger':'ageing-bucket'}><span>{b.label}</span><strong>{npr(b.total)}</strong><small>{b.count} due{b.count===1?'':'s'}</small></div>)}</div></section>;
}
function CashChart({ chart, days }: { chart: ChartDay[]; days: number }) {
  const max = Math.max(1, ...chart.flatMap((d) => [Number(d.cash_in_npr), Number(d.cash_out_npr)]));
  const ticks = [1, .8, .6, .4, .2, 0].map((f) => Math.round(max * f));
  const labelEvery = Math.max(1, Math.ceil(chart.length / 6));
  return <section className="panel payments-chart" aria-label="Cash in and out chart">
    <div className="payments-panel-head"><div><h2><span className="payments-panel-icon">▥</span>Cash In / Out</h2>
      <p>Real recorded payments for the last {days} days.</p></div>
      <span className="payments-legend"><i className="in" /> Cash In (Receipts) <i className="out" /> Cash Out (Payments)</span></div>
    <div className="payments-chart-body"><div className="payments-y-axis">{ticks.map((t) => <span key={t}>{t >= 1000 ? `${Math.round(t / 1000)}K` : t}</span>)}</div>
    <div className="payments-bars">{chart.map((day, i) => <div key={day.day} className="payments-bar-day" title={`${day.day}: in ${npr(day.cash_in_npr)}, out ${npr(day.cash_out_npr)}`}>
      <span className="bar in" style={{ height: `${Math.max(1, Number(day.cash_in_npr) / max * 100)}%` }} />
      <span className="bar out" style={{ height: `${Math.max(1, Number(day.cash_out_npr) / max * 100)}%` }} />
      {(i % labelEvery === 0 || i === chart.length - 1) && <small>{new Date(`${day.day}T00:00:00`).toLocaleDateString('en-GB', { month: 'short', day: 'numeric' })}</small>}</div>)}</div></div>
  </section>;
}
function PaymentDistribution({ cashIn, cashOut }: { cashIn: number; cashOut: number }) {
  const total = cashIn + cashOut; const inPct = total ? cashIn / total * 100 : 0; const outPct = total ? 100 - inPct : 0;
  return <section className="panel payments-distribution" aria-label="Payment distribution">
    <h2><span className="payments-panel-icon"><Users size={19} /></span>Payment Distribution</h2>
    <div className="payments-donut" style={{ background: total ? `conic-gradient(#65A30D 0 ${inPct}%, #111827 ${inPct}% 100%)` : '#e2e8f0' }}>
      <div><small>NPR</small><strong>{total.toLocaleString('en-NP', { minimumFractionDigits: 2 })}</strong><span>Total</span></div></div>
    <div className="payments-distribution-legend">
      <p><i className="in" />Cash In (Receipts)<b>{npr(cashIn)}</b><span>{inPct.toFixed(0)}%</span></p>
      <p><i className="out" />Cash Out (Payments)<b>{npr(cashOut)}</b><span>{outPct.toFixed(0)}%</span></p>
    </div></section>;
}
function SegmentDashboard({ segment, dues, history, employees, busy, onSettle, onReceipt, post }: {
  segment: Segment; dues: Due[]; history: History[]; employees: { id: string; name: string }[];
  busy: boolean; onSettle: (due: Due) => void; onReceipt: (row: History) => void;
  post: (path: string, body: unknown, message: string) => Promise<boolean>;
}) {
  const title = segment === 'customer' ? 'Customers' : segment === 'supplier' ? 'Suppliers' : 'Employees';
  const overdue = dues.filter((d) => d.age_days > 30);
  return <>
    <div className="payments-kpis">
      <Kpi icon={<Wallet size={20} />} label={`${title} dues`} value={npr(sum(dues, 'balance_npr'))} />
      <Kpi icon={<FileText size={20} />} label="Open dues" value={String(dues.length)} />
      <Kpi icon={<CalendarDays size={20} />} label="Overdue (30+ days)" value={`${overdue.length} · ${npr(sum(overdue, 'balance_npr'))}`} />
      <Kpi icon={<Check size={20} />} label="Settled total" value={npr(sum(history, 'amount_npr'))} />
    </div>
    {segment === 'employee' && <div className="payments-employee-forms">
      <form className="live-form-card panel" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget);
        void post('/api/v1/inventory/people/payroll', { personId: f.get('personId'), periodStart: f.get('periodStart'), periodEnd: f.get('periodEnd'), amountDueNpr: f.get('amountDueNpr') }, 'Salary due saved.'); }}>
        <h2>Create salary due</h2><div className="live-form-grid">
          <label>Employee<CustomSelect name="personId" required defaultValue=""><option value="" disabled>Select employee</option>{employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</CustomSelect></label>
          <label>Amount due (NPR)<input name="amountDueNpr" required placeholder="e.g. 30000" inputMode="decimal" /></label>
          <label>Period start<DateField name="periodStart" required /></label>
          <label>Period end<DateField name="periodEnd" required /></label>
        </div><button className="primary-action" disabled={busy || !employees.length}>Save salary due</button></form>
      <form className="live-form-card panel" onSubmit={(e) => { e.preventDefault(); const f = new FormData(e.currentTarget);
        void post('/api/v1/inventory/hr/advances', { personId: f.get('personId'), kind: 'advance', amountNpr: f.get('amountNpr'), entryDate: f.get('entryDate'), reference: f.get('reference') }, 'Employee advance recorded.'); }}>
        <h2>Give employee advance</h2><div className="live-form-grid">
          <label>Employee<CustomSelect name="personId" required defaultValue=""><option value="" disabled>Select employee</option>{employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</CustomSelect></label>
          <label>Advance amount (NPR)<input name="amountNpr" required placeholder="e.g. 5000" inputMode="decimal" /></label>
          <label>Date<DateField name="entryDate" required defaultValue={todayIso()} /></label>
          <label>Reference<input name="reference" placeholder="e.g. Festival advance" maxLength={120} /></label>
        </div><button className="primary-action" disabled={busy || !employees.length}>Record advance</button></form>
    </div>}
    <section className="preview-table-panel panel"><div className="preview-table-toolbar"><div className="preview-table-title">
      <h2>{title} payment dues</h2><p>Settle full or partial — balance updates immediately.</p></div></div>
      <div className="preview-table-scroll"><table className="preview-table"><thead><tr>
        <th>{segment === 'employee' ? 'Employee' : 'Party'}</th><th>Source</th><th>Due date</th><th>Age</th><th>Total</th><th>Paid</th><th>Balance</th><th>Action</th>
      </tr></thead><tbody>
        {dues.map((due) => <tr key={`${due.source}-${due.id}`}><td><strong>{due.name}</strong>{due.phone && <small className="record-sub">{due.phone}</small>}</td>
          <td>{due.source}{due.receipt_no ? ` #${due.receipt_no}` : ''}{due.reference ? ` · ${due.reference}` : ''}</td>
          <td>{due.due_date}</td><td>{due.age_days} days{due.age_days > 30 ? ' · overdue' : ''}</td>
          <td>{npr(due.total_npr)}</td><td>{npr(due.paid_npr)}</td><td><strong>{npr(due.balance_npr)}</strong></td>
          <td><button type="button" className="primary-action" onClick={() => onSettle(due)}>{segment === 'customer' ? 'Collect' : 'Settle'}</button></td></tr>)}
        {!dues.length && <tr><td colSpan={8}><EmptyState title={`No ${title.toLowerCase()} dues`} description="Open balances will appear here automatically." /></td></tr>}
      </tbody></table></div></section>
    <HistoryTable rows={history} title={`${title} payment history`} onReceipt={onReceipt} />
  </>;
}
function HistoryTable({ rows, title, onReceipt, onViewAll, showViewAll }: { rows: History[]; title: string; onReceipt: (row: History) => void; onViewAll?: () => void; showViewAll?: boolean }) {
  const statusLabel = (status: string) => ['settled', 'paid', 'completed'].includes(status.toLowerCase()) ? 'Completed' : status.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
  const partyIcon = (segment: Segment) => segment === 'supplier' ? <Truck size={17} /> : segment === 'employee' ? <User size={17} /> : <Users size={17} />;
  return <section id="payments-history" className="preview-table-panel panel payments-history"><div className="preview-table-toolbar">
    <div className="preview-table-title"><h2><span className="payments-panel-icon"><FileText size={18} /></span>{title}</h2></div>
    {showViewAll && <button type="button" className="payments-view-all" onClick={onViewAll}>View All Payments →</button>}</div>
    <div className="preview-table-scroll"><table className="preview-table payments-history-table"><thead><tr>
      <th>Date</th><th>Party</th><th>Type</th><th>Method</th><th>Amount (NPR)</th><th>Reference</th><th>Status</th><th>Actions</th>
    </tr></thead><tbody>
      {rows.map((row) => <tr key={`${row.source}-${row.id}`}>
        <td>{new Date(`${row.payment_date}T00:00:00`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</td>
        <td><span className="payments-party">{partyIcon(row.segment)}<strong>{row.name}</strong></span></td>
        <td><span className={`payments-type ${row.segment === 'customer' ? 'in' : 'out'}`}>{row.segment === 'customer' ? 'Receipt (In)' : 'Payment (Out)'}</span></td>
        <td><span className="payments-method">{row.payment_method === 'bank' ? <Landmark size={16} /> : <Banknote size={16} />}{methodLabel(row.payment_method)}</span></td>
        <td className="payments-amount">{Number(row.amount_npr).toLocaleString('en-NP', { minimumFractionDigits: 2 })}</td>
        <td>{row.reference || row.receipt_no || '—'}</td>
        <td><span className="payments-status"><Check size={14} />{statusLabel(row.status)}</span></td>
        <td><button type="button" className="row-action" aria-label={`View receipt for ${row.name}`} onClick={() => onReceipt(row)}><MoreHorizontal size={18} /></button></td></tr>)}
      {!rows.length && <tr><td colSpan={8}><EmptyState title="No payment history yet" description="Recorded payments will appear here with printable receipts." /></td></tr>}
    </tbody></table></div></section>;
}
