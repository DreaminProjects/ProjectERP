import { describe, expect, it } from 'vitest';
import { apiErrorFromBody, parseApiError, toApiError } from './api-error';

describe('apiErrorFromBody', () => {
  it('reads the Nest dialect with a string message', () => {
    const result = apiErrorFromBody(400, { statusCode: 400, message: 'Quantity must be positive', error: 'Bad Request' });
    expect(result.message).toBe('Quantity must be positive');
    expect(result.retryable).toBe(false);
  });

  it('joins class-validator message arrays', () => {
    const result = apiErrorFromBody(400, { message: ['email must be an email', 'password is too short'] });
    expect(result.message).toBe('email must be an email password is too short');
  });

  it('reads the gateway dialect with only an error field', () => {
    const result = apiErrorFromBody(401, { error: 'Authentication required' });
    expect(result.message).toBe('Authentication required');
  });

  it('never shows raw 5xx text to the owner and marks it retryable', () => {
    const result = apiErrorFromBody(502, { message: 'connect ECONNREFUSED 10.0.0.1:3002' });
    expect(result.message).not.toContain('ECONNREFUSED');
    expect(result.retryable).toBe(true);
  });

  it('falls back to a plain sentence per status', () => {
    expect(apiErrorFromBody(403, undefined).message).toContain('do not have access');
    expect(apiErrorFromBody(429, {}).retryable).toBe(true);
    expect(apiErrorFromBody(404, null).message).toContain('could not be found');
  });
});

describe('parseApiError / toApiError', () => {
  it('parses a Response body once', async () => {
    const response = new Response(JSON.stringify({ message: 'Slug already taken' }), { status: 409 });
    const result = await parseApiError(response);
    expect(result.message).toBe('Slug already taken');
    expect(result.status).toBe(409);
  });

  it('survives a non-JSON body', async () => {
    const response = new Response('<html>Bad Gateway</html>', { status: 502 });
    const result = await parseApiError(response);
    expect(result.message).toContain('temporarily unavailable');
  });

  it('maps fetch network failures to a connection message', () => {
    const result = toApiError(new TypeError('Failed to fetch'));
    expect(result.message).toContain('Check your connection');
    expect(result.retryable).toBe(true);
  });
});
