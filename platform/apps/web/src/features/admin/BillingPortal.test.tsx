import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ActivationPage, TrialRequestPage } from './BillingPortal';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState({}, '', '/');
});

function response(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

describe('billing onboarding pages', () => {
  it('submits a selected plan and business details as a pending trial request', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(response([{
        code: 'starter',
        name: 'Starter',
        monthly_price_npr: '900.00',
        max_users: 1,
        features: [],
      }]))
      .mockResolvedValueOnce(response({ id: 'request-id', status: 'pending' }, 202));
    vi.stubGlobal('fetch', fetchMock);
    render(<TrialRequestPage />);

    await screen.findByText('Starter');
    fireEvent.change(screen.getByLabelText(/^Business name/), { target: { value: 'Krishna Furnitures' } });
    fireEvent.change(screen.getByLabelText(/^Location/), { target: { value: 'Kathmandu' } });
    fireEvent.change(screen.getByLabelText(/^Owner name/), { target: { value: 'Krishna Bhandari' } });
    fireEvent.change(screen.getByLabelText(/^Owner email/), { target: { value: 'owner@example.test' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit trial request' }));

    expect(await screen.findByRole('heading', { name: 'Your trial request is in review' })).toBeInTheDocument();
    const request = JSON.parse(String(fetchMock.mock.calls[1][1]?.body));
    expect(request).toMatchObject({
      companyName: 'Krishna Furnitures',
      businessType: 'furniture',
      location: 'Kathmandu',
      ownerEmail: 'owner@example.test',
      ownerName: 'Krishna Bhandari',
      planCode: 'starter',
    });
  });

  it('activates the owner account using the one-time token in the URL', async () => {
    window.history.replaceState({}, '', `/activate#token=${'a'.repeat(43)}`);
    const fetchMock = vi.fn().mockResolvedValue(response({ tenantSlug: 'krishna-furnitures' }));
    vi.stubGlobal('fetch', fetchMock);
    render(<ActivationPage />);
    fireEvent.change(screen.getByLabelText(/^Password/), { target: { value: 'SecurePass123!' } });
    fireEvent.change(screen.getByLabelText(/^Confirm password/), { target: { value: 'SecurePass123!' } });
    fireEvent.click(screen.getByRole('button', { name: 'Activate workspace' }));

    expect(await screen.findByRole('heading', { name: 'You can now sign in' })).toBeInTheDocument();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    expect(JSON.parse(String(fetchMock.mock.calls[0][1]?.body))).toEqual({
      token: 'a'.repeat(43),
      password: 'SecurePass123!',
    });
    expect(screen.getByText('krishna-furnitures')).toBeInTheDocument();
  });
});

describe('platform admin dashboard', () => {
  it('renders control center and plan features as labelled checkbox rows', async () => {
    const { AdminPortal } = await import('./BillingPortal');
    const overview = {
      days: 30,
      kpis: {
        clients: { value: 1, period: 1, previous: 0, percent: null },
        trialRequests: { value: 0, period: 0, previous: 0, percent: null },
        activeTrials: { value: 1, period: 1, previous: 0, percent: null },
        expiredTrials: { value: 0, period: 0, previous: 0, percent: null },
        paidSubscriptions: { value: 0, period: 0, previous: 0, percent: null },
      },
      pendingPayments: 0,
      revenue: { periodNpr: '0.00', totalNpr: '0.00', pendingNpr: '0.00' },
      trialStatus: { activeTrials: 1, avgDaysLeft: 12 },
      series: [{ day: '2026-12-29', clients: 1, trials: 1, subscriptions: 0 }],
      planDistribution: [{ code: 'starter', name: 'Starter', clients: 1 }],
      activity: [],
    };
    const plans = [{
      code: 'starter', name: 'Starter', monthly_price_npr: '900.00', max_users: 1,
      features: [
        { code: 'inventory', name: 'Inventory & stock', category: 'Operations', enabled: true },
        { code: 'ai_chatbot', name: 'AI business assistant', category: 'Intelligence', enabled: false },
      ],
    }];
    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith('/admin/refresh')) return Promise.resolve(response({ accessToken: 'token', admin: { displayName: 'Krishna' } }));
      if (url.includes('/admin/overview')) return Promise.resolve(response(overview));
      if (url.endsWith('/admin/plans')) return Promise.resolve(response(plans));
      if (url.endsWith('/admin/settings')) return Promise.resolve(response({ platform_name: 'Softvisory', support_email: '', trial_days: 15, activation_expiry_hours: 48 }));
      if (url.endsWith('/admin/email-status')) return Promise.resolve(response({ configured: false, from: null, appUrl: 'https://example.com' }));
      return Promise.resolve(response([]));
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<AdminPortal />);

    expect(await screen.findByText('Platform Control Center')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Plans & Pricing/ }));
    const inventory = await screen.findByLabelText('Inventory & stock');
    expect(inventory).toBeChecked();
    expect(screen.getByLabelText('AI business assistant')).not.toBeChecked();
    expect(screen.getByLabelText('Starter monthly price')).toHaveValue('900.00');
    fireEvent.click(screen.getByLabelText('AI business assistant'));
    expect(screen.getByLabelText('AI business assistant')).toBeChecked();
  });
});

describe('trial form hints, inline errors and toasts', () => {
  it('shows what to type before typing, and plain inline errors instead of native tooltip', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response([{
      code: 'starter', name: 'Starter', monthly_price_npr: '900.00', max_users: 1, features: [],
    }]));
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<TrialRequestPage />);
    await screen.findByText('Starter');
    // Hints visible before typing
    expect(screen.getByText(/Numbers only, e\.g\. 500000/)).toBeInTheDocument();
    expect(screen.getAllByText(/or leave it blank/).length).toBeGreaterThan(0);
    expect(container.querySelector('form')).toHaveAttribute('novalidate');
    expect(container.querySelector('input[name="expectedMonthlySalesNpr"]')).not.toHaveAttribute('pattern');
    fireEvent.change(screen.getByLabelText(/^Business domain/), { target: { value: 'furniture' } });
    fireEvent.change(screen.getByLabelText(/^Expected monthly sales/), { target: { value: '10000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit trial request' }));
    expect(await screen.findByText('Enter a valid company domain or leave it blank.')).toBeInTheDocument();
    // 10000 is valid: no sales error, and nothing was submitted
    expect(screen.queryByText(/numbers only/)).not.toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe('trial plan selection and SVG logo', () => {
  it('defaults to Business as recommended and renders the SVG Softvisory logo', async () => {
    const fetchMock = vi.fn().mockResolvedValue(response([
      { code: 'starter', name: 'Starter', monthly_price_npr: '900.00', max_users: 1, features: [] },
      { code: 'business', name: 'Business', monthly_price_npr: '1900.00', max_users: 5, features: [] },
      { code: 'enterprise', name: 'Enterprise', monthly_price_npr: '2900.00', max_users: 15, features: [] },
    ]));
    vi.stubGlobal('fetch', fetchMock);
    const { container } = render(<TrialRequestPage />);
    await screen.findByText('Recommended');
    expect(container.querySelector('input[name="plan"][value="business"]')).toBeChecked();
    expect(container.querySelector('input[name="plan"][value="starter"]')).not.toBeChecked();
    expect(screen.getByText(/Limited New Year offer · 50% off/)).toBeInTheDocument();
    expect(screen.getByText(/Business · NPR 950\/month/)).toBeInTheDocument();
    expect(screen.getByText(/First 3 months · then/)).toBeInTheDocument();
    expect(screen.getAllByText('NPR 1,900/month').some((node) => node.tagName === 'S')).toBe(true);
    expect(screen.getByText(/NPR 450\/month/)).toBeInTheDocument();
    expect(screen.getByText(/NPR 1,450\/month/)).toBeInTheDocument();
    expect(screen.getAllByText('50% OFF')).toHaveLength(3);
    expect(screen.getByText(/15 days free, then 50% off for 3 months\. Setup free\./)).toBeInTheDocument();
    const logo = container.querySelector('svg.brand-logo.trial-logo');
    expect(logo).not.toBeNull();
    expect(logo?.getAttribute('aria-label')).toContain('Softvisory');
    expect(container.querySelector('select')).toBeNull();
  });
});

describe('platform admin forgot password', () => {
  it('shows forgot link and a generic reset message', async () => {
    const { AdminPortal } = await import('./BillingPortal');
    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith('/admin/refresh')) return Promise.resolve(response({}, 401));
      if (url.endsWith('/admin/forgot-password')) return Promise.resolve(response({ message: 'generic' }, 202));
      return Promise.resolve(response([]));
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<AdminPortal />);
    fireEvent.click(await screen.findByRole('button', { name: 'Forgot password?' }));
    fireEvent.change(screen.getByLabelText(/^Email address/), { target: { value: 'admin@business.com' } });
    fireEvent.click(screen.getByRole('button', { name: 'Email me a reset link' }));
    expect(await screen.findByText(/If that email is a platform administrator/)).toBeInTheDocument();
  });
});
