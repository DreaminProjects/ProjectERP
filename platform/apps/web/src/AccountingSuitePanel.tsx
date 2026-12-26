import { useEffect, useState } from 'react';
import { BookOpen, Plus, Scale, ShieldAlert, Trash2 } from 'lucide-react';
import { CustomSelect, DateField, todayIso } from './controls';
import { apiFetch, errorMessage, errorMessageFromBody } from './api-client';
import { EmptyState, ErrorState } from './ui-states';

interface Account {
  id: string;
  account_code: string;
  account_name: string;
  account_type: 'asset' | 'liability' | 'equity' | 'revenue' | 'expense';
}

interface JournalEntry {
  id: string;
  entry_number: string;
  entry_date: string;
  reference: string;
  description: string;
  total_debit_npr: string;
  total_credit_npr: string;
  line_count: number;
}

interface TrialBalanceResponse {
  rows: {
    id: string;
    account_code: string;
    account_name: string;
    account_type: string;
    total_debit_npr: string;
    total_credit_npr: string;
  }[];
  totals: { totalDebitNpr: string; totalCreditNpr: string; balanced: boolean };
  statements: {
    revenueNpr: string;
    expenseNpr: string;
    netProfitNpr: string;
    assetsNpr: string;
    liabilitiesNpr: string;
    equityNpr: string;
  };
}

interface TaxBookEntry {
  id: string;
  doc_type: string;
  doc_number: string;
  party_name: string;
  vat_enabled: boolean;
  subtotal_npr: string;
  discount_npr: string;
  vat_npr: string;
  total_npr: string;
  created_at: string;
}

function formatNpr(val: string | number): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 'Rs. 0.00';
  return `Rs. ${num.toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function AccountingSuitePanel({
  accessToken,
  section,
}: {
  accessToken: string;
  section: 'coa' | 'journals' | 'trial_balance' | 'vat_books';
}) {
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [journals, setJournals] = useState<JournalEntry[]>([]);
  const [trialBalance, setTrialBalance] = useState<TrialBalanceResponse | null>(null);
  const [taxEntries, setTaxEntries] = useState<TaxBookEntry[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  // New account form
  const [accountCode, setAccountCode] = useState('');
  const [accountName, setAccountName] = useState('');
  const [accountType, setAccountType] = useState<Account['account_type']>('expense');

  // New journal form
  const [entryDate, setEntryDate] = useState(() => todayIso());
  const [description, setDescription] = useState('');
  const [lines, setLines] = useState<{ accountId: string; debitNpr: string; creditNpr: string; memo: string }[]>([
    { accountId: '', debitNpr: '', creditNpr: '0', memo: '' },
    { accountId: '', debitNpr: '0', creditNpr: '', memo: '' },
  ]);

  const headers = {
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json',
  };

  async function loadAll(): Promise<void> {
    setError('');
    const results = await Promise.allSettled([
      apiFetch('/api/v1/inventory/accounting/accounts', { accessToken }),
      apiFetch('/api/v1/inventory/accounting/journals', { accessToken }),
      apiFetch('/api/v1/inventory/accounting/trial-balance', { accessToken }),
      apiFetch('/api/v1/inventory/accounting/tax-books', { accessToken }),
    ]);
    const [accRes, jeRes, tbRes, taxRes] = results;
    if (accRes.status === 'fulfilled') {
      const data = (await accRes.value.json()) as { accounts?: Account[] };
      setAccounts(Array.isArray(data.accounts) ? data.accounts : []);
    }
    if (jeRes.status === 'fulfilled') {
      const data = (await jeRes.value.json()) as { journals?: JournalEntry[] };
      setJournals(Array.isArray(data.journals) ? data.journals : []);
    }
    if (tbRes.status === 'fulfilled') {
      setTrialBalance((await tbRes.value.json()) as TrialBalanceResponse);
    }
    if (taxRes.status === 'fulfilled') {
      const data = (await taxRes.value.json()) as { entries?: TaxBookEntry[] };
      setTaxEntries(Array.isArray(data.entries) ? data.entries : []);
    }
    const failed = results.find((r) => r.status === 'rejected');
    if (failed && failed.status === 'rejected') {
      setError(errorMessage(failed.reason, 'Could not load accounting data.'));
    }
  }

  useEffect(() => {
    void loadAll();
  }, [accessToken]);

  async function seedDefaults(): Promise<void> {
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const res = await apiFetch('/api/v1/inventory/accounting/accounts/seed', {
        method: 'POST',
        headers,
      });
      const result = (await res.json()) as { created?: number; message?: string };
      if (!res.ok) throw new Error(errorMessageFromBody(result, 'Could not seed accounts.'));
      setMessage(`Added ${result.created ?? 0} standard Nepal SME accounts.`);
      await loadAll();
    } catch (err) {
      setError(errorMessage(err, 'Could not seed accounts.'));
    } finally {
      setSaving(false);
    }
  }

  async function addAccount(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const res = await apiFetch('/api/v1/inventory/accounting/accounts', {
        method: 'POST',
        headers,
        body: JSON.stringify({ accountCode, accountName, accountType }),
      });
      const result = (await res.json()) as { message?: string };
      if (!res.ok) throw new Error(errorMessageFromBody(result, 'Could not create account.'));
      setAccountCode('');
      setAccountName('');
      setMessage('Account created.');
      await loadAll();
    } catch (err) {
      setError(errorMessage(err, 'Could not create account.'));
    } finally {
      setSaving(false);
    }
  }

  async function postJournal(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const res = await apiFetch('/api/v1/inventory/accounting/journals', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          entryDate,
          description,
          lines: lines.map((l) => ({
            accountId: l.accountId,
            debitNpr: l.debitNpr || '0',
            creditNpr: l.creditNpr || '0',
            memo: l.memo,
          })),
        }),
      });
      const result = (await res.json()) as { journal?: JournalEntry; message?: string };
      if (!res.ok) throw new Error(errorMessageFromBody(result, 'Could not post journal entry.'));
      setMessage(`Posted ${result.journal?.entry_number ?? 'journal entry'}.`);
      setDescription('');
      setLines([
        { accountId: '', debitNpr: '', creditNpr: '0', memo: '' },
        { accountId: '', debitNpr: '0', creditNpr: '', memo: '' },
      ]);
      await loadAll();
    } catch (err) {
      setError(errorMessage(err, 'Could not post journal entry.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="vertical-stack">
      {error && <ErrorState title="This needs attention" description={error} onRetry={() => void loadAll()} />}
      {message && <div className="live-form-message success" role="status">{message}</div>}

      {section === 'coa' && (
        <>
          <form className="panel live-form-card" onSubmit={(e) => void addAccount(e)}>
            <div className="live-form-heading">
              <span className="metric-icon metric-icon-sales"><BookOpen size={16} /></span>
              <div>
                <h2>Chart of accounts</h2>
                <p>Add custom ledger accounts or load the standard Nepal SME starter accounts.</p>
              </div>
              <button type="button" className="secondary-action" onClick={() => void seedDefaults()} disabled={saving}>
                Seed starter accounts
              </button>
            </div>
            <div className="live-form-grid">
              <label>Account code
                <input value={accountCode} onChange={(e) => setAccountCode(e.target.value)} placeholder="e.g. 5200" required />
              </label>
              <label>Account name
                <input value={accountName} onChange={(e) => setAccountName(e.target.value)} placeholder="e.g. Electricity Expense" required />
              </label>
              <label>Type
                <CustomSelect value={accountType} onChange={(e) => setAccountType(e.target.value as Account['account_type'])}>
                  <option value="asset">Asset</option>
                  <option value="liability">Liability</option>
                  <option value="equity">Equity</option>
                  <option value="revenue">Revenue</option>
                  <option value="expense">Expense</option>
                </CustomSelect>
              </label>
            </div>
            <button type="submit" className="primary-action" disabled={saving}>
              <Plus size={14} /> Add account
            </button>
          </form>

          <div className="panel preview-table-panel">
            <div className="preview-table-toolbar">
              <div className="preview-table-title">
                <h2>Accounts</h2>
                <p>{accounts.length} account(s)</p>
              </div>
            </div>
            <div className="table-scroll">
              <table className="preview-table">
                <thead>
                  <tr><th>Code</th><th>Name</th><th>Type</th></tr>
                </thead>
                <tbody>
                  {accounts.length === 0 ? (
                    <tr><td colSpan={3}><EmptyState title="No accounts yet" description="Seed the starter chart of accounts to begin bookkeeping." action={<button type="button" className="primary-action" onClick={() => void seedDefaults()} disabled={saving}>Load starter accounts</button>} /></td></tr>
                  ) : accounts.map((a) => (
                    <tr key={a.id}>
                      <td><strong>{a.account_code}</strong></td>
                      <td>{a.account_name}</td>
                      <td><span className="due-pill">{a.account_type}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {section === 'journals' && (
        <>
          <form className="panel live-form-card" onSubmit={(e) => void postJournal(e)}>
            <div className="live-form-heading">
              <span className="metric-icon metric-icon-stock"><Scale size={16} /></span>
              <div>
                <h2>Post balanced journal entry</h2>
                <p>Debits and credits must match to the exact paisa before posting.</p>
              </div>
            </div>
            <div className="live-form-grid">
              <label>Entry date
                <DateField value={entryDate} onChange={(e) => setEntryDate(e.target.value)} required />
              </label>
              <label>Description
                <input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="e.g. Monthly showroom rent" required />
              </label>
            </div>
            <div className="erp-lines-wrap">
              {lines.map((l, idx) => (
                <div className="erp-line-row" key={idx}>
                  <CustomSelect
                    value={l.accountId}
                    onChange={(e) => setLines((c) => c.map((x, i) => i === idx ? { ...x, accountId: e.target.value } : x))}
                    required
                  >
                    <option value="">Select account…</option>
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>{a.account_code} — {a.account_name}</option>
                    ))}
                  </CustomSelect>
                  <input
                    value={l.memo}
                    onChange={(e) => setLines((c) => c.map((x, i) => i === idx ? { ...x, memo: e.target.value } : x))}
                    placeholder="Memo"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={l.debitNpr}
                    onChange={(e) => setLines((c) => c.map((x, i) => i === idx ? { ...x, debitNpr: e.target.value } : x))}
                    placeholder="Debit"
                  />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={l.creditNpr}
                    onChange={(e) => setLines((c) => c.map((x, i) => i === idx ? { ...x, creditNpr: e.target.value } : x))}
                    placeholder="Credit"
                  />
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Remove line"
                    disabled={lines.length <= 2}
                    onClick={() => setLines((c) => c.filter((_, i) => i !== idx))}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <button
                type="button"
                className="secondary-action"
                onClick={() => setLines((c) => [...c, { accountId: '', debitNpr: '0', creditNpr: '0', memo: '' }])}
              >
                <Plus size={13} /> Add line
              </button>
            </div>
            <button type="submit" className="primary-action" disabled={saving}>Post journal entry</button>
          </form>

          <div className="panel preview-table-panel">
            <div className="preview-table-toolbar">
              <div className="preview-table-title"><h2>Journal history</h2><p>{journals.length} entry(s)</p></div>
            </div>
            <div className="table-scroll">
              <table className="preview-table">
                <thead><tr><th>Entry #</th><th>Date</th><th>Description</th><th>Debit</th><th>Credit</th></tr></thead>
                <tbody>
                  {journals.length === 0 ? (
                    <tr><td colSpan={5}><EmptyState title="No journal entries yet" description="Post your first journal entry above." action={<button type="button" className="primary-action" onClick={() => document.querySelector<HTMLInputElement>('.live-form-card input, form input')?.focus()}>Post first journal entry</button>} /></td></tr>
                  ) : journals.map((j) => (
                    <tr key={j.id}>
                      <td><strong>{j.entry_number}</strong></td>
                      <td>{j.entry_date}</td>
                      <td>{j.description || '—'}</td>
                      <td>{formatNpr(j.total_debit_npr)}</td>
                      <td>{formatNpr(j.total_credit_npr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {section === 'trial_balance' && trialBalance && (
        <>
          <div className="preview-summary-grid">
            <div className="preview-summary-card">
              <span>Revenue (P&L)</span>
              <strong>{formatNpr(trialBalance.statements.revenueNpr)}</strong>
              <small>Expenses: {formatNpr(trialBalance.statements.expenseNpr)}</small>
            </div>
            <div className="preview-summary-card">
              <span>Net Profit</span>
              <strong>{formatNpr(trialBalance.statements.netProfitNpr)}</strong>
              <small>From posted journal entries</small>
            </div>
            <div className="preview-summary-card">
              <span>Trial balance status</span>
              <strong>{trialBalance.totals.balanced ? 'Balanced' : 'Unbalanced'}</strong>
              <small>Dr {formatNpr(trialBalance.totals.totalDebitNpr)} / Cr {formatNpr(trialBalance.totals.totalCreditNpr)}</small>
            </div>
          </div>
          <div className="panel preview-table-panel">
            <div className="preview-table-toolbar">
              <div className="preview-table-title"><h2>Trial balance</h2></div>
            </div>
            <div className="table-scroll">
              <table className="preview-table">
                <thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Total Debit</th><th>Total Credit</th></tr></thead>
                <tbody>
                  {trialBalance.rows.map((r) => (
                    <tr key={r.id}>
                      <td><strong>{r.account_code}</strong></td>
                      <td>{r.account_name}</td>
                      <td>{r.account_type}</td>
                      <td>{formatNpr(r.total_debit_npr)}</td>
                      <td>{formatNpr(r.total_credit_npr)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

      {section === 'vat_books' && (
        <>
          <section className="preview-notice">
            <span className="notice-icon"><ShieldAlert size={16} /></span>
            <p><strong>Internal Draft VAT Books</strong><span> Generated from ERP orders/challans/returns. Not IRD-filed or CBMS-synced.</span></p>
          </section>
          <div className="panel preview-table-panel">
            <div className="preview-table-toolbar">
              <div className="preview-table-title"><h2>Purchase & Sales VAT register (draft)</h2><p>{taxEntries.length} record(s)</p></div>
            </div>
            <div className="table-scroll">
              <table className="preview-table">
                <thead><tr><th>Doc #</th><th>Type</th><th>Party</th><th>Subtotal</th><th>Discount</th><th>VAT (13%)</th><th>Total</th></tr></thead>
                <tbody>
                  {taxEntries.length === 0 ? (
                    <tr><td colSpan={7}><EmptyState title="No VAT book entries yet" description="Orders, challans and returns will appear in the draft VAT books once recorded." /></td></tr>
                  ) : taxEntries.map((e) => (
                    <tr key={e.id}>
                      <td><strong>{e.doc_number}</strong></td>
                      <td>{e.doc_type.replaceAll('_', ' ')}</td>
                      <td>{e.party_name || '—'}</td>
                      <td>{formatNpr(e.subtotal_npr)}</td>
                      <td>{formatNpr(e.discount_npr)}</td>
                      <td>{e.vat_enabled ? formatNpr(e.vat_npr) : 'Non-VAT'}</td>
                      <td><strong>{formatNpr(e.total_npr)}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
