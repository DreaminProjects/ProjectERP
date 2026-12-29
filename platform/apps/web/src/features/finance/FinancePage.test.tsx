import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ToastHost } from '../../components/ui-states';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FinancePage } from './FinancePage';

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

describe('database-backed finance pages', () => {
  it('saves a manual cashbook entry and reloads the persisted row', async () => {
    let saved = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/inventory/cashbook') && init?.method === 'POST') {
        saved = true;
        return response({ entry: { id: 'entry-1' }, duplicate: false }, 201);
      }
      if (url.endsWith('/inventory/cashbook')) {
        return response({ entries: saved ? [{
          id: 'entry-1',
          direction: 'out',
          category: 'delivery',
          amount_npr: '250.00',
          entry_date: '2026-03-01',
          reference: 'VAN-1',
          source: 'manual',
        }] : [] });
      }
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><FinancePage accessToken="token" page="accounting" /></>);

    await screen.findByText('No cashbook entries have been recorded.');
    fireEvent.change(screen.getByLabelText('Direction'), { target: { value: 'out' } });
    fireEvent.change(screen.getByLabelText('Category'), { target: { value: 'delivery' } });
    fireEvent.change(screen.getByLabelText('Amount (NPR)'), { target: { value: '250' } });
    fireEvent.change(screen.getByLabelText('Reference'), { target: { value: 'VAN-1' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save cashbook entry' }));

    expect(await screen.findByText('Cashbook entry saved.')).toBeInTheDocument();
    expect(await screen.findByText('delivery')).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([input, init]) =>
      String(input).endsWith('/inventory/cashbook') && init?.method === 'POST' &&
      JSON.parse(String(init.body)).amountNpr === '250',
    )).toBe(true);
  });

  it('renders the operational summary returned by the reports endpoint', async () => {
    const fetchMock = vi.fn(async () => response({ summary: {
      stocked_products: '3',
      inventory_value_npr: '1200.00',
      sales_month_npr: '500.00',
      purchases_month_npr: '800.00',
      customer_credit_npr: '100.00',
      supplier_credit_npr: '200.00',
    } }));
    vi.stubGlobal('fetch', fetchMock);
    render(<><ToastHost /><FinancePage accessToken="token" page="reports" /></>);

    expect(await screen.findByRole('heading', { name: 'Current operational summary' })).toBeInTheDocument();
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getByText('NPR 1,200.00')).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/inventory/reports/summary', {
      headers: { authorization: 'Bearer token' },
    });
  });
});
