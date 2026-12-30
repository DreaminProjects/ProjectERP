import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PaymentsPage } from './PaymentsPage';
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.useRealTimers(); window.history.replaceState(null, '', '/payments'); });
const response = (body: unknown) => ({ ok: true, status: 200, json: async () => body } as Response);
const payload = {
  dues: [
    { id: '1', segment: 'customer', name: 'Karan', source: 'Sales receipt', receipt_no: '7', total_npr: '65000', paid_npr: '5000', balance_npr: '60000', due_date: '2026-12-01', age_days: 28 },
    { id: '2', segment: 'supplier', name: 'Sanam Suppliers', source: 'Purchase receipt', receipt_no: '3', total_npr: '50000', paid_npr: '30000', balance_npr: '20000', due_date: '2026-12-20', age_days: 9 },
    { id: '3', segment: 'employee', name: 'Karan', source: 'Salary', total_npr: '20000', paid_npr: '0', balance_npr: '20000', due_date: '2026-12-31', age_days: 0 },
  ],
  history: [{ id: '9', segment: 'customer', name: 'Karan', source: 'Customer collection', receipt_no: '1', amount_npr: '5000', payment_date: '2026-12-29', payment_method: 'esewa', reference: 'TXN1', status: 'settled' }],
  chart: [{ day: '2026-12-29', cash_in_npr: '5000', cash_out_npr: '0' }],
  employees: [{ id: 'e1', name: 'Karan' }],
  identity: { legalName: 'Daunne Furniture', registrationNumber: '601234567', ownerName: 'Ram Gaihre' },
};
describe('segmented payments', () => {
  it('overview KPIs, segment tabs, settle modal and payment receipt', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => response(payload)));
    render(<PaymentsPage accessToken="t" businessName="Daunne Furniture" />);
    expect(await screen.findByText('Receivable (Customers)')).toBeTruthy();
    expect(screen.getByText('Cash In / Out')).toBeTruthy();
    expect(screen.getByText('Payment Distribution')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Record Customer Receipt/ })).toBeTruthy();
    expect(screen.queryByText(/\+12%|\+8%|\+5%/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Customers' }));
    expect(await screen.findByText('Customers payment dues')).toBeTruthy();
    expect(screen.queryByText('Cash In / Out')).toBeNull();
    expect(screen.queryByText('Payment Distribution')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Collect' }));
    expect(await screen.findByRole('dialog', { name: 'Settle payment' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: /View receipt/ }));
    expect(await screen.findByText('Payment Receipt')).toBeTruthy();
    expect(screen.getByText('Regd/PAN: 601234567')).toBeTruthy();
    expect(screen.queryByText(/Softvisory/)).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Employees' }));
    expect(await screen.findByText('Create salary due')).toBeTruthy();
    expect(screen.getByText('Give employee advance')).toBeTruthy();
    expect(screen.queryByText('Cash In / Out')).toBeNull();
  });
  it('auto-retries with countdown when service is temporarily unavailable', async () => {
    vi.useFakeTimers();
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls += 1;
      if (calls === 1) return { ok: false, status: 503, json: async () => ({ error: 'Upstream service unavailable' }) } as Response;
      return response(payload);
    }));
    render(<PaymentsPage accessToken="t" businessName="Daunne Furniture" />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(screen.getByText(/Retrying automatically in 2s/)).toBeTruthy();
    await act(async () => { await vi.advanceTimersByTimeAsync(2000); });
    expect(screen.getByText('Receivable (Customers)')).toBeTruthy();
    expect(screen.getByText('All due ageing')).toBeTruthy();
    expect(screen.getByLabelText('Search payments')).toBeTruthy();
    expect(calls).toBe(2);
  });
});
