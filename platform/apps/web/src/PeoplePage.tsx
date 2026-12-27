import { useEffect, useMemo, useState } from 'react';
import { addDaysIso, CustomSelect, DateField, formatDateLabel, todayIso } from './controls';
import { apiFetch, errorMessage, errorMessageFromBody } from './api-client';
import { EmptyState, ErrorState } from './ui-states';

type Mode = 'employees' | 'payroll';
type Person = {
  id: string;
  record_type: 'employee' | 'payee';
  name: string;
  phone: string;
  email: string;
  employment_type: 'full_time' | 'part_time' | 'daily_wage' | null;
  pay_basis: 'monthly' | 'hourly' | 'daily' | 'manual';
  base_rate_npr: string;
};
type Employee = { person_id: string; name: string; employment_type: string | null };
type Entry = { person_id: string; date: string; status: 'present' | 'absent' | 'leave'; hours_worked: string; note: string };
type Obligation = {
  id: string; person_id: string; name: string; record_type: string;
  period_start: string; period_end: string;
  amount_due_npr: string; amount_paid_npr: string; balance_npr: string;
};
type Payment = { id: string; obligation_id: string; name: string; amount_npr: string; payment_date: string; reference: string };
type SupplierDue = {
  transaction_id: string; reference: string; party_id: string; supplier_name: string;
  total_npr: string; paid_npr: string; balance_npr: string; created_at: string;
};

const cellKey = (personId: string, date: string) => `${personId}|${date}`;

export function PeoplePage({ accessToken, mode }: { accessToken: string; mode: Mode }) {
  const [records, setRecords] = useState<Person[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [obligations, setObligations] = useState<Obligation[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [supplierDues, setSupplierDues] = useState<SupplierDue[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const [employeeModalOpen, setEmployeeModalOpen] = useState(false);
  const [cellState, setCellState] = useState<Record<string, 'saving' | 'saved'>>({});
  const today = todayIso();
  const [windowEnd, setWindowEnd] = useState(today);
  const days = useMemo(() => [4, 3, 2, 1, 0].map((back) => addDaysIso(windowEnd, -back)), [windowEnd]);

  async function load(): Promise<void> {
    setError('');
    try {
      const paths = mode === 'employees'
        ? ['/api/v1/inventory/people/records', `/api/v1/inventory/people/attendance/range?from=${days[0]}&to=${windowEnd}`]
        : ['/api/v1/inventory/people/records', '/api/v1/inventory/people/payments-due'];
      const responses = await Promise.all(paths.map((path) => apiFetch(path, { headers: authHeaders(accessToken) })));
      const payloads = await Promise.all(responses.map((r) => r.json() as Promise<Record<string, unknown>>));
      responses.forEach((r, i) => { if (!r.ok) throw new Error(readError(payloads[i])); });
      setRecords(Array.isArray(payloads[0].records) ? payloads[0].records as Person[] : []);
      if (mode === 'employees') {
        setEmployees(Array.isArray(payloads[1].employees) ? payloads[1].employees as Employee[] : []);
        const list = Array.isArray(payloads[1].entries) ? payloads[1].entries as Entry[] : [];
        setEntries(Object.fromEntries(list.map((entry) => [cellKey(entry.person_id, entry.date), entry])));
      } else {
        setObligations(Array.isArray(payloads[1].salaryDues) ? payloads[1].salaryDues as Obligation[] : []);
        setPayments(Array.isArray(payloads[1].payments) ? payloads[1].payments as Payment[] : []);
        setSupplierDues(Array.isArray(payloads[1].supplierDues) ? payloads[1].supplierDues as SupplierDue[] : []);
      }
    } catch (loadError) {
      setError(errorMessage(loadError, 'People records could not be loaded.'));
    }
  }

  useEffect(() => { void load(); }, [accessToken, mode, windowEnd]);

  async function post(path: string, body: unknown): Promise<void> {
    const response = await apiFetch(path, {
      method: 'POST',
      headers: { ...authHeaders(accessToken), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result: unknown = await response.json().catch(() => null);
    if (!response.ok) throw new Error(readError(result));
  }

  async function saveForm(path: string, body: unknown, message: string): Promise<boolean> {
    setBusy(true); setError(''); setNotice('');
    try {
      await post(path, body);
      setNotice(message);
      await load();
      return true;
    } catch (saveError) {
      setError(errorMessage(saveError, 'The record could not be saved.'));
      return false;
    } finally { setBusy(false); }
  }

  async function saveAttendance(employee: Employee, date: string, status: Entry['status'], hours: string): Promise<void> {
    const key = cellKey(employee.person_id, date);
    const previous = entries[key];
    const optimistic: Entry = { person_id: employee.person_id, date, status, hours_worked: status === 'present' ? hours : '0', note: previous?.note ?? '' };
    setEntries((current) => ({ ...current, [key]: optimistic }));
    setCellState((current) => ({ ...current, [key]: 'saving' }));
    setError('');
    try {
      await post('/api/v1/inventory/people/attendance', {
        personId: employee.person_id, date, status,
        hoursWorked: status === 'present' ? hours : '0', note: previous?.note ?? '',
      });
      setCellState((current) => ({ ...current, [key]: 'saved' }));
      window.setTimeout(() => setCellState((current) => {
        const next = { ...current }; delete next[key]; return next;
      }), 2500);
    } catch (saveError) {
      setEntries((current) => {
        const next = { ...current };
        if (previous) next[key] = previous; else delete next[key];
        return next;
      });
      setCellState((current) => { const next = { ...current }; delete next[key]; return next; });
      setError(errorMessage(saveError, 'Attendance could not be saved.'));
    }
  }

  const employeeRecords = records.filter((record) => record.record_type === 'employee');
  const salaryDueTotal = obligations.reduce((sum, item) => sum + Number(item.balance_npr || 0), 0);
  const supplierDueTotal = supplierDues.reduce((sum, item) => sum + Number(item.balance_npr || 0), 0);

  const employeeForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const formElement = event.currentTarget;
    void saveForm('/api/v1/inventory/people/records', {
      type: 'employee', name: form.get('name'), phone: form.get('phone'), email: form.get('email'),
      employmentType: form.get('employmentType'), payBasis: form.get('payBasis'), baseRateNpr: form.get('baseRateNpr'),
    }, 'Employee saved.').then((saved) => { if (saved) { formElement.reset(); setEmployeeModalOpen(false); } });
  };
  const obligationForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void saveForm('/api/v1/inventory/people/payroll', {
      personId: form.get('personId'), periodStart: form.get('periodStart'),
      periodEnd: form.get('periodEnd'), amountDueNpr: form.get('amountDueNpr'),
    }, 'Salary due saved for the employee.');
  };
  const paymentForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void saveForm('/api/v1/inventory/people/payments', {
      obligationId: form.get('obligationId'), amountNpr: form.get('amountNpr'),
      paymentDate: form.get('paymentDate'), reference: form.get('reference'),
      idempotencyKey: crypto.randomUUID(),
    }, 'Salary payment recorded.');
    event.currentTarget.reset();
  };
  const supplierPaymentForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void saveForm('/api/v1/inventory/settlements/supplier', {
      transactionId: form.get('transactionId'), amountNpr: form.get('amountNpr'),
      paymentDate: form.get('paymentDate'), reference: form.get('reference'),
      idempotencyKey: crypto.randomUUID(),
    }, 'Supplier payment recorded.');
    event.currentTarget.reset();
  };

  return <section className="live-inventory-page" aria-label={mode === 'employees' ? 'Employee attendance' : 'Payments due'}>
    <header className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> PEOPLE</div>
      <h1>{mode === 'employees' ? 'Employees & attendance' : 'Payments due'}</h1>
      <p>{mode === 'employees'
        ? 'Tick a day — saves automatically.'
        : 'Salary and supplier dues in one place.'}</p>
    </div></header>
    {error && <ErrorState title="This needs attention" description={error} onRetry={() => void load()} />}
    {notice && <div role="status" className="live-form-message success">{notice}</div>}

    {mode === 'employees' ? <>
      <div className="party-page-actions"><span /><button type="button" className="primary-action" onClick={() => setEmployeeModalOpen(true)}>+ Add employee</button></div>
      {employeeModalOpen && <div className="party-modal-backdrop" onClick={() => setEmployeeModalOpen(false)}>
      <form className="live-form-card panel employee-modal" role="dialog" aria-modal="true" aria-label="Add employee" onSubmit={employeeForm} onClick={(event) => event.stopPropagation()}>
        <div className="party-quick-drawer-head"><h2>Add employee</h2><button type="button" className="row-action" aria-label="Close add employee" onClick={() => setEmployeeModalOpen(false)}>×</button></div><div className="live-form-grid">
          <label>Name<input placeholder="e.g. Ram Sharma" name="name" required maxLength={160} /></label>
          <label>Phone<input placeholder="e.g. 98XXXXXXXX" name="phone" maxLength={40} /></label><label>Email<input placeholder="e.g. ram@example.com" name="email" type="email" maxLength={254} /></label>
          <label>Work type<CustomSelect name="employmentType"><option value="full_time">Full-time</option><option value="part_time">Part-time</option><option value="daily_wage">Daily wage</option></CustomSelect></label>
          <label>Pay basis<CustomSelect name="payBasis"><option value="monthly">Monthly</option><option value="hourly">Hourly</option><option value="daily">Daily</option></CustomSelect></label>
          <label>Base rate (NPR)<input placeholder="e.g. 30000" name="baseRateNpr" required min="0.01" inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" /></label>
        </div><button className="primary-action" disabled={busy}>{busy ? 'Saving…' : 'Save employee'}</button>
      </form></div>}
      <section className="preview-table-panel panel" aria-label="Employees list">
        <div className="preview-table-toolbar"><div className="preview-table-title"><h2>Employees</h2><p>{employeeRecords.length} {employeeRecords.length === 1 ? 'employee' : 'employees'}</p></div></div>
        <div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Name</th><th>Phone</th><th>Work type</th><th>Pay</th><th>Rate (NPR)</th><th>Status today</th></tr></thead><tbody>
          {employeeRecords.map((person) => { const todayEntry = entries[cellKey(person.id, today)]; return <tr key={person.id}><td><strong>{person.name}</strong>{person.email && <small>{person.email}</small>}</td><td>{person.phone || '—'}</td><td>{(person.employment_type ?? '—').replace('_', ' ')}</td><td>{person.pay_basis}</td><td>{formatNpr(Number(person.base_rate_npr || 0))}</td><td><span className={`record-status ${todayEntry?.status === 'present' ? 'status-positive' : todayEntry?.status === 'leave' ? 'status-warning' : 'status-neutral'}`}>{todayEntry ? todayEntry.status : 'Not marked'}</span></td></tr>; })}
          {!employeeRecords.length && <tr><td colSpan={6}><EmptyState title="No employees yet" description="Add your first employee." action={<button type="button" className="primary-action" onClick={() => setEmployeeModalOpen(true)}>Add employee</button>} /></td></tr>}
        </tbody></table></div>
      </section>
      <section className="preview-table-panel panel">
        <div className="page-title-row"><div><h2>Attendance — last 5 days</h2>
          <p>{formatDateLabel(days[0])} to {formatDateLabel(windowEnd)}{windowEnd === today ? ' (today)' : ''}. Previous days stay editable; ticking saves instantly.</p></div>
          <div>
            <label>Show 5 days ending<DateField aria-label="Attendance window end" value={windowEnd} onChange={(event) => setWindowEnd(event.target.value || today)} /></label>
            {windowEnd !== today && <button type="button" className="secondary-action" onClick={() => setWindowEnd(today)}>Back to today</button>}
          </div>
        </div>
        <div className="attendance-grid-wrap"><table className="preview-table attendance-grid">
          <thead><tr><th>Employee</th>{days.map((day) => (
            <th key={day} className="attendance-day-head">{dayName(day)}<small>{formatDateLabel(day)}{day === today ? ' · Today' : ''}</small></th>
          ))}</tr></thead>
          <tbody>
            {employees.map((employee) => <tr key={employee.person_id}>
              <td><strong>{employee.name}</strong><br /><small>{(employee.employment_type ?? '').replace('_', ' ')}</small></td>
              {days.map((day) => {
                const key = cellKey(employee.person_id, day);
                const entry = entries[key];
                const present = entry?.status === 'present';
                const defaultHours = employee.employment_type === 'full_time' ? fullTimeDefaultHours() : (entry?.hours_worked && entry.hours_worked !== '0' ? entry.hours_worked : '8');
                return <td key={day} className="attendance-cell">
                  <label className="attendance-check">
                    <input
                      type="checkbox"
                      aria-label={`${employee.name} present on ${formatDateLabel(day)}`}
                      checked={present}
                      onChange={(event) => void saveAttendance(employee, day, event.target.checked ? 'present' : 'absent', defaultHours)}
                    />
                    <span>{present ? 'Present' : entry?.status === 'leave' ? 'Leave' : entry ? 'Absent' : 'Mark'}</span>
                  </label>
                  {present && <input placeholder="e.g. 8"
                    className="attendance-hours"
                    aria-label={`Hours for ${employee.name} on ${formatDateLabel(day)}`}
                    type="number" min="0" max="24" step="0.25"
                    key={`${key}-${entry.hours_worked}`}
                    defaultValue={entry.hours_worked === '0' ? defaultHours : entry.hours_worked}
                    onBlur={(event) => {
                      const hours = event.target.value || defaultHours;
                      if (hours !== entry.hours_worked) void saveAttendance(employee, day, 'present', hours);
                    }}
                    onKeyDown={(event) => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur(); }}
                  />}
                  {present && <small> hrs</small>}
                  {!present && entry?.status !== 'leave' && (
                    <button type="button" className="attendance-leave" onClick={() => void saveAttendance(employee, day, 'leave', '0')}>Leave</button>
                  )}
                  {cellState[key] === 'saving' && <div className="attendance-saving">Saving…</div>}
                  {cellState[key] === 'saved' && <div className="attendance-saved">Saved ✓</div>}
                </td>;
              })}
            </tr>)}
            {!employees.length && <tr><td colSpan={6}><EmptyState title="No employees yet" description="Add an employee to start recording attendance." action={<button type="button" className="primary-action" onClick={() => setEmployeeModalOpen(true)}>Add your first employee</button>} /></td></tr>}
          </tbody></table></div>
      </section>
    </> : <>
      <div className="payments-due-cards">
        <div className="reports-stat"><small>Salary due (employees)</small><strong>{formatNpr(salaryDueTotal)}</strong></div>
        <div className="reports-stat"><small>Supplier dues (purchases)</small><strong>{formatNpr(supplierDueTotal)}</strong></div>
      </div>
      <form className="live-form-card panel" onSubmit={obligationForm}><h2>Create salary due</h2><div className="live-form-grid">
        <label>Employee<CustomSelect name="personId" required defaultValue=""><option value="" disabled>Select employee</option>{employeeRecords.map((person) => <option key={person.id} value={person.id}>{person.name}</option>)}</CustomSelect></label>
        <label>Period start<DateField name="periodStart" required /></label><label>Period end<DateField name="periodEnd" required /></label>
        <label>Total due (NPR)<input placeholder="e.g. 30000" name="amountDueNpr" required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" /></label>
      </div><button className="primary-action" disabled={busy || employeeRecords.length === 0}>Save salary due</button>
      {employeeRecords.length === 0 && <p>Add employees first in Employees &amp; attendance — salary dues attach to them directly.</p>}</form>
      <form className="live-form-card panel" onSubmit={paymentForm}><h2>Record salary payment (full or partial)</h2><div className="live-form-grid">
        <label>Outstanding salary due<CustomSelect name="obligationId" required defaultValue=""><option value="" disabled>Select salary due</option>{obligations.filter((item) => Number(item.balance_npr) > 0).map((item) => <option key={item.id} value={item.id}>{item.name} · Due NPR {item.balance_npr}</option>)}</CustomSelect></label>
        <label>Amount paid (NPR)<input placeholder="e.g. 10000" name="amountNpr" required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" /></label>
        <label>Payment date<DateField name="paymentDate" required defaultValue={today} /></label><label>Reference<input placeholder="e.g. BILL-1024 or note" name="reference" maxLength={120} /></label>
      </div><button className="primary-action" disabled={busy || !obligations.some((item) => Number(item.balance_npr) > 0)}>Record salary payment</button></form>
      <section className="preview-table-panel panel"><h2>Salary dues & balances</h2><div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Employee</th><th>Period</th><th>Due</th><th>Paid</th><th>Outstanding</th></tr></thead><tbody>
        {obligations.map((item) => <tr key={item.id}><td>{item.name}{item.record_type === 'payee' ? ' (legacy payee)' : ''}</td><td>{formatDateLabel(item.period_start)} – {formatDateLabel(item.period_end)}</td><td>{formatNpr(Number(item.amount_due_npr))}</td><td>{formatNpr(Number(item.amount_paid_npr))}</td><td>{formatNpr(Number(item.balance_npr))}</td></tr>)}
        {!obligations.length && <tr><td colSpan={5}><EmptyState title="No salary dues recorded" description="Record a salary due above and it will appear here for payment." action={<button type="button" className="primary-action" onClick={() => document.querySelector<HTMLInputElement>('.live-form-card input, form input')?.focus()}>Record first salary due</button>} /></td></tr>}
      </tbody></table></div></section>
      <form className="live-form-card panel" onSubmit={supplierPaymentForm}><h2>Record supplier payment (full or partial)</h2><div className="live-form-grid">
        <label>Open supplier purchase<CustomSelect name="transactionId" required defaultValue=""><option value="" disabled>Select supplier due</option>{supplierDues.map((item) => <option key={item.transaction_id} value={item.transaction_id}>{item.supplier_name} · {item.reference || 'Purchase'} · Due NPR {item.balance_npr}</option>)}</CustomSelect></label>
        <label>Amount paid (NPR)<input placeholder="e.g. 10000" name="amountNpr" required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" /></label>
        <label>Payment date<DateField name="paymentDate" required defaultValue={today} /></label><label>Reference<input placeholder="e.g. BILL-1024 or note" name="reference" maxLength={120} /></label>
      </div><button className="primary-action" disabled={busy || supplierDues.length === 0}>Record supplier payment</button>
      {supplierDues.length === 0 && <p>No open supplier dues — purchases with a balance appear here automatically.</p>}</form>
      <section className="preview-table-panel panel"><h2>Supplier dues</h2><div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Supplier</th><th>Purchase</th><th>Total</th><th>Paid</th><th>Outstanding</th></tr></thead><tbody>
        {supplierDues.map((item) => <tr key={item.transaction_id}><td>{item.supplier_name}</td><td>{item.reference || '—'}</td><td>{formatNpr(Number(item.total_npr))}</td><td>{formatNpr(Number(item.paid_npr))}</td><td>{formatNpr(Number(item.balance_npr))}</td></tr>)}
        {!supplierDues.length && <tr><td colSpan={5}><EmptyState title="No supplier dues outstanding" description="Supplier balances from purchases will appear here when due." /></td></tr>}
      </tbody></table></div></section>
      <section className="preview-table-panel panel"><h2>Salary payment history</h2><div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Employee</th><th>Date</th><th>Amount</th><th>Reference</th></tr></thead><tbody>
        {payments.map((item) => <tr key={item.id}><td>{item.name}</td><td>{formatDateLabel(item.payment_date)}</td><td>{formatNpr(Number(item.amount_npr))}</td><td>{item.reference || '—'}</td></tr>)}
        {!payments.length && <tr><td colSpan={4}><EmptyState title="No salary payments yet" description="Payments recorded against salary dues will appear here." /></td></tr>}
      </tbody></table></div></section>
    </>}
  </section>;
}

function fullTimeDefaultHours(): string {
  try { return localStorage.getItem('projecterp.defaultFullTimeHours') || '8'; } catch { return '8'; }
}
function dayName(iso: string): string {
  return new Intl.DateTimeFormat('en-GB', { weekday: 'short', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
}
function formatNpr(value: number): string {
  return `NPR ${value.toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function authHeaders(token: string): HeadersInit { return { authorization: `Bearer ${token}` }; }
function readError(value: unknown): string {
  return errorMessageFromBody(value, 'The request could not be completed.');
}
