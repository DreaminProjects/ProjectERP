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
  it('renders plan features as labelled checkbox rows grouped by category', async () => {
    const { AdminPortal } = await import('./BillingPortal');
    const dashboard = { totalClients: 1, pendingTrials: 0, activeTrials: 0, expiredTrials: 0, activeSubscriptions: 0, pendingPayments: 0 };
    const plans = [{
      code: 'starter', name: 'Starter', monthly_price_npr: '900.00', max_users: 1,
      features: [
        { code: 'inventory', name: 'Inventory & stock', category: 'Operations', enabled: true },
        { code: 'ai_chatbot', name: 'AI business assistant', category: 'Intelligence', enabled: false },
      ],
    }];
    const fetchMock = vi.fn((url: string) => {
      if (url.endsWith('/admin/refresh')) return Promise.resolve(response({ accessToken: 'token', admin: { displayName: 'Krishna' } }));
      if (url.endsWith('/admin/dashboard')) return Promise.resolve(response(dashboard));
      if (url.endsWith('/admin/plans')) return Promise.resolve(response(plans));
      return Promise.resolve(response([]));
    });
    vi.stubGlobal('fetch', fetchMock);
    render(<AdminPortal />);

    const inventory = await screen.findByLabelText('Inventory & stock');
    expect(inventory).toBeChecked();
    expect(screen.getByLabelText('AI business assistant')).not.toBeChecked();
    expect(screen.getByRole('heading', { name: 'Operations' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Intelligence' })).toBeInTheDocument();
    expect(screen.getByText('1 of 2 features included')).toBeInTheDocument();
    expect(screen.getByLabelText('Starter monthly price in NPR')).toHaveValue('900.00');
    fireEvent.click(screen.getByLabelText('AI business assistant'));
    expect(screen.getByLabelText('AI business assistant')).toBeChecked();
    expect(screen.getByText('2 of 2 features included')).toBeInTheDocument();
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
