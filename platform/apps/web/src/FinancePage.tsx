import { useEffect, useState } from 'react';
import { CustomSelect, DateField, todayIso } from './controls';
import { apiFetch, errorMessage, errorMessageFromBody } from './api-client';
import { EmptyState, ErrorState } from './ui-states';

type Page = 'accounting' | 'reports';
type CashEntry = {
  id: string;
  direction: 'in' | 'out';
  category: string;
  amount_npr: string;
  entry_date: string;
  reference: string;
  source: string;
};
type Summary = {
  stocked_products: string;
  inventory_value_npr: string;
  sales_month_npr: string;
  purchases_month_npr: string;
  customer_credit_npr: string;
  supplier_credit_npr: string;
};

export function FinancePage({ accessToken, page }: { accessToken: string; page: Page }) {
  const [entries, setEntries] = useState<CashEntry[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  async function load(): Promise<void> {
    setError('');
    try {
      const path = page === 'reports' ? 'reports/summary' : 'cashbook';
      const response = await apiFetch(`/api/v1/inventory/${path}`, { headers: { authorization: `Bearer ${accessToken}` } });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(readError(result));
      if (page === 'reports') {
        const data = isRecord(result) ? result.summary : null;
        if (!isSummary(data)) throw new Error('The reports service returned invalid summary data.');
        setSummary(data);
      } else {
        const data = isRecord(result) ? result.entries : null;
        if (!Array.isArray(data) || !data.every(isCashEntry)) throw new Error('The cashbook service returned invalid entries.');
        setEntries(data);
      }
    } catch (loadError) {
      setError(errorMessage(loadError, 'Finance records could not be loaded.'));
    }
  }

  useEffect(() => { void load(); }, [accessToken, page]);

  async function createEntry(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await apiFetch('/api/v1/inventory/cashbook', {
        method: 'POST',
        headers: { authorization: `Bearer ${accessToken}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          direction: form.get('direction'),
          category: form.get('category'),
          amountNpr: form.get('amountNpr'),
          entryDate: form.get('entryDate'),
          reference: form.get('reference'),
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(readError(result));
      formElement.reset();
      setMessage('Cashbook entry saved.');
      await load();
    } catch (saveError) {
      setError(errorMessage(saveError, 'Cashbook entry could not be saved.'));
    } finally {
      setSaving(false);
    }
  }

  return <section className="live-inventory-page" aria-label={page === 'reports' ? 'Live business reports' : 'Live cashbook'}>
    <header className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> LIVE FINANCE RECORDS</div>
      <h1>{page === 'reports' ? 'Reports & insights' : 'Accounting & cashbook'}</h1>
      <p>{page === 'reports' ? 'Summary totals are calculated from saved tenant inventory and transaction records.' : 'Cashbook combines posted transaction payments, settlements, payroll payments, and manual entries.'}</p>
    </div><span className="live-record-pill">DATABASE-BACKED</span></header>
    {error && <ErrorState title="This needs attention" description={error} onRetry={() => void load()} />}
    {message && <div role="status" className="live-form-message success">{message}</div>}
    {page === 'reports' && summary && <section className="preview-table-panel panel"><h2>Current operational summary</h2>
      <div className="reports-stat-grid">
        <div className="reports-stat"><small>Products with stock</small><strong>{Number(summary.stocked_products || 0).toLocaleString('en-NP')}</strong></div>
        <div className="reports-stat"><small>Inventory value</small><strong>{formatNpr(summary.inventory_value_npr)}</strong></div>
        <div className="reports-stat"><small>Sales this month</small><strong>{formatNpr(summary.sales_month_npr)}</strong></div>
        <div className="reports-stat"><small>Purchases this month</small><strong>{formatNpr(summary.purchases_month_npr)}</strong></div>
        <div className="reports-stat"><small>Customer balances (udharo)</small><strong>{formatNpr(summary.customer_credit_npr)}</strong></div>
        <div className="reports-stat"><small>Supplier balances (due)</small><strong>{formatNpr(summary.supplier_credit_npr)}</strong></div>
      </div></section>}
    {page === 'accounting' && <>
      <form className="live-form-card panel" onSubmit={(event) => void createEntry(event)}>
        <h2>Record cashbook income or expense</h2><div className="live-form-grid">
          <label>Direction<CustomSelect name="direction"><option value="in">Cash in</option><option value="out">Cash out</option></CustomSelect></label>
          <label>Category<input name="category" required maxLength={80} placeholder="e.g. delivery expense" /></label>
          <label>Amount (NPR)<input placeholder="e.g. 65000" name="amountNpr" required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" /></label>
          <label>Date<DateField name="entryDate" required defaultValue={todayIso()} /></label>
          <label>Reference<input placeholder="e.g. BILL-1024 or note" name="reference" maxLength={120} /></label>
        </div><button className="primary-action" disabled={saving}>{saving ? 'Saving…' : 'Save cashbook entry'}</button>
      </form>
      <section className="preview-table-panel panel"><h2>Cashbook</h2><div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Date</th><th>Type</th><th>Category</th><th>Amount</th><th>Reference</th><th>Source</th></tr></thead><tbody>
        {entries.map((entry) => <tr key={`${entry.source}-${entry.id}`}><td>{entry.entry_date}</td><td>{entry.direction === 'in' ? 'Cash in' : 'Cash out'}</td><td>{entry.category}</td><td>{formatNpr(entry.amount_npr)}</td><td>{entry.reference || '—'}</td><td>{entry.source}</td></tr>)}
        {!entries.length && <tr><td colSpan={6}><EmptyState title="No cashbook entries have been recorded." description="Save a cashbook entry above, or record a sale or purchase." action={<button type="button" className="primary-action" onClick={() => document.querySelector<HTMLInputElement>('.live-form-card input, form input')?.focus()}>Save first cashbook entry</button>} /></td></tr>}
      </tbody></table></div></section>
    </>}
  </section>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isSummary(value: unknown): value is Summary {
  if (!isRecord(value)) return false;
  const keys = ['stocked_products', 'inventory_value_npr', 'sales_month_npr', 'purchases_month_npr', 'customer_credit_npr', 'supplier_credit_npr'];
  if (!keys.every((key) => typeof value[key] === 'string' || typeof value[key] === 'number')) return false;
  keys.forEach((key) => { value[key] = String(value[key] ?? '0'); });
  return true;
}

function isCashEntry(value: unknown): value is CashEntry {
  return isRecord(value) &&
    typeof value.id === 'string' &&
    (value.direction === 'in' || value.direction === 'out') &&
    typeof value.category === 'string' &&
    typeof value.amount_npr === 'string' &&
    typeof value.entry_date === 'string' &&
    typeof value.reference === 'string' &&
    typeof value.source === 'string';
}

function readError(value: unknown): string {
  return errorMessageFromBody(value, 'The request could not be completed.');
}

function formatNpr(value: string): string {
  const [whole = '0', fraction = ''] = value.split('.');
  return `NPR ${BigInt(whole || '0').toLocaleString('en-NP')}.${fraction.padEnd(2, '0').slice(0, 2)}`;
}
