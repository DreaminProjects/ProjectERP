import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ToastHost } from '../../components/ui-states';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PeoplePage } from './PeoplePage';
import { todayIso, addDaysIso, formatDateLabel } from '../../components/controls';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.history.replaceState(null, '', '/employees'); });

function response(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

const employee = {
  id: '550e8400-e29b-41d4-a716-446655440001', record_type: 'employee', name: 'Anil Shrestha',
  phone: '9800000000', email: 'anil@example.test', employment_type: 'full_time',
  pay_basis: 'monthly', base_rate_npr: '28000.00',
};

describe('people operations', () => {
  it('merged directory + attendance: select all, bulk, half-day, auto-save tick with 8h default', async () => {
    const saved: Record<string, unknown>[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/people/attendance') && init?.method === 'POST') {
        saved.push(JSON.parse(String(init.body)) as Record<string, unknown>);
        return response({ attendance: { id: 'attendance-id' } }, 201);
      }
      if (url.endsWith('/people/records')) return response({ records: [employee] });
      if (url.includes('/people/attendance/range')) {
        return response({
          employees: [{ person_id: employee.id, name: employee.name, employment_type: 'full_time' }],
          entries: [],
        });
      }
      return response({}, 200);
    }));
    render(<><ToastHost /><PeoplePage accessToken="test-token" mode="employees" /></>);
    expect(screen.queryByRole('dialog', { name: 'Add employee' })).not.toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Employees list' })).toHaveTextContent('Anil Shrestha');
    expect(screen.getByRole('region', { name: 'Employees list' })).toHaveTextContent('9800000000');
    expect(screen.queryByText('DATABASE-BACKED')).not.toBeInTheDocument();
    fireEvent.click(await screen.findByRole('button', { name: 'Add employee' }));
    expect(screen.getByRole('dialog', { name: 'Add employee' })).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveAttribute('placeholder', 'e.g. ram@example.com');
    fireEvent.click(screen.getByRole('button', { name: 'Close add employee' }));
    const today = todayIso();
    fireEvent.click(screen.getByRole('button', { name: 'Attendance' }));
    expect(window.location.search).toBe('?tab=attendance');
    expect(await screen.findByLabelText('Select all employees')).toBeInTheDocument();
    expect(screen.getByLabelText('Attendance employee scope')).toHaveTextContent('All employees');
    expect(await screen.findByLabelText(`${employee.name} present on ${formatDateLabel(today)}`)).toBeInTheDocument();

    fireEvent.click(screen.getByLabelText(`${employee.name} present on ${formatDateLabel(today)}`));
    await waitFor(() => expect(saved).toHaveLength(1));
    expect(saved[0]).toMatchObject({ personId: employee.id, date: today, status: 'present', hoursWorked: '8' });
    expect(await screen.findByText('Saved ✓')).toBeInTheDocument();

    // Hours editable, half-day is a real status
    const hours = screen.getByLabelText(`Hours for ${employee.name} on ${formatDateLabel(today)}`);
    fireEvent.change(hours, { target: { value: '6' } });
    fireEvent.blur(hours);
    await waitFor(() => expect(saved).toHaveLength(2));
    expect(saved[1]).toMatchObject({ date: today, status: 'present', hoursWorked: '6' });
    fireEvent.click(screen.getByRole('button', { name: 'Half day' }));
    await waitFor(() => expect(saved).toHaveLength(3));
    expect(saved[2]).toMatchObject({ date: today, status: 'half_day', hoursWorked: '4' });
    // Select all + bulk mark present
    fireEvent.click(screen.getByLabelText('Select all employees'));
    fireEvent.click(screen.getByRole('button', { name: /Mark present/ }));
    await waitFor(() => expect(saved).toHaveLength(4));
    expect(saved[3]).toMatchObject({ date: today, status: 'present' });
    expect(await screen.findByText('1 employee marked present.')).toBeInTheDocument();
    expect(screen.getByText('Attendance history')).toBeInTheDocument();
    expect(screen.getByText('QR kiosk')).toBeInTheDocument();
  });

  it('payments due: salary on employee, supplier dues from purchases, no payee creation', async () => {
    let obligations: Array<Record<string, string>> = [];
    let payments: Array<Record<string, string>> = [];
    const supplierDue = {
      transaction_id: '550e8400-e29b-41d4-a716-446655440009', reference: 'PUR-1',
      party_id: '550e8400-e29b-41d4-a716-446655440010', supplier_name: 'Timber Supplier',
      total_npr: '5000.00', paid_npr: '1000.00', balance_npr: '4000.00', created_at: '2026-12-20T00:00:00Z',
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/people/records')) return response({ records: [employee] });
      if (url.endsWith('/people/payroll') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, string>;
        obligations = [{
          id: 'obligation-id', person_id: employee.id, name: employee.name, record_type: 'employee',
          period_start: body.periodStart, period_end: body.periodEnd,
          amount_due_npr: body.amountDueNpr, amount_paid_npr: '0.00', balance_npr: body.amountDueNpr,
        }];
        return response({ obligation: obligations[0] }, 201);
      }
      if (url.endsWith('/people/payments') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, string>;
        const obligation = obligations[0];
        const paid = Number(obligation.amount_paid_npr) + Number(body.amountNpr);
        obligation.amount_paid_npr = paid.toFixed(2);
        obligation.balance_npr = (Number(obligation.amount_due_npr) - paid).toFixed(2);
        payments = [{ id: 'payment-id', obligation_id: obligation.id, name: employee.name, amount_npr: body.amountNpr, payment_date: body.paymentDate, reference: body.reference }];
        return response({ payment: payments[0] }, 201);
      }
      if (url.endsWith('/people/payments-due')) return response({ salaryDues: obligations, payments, supplierDues: [supplierDue] });
      return response({}, 200);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><PeoplePage accessToken="test-token" mode="payroll" /></>);

    expect(await screen.findByRole('heading', { name: 'Payments due' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /save payee/i })).toBeNull();
    expect(await screen.findByText('Timber Supplier')).toBeInTheDocument();
    expect(screen.getAllByText('NPR 4,000.00').length).toBeGreaterThan(0);

    fireEvent.change(screen.getByLabelText('Employee'), { target: { value: employee.id } });
    fireEvent.change(screen.getByLabelText('Period start'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('Period end'), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByLabelText('Total due (NPR)'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save salary due' }));
    await screen.findByText('Salary due saved for the employee.');

    fireEvent.change(screen.getByLabelText('Outstanding salary due'), { target: { value: 'obligation-id' } });
    fireEvent.change(screen.getAllByLabelText('Amount paid (NPR)')[0], { target: { value: '250' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record salary payment' }));
    await screen.findByText('Salary payment recorded.');
    expect(screen.getAllByText('NPR 750.00').length).toBeGreaterThan(0);
  });
});
