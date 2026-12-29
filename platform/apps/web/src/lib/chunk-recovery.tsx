import { Component, lazy, type ComponentType, type ReactNode } from 'react';

const RELOAD_KEY = 'projecterp:chunk-reload-at';
export const CHUNK_RELOAD_COOLDOWN_MS = 30_000;

export function isChunkLoadError(error: unknown): boolean {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error ?? '');
  return /ChunkLoadError|Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module/i.test(message);
}

/** Reload at most once per cooldown when a deploy replaced hashed chunks. */
export function reloadForStaleChunk(now = Date.now()): boolean {
  try {
    const last = Number(window.sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (now - last < CHUNK_RELOAD_COOLDOWN_MS) return false;
    window.sessionStorage.setItem(RELOAD_KEY, String(now));
  } catch { /* storage unavailable: still recover once for this page */ }
  window.location.reload();
  return true;
}

export function installChunkRecovery() {
  window.addEventListener('error', (event) => {
    if (isChunkLoadError(event.error ?? event.message)) reloadForStaleChunk();
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (isChunkLoadError(event.reason)) reloadForStaleChunk();
  });
}

export function lazyWithChunkRecovery<T extends ComponentType<any>>(
  loader: () => Promise<{ default: T }>,
) {
  return lazy(async () => {
    try {
      return await loader();
    } catch (error) {
      if (isChunkLoadError(error)) reloadForStaleChunk();
      throw error;
    }
  });
}

export class RouteErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(error: unknown) {
    if (isChunkLoadError(error)) reloadForStaleChunk();
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <main className="route-error" role="alert">
        <h1>This page could not load</h1>
        <p>A new version may have been deployed. Reload to get the latest page.</p>
        <button type="button" className="primary-action" onClick={() => window.location.reload()}>Reload page</button>
      </main>
    );
  }
}
