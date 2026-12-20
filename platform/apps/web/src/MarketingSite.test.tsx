import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarketingSite } from './MarketingSite';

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

describe('Softvisory marketing site', () => {
  it('shows live pricing, trial access, contact details, and an in-page product walkthrough', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response([{
      code: 'starter',
      name: 'Starter',
      monthly_price_npr: '1200.00',
      max_users: 3,
      features: [{ code: 'inventory', name: 'Inventory management', enabled: true }],
    }])));
    render(<MarketingSite />);

    expect(await screen.findByText('NPR 1,200')).toBeInTheDocument();
    expect(screen.getByText('Inventory management')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Start your 15-day free trial/ })).toHaveAttribute('href', '/request-trial');
    expect(screen.getByRole('link', { name: /CALL US 9861544600/ })).toHaveAttribute('href', 'tel:+9779861544600');
    expect(screen.getByRole('link', { name: /EMAIL US contact\.softvisory@gmail\.com/ })).toHaveAttribute(
      'href',
      'mailto:contact.softvisory@gmail.com',
    );

    fireEvent.click(screen.getByRole('button', { name: 'Watch product demo' }));
    expect(screen.getByRole('dialog', { name: 'A clearer view of your business.' })).toBeInTheDocument();
    expect(screen.getByText('Know your business at a glance')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show scene 2: Keep every order moving' }));
    expect(screen.getByText('Keep every order moving')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Close demo' }));
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });

  it('offers contact-led pricing if the plans service is unavailable', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ message: 'Unavailable' }, 503)));
    render(<MarketingSite />);

    expect(await screen.findByText('Let’s find your right-fit plan.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Get pricing' })).toHaveAttribute(
      'href',
      'mailto:contact.softvisory@gmail.com?subject=Softvisory%20pricing%20enquiry',
    );
  });
});
