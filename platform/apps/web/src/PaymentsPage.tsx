import { useEffect, useMemo, useState } from 'react';
import { Download, Eye, Printer, Wallet, X } from 'lucide-react';
import { apiFetch, errorMessage } from './api-client';
import { CustomSelect, DateField, todayIso } from './controls';
import { ReceiptDocument, type BusinessIdentity } from './ReceiptDocument';
import { EmptyState, ErrorState, showToast } from './ui-states';

type Segment = 'customer' | 'supplier' | 'employee';
type Tab = 'overview' | Segment;
interface Due { id: string; segment: Segment; name: string; phone?: string; pan?: string; source: string; receipt_no?: string; reference?: string; total_npr: string; paid_npr: string; balance_npr: string; due_date: string; age_days: number; }
interface History { id: string; segment: Segment; name: string; phone?: string; pan?: string; source: string; receipt_no?: string; amount_npr: string; payment_date: string; payment_method: string; reference?: string; status: string; }
interface ChartDay { day: string; cash_in_npr: string; cash_out_npr: string; }
interface Data { dues: Due[]; history: History[]; chart: ChartDay[]; employees: { id: string; name: string }[]; identity: BusinessIdentity; }
const tabs: { id: Tab; label: string }[] = [
  { id: 'overview', label: 'Overview' }, { id: 'customer', label: 'Customers' },
  { id: 'supplier', label: 'Suppliers' }, { id: 'employee', label: 'Employees' },
];
const npr = (v: number | string) => `NPR ${Number(v || 0).toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const sum = (rows: { balance_npr?: string; amount_npr?: string }[], key: 'balance_npr' | 'amount_npr') =>
  rows.reduce((total, row) => total + Number(row[key] || 0), 0);
const methodLabel = (m: string) => ({ cash: 'Cash', bank: 'Bank transfer', esewa: 'eSewa', khalti: 'Khalti', cheque: 'Cheque', other: 'Other' }[m] ?? m);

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

  async function load() {
    setError('');
    try {
      const response = await apiFetch(`/api/v1/inventory/payments/overview?days=${days}`, { accessToken });
      setData(await response.json() as Data);
    } catch (cause) { setError(errorMessage(cause, 'Payments could not be loaded.')); }
  }
  useEffect(() => { void load(); }, [accessToken, days]);

  function chooseTab(next: Tab) {
    setTab(next);
    window.history.replaceState(null, '', next === 'overview' ? '/payments' : `/payments?tab=${next}`);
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

  return <section className="live-inventory-page payments-page" aria-label="Payments">
    <header className="page-title-row"><div><h1>Payments</h1><p>Customer collections, supplier payments and employee settlements in one place.</p></div>
      <div className="payments-range" role="group" aria-label="Chart range">{[14, 30].map((d) =>
        <button key={d} type="button" className={days === d ? 'primary-action' : 'secondary-action'} onClick={() => setDays(d)}>{d} days</button>)}</div>
    </header>
    <nav className="payments-tabs" aria-label="Payment segments">{tabs.map((item) =>
      <button key={item.id} type="button" aria-pressed={tab === item.id} className={tab === item.id ? 'active' : ''} onClick={() => chooseTab(item.id)}>{item.label}</button>)}</nav>
    {error && <ErrorState title="Payments need attention" description={error} onRetry={() => void load()} />}
    {!data && !error && <p role="status">Loading payments…</p>}
    {data && tab === 'overview' && <>
      <div className="payments-kpis">
        <Kpi label="Receivable (customers)" value={npr(sum(segmentDues('customer'), 'balance_npr'))} />
        <Kpi label="Payable (suppliers)" value={npr(sum(segmentDues('supplier'), 'balance_npr'))} />
        <Kpi label="Employee dues" value={npr(sum(segmentDues('employee'), 'balance_npr'))} />
        <Kpi label="Collected this month" value={npr(collectedMonth)} />
        <Kpi label="Paid this month" value={npr(paidMonth)} />
        <Kpi label="Overdue (30+ days)" value={`${overdue.length} · ${npr(sum(overdue, 'balance_npr'))}`} />
      </div>
      <CashChart chart={data.chart} />
      <div className="payments-segments">{(['customer', 'supplier', 'employee'] as Segment[]).map((segment) =>
        <button key={segment} type="button" className="panel payments-segment-card" onClick={() => chooseTab(segment)}>
          <Wallet size={20} /><strong>{segment === 'customer' ? 'Customers' : segment === 'supplier' ? 'Suppliers' : 'Employees'}</strong>
          <span>{segmentDues(segment).length} open dues</span><b>{npr(sum(segmentDues(segment), 'balance_npr'))}</b>
          <small>Settled: {npr(sum(segmentHistory(segment), 'amount_npr'))}</small>
        </button>)}</div>
      <HistoryTable rows={history.slice(0, 20)} title="Recent payment history" onReceipt={setReceipt} />
    </>}
    {data && tab !== 'overview' && <SegmentDashboard segment={tab} dues={segmentDues(tab)} history={segmentHistory(tab)}
      chart={data.chart} employees={data.employees} busy={busy} onSettle={setSettling} onReceipt={setReceipt} post={post} />}
    {settling && <div className="command-overlay" role="dialog" aria-modal="true" aria-label="Settle payment" onClick={() => !busy && setSettling(null)}>
      <form className="party-modal-card panel" onClick={(e) => e.stopPropagation()} onSubmit={(e) => void settle(e)}>
        <div className="live-form-heading"><div><h2>{settling.segment === 'customer' ? 'Record collection' : 'Settle payment'}</h2>
          <p>{settling.name} · {settling.source} · Balance {npr(settling.balance_npr)}</p></div>
          <button type="button" className="row-action" aria-label="Close" onClick={() => setSettling(null)}><X size={16} /></button></div>
        <div className="live-form-grid">
          <label>Amount (NPR)<input name="amountNpr" required defaultValue={settling.balance_npr} inputMode="decimal" pattern="(?:0\.(?:0[1-9]|[1-9][0-9]?)|[1-9][0-9]{0,9}(?:\.[0-9]{1,2})?)" /></label>
          <label>Method<CustomSelect name="paymentMethod" defaultValue="cash">
            <option value="cash">Cash</option><option value="bank">Bank transfer</option><option value="esewa">eSewa</option>
            <option value="khalti">Khalti</option><option value="cheque">Cheque</option><option value="other">Other</option></CustomSelect></label>
          <label>Date<DateField name="paymentDate" required defaultValue={todayIso()} /></label>
          <label>Reference<input name="reference" placeholder="e.g. eSewa txn / cheque no." maxLength={120} /></label>
        </div>
        <div className="party-modal-actions"><button type="button" className="secondary-action" onClick={() => setSettling(null)}>Cancel</button>
          <button className="primary-action" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button></div>
      </form></div>}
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

function Kpi({ label, value }: { label: string; value: string }) {
  return <div className="reports-stat"><small>{label}</small><strong>{value}</strong></div>;
}
function CashChart({ chart, segment }: { chart: ChartDay[]; segment?: Segment }) {
  const max = Math.max(1, ...chart.flatMap((d) => [Number(d.cash_in_npr), Number(d.cash_out_npr)]));
  return <section className="panel payments-chart" aria-label="Cash in and out chart">
    <div className="preview-table-toolbar"><div className="preview-table-title"><h2>Cash in / out</h2>
      <p>{segment ? 'Overall business cash flow' : 'Real recorded payments'} · last {chart.length} days</p></div>
      <span className="payments-legend"><i className="in" /> In <i className="out" /> Out</span></div>
    <div className="payments-bars">{chart.map((day) => <div key={day.day} className="payments-bar-day" title={`${day.day}: in ${npr(day.cash_in_npr)}, out ${npr(day.cash_out_npr)}`}>
      <span className="bar in" style={{ height: `${Math.max(2, Number(day.cash_in_npr) / max * 100)}%` }} />
      <span className="bar out" style={{ height: `${Math.max(2, Number(day.cash_out_npr) / max * 100)}%` }} />
      <small>{day.day.slice(8)}</small></div>)}</div>
  </section>;
}
function SegmentDashboard({ segment, dues, history, chart, employees, busy, onSettle, onReceipt, post }: {
  segment: Segment; dues: Due[]; history: History[]; chart: ChartDay[]; employees: { id: string; name: string }[];
  busy: boolean; onSettle: (due: Due) => void; onReceipt: (row: History) => void;
  post: (path: string, body: unknown, message: string) => Promise<boolean>;
}) {
  const title = segment === 'customer' ? 'Customers' : segment === 'supplier' ? 'Suppliers' : 'Employees';
  const overdue = dues.filter((d) => d.age_days > 30);
  return <>
    <div className="payments-kpis">
      <Kpi label={`${title} dues`} value={npr(sum(dues, 'balance_npr'))} />
      <Kpi label="Open dues" value={String(dues.length)} />
      <Kpi label="Overdue (30+ days)" value={`${overdue.length} · ${npr(sum(overdue, 'balance_npr'))}`} />
      <Kpi label="Settled total" value={npr(sum(history, 'amount_npr'))} />
    </div>
    <CashChart chart={chart} segment={segment} />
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
function HistoryTable({ rows, title, onReceipt }: { rows: History[]; title: string; onReceipt: (row: History) => void }) {
  return <section className="preview-table-panel panel"><div className="preview-table-toolbar"><div className="preview-table-title"><h2>{title}</h2></div></div>
    <div className="preview-table-scroll"><table className="preview-table"><thead><tr>
      <th>Date</th><th>Name</th><th>Source</th><th>Method</th><th>Reference</th><th>Amount</th><th>Status</th><th>Receipt</th>
    </tr></thead><tbody>
      {rows.map((row) => <tr key={`${row.source}-${row.id}`}><td>{row.payment_date}</td><td>{row.name}</td><td>{row.source}</td>
        <td>{methodLabel(row.payment_method)}</td><td>{row.reference || '—'}</td><td>{npr(row.amount_npr)}</td><td>{row.status}</td>
        <td><button type="button" className="row-action" aria-label={`View receipt for ${row.name}`} onClick={() => onReceipt(row)}><Eye size={14} /></button></td></tr>)}
      {!rows.length && <tr><td colSpan={8}><EmptyState title="No payment history yet" description="Recorded payments will appear here with printable receipts." /></td></tr>}
    </tbody></table></div></section>;
}
