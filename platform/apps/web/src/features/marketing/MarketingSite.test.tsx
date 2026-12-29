import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarketingSite } from './MarketingSite';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function response(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

describe('Softvisory ledger landing', () => {
  it('shows reference hero, demo-labelled sandbox, real CTAs and API pricing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([
      { code: 'starter', name: 'Starter', monthly_price_npr: '900.00', max_users: 1, features: [{ code: 'inventory', name: 'Inventory & stock', enabled: true }] },
      { code: 'business', name: 'Business', monthly_price_npr: '1900.00', max_users: 5, features: [] },
      { code: 'enterprise', name: 'Enterprise', monthly_price_npr: '2900.00', max_users: 10, features: [] },
    ])));
    render(<MarketingSite />);
    expect(screen.getByRole('heading', { name: /Make work flow/ })).toBeInTheDocument();
    expect(screen.getByText(/RETAIL & DISTRIBUTION ERP/)).toBeInTheDocument();
    expect(screen.getByText(/Demo data — illustrative only/)).toBeInTheDocument();
    expect(await screen.findByText('NPR 900')).toBeInTheDocument();
    expect(screen.getByText('NPR 1,900')).toBeInTheDocument();
    expect(screen.getByText('NPR 2,900')).toBeInTheDocument();
    expect(screen.queryByText(/annual/i)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Start 15-day free trial/ })).toHaveAttribute('href', '/request-trial');
    expect(screen.getAllByRole('link', { name: 'Client sign in' })[0]).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'contact.softvisory@gmail.com' })).toHaveAttribute('href', 'mailto:contact.softvisory@gmail.com');
    fireEvent.click(screen.getByRole('button', { name: 'TILES' }));
    expect(screen.getByText(/Kajaria Vitrified/)).toBeInTheDocument();
    expect(screen.queryByText(/Teak Wood/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Tile Calculator/ }));
    expect(screen.getByText(/about 17 boxes/)).toBeInTheDocument();
  });

  it('falls back to published monthly plans when API unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ message: 'Unavailable' }, 503)));
    render(<MarketingSite />);
    expect(await screen.findByText('NPR 900')).toBeInTheDocument();
    expect(screen.getByText('NPR 2,900')).toBeInTheDocument();
  });
});
