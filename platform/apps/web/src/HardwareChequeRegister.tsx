import { useEffect, useMemo, useState } from 'react';
import { Banknote, Plus } from 'lucide-react';
import { CustomSelect, DateField } from './controls';
import { apiFetch, errorMessage, errorMessageFromBody } from './api-client';
import { EmptyState, ErrorState } from './ui-states';

interface ChequeRecord {
  id: string;
  direction: 'received' | 'issued';
  party_name: string;
  site_name: string;
  bank_name: string;
  cheque_number: string;
  cheque_date: string;
  amount_npr: string;
  status: 'pending' | 'deposited' | 'cleared' | 'bounced';
  notes: string;
}

function formatNpr(val: string | number): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 'Rs. 0.00';
  return `Rs. ${num.toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function HardwareChequeRegister({ accessToken }: { accessToken: string }) {
  const [cheques, setCheques] = useState<ChequeRecord[]>([]);
  const [direction, setDirection] = useState<'received' | 'issued'>('received');
  const [partyName, setPartyName] = useState('');
  const [siteName, setSiteName] = useState('');
  const [bankName, setBankName] = useState('');
  const [chequeNumber, setChequeNumber] = useState('');
  const [chequeDate, setChequeDate] = useState('');
  const [amountNpr, setAmountNpr] = useState('');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  const headers = {
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json',
  };

  async function loadCheques(): Promise<void> {
    try {
      const res = await apiFetch('/api/v1/inventory/cheques', {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (res.ok) {
        const data = (await res.json()) as { cheques?: ChequeRecord[] };
        setCheques(Array.isArray(data.cheques) ? data.cheques : []);
      }
    } catch (err) {
      setError(errorMessage(err, 'Could not load cheque register.'));
    }
  }

  useEffect(() => {
    void loadCheques();
  }, [accessToken]);

  async function handleAdd(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const res = await apiFetch('/api/v1/inventory/cheques', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          direction,
          partyName,
          siteName,
          bankName,
          chequeNumber,
          chequeDate,
          amountNpr,
          notes,
        }),
      });
      const result = (await res.json()) as { message?: string };
      if (!res.ok) throw new Error(errorMessageFromBody(result, 'Could not save cheque.'));
      setMessage('PDC cheque recorded.');
      setPartyName('');
      setSiteName('');
      setBankName('');
      setChequeNumber('');
      setAmountNpr('');
      setNotes('');
      await loadCheques();
    } catch (err) {
      setError(errorMessage(err, 'Could not save cheque.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleStatus(id: string, status: ChequeRecord['status']): Promise<void> {
    setError('');
    try {
      const res = await apiFetch(`/api/v1/inventory/cheques/${id}/status`, {
        method: 'PATCH',
        headers,
        body: JSON.stringify({ status }),
      });
      if (!res.ok) throw new Error('Could not update cheque status.');
      setCheques((current) => current.map((c) => (c.id === id ? { ...c, status } : c)));
    } catch (err) {
      setError(errorMessage(err, 'Could not update cheque status.'));
    }
  }

  const summary = useMemo(() => {
    let pendingRecv = 0;
    let cleared = 0;
    let bounced = 0;
    for (const c of cheques) {
      const amt = Number(c.amount_npr || 0);
      if (c.status === 'pending' && c.direction === 'received') pendingRecv += amt;
      if (c.status === 'cleared') cleared += amt;
      if (c.status === 'bounced') bounced += amt;
    }
    return { pendingRecv, cleared, bounced };
  }, [cheques]);

  return (
    <div className="vertical-stack">
      <div className="preview-summary-grid">
        <div className="preview-summary-card">
          <span>Pending receivable PDCs</span>
          <strong>{formatNpr(summary.pendingRecv)}</strong>
          <small>Awaiting deposit / due date</small>
        </div>
        <div className="preview-summary-card">
          <span>Cleared cheques</span>
          <strong>{formatNpr(summary.cleared)}</strong>
          <small>Total realized</small>
        </div>
        <div className="preview-summary-card">
          <span>Bounced / flagged</span>
          <strong>{formatNpr(summary.bounced)}</strong>
          <small>Needs immediate follow-up</small>
        </div>
      </div>

      {error && <ErrorState title="This needs attention" description={error} onRetry={() => void loadCheques()} />}
      {message && <div className="live-form-message success" role="status">{message}</div>}

      <form className="panel live-form-card" onSubmit={(e) => void handleAdd(e)}>
        <div className="live-form-heading">
          <span className="metric-icon metric-icon-credit"><Banknote size={16} /></span>
          <div>
            <h2>Record PDC / cheque</h2>
            <p>Track contractor & supplier cheques, site names, bank details, and clearing status.</p>
          </div>
        </div>
        <div className="live-form-grid">
          <label>Direction
            <CustomSelect value={direction} onChange={(e) => setDirection(e.target.value as 'received' | 'issued')}>
              <option value="received">Received from customer/contractor</option>
              <option value="issued">Issued to supplier</option>
            </CustomSelect>
          </label>
          <label>Party / contractor name
            <input placeholder="e.g. Ram Sharma" value={partyName} onChange={(e) => setPartyName(e.target.value)} required />
          </label>
          <label>Project / site name
            <input value={siteName} onChange={(e) => setSiteName(e.target.value)} placeholder="e.g. Lalitpur Site B" />
          </label>
          <label>Bank name
            <input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. Nabil / NIC Asia" required />
          </label>
          <label>Cheque number
            <input placeholder="e.g. 0001234567" value={chequeNumber} onChange={(e) => setChequeNumber(e.target.value)} required />
          </label>
          <label>Cheque date (due date)
            <DateField value={chequeDate} onChange={(e) => setChequeDate(e.target.value)} required />
          </label>
          <label>Amount (NPR)
            <input placeholder="e.g. 65000" type="number" min="0.01" step="0.01" value={amountNpr} onChange={(e) => setAmountNpr(e.target.value)} required />
          </label>
          <label>Notes
            <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Optional memo" />
          </label>
        </div>
        <button type="submit" className="primary-action" disabled={saving}>
          <Plus size={14} /> Save cheque
        </button>
      </form>

      <div className="panel preview-table-panel">
        <div className="preview-table-toolbar">
          <div className="preview-table-title">
            <h2>Cheque register</h2>
            <p>{cheques.length} cheque(s) ordered by due date</p>
          </div>
        </div>
        {cheques.length === 0 ? (
          <EmptyState title="No cheques recorded yet" description="Log received or issued post-dated cheques above to track clearing dates and bounces." action={<button type="button" className="primary-action" onClick={() => document.querySelector<HTMLInputElement>('.live-form-card input, form input')?.focus()}>Log first cheque</button>} />
        ) : (
          <div className="table-scroll">
            <table className="preview-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Party / Site</th>
                  <th>Bank & #</th>
                  <th>Type</th>
                  <th>Amount</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {cheques.map((c) => (
                  <tr key={c.id}>
                    <td><strong>{c.cheque_date}</strong></td>
                    <td>{c.party_name}{c.site_name ? ` · ${c.site_name}` : ''}</td>
                    <td>{c.bank_name} ({c.cheque_number})</td>
                    <td>{c.direction}</td>
                    <td><strong>{formatNpr(c.amount_npr)}</strong></td>
                    <td>
                      <span className={c.status === 'cleared' ? 'paid-pill' : c.status === 'bounced' ? 'bounced-pill' : 'due-pill'}>
                        {c.status}
                      </span>
                    </td>
                    <td>
                      <div className="inline-button-group">
                        {c.status === 'pending' && (
                          <button type="button" className="secondary-action" onClick={() => void handleStatus(c.id, 'deposited')}>
                            Deposit
                          </button>
                        )}
                        {(c.status === 'pending' || c.status === 'deposited') && (
                          <>
                            <button type="button" className="secondary-action" onClick={() => void handleStatus(c.id, 'cleared')}>
                              Clear
                            </button>
                            <button type="button" className="secondary-action" onClick={() => void handleStatus(c.id, 'bounced')}>
                              Bounce
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
