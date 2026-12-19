import { useEffect, useMemo, useState } from 'react';
import { Boxes, CheckCircle2, Eye, Hammer, PackagePlus, Plus, Sparkles, Trash2, X } from 'lucide-react';
import { PartySelectorWithCreate, type InlineNewParty, type PartyOption } from './PartySelectorWithCreate';

const ITEM_CATEGORIES = [
  { value: 'wardrobe', label: 'Wardrobe / Cupboard' },
  { value: 'bed', label: 'Bed Frame' },
  { value: 'dining_table', label: 'Dining Table' },
  { value: 'sofa', label: 'Sofa Set' },
  { value: 'desk', label: 'Office / Study Desk' },
  { value: 'door', label: 'Door / Frame' },
  { value: 'cabinet', label: 'Kitchen / Wall Cabinet' },
  { value: 'other', label: 'Custom Piece' },
] as const;

const MATERIAL_TYPE_OPTIONS = [
  { value: 'solid_wood', label: 'Solid Wood' },
  { value: 'plywood_board', label: 'Plywood / MDF' },
  { value: 'laminate_veneer', label: 'Laminate / Veneer' },
  { value: 'fabric_foam', label: 'Fabric & Foam' },
  { value: 'hardware', label: 'Hardware & Fittings' },
  { value: 'polish_adhesive', label: 'Polish & Adhesive' },
  { value: 'glass_stone', label: 'Glass / Stone' },
  { value: 'other', label: 'Other' },
] as const;

const ORDER_STATUS_OPTIONS = [
  { value: 'quoted', label: 'Quoted' },
  { value: 'confirmed', label: 'Confirmed' },
  { value: 'in_production', label: 'In production' },
  { value: 'finishing', label: 'Finishing' },
  { value: 'ready', label: 'Ready' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'cancelled', label: 'Cancelled' },
] as const;

interface ProductOption {
  id: string;
  sku: string;
  name: string;
  base_unit_code: string;
  expected_cost_npr: string;
}

interface StockBalance {
  product_id: string;
  warehouse_code: string;
  quantity: string;
}

interface MaterialLine {
  materialType: string;
  productId: string;
  materialName: string;
  unitCode: string;
  requiredQuantity: string;
  estimatedUnitCostNpr: string;
  predicted: boolean;
  predictionNote: string;
  availableStock?: string;
  shortageQuantity?: string;
}

interface CustomOrderSummary {
  id: string;
  order_number: string;
  party_id: string;
  party_name: string;
  party_phone: string;
  title: string;
  item_category: string;
  quantity: number;
  length_ft: string | null;
  width_ft: string | null;
  height_ft: string | null;
  material_types: string[];
  specifications: string;
  assigned_to: string;
  status: string;
  warehouse_code: string;
  quoted_price_npr: string;
  deposit_npr: string;
  balance_npr: string;
  estimated_material_cost_npr: string;
  due_date: string | null;
  notes: string;
  material_count: number;
  shortage_count: number;
  created_at: string;
}

interface CustomOrderDetail extends CustomOrderSummary {
  materials: {
    id: string;
    material_type: string;
    product_id: string | null;
    material_name: string;
    unit_code: string;
    required_quantity: string;
    issued_quantity: string;
    remaining_quantity: string;
    estimated_unit_cost_npr: string | null;
    predicted: boolean;
    prediction_note: string;
    available_stock: string;
    shortage_quantity: string;
  }[];
}

interface ForecastItem {
  material_type: string;
  product_id: string;
  material_name: string;
  unit_code: string;
  warehouse_code: string;
  total_required: string;
  total_issued: string;
  remaining_needed: string;
  available_stock: string;
  shortage_quantity: string;
  order_count: number;
}

export function WorkshopPage({ accessToken, title }: { accessToken: string; title: string }) {
  const [customers, setCustomers] = useState<PartyOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [balances, setBalances] = useState<StockBalance[]>([]);
  const [orders, setOrders] = useState<CustomOrderSummary[]>([]);
  const [forecast, setForecast] = useState<ForecastItem[]>([]);
  const [selectedOrder, setSelectedOrder] = useState<CustomOrderDetail | null>(null);

  const [partyId, setPartyId] = useState('');
  const [inlineCustomer, setInlineCustomer] = useState<InlineNewParty | null>(null);
  const [orderTitle, setOrderTitle] = useState('');
  const [itemCategory, setItemCategory] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [lengthFt, setLengthFt] = useState('');
  const [widthFt, setWidthFt] = useState('');
  const [heightFt, setHeightFt] = useState('');
  const [wastagePercent, setWastagePercent] = useState('10');
  const [materialTypes, setMaterialTypes] = useState<string[]>([]);
  const [specifications, setSpecifications] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [warehouseCode, setWarehouseCode] = useState('MAIN');
  const [quotedPriceNpr, setQuotedPriceNpr] = useState('0');
  const [depositNpr, setDepositNpr] = useState('0');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [materials, setMaterials] = useState<MaterialLine[]>([]);

  const [statusFilter, setStatusFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [predicting, setPredicting] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [updatingOrder, setUpdatingOrder] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [predictionBasisText, setPredictionBasisText] = useState('');

  async function load(): Promise<void> {
    setError('');
    try {
      const [partyRes, productRes, balanceRes, orderRes, forecastRes] = await Promise.all([
        apiRequest('/api/v1/inventory/parties', accessToken),
        apiRequest('/api/v1/catalog/products', accessToken),
        apiRequest('/api/v1/inventory/balances', accessToken),
        apiRequest('/api/v1/inventory/custom-orders', accessToken),
        apiRequest('/api/v1/inventory/custom-orders/material-forecast', accessToken),
      ]);
      const [partyData, productData, balanceData, orderData, forecastData] = await Promise.all([
        partyRes.json() as Promise<Record<string, unknown>>,
        productRes.json() as Promise<Record<string, unknown>>,
        balanceRes.json() as Promise<Record<string, unknown>>,
        orderRes.json() as Promise<Record<string, unknown>>,
        forecastRes.json() as Promise<Record<string, unknown>>,
      ]);
      if (!partyRes.ok) throw new Error(readError(partyData, 'Could not load customers.'));
      if (!productRes.ok) throw new Error(readError(productData, 'Could not load catalog products.'));
      if (!balanceRes.ok) throw new Error(readError(balanceData, 'Could not load stock balances.'));
      if (!orderRes.ok) throw new Error(readError(orderData, 'Could not load custom orders.'));
      if (!forecastRes.ok) throw new Error(readError(forecastData, 'Could not load material forecast.'));

      const loadedCustomers = Array.isArray(partyData.parties)
        ? (partyData.parties as PartyOption[]).filter((party) => party.party_type === 'customer')
        : [];
      setCustomers(loadedCustomers);
      setPartyId((current) => loadedCustomers.some((c) => c.id === current) ? current : loadedCustomers[0]?.id ?? '');
      setProducts(Array.isArray(productData.products) ? productData.products as ProductOption[] : []);
      setBalances(Array.isArray(balanceData.balances) ? balanceData.balances as StockBalance[] : []);
      setOrders(Array.isArray(orderData.orders) ? orderData.orders as CustomOrderSummary[] : []);
      setForecast(Array.isArray(forecastData.forecast) ? forecastData.forecast as ForecastItem[] : []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workshop data could not be loaded.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [accessToken]);

  function toggleMaterialType(type: string): void {
    setMaterialTypes((current) =>
      current.includes(type) ? current.filter((item) => item !== type) : [...current, type],
    );
  }

  async function predictMaterials(): Promise<void> {
    setPredicting(true);
    setError('');
    setPredictionBasisText('');
    try {
      const response = await apiRequest('/api/v1/inventory/custom-orders/predict-materials', accessToken, {
        method: 'POST',
        body: JSON.stringify({
          itemCategory,
          lengthFt,
          widthFt,
          heightFt,
          quantity: Number(quantity),
          materialTypes,
          wastagePercent,
          warehouseCode,
        }),
      });
      const result = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new Error(readError(result, 'Material prediction failed.'));
      const predicted = Array.isArray(result.predictions)
        ? (result.predictions as Array<Record<string, unknown>>).map((item): MaterialLine => ({
            materialType: String(item.materialType ?? 'other'),
            productId: typeof item.productId === 'string' ? item.productId : '',
            materialName: String(item.materialName ?? ''),
            unitCode: String(item.unitCode ?? 'piece'),
            requiredQuantity: String(item.requiredQuantity ?? '1'),
            estimatedUnitCostNpr: String(item.estimatedUnitCostNpr ?? ''),
            predicted: true,
            predictionNote: String(item.predictionNote ?? ''),
            availableStock: typeof item.availableStock === 'string' ? item.availableStock : undefined,
            shortageQuantity: typeof item.shortageQuantity === 'string' ? item.shortageQuantity : undefined,
          }))
        : [];
      setMaterials(predicted);
      const samples = typeof result.historicalSamplesUsed === 'number' ? result.historicalSamplesUsed : 0;
      const totalEst = typeof result.estimatedTotalCostNpr === 'string' ? result.estimatedTotalCostNpr : '0.00';
      const unpriced = typeof result.unpricedMaterials === 'number' ? result.unpricedMaterials : 0;
      const costText = `Known-cost subtotal: NPR ${totalEst}${unpriced > 0 ? `; ${unpriced} line(s) have no catalog or historical price` : ''}.`;
      setPredictionBasisText(
        samples > 0
          ? `Predicted ${predicted.length} material line(s) using dimensions and ${samples} historical material record(s). ${costText}`
          : `Predicted ${predicted.length} material line(s) from dimensions and selected material types (+${wastagePercent}% allowance). ${costText}`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Material prediction failed.');
    } finally {
      setPredicting(false);
    }
  }

  async function createCustomOrder(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      const payload: Record<string, unknown> = {
        title: orderTitle,
        itemCategory,
        quantity: Number(quantity),
        lengthFt: lengthFt || undefined,
        widthFt: widthFt || undefined,
        heightFt: heightFt || undefined,
        materialTypes,
        specifications,
        assignedTo,
        warehouseCode,
        quotedPriceNpr: quotedPriceNpr || '0',
        depositNpr: depositNpr || '0',
        dueDate: dueDate || undefined,
        notes,
        idempotencyKey: crypto.randomUUID(),
        materials: materials.map((item) => ({
          materialType: item.materialType,
          productId: item.productId || null,
          materialName: item.materialName,
          unitCode: item.unitCode,
          requiredQuantity: item.requiredQuantity,
          estimatedUnitCostNpr: item.estimatedUnitCostNpr,
          predicted: item.predicted,
          predictionNote: item.predictionNote,
        })),
      };
      if (partyId) {
        payload.partyId = partyId;
      } else if (inlineCustomer?.name) {
        payload.newCustomer = inlineCustomer;
      } else {
        throw new Error('Select a customer or create one using the + contact icon.');
      }
      const response = await apiRequest('/api/v1/inventory/custom-orders', accessToken, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const result = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new Error(readError(result, 'Custom order could not be saved.'));
      setMessage('Custom workshop order and required materials saved.');
      setOrderTitle('');
      setItemCategory('');
      setQuantity('1');
      setLengthFt('');
      setWidthFt('');
      setHeightFt('');
      setMaterialTypes([]);
      setSpecifications('');
      setAssignedTo('');
      setQuotedPriceNpr('0');
      setDepositNpr('0');
      setDueDate('');
      setNotes('');
      setMaterials([]);
      setPredictionBasisText('');
      setInlineCustomer(null);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Custom order could not be saved.');
    } finally {
      setSubmitting(false);
    }
  }

  async function inspectOrder(orderId: string): Promise<void> {
    setError('');
    try {
      const response = await apiRequest(`/api/v1/inventory/custom-orders/${orderId}`, accessToken);
      const result = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new Error(readError(result, 'Could not load order details.'));
      setSelectedOrder(result.order as CustomOrderDetail);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load order details.');
    }
  }

  async function updateOrderStatus(orderId: string, status: string): Promise<void> {
    setUpdatingOrder(true);
    setError('');
    setMessage('');
    try {
      const response = await apiRequest(`/api/v1/inventory/custom-orders/${orderId}`, accessToken, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      const result = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new Error(readError(result, 'Could not update order status.'));
      setSelectedOrder(result.order as CustomOrderDetail);
      setMessage(`Order status updated to ${status.replace('_', ' ')}.`);
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update order status.');
    } finally {
      setUpdatingOrder(false);
    }
  }

  function addEmptyMaterial(): void {
    setMaterials((current) => [
      ...current,
      {
        materialType: materialTypes[0] ?? '',
        productId: '',
        materialName: '',
        unitCode: '',
        requiredQuantity: '',
        estimatedUnitCostNpr: '',
        predicted: false,
        predictionNote: '',
      },
    ]);
  }

  function updateMaterial(index: number, patch: Partial<MaterialLine>): void {
    setMaterials((current) =>
      current.map((line, i) => {
        if (i !== index) return line;
        const next = { ...line, ...patch };
        if (patch.productId !== undefined) {
          const prod = products.find((p) => p.id === patch.productId);
          if (prod) {
            next.materialName = prod.name;
            next.unitCode = prod.base_unit_code;
            next.estimatedUnitCostNpr = Number(prod.expected_cost_npr) > 0 ? prod.expected_cost_npr : '';
            const stock = balances.find((b) => b.product_id === prod.id && b.warehouse_code === warehouseCode)?.quantity ?? '0';
            next.availableStock = stock;
          }
        }
        return next;
      }),
    );
  }

  const estimatedMaterialCost = useMemo(
    () => materials.reduce((sum, item) => sum + (Number(item.requiredQuantity) || 0) * (Number(item.estimatedUnitCostNpr) || 0), 0),
    [materials],
  );
  const unpricedMaterialCount = materials.filter((item) => item.estimatedUnitCostNpr === '').length;

  const visibleOrders = useMemo(
    () => (statusFilter === 'all' ? orders : orders.filter((o) => o.status === statusFilter)),
    [orders, statusFilter],
  );

  const activeOrdersCount = useMemo(
    () => orders.filter((o) => !['delivered', 'cancelled'].includes(o.status)).length,
    [orders],
  );

  return (
    <section className="preview-page live-inventory-page" aria-label={`${title} live page`}>
      <header className="page-title-row">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> WORKSHOP & CUSTOM MANUFACTURING</div>
          <h1>{title}</h1>
          <p>Record custom customer orders, specify material types, predict & link required materials, and track production stages.</p>
        </div>
        <span className="live-record-pill"><Hammer size={14} /> {activeOrdersCount} ACTIVE JOBS</span>
      </header>

      {error && <div className="live-form-message error" role="alert">{error}</div>}
      {message && <div className="live-form-message success" role="status">{message}</div>}

      <form className="live-form-card panel transaction-form" onSubmit={(event) => void createCustomOrder(event)}>
        <div className="live-form-heading">
          <span className="metric-icon metric-icon-work"><Hammer size={18} /></span>
          <div>
            <h2>Record custom order</h2>
            <p>Select or create a customer, configure dimensions and material types, and predict required materials.</p>
          </div>
        </div>

        <PartySelectorWithCreate
          accessToken={accessToken}
          partyType="customer"
          parties={customers}
          selectedPartyId={partyId}
          onSelectParty={setPartyId}
          onPartyCreated={(created) => {
            setCustomers((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
            setPartyId(created.id);
            setInlineCustomer(null);
            setMessage(`Customer ${created.name} created and selected.`);
          }}
          onInlineDraftChange={setInlineCustomer}
        />

        <div className="live-form-grid">
          <label>
            Order title / piece description
            <input
              required
              maxLength={180}
              value={orderTitle}
              onChange={(event) => setOrderTitle(event.target.value)}
              placeholder="e.g. 8x7 ft Sliding Wardrobe (Walnut Finish)"
            />
          </label>
          <label>
            Furniture / item category
            <select required value={itemCategory} onChange={(event) => setItemCategory(event.target.value)}>
              <option value="">Select item category</option>
              {ITEM_CATEGORIES.map((cat) => (
                <option key={cat.value} value={cat.value}>{cat.label}</option>
              ))}
            </select>
          </label>
          <label>
            Quantity (units)
            <input type="number" min={1} max={500} required value={quantity} onChange={(event) => setQuantity(event.target.value)} />
          </label>
          <label>
            Length (ft)
            <input inputMode="decimal" value={lengthFt} onChange={(event) => setLengthFt(event.target.value)} />
          </label>
          <label>
            Width / Depth (ft)
            <input inputMode="decimal" value={widthFt} onChange={(event) => setWidthFt(event.target.value)} />
          </label>
          <label>
            Height (ft)
            <input inputMode="decimal" value={heightFt} onChange={(event) => setHeightFt(event.target.value)} />
          </label>
          <label>
            Cutting wastage (%)
            <input type="number" min={0} max={50} value={wastagePercent} onChange={(event) => setWastagePercent(event.target.value)} />
          </label>
          <label>
            Warehouse
            <input required maxLength={40} value={warehouseCode} onChange={(event) => setWarehouseCode(event.target.value)} />
          </label>
          <label>
            Quoted price (NPR)
            <input required inputMode="decimal" value={quotedPriceNpr} onChange={(event) => setQuotedPriceNpr(event.target.value)} />
          </label>
          <label>
            Customer deposit (NPR)
            <input required inputMode="decimal" value={depositNpr} onChange={(event) => setDepositNpr(event.target.value)} />
          </label>
          <label>
            Assigned artisan / team
            <input maxLength={160} value={assignedTo} onChange={(event) => setAssignedTo(event.target.value)} placeholder="Master carpenter / workshop bay" />
          </label>
          <label>
            Promised delivery date
            <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
          </label>
        </div>

        <div className="material-types-picker">
          <span className="field-section-label">Material types involved</span>
          <div className="chip-toggle-row">
            {MATERIAL_TYPE_OPTIONS.map((opt) => {
              const selected = materialTypes.includes(opt.value);
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={selected}
                  className={`chip-toggle ${selected ? 'active' : ''}`}
                  onClick={() => toggleMaterialType(opt.value)}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="live-form-grid">
          <label>
            Finish & design specifications
            <input maxLength={1000} value={specifications} onChange={(event) => setSpecifications(event.target.value)} placeholder="Color, laminate code, fabric shade, handle style" />
          </label>
          <label>
            Workshop notes
            <input maxLength={1000} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Delivery site instructions or special notes" />
          </label>
        </div>

        <div className="transaction-lines">
          <div className="transaction-lines-heading">
            <div>
              <h3>Required materials (Bill of Materials)</h3>
              <p className="muted-small">Record manually or auto-predict quantities from item category, dimensions, and material types.</p>
            </div>
            <div className="inline-button-group">
              <button type="button" className="secondary-action" disabled={predicting || !itemCategory || !lengthFt || !widthFt || !heightFt || materialTypes.length === 0} onClick={() => void predictMaterials()}>
                <Sparkles size={14} /> {predicting ? 'Predicting…' : 'Predict materials'}
              </button>
              <button type="button" className="secondary-action" onClick={addEmptyMaterial}>
                <Plus size={14} /> Add material
              </button>
            </div>
          </div>

          {predictionBasisText && (
            <div className="preview-callout" role="status">
              <Sparkles size={15} /> <span>{predictionBasisText}</span>
            </div>
          )}

          {materials.map((line, index) => (
            <div className="workshop-material-row" key={index}>
              <label>
                Material type
                <select required value={line.materialType} onChange={(event) => updateMaterial(index, { materialType: event.target.value })}>
                  <option value="">Select type</option>
                  {MATERIAL_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </select>
              </label>
              <label>
                Link catalog stock (optional)
                <select value={line.productId} onChange={(event) => updateMaterial(index, { productId: event.target.value })}>
                  <option value="">Custom / unlinked material</option>
                  {products.map((prod) => (
                    <option key={prod.id} value={prod.id}>{prod.sku} · {prod.name}</option>
                  ))}
                </select>
              </label>
              <label>
                Material name
                <input required maxLength={160} value={line.materialName} onChange={(event) => updateMaterial(index, { materialName: event.target.value })} placeholder="Material description" />
              </label>
              <label>
                Qty needed
                <input required inputMode="decimal" value={line.requiredQuantity} onChange={(event) => updateMaterial(index, { requiredQuantity: event.target.value })} />
              </label>
              <label>
                Unit
                <input required maxLength={16} value={line.unitCode} onChange={(event) => updateMaterial(index, { unitCode: event.target.value })} />
              </label>
              <label>
                Est. unit cost (NPR)
                <input inputMode="decimal" value={line.estimatedUnitCostNpr} onChange={(event) => updateMaterial(index, { estimatedUnitCostNpr: event.target.value })} placeholder="Not available" />
              </label>
              <div className="material-meta-cell">
                {line.predicted && <span className="record-status status-neutral">Predicted</span>}
                {line.availableStock !== undefined && (
                  <small>
                    Stock: {Number(line.availableStock).toFixed(2)} {line.unitCode}
                    {Number(line.shortageQuantity ?? 0) > 0 && ` · Short ${Number(line.shortageQuantity).toFixed(2)}`}
                  </small>
                )}
              </div>
              <button
                type="button"
                className="remove-line"
                aria-label={`Remove material ${index + 1}`}
                onClick={() => setMaterials((current) => current.filter((_, i) => i !== index))}
              >
                <Trash2 size={15} />
              </button>
            </div>
          ))}
        </div>

        <div className="transaction-total">
          <span>
            Known material-cost subtotal
            {unpricedMaterialCount > 0 && <small>{unpricedMaterialCount} line(s) unpriced</small>}
          </span>
          <strong>NPR {estimatedMaterialCost.toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
        </div>

        <button className="primary-action" type="submit" disabled={submitting || (!partyId && !inlineCustomer?.name)}>
          <PackagePlus size={15} /> {submitting ? 'Saving order…' : 'Save custom order'}
        </button>
      </form>

      <section className="preview-table-panel panel">
        <div className="preview-table-toolbar">
          <div className="preview-table-title">
            <h2>Custom workshop orders</h2>
            <p>Track production stages, deposits, and material readiness</p>
          </div>
          <div className="preview-table-controls">
            <label className="status-filter">
              <select aria-label="Filter workshop status" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                <option value="all">All statuses</option>
                {ORDER_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </label>
            <span className="live-record-pill">{loading ? 'Loading…' : `${visibleOrders.length} orders`}</span>
          </div>
        </div>
        <div className="preview-table-scroll">
          <table className="preview-table">
            <thead>
              <tr>
                <th>Order #</th>
                <th>Customer</th>
                <th>Item & category</th>
                <th>Status</th>
                <th>Materials</th>
                <th>Quoted / Due</th>
                <th>Due date</th>
                <th>Inspect</th>
              </tr>
            </thead>
            <tbody>
              {visibleOrders.map((order) => (
                <tr key={order.id}>
                  <td><span className="record-id">{order.order_number}</span></td>
                  <td>
                    <strong className="record-primary">{order.party_name}</strong>
                    {order.party_phone && <small>{order.party_phone}</small>}
                  </td>
                  <td>
                    <strong className="record-primary">{order.title}</strong>
                    <small>{order.item_category.replace('_', ' ')} × {order.quantity}</small>
                  </td>
                  <td>
                    <span className={`record-status ${order.status === 'ready' || order.status === 'delivered' ? 'status-positive' : order.status === 'cancelled' ? 'status-neutral' : 'status-warning'}`}>
                      {order.status.replace('_', ' ')}
                    </span>
                  </td>
                  <td>
                    {order.material_count} items
                    {order.shortage_count > 0 && <small>{order.shortage_count} shortage(s)</small>}
                  </td>
                  <td>
                    NPR {Number(order.quoted_price_npr).toLocaleString('en-NP', { minimumFractionDigits: 2 })}
                    <small>Bal NPR {Number(order.balance_npr).toLocaleString('en-NP', { minimumFractionDigits: 2 })}</small>
                  </td>
                  <td>{order.due_date || '—'}</td>
                  <td>
                    <button
                      type="button"
                      className="row-action"
                      aria-label={`Inspect order ${order.order_number}`}
                      onClick={() => void inspectOrder(order.id)}
                    >
                      <Eye size={14} />
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && visibleOrders.length === 0 && (
                <tr><td className="empty-table" colSpan={8}>No custom workshop orders recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {selectedOrder && (
        <section className="panel detail-drawer" aria-label="Custom order details">
          <div className="detail-drawer-head">
            <div>
              <div className="eyebrow"><span className="eyebrow-line" /> WORKSHOP JOB DETAIL</div>
              <h2>{selectedOrder.order_number} · {selectedOrder.title}</h2>
              <p>
                Customer: {selectedOrder.party_name} · Artisan: {selectedOrder.assigned_to || 'Unassigned'} ·
                Quoted NPR {selectedOrder.quoted_price_npr} · Deposit NPR {selectedOrder.deposit_npr}
              </p>
              {selectedOrder.specifications && <p>Specs: {selectedOrder.specifications}</p>}
            </div>
            <button type="button" className="row-action" aria-label="Close order details" onClick={() => setSelectedOrder(null)}>
              <X size={15} />
            </button>
          </div>

          <div className="detail-actions-bar">
            <label className="status-inline-select">
              Stage
              <select
                aria-label="Update order status"
                value={selectedOrder.status}
                disabled={updatingOrder}
                onChange={(event) => void updateOrderStatus(selectedOrder.id, event.target.value)}
              >
                {ORDER_STATUS_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>{opt.label}</option>
                ))}
              </select>
            </label>
            <span className="status-neutral">Material figures are estimates only; inventory is unchanged.</span>
          </div>

          <div className="preview-table-scroll">
            <table className="preview-table">
              <thead>
                <tr>
                  <th>Material</th>
                  <th>Type</th>
                  <th>Required</th>
                  <th>Stock available</th>
                  <th>Shortage</th>
                  <th>Est. cost</th>
                </tr>
              </thead>
              <tbody>
                {selectedOrder.materials.map((mat) => (
                  <tr key={mat.id}>
                    <td>
                      <strong className="record-primary">{mat.material_name}</strong>
                      {mat.prediction_note && <small>{mat.prediction_note}</small>}
                    </td>
                    <td>{mat.material_type.replace('_', ' ')}</td>
                    <td>{mat.required_quantity} {mat.unit_code}</td>
                    <td>{mat.product_id ? `${mat.available_stock} ${mat.unit_code}` : 'Unlinked'}</td>
                    <td>
                      {Number(mat.shortage_quantity) > 0 ? (
                        <span className="record-status status-warning">{mat.shortage_quantity} {mat.unit_code}</span>
                      ) : (
                        <span className="record-status status-positive"><CheckCircle2 size={11} /> Ready</span>
                      )}
                    </td>
                    <td>{mat.estimated_unit_cost_npr === null ? 'Not priced' : `NPR ${mat.estimated_unit_cost_npr}`}</td>
                  </tr>
                ))}
                {selectedOrder.materials.length === 0 && (
                  <tr><td className="empty-table" colSpan={6}>No materials listed on this custom order.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <section className="preview-table-panel panel">
        <div className="preview-table-toolbar">
          <div className="preview-table-title">
            <h2>Active workshop material demand & shortages</h2>
            <p>Predicted & required materials aggregated across all open workshop jobs</p>
          </div>
          <span className="live-record-pill"><Boxes size={14} /> {forecast.length} material items</span>
        </div>
        <div className="preview-table-scroll">
          <table className="preview-table">
            <thead>
              <tr>
                <th>Material</th>
                <th>Type</th>
                <th>Open orders</th>
                <th>Remaining needed</th>
                <th>Available stock</th>
                <th>To purchase (shortage)</th>
              </tr>
            </thead>
            <tbody>
              {forecast.map((item, idx) => (
                <tr key={`${item.material_name}-${idx}`}>
                  <td><strong className="record-primary">{item.material_name}</strong></td>
                  <td>{item.material_type.replace('_', ' ')}</td>
                  <td>{item.order_count}</td>
                  <td>{item.remaining_needed} {item.unit_code}</td>
                  <td>{item.product_id ? `${item.available_stock} ${item.unit_code}` : 'Not linked to SKU'}</td>
                  <td>
                    {Number(item.shortage_quantity) > 0 ? (
                      <span className="record-status status-warning">{item.shortage_quantity} {item.unit_code}</span>
                    ) : (
                      <span className="record-status status-positive">Covered</span>
                    )}
                  </td>
                </tr>
              ))}
              {!loading && forecast.length === 0 && (
                <tr><td className="empty-table" colSpan={6}>No open custom order material demands yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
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

function readError(value: Record<string, unknown>, fallback: string): string {
  if (typeof value.message === 'string') return value.message;
  if (typeof value.error === 'string') return value.error;
  return fallback;
}
