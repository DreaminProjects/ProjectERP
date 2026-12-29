import { useEffect, useMemo, useState } from 'react';
import { addDaysIso, CustomSelect, DateField, formatDateLabel, todayIso } from '../../components/controls';
import { apiFetch, errorMessage, errorMessageFromBody } from '../../lib/api-client';
import { EmptyState, ErrorState, showToast } from '../../components/ui-states';
import { ModalShell } from '../../components/modal';
import { CalendarCheck2, Check, Clock3, Search, Users, UserPlus } from 'lucide-react';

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
  department_name?: string | null;
  designation_name?: string | null;
};
type Employee = { person_id: string; name: string; employment_type: string | null; department_name?: string | null; designation_name?: string | null };
type AttendanceStatus = 'present' | 'absent' | 'leave' | 'half_day';
type Entry = { person_id: string; date: string; status: AttendanceStatus; hours_worked: string; note: string; check_in?: string; check_out?: string; source?: string };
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

export function PeoplePage({ accessToken, mode, onNavigate }: { accessToken: string; mode: Mode; onNavigate?: (page: string) => void }) {
  const [records, setRecords] = useState<Person[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  const [obligations, setObligations] = useState<Obligation[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [supplierDues, setSupplierDues] = useState<SupplierDue[]>([]);
  const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
  const [employeeModalOpen, setEmployeeModalOpen] = useState(false);
  const [cellState, setCellState] = useState<Record<string, 'saving' | 'saved'>>({});
  const today = todayIso();
  const [tab, setTab] = useState<'directory' | 'attendance'>(() => new URLSearchParams(window.location.search).get('tab') === 'attendance' ? 'attendance' : 'directory');
  const [search, setSearch] = useState('');
  const [workFilter, setWorkFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [scope, setScope] = useState<'all' | 'selected'>('all');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [kiosk, setKiosk] = useState<{ token: string; expiresAt: string } | null>(null);
  const [selectedDate, setSelectedDate] = useState(today);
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

  async function post(path: string, body: unknown): Promise<Record<string, unknown>> {
    const response = await apiFetch(path, {
      method: 'POST',
      headers: { ...authHeaders(accessToken), 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const result: unknown = await response.json().catch(() => null);
    if (!response.ok) throw new Error(readError(result));
    return (result && typeof result === 'object' ? result : {}) as Record<string, unknown>;
  }

  async function saveForm(path: string, body: unknown, message: string): Promise<boolean> {
    setBusy(true); setError(''); 
    try {
      await post(path, body);
      showToast('success', message);
      await load();
      return true;
    } catch (saveError) {
      showToast('error', errorMessage(saveError, 'The record could not be saved.'));
      return false;
    } finally { setBusy(false); }
  }

  async function saveAttendance(employee: Employee, date: string, status: AttendanceStatus, hours: string, checkIn = '', checkOut = '', quiet = false): Promise<boolean> {
    const key = cellKey(employee.person_id, date);
    const previous = entries[key];
    const optimistic: Entry = { person_id: employee.person_id, date, status, hours_worked: status === 'present' || status === 'half_day' ? hours : '0', note: previous?.note ?? '', check_in: checkIn, check_out: checkOut };
    setEntries((current) => ({ ...current, [key]: optimistic }));
    setCellState((current) => ({ ...current, [key]: 'saving' }));
    setError('');
    try {
      await post('/api/v1/inventory/people/attendance', {
        personId: employee.person_id, date, status,
        hoursWorked: status === 'present' || status === 'half_day' ? hours : '0', note: previous?.note ?? '',
        checkIn, checkOut,
      });
      setCellState((current) => ({ ...current, [key]: 'saved' }));
      window.setTimeout(() => setCellState((current) => {
        const next = { ...current }; delete next[key]; return next;
      }), 2500);
      return true;
    } catch (saveError) {
      setEntries((current) => {
        const next = { ...current };
        if (previous) next[key] = previous; else delete next[key];
        return next;
      });
      setCellState((current) => { const next = { ...current }; delete next[key]; return next; });
      if (!quiet) showToast('error', errorMessage(saveError, 'Attendance could not be saved.'));
      return false;
    }
  }

  function chooseTab(next: 'directory' | 'attendance') {
    setTab(next);
    window.history.replaceState(null, '', next === 'attendance' ? '/employees?tab=attendance' : '/employees');
  }
  async function bulkMark(status: AttendanceStatus) {
    const targets = visibleEmployees.filter((employee) => scope === 'all' || selectedIds.has(employee.person_id));
    if (!targets.length) { showToast('info', 'Select at least one employee first.'); return; }
    setBulkBusy(true);
    const results = await Promise.all(targets.map((employee) => {
      const entry = entries[cellKey(employee.person_id, selectedDate)];
      const hours = status === 'present' ? (entry?.hours_worked && entry.hours_worked !== '0' ? entry.hours_worked : defaultHoursFor(employee)) : status === 'half_day' ? '4' : '0';
      return saveAttendance(employee, selectedDate, status, hours, entry?.check_in ?? '', entry?.check_out ?? '', true);
    }));
    setBulkBusy(false);
    const saved = results.filter(Boolean).length;
    if (saved === targets.length) showToast('success', `${saved} ${saved === 1 ? 'employee' : 'employees'} marked ${statusLabel(status).toLowerCase()}.`);
    else showToast('error', `${saved} of ${targets.length} attendance records saved. Try the rest again.`);
  }
  async function generateKiosk() {
    try {
      const result = await post('/api/v1/inventory/hr/kiosk-token', {});
      setKiosk({ token: String(result.token ?? ''), expiresAt: String(result.expiresAt ?? '') });
      showToast('success', 'Kiosk code generated for 60 seconds.');
    } catch (cause) { showToast('error', errorMessage(cause, 'Kiosk code could not be generated.')); }
  }

  const employeeRecords = records.filter((record) => record.record_type === 'employee');
  const recordById = new Map(employeeRecords.map((record) => [record.id, record]));
  const matchesSearch = (name: string, extra = '') => `${name} ${extra}`.toLowerCase().includes(search.trim().toLowerCase());
  const visibleRecords = employeeRecords.filter((record) =>
    matchesSearch(record.name, `${record.phone} ${record.email} ${record.designation_name ?? ''} ${record.department_name ?? ''}`)
    && (workFilter === 'all' || record.employment_type === workFilter)
    && (statusFilter === 'all' || (entries[cellKey(record.id, selectedDate)]?.status ?? 'not_marked') === statusFilter));
  const visibleEmployees = employees.filter((employee) => {
    const record = recordById.get(employee.person_id);
    return matchesSearch(employee.name, `${record?.phone ?? ''} ${employee.designation_name ?? ''} ${employee.department_name ?? ''}`)
      && (workFilter === 'all' || employee.employment_type === workFilter)
      && (statusFilter === 'all' || (entries[cellKey(employee.person_id, selectedDate)]?.status ?? 'not_marked') === statusFilter)
      && (scope === 'all' || selectedIds.has(employee.person_id));
  });
  const attendanceCounts = {
    present: employees.filter((e) => entries[cellKey(e.person_id, selectedDate)]?.status === 'present').length,
    absent: employees.filter((e) => entries[cellKey(e.person_id, selectedDate)]?.status === 'absent').length,
    leave: employees.filter((e) => entries[cellKey(e.person_id, selectedDate)]?.status === 'leave').length,
    half_day: employees.filter((e) => entries[cellKey(e.person_id, selectedDate)]?.status === 'half_day').length,
  };
  const allVisibleSelected = visibleEmployees.length > 0 && visibleEmployees.every((e) => selectedIds.has(e.person_id));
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

  return <section className="live-inventory-page employees-page" aria-label={mode === 'employees' ? 'Employees and attendance' : 'Payments due'}>
    <header className="page-title-row"><div>
      <h1>{mode === 'employees' ? 'Employees' : 'Payments due'}</h1>
      <p>{mode === 'employees'
        ? 'Directory and attendance in one place — tick Present and it saves automatically.'
        : 'Salary and supplier dues in one place.'}</p>
    </div>{mode === 'employees' && <button type="button" className="primary-action" onClick={() => setEmployeeModalOpen(true)}><UserPlus size={17} /> Add employee</button>}</header>
    {error && <ErrorState title="This needs attention" description={error} onRetry={() => void load()} />}

    {mode === 'employees' ? <>
      {employeeModalOpen && <ModalShell title="Add employee" size="md" busy={busy} closeLabel="Close add employee"
        subtitle="Employee record for attendance, payroll and payments."
        onClose={() => setEmployeeModalOpen(false)} onSubmit={employeeForm}
        footer={<><button type="button" className="secondary-action" disabled={busy} onClick={() => setEmployeeModalOpen(false)}>Cancel</button>
          <button className="primary-action" disabled={busy}>{busy ? 'Saving…' : 'Save employee'}</button></>}>
        <div className="live-form-grid">
          <label>Name<input placeholder="e.g. Ram Sharma" name="name" required maxLength={160} /></label>
          <label>Phone<input placeholder="e.g. 98XXXXXXXX" name="phone" maxLength={40} /></label><label>Email<input placeholder="e.g. ram@example.com" name="email" type="email" maxLength={254} /></label>
          <label>Work type<CustomSelect name="employmentType"><option value="full_time">Full-time</option><option value="part_time">Part-time</option><option value="daily_wage">Daily wage</option></CustomSelect></label>
          <label>Pay basis<CustomSelect name="payBasis"><option value="monthly">Monthly</option><option value="hourly">Hourly</option><option value="daily">Daily</option></CustomSelect></label>
          <label>Base rate (NPR)<input placeholder="e.g. 30000" name="baseRateNpr" required min="0.01" inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" /></label>
        </div>
      </ModalShell>}
      <nav className="employees-tabs" aria-label="Employees sections">
        <button type="button" aria-pressed={tab === 'directory'} className={tab === 'directory' ? 'active' : ''} onClick={() => chooseTab('directory')}><Users size={18} /> Directory</button>
        <button type="button" aria-pressed={tab === 'attendance'} className={tab === 'attendance' ? 'active' : ''} onClick={() => chooseTab('attendance')}><CalendarCheck2 size={18} /> Attendance</button>
      </nav>
      <div className="employees-summary" aria-label="Employee attendance summary">
        <div><small>Total employees</small><strong>{employeeRecords.length}</strong></div>
        <div className="present"><small>Present</small><strong>{attendanceCounts.present}</strong></div>
        <div className="absent"><small>Absent</small><strong>{attendanceCounts.absent}</strong></div>
        <div className="leave"><small>On leave</small><strong>{attendanceCounts.leave}</strong></div>
        <div className="half"><small>Half day</small><strong>{attendanceCounts.half_day}</strong></div>
      </div>
      <div className="employees-toolbar">
        <label className="employees-search"><Search size={17} /><input aria-label="Search employees" placeholder="Search name, phone, designation…" value={search} onChange={(e) => setSearch(e.target.value)} /></label>
        <label>Work type<CustomSelect aria-label="Filter by work type" value={workFilter} onChange={(e) => setWorkFilter(e.target.value)}><option value="all">All work types</option><option value="full_time">Full-time</option><option value="part_time">Part-time</option><option value="daily_wage">Daily wage</option></CustomSelect></label>
        <label>Status<CustomSelect aria-label="Filter by attendance status" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}><option value="all">All statuses</option><option value="present">Present</option><option value="absent">Absent</option><option value="leave">Leave</option><option value="half_day">Half day</option><option value="not_marked">Not marked</option></CustomSelect></label>
      </div>

      {tab === 'directory' ? (
      <section className="panel employees-directory" aria-label="Employees list">
        <div className="employees-section-head"><div><h2>Employee directory</h2><p>{visibleRecords.length} of {employeeRecords.length} employees · attendance for {formatDateLabel(selectedDate)}</p></div>
          <button type="button" className="primary-action" onClick={() => chooseTab('attendance')}><CalendarCheck2 size={17} /> Mark attendance</button></div>
        <div className="employee-card-grid">
          {visibleRecords.map((person) => { const entry = entries[cellKey(person.id, selectedDate)]; return (
            <article className="employee-card" key={person.id}>
              <span className="employee-avatar" aria-hidden="true">{initials(person.name)}</span>
              <div className="employee-card-main"><strong>{person.name}</strong>
                <small>{person.designation_name || (person.employment_type ?? 'Employee').replace('_', ' ')}{person.department_name ? ` · ${person.department_name}` : ''}</small>
                <small>{person.phone || person.email || 'No contact saved'}</small></div>
              <span className={`attendance-status-pill ${entry?.status ?? 'not_marked'}`}>{entry ? statusLabel(entry.status) : 'Not marked'}</span>
              <div className="employee-card-meta"><span>{person.pay_basis} pay</span><strong>{formatNpr(Number(person.base_rate_npr || 0))}</strong></div>
            </article>); })}
          {!visibleRecords.length && <EmptyState title={employeeRecords.length ? 'No employees match' : 'No employees yet'} description={employeeRecords.length ? 'Try another search or filter.' : 'Add your first employee.'} action={<button type="button" className="primary-action" onClick={() => setEmployeeModalOpen(true)}>Add employee</button>} />}
        </div>
      </section>) : (<>
      <section className="panel attendance-panel" aria-label="Attendance">
        <div className="employees-section-head"><div><h2>Attendance</h2><p>Select employees, tick Present, or use bulk actions. Every change saves automatically.</p></div>
          <label className="attendance-date">Date<DateField aria-label="Attendance date" value={selectedDate} onChange={(e) => { const next = e.target.value || today; setSelectedDate(next); setWindowEnd(next); }} /></label></div>
        <div className="attendance-controls">
          <label>Employees<CustomSelect aria-label="Attendance employee scope" value={scope} onChange={(e) => setScope(e.target.value as 'all' | 'selected')}>
            <option value="all">All employees</option><option value="selected">Selected employees</option></CustomSelect></label>
          <label className="attendance-select-all"><input type="checkbox" aria-label="Select all employees" checked={allVisibleSelected}
            onChange={(e) => setSelectedIds(e.target.checked ? new Set(visibleEmployees.map((employee) => employee.person_id)) : new Set())} />
            <span>Select all ({selectedIds.size} selected)</span></label>
          <div className="attendance-bulk" aria-label="Bulk attendance actions">
            <button type="button" disabled={bulkBusy} onClick={() => void bulkMark('present')}><Check size={16} /> Mark present</button>
            <button type="button" disabled={bulkBusy} onClick={() => void bulkMark('absent')}>Mark absent</button>
            <button type="button" disabled={bulkBusy} onClick={() => void bulkMark('leave')}>Mark leave</button>
            <button type="button" disabled={bulkBusy} onClick={() => void bulkMark('half_day')}>Mark half day</button>
          </div>
        </div>
        <div className="attendance-row-list">
          {visibleEmployees.map((employee) => {
            const key = cellKey(employee.person_id, selectedDate);
            const entry = entries[key];
            const status = entry?.status;
            const hours = entry?.hours_worked && entry.hours_worked !== '0' ? entry.hours_worked : status === 'half_day' ? '4' : defaultHoursFor(employee);
            return <article className={`attendance-row ${status ?? 'not_marked'}`} key={employee.person_id}>
              <label className="attendance-row-select"><input type="checkbox" aria-label={`Select ${employee.name}`} checked={selectedIds.has(employee.person_id)}
                onChange={(e) => setSelectedIds((current) => { const next = new Set(current); if (e.target.checked) next.add(employee.person_id); else next.delete(employee.person_id); return next; })} /></label>
              <span className="employee-avatar" aria-hidden="true">{initials(employee.name)}</span>
              <div className="attendance-person"><strong>{employee.name}</strong>
                <small>{employee.designation_name || (employee.employment_type ?? 'Employee').replace('_', ' ')}{employee.department_name ? ` · ${employee.department_name}` : ''}</small>
                <span className={`attendance-status-pill ${status ?? 'not_marked'}`}>{status ? statusLabel(status) : 'Not marked'}</span></div>
              <label className="attendance-present-check"><input type="checkbox" aria-label={`${employee.name} present on ${formatDateLabel(selectedDate)}`} checked={status === 'present'}
                onChange={(e) => void saveAttendance(employee, selectedDate, e.target.checked ? 'present' : 'absent', hours, entry?.check_in ?? '', entry?.check_out ?? '')} /><span>Present</span></label>
              <div className="attendance-status-controls" role="group" aria-label={`Attendance status for ${employee.name}`}>
                {(['present', 'absent', 'leave', 'half_day'] as AttendanceStatus[]).map((option) => (
                  <button key={option} type="button" aria-pressed={status === option} className={status === option ? 'active' : ''}
                    onClick={() => void saveAttendance(employee, selectedDate, option, option === 'present' ? hours : option === 'half_day' ? '4' : '0', entry?.check_in ?? '', entry?.check_out ?? '')}>{statusLabel(option)}</button>))}
              </div>
              <div className="attendance-time-fields">
                <label>Hours<input aria-label={`Hours for ${employee.name} on ${formatDateLabel(selectedDate)}`} type="number" min="0" max="24" step="0.25"
                  key={`${key}-${entry?.hours_worked ?? ''}`} defaultValue={status === 'present' || status === 'half_day' ? hours : ''}
                  placeholder="e.g. 8" disabled={status !== 'present' && status !== 'half_day'}
                  onBlur={(e) => { if (status && e.target.value && e.target.value !== entry?.hours_worked) void saveAttendance(employee, selectedDate, status, e.target.value, entry?.check_in ?? '', entry?.check_out ?? ''); }} /></label>
                <label>Check in<input aria-label={`Check in for ${employee.name}`} placeholder="09:00" maxLength={5} key={`${key}-in-${entry?.check_in ?? ''}`} defaultValue={entry?.check_in ?? ''}
                  onBlur={(e) => { if (status && e.target.value !== (entry?.check_in ?? '')) void saveAttendance(employee, selectedDate, status, hours, e.target.value, entry?.check_out ?? ''); }} /></label>
                <label>Check out<input aria-label={`Check out for ${employee.name}`} placeholder="17:00" maxLength={5} key={`${key}-out-${entry?.check_out ?? ''}`} defaultValue={entry?.check_out ?? ''}
                  onBlur={(e) => { if (status && e.target.value !== (entry?.check_out ?? '')) void saveAttendance(employee, selectedDate, status, hours, entry?.check_in ?? '', e.target.value); }} /></label>
              </div>
              <span className="attendance-save-state">{cellState[key] === 'saving' ? 'Saving…' : cellState[key] === 'saved' ? 'Saved ✓' : ''}</span>
            </article>;
          })}
          {!visibleEmployees.length && <EmptyState title={employees.length ? 'No employees to show' : 'No employees yet'} description={scope === 'selected' ? 'Select employees in All employees view first.' : 'Add an employee to start recording attendance.'} action={<button type="button" className="primary-action" onClick={() => setEmployeeModalOpen(true)}>Add employee</button>} />}
        </div>
      </section>
      <div className="attendance-secondary-grid">
        <section className="panel attendance-history" aria-label="Attendance history">
          <div className="employees-section-head"><div><h2>Attendance history</h2><p>{formatDateLabel(days[0])} to {formatDateLabel(windowEnd)} · previous days stay editable from the date picker.</p></div>
            <label>Show 5 days ending<DateField aria-label="Attendance window end" value={windowEnd} onChange={(e) => setWindowEnd(e.target.value || today)} /></label></div>
          <div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Employee</th><th>Date</th><th>Status</th><th>Hours</th><th>In–Out</th><th>Source</th></tr></thead><tbody>
            {Object.values(entries).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50).map((entry) => (
              <tr key={cellKey(entry.person_id, entry.date)}><td><strong>{employees.find((e) => e.person_id === entry.person_id)?.name ?? 'Employee'}</strong></td>
              <td>{formatDateLabel(entry.date)}</td><td><span className={`attendance-status-pill ${entry.status}`}>{statusLabel(entry.status)}</span></td>
              <td>{entry.hours_worked}</td><td>{entry.check_in || '—'}–{entry.check_out || '—'}</td><td>{entry.source || 'manual'}</td></tr>))}
            {!Object.keys(entries).length && <tr><td colSpan={6}><EmptyState title="No attendance history yet" description="Marked attendance will appear here." /></td></tr>}
          </tbody></table></div>
        </section>
        <aside className="panel attendance-kiosk" aria-label="QR kiosk and leave">
          <h2><Clock3 size={19} /> QR kiosk</h2>
          <p>Generate a 60-second rotating code for employee check-in.</p>
          <button type="button" className="primary-action" onClick={() => void generateKiosk()}>Generate kiosk code</button>
          {kiosk && <div className="kiosk-box" role="status"><strong>{kiosk.token}</strong><small>Expires {new Date(kiosk.expiresAt).toLocaleTimeString()}</small></div>}
          <hr />
          <h2>Leave</h2><p>Approved leave automatically appears as Leave in attendance.</p>
          <button type="button" className="secondary-action" onClick={() => onNavigate ? onNavigate('leave') : window.location.assign('/leave')}>Open Leave Management</button>
        </aside>
      </div>
      </>)}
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

function statusLabel(status: AttendanceStatus): string {
  return status === 'half_day' ? 'Half day' : status.charAt(0).toUpperCase() + status.slice(1);
}
function initials(name: string): string {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]?.toUpperCase()).join('') || 'E';
}
function defaultHoursFor(employee: Employee): string {
  return employee.employment_type === 'full_time' ? fullTimeDefaultHours() : '8';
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
