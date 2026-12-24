import { useEffect, useMemo, useRef, useState } from 'react';
import { Boxes, CheckCircle2, Factory, Plus, Trash2 } from 'lucide-react';
import { CustomSelect } from './controls';

interface ProductOption {
  id: string;
  sku: string;
  name: string;
  base_unit_code: string;
}

interface StockBalance {
  product_id: string;
  warehouse_code: string;
  quantity: string;
}

interface ProductionMaterial {
  product_id: string;
  product_name: string;
  quantity: string;
  unit_code: string;
  unit_cost_npr: string;
  cost_npr: string;
}

interface ProductionOrder {
  id: string;
  order_number: string;
  reference: string;
  output_product_id: string;
  warehouse_code: string;
  planned_quantity: string;
  produced_quantity: string | null;
  material_cost_npr: string;
  labor_cost_npr: string;
  equipment_cost_npr: string;
  total_cost_npr: string;
  status: 'draft' | 'completed';
  notes: string;
  created_at: string;
  completed_at: string | null;
  materials: ProductionMaterial[];
}

interface MaterialDraft {
  rowId: number;
  productId: string;
  quantity: string;
}

export function ProductionPage({ accessToken }: { accessToken: string }) {
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [balances, setBalances] = useState<StockBalance[]>([]);
  const [orders, setOrders] = useState<ProductionOrder[]>([]);
  const [selectedOrderId, setSelectedOrderId] = useState('');
  const [outputProductId, setOutputProductId] = useState('');
  const [plannedQuantity, setPlannedQuantity] = useState('');
  const [warehouseCode, setWarehouseCode] = useState('MAIN');
  const [reference, setReference] = useState('');
  const [notes, setNotes] = useState('');
  const [producedQuantity, setProducedQuantity] = useState('');
  const [materials, setMaterials] = useState<MaterialDraft[]>([]);
  const [laborCostNpr, setLaborCostNpr] = useState('0.00');
  const [equipmentCostNpr, setEquipmentCostNpr] = useState('0.00');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const createRequest = useRef<{ signature: string; key: string } | null>(null);
  const completionRequest = useRef<{ signature: string; key: string } | null>(null);
  const nextRowId = useRef(0);

  const selectedOrder = orders.find((order) => order.id === selectedOrderId);
  const productsById = useMemo(() => new Map(products.map((product) => [product.id, product])), [products]);

  async function load(): Promise<void> {
    setError('');
    try {
      const responses = await Promise.all([
        apiRequest('/api/v1/catalog/products', accessToken),
        apiRequest('/api/v1/inventory/balances', accessToken),
        apiRequest('/api/v1/inventory/production-orders', accessToken),
      ]);
      const [productData, balanceData, orderData] = await Promise.all(
        responses.map((response) => response.json() as Promise<Record<string, unknown>>),
      );
      if (!responses[0].ok) throw new Error(readError(productData, 'Could not load catalog products.'));
      if (!responses[1].ok) throw new Error(readError(balanceData, 'Could not load inventory balances.'));
      if (!responses[2].ok) throw new Error(readError(orderData, 'Could not load production orders.'));

      const loadedProducts = readProducts(productData.products);
      const loadedOrders = readOrders(orderData.orders);
      setProducts(loadedProducts);
      setBalances(readBalances(balanceData.balances));
      setOrders(loadedOrders);
      setSelectedOrderId((current) => loadedOrders.some((order) => order.id === current)
        ? current
        : loadedOrders.find((order) => order.status === 'draft')?.id ?? '');
      setOutputProductId((current) => loadedProducts.some((product) => product.id === current) ? current : '');
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Manufacturing data could not be loaded.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [accessToken]);

  async function createOrder(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setMessage('');
    const payload = {
      outputProductId,
      plannedQuantity,
      warehouseCode: warehouseCode.trim(),
      reference: reference.trim(),
      notes: notes.trim(),
    };
    const signature = JSON.stringify(payload);
    const idempotencyKey = createRequest.current?.signature === signature
      ? createRequest.current.key
      : crypto.randomUUID();
    createRequest.current = { signature, key: idempotencyKey };

    try {
      const response = await apiRequest('/api/v1/inventory/production-orders', accessToken, {
        method: 'POST',
        body: JSON.stringify({ ...payload, idempotencyKey }),
      });
      const data = await response.json() as Record<string, unknown>;
      if (!response.ok) throw new Error(readError(data, 'Could not create the production order.'));
      const productionOrder = readOrder(data.productionOrder);
      setOrders((current) => [productionOrder, ...current.filter((order) => order.id !== productionOrder.id)]);
      setSelectedOrderId(productionOrder.id);
      setProducedQuantity(productionOrder.planned_quantity);
      setMaterials([newMaterialDraft()]);
      setMessage(`Production order ${productionOrder.order_number} created. Stock will change only when it is completed.`);
      createRequest.current = null;
      setReference('');
      setNotes('');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not create the production order.');
    } finally {
      setSubmitting(false);
    }
  }

  async function completeOrder(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!selectedOrder) return;
    setSubmitting(true);
    setError('');
    setMessage('');
    const payload = {
      producedQuantity,
      materials: materials.map((material) => ({
        productId: material.productId,
        quantity: material.quantity,
        unitCode: productsById.get(material.productId)?.base_unit_code ?? '',
      })),
      laborCostNpr,
      equipmentCostNpr,
    };
    const signature = JSON.stringify({ orderId: selectedOrder.id, ...payload });
    const idempotencyKey = completionRequest.current?.signature === signature
      ? completionRequest.current.key
      : crypto.randomUUID();
    completionRequest.current = { signature, key: idempotencyKey };

    try {
      const response = await apiRequest(
        `/api/v1/inventory/production-orders/${selectedOrder.id}/complete`,
        accessToken,
        { method: 'POST', body: JSON.stringify({ ...payload, idempotencyKey }) },
      );
      const data = await response.json() as Record<string, unknown>;
      if (!response.ok) throw new Error(readError(data, 'Could not complete the production order.'));
      const productionOrder = readOrder(data.productionOrder);
      setOrders((current) => current.map((order) => order.id === productionOrder.id ? productionOrder : order));
      setMessage(
        `${productionOrder.order_number} completed. ${productionOrder.produced_quantity} ${productsById.get(productionOrder.output_product_id)?.base_unit_code ?? 'units'} added to inventory.`,
      );
      completionRequest.current = null;
      await load();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Could not complete the production order.');
    } finally {
      setSubmitting(false);
    }
  }

  function newMaterialDraft(): MaterialDraft {
    nextRowId.current += 1;
    return { rowId: nextRowId.current, productId: '', quantity: '' };
  }

  const materialOptions = products.filter((product) =>
    product.id !== selectedOrder?.output_product_id &&
    !materials.some((material) => material.productId === product.id),
  );
  const completeReady = Boolean(
    selectedOrder?.status === 'draft' &&
    producedQuantity &&
    materials.length > 0 &&
    materials.every((material) => material.productId && material.quantity),
  );

  return (
    <section className="preview-page manufacturing-page" aria-label="Manufacturing production">
      <header className="page-title-row">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> INVENTORY & PRODUCTION</div>
          <h1>Manufacturing</h1>
          <p>Track a production run from stocked materials through actual labor and equipment costs to finished inventory.</p>
        </div>
      </header>

      {error && <p className="live-form-message error" role="alert">{error}</p>}
      {message && <p className="live-form-message success" role="status">{message}</p>}

      <section className="production-intro panel">
        <div className="production-intro-icon"><Factory size={20} /></div>
        <div>
          <h2>Stock is posted only when production is completed</h2>
          <p>Materials are valued at their current inventory average cost. Enter actual labor and equipment costs for this run; the combined cost is capitalized into finished-product inventory.</p>
        </div>
      </section>

      <form className="transaction-form panel production-order-form" onSubmit={(event) => void createOrder(event)}>
        <div className="live-form-heading">
          <span className="metric-icon metric-icon-stock"><Plus size={18} /></span>
          <div><h2>Start a production order</h2><p>Creating a draft does not consume stock or add finished goods.</p></div>
        </div>
        <div className="production-order-fields">
          <label>
            Finished product
            <CustomSelect required value={outputProductId} onChange={(event) => setOutputProductId(event.target.value)}>
              <option value="">Select a catalog product</option>
              {products.map((product) => (
                <option key={product.id} value={product.id}>{product.sku} · {product.name}</option>
              ))}
            </CustomSelect>
          </label>
          <label>Planned output quantity
            <input aria-label="Planned output quantity" required type="number" min="0.0001" step="0.0001" value={plannedQuantity} onChange={(event) => setPlannedQuantity(event.target.value)} />
          </label>
          <label>Warehouse
            <input required maxLength={40} value={warehouseCode} onChange={(event) => setWarehouseCode(event.target.value)} />
          </label>
          <label>Reference (optional)
            <input maxLength={120} value={reference} onChange={(event) => setReference(event.target.value)} />
          </label>
        </div>
        <label className="production-notes">Production notes (optional)
          <textarea maxLength={1000} rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
        </label>
        <button className="primary-action" type="submit" disabled={submitting || loading || !products.length}>
          <Plus size={14} /> Create production order
        </button>
        {!loading && products.length === 0 && <p className="production-hint">Add finished products and materials to the catalog before starting production.</p>}
      </form>

      {selectedOrder?.status === 'draft' && (
        <form className="transaction-form panel production-completion-form" onSubmit={(event) => void completeOrder(event)}>
          <div className="live-form-heading">
            <span className="metric-icon metric-icon-sales"><CheckCircle2 size={18} /></span>
            <div>
              <h2>Complete {selectedOrder.order_number}</h2>
              <p>Finished output cannot exceed the planned quantity. Every consumed product must have sufficient stock in {selectedOrder.warehouse_code}.</p>
            </div>
          </div>
          <div className="production-order-fields production-completion-summary">
            <label>Finished product
              <input readOnly value={`${productsById.get(selectedOrder.output_product_id)?.sku ?? ''} · ${productsById.get(selectedOrder.output_product_id)?.name ?? 'Unknown product'}`} />
            </label>
            <label>Planned quantity
              <input readOnly value={`${selectedOrder.planned_quantity} ${productsById.get(selectedOrder.output_product_id)?.base_unit_code ?? ''}`} />
            </label>
            <label>Actual output quantity
              <input aria-label="Actual output quantity" required type="number" min="0.0001" max={selectedOrder.planned_quantity} step="0.0001" value={producedQuantity} onChange={(event) => setProducedQuantity(event.target.value)} />
            </label>
          </div>

          <div className="production-materials-heading">
            <div><h3>Actual materials consumed</h3><p>Quantities use each product’s base unit; stock is checked again atomically on save.</p></div>
            <button type="button" className="secondary-action" onClick={() => setMaterials((current) => [...current, newMaterialDraft()])} disabled={materialOptions.length === 0}>
              <Plus size={13} /> Add material
            </button>
          </div>
          {materials.map((material) => {
            const product = productsById.get(material.productId);
            const available = balances.find((balance) =>
              balance.product_id === material.productId && balance.warehouse_code === selectedOrder.warehouse_code,
            )?.quantity ?? '0.0000';
            return (
              <div className="production-material-row" key={material.rowId}>
                <label>Material product
                  <CustomSelect required value={material.productId} onChange={(event) => setMaterials((current) => current.map((item) =>
                    item.rowId === material.rowId ? { ...item, productId: event.target.value } : item,
                  ))}>
                    <option value="">Select stocked material</option>
                    {product && <option value={product.id}>{product.sku} · {product.name}</option>}
                    {materialOptions.map((option) => (
                      <option key={option.id} value={option.id}>{option.sku} · {option.name}</option>
                    ))}
                  </CustomSelect>
                </label>
                <label>Actual quantity
                  <input aria-label={`Actual quantity ${product?.name ?? 'material'}`} required type="number" min="0.0001" step="0.0001" value={material.quantity} onChange={(event) => setMaterials((current) => current.map((item) =>
                    item.rowId === material.rowId ? { ...item, quantity: event.target.value } : item,
                  ))} />
                </label>
                <div className="production-material-stock">
                  <span>{product?.base_unit_code ?? 'Unit'}</span>
                  <small>Available: {available} {product?.base_unit_code ?? ''}</small>
                </div>
                <button type="button" className="remove-line" aria-label={`Remove ${product?.name ?? 'material'} line`} onClick={() => setMaterials((current) => current.filter((item) => item.rowId !== material.rowId))}>
                  <Trash2 size={14} />
                </button>
              </div>
            );
          })}
          {materials.length === 0 && <p className="production-hint">Add at least one stocked material to record consumption.</p>}

          <div className="production-order-fields production-cost-fields">
            <label>Actual direct labor cost (NPR)
              <input aria-label="Actual direct labor cost (NPR)" required type="number" min="0" step="0.01" value={laborCostNpr} onChange={(event) => setLaborCostNpr(event.target.value)} />
            </label>
            <label>Actual equipment cost (NPR)
              <input aria-label="Actual equipment cost (NPR)" required type="number" min="0" step="0.01" value={equipmentCostNpr} onChange={(event) => setEquipmentCostNpr(event.target.value)} />
            </label>
          </div>
          <p className="production-hint">Material cost is taken from inventory average cost. Labor and equipment are recorded as actual run totals, not automatically linked to payroll or asset depreciation.</p>
          <button type="submit" className="primary-action" disabled={submitting || loading || !completeReady}>
            <CheckCircle2 size={14} /> Complete production and post inventory
          </button>
        </form>
      )}

      <section className="preview-table-panel panel production-order-history">
        <div className="preview-table-toolbar">
          <div className="preview-table-title"><h2>Production orders</h2><p>Drafts do not move inventory; completed orders show the recorded actual cost.</p></div>
          <span className="live-record-pill"><Boxes size={14} /> {orders.length} orders</span>
        </div>
        <div className="preview-table-scroll">
          <table className="preview-table">
            <thead>
              <tr><th>Order</th><th>Finished product</th><th>Planned / actual</th><th>Warehouse</th><th>Status</th><th>Material</th><th>Labor</th><th>Equipment</th><th>Total cost</th><th>Action</th></tr>
            </thead>
            <tbody>
              {orders.map((order) => {
                const product = productsById.get(order.output_product_id);
                return (
                  <tr key={order.id}>
                    <td><strong className="record-primary">{order.order_number}</strong>{order.reference && <small>{order.reference}</small>}</td>
                    <td>{product ? `${product.sku} · ${product.name}` : order.output_product_id}</td>
                    <td>{order.planned_quantity} / {order.produced_quantity ?? '—'} {product?.base_unit_code ?? ''}</td>
                    <td>{order.warehouse_code}</td>
                    <td><span className={`record-status ${order.status === 'completed' ? 'status-positive' : 'status-warning'}`}>{order.status}</span></td>
                    <td>{order.status === 'completed' ? formatNpr(order.material_cost_npr) : '—'}</td>
                    <td>{order.status === 'completed' ? formatNpr(order.labor_cost_npr) : '—'}</td>
                    <td>{order.status === 'completed' ? formatNpr(order.equipment_cost_npr) : '—'}</td>
                    <td><strong>{order.status === 'completed' ? formatNpr(order.total_cost_npr) : '—'}</strong></td>
                    <td>{order.status === 'draft'
                      ? <button className="secondary-action" type="button" onClick={() => {
                        setSelectedOrderId(order.id);
                        setProducedQuantity(order.planned_quantity);
                        setMaterials((current) => current.length ? current : [newMaterialDraft()]);
                      }}>Record actuals</button>
                      : <button className="secondary-action" type="button" onClick={() => setSelectedOrderId(order.id)}>View details</button>}
                    </td>
                  </tr>
                );
              })}
              {!loading && orders.length === 0 && <tr><td className="empty-table" colSpan={10}>No production orders yet. Create a draft to start tracking material consumption and finished output.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {selectedOrder?.status === 'completed' && (
        <section className="preview-table-panel panel production-order-details">
          <div className="preview-table-title"><h2>Actual material consumption · {selectedOrder.order_number}</h2><p>Cost is based on the inventory average at the time this order was completed.</p></div>
          <div className="preview-table-scroll">
            <table className="preview-table">
              <thead><tr><th>Material</th><th>Quantity</th><th>Unit cost</th><th>Extended cost</th></tr></thead>
              <tbody>
                {selectedOrder.materials.map((material) => (
                  <tr key={material.product_id}>
                    <td>{material.product_name}</td><td>{material.quantity} {material.unit_code}</td>
                    <td>{formatNpr(material.unit_cost_npr)}</td><td>{formatNpr(material.cost_npr)}</td>
                  </tr>
                ))}
                {!selectedOrder.materials.length && <tr><td className="empty-table" colSpan={4}>No material consumption details.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </section>
  );
}

function apiRequest(path: string, accessToken: string, options: RequestInit = {}): Promise<Response> {
  return fetch(path, {
    ...options,
    headers: {
      authorization: `Bearer ${accessToken}`,
      ...(options.body ? { 'content-type': 'application/json' } : {}),
      ...options.headers,
    },
  });
}

function readProducts(value: unknown): ProductOption[] {
  if (!Array.isArray(value)) throw new Error('The catalog returned invalid product data.');
  return value.map((item): ProductOption => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('id' in item) || typeof item.id !== 'string' ||
      !('sku' in item) || typeof item.sku !== 'string' ||
      !('name' in item) || typeof item.name !== 'string' ||
      !('base_unit_code' in item) || typeof item.base_unit_code !== 'string'
    ) {
      throw new Error('The catalog returned invalid product data.');
    }
    return { id: item.id, sku: item.sku, name: item.name, base_unit_code: item.base_unit_code };
  });
}

function readBalances(value: unknown): StockBalance[] {
  if (!Array.isArray(value)) throw new Error('Inventory returned invalid balance data.');
  return value.map((item): StockBalance => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('product_id' in item) || typeof item.product_id !== 'string' ||
      !('warehouse_code' in item) || typeof item.warehouse_code !== 'string' ||
      !('quantity' in item) || typeof item.quantity !== 'string'
    ) {
      throw new Error('Inventory returned invalid balance data.');
    }
    return { product_id: item.product_id, warehouse_code: item.warehouse_code, quantity: item.quantity };
  });
}

function readOrders(value: unknown): ProductionOrder[] {
  if (!Array.isArray(value)) throw new Error('Inventory returned invalid production data.');
  return value.map(readOrder);
}

function readOrder(value: unknown): ProductionOrder {
  if (typeof value !== 'object' || value === null) throw new Error('Inventory returned an invalid production order.');
  const order = value as Record<string, unknown>;
  const requiredTextFields = [
    'id', 'order_number', 'reference', 'output_product_id', 'warehouse_code', 'planned_quantity',
    'material_cost_npr', 'labor_cost_npr', 'equipment_cost_npr', 'total_cost_npr', 'status', 'notes',
  ] as const;
  if (
    !requiredTextFields.every((field) => typeof order[field] === 'string') ||
    (order.status !== 'draft' && order.status !== 'completed') ||
    (order.produced_quantity !== null && typeof order.produced_quantity !== 'string') ||
    typeof order.created_at !== 'string' ||
    (order.completed_at !== null && typeof order.completed_at !== 'string') ||
    !Array.isArray(order.materials) ||
    !order.materials.every(isProductionMaterial)
  ) {
    throw new Error('Inventory returned an invalid production order.');
  }
  return {
    id: order.id as string,
    order_number: order.order_number as string,
    reference: order.reference as string,
    output_product_id: order.output_product_id as string,
    warehouse_code: order.warehouse_code as string,
    planned_quantity: order.planned_quantity as string,
    produced_quantity: order.produced_quantity as string | null,
    material_cost_npr: order.material_cost_npr as string,
    labor_cost_npr: order.labor_cost_npr as string,
    equipment_cost_npr: order.equipment_cost_npr as string,
    total_cost_npr: order.total_cost_npr as string,
    status: order.status,
    notes: order.notes as string,
    created_at: order.created_at,
    completed_at: order.completed_at as string | null,
    materials: order.materials,
  };
}

function isProductionMaterial(value: unknown): value is ProductionMaterial {
  if (typeof value !== 'object' || value === null) return false;
  const material = value as Record<string, unknown>;
  return typeof material.product_id === 'string' &&
    typeof material.product_name === 'string' &&
    typeof material.quantity === 'string' &&
    typeof material.unit_code === 'string' &&
    typeof material.unit_cost_npr === 'string' &&
    typeof material.cost_npr === 'string';
}

function readError(value: Record<string, unknown>, fallback: string): string {
  if (typeof value.message === 'string') return value.message;
  if (Array.isArray(value.message) && value.message.every((item) => typeof item === 'string')) {
    return value.message.join(' ');
  }
  if (typeof value.error === 'string') return value.error;
  return fallback;
}

function formatNpr(value: string): string {
  return `NPR ${Number(value).toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
