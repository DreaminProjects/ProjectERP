import { useEffect, useMemo, useState } from 'react';
import { Boxes, Plus, RotateCw, Warehouse } from 'lucide-react';
import type { BusinessType } from './dashboard-data';
import { CustomSelect } from './controls';

interface UnitConversion {
  unitCode: string;
  toBaseFactor: string;
}

interface ProductComponent {
  productId: string;
  sku: string;
  name: string;
  quantity: string;
  unitCode: string;
}

interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  description: string;
  image_url: string | null;
  components: ProductComponent[];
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
  const [uploadingImage, setUploadingImage] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [detailProductId, setDetailProductId] = useState('');
  const [productImage, setProductImage] = useState<File | null>(null);
  const [componentDrafts, setComponentDrafts] = useState<{ productId: string; quantity: string }[]>([]);
  const [productForm, setProductForm] = useState({
    sku: '',
    name: '',
    category: '',
    description: '',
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
  const imagePreviewUrl = useMemo(
    () => productImage && typeof URL.createObjectURL === 'function' ? URL.createObjectURL(productImage) : '',
    [productImage],
  );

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

  useEffect(() => {
    return () => {
      if (imagePreviewUrl) URL.revokeObjectURL(imagePreviewUrl);
    };
  }, [imagePreviewUrl]);

  const selectedProduct = products.find((product) => product.id === movementForm.productId);
  const detailProduct = products.find((product) => product.id === detailProductId);
  const selectedMovement = movementOptions.find((option) => option.value === movementForm.type);
  const filteredProducts = useMemo(() => {
    const query = productSearch.trim().toLocaleLowerCase();
    return products.filter((product) =>
      !query || `${product.sku} ${product.name} ${product.category}`.toLocaleLowerCase().includes(query),
    );
  }, [productSearch, products]);
  const visibleBalances = useMemo(() => balances.map((balance) => ({
    ...balance,
    product: products.find((product) => product.id === balance.product_id),
  })), [balances, products]);

  async function createProduct(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    setMessage('');
    const conversionUnit = productForm.conversionUnit.trim();
    const conversionFactor = productForm.conversionFactor.trim();
    if (Boolean(conversionUnit) !== Boolean(conversionFactor)) {
      setError('Enter both a purchase unit and its base-unit quantity, or leave both fields blank.');
      return;
    }
    const isBaseUnit = conversionUnit.toLowerCase() === productForm.baseUnitCode.trim().toLowerCase();
    const isIdentityConversion = /^1(?:\.0+)?$/.test(conversionFactor);
    if (conversionUnit && isBaseUnit && !isIdentityConversion) {
      setError('The purchase unit matches the base unit. Leave the optional conversion blank or choose a different purchase unit.');
      return;
    }
    if (componentDrafts.some(({ productId, quantity }) => !productId || !quantity)) {
      setError('Choose a product and enter a positive quantity for every material.');
      return;
    }
    if (productImage) {
      const validationMessage = validateImage(productImage);
      if (validationMessage) {
        setError(validationMessage);
        return;
      }
    }
    const conversions = conversionUnit && !isBaseUnit
      ? [{ unitCode: conversionUnit, toBaseFactor: conversionFactor }]
      : [];
    setSubmittingProduct(true);
    try {
      const response = await apiRequest('/api/v1/catalog/products', accessToken, {
        method: 'POST',
        body: JSON.stringify({
          sku: productForm.sku,
          name: productForm.name,
          category: productForm.category,
          description: productForm.description,
          baseUnitCode: productForm.baseUnitCode,
          salePriceNpr: productForm.salePriceNpr,
          expectedCostNpr: productForm.expectedCostNpr,
          conversions,
          components: componentDrafts,
        }),
      });
      let result: unknown;
      try {
        result = await response.json();
      } catch {
        throw new Error(`Catalog returned an unreadable response (HTTP ${response.status}).`);
      }
      if (!response.ok) throw responseError(result, 'Product could not be saved.');
      const product = parseProduct(result);
      setProducts((current) => [...current, product].sort((a, b) => a.name.localeCompare(b.name)));
      setMovementForm((current) => ({ ...current, productId: current.productId || product.id }));
      setDetailProductId(product.id);
      let imageUploadFailure = '';
      if (productImage) {
        try {
          await uploadProductImage(product.id, productImage);
        } catch (uploadError) {
          imageUploadFailure = uploadError instanceof Error ? uploadError.message : 'Image upload failed.';
        }
      }
      setProductForm({
        sku: '',
        name: '',
        category: '',
        description: '',
        baseUnitCode: 'piece',
        salePriceNpr: '0',
        expectedCostNpr: '0',
        conversionUnit: '',
        conversionFactor: '',
      });
      setProductImage(null);
      setComponentDrafts([]);
      setMessage(imageUploadFailure
        ? `Product ${product.sku} was saved. Open its details to retry the image upload.`
        : `Product ${product.sku} saved. Record its opening stock below.`);
      if (imageUploadFailure) {
        setError(`Product was saved, but its image could not be uploaded: ${imageUploadFailure}`);
      }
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

  async function uploadProductImage(productId: string, file: File): Promise<void> {
    const formData = new FormData();
    formData.append('image', file);
    const response = await apiRequest(`/api/v1/catalog/products/${encodeURIComponent(productId)}/image`, accessToken, {
      method: 'POST',
      body: formData,
    });
    const result: unknown = await readResponse(response, 'Product image could not be uploaded.');
    if (!response.ok) throw responseError(result, 'Product image could not be uploaded.');
    const product = parseProduct(result);
    setProducts((current) => current.map((item) => item.id === product.id ? product : item));
  }

  async function replaceProductImage(event: React.ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !detailProduct) return;
    const validationMessage = validateImage(file);
    if (validationMessage) {
      setError(validationMessage);
      return;
    }
    setError('');
    setMessage('');
    setUploadingImage(true);
    try {
      await uploadProductImage(detailProduct.id, file);
      setMessage(`Image saved for ${detailProduct.sku}.`);
    } catch (uploadError) {
      setError(uploadError instanceof Error ? uploadError.message : 'Product image could not be uploaded.');
    } finally {
      setUploadingImage(false);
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
          <div className="live-form-heading"><span className="metric-icon metric-icon-stock"><Plus size={18} /></span><div><h2>Add product</h2><p>The base unit is included automatically. Add a different purchase unit only when its conversion differs.</p></div></div>
          <div className="live-form-grid">
            <label>SKU<input required maxLength={64} value={productForm.sku} onChange={(event) => setProductForm({ ...productForm, sku: event.target.value })} /></label>
            <label>Product name<input required maxLength={160} value={productForm.name} onChange={(event) => setProductForm({ ...productForm, name: event.target.value })} /></label>
            <label>Category<input maxLength={100} value={productForm.category} onChange={(event) => setProductForm({ ...productForm, category: event.target.value })} /></label>
            <label className="inventory-description-field">Description<textarea maxLength={2000} rows={3} value={productForm.description} onChange={(event) => setProductForm({ ...productForm, description: event.target.value })} placeholder="Details that help staff identify the exact item" /></label>
            <label>Base unit code<input required maxLength={16} value={productForm.baseUnitCode} onChange={(event) => setProductForm({ ...productForm, baseUnitCode: event.target.value })} placeholder="piece, kg, sheet" /></label>
            <label>Sale price per base unit (NPR)<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" value={productForm.salePriceNpr} onChange={(event) => setProductForm({ ...productForm, salePriceNpr: event.target.value })} /></label>
            <label>Expected cost per base unit (NPR)<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" value={productForm.expectedCostNpr} onChange={(event) => setProductForm({ ...productForm, expectedCostNpr: event.target.value })} /></label>
            <label>Optional purchase unit<input maxLength={16} value={productForm.conversionUnit} onChange={(event) => setProductForm({ ...productForm, conversionUnit: event.target.value })} placeholder="box, bundle, dozen" /></label>
            <label>Base units per purchase unit<input inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,6})?" value={productForm.conversionFactor} onChange={(event) => setProductForm({ ...productForm, conversionFactor: event.target.value })} placeholder="e.g. 12" /></label>
            <label className="inventory-image-field">Product image (PNG, JPEG, WebP · max 5 MB)<input type="file" accept="image/png,image/jpeg,image/webp" onChange={(event) => {
              const file = event.target.files?.[0] ?? null;
              const validationMessage = file ? validateImage(file) : '';
              if (validationMessage) {
                setError(validationMessage);
                setProductImage(null);
                event.target.value = '';
              } else {
                setError('');
                setProductImage(file);
              }
            }} /></label>
          </div>
          {imagePreviewUrl && <div className="inventory-image-preview"><img src={imagePreviewUrl} alt="Selected product preview" /><span>Image preview · saved with the product</span></div>}
          <div className="inventory-materials-editor">
            <div className="inventory-materials-heading"><div><h3>Materials / components</h3><p>Choose existing catalog items and enter the quantity used per base unit of this product.</p></div><button className="secondary-action" type="button" onClick={() => setComponentDrafts((current) => [...current, { productId: '', quantity: '' }])}>Add material</button></div>
            {componentDrafts.length === 0 && <p className="inventory-no-materials">No composition added. You can add materials such as timber, fittings, tile adhesive, or marble slabs.</p>}
            {componentDrafts.map((component, index) => (
              <div className="inventory-material-row" key={`component-${index}`}>
                <label>Material<CustomSelect required value={component.productId} onChange={(event) => setComponentDrafts((current) => current.map((item, row) => row === index ? { ...item, productId: event.target.value } : item))}><option value="">Select a catalog product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.sku} · {product.name} ({product.base_unit_code})</option>)}</CustomSelect></label>
                <label>Quantity per product<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,6})?" value={component.quantity} onChange={(event) => setComponentDrafts((current) => current.map((item, row) => row === index ? { ...item, quantity: event.target.value } : item))} placeholder="e.g. 2.5" /></label>
                <button className="quiet-action" type="button" aria-label={`Remove material ${index + 1}`} onClick={() => setComponentDrafts((current) => current.filter((_, row) => row !== index))}>Remove</button>
              </div>
            ))}
          </div>
          <button className="primary-action" type="submit" disabled={submittingProduct}>{submittingProduct ? 'Saving…' : 'Save product'}</button>
        </form>

        <form className="live-form-card panel" onSubmit={(event) => void createMovement(event)}>
          <div className="live-form-heading"><span className="metric-icon metric-icon-sales"><RotateCw size={18} /></span><div><h2>Record stock movement</h2><p>Weighted-average valuation; movements that cause negative stock are blocked.</p></div></div>
          <div className="live-form-grid">
            <label>Product<CustomSelect required value={movementForm.productId} onChange={(event) => setMovementForm({ ...movementForm, productId: event.target.value, unitCode: '' })}><option value="">Select a product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.sku} · {product.name}</option>)}</CustomSelect></label>
            <label>Movement<CustomSelect value={movementForm.type} onChange={(event) => setMovementForm({ ...movementForm, type: event.target.value as MovementType })}>{movementOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</CustomSelect></label>
            <label>Quantity<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,4})?" value={movementForm.quantity} onChange={(event) => setMovementForm({ ...movementForm, quantity: event.target.value })} /></label>
            <label>Unit<CustomSelect required value={movementForm.unitCode || selectedProduct?.base_unit_code || ''} onChange={(event) => setMovementForm({ ...movementForm, unitCode: event.target.value })} disabled={!selectedProduct}>{selectedProduct?.conversions.map((conversion) => <option key={conversion.unitCode} value={conversion.unitCode}>{conversion.unitCode} ({conversion.toBaseFactor} base units)</option>)}</CustomSelect></label>
            {selectedMovement?.incoming && <label>Cost per selected unit (NPR)<input required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" value={movementForm.unitCostNpr} onChange={(event) => setMovementForm({ ...movementForm, unitCostNpr: event.target.value })} /></label>}
            <label>Warehouse code<input required maxLength={40} value={movementForm.warehouseCode} onChange={(event) => setMovementForm({ ...movementForm, warehouseCode: event.target.value })} /></label>
            <label>Reference<input maxLength={120} value={movementForm.reference} onChange={(event) => setMovementForm({ ...movementForm, reference: event.target.value })} placeholder="Optional purchase or note reference" /></label>
          </div>
          <button className="primary-action" type="submit" disabled={submittingMovement || products.length === 0}>{submittingMovement ? 'Recording…' : 'Record movement'}</button>
        </form>
      </div>

      <section className="inventory-products panel" aria-label="Product catalog">
        <div className="preview-table-toolbar">
          <div className="preview-table-title"><h2>Product catalog</h2><p>Search products and open a record to review its image, pricing, units, and materials.</p></div>
          <span className="live-record-pill"><Boxes size={14} /> {loading ? 'Loading…' : `${products.length} products`}</span>
        </div>
        <label className="inventory-product-search">Search catalog<input value={productSearch} onChange={(event) => setProductSearch(event.target.value)} placeholder="Search by SKU, product, or category" /></label>
        {filteredProducts.length > 0 ? (
          <div className="inventory-product-grid">
            {filteredProducts.map((product) => (
              <button className="inventory-product-card" type="button" key={product.id} onClick={() => setDetailProductId(product.id)}>
                {product.image_url
                  ? <img src={product.image_url} alt="" loading="lazy" />
                  : <span className="inventory-product-placeholder"><Boxes size={22} />No image</span>}
                <span className="inventory-product-card-copy">
                  <span className="record-id">{product.sku}</span>
                  <strong>{product.name}</strong>
                  <span>{product.category || 'Uncategorized'} · {product.base_unit_code}</span>
                  <b>{formatNpr(product.sale_price_npr)}</b>
                </span>
              </button>
            ))}
          </div>
        ) : (
          <p className="inventory-no-products">{loading ? 'Loading product catalog…' : 'No matching products yet. Add a product above to start your catalog.'}</p>
        )}
      </section>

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
      {detailProduct && (
        <div className="inventory-detail-backdrop">
          <section className="inventory-product-detail" role="dialog" aria-modal="true" aria-labelledby="product-detail-title">
            <header><span>Product record</span><button className="quiet-action" type="button" onClick={() => setDetailProductId('')}>Close</button></header>
            <div className="inventory-detail-content">
              <div className="inventory-detail-image">
                {detailProduct.image_url
                  ? <img src={detailProduct.image_url} alt={`${detailProduct.name} product`} />
                  : <span className="inventory-product-placeholder"><Boxes size={28} />No product image</span>}
              </div>
              <div className="inventory-detail-main">
                <span className="record-id">{detailProduct.sku}</span>
                <h2 id="product-detail-title">{detailProduct.name}</h2>
                <p>{detailProduct.category || 'Uncategorized'} · {detailProduct.base_unit_code}</p>
                {detailProduct.description && <p className="inventory-detail-description">{detailProduct.description}</p>}
                <div className="inventory-detail-prices">
                  <div><span>Sale price / {detailProduct.base_unit_code}</span><strong>{formatNpr(detailProduct.sale_price_npr)}</strong></div>
                  <div><span>Expected cost / {detailProduct.base_unit_code}</span><strong>{formatNpr(detailProduct.expected_cost_npr)}</strong></div>
                </div>
                <h3>Units</h3>
                <ul className="inventory-detail-list">{detailProduct.conversions.map((conversion) => <li key={conversion.unitCode}><span>{conversion.unitCode}</span><span>{conversion.toBaseFactor} {detailProduct.base_unit_code}</span></li>)}</ul>
                <h3>Materials / composition</h3>
                {detailProduct.components.length > 0
                  ? <ul className="inventory-detail-list">{detailProduct.components.map((component) => <li key={component.productId}><span>{component.sku} · {component.name}</span><span>{component.quantity} {component.unitCode}</span></li>)}</ul>
                  : <p className="inventory-no-materials">No materials have been defined for this product.</p>}
                <label className="inventory-replace-image">Add or replace image<input type="file" accept="image/png,image/jpeg,image/webp" disabled={uploadingImage} onChange={(event) => void replaceProductImage(event)} /></label>
                {uploadingImage && <p role="status">Uploading image…</p>}
              </div>
            </div>
          </section>
        </div>
      )}
    </section>
  );
}

function apiRequest(path: string, accessToken: string, options: RequestInit = {}): Promise<Response> {
  return fetch(path, {
    ...options,
    headers: {
      authorization: `Bearer ${accessToken}`,
      ...(options.body && !(options.body instanceof FormData) ? { 'content-type': 'application/json' } : {}),
      ...options.headers,
    },
  });
}

async function readResponse(response: Response, fallback: string): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error(`${fallback} (HTTP ${response.status}; unreadable response).`);
  }
}

function validateImage(file: File): string {
  if (file.size > 5 * 1024 * 1024) return 'Product images must be no larger than 5 MB.';
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    return 'Choose a PNG, JPEG, or WebP product image.';
  }
  return '';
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
  const description = 'description' in value && typeof value.description === 'string' ? value.description : '';
  const imageUrl = 'image_url' in value && typeof value.image_url === 'string' ? value.image_url : null;
  if ('image_url' in value && value.image_url !== null && typeof value.image_url !== 'string') {
    throw new Error('The catalog returned an invalid product image URL.');
  }
  const rawComponents = 'components' in value ? value.components : [];
  if (!Array.isArray(rawComponents)) throw new Error('The catalog returned invalid product materials.');
  const components = rawComponents.map((item): ProductComponent => {
    if (
      typeof item !== 'object' ||
      item === null ||
      !('productId' in item) || typeof item.productId !== 'string' ||
      !('sku' in item) || typeof item.sku !== 'string' ||
      !('name' in item) || typeof item.name !== 'string' ||
      !('quantity' in item) || typeof item.quantity !== 'string' ||
      !('unitCode' in item) || typeof item.unitCode !== 'string'
    ) {
      throw new Error('The catalog returned invalid product material details.');
    }
    return {
      productId: item.productId,
      sku: item.sku,
      name: item.name,
      quantity: item.quantity,
      unitCode: item.unitCode,
    };
  });
  return {
    id: value.id,
    sku: value.sku,
    name: value.name,
    category: value.category,
    description,
    image_url: imageUrl,
    components,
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
  if (typeof value === 'object' && value !== null && 'message' in value) {
    if (typeof value.message === 'string') return new Error(value.message);
    if (Array.isArray(value.message) && value.message.every((item) => typeof item === 'string')) {
      return new Error(value.message.join(' '));
    }
  }
  if (typeof value === 'object' && value !== null && 'error' in value && typeof value.error === 'string') {
    return new Error(value.error);
  }
  return new Error(fallback);
}

function isBusinessType(value: unknown): value is BusinessType {
  return value === 'furniture' || value === 'tiles_marble' || value === 'hardware';
}

function formatNpr(amount: string): string {
  return `NPR ${Number(amount).toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
