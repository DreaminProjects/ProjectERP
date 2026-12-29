import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { NotificationsBell } from './NotificationsBell';

describe('NotificationsBell', () => {
  it('shows unread badge and panel items', async () => {
    const item = { id: 'n1', type: 'sale_saved', title: 'Sale saved', body: '', link: '/sales', actor_id: 'other', created_at: new Date().toISOString(), read: false };
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/stream')) return new Response(new ReadableStream({ start() {} }), { status: 200 });
      return new Response(JSON.stringify({ notifications: [item], unread: 1 }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    render(<NotificationsBell accessToken="t" currentUserId="me" />);
    expect(await screen.findByText('1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Notifications, 1 unread/ }));
    expect(await screen.findByText('Sale saved')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mark all read/ })).toBeInTheDocument();
  });
});
