import { describe, expect, it, vi } from 'vitest';
import {
  fetchWithTimeout,
  isRetryableLoginError,
  isRetryableLoginStatus,
  loginErrorMessage,
  loginPhaseLabel,
  retryAfterSeconds,
} from './login-flow';

describe('login retry policy', () => {
  it('retries only waking-upstream statuses, never 401/404/429', () => {
    expect([502, 503, 504].map(isRetryableLoginStatus)).toEqual([true, true, true]);
    expect([200, 400, 401, 404, 405, 429, 500].map(isRetryableLoginStatus)).toEqual([
      false, false, false, false, false, false, false,
    ]);
  });

  it('404 route error is named as misrouting, not a sleeping server', () => {
    expect(loginErrorMessage(404)).toContain('misrouted');
    expect(loginErrorMessage(404)).not.toContain('temporarily unavailable');
    expect(loginErrorMessage(401)).toContain('not correct');
    expect(loginErrorMessage(429, 30)).toContain('wait 30 seconds');
    expect(loginErrorMessage(503)).toContain('temporarily unavailable');
  });

  it('reads Retry-After from body first, then header', () => {
    expect(retryAfterSeconds(new Headers({ 'retry-after': '9' }), 30)).toBe(30);
    expect(retryAfterSeconds(new Headers({ 'retry-after': '9' }))).toBe(9);
    expect(retryAfterSeconds(new Headers())).toBeUndefined();
  });

  it('waking label only comes from a waking/retrying phase with countdown', () => {
    expect(loginPhaseLabel({ kind: 'signing' })).toBe('Signing in…');
    expect(loginPhaseLabel({ kind: 'waking', secondsLeft: 42 })).toContain('42s');
    expect(loginPhaseLabel({ kind: 'idle' })).toBe('Sign in');
  });

  it('network/timeout errors retry; user cancel never does', () => {
    expect(isRetryableLoginError(new Error('Failed to fetch'))).toBe(true);
    expect(isRetryableLoginError(new Error('Sign-in request timed out.'))).toBe(true);
    const abort = new Error('aborted');
    abort.name = 'AbortError';
    expect(isRetryableLoginError(abort)).toBe(false);
  });
});

describe('fetchWithTimeout', () => {
  it('bounds a hanging attempt with a retryable timeout error', async () => {
    vi.useFakeTimers();
    const hanging = fetchWithTimeout(
      (signal) => new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      }),
      15_000,
    );
    const assertion = expect(hanging).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(15_000);
    await assertion;
    vi.useRealTimers();
  });

  it('user cancel stays an AbortError', async () => {
    const cancel = new AbortController();
    const pending = fetchWithTimeout(
      (signal) => new Promise<Response>((_resolve, reject) => {
        signal.addEventListener('abort', () => {
          const error = new Error('aborted');
          error.name = 'AbortError';
          reject(error);
        });
      }),
      15_000,
      cancel.signal,
    );
    const assertion = expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    cancel.abort();
    await assertion;
  });
});
