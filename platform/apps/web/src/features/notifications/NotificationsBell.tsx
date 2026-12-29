import { useCallback, useEffect, useRef, useState } from 'react';
import { Bell, CheckCheck } from 'lucide-react';
import { apiFetch } from '../../lib/api-client';
import { showToast } from '../../components/ui-states';

export interface AppNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string;
  actor_id: string | null;
  created_at: string;
  read: boolean;
}

/**
 * Realtime notifications bell. Primary transport is Server-Sent Events
 * (fetch-stream so the Bearer token can be sent); if the stream drops it
 * reconnects with exponential backoff + jitter, stops on 401, and polls with a circuit-breaker cool-down on 503/504.
 */
export function NotificationsBell({ accessToken, currentUserId }: { accessToken: string; currentUserId: string }) {
  const [items, setItems] = useState<AppNotification[]>([]);
  const [open, setOpen] = useState(false);
  const seenRef = useRef<Set<string>>(new Set());
  const firstLoadRef = useRef(true);
  const unread = items.filter((item) => !item.read).length;

  const load = useCallback(async (): Promise<number> => {
    try {
      const response = await apiFetch('/api/v1/inventory/notifications', { accessToken });
      if (!response.ok) return response.status;
      const data = await response.json() as { notifications: AppNotification[] };
      data.notifications.forEach((item) => seenRef.current.add(item.id));
      firstLoadRef.current = false;
      setItems(data.notifications);
      return 200;
    } catch { return 0; }
  }, [accessToken]);

  useEffect(() => {
    let cancelled = false;
    let failures = 0;
    let timer: number | undefined;
    const controller = new AbortController();
    const backoff = () => Math.min(60_000, 2_000 * 2 ** failures) + Math.random() * 1_000;
    const schedulePoll = (delay: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { void poll(); }, delay);
    };
    async function poll() {
      if (cancelled || document.hidden) { schedulePoll(30_000); return; }
      const status = await load();
      if (cancelled || status === 401) return; // expired session: stop, never spam
      if (status === 200) { failures = 0; schedulePoll(30_000); }
      else { failures += 1; schedulePoll(backoff()); } // circuit-breaker style cool-down
    }
    async function connect() {
      while (!cancelled) {
        let status = 0;
        try {
          const response = await fetch('/api/v1/inventory/notifications/stream', {
            headers: { authorization: `Bearer ${accessToken}`, accept: 'text/event-stream' },
            signal: controller.signal,
          });
          status = response.status;
          if (status === 401) return;
          if (!response.ok || !response.body) throw new Error('stream unavailable');
          failures = 0;
          const reader = response.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          for (;;) {
            const { done, value } = await reader.read();
            if (done || cancelled) break;
            buffer += decoder.decode(value, { stream: true });
            const chunks = buffer.split('\n\n');
            buffer = chunks.pop() ?? '';
            for (const chunk of chunks) {
              const dataLine = chunk.split('\n').find((line) => line.startsWith('data:'));
              if (!chunk.includes('event: notification') || !dataLine) continue;
              const item = JSON.parse(dataLine.slice(5)) as AppNotification;
              if (seenRef.current.has(item.id)) continue;
              seenRef.current.add(item.id);
              setItems((current) => [item, ...current].slice(0, 50));
              if (!firstLoadRef.current && item.actor_id !== currentUserId) {
                showToast('info', item.body ? `${item.title} — ${item.body}` : item.title);
              }
            }
          }
        } catch { if (cancelled) return; }
        failures += 1;
        await new Promise((resolve) => setTimeout(resolve, backoff()));
        if (!cancelled && status !== 401) void poll();
      }
    }
    void poll();
    void connect();
    return () => { cancelled = true; controller.abort(); window.clearTimeout(timer); };
  }, [accessToken, currentUserId, load]);

  const markRead = async (item: AppNotification) => {
    setItems((current) => current.map((entry) => entry.id === item.id ? { ...entry, read: true } : entry));
    await apiFetch(`/api/v1/inventory/notifications/${item.id}/read`, { accessToken, method: 'POST' }).catch(() => undefined);
    if (item.link) window.location.assign(item.link);
  };
  const markAll = async () => {
    setItems((current) => current.map((entry) => ({ ...entry, read: true })));
    await apiFetch('/api/v1/inventory/notifications/read-all', { accessToken, method: 'POST' }).catch(() => undefined);
  };

  return (
    <div className="notifications-wrap">
      <button type="button" className="notifications-bell" aria-label={`Notifications${unread ? `, ${unread} unread` : ''}`}
        aria-haspopup="menu" aria-expanded={open} onClick={() => { setOpen((value) => !value); if (!open) void load(); }}>
        <Bell size={18} aria-hidden="true" />
        {unread > 0 && <span className="notifications-badge">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="notifications-panel" role="menu" aria-label="Notifications">
          <div className="notifications-head">
            <strong>Notifications</strong>
            <button type="button" onClick={() => void markAll()}><CheckCheck size={14} /> Mark all read</button>
          </div>
          {items.length === 0
            ? <p className="notifications-empty">No notifications yet. Sales, payments, stock and follow-ups will appear here.</p>
            : items.map((item) => (
              <button key={item.id} type="button" role="menuitem"
                className={`notifications-item${item.read ? '' : ' unread'}`}
                onClick={() => void markRead(item)}>
                <strong>{item.title}</strong>
                {item.body && <span>{item.body}</span>}
                <small>{new Date(item.created_at).toLocaleString('en-NP', { timeZone: 'Asia/Kathmandu' })}</small>
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
