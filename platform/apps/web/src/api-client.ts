import { apiErrorFromBody, parseApiError, toApiError } from './api-error';

/**
 * The one API client for the whole web app.
 *
 * Every page used to hand-roll fetch + `data.message` parsing (four duplicate
 * `apiRequest` helpers, 18 direct fetch sites), which is how raw
 * "Request failed (500)" text reached shop owners. Now: callers get either a
 * successful Response or a thrown ApiClientError whose message is already a
 * plain, owner-safe sentence (see api-error.ts). 5xx bodies are never shown.
 *
 * `apiFetchRaw` exists only for the few flows that must branch on status
 * themselves (login captcha/429 handling, billing admin, tolerant overview
 * loads). It still goes through this module so there is exactly one place
 * that talks to the network.
 */

export class ApiClientError extends Error {
  readonly status: number | null;
  readonly retryable: boolean;

  constructor(message: string, status: number | null, retryable: boolean) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.retryable = retryable;
  }
}

export interface ApiFetchOptions extends RequestInit {
  accessToken?: string;
  /** Plain sentence shown instead of the generic one when the call fails. */
  fallback?: string;
}

function buildInit(options: ApiFetchOptions): RequestInit {
  const { accessToken, fallback: _fallback, headers, ...init } = options;
  // Plain-object headers stay plain (callers/tests can read them); Headers
  // instances and tuple arrays are normalised through Headers.
  if (!headers || (!(headers instanceof Headers) && !Array.isArray(headers))) {
    const merged: Record<string, string> = { ...((headers ?? {}) as Record<string, string>) };
    const has = (name: string) => Object.keys(merged).some((key) => key.toLowerCase() === name);
    if (accessToken && !has('authorization')) merged.authorization = `Bearer ${accessToken}`;
    if (typeof init.body === 'string' && !has('content-type')) merged['content-type'] = 'application/json';
    return { ...init, headers: merged };
  }
  const merged = new Headers(headers);
  if (accessToken && !merged.has('authorization')) merged.set('authorization', `Bearer ${accessToken}`);
  if (typeof init.body === 'string' && !merged.has('content-type')) {
    merged.set('content-type', 'application/json');
  }
  return { ...init, headers: merged };
}

/** Raw fetch through the client; caller handles non-ok statuses itself. */
export function apiFetchRaw(path: string, options: ApiFetchOptions = {}): Promise<Response> {
  return fetch(path, buildInit(options));
}

/**
 * Fetch that resolves only on success. Non-ok responses and network failures
 * throw ApiClientError with a plain message — never a raw status or 5xx body.
 */
export async function apiFetch(path: string, options: ApiFetchOptions = {}): Promise<Response> {
  let response: Response;
  try {
    response = await apiFetchRaw(path, options);
  } catch (error) {
    const parsed = toApiError(error, options.fallback);
    throw new ApiClientError(parsed.message, parsed.status, parsed.retryable);
  }
  if (!response.ok) {
    const parsed = await parseApiError(response, options.fallback);
    throw new ApiClientError(parsed.message, parsed.status, parsed.retryable);
  }
  return response;
}

/** Signature-compatible replacement for the four duplicate page helpers. */
export function apiRequest(
  path: string,
  accessToken: string,
  options: RequestInit & { fallback?: string } = {},
): Promise<Response> {
  return apiFetch(path, { ...options, accessToken });
}

/** Fetch + JSON parse in one step; throws ApiClientError on failure. */
export async function apiJson<T>(path: string, options: ApiFetchOptions = {}): Promise<T> {
  const response = await apiFetch(path, options);
  return (await response.json()) as T;
}

const RAW_ERROR_PATTERN = /request failed \(\d+\)|\(http \d+\)|http \d{3}\b|econnrefused|econnreset|etimedout|failed to fetch|networkerror|internal server error/i;

/** True when a message looks like raw transport/server text, not owner copy. */
export function isRawErrorMessage(message: string): boolean {
  return RAW_ERROR_PATTERN.test(message);
}

/**
 * Plain message for any thrown value. Raw status/transport text is replaced
 * with the fallback so it can never reach the screen.
 */
export function errorMessage(error: unknown, fallback = 'The request could not be completed.'): string {
  const parsed = toApiError(error, fallback);
  return isRawErrorMessage(parsed.message) ? fallback : parsed.message;
}

/**
 * Plain message from an already-parsed error body (legacy call sites that
 * read the JSON themselves). Without a status we cannot trust a 5xx body, so
 * raw-looking text falls back; with a status, api-error rules apply.
 */
export function errorMessageFromBody(body: unknown, fallback: string, status?: number): string {
  if (typeof status === 'number') return apiErrorFromBody(status, body, fallback).message;
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const candidate =
    typeof record.message === 'string'
      ? record.message
      : Array.isArray(record.message)
        ? record.message.filter((item): item is string => typeof item === 'string').join(' ')
        : typeof record.error === 'string' && record.error !== 'Bad Request'
          ? record.error
          : '';
  if (!candidate.trim() || isRawErrorMessage(candidate)) return fallback;
  return candidate.trim();
}
