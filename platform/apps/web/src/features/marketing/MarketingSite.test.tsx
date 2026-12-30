import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarketingSite } from './MarketingSite';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function response(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

describe('Softvisory conversion landing', () => {
  it('leads with a specific shop outcome, honest demo, voice draft and API pricing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([
      { code: 'starter', name: 'Starter', monthly_price_npr: '900.00', max_users: 1, features: [{ code: 'inventory', name: 'Inventory & stock', enabled: true }] },
      { code: 'business', name: 'Business', monthly_price_npr: '1900.00', max_users: 5, features: [] },
      { code: 'enterprise', name: 'Enterprise', monthly_price_npr: '2900.00', max_users: 10, features: [] },
    ])));
    render(<MarketingSite />);
    expect(screen.getByRole('heading', { name: /Stock, udharo and sales/ })).toBeInTheDocument();
    expect(screen.getByText(/furniture, hardware & tiles shops in Nepal/)).toBeInTheDocument();
    expect(screen.getByText('DEMO DATA')).toBeInTheDocument();
    expect(screen.getByText(/nothing posts behind your back/)).toBeInTheDocument();
    expect(screen.getByText(/Automatic capture is not live yet/)).toBeInTheDocument();
    expect(await screen.findByText('NPR 450')).toBeInTheDocument();
    expect(screen.getByText('NPR 950')).toBeInTheDocument();
    expect(screen.getByText('NPR 1,450')).toBeInTheDocument();
    expect(screen.getByText('NPR 900 / month').tagName).toBe('S');
    expect(screen.getByText('NPR 1,900 / month').tagName).toBe('S');
    expect(screen.getByText('NPR 2,900 / month').tagName).toBe('S');
    expect(screen.getByText(/Limited New Year offer: 50% off all plans/)).toBeInTheDocument();
    expect(screen.getAllByText(/15-day free trial, then 50% off for your first 3 months\. Setup is free\./).length).toBeGreaterThan(0);
    expect(screen.getAllByText('50% OFF')).toHaveLength(3);
    expect(screen.queryByText(/annual/i)).not.toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: /Start 15-day free trial/ })[0])
      .toHaveAttribute('href', '/request-trial');
    expect(screen.getAllByRole('link', { name: /Chat on WhatsApp/ })[0])
      .toHaveAttribute('href', expect.stringContaining('https://wa.me/9779861544600'));
    expect(screen.getByRole('link', { name: 'contact.softvisory@gmail.com' }))
      .toHaveAttribute('href', 'mailto:contact.softvisory@gmail.com');
    fireEvent.click(screen.getByRole('button', { name: 'Purchase' }));
    expect(screen.getByText('Sanam Suppliers')).toBeInTheDocument();
    expect(screen.getByText(/never mistaken for a customer sale/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Ask' }));
    expect(screen.getByText(/Aja ko hisab/)).toBeInTheDocument();
  });

  it('falls back to published monthly plans when API unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ message: 'Unavailable' }, 503)));
    render(<MarketingSite />);
    expect(await screen.findByText('NPR 450')).toBeInTheDocument();
    expect(screen.getByText('NPR 1,450')).toBeInTheDocument();
    expect(screen.getByText('NPR 2,900 / month').tagName).toBe('S');
    expect(screen.getByText(/Do WhatsApp messages become leads automatically/)).toBeInTheDocument();
  });
});
