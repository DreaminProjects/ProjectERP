import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiClientError, apiFetch, apiRequest, errorMessage, errorMessageFromBody } from './api-client';

afterEach(() => vi.unstubAllGlobals());

function stubFetch(response: Response) {
  const fetchMock = vi.fn(async () => response);
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

describe('one API client', () => {
  it('adds the bearer token and JSON content type', async () => {
    const fetchMock = stubFetch(new Response('{}', { status: 200 }));
    await apiRequest('/api/v1/catalog/products', 'token-123', { method: 'POST', body: '{}' });
    expect(fetchMock).toHaveBeenCalledWith('/api/v1/catalog/products', {
      method: 'POST',
      body: '{}',
      headers: { authorization: 'Bearer token-123', 'content-type': 'application/json' },
    });
  });

  it('never shows raw 5xx text to owners', async () => {
    stubFetch(new Response(JSON.stringify({ message: 'connect ECONNREFUSED 10.0.0.1' }), { status: 500 }));
    await expect(apiFetch('/api/v1/inventory/transactions/sale')).rejects.toMatchObject({
      name: 'ApiClientError',
      status: 500,
      retryable: true,
    });
    stubFetch(new Response(JSON.stringify({ message: 'Request failed (500)' }), { status: 500 }));
    const error = await apiFetch('/api/v1/inventory/transactions/sale').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiClientError);
    expect((error as Error).message).not.toContain('500');
    expect((error as Error).message).toContain('temporarily unavailable');
  });

  it('keeps plain 4xx guidance from the server', async () => {
    stubFetch(new Response(JSON.stringify({ message: 'Quantity must be positive' }), { status: 400 }));
    await expect(apiFetch('/api/x')).rejects.toThrow('Quantity must be positive');
  });

  it('uses the caller fallback for 5xx so context is kept', async () => {
    stubFetch(new Response('{}', { status: 502 }));
    await expect(apiFetch('/api/x', { fallback: 'Forecast service unavailable.' }))
      .rejects.toThrow('Forecast service unavailable.');
  });

  it('maps network failure to a connection message', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(apiFetch('/api/x')).rejects.toThrow(/Check your connection/);
  });

  it('sanitizes raw error strings from legacy throw sites', () => {
    expect(errorMessage(new Error('Request failed (500)'), 'Could not save.')).toBe('Could not save.');
    expect(errorMessage(new Error('Catalog returned an unreadable response (HTTP 502).'), 'Could not load.'))
      .toBe('Could not load.');
    expect(errorMessageFromBody({ message: 'Internal server error' }, 'Could not save.')).toBe('Could not save.');
    expect(errorMessageFromBody({ message: 'Supplier is required' }, 'Could not save.')).toBe('Supplier is required');
    expect(errorMessageFromBody({ message: 'stack trace here' }, 'Could not save.', 500)).toBe('Could not save.');
  });
});
