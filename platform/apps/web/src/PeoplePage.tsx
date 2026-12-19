import { useEffect, useState } from 'react';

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
type Attendance = {
  person_id: string;
  name: string;
  employment_type: string;
  id: string | null;
  status: 'present' | 'absent' | 'leave' | null;
  hours_worked: string;
  note: string;
};
type Obligation = {
  id: string;
  person_id: string;
  name: string;
  record_type: string;
  period_start: string;
  period_end: string;
  amount_due_npr: string;
  amount_paid_npr: string;
  balance_npr: string;
};
type Payment = {
  id: string;
  obligation_id: string;
  name: string;
  amount_npr: string;
  payment_date: string;
  reference: string;
};

export function PeoplePage({ accessToken, mode }: { accessToken: string; mode: Mode }) {
  const [records, setRecords] = useState<Person[]>([]);
  const [attendance, setAttendance] = useState<Attendance[]>([]);
  const [obligations, setObligations] = useState<Obligation[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const today = new Date().toISOString().slice(0, 10);
  const [attendanceDate, setAttendanceDate] = useState(today);

  async function load(): Promise<void> {
    setError('');
    try {
      const responses = await Promise.all([
        fetch('/api/v1/inventory/people/records', { headers: authHeaders(accessToken) }),
        ...(mode === 'employees'
          ? [fetch(`/api/v1/inventory/people/attendance?date=${attendanceDate}`, { headers: authHeaders(accessToken) })]
          : [fetch('/api/v1/inventory/people/payroll', { headers: authHeaders(accessToken) })]),
      ]);
      const payloads = await Promise.all(responses.map((response) => response.json() as Promise<Record<string, unknown>>));
      responses.forEach((response, index) => {
        if (!response.ok) throw new Error(readError(payloads[index]));
      });
      setRecords(Array.isArray(payloads[0].records) ? payloads[0].records as Person[] : []);
      if (mode === 'employees') {
        setAttendance(Array.isArray(payloads[1].attendance) ? payloads[1].attendance as Attendance[] : []);
      } else {
        setObligations(Array.isArray(payloads[1].obligations) ? payloads[1].obligations as Obligation[] : []);
        setPayments(Array.isArray(payloads[1].payments) ? payloads[1].payments as Payment[] : []);
      }
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'People records could not be loaded.');
    }
  }

  useEffect(() => { void load(); }, [accessToken, attendanceDate]);

  async function save(path: string, body: unknown, message: string): Promise<void> {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const response = await fetch(`/api/v1/inventory/people/${path}`, {
        method: 'POST',
        headers: { ...authHeaders(accessToken), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw new Error(readError(result));
      setNotice(message);
      await load();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'The record could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  const visibleRecords = records.filter((record) =>
    mode === 'employees' ? record.record_type === 'employee' : true,
  );
  const employeeForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void save('records', {
      type: 'employee',
      name: form.get('name'),
      phone: form.get('phone'),
      email: form.get('email'),
      employmentType: form.get('employmentType'),
      payBasis: form.get('payBasis'),
      baseRateNpr: form.get('baseRateNpr'),
    }, 'Employee saved.');
    event.currentTarget.reset();
  };
  const payeeForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void save('records', {
      type: 'payee',
      name: form.get('name'),
      phone: form.get('phone'),
      email: form.get('email'),
      baseRateNpr: '0',
    }, 'Payee saved.');
    event.currentTarget.reset();
  };
  const obligationForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void save('payroll', {
      personId: form.get('personId'),
      periodStart: form.get('periodStart'),
      periodEnd: form.get('periodEnd'),
      amountDueNpr: form.get('amountDueNpr'),
    }, 'Pay period saved.');
  };
  const paymentForm = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void save('payments', {
      obligationId: form.get('obligationId'),
      amountNpr: form.get('amountNpr'),
      paymentDate: form.get('paymentDate'),
      reference: form.get('reference'),
      idempotencyKey: crypto.randomUUID(),
    }, 'Payment recorded.');
    event.currentTarget.reset();
  };

  return <section className="live-inventory-page" aria-label={mode === 'employees' ? 'Employee attendance' : 'Payees and payroll'}>
    <header className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> LIVE PEOPLE RECORDS</div>
      <h1>{mode === 'employees' ? 'Employees & attendance' : 'Payees & partial pay'}</h1>
      <p>{mode === 'employees' ? 'Create employee records and record attendance by date.' : 'Create payees, set amounts due for a pay period, and record one or more partial payments.'}</p>
    </div><span className="live-record-pill">DATABASE-BACKED</span></header>
    {error && <div role="alert" className="live-form-message error">{error}</div>}
    {notice && <div role="status" className="live-form-message success">{notice}</div>}

    {mode === 'employees' ? <>
      <form className="live-form-card panel" onSubmit={employeeForm}>
        <h2>Add employee</h2><div className="live-form-grid">
          <label>Name<input name="name" required maxLength={160} /></label>
          <label>Phone<input name="phone" maxLength={40} /></label><label>Email<input name="email" type="email" maxLength={254} /></label>
          <label>Work type<select name="employmentType"><option value="full_time">Full-time</option><option value="part_time">Part-time</option><option value="daily_wage">Daily wage</option></select></label>
          <label>Pay basis<select name="payBasis"><option value="monthly">Monthly</option><option value="hourly">Hourly</option><option value="daily">Daily</option></select></label>
          <label>Base rate (NPR)<input name="baseRateNpr" required min="0.01" inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" /></label>
        </div><button className="primary-action" disabled={busy}>Save employee</button>
      </form>
      <section className="preview-table-panel panel"><h2>Attendance</h2><label>Attendance date<input type="date" value={attendanceDate} onChange={(event) => setAttendanceDate(event.target.value)} /></label>
        <div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Employee</th><th>Work type</th><th>Status</th><th>Hours</th><th>Note</th><th></th></tr></thead><tbody>
          {attendance.map((item) => <AttendanceRow key={`${attendanceDate}-${item.person_id}`} item={item} date={attendanceDate} busy={busy} onSave={(payload) => void save('attendance', payload, 'Attendance saved.')} />)}
          {!attendance.length && <tr><td className="empty-table" colSpan={6}>No employees yet. Add an employee to start recording attendance.</td></tr>}
        </tbody></table></div>
      </section>
    </> : <>
      <form className="live-form-card panel" onSubmit={payeeForm}><h2>Add payee</h2><div className="live-form-grid">
        <label>Name<input name="name" required maxLength={160} /></label><label>Phone<input name="phone" maxLength={40} /></label><label>Email<input name="email" type="email" maxLength={254} /></label>
      </div><button className="primary-action" disabled={busy}>Save payee</button></form>
      <form className="live-form-card panel" onSubmit={obligationForm}><h2>Create pay period obligation</h2><div className="live-form-grid">
        <label>Employee / payee<select name="personId" required defaultValue=""><option value="" disabled>Select record</option>{records.map((person) => <option key={person.id} value={person.id}>{person.name} · {person.record_type}</option>)}</select></label>
        <label>Period start<input type="date" name="periodStart" required /></label><label>Period end<input type="date" name="periodEnd" required /></label>
        <label>Total due (NPR)<input name="amountDueNpr" required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" /></label>
      </div><button className="primary-action" disabled={busy || records.length === 0}>Save pay period</button></form>
      <form className="live-form-card panel" onSubmit={paymentForm}><h2>Record payment (full or partial)</h2><div className="live-form-grid">
        <label>Outstanding pay period<select name="obligationId" required defaultValue=""><option value="" disabled>Select obligation</option>{obligations.filter((item) => Number(item.balance_npr) > 0).map((item) => <option key={item.id} value={item.id}>{item.name} · Due NPR {item.balance_npr}</option>)}</select></label>
        <label>Amount paid (NPR)<input name="amountNpr" required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" /></label>
        <label>Payment date<input name="paymentDate" type="date" required defaultValue={today} /></label><label>Reference<input name="reference" maxLength={120} /></label>
      </div><button className="primary-action" disabled={busy || !obligations.some((item) => Number(item.balance_npr) > 0)}>Record payment</button></form>
      <section className="preview-table-panel panel"><h2>Pay periods & balances</h2><div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Payee</th><th>Period</th><th>Due</th><th>Paid</th><th>Outstanding</th></tr></thead><tbody>
        {obligations.map((item) => <tr key={item.id}><td>{item.name}</td><td>{item.period_start} – {item.period_end}</td><td>NPR {item.amount_due_npr}</td><td>NPR {item.amount_paid_npr}</td><td>NPR {item.balance_npr}</td></tr>)}
        {!obligations.length && <tr><td colSpan={5} className="empty-table">No pay periods have been recorded.</td></tr>}
      </tbody></table></div></section>
      <section className="preview-table-panel panel"><h2>Payment history</h2><div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Payee</th><th>Date</th><th>Amount</th><th>Reference</th></tr></thead><tbody>
        {payments.map((item) => <tr key={item.id}><td>{item.name}</td><td>{item.payment_date}</td><td>NPR {item.amount_npr}</td><td>{item.reference || '—'}</td></tr>)}
        {!payments.length && <tr><td colSpan={4} className="empty-table">No payments have been recorded.</td></tr>}
      </tbody></table></div></section>
    </>}
    {mode === 'payroll' && <section className="preview-table-panel panel"><h2>Saved people</h2><div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Name</th><th>Type</th><th>Phone</th><th>Email</th></tr></thead><tbody>
      {visibleRecords.map((person) => <tr key={person.id}><td>{person.name}</td><td>{person.record_type}</td><td>{person.phone || '—'}</td><td>{person.email || '—'}</td></tr>)}
      {!visibleRecords.length && <tr><td colSpan={4} className="empty-table">No employees or payees have been saved.</td></tr>}
    </tbody></table></div></section>}
  </section>;
}

function AttendanceRow({ item, date, busy, onSave }: {
  item: Attendance;
  date: string;
  busy: boolean;
  onSave: (payload: unknown) => void;
}) {
  const [status, setStatus] = useState(item.status ?? 'present');
  const [hours, setHours] = useState(item.hours_worked ?? '0');
  const [note, setNote] = useState(item.note ?? '');
  return <tr><td>{item.name}</td><td>{item.employment_type?.replace('_', ' ')}</td>
    <td><select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}><option value="present">Present</option><option value="absent">Absent</option><option value="leave">Leave</option></select></td>
    <td><input aria-label={`Hours worked by ${item.name}`} type="number" min="0" max="24" step="0.25" value={hours} onChange={(event) => setHours(event.target.value)} disabled={status !== 'present'} /></td>
    <td><input aria-label={`Attendance note for ${item.name}`} maxLength={240} value={note} onChange={(event) => setNote(event.target.value)} /></td>
    <td><button type="button" className="secondary-action" disabled={busy} onClick={() => onSave({
      personId: item.person_id, date, status, hoursWorked: status === 'present' ? hours : '0', note,
    })}>{item.id ? 'Update' : 'Save'}</button></td>
  </tr>;
}

function authHeaders(token: string): HeadersInit { return { authorization: `Bearer ${token}` }; }
function readError(value: unknown): string {
  if (typeof value === 'object' && value !== null && 'message' in value && typeof value.message === 'string') return value.message;
  if (typeof value === 'object' && value !== null && 'error' in value && typeof value.error === 'string') return value.error;
  return 'The request could not be completed.';
}
