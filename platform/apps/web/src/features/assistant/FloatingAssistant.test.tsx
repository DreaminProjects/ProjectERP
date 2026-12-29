import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FloatingAssistant } from './FloatingAssistant';

function mockViewport(mobile: boolean) {
  vi.stubGlobal('matchMedia', vi.fn((query: string) => ({
    matches: mobile,
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  })));
}

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({
    ok: true,
    status: 200,
    json: async () => (String(url).endsWith('/chat-status') ? { available: false } : { drafts: [] }),
  })));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('FloatingAssistant widget', () => {
  it('launcher opens the chat panel; desktop has no scanner/insights actions', async () => {
    mockViewport(false);
    render(<FloatingAssistant accessToken="token" businessName="Kalika Furniture" onOpenTool={vi.fn()} />);
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Open business assistant' }));
    expect(await screen.findByRole('dialog', { name: 'Kalika Furniture assistant' })).toBeTruthy();
    expect(screen.getByLabelText('Message the assistant')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Push to talk/ })).toBeTruthy();
    expect(await screen.findByText(/standard commands/)).toBeTruthy();
    // Krishna: scanner + insights are mobile-only, never on desktop.
    expect(screen.queryByRole('button', { name: /Scan supplier bill/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Business insights/ })).toBeNull();
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('mobile panel shows bill scanner + insights above chat and opens their views', async () => {
    mockViewport(true);
    const onOpenTool = vi.fn();
    render(<FloatingAssistant accessToken="token" businessName="Kalika Furniture" onOpenTool={onOpenTool} />);
    fireEvent.click(screen.getByRole('button', { name: 'Open business assistant' }));
    const scan = await screen.findByRole('button', { name: /Scan supplier bill/ });
    expect(screen.getByRole('button', { name: /Business insights/ })).toBeTruthy();
    fireEvent.click(scan);
    expect(onOpenTool).toHaveBeenCalledWith('scanner');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
