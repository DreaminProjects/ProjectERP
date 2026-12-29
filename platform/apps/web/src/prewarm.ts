// The API runs on a free Render instance that sleeps after ~15 idle
// minutes; the first request then waits for the container to wake
// (often 30-60s). Fire a cheap health ping as soon as any public page
// loads so the wake happens while the owner reads/types, not after
// they press Sign in. Fire-and-forget: failures are silent.
let started = false;

export function prewarmApi(): void {
  if (started || typeof fetch !== 'function') return;
  started = true;
  try {
    void fetch('/health/live', { credentials: 'omit', keepalive: true }).catch(() => undefined);
  } catch {
    // Prewarm is best-effort only.
  }
}
