import { useEffect, useMemo, useState } from 'react';
import { Boxes, Plus, RotateCw, Warehouse } from 'lucide-react';
import type { BusinessType } from './dashboard-data';

interface UnitConversion {
  unitCode: string;
  toBaseFactor: string;
}

interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  business_type: BusinessType;
  base_unit_code: string;
  sale_price_npr: string;
  expected_cost_npr: string;
  conversions: UnitConversion[];
}

interface StockBalance {
  product_id: string;
  warehouse_code: string;
  quantity: string;
  inventory_value_npr: string;
  average_unit_cost_npr: string;
}

interface StockMovement {
  id: string;
  product_id: string;
  warehouse_code: string;
  movement_type: MovementType;
  quantity_delta: string;
  unit_code: string;
  unit_cost_npr: string;
  source_reference: string;
  created_at: string;
}

interface InventoryPageProps {
  accessToken: string;
  businessType: BusinessType;
  title: string;
}

type MovementType = 'opening' | 'adjustment_in' | 'adjustment_out';

const movementOptions: { value: MovementType; label: string; incoming: boolean }[] = [
  { value: 'opening', label: 'Opening stock', incoming: true },
  { value: 'adjustment_in', label: 'Positive adjustment', incoming: true },
  { value: 'adjustment_out', label: 'Negative adjustment', incoming: false },
];

export function InventoryPage({ accessToken, businessType, title }: InventoryPageProps) {
  const [products, setProducts] = useState<Product[]>([]);
  const [balances, setBalances] = useState<StockBalance[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [submittingProduct, setSubmittingProduct] = useState(false);
  const [submittingMovement, setSubmittingMovement] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [productForm, setProductForm] = useState({
    sku: '',
    name: '',
    category: '',
    baseUnitCode: 'piece',
    salePriceNpr: '0',
    expectedCostNpr: '0',
    conversionUnit: '',
    conversionFactor: '',
  });
  const [movementForm, setMovementForm] = useState({
    productId: '',
    type: 'opening' as MovementType,
    quantity: '',
    unitCode: '',
    unitCostNpr: '',
    warehouseCode: 'MAIN',
    reference: '',
  });

  async function loadInventory(): Promise<void> {
    setError('');
    try {
      const [productResponse, balanceResponse, movementResponse] = await Promise.all([
        apiRequest('/api/v1/catalog/products', accessToken),
        apiRequest('/api/v1/inventory/balances', accessToken),
        apiRequest('/api/v1/inventory/movements', accessToken),
      ]);
      const productBody: unknown = await productResponse.json();
      const balanceBody: unknown = await balanceResponse.json();
      const movementBody: unknown = await movementResponse.json();
      if (!productResponse.ok) throw responseError(productBody, 'Could not load products.');
      if (!balanceResponse.ok) throw responseError(balanceBody, 'Could not load stock balances.');
      if (!movementResponse.ok) throw responseError(movementBody, 'Could not load stock movement history.');
      const loadedProducts = parseProducts(productBody);
      setProducts(loadedProducts);
      setBalances(parseBalances(balanceBody));
      setMovements(parseMovements(movementBody));
      setMovementForm((current) => ({
        ...current,
        productId: current.productId || loadedProducts[0]?.id || '',
      }));
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : 'Inventory could not be loaded.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadInventory();
  }, [accessToken]);

  const selectedProduct = products.find((product) => product.id === movementForm.productId);
  const selectedMovement = movementOptions.find((option) => option.value === movementForm.type);
  const visibleBalances = useMemo(() => balances.map((balance) => ({
    ...balance,
    product: products.find((product) => product.id === balance.product_id),
  })), [balances, products]);

  async function createProduct(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    setMessage('');
    setSubmittingProduct(true);
    const conversions = productForm.conversionUnit.trim() || productForm.conversionFactor.trim()
      ? [{ unitCode: productForm.conversionUnit.trim(), toBaseFactor: productForm.conversionFactor.trim() }]
      : [];
    try {
      const response = await apiRequest('/api/v1/catalog/products', accessToken, {
        method: 'POST',
        body: JSON.stringify({
          sku: productForm.sku,
          name: productForm.name,
          category: productForm.category,
          baseUnitCode: productForm.baseUnitCode,
          salePriceNpr: productForm.salePriceNpr,
          expectedCostNpr: productForm.expectedCostNpr,
          conversions,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw responseError(result, 'Product could not be saved.');
      const product = parseProduct(result);
      setProducts((current) => [...current, product].sort((a, b) => a.name.localeCompare(b.name)));
      setMovementForm((current) => ({ ...current, productId: current.productId || product.id }));
      setProductForm({
        sku: '',
        name: '',
        category: '',
        baseUnitCode: 'piece',
        salePriceNpr: '0',
        expectedCostNpr: '0',
        conversionUnit: '',
        conversionFactor: '',
      });
      setMessage(`Product ${product.sku} saved. Record its opening stock below.`);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Product could not be saved.');
    } finally {
      setSubmittingProduct(false);
    }
  }

  async function createMovement(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    setMessage('');
    setSubmittingMovement(true);
    try {
      const response = await apiRequest('/api/v1/inventory/movements', accessToken, {
        method: 'POST',
        body: JSON.stringify({
          productId: movementForm.productId,
          type: movementForm.type,
          quantity: movementForm.quantity,
          unitCode: movementForm.unitCode || selectedProduct?.base_unit_code,
          unitCostNpr: selectedMovement?.incoming ? movementForm.unitCostNpr : undefined,
          warehouseCode: movementForm.warehouseCode,
          reference: movementForm.reference,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw responseError(result, 'Stock movement could not be recorded.');
      setMessage('Stock movement recorded.');
      setMovementForm((current) => ({
        ...current,
        quantity: '',
        unitCostNpr: '',
        reference: '',
      }));
      await loadInventory();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : 'Stock movement could not be recorded.');
    } finally {
      setSubmittingMovement(false);
    }
  }

  return (
    <section className="preview-page live-inventory-page" aria-label={`${title} live page`}>
      <header className="page-title-row">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> INVENTORY · {businessType.replace('_', ' ').toUpperCase()}</div>
          <h1>{title}</h1>
          <p>Manage workspace products, unit conversions, opening stock, purchases, sales, and adjustments.</p>
        </div>
        <span className="live-record-pill"><Boxes size={14} /> LIVE RECORDS</span>
      </header>

      {error && <div className="live-form-message error" role="alert">{error}</div>}
      {message && <div className="live-form-message success" role="status">{message}</div>}

      <div className="live-inventory-forms">
        <form className="live-form-card panel" onSubmit={(event) => void createProduct(event)}>
          <div className="live-form-heading"><span className="metric-icon metric-icon-stock"><Plus size={18} /></span><div><h2>Add product</h2><p>Set the base unit and optional unit conversions.</p></div></div>
          <div className="live-form-grid">
            <label>SKU<input required maxLength={64} value={productForm.sku} onChange={(event) => setProductForm({ ...productForm, sku: event.target.value })} /></label>
            <label>Product name<input required maxLength={160} value={productForm.name} onChange={(event) => setProductForm({ ...productForm, name: event.target.value })} /></label>
            <label>Category<input maxLength={100} value={productForm.category} onChange={(event) => setProductForm({ ...productForm, category: event.target.value })} /></label>
            <label>Base unit code<input required maxLength={16} value={productForm.baseUnitCode} onChange={(event) => setProductForm({ ...productForm, baseUnitCode: event.target.value })} placeholder="piece, kg, sheet" /></label>
            <label>Sale price per base unit (NPR)<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" value={productForm.salePriceNpr} onChange={(event) => setProductForm({ ...productForm, salePriceNpr: event.target.value })} /></label>
            <label>Expected cost per base unit (NPR)<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" value={productForm.expectedCostNpr} onChange={(event) => setProductForm({ ...productForm, expectedCostNpr: event.target.value })} /></label>
            <label>Optional purchase unit<input maxLength={16} value={productForm.conversionUnit} onChange={(event) => setProductForm({ ...productForm, conversionUnit: event.target.value })} placeholder="box, bundle, dozen" /></label>
            <label>Base units per purchase unit<input inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,6})?" value={productForm.conversionFactor} onChange={(event) => setProductForm({ ...productForm, conversionFactor: event.target.value })} placeholder="e.g. 12" /></label>
          </div>
          <button className="primary-action" type="submit" disabled={submittingProduct}>{submittingProduct ? 'Saving…' : 'Save product'}</button>
        </form>

        <form className="live-form-card panel" onSubmit={(event) => void createMovement(event)}>
          <div className="live-form-heading"><span className="metric-icon metric-icon-sales"><RotateCw size={18} /></span><div><h2>Record stock movement</h2><p>Weighted-average valuation; movements that cause negative stock are blocked.</p></div></div>
          <div className="live-form-grid">
            <label>Product<select required value={movementForm.productId} onChange={(event) => setMovementForm({ ...movementForm, productId: event.target.value, unitCode: '' })}><option value="">Select a product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.sku} · {product.name}</option>)}</select></label>
            <label>Movement<select value={movementForm.type} onChange={(event) => setMovementForm({ ...movementForm, type: event.target.value as MovementType })}>{movementOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
            <label>Quantity<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,4})?" value={movementForm.quantity} onChange={(event) => setMovementForm({ ...movementForm, quantity: event.target.value })} /></label>
            <label>Unit<select required value={movementForm.unitCode || selectedProduct?.base_unit_code || ''} onChange={(event) => setMovementForm({ ...movementForm, unitCode: event.target.value })} disabled={!selectedProduct}>{selectedProduct?.conversions.map((conversion) => <option key={conversion.unitCode} value={conversion.unitCode}>{conversion.unitCode} ({conversion.toBaseFactor} base units)</option>)}</select></label>
            {selectedMovement?.incoming && <label>Cost per selected unit (NPR)<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" value={movementForm.unitCostNpr} onChange={(event) => setMovementForm({ ...movementForm, unitCostNpr: event.target.value })} /></label>}
            <label>Warehouse code<input required maxLength={40} value={movementForm.warehouseCode} onChange={(event) => setMovementForm({ ...movementForm, warehouseCode: event.target.value })} /></label>
            <label>Reference<input maxLength={120} value={movementForm.reference} onChange={(event) => setMovementForm({ ...movementForm, reference: event.target.value })} placeholder="Optional purchase or note reference" /></label>
          </div>
          <button className="primary-action" type="submit" disabled={submittingMovement || products.length === 0}>{submittingMovement ? 'Recording…' : 'Record movement'}</button>
        </form>
      </div>

      <section className="preview-table-panel panel" aria-label="Live stock balances">
        <div className="preview-table-toolbar">
          <div className="preview-table-title"><h2>Stock balances</h2><p>Tenant-scoped records · quantities shown in each product’s base unit</p></div>
          <span className="live-record-pill"><Warehouse size={14} /> {loading ? 'Loading…' : `${visibleBalances.length} balances`}</span>
        </div>
        <div className="preview-table-scroll">
          <table className="preview-table">
            <thead><tr><th scope="col">SKU</th><th scope="col">Product</th><th scope="col">Available</th><th scope="col">Avg. unit cost</th><th scope="col">Stock value</th><th scope="col">Warehouse</th></tr></thead>
            <tbody>
              {visibleBalances.map(({ product, ...balance }) => (
                <tr key={`${balance.product_id}-${balance.warehouse_code}`}>
                  <td><span className="record-id">{product?.sku ?? balance.product_id}</span></td>
                  <td><strong className="record-primary">{product?.name ?? 'Unknown catalog item'}</strong></td>
                  <td>{balance.quantity} {product?.base_unit_code ?? ''}</td>
                  <td>{formatNpr(balance.average_unit_cost_npr)}</td>
                  <td>{formatNpr(balance.inventory_value_npr)}</td>
                  <td>{balance.warehouse_code}</td>
                </tr>
              ))}
              {!loading && visibleBalances.length === 0 && (
                <tr><td className="empty-table" colSpan={6}>No stock yet. Add a product, then record its opening stock.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="preview-table-panel panel" aria-label="Live stock movement history">
        <div className="preview-table-toolbar">
          <div className="preview-table-title"><h2>Stock movement history</h2><p>Append-only movement ledger · newest first</p></div>
          <span className="live-record-pill"><RotateCw size={14} /> {movements.length} movements</span>
        </div>
        <div className="preview-table-scroll">
          <table className="preview-table">
            <thead><tr><th scope="col">Reference</th><th scope="col">Product</th><th scope="col">Movement</th><th scope="col">Quantity</th><th scope="col">Unit cost</th><th scope="col">Warehouse / time</th></tr></thead>
            <tbody>
              {movements.map((movement) => {
                const product = products.find((candidate) => candidate.id === movement.product_id);
                return (
                  <tr key={movement.id}>
                    <td><span className="record-id">{movement.source_reference || movement.id.slice(0, 8)}</span></td>
                    <td><strong className="record-primary">{product?.name ?? product?.sku ?? movement.product_id}</strong></td>
                    <td>{movement.movement_type.replaceAll('_', ' ')}</td>
                    <td>{movement.quantity_delta} {movement.unit_code}</td>
                    <td>{formatNpr(movement.unit_cost_npr)}</td>
                    <td>{movement.warehouse_code}<small>{new Date(movement.created_at).toLocaleString('en-NP')}</small></td>
                  </tr>
                );
              })}
              {!loading && movements.length === 0 && (
                <tr><td className="empty-table" colSpan={6}>No stock movements have been recorded.</td></tr>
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

function parseProducts(value: unknown): Product[] {
  if (typeof value !== 'object' || value === null || !('products' in value) || !Array.isArray(value.products)) {
    throw new Error('The catalog returned an invalid product list.');
  }
  return value.products.map(parseProduct);
}

function parseProduct(value: unknown): Product {
  if (
    typeof value !== 'object' ||
    value === null ||
    !('id' in value) || typeof value.id !== 'string' ||
    !('sku' in value) || typeof value.sku !== 'string' ||
    !('name' in value) || typeof value.name !== 'string' ||
    !('category' in value) || typeof value.category !== 'string' ||
    !('business_type' in value) || !isBusinessType(value.business_type) ||
    !('base_unit_code' in value) || typeof value.base_unit_code !== 'string' ||
    !('sale_price_npr' in value) || typeof value.sale_price_npr !== 'string' ||
    !('expected_cost_npr' in value) || typeof value.expected_cost_npr !== 'string' ||
    !('conversions' in value) || !Array.isArray(value.conversions)
  ) {
    throw new Error('The catalog returned an invalid product.');
  }
  const conversions = value.conversions.map((item): UnitConversion => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('unitCode' in item) || typeof item.unitCode !== 'string' ||
      !('toBaseFactor' in item) || typeof item.toBaseFactor !== 'string'
    ) {
      throw new Error('The catalog returned an invalid unit conversion.');
    }
    return { unitCode: item.unitCode, toBaseFactor: item.toBaseFactor };
  });
  return {
    id: value.id,
    sku: value.sku,
    name: value.name,
    category: value.category,
    business_type: value.business_type,
    base_unit_code: value.base_unit_code,
    sale_price_npr: value.sale_price_npr,
    expected_cost_npr: value.expected_cost_npr,
    conversions,
  };
}

function parseBalances(value: unknown): StockBalance[] {
  if (typeof value !== 'object' || value === null || !('balances' in value) || !Array.isArray(value.balances)) {
    throw new Error('The inventory service returned invalid stock balances.');
  }
  return value.balances.map((item): StockBalance => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('product_id' in item) || typeof item.product_id !== 'string' ||
      !('warehouse_code' in item) || typeof item.warehouse_code !== 'string' ||
      !('quantity' in item) || typeof item.quantity !== 'string' ||
      !('inventory_value_npr' in item) || typeof item.inventory_value_npr !== 'string' ||
      !('average_unit_cost_npr' in item) || typeof item.average_unit_cost_npr !== 'string'
    ) {
      throw new Error('The inventory service returned an invalid stock balance.');
    }
    return {
      product_id: item.product_id,
      warehouse_code: item.warehouse_code,
      quantity: item.quantity,
      inventory_value_npr: item.inventory_value_npr,
      average_unit_cost_npr: item.average_unit_cost_npr,
    };
  });
}

function parseMovements(value: unknown): StockMovement[] {
  if (typeof value !== 'object' || value === null || !('movements' in value) || !Array.isArray(value.movements)) {
    throw new Error('The inventory service returned invalid stock movements.');
  }
  return value.movements.map((item): StockMovement => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('id' in item) || typeof item.id !== 'string' ||
      !('product_id' in item) || typeof item.product_id !== 'string' ||
      !('warehouse_code' in item) || typeof item.warehouse_code !== 'string' ||
      !('movement_type' in item) || typeof item.movement_type !== 'string' ||
      !('quantity_delta' in item) || typeof item.quantity_delta !== 'string' ||
      !('unit_code' in item) || typeof item.unit_code !== 'string' ||
      !('unit_cost_npr' in item) || typeof item.unit_cost_npr !== 'string' ||
      !('source_reference' in item) || typeof item.source_reference !== 'string' ||
      !('created_at' in item) || typeof item.created_at !== 'string'
    ) {
      throw new Error('The inventory service returned an invalid stock movement.');
    }
    return {
      id: item.id,
      product_id: item.product_id,
      warehouse_code: item.warehouse_code,
      movement_type: item.movement_type as MovementType,
      quantity_delta: item.quantity_delta,
      unit_code: item.unit_code,
      unit_cost_npr: item.unit_cost_npr,
      source_reference: item.source_reference,
      created_at: item.created_at,
    };
  });
}

function responseError(value: unknown, fallback: string): Error {
  if (typeof value === 'object' && value !== null && 'message' in value && typeof value.message === 'string') {
    return new Error(value.message);
  }
  return new Error(fallback);
}

function isBusinessType(value: unknown): value is BusinessType {
  return value === 'furniture' || value === 'tiles_marble' || value === 'hardware';
}

function formatNpr(amount: string): string {
  return `NPR ${Number(amount).toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
