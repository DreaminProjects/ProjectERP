/**
 * Sign-in attempt policy, kept pure so it is unit-testable.
 *
 * Root-cause note (2026-12-29): login appeared stuck on "Waking the server"
 * while /health/ready answered in <1s. The public Render port had been
 * claimed by an internal service, so /api/v1/auth/login returned 404
 * ("Cannot POST ...") and, during the redeploy, 502s that the old code
 * retried for 75s under a waking label shown after any 3s delay. The label
 * must reflect a real health check, retries must be bounded and visible,
 * and a 404 route error must never be reported as a sleeping server.
 */

export type LoginPhase =
  | { kind: 'idle' }
  | { kind: 'signing' }
  | { kind: 'waking'; secondsLeft: number }
  | { kind: 'retrying'; secondsLeft: number };

export const LOGIN_DEADLINE_MS = 60_000;
export const LOGIN_ATTEMPT_TIMEOUT_MS = 15_000;
export const LOGIN_HEALTH_TIMEOUT_MS = 4_000;
export const LOGIN_RETRY_DELAY_MS = 3_000;

/** Only a waking/redeploying upstream is worth retrying. */
export function isRetryableLoginStatus(status: number): boolean {
  return status === 502 || status === 503 || status === 504;
}

export function isRetryableLoginError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  if (error.name === 'AbortError') return false; // user cancelled
  return /temporarily unavailable|failed to fetch|network|timed out|timeout/i.test(error.message);
}

/** Plain owner-safe message per status; 404 is a routing bug, not sleep. */
export function loginErrorMessage(status: number, retryAfterSeconds?: number): string {
  if (status === 401) return 'The business workspace, email, or password is not correct.';
  if (status === 429) {
    return retryAfterSeconds
      ? `Too many sign-in attempts. Please wait ${retryAfterSeconds} second${retryAfterSeconds === 1 ? '' : 's'} before trying again.`
      : 'Too many sign-in attempts. Please wait before trying again.';
  }
  if (status === 404 || status === 405) {
    return 'Sign-in is misrouted on the server (login route not found). Please tell support — retrying will not fix this.';
  }
  return 'Sign-in is temporarily unavailable. Please try again later.';
}

export function retryAfterSeconds(headers: Headers, bodySeconds?: unknown): number | undefined {
  if (typeof bodySeconds === 'number' && Number.isFinite(bodySeconds)) {
    return Math.max(1, Math.ceil(bodySeconds));
  }
  const header = headers.get('retry-after');
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(1, Math.ceil(seconds));
  const at = Date.parse(header);
  if (!Number.isNaN(at)) return Math.max(1, Math.ceil((at - Date.now()) / 1000));
  return undefined;
}

export function loginPhaseLabel(phase: LoginPhase): string {
  switch (phase.kind) {
    case 'waking':
      return `Waking the server… retrying for up to ${phase.secondsLeft}s`;
    case 'retrying':
      return `Server not responding… retrying for up to ${phase.secondsLeft}s`;
    case 'signing':
      return 'Signing in…';
    default:
      return 'Sign in';
  }
}

/**
 * Fetch with a hard per-attempt timeout, combined with an optional
 * user-cancel signal. A timeout is reported as a retryable error; a user
 * cancel stays an AbortError so callers never retry it.
 */
export async function fetchWithTimeout(
  doFetch: (signal: AbortSignal) => Promise<Response>,
  timeoutMs: number,
  cancelSignal?: AbortSignal,
): Promise<Response> {
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  const onCancel = () => controller.abort();
  cancelSignal?.addEventListener('abort', onCancel, { once: true });
  try {
    return await doFetch(controller.signal);
  } catch (error) {
    if (timedOut && !(cancelSignal?.aborted)) {
      throw new Error('Sign-in request timed out.');
    }
    throw error;
  } finally {
    clearTimeout(timer);
    cancelSignal?.removeEventListener('abort', onCancel);
  }
}
