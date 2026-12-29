// Access tokens live 15 minutes. Without this, a page left open during a
// pitch shows raw "Invalid or expired access token" banners. On a 401 from
// any business API we silently refresh once (httpOnly refresh cookie) and
// retry the original request with the new token; App listens for the session
// event to update its state. Login/refresh calls themselves are never retried.
let installed = false;
let refreshing: Promise<string | null> | null = null;

export function installAuthRefresh(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const originalFetch = window.fetch.bind(window);

  const refresh = (): Promise<string | null> => {
    refreshing ??= originalFetch('/api/v1/auth/refresh', { method: 'POST', credentials: 'include' })
      .then(async (response) => {
        if (!response.ok) return null;
        const session = await response.json().catch(() => null) as
          { accessToken?: string; user?: unknown } | null;
        if (!session?.accessToken) return null;
        window.dispatchEvent(new CustomEvent('projecterp:session', { detail: session }));
        return session.accessToken;
      })
      .catch(() => null)
      .finally(() => { refreshing = null; });
    return refreshing;
  };

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const response = await originalFetch(input, init);
    const isBusinessApi = url.includes('/api/') && !url.includes('/api/v1/auth/');
    if (response.status !== 401 || !isBusinessApi) return response;
    const token = await refresh();
    if (!token) {
      window.dispatchEvent(new CustomEvent('projecterp:session-expired'));
      return response;
    }
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    headers.set('authorization', `Bearer ${token}`);
    if (input instanceof Request) {
      return originalFetch(new Request(input, { headers }));
    }
    return originalFetch(input, { ...init, headers });
  };
}
