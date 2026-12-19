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
    fireEvent.change(screen.getByLabelText('Business name'), { target: { value: 'Krishna Furnitures' } });
    fireEvent.change(screen.getByLabelText('Location'), { target: { value: 'Kathmandu' } });
    fireEvent.change(screen.getByLabelText('Owner name'), { target: { value: 'Krishna Bhandari' } });
    fireEvent.change(screen.getByLabelText('Owner email'), { target: { value: 'owner@example.test' } });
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
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'SecurePass123!' } });
    fireEvent.change(screen.getByLabelText('Confirm password'), { target: { value: 'SecurePass123!' } });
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
