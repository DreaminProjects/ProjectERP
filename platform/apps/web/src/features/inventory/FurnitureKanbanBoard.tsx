import { useEffect, useState } from 'react';
import { ArrowRight, CalendarDays, Hammer, RefreshCw } from 'lucide-react';
import { apiFetch, errorMessage } from '../../lib/api-client';
import { ErrorState, showToast } from '../../components/ui-states';

interface CustomOrder {
  id: string;
  order_number: string;
  title: string;
  item_category: string;
  quantity: number;
  assigned_to: string;
  status: string;
  quoted_price_npr: string;
  deposit_npr: string;
  due_date: string | null;
  party_name?: string;
}

const KANBAN_COLUMNS: { id: string; label: string; next?: string }[] = [
  { id: 'quoted', label: 'Quoted', next: 'confirmed' },
  { id: 'confirmed', label: 'Confirmed', next: 'in_production' },
  { id: 'in_production', label: 'In Production', next: 'finishing' },
  { id: 'finishing', label: 'Finishing', next: 'ready' },
  { id: 'ready', label: 'Ready', next: 'delivered' },
  { id: 'delivered', label: 'Delivered' },
];

function formatNpr(val: string | number): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 'Rs. 0.00';
  return `Rs. ${num.toLocaleString('en-NP', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
}

export function FurnitureKanbanBoard({ accessToken }: { accessToken: string }) {
  const [orders, setOrders] = useState<CustomOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [updatingId, setUpdatingId] = useState<string | null>(null);

  async function loadOrders(): Promise<void> {
    setLoading(true);
    setError('');
    try {
      const response = await apiFetch('/api/v1/inventory/custom-orders', {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) throw new Error('Could not load custom orders.');
      const payload = (await response.json()) as { orders?: CustomOrder[] };
      setOrders(Array.isArray(payload.orders) ? payload.orders : []);
    } catch (err) {
      setError(errorMessage(err, 'Could not load custom orders.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadOrders();
  }, [accessToken]);

  async function moveStage(orderId: string, nextStatus: string): Promise<void> {
    setUpdatingId(orderId);
    setError('');
    try {
      const response = await apiFetch(`/api/v1/inventory/custom-orders/${orderId}`, {
        method: 'PATCH',
        headers: {
          authorization: `Bearer ${accessToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ status: nextStatus }),
      });
      if (!response.ok) throw new Error('Could not update order stage.');
      setOrders((current) =>
        current.map((order) => (order.id === orderId ? { ...order, status: nextStatus } : order)),
      );
    } catch (err) {
      showToast('error', errorMessage(err, 'Could not update order stage.'));
    } finally {
      setUpdatingId(null);
    }
  }

  return (
    <section className="kanban-wrap" aria-label="Furniture production Kanban board">
      <div className="kanban-head">
        <div>
          <h2>Workshop & delivery Kanban</h2>
          <p>Move custom furniture orders from quote to delivery with deposit and due-date visibility.</p>
        </div>
        <button type="button" className="secondary-action" onClick={() => void loadOrders()} disabled={loading}>
          <RefreshCw size={13} className={loading ? 'spin' : ''} /> Refresh
        </button>
      </div>

      {error && <ErrorState title="This needs attention" description={error} onRetry={() => void loadOrders()} />}

      <div className="kanban-board">
        {KANBAN_COLUMNS.map((col) => {
          const colOrders = orders.filter((order) => order.status === col.id);
          return (
            <div className="kanban-col" key={col.id}>
              <div className="kanban-col-head">
                <strong>{col.label}</strong>
                <span className="queue-count">{colOrders.length}</span>
              </div>
              <div className="kanban-cards">
                {colOrders.length === 0 ? (
                  <div className="kanban-empty">No orders</div>
                ) : (
                  colOrders.map((order) => {
                    const due = Math.max(0, Number(order.quoted_price_npr || 0) - Number(order.deposit_npr || 0));
                    return (
                      <article className="kanban-card" key={order.id}>
                        <div className="kanban-card-top">
                          <span className="kanban-order-num">{order.order_number}</span>
                          <span className="kanban-qty">×{order.quantity}</span>
                        </div>
                        <strong>{order.title}</strong>
                        <p className="kanban-meta">
                          <Hammer size={11} /> {order.item_category.replaceAll('_', ' ')}
                          {order.assigned_to ? ` · ${order.assigned_to}` : ''}
                        </p>
                        {order.due_date && (
                          <p className="kanban-meta">
                            <CalendarDays size={11} /> Due {order.due_date}
                          </p>
                        )}
                        <div className="kanban-money">
                          <span>Quote: {formatNpr(order.quoted_price_npr)}</span>
                          <span className={due > 0 ? 'due-pill' : 'paid-pill'}>
                            {due > 0 ? `Bal ${formatNpr(due)}` : 'Paid'}
                          </span>
                        </div>
                        {col.next && (
                          <button
                            type="button"
                            className="kanban-advance-btn"
                            disabled={updatingId === order.id}
                            onClick={() => void moveStage(order.id, col.next!)}
                          >
                            Move to {col.next.replaceAll('_', ' ')} <ArrowRight size={12} />
                          </button>
                        )}
                      </article>
                    );
                  })
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
