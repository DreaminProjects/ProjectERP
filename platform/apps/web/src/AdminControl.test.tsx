import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdminControlCenter } from './AdminControl';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function response(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

const overview = {
  days: 30,
  kpis: {
    clients: { value: 4, period: 1, previous: 3, percent: -67 },
    trialRequests: { value: 2, period: 2, previous: 1, percent: 100 },
    activeTrials: { value: 3, period: 3, previous: 2, percent: 50 },
    expiredTrials: { value: 0, period: 0, previous: 0, percent: null },
    paidSubscriptions: { value: 0, period: 0, previous: 0, percent: null },
  },
  pendingPayments: 1,
  revenue: { periodNpr: '1900.00', totalNpr: '1900.00', pendingNpr: '900.00' },
  trialStatus: { activeTrials: 3, avgDaysLeft: 12 },
  series: [{ day: '2026-12-29', clients: 4, trials: 3, subscriptions: 0 }],
  planDistribution: [
    { code: 'starter', name: 'Starter', clients: 1 },
    { code: 'business', name: 'Business', clients: 2 },
    { code: 'enterprise', name: 'Enterprise', clients: 1 },
  ],
  activity: [{ kind: 'trial_request_received', entity_type: 'trial_request', details: { companyName: 'Krishna Furniture' }, created_at: new Date().toISOString() }],
};

describe('platform admin control center', () => {
  it('renders real dashboard KPIs, growth, plan distribution and discounts page', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/admin/overview')) return response(overview);
      if (url.endsWith('/admin/plans')) return response([]);
      if (url.endsWith('/admin/trial-requests')) return response([]);
      if (url.endsWith('/admin/clients')) return response([]);
      if (url.endsWith('/admin/payments')) return response([]);
      if (url.endsWith('/admin/activations')) return response([]);
      if (url.endsWith('/admin/discount-codes')) return response([{
        id: 'd1', code: 'NEWYEAR50', discount_type: 'percentage', discount_value: '50.00',
        plan_code: null, starts_at: null, ends_at: null, max_uses: 10, used_count: 2, active: true,
      }]);
      if (url.endsWith('/admin/email-log')) return response([]);
      if (url.endsWith('/admin/email-status')) return response({ configured: true, from: 'Softvisory <admin@example.com>', appUrl: 'https://example.com' });
      if (url.endsWith('/admin/settings')) return response({ platform_name: 'Softvisory', support_email: '', trial_days: 15, activation_expiry_hours: 48 });
      return response({ message: 'Unexpected request.' }, 404);
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<AdminControlCenter accessToken="test-token" adminName="Ram Gaihre" onLogout={() => undefined} />);

    expect(await screen.findByText('Platform Control Center')).toBeInTheDocument();
    expect(screen.getByText('Paid Subscriptions')).toBeInTheDocument();
    expect(screen.getByText('Plan Distribution')).toBeInTheDocument();
    expect(screen.getByText('Revenue & Collections')).toBeInTheDocument();
    expect(screen.getByText(/Trial request received/)).toBeInTheDocument();
    expect(screen.queryByText('Current Plan')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Discounts/ }));
    expect(await screen.findByText('NEWYEAR50')).toBeInTheDocument();
    expect(screen.getByText('50% off')).toBeInTheDocument();
    expect(screen.getByText('2 / 10')).toBeInTheDocument();
  });
});
