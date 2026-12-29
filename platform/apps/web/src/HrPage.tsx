import { useEffect, useMemo, useState } from 'react';
import { CustomSelect, DateField, todayIso } from './controls';
import { apiFetch, errorMessage, errorMessageFromBody } from './api-client';
import { EmptyState, ErrorState } from './ui-states';
import { showToast } from './ui-states';

export type HrSection =
  | 'crm' | 'designations' | 'attendance' | 'leave' | 'holidays' | 'shifts'
  | 'hr-payroll' | 'salary' | 'reimbursements' | 'messages' | 'whatsapp'
  | 'sms' | 'announcements' | 'reports' | 'hr-settings';

type Row = Record<string, any>;
type Data = Record<string, any>;

const TITLES: Record<HrSection, [string, string]> = {
  crm: ['CRM Pipeline', 'Lead pipeline is coming soon — customers and sales stay live today.'],
  designations: ['Designations & Departments', 'Structure teams and roles.'],
  attendance: ['Attendance', 'Manual entry and rotating QR kiosk check-in.'],
  leave: ['Leave Management', 'Policies, requests, approvals and balances.'],
  holidays: ['Holidays', 'Holiday calendar with Bikram Sambat labels.'],
  shifts: ['Shift & Schedule', 'Shift templates and weekly roster.'],
  'hr-payroll': ['Payroll', 'Runs, payslips and advances ledger in NPR.'],
  salary: ['Salary Structure', 'Configurable NPR components. Verify statutory rules before filing.'],
  reimbursements: ['Reimbursements', 'Employee claims, approval and payment.'],
  messages: ['Messages', 'Internal team messages.'],
  whatsapp: ['WhatsApp', 'Templates, outbox and share-link fallback.'],
  sms: ['SMS', 'Templates and outbox. Provider must be configured to send.'],
  announcements: ['Announcements', 'Company announcements for the team.'],
  reports: ['Reports & Analytics', 'Real HR and payroll totals from saved records.'],
  'hr-settings': ['Business / HR Settings', 'Profile, weekend, attendance and payroll settings.'],
};

export function HrPage({ accessToken, section }: { accessToken: string; section: HrSection }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [kiosk, setKiosk] = useState<{ token: string; expiresAt: string } | null>(null);
  const [shareUrl, setShareUrl] = useState('');
  const today = todayIso();

  async function load() {
    setError('');
    try {
      const r = await apiFetch('/api/v1/inventory/hr/overview', { headers: auth(accessToken) });
      const body = await r.json().catch(() => null);
      if (!r.ok) throw new Error(errorMessageFromBody(body, 'HR records could not be loaded.'));
      setData(body as Data);
    } catch (e) { setError(errorMessage(e, 'HR records could not be loaded.')); }
  }
  useEffect(() => { void load(); }, [accessToken]);

  async function post(path: string, body: unknown, message: string) {
    setBusy(true); setError('');
    try {
      const r = await apiFetch(path, { method: 'POST', headers: { ...auth(accessToken), 'content-type': 'application/json' }, body: JSON.stringify(body) });
      const result: any = await r.json().catch(() => null);
      if (!r.ok) throw new Error(errorMessageFromBody(result, 'The record could not be saved.'));
      showToast('success', message);
      if (result?.shareUrl) setShareUrl(result.shareUrl);
      if (result?.token) setKiosk(result);
      await load();
      return result;
    } catch (e) {
      const msg = errorMessage(e, 'The record could not be saved.');
      setError(msg); showToast('error', msg);
      return null;
    } finally { setBusy(false); }
  }
  const submit = (path: string, message: string) => async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form).entries());
    const result = await post(path, values, message);
    if (result) form.reset();
  };
  const action = (resource: string, id: string, act: string) =>
    void post(`/api/v1/inventory/hr/${resource}/${id}/action`, { action: act }, `Record ${act}.`);

  const employees: Row[] = data?.employees ?? [];
  const employeeOptions = employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>);
  const [title, subtitle] = TITLES[section];

  if (section === 'crm') return <section className="live-inventory-page"><header className="page-title-row"><div><h1>{title}</h1><p>{subtitle}</p></div></header>
    <div className="panel live-form-card"><h2>Coming soon</h2><p>Leads, follow-ups and pipeline stages are not active yet, so no fake pipeline is shown. Use Customers for real customer records and Sales for quotes/orders today.</p></div></section>;

  return <section className="live-inventory-page" aria-label={title}>
    <header className="page-title-row"><div><h1>{title}</h1><p>{subtitle}</p></div></header>
    {error && <ErrorState title="This needs attention" description={error} onRetry={() => void load()} />}
    {!data && !error && <p role="status">Loading HR records…</p>}
    {data && <>
      {section === 'designations' && <>
        <div className="hr-grid-2">
          <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/departments', 'Department saved.')}>
            <h2>Add department</h2><div className="live-form-grid">
              <label>Name<input name="name" required placeholder="e.g. Sales" maxLength={120} /></label>
              <label>Description<input name="description" placeholder="e.g. Showroom team" maxLength={500} /></label>
            </div><button className="primary-action" disabled={busy}>Save department</button>
          </form>
          <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/designations', 'Designation saved.')}>
            <h2>Add designation</h2><div className="live-form-grid">
              <label>Name<input name="name" required placeholder="e.g. Sales Staff" maxLength={120} /></label>
              <label>Department<CustomSelect name="departmentId" defaultValue=""><option value="">No department</option>{(data.departments as Row[]).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</CustomSelect></label>
              <label>Level<input name="level" placeholder="e.g. Junior" maxLength={60} /></label>
              <label>Description<input name="description" placeholder="e.g. Helps customers in showroom" maxLength={500} /></label>
              <label>Salary min (NPR)<input name="salaryMinNpr" inputMode="decimal" placeholder="e.g. 20000" /></label>
              <label>Salary max (NPR)<input name="salaryMaxNpr" inputMode="decimal" placeholder="e.g. 35000" /></label>
            </div><button className="primary-action" disabled={busy}>Save designation</button>
          </form>
        </div>
        <Table title="Departments" heads={['Name', 'Description']} rows={(data.departments as Row[]).map((d) => [d.name, d.description || '—'])} empty="No departments yet." />
        <Table title="Designations" heads={['Name', 'Department', 'Level', 'Salary range (NPR)']} rows={(data.designations as Row[]).map((d) => [d.name, d.department_name || '—', d.level || '—', `${npr(d.salary_min_npr)} – ${npr(d.salary_max_npr)}`])} empty="No designations yet." />
        <EmployeeProfiles data={data} busy={busy} post={post} />
      </>}

      {section === 'attendance' && <>
        <div className="hr-grid-2">
          <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/attendance-manual', 'Attendance saved.')}>
            <h2>Log manual attendance</h2><div className="live-form-grid">
              <label>Employee<CustomSelect name="personId" required defaultValue=""><option value="" disabled>Select employee</option>{employeeOptions}</CustomSelect></label>
              <label>Date<DateField name="date" required defaultValue={today} /></label>
              <label>Status<CustomSelect name="status"><option value="present">Present</option><option value="absent">Absent</option><option value="leave">Leave</option></CustomSelect></label>
              <label>Hours<input name="hoursWorked" inputMode="decimal" placeholder="e.g. 8" defaultValue="8" /></label>
              <label>Check in<input name="checkIn" placeholder="09:00" maxLength={5} /></label>
              <label>Check out<input name="checkOut" placeholder="17:00" maxLength={5} /></label>
              <label>Note<input name="note" placeholder="e.g. Late due to traffic" maxLength={300} /></label>
            </div><button className="primary-action" disabled={busy || !employees.length}>Save attendance</button>
          </form>
          <div className="panel live-form-card"><h2>QR kiosk</h2>
            <p>Generate a 60-second rotating code. Employee selects their name and enters/scans the code to check in.</p>
            <button type="button" className="primary-action" disabled={busy} onClick={() => void post('/api/v1/inventory/hr/kiosk-token', {}, 'Kiosk code generated.')}>Generate kiosk code</button>
            {kiosk && <div className="kiosk-box" role="status"><strong>{kiosk.token}</strong><small>Expires {new Date(kiosk.expiresAt).toLocaleTimeString()}</small></div>}
            <form onSubmit={submit('/api/v1/inventory/hr/kiosk-checkin', 'Checked in.')}><div className="live-form-grid">
              <label>Employee<CustomSelect name="personId" required defaultValue=""><option value="" disabled>Select employee</option>{employeeOptions}</CustomSelect></label>
              <label>Kiosk code<input name="token" required placeholder="Paste scanned code" /></label>
            </div><button className="secondary-action" disabled={busy}>Check in</button></form>
          </div>
        </div>
        <Table title="Recent attendance" heads={['Employee', 'Date', 'Status', 'Hours', 'In–Out', 'Source']} rows={(data.attendance as Row[]).slice(0, 100).map((a) => [a.name, day(a.attendance_date), a.status, a.hours_worked, `${a.check_in || '—'}–${a.check_out || '—'}`, a.source || 'manual'])} empty="No attendance records yet." />
      </>}

      {section === 'leave' && <>
        <div className="hr-grid-2">
          <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/leave-policies', 'Leave policy saved.')}>
            <h2>Add leave policy</h2><div className="live-form-grid">
              <label>Name<input name="name" required placeholder="e.g. Casual Leave" /></label>
              <label>Days / year<input name="daysPerYear" required inputMode="decimal" placeholder="e.g. 12" /></label>
              <label>Accrual<CustomSelect name="accrual"><option value="yearly">Yearly</option><option value="monthly">Monthly</option></CustomSelect></label>
              <label>Carry forward<CustomSelect name="carryForward"><option value="false">No</option><option value="true">Yes</option></CustomSelect></label>
            </div><button className="primary-action" disabled={busy}>Save policy</button>
          </form>
          <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/leave-requests', 'Leave request saved.')}>
            <h2>Apply for leave</h2><div className="live-form-grid">
              <label>Employee<CustomSelect name="personId" required defaultValue=""><option value="" disabled>Select employee</option>{employeeOptions}</CustomSelect></label>
              <label>Policy<CustomSelect name="policyId" defaultValue=""><option value="">No policy</option>{(data.leavePolicies as Row[]).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</CustomSelect></label>
              <label>Leave type<input name="leaveType" required placeholder="e.g. Casual Leave" /></label>
              <label>Start<DateField name="startDate" required /></label><label>End<DateField name="endDate" required /></label>
              <label>Reason<input name="reason" placeholder="e.g. Family work" maxLength={500} /></label>
            </div><button className="primary-action" disabled={busy || !employees.length}>Submit request</button>
          </form>
        </div>
        <Table title="Leave requests" heads={['Employee', 'Type', 'Dates', 'Days', 'Status', 'Action']} rows={(data.leaveRequests as Row[]).map((r) => [r.name, r.leave_type, `${day(r.start_date)} – ${day(r.end_date)}`, r.days, r.status,
          r.status === 'pending' ? <span className="hr-actions"><button type="button" onClick={() => action('leave-requests', r.id, 'approved')}>Approve</button><button type="button" onClick={() => action('leave-requests', r.id, 'rejected')}>Reject</button></span> : '—'])} empty="No leave requests yet." />
        <Table title="Leave balances" heads={['Employee', 'Policy', 'Entitled', 'Used', 'Balance']} rows={(data.leaveBalances as Row[]).flatMap((b) => (b.policies as Row[]).map((p) => [b.name, p.policy, p.entitled, p.used, p.balance]))} empty="Add a leave policy to see balances." />
      </>}

      {section === 'holidays' && <Holidays data={data} busy={busy} submit={submit} post={post} />}

      {section === 'shifts' && <>
        <div className="hr-grid-2">
          <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/shift-templates', 'Shift template saved.')}>
            <h2>Add shift template</h2><div className="live-form-grid">
              <label>Name<input name="name" required placeholder="e.g. Morning" /></label>
              <label>Start<input name="startTime" required placeholder="09:00" maxLength={5} /></label>
              <label>End<input name="endTime" required placeholder="17:00" maxLength={5} /></label>
              <label>Break minutes<input name="breakMinutes" inputMode="numeric" placeholder="e.g. 60" /></label>
            </div><button className="primary-action" disabled={busy}>Save shift</button>
          </form>
          <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/shifts', 'Shift assigned.')}>
            <h2>Assign shift</h2><div className="live-form-grid">
              <label>Employee<CustomSelect name="personId" required defaultValue=""><option value="" disabled>Select employee</option>{employeeOptions}</CustomSelect></label>
              <label>Shift<CustomSelect name="shiftId" required defaultValue=""><option value="" disabled>Select shift</option>{(data.shiftTemplates as Row[]).map((s) => <option key={s.id} value={s.id}>{s.name} {s.start_time}–{s.end_time}</option>)}</CustomSelect></label>
              <label>Date<DateField name="workDate" required defaultValue={today} /></label>
              <label>Publish<CustomSelect name="published"><option value="false">Draft</option><option value="true">Published</option></CustomSelect></label>
              <label>Note<input name="note" placeholder="e.g. Showroom duty" /></label>
            </div><button className="primary-action" disabled={busy || !employees.length}>Assign shift</button>
          </form>
        </div>
        <Table title="Roster" heads={['Employee', 'Date', 'Shift', 'Time', 'Status', 'Action']} rows={(data.shifts as Row[]).map((s) => [s.name, day(s.work_date), s.shift_name, `${s.start_time}–${s.end_time}`, s.published ? 'Published' : 'Draft',
          !s.published ? <button type="button" onClick={() => action('shifts', s.id, 'published')}>Publish</button> : '—'])} empty="No shifts assigned yet." />
      </>}

      {section === 'salary' && <>
        <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/salary-structures', 'Salary structure saved.')}>
          <h2>Salary structure (NPR)</h2><p>Tax, SSF, PF and CIT are configurable amounts only — this does not claim statutory compliance. Verify current Nepal rules before filing.</p>
          <div className="live-form-grid">
            <label>Employee<CustomSelect name="personId" required defaultValue=""><option value="" disabled>Select employee</option>{employeeOptions}</CustomSelect></label>
            {['basic', 'hra', 'transport', 'otherAllowance', 'tax', 'ssf', 'pf', 'cit', 'otherDeduction'].map((k) =>
              <label key={k}>{label(k)} (NPR)<input name={`${k}Npr`} inputMode="decimal" placeholder="e.g. 0" defaultValue="0" /></label>)}
            <label>Effective from<DateField name="effectiveFrom" defaultValue={today} /></label>
          </div><button className="primary-action" disabled={busy || !employees.length}>Save structure</button>
        </form>
        <Table title="Structures" heads={['Employee', 'Basic', 'Allowances', 'Deductions', 'Net']} rows={(data.salaryStructures as Row[]).map((s) => {
          const allow = num(s.hra_npr) + num(s.transport_npr) + num(s.other_allowance_npr);
          const ded = num(s.tax_npr) + num(s.ssf_npr) + num(s.pf_npr) + num(s.cit_npr) + num(s.other_deduction_npr);
          return [s.name, npr(s.basic_npr), npr(allow), npr(ded), npr(num(s.basic_npr) + allow - ded)];
        })} empty="No salary structures yet." />
      </>}

      {section === 'hr-payroll' && <>
        <div className="hr-grid-2">
          <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/payroll-run', 'Payroll run created. Salary dues are in Payments due.')}>
            <h2>Run payroll</h2><div className="live-form-grid">
              <label>Period start<DateField name="periodStart" required /></label>
              <label>Period end<DateField name="periodEnd" required /></label>
            </div><button className="primary-action" disabled={busy}>Run payroll</button>
          </form>
          <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/advances', 'Advance / credit saved.')}>
            <h2>Advance / credit ledger</h2><div className="live-form-grid">
              <label>Employee<CustomSelect name="personId" required defaultValue=""><option value="" disabled>Select employee</option>{employeeOptions}</CustomSelect></label>
              <label>Kind<CustomSelect name="kind"><option value="advance">Advance</option><option value="credit">Credit</option><option value="recovery">Recovery</option></CustomSelect></label>
              <label>Amount (NPR)<input name="amountNpr" required inputMode="decimal" placeholder="e.g. 5000" /></label>
              <label>Monthly deduction (NPR)<input name="monthlyDeductionNpr" inputMode="decimal" placeholder="e.g. 1000" /></label>
              <label>Date<DateField name="entryDate" defaultValue={today} /></label>
              <label>Reference<input name="reference" placeholder="e.g. Festival advance" /></label>
            </div><button className="primary-action" disabled={busy || !employees.length}>Save entry</button>
          </form>
        </div>
        <Table title="Payroll runs" heads={['Period', 'Gross', 'Deductions', 'Net', 'Status', 'Action']} rows={(data.payrollRuns as Row[]).map((r) => [`${day(r.period_start)} – ${day(r.period_end)}`, npr(r.gross_npr), npr(r.deductions_npr), npr(r.net_npr), r.status,
          r.status !== 'paid' ? <button type="button" onClick={() => action('payroll-runs', r.id, r.status === 'draft' ? 'approved' : 'paid')}>{r.status === 'draft' ? 'Approve' : 'Mark paid'}</button> : '—'])} empty="No payroll runs yet." />
        <Table title="Payslips" heads={['Employee', 'Gross', 'Deductions', 'Advance deducted', 'Net']} rows={(data.payslips as Row[]).map((s) => [s.name, npr(s.gross_npr), npr(s.deductions_npr), npr(s.advance_deduction_npr), npr(s.net_npr)])} empty="Payslips appear after a payroll run." />
        <Table title="Advances & credits" heads={['Employee', 'Kind', 'Amount', 'Recovered', 'Status']} rows={(data.advances as Row[]).map((a) => [a.name, a.kind, npr(a.amount_npr), npr(a.recovered_npr), a.status])} empty="No advances recorded." />
      </>}

      {section === 'reimbursements' && <>
        <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/reimbursements', 'Reimbursement claim saved.')}>
          <h2>New claim</h2><div className="live-form-grid">
            <label>Employee<CustomSelect name="personId" required defaultValue=""><option value="" disabled>Select employee</option>{employeeOptions}</CustomSelect></label>
            <label>Category<input name="category" required placeholder="e.g. Travel" /></label>
            <label>Amount (NPR)<input name="amountNpr" required inputMode="decimal" placeholder="e.g. 1500" /></label>
            <label>Date<DateField name="claimDate" defaultValue={today} /></label>
            <label>Description<input name="description" placeholder="e.g. Delivery travel" /></label>
            <label>Receipt reference<input name="receiptReference" placeholder="e.g. BILL-1024" /></label>
          </div><button className="primary-action" disabled={busy || !employees.length}>Save claim</button>
        </form>
        <Table title="Claims" heads={['Employee', 'Category', 'Amount', 'Date', 'Status', 'Action']} rows={(data.reimbursements as Row[]).map((r) => [r.name, r.category, npr(r.amount_npr), day(r.claim_date), r.status,
          r.status === 'pending' ? <span className="hr-actions"><button type="button" onClick={() => action('reimbursements', r.id, 'approved')}>Approve</button><button type="button" onClick={() => action('reimbursements', r.id, 'rejected')}>Reject</button></span>
          : r.status === 'approved' ? <button type="button" onClick={() => action('reimbursements', r.id, 'paid')}>Mark paid</button> : '—'])} empty="No reimbursement claims yet." />
      </>}

      {(section === 'messages' || section === 'announcements') && <>
        <form className="panel live-form-card" onSubmit={submit(`/api/v1/inventory/hr/${section}`, section === 'messages' ? 'Message saved.' : 'Announcement published.')}>
          <h2>{section === 'messages' ? 'New message' : 'New announcement'}</h2><div className="live-form-grid">
            <label>Subject<input name="subject" required placeholder="e.g. Stock count Saturday" /></label>
            <label>Audience<input name="audience" placeholder="e.g. all" defaultValue="all" /></label>
            {section === 'announcements' && <label>Pinned<CustomSelect name="pinned"><option value="false">No</option><option value="true">Yes</option></CustomSelect></label>}
            <label>Message<textarea name="body" required placeholder="Write the message…" maxLength={2000} /></label>
          </div><button className="primary-action" disabled={busy}>Save</button>
        </form>
        <Table title={section === 'messages' ? 'Messages' : 'Announcements'} heads={['Subject', 'Message', 'Audience', 'Date']} rows={((section === 'messages' ? data.messages : data.announcements) as Row[]).map((m) => [m.subject, m.body, m.audience, day(m.created_at)])} empty="Nothing here yet." />
      </>}

      {(section === 'whatsapp' || section === 'sms') && <>
        <div className="panel live-form-card"><h2>Provider status: not configured</h2>
          <p>{section === 'whatsapp' ? 'Messages are saved to the outbox. Use the WhatsApp share link to send from your own WhatsApp until a provider is configured.' : 'Messages are saved to the outbox only. No SMS is sent until an SMS provider is configured.'}</p>
          {shareUrl && <a className="primary-action" href={shareUrl} target="_blank" rel="noreferrer">Open WhatsApp share link</a>}
        </div>
        <div className="hr-grid-2">
          <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/templates', 'Template saved.')}>
            <h2>Add template</h2><input type="hidden" name="channel" value={section} /><div className="live-form-grid">
              <label>Name<input name="name" required placeholder="e.g. Payment reminder" /></label>
              <label>Message<textarea name="body" required placeholder="Namaste, your payment is due…" maxLength={1000} /></label>
            </div><button className="primary-action" disabled={busy}>Save template</button>
          </form>
          <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/outbox', 'Saved to outbox (provider not configured).')}>
            <h2>Queue message</h2><input type="hidden" name="channel" value={section} /><div className="live-form-grid">
              <label>Recipient name<input name="recipientName" placeholder="e.g. Ram Sharma" /></label>
              <label>Phone<input name="recipientPhone" required placeholder="e.g. 98XXXXXXXX" /></label>
              <label>Message<textarea name="body" required placeholder="Write the message…" maxLength={1000} /></label>
            </div><button className="primary-action" disabled={busy}>Save to outbox</button>
          </form>
        </div>
        <Table title="Templates" heads={['Name', 'Message']} rows={(data.templates as Row[]).filter((t) => t.channel === section).map((t) => [t.name, t.body])} empty="No templates yet." />
        <Table title="Outbox / delivery log" heads={['Recipient', 'Phone', 'Message', 'Status', 'Date']} rows={(data.outbox as Row[]).filter((o) => o.channel === section).map((o) => [o.recipient_name || '—', o.recipient_phone, o.body, o.status, day(o.created_at)])} empty="Outbox is empty." />
      </>}

      {section === 'reports' && <>
        <div className="payments-due-cards">
          {Object.entries(data.reports as Row).map(([k, v]) => <div className="reports-stat" key={k}><small>{label(k)}</small><strong>{k.includes('Npr') ? npr(v) : String(v)}</strong></div>)}
        </div>
        <Table title="Attendance summary" heads={['Status', 'Records']} rows={['present', 'absent', 'leave'].map((s) => [s, (data.attendance as Row[]).filter((a) => a.status === s).length])} empty="No attendance yet." />
        <Table title="Leave summary" heads={['Status', 'Requests']} rows={['pending', 'approved', 'rejected'].map((s) => [s, (data.leaveRequests as Row[]).filter((r) => r.status === s).length])} empty="No leave yet." />
        <Table title="Payroll summary" heads={['Period', 'Net (NPR)', 'Status']} rows={(data.payrollRuns as Row[]).map((r) => [`${day(r.period_start)} – ${day(r.period_end)}`, npr(r.net_npr), r.status])} empty="No payroll runs yet." />
      </>}

      {section === 'hr-settings' && <SettingsForm data={data} busy={busy} submit={submit} />}
    </>}
  </section>;
}

function EmployeeProfiles({ data, busy, post }: { data: Data; busy: boolean; post: (p: string, b: unknown, m: string) => Promise<any> }) {
  const [personId, setPersonId] = useState('');
  const employee = (data.employees as Row[]).find((e) => e.id === personId);
  return <form className="panel live-form-card" onSubmit={async (event) => {
    event.preventDefault();
    if (!personId) return;
    await post(`/api/v1/inventory/hr/employees/${personId}/profile`, Object.fromEntries(new FormData(event.currentTarget).entries()), 'Employee profile saved.');
  }}>
    <h2>Employee profile</h2><div className="live-form-grid">
      <label>Employee<CustomSelect value={personId} onChange={(e) => setPersonId(e.target.value)}><option value="">Select employee</option>{(data.employees as Row[]).map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</CustomSelect></label>
      <label>Employee code<input name="employeeCode" placeholder="e.g. EMP-001" defaultValue={employee?.employee_code ?? ''} key={`c${personId}`} /></label>
      <label>Department<CustomSelect name="departmentId" defaultValue={employee?.department_id ?? ''} key={`d${personId}`}><option value="">No department</option>{(data.departments as Row[]).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</CustomSelect></label>
      <label>Designation<CustomSelect name="designationId" defaultValue={employee?.designation_id ?? ''} key={`g${personId}`}><option value="">No designation</option>{(data.designations as Row[]).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</CustomSelect></label>
      <label>Join date<DateField name="joinDate" defaultValue={employee?.join_date ? String(employee.join_date).slice(0, 10) : ''} key={`j${personId}`} /></label>
      <label>Contract type<input name="contractType" placeholder="e.g. Permanent" defaultValue={employee?.contract_type ?? ''} key={`t${personId}`} /></label>
      <label>Address<input name="address" placeholder="e.g. Kawasoti-3" defaultValue={employee?.address ?? ''} key={`a${personId}`} /></label>
      <label>Emergency contact<input name="emergencyContact" placeholder="e.g. Name 98XXXXXXXX" defaultValue={employee?.emergency_contact ?? ''} key={`e${personId}`} /></label>
      <label>PAN<input name="pan" placeholder="e.g. 601234567" defaultValue={employee?.pan ?? ''} key={`p${personId}`} /></label>
      <label>Bank name<input name="bankName" placeholder="e.g. NIC Asia" defaultValue={employee?.bank_name ?? ''} key={`b${personId}`} /></label>
      <label>Bank account (stored masked)<input name="bankAccount" placeholder={employee?.bank_account_masked || 'e.g. account number'} /></label>
    </div><button className="primary-action" disabled={busy || !personId}>Save profile</button>
  </form>;
}

function Holidays({ data, busy, submit, post }: { data: Data; busy: boolean; submit: any; post: any }) {
  const [month, setMonth] = useState(todayIso().slice(0, 7));
  const holidays = data.holidays as Row[];
  const [year, mon] = month.split('-').map(Number);
  const first = new Date(Date.UTC(year, mon - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, mon, 0)).getUTCDate();
  const cells = [...Array(first.getUTCDay()).fill(null), ...Array.from({ length: daysInMonth }, (_, i) => i + 1)];
  const byDate = useMemo(() => Object.fromEntries(holidays.map((h) => [String(h.holiday_date).slice(0, 10), h])), [holidays]);
  return <>
    <div className="hr-grid-2">
      <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/holidays', 'Holiday saved.')}>
        <h2>Add holiday</h2><div className="live-form-grid">
          <label>Name<input name="name" required placeholder="e.g. Dashain" /></label>
          <label>Date (AD)<DateField name="holidayDate" required /></label>
          <label>BS label<input name="bsLabel" placeholder="e.g. 2083 Ashwin 15" /></label>
          <label>Source<input name="source" placeholder="e.g. manual" defaultValue="manual" /></label>
        </div><button className="primary-action" disabled={busy}>Save holiday</button>
      </form>
      <form className="panel live-form-card" onSubmit={async (event) => {
        event.preventDefault();
        const raw = String(new FormData(event.currentTarget).get('csv') ?? '');
        for (const line of raw.split('\n').map((l) => l.trim()).filter(Boolean)) {
          const [name, holidayDate, bsLabel] = line.split(',').map((x) => x?.trim());
          if (name && holidayDate) await post('/api/v1/inventory/hr/holidays', { name, holidayDate, bsLabel: bsLabel ?? '', source: 'user-import' }, `Imported ${name}.`);
        }
      }}>
        <h2>Import holidays (your list)</h2><p>One per line: Name, YYYY-MM-DD, BS label. Imported rows are labelled user-import — verify dates from an official source.</p>
        <label>Holidays<textarea name="csv" placeholder={'Dashain, 2026-10-20, 2083 Ashwin 15'} /></label>
        <button className="primary-action" disabled={busy}>Import list</button>
      </form>
    </div>
    <section className="panel live-form-card"><div className="page-title-row"><h2>Calendar</h2>
      <label>Month<input type="month" value={month} onChange={(e) => setMonth(e.target.value)} aria-label="Holiday month" /></label></div>
      <div className="holiday-calendar">{['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((d) => <strong key={d}>{d}</strong>)}
        {cells.map((d, i) => {
          const iso = d ? `${month}-${String(d).padStart(2, '0')}` : '';
          const h = iso ? byDate[iso] : null;
          return <div key={i} className={`holiday-cell ${h ? 'has-holiday' : ''}`}>{d ?? ''}{h && <small>{h.name}{h.bs_label ? ` · ${h.bs_label}` : ''}</small>}</div>;
        })}
      </div></section>
    <Table title="Holidays" heads={['Name', 'Date (AD)', 'BS label', 'Source']} rows={holidays.map((h) => [h.name, day(h.holiday_date), h.bs_label || '—', h.source])} empty="No holidays added yet." />
  </>;
}

function SettingsForm({ data, busy, submit }: { data: Data; busy: boolean; submit: any }) {
  const s = data.settings as Row;
  const field = (name: string, labelText: string, placeholder = '') =>
    <label key={name}>{labelText}<input name={name} placeholder={placeholder} defaultValue={String(s[name] ?? '')} /></label>;
  return <form className="panel live-form-card" onSubmit={submit('/api/v1/inventory/hr/settings', 'HR settings saved.')}>
    <h2>Business profile</h2><div className="live-form-grid">
      {field('businessName', 'Business name', 'e.g. Daunne Furniture')}{field('email', 'Email', 'e.g. hello@business.com')}
      {field('phone', 'Phone', 'e.g. 98XXXXXXXX')}{field('website', 'Website', 'e.g. business.com')}
      {field('address', 'Address', 'e.g. Kawasoti')}{field('city', 'City', 'e.g. Kawasoti')}
      {field('country', 'Country')}{field('timezone', 'Timezone')}{field('currency', 'Currency')}{field('fiscalYearStart', 'Fiscal year start')}
    </div>
    <h2>Weekend & work hours</h2><div className="live-form-grid">
      <label>Weekend<CustomSelect name="weekend" defaultValue={String(s.weekend ?? 'Saturday')}><option value="Saturday">Saturday (Nepal)</option><option value="Saturday,Sunday">Saturday + Sunday</option><option value="Sunday">Sunday</option></CustomSelect></label>
      {field('workStart', 'Work start', '09:00')}{field('workEnd', 'Work end', '17:00')}{field('lunchMinutes', 'Lunch minutes', '60')}
    </div>
    <h2>Attendance</h2><div className="live-form-grid">
      {field('graceMinutes', 'Grace minutes', '15')}{field('halfDayHours', 'Half-day hours', '4')}
      <label>QR kiosk<CustomSelect name="qrKioskEnabled" defaultValue={String(Boolean(s.qrKioskEnabled))}><option value="true">Enabled</option><option value="false">Disabled</option></CustomSelect></label>
      <label>GPS / geofence<CustomSelect name="gpsEnabled" defaultValue={String(Boolean(s.gpsEnabled))}><option value="false">Disabled</option><option value="true">Enabled (setting only)</option></CustomSelect></label>
      {field('ipRestriction', 'IP restriction', 'Optional')}
      <label>Biometric<CustomSelect name="biometricEnabled" defaultValue={String(Boolean(s.biometricEnabled))}><option value="false">Disabled</option><option value="true">Enabled (setting only)</option></CustomSelect></label>
    </div>
    <h2>Payroll</h2><div className="live-form-grid">
      {field('payDay', 'Pay day of month', '1')}
      {['taxEnabled', 'ssfEnabled', 'pfEnabled', 'citEnabled', 'bonusEnabled'].map((k) =>
        <label key={k}>{label(k)}<CustomSelect name={k} defaultValue={String(Boolean(s[k]))}><option value="false">Off</option><option value="true">On (configurable amount)</option></CustomSelect></label>)}
      {field('payslipNote', 'Payslip note')}
    </div>
    <button className="primary-action" disabled={busy}>Save settings</button>
  </form>;
}

function Table({ title, heads, rows, empty }: { title: string; heads: string[]; rows: any[][]; empty: string }) {
  return <section className="preview-table-panel panel"><h2>{title}</h2><div className="preview-table-scroll">
    <table className="preview-table"><thead><tr>{heads.map((h) => <th key={h}>{h}</th>)}</tr></thead>
    <tbody>{rows.map((row, i) => <tr key={i}>{row.map((cell, j) => <td key={j}>{cell ?? '—'}</td>)}</tr>)}
    {!rows.length && <tr><td colSpan={heads.length}><EmptyState title={empty} description="" /></td></tr>}</tbody></table>
  </div></section>;
}
const auth = (token: string): HeadersInit => ({ authorization: `Bearer ${token}` });
const num = (v: unknown) => Number(v ?? 0) || 0;
const npr = (v: unknown) => `NPR ${num(v).toLocaleString('en-NP', { maximumFractionDigits: 2 })}`;
const day = (v: unknown) => v ? String(v).slice(0, 10) : '—';
const label = (k: string) => k.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
