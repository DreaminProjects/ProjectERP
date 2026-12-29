/**
 * One place that turns any API failure into a sentence a shop owner can act on.
 *
 * The backend speaks three dialects today: Nest `{ statusCode, message, error }`
 * (message may be a string[] from class-validator), the gateway `{ error, message }`,
 * and plain network failures (including the free-tier backend waking from sleep).
 * Postel's law: be liberal in what we accept, conservative in what we show —
 * never surface a raw status code or stack-shaped string to the user.
 */

export interface ApiError {
  /** Human sentence, safe to render. */
  message: string;
  status: number | null;
  /** True when retrying the same action may succeed (network, 429, 5xx). */
  retryable: boolean;
}

const STATUS_MESSAGES: Record<number, string> = {
  400: 'Some details were not accepted. Check the highlighted fields and try again.',
  401: 'Your sign-in session has expired. Sign in again to continue.',
  403: 'You do not have access to do this. Ask the workspace owner if you need it.',
  404: 'That record could not be found. It may have been removed.',
  409: 'This conflicts with a record that already exists. Refresh and try again.',
  413: 'That file or request is too large. Use a smaller file and try again.',
  422: 'Some details were not accepted. Check the highlighted fields and try again.',
  429: 'Too many attempts. Wait a moment, then try again.',
};

function extractServerMessage(body: unknown): string {
  if (typeof body !== 'object' || body === null) return '';
  const record = body as Record<string, unknown>;
  const message = record.message;
  if (Array.isArray(message)) {
    const parts = message.filter((item): item is string => typeof item === 'string' && item.trim() !== '');
    if (parts.length > 0) return parts.join(' ');
  }
  if (typeof message === 'string' && message.trim() !== '') return message.trim();
  // Gateway dialect: { error: 'Authentication required' } with no message field.
  if (typeof record.error === 'string' && record.error.trim() !== '' && record.error !== 'Bad Request') {
    return record.error.trim();
  }
  return '';
}

/** Parse a non-ok Response into an ApiError. Consumes the body once. */
export async function parseApiError(response: Response, fallback?: string): Promise<ApiError> {
  const body: unknown = await response.json().catch(() => undefined);
  return apiErrorFromBody(response.status, body, fallback);
}

export function apiErrorFromBody(status: number, body: unknown, fallback?: string): ApiError {
  const serverMessage = extractServerMessage(body);
  const retryable = status === 429 || status >= 500;
  if (status >= 500) {
    // 5xx text is for logs, not owners. The backend may also be waking up.
    return {
      message: fallback ?? 'The service is temporarily unavailable. Wait a few seconds and try again.',
      status,
      retryable,
    };
  }
  return {
    message: serverMessage || STATUS_MESSAGES[status] || fallback || 'The request could not be completed.',
    status,
    retryable,
  };
}

/** Wrap a thrown value (fetch rejection, Error, anything) as an ApiError. */
export function toApiError(error: unknown, fallback?: string): ApiError {
  if (error instanceof TypeError) {
    // fetch() rejects with TypeError on network failure / offline / DNS.
    return {
      message: 'Could not reach the service. Check your connection and try again.',
      status: null,
      retryable: true,
    };
  }
  if (error instanceof Error && error.message.trim() !== '') {
    // Never pass raw transport/status text through to the owner.
    if (/request failed \(\d+\)|\(http \d+\)|econnrefused|failed to fetch|internal server error/i.test(error.message)) {
      return {
        message: fallback ?? 'The service is temporarily unavailable. Wait a few seconds and try again.',
        status: null,
        retryable: true,
      };
    }
    return { message: error.message, status: null, retryable: false };
  }
  return { message: fallback ?? 'The request could not be completed.', status: null, retryable: false };
}

/** Convenience for existing `throw new Error(...)` call sites. */
export async function throwApiError(response: Response, fallback?: string): Promise<never> {
  const parsed = await parseApiError(response, fallback);
  throw new Error(parsed.message);
}
