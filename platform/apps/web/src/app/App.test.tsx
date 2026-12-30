import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App';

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
    headers: new Headers(),
  } as Response;
}

describe('industry dashboard review', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/login');
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/catalog/products')) return response({ products: [] });
      if (url.endsWith('/inventory/balances')) return response({ balances: [] });
      if (url.endsWith('/inventory/cashbook')) return response({ entries: [] });
      if (url.endsWith('/inventory/reports/summary')) return response({ summary: {
        stocked_products: '0',
        inventory_value_npr: '0.00',
        sales_month_npr: '0.00',
        purchases_month_npr: '0.00',
        customer_credit_npr: '0.00',
        supplier_credit_npr: '0.00',
        gross_profit_month_npr: '0.00',
        low_stock_products: '0',
        pending_custom_orders: '0',
      } });
      return response({}, 401);
    }));
  });

  it('serves the public Softvisory website at the root without requesting an ERP session', async () => {
    window.history.replaceState({}, '', '/');
    render(<App />);

    expect(await screen.findByRole('heading', { name: /Stock, udharo and sales/ })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Client sign in' })).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Client sign in' })[0]).toHaveAttribute('href', '/login');
    expect(vi.mocked(fetch)).not.toHaveBeenCalledWith(
      '/api/v1/auth/refresh',
      expect.anything(),
    );
  });

  it('keeps a furniture tenant in the selected industry and records requested review choices', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome back' });

    fireEvent.change(screen.getByLabelText('Business workspace'), { target: { value: 'sample-store' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'owner@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'not-a-real-password' } });
    vi.mocked(fetch).mockResolvedValueOnce(response({ status: 'ready' })); // health preflight
    vi.mocked(fetch).mockResolvedValueOnce(response({
      accessToken: 'test-access-token',
      user: {
        id: '550e8400-e29b-41d4-a716-446655440000',
        tenantId: '6ba7b810-9dad-41d1-80b4-00c04fd430c8',
        email: 'owner@example.test',
        displayName: 'Sample Owner',
        role: 'owner',
        businessType: 'furniture',
        subscriptionStatus: 'trialing',
        billingAccessUntil: Math.floor(Date.now() / 1000) + 3600,
        entitlements: ['inventory', 'sales', 'purchases'],
        maxUsers: 1,
        activeUserCount: 1,
      },
    }));
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    await screen.findByRole('heading', { name: 'Furniture store' });
    expect(screen.queryByText('Built around your business')).not.toBeInTheDocument();
    expect(screen.queryByText('Rs 8.42L')).not.toBeInTheDocument();
    const kpiRegion = screen.getByRole('region', { name: 'Key business metrics' });
    expect(within(kpiRegion).getByText('Sales this month')).toBeInTheDocument();
    expect(within(kpiRegion).getAllByRole('article')).toHaveLength(8);
    expect(screen.getByRole('heading', { name: 'Sales overview' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'CRM pipeline' })).toBeInTheDocument();
    expect(within(kpiRegion).getByText('Gross profit')).toBeInTheDocument();
    expect(within(kpiRegion).getByText('Low-stock items')).toBeInTheDocument();
    expect(await screen.findByRole('region', { name: 'Needs attention' })).toBeInTheDocument();
    expect(screen.queryByText('Choose a business dashboard')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Switch dashboard preview/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Area & quote calculator/ })).not.toBeInTheDocument();

    window.location.hash = '#/review'; fireEvent(window, new HashChangeEvent('hashchange'));
    const supplierCreditCard = screen.getByText('Supplier credit').closest('article');
    expect(supplierCreditCard).not.toBeNull();
    fireEvent.click(within(supplierCreditCard!).getByRole('button', { name: 'Keep' }));
    expect(within(supplierCreditCard!).getByRole('button', { name: 'Keep' })).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByRole('button', { name: 'Customers' }));
    expect(await screen.findByRole('heading', { name: 'Customers' })).toBeInTheDocument();
    expect(screen.queryByText('Live business records')).not.toBeInTheDocument();

    expect(screen.getByText('Furniture workspace')).toBeInTheDocument();
    expect(screen.queryByText('Tiles & Marble workspace')).not.toBeInTheDocument();
    expect(screen.queryByText('Hardware workspace')).not.toBeInTheDocument();
  });

  it('opens live pages and clearly marks unfinished modules without sample data', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome back' });
    vi.mocked(fetch).mockResolvedValueOnce(response({ status: 'ready' })); // health preflight
    vi.mocked(fetch).mockResolvedValueOnce(response({
      accessToken: 'test-access-token',
      user: {
        id: '550e8400-e29b-41d4-a716-446655440000',
        tenantId: '6ba7b810-9dad-41d1-80b4-00c04fd430c8',
        email: 'owner@example.test',
        displayName: 'Sample Owner',
        role: 'owner',
        businessType: 'furniture',
        subscriptionStatus: 'trialing',
        billingAccessUntil: Math.floor(Date.now() / 1000) + 3600,
        entitlements: ['inventory', 'sales', 'purchases'],
        maxUsers: 1,
        activeUserCount: 1,
      },
    }));
    fireEvent.change(screen.getByLabelText('Business workspace'), { target: { value: 'sample-store' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'owner@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'not-a-real-password' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    await screen.findByRole('heading', { name: 'Furniture store' });

    const pages = [
      ['Sales', 'Sales'],
      ['Inventory', 'Products'],
      ['Custom Orders', 'Custom orders'],
      ['Returns', 'Returns'],
      ['Customers', 'Customers'],
      ['Purchases', 'Purchases'],
      ['Suppliers', 'Suppliers'],
      ['Employees', 'Employees'],
      ['Payments', 'Payments'],
      ['Accounting', 'Accounting'],
    ];
    const navigation = screen.getByRole('navigation', { name: 'Main navigation' });
    // Krishna-approved ranking 2026-12-27, exact order.
    const navLabels = within(navigation).getAllByRole('button').map((b) => b.textContent?.trim()).filter(Boolean);
    expect(navLabels).toEqual(['Dashboard','CRM Pipeline','Sales','Customers','Inventory','Purchases','Suppliers','Custom Orders','Orders & Quotes','Returns','Payments','Accounting','Employees','Designations','Leave Management','Holidays','Shift & Schedule','Payroll','Salary Structure','Reimbursements','Messages','WhatsApp','SMS','Announcements','Business / HR Settings']);
    expect(screen.queryByRole('button', { name: /IRD sync/ })).not.toBeInTheDocument();
    expect(screen.queryByText('Secure workspace')).not.toBeInTheDocument();
    // Profile/logout live in the top-right avatar menu, not the sidebar.
    expect(within(navigation).queryByText(/Sample Owner/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Account menu for/ }));
    expect(screen.getByRole('menuitem', { name: /Sign out/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Workspace settings/ })).toBeInTheDocument();
    fireEvent.keyDown(window, { key: 'Escape' });
    for (const [navigationLabel, heading] of pages) {
      fireEvent.click(within(navigation).getByRole('button', { name: navigationLabel }));
      expect((await screen.findAllByRole('heading', { name: heading })).length).toBeGreaterThan(0);
      if (navigationLabel === 'Accounting') {
        expect(await screen.findByRole('heading', { name: 'Record cashbook income or expense' })).toBeInTheDocument();
      }
    }

    // INTELLIGENCE section removed from sidebar; chatbot is the floating widget.
    expect(within(navigation).queryByText('INTELLIGENCE')).not.toBeInTheDocument();
    expect(within(navigation).queryByRole('button', { name: 'Supplier bill scanner' })).not.toBeInTheDocument();
    expect(within(navigation).queryByRole('button', { name: 'Business insights' })).not.toBeInTheDocument();
    expect(within(navigation).queryByRole('button', { name: 'Assistant' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open business assistant' }));
    expect(await screen.findByRole('dialog', { name: /assistant/i })).toBeInTheDocument();
    expect(screen.getByLabelText('Message the assistant')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close assistant' }));

    expect(within(navigation).queryByRole('button', { name: /Feature review/ })).not.toBeInTheDocument();
    expect(within(navigation).getByRole('button', { name: 'Business / HR Settings' })).toBeInTheDocument();
    expect(within(navigation).queryByText('MANAGE')).not.toBeInTheDocument();
    window.location.hash = '#/settings'; fireEvent(window, new HashChangeEvent('hashchange'));
    expect((await screen.findAllByRole('heading', { name: 'Workspace settings' })).length).toBeGreaterThan(0);
    // Reports removed from workspace 2026-12-29: old links land on dashboard.
    window.location.hash = '#/reports'; fireEvent(window, new HashChangeEvent('hashchange'));
    expect(screen.queryByRole('heading', { name: 'Reports & Analytics' })).not.toBeInTheDocument();
    window.location.hash = '#/review'; fireEvent(window, new HashChangeEvent('hashchange'));
    expect(await screen.findByRole('heading', { name: 'Which features should we build?' })).toBeInTheDocument();
  });

  it('shows only billing to an owner whose subscription has expired', async () => {
    const expiredUser = {
      id: '550e8400-e29b-41d4-a716-446655440000',
      tenantId: '6ba7b810-9dad-41d1-80b4-00c04fd430c8',
      email: 'owner@example.test',
      displayName: 'Sample Owner',
      role: 'owner',
      businessType: 'furniture',
      subscriptionStatus: 'expired',
      billingAccessUntil: null,
      entitlements: [],
      maxUsers: 1,
      activeUserCount: 1,
    };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/refresh')) return response({}, 401);
      if (url.endsWith('/login')) return response({ accessToken: 'expired-access-token', user: expiredUser });
      if (url.endsWith('/billing/me')) return response({
        effectiveStatus: 'expired',
        plan_name: 'Starter',
        monthly_price_snapshot_npr: '900.00',
        payableAmountNpr: '900.00',
        max_users: 1,
        active_users: 1,
      });
      return response(undefined, 204);
    }));
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome back' });
    fireEvent.change(screen.getByLabelText('Business workspace'), { target: { value: 'sample-store' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'owner@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'not-a-real-password' } });
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    expect(await screen.findByRole('heading', { name: 'Workspace access is paused' })).toBeInTheDocument();
    expect(screen.queryByText('Dashboard concept preview')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Submit a bank or wallet payment' })).toBeInTheDocument();
  });

  it('shows the generic error and no captcha widget while Turnstile is dormant', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome back' });
    fireEvent.change(screen.getByLabelText('Business workspace'), { target: { value: 'sample-store' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'owner@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'not-a-real-password' } });
    vi.mocked(fetch).mockResolvedValueOnce(response({ status: 'ready' })); // health preflight
    vi.mocked(fetch).mockResolvedValueOnce(response({
      statusCode: 401, message: 'Invalid credentials', code: 'invalid_credentials',
      captchaRequired: true, retryAfterSeconds: 4,
    }, 401));
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('The business workspace, email, or password is not correct.')).toBeInTheDocument();
    // No VITE_TURNSTILE_SITE_KEY in tests: widget stays dormant.
    expect(screen.queryByText(/complete this verification/i)).not.toBeInTheDocument();
  });

  it('tells the user exactly how long to wait when sign-in is throttled', async () => {
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome back' });
    fireEvent.change(screen.getByLabelText('Business workspace'), { target: { value: 'sample-store' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'owner@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'not-a-real-password' } });
    vi.mocked(fetch).mockResolvedValueOnce(response({ status: 'ready' })); // health preflight
    vi.mocked(fetch).mockResolvedValueOnce(response({
      statusCode: 429, message: 'Too many sign-in attempts. Please wait before trying again.',
      code: 'too_many_attempts', captchaRequired: false, retryAfterSeconds: 42,
    }, 429));
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));
    expect(await screen.findByText('Too many sign-in attempts. Please wait 42 seconds before trying again.')).toBeInTheDocument();
  });
  it('migrates legacy hash deep-links to clean routes and hides Feature review from staff', async () => {
    window.history.replaceState({}, '', '/login#/sales');
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome back' });
    fireEvent.change(screen.getByLabelText('Business workspace'), { target: { value: 'sample-store' } });
    fireEvent.change(screen.getByLabelText('Email address'), { target: { value: 'staff@example.test' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'not-a-real-password' } });
    vi.mocked(fetch).mockResolvedValueOnce(response({ status: 'ready' })); // health preflight
    vi.mocked(fetch).mockResolvedValueOnce(response({
      accessToken: 'test-access-token',
      user: {
        id: '550e8400-e29b-41d4-a716-446655440000',
        tenantId: '6ba7b810-9dad-41d1-80b4-00c04fd430c8',
        email: 'staff@example.test',
        displayName: 'Sample Staff',
        role: 'staff',
        businessType: 'furniture',
        subscriptionStatus: 'trialing',
        billingAccessUntil: Math.floor(Date.now() / 1000) + 3600,
        entitlements: ['inventory', 'sales', 'purchases'],
        maxUsers: 5,
        activeUserCount: 2,
      },
    }));
    fireEvent.click(screen.getByRole('button', { name: /sign in/i }));

    // Refresh/deep link keeps place: #/sales opens Sales, not Overview.
    expect((await screen.findAllByRole('heading', { name: 'Sales receipts' })).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Feature review/ })).not.toBeInTheDocument();

    expect(window.location.pathname).toBe('/sales');
    fireEvent.click(screen.getByRole('button', { name: 'Dashboard' }));
    expect(window.location.pathname).toBe('/dashboard');
    window.history.back();
    fireEvent(window, new PopStateEvent('popstate'));
    expect((await screen.findAllByRole('heading', { name: 'Sales receipts' })).length).toBeGreaterThan(0);

    window.history.pushState({}, '', '/no-such-page');
    fireEvent(window, new PopStateEvent('popstate'));
    expect(await screen.findByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
  });
});
