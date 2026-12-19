import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PeoplePage } from './PeoplePage';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

const employee = {
  id: '550e8400-e29b-41d4-a716-446655440001',
  record_type: 'employee',
  name: 'Anil Shrestha',
  phone: '9800000000',
  email: 'anil@example.test',
  employment_type: 'full_time',
  pay_basis: 'monthly',
  base_rate_npr: '28000.00',
};

const payee = {
  ...employee,
  id: '550e8400-e29b-41d4-a716-446655440002',
  record_type: 'payee',
  name: 'Workshop Contractor',
  employment_type: null,
  pay_basis: 'manual',
  base_rate_npr: '0.00',
};

describe('people operations', () => {
  it('creates an employee and saves tenant attendance for the selected date', async () => {
    let records: typeof employee[] = [];
    let savedAttendance: Record<string, unknown> | null = null;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/people/records') && init?.method === 'POST') {
        records = [employee];
        return response({ record: employee }, 201);
      }
      if (url.endsWith('/people/attendance') && init?.method === 'POST') {
        savedAttendance = JSON.parse(String(init.body)) as Record<string, unknown>;
        return response({ attendance: { id: 'attendance-id' } }, 201);
      }
      if (url.endsWith('/people/records')) return response({ records });
      if (url.includes('/people/attendance?date=')) {
        return response({ attendance: records.map((record) => ({
          person_id: record.id,
          name: record.name,
          employment_type: record.employment_type,
          id: savedAttendance ? 'attendance-id' : null,
          status: savedAttendance?.status ?? null,
          hours_worked: savedAttendance?.hoursWorked ?? '0',
          note: savedAttendance?.note ?? '',
        })) });
      }
      return response({ obligations: [], payments: [] });
    }));

    render(<PeoplePage accessToken="test-token" mode="employees" />);
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: employee.name } });
    fireEvent.change(screen.getByLabelText('Base rate (NPR)'), { target: { value: '28000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save employee' }));
    await screen.findByText('Employee saved.');
    expect(await screen.findByText(employee.name)).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText(`Hours worked by ${employee.name}`), { target: { value: '8' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Attendance saved.');
    expect(savedAttendance).toMatchObject({
      personId: employee.id,
      status: 'present',
      hoursWorked: '8',
    });
  });

  it('records a partial payee payment and displays the outstanding balance', async () => {
    let obligations: Array<Record<string, string>> = [];
    let payments: Array<Record<string, string>> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/people/records')) return response({ records: [payee] });
      if (url.endsWith('/people/payroll') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, string>;
        obligations = [{
          id: 'obligation-id',
          person_id: payee.id,
          name: payee.name,
          record_type: 'payee',
          period_start: body.periodStart,
          period_end: body.periodEnd,
          amount_due_npr: body.amountDueNpr,
          amount_paid_npr: '0.00',
          balance_npr: body.amountDueNpr,
        }];
        return response({ obligation: obligations[0] }, 201);
      }
      if (url.endsWith('/people/payments') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body)) as Record<string, string>;
        const obligation = obligations[0];
        const amount = Number(body.amountNpr);
        const paid = Number(obligation.amount_paid_npr) + amount;
        obligation.amount_paid_npr = paid.toFixed(2);
        obligation.balance_npr = (Number(obligation.amount_due_npr) - paid).toFixed(2);
        payments = [{ id: 'payment-id', obligation_id: obligation.id, name: payee.name, amount_npr: body.amountNpr, payment_date: body.paymentDate, reference: body.reference }];
        return response({ payment: payments[0] }, 201);
      }
      if (url.endsWith('/people/payroll')) return response({ obligations, payments });
      return response({}, 200);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<PeoplePage accessToken="test-token" mode="payroll" />);

    await screen.findByRole('option', { name: /Workshop Contractor/ });
    fireEvent.change(screen.getByLabelText('Employee / payee'), { target: { value: payee.id } });
    fireEvent.change(screen.getByLabelText('Period start'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('Period end'), { target: { value: '2026-12-31' } });
    fireEvent.change(screen.getByLabelText('Total due (NPR)'), { target: { value: '1000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save pay period' }));
    await screen.findByText('Pay period saved.');

    fireEvent.change(screen.getByLabelText('Outstanding pay period'), { target: { value: 'obligation-id' } });
    fireEvent.change(screen.getByLabelText('Amount paid (NPR)'), { target: { value: '250' } });
    fireEvent.change(screen.getByLabelText('Payment date'), { target: { value: '2026-12-19' } });
    fireEvent.click(screen.getByRole('button', { name: 'Record payment' }));
    await screen.findByText('Payment recorded.');

    expect(screen.getByText('NPR 750.00')).toBeInTheDocument();
    expect(screen.getByText('NPR 250')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith('/people/payments') && init?.method === 'POST',
    )).toBe(true);
  });
});
