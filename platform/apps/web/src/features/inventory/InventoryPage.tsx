import { useEffect, useMemo, useState } from 'react';
import { Boxes, Eye, LayoutGrid, List, Pencil, Plus, RotateCw, Search, Warehouse } from 'lucide-react';
import type { BusinessType } from '../dashboard/dashboard-data';
import { CustomSelect } from '../../components/controls';
import { unitOptions } from './units';
import { CategorySelect, normalizeProductType, productTypeLabel, productTypeOptions, type ProductType } from './categories';
import { EquipmentSection } from './EquipmentSection';
import { apiRequest, errorMessage, errorMessageFromBody } from '../../lib/api-client';
import { EmptyState, ErrorState, showToast } from '../../components/ui-states';
import { ModalShell } from '../../components/modal';

interface UnitConversion {
  unitCode: string;
  toBaseFactor: string;
}

interface ProductComponent {
  productId: string | null;
  sku: string;
  name: string;
  quantity: string | null; // null = quantity unknown (imported/homemade)
  unitCode: string;
}

interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  product_type: ProductType;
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
  linked_product_id?: string | null;
  linked_label?: string;
  quantity_unknown?: boolean;
  created_at: string;
}

interface InventoryPageProps {
  accessToken: string;
  businessType: BusinessType;
  title: string;
}

type MovementType = 'opening' | 'adjustment_in' | 'adjustment_out' | 'material_issue';

const movementOptions: { value: MovementType; label: string; incoming: boolean; explanation: string }[] = [
  { value: 'opening', label: 'Opening stock', incoming: true, explanation: 'Stock already in the shop when you start using the system. Enter it once — buying later is a Purchase.' },
  { value: 'material_issue', label: 'Material issue', incoming: false, explanation: 'Raw material used to make or repair a product. Name the finished product or custom order it was used for.' },
  { value: 'adjustment_in', label: 'Positive adjustment', incoming: true, explanation: 'Physical stock is more than the system: found item, count correction, repaired or returned item.' },
  { value: 'adjustment_out', label: 'Negative adjustment', incoming: false, explanation: 'Physical stock is less than the system: broken, damaged, lost or count correction.' },
];
const adjustmentReasons = ['Broken / Damaged', 'Lost', 'Count correction', 'Found extra stock', 'Repaired / Returned', 'Other'];
type ProductTab = 'all' | 'finished' | 'raw' | 'low';
type ProductSort = 'name' | 'stock_asc' | 'stock_desc' | 'price_asc' | 'price_desc';

export function InventoryPage({ accessToken, businessType, title }: InventoryPageProps) {
  const [products, setProducts] = useState<Product[]>([]);
  const [balances, setBalances] = useState<StockBalance[]>([]);
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [submittingProduct, setSubmittingProduct] = useState(false);
  const [submittingMovement, setSubmittingMovement] = useState(false);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [error, setError] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [productTab, setProductTab] = useState<ProductTab>('all');
  const [categoryFilter, setCategoryFilter] = useState('');
  const [productSort, setProductSort] = useState<ProductSort>('name');
  const [productView, setProductView] = useState<'grid' | 'list'>('grid');
  const [productModalOpen, setProductModalOpen] = useState(false);
  const [editingProductId, setEditingProductId] = useState('');
  const [movementModalOpen, setMovementModalOpen] = useState(false);
  const [movementReason, setMovementReason] = useState('Broken / Damaged');
  const [detailProductId, setDetailProductId] = useState('');
  const [productImage, setProductImage] = useState<File | null>(null);
  const [componentDrafts, setComponentDrafts] = useState<{ name: string; quantity: string; quantityUnknown: boolean }[]>([]);
  const [productForm, setProductForm] = useState({
    sku: '',
    name: '',
    category: '',
    productType: 'finished_good' as ProductType,
    description: '',
    baseUnitCode: 'piece',
    salePriceNpr: '',
    expectedCostNpr: '',
    conversionUnit: '',
    conversionFactor: '',
    openingQuantity: '',
    openingWarehouseCode: 'MAIN',
  });
  const [movementForm, setMovementForm] = useState({
    productId: '',
    type: 'opening' as MovementType,
    quantity: '',
    unitCode: '',
    unitCostNpr: '',
    warehouseCode: 'MAIN',
    reference: '',
    linkedProductId: '',
    linkedLabel: '',
    quantityUnknown: false,
  });
  const [imagePreviewUrl, setImagePreviewUrl] = useState('');
  useEffect(() => {
    if (!productImage) { setImagePreviewUrl(''); return; }
    let cancelled = false;
    const reader = new FileReader();
    reader.onload = () => { if (!cancelled && typeof reader.result === 'string') setImagePreviewUrl(reader.result); };
    reader.onerror = () => { if (!cancelled) setImagePreviewUrl(''); };
    reader.readAsDataURL(productImage);
    return () => { cancelled = true; };
  }, [productImage]);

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
      setError(errorMessage(loadError, 'Inventory could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadInventory();
  }, [accessToken]);

  const selectedProduct = products.find((product) => product.id === movementForm.productId);
  const detailProduct = products.find((product) => product.id === detailProductId);
  const selectedMovement = movementOptions.find((option) => option.value === movementForm.type);
  const stockByProduct = useMemo(() => {
    const map = new Map<string, { quantity: number; warehouses: string[]; value: number }>();
    for (const balance of balances) {
      const current = map.get(balance.product_id) ?? { quantity: 0, warehouses: [], value: 0 };
      current.quantity += Number(balance.quantity) || 0;
      current.value += Number(balance.inventory_value_npr) || 0;
      if (!current.warehouses.includes(balance.warehouse_code)) current.warehouses.push(balance.warehouse_code);
      map.set(balance.product_id, current);
    }
    return map;
  }, [balances]);
  const stockOf = (product: Product) => stockByProduct.get(product.id) ?? { quantity: 0, warehouses: [], value: 0 };
  const tabCounts = useMemo(() => ({
    all: products.length,
    finished: products.filter((product) => product.product_type === 'finished_good').length,
    raw: products.filter((product) => product.product_type === 'raw_material').length,
    low: products.filter((product) => (stockByProduct.get(product.id)?.quantity ?? 0) <= 5).length,
  }), [products, stockByProduct]);
  const categories = useMemo(() => [...new Set(products.map((product) => product.category).filter(Boolean))].sort(), [products]);
  const filteredProducts = useMemo(() => {
    const query = productSearch.trim().toLocaleLowerCase();
    const rows = products.filter((product) => {
      if (productTab === 'finished' && product.product_type !== 'finished_good') return false;
      if (productTab === 'raw' && product.product_type !== 'raw_material') return false;
      if (productTab === 'low' && (stockByProduct.get(product.id)?.quantity ?? 0) > 5) return false;
      if (categoryFilter && product.category !== categoryFilter) return false;
      return !query || `${product.sku} ${product.name} ${product.category}`.toLocaleLowerCase().includes(query);
    });
    const stock = (product: Product) => stockByProduct.get(product.id)?.quantity ?? 0;
    const price = (product: Product) => Number(product.product_type === 'raw_material' ? product.expected_cost_npr : product.sale_price_npr) || 0;
    return [...rows].sort((a, b) => productSort === 'stock_asc' ? stock(a) - stock(b)
      : productSort === 'stock_desc' ? stock(b) - stock(a)
      : productSort === 'price_asc' ? price(a) - price(b)
      : productSort === 'price_desc' ? price(b) - price(a)
      : a.name.localeCompare(b.name));
  }, [productSearch, products, productTab, categoryFilter, productSort, stockByProduct]);
  const visibleBalances = useMemo(() => balances.map((balance) => ({
    ...balance,
    product: products.find((product) => product.id === balance.product_id),
  })), [balances, products]);

  function openAddProduct() {
    setEditingProductId('');
    setProductForm({ sku: '', name: '', category: '', productType: productTab === 'raw' ? 'raw_material' : 'finished_good', description: '', baseUnitCode: 'piece', salePriceNpr: '', expectedCostNpr: '', conversionUnit: '', conversionFactor: '', openingQuantity: '', openingWarehouseCode: 'MAIN' });
    setComponentDrafts([]); setProductImage(null); setProductModalOpen(true);
  }
  function openEditProduct(product: Product) {
    const conversion = product.conversions.find((item) => item.unitCode !== product.base_unit_code);
    setEditingProductId(product.id);
    setProductForm({ sku: product.sku, name: product.name, category: product.category, productType: product.product_type, description: product.description ?? '', baseUnitCode: product.base_unit_code, salePriceNpr: String(Number(product.sale_price_npr)), expectedCostNpr: String(Number(product.expected_cost_npr)), conversionUnit: conversion?.unitCode ?? '', conversionFactor: conversion ? String(Number(conversion.toBaseFactor)) : '', openingQuantity: '', openingWarehouseCode: 'MAIN' });
    setComponentDrafts(product.components.map((component) => ({ name: component.name, quantity: component.quantity ? String(Number(component.quantity)) : '', quantityUnknown: component.quantity === null })));
    setProductImage(null); setProductModalOpen(true);
  }
  function openMovement(product?: Product) {
    if (product) setMovementForm((current) => ({ ...current, productId: product.id, unitCode: '', type: product.product_type === 'raw_material' ? 'material_issue' : current.type }));
    setMovementModalOpen(true);
  }

  async function createProduct(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    
    const conversionUnit = productForm.conversionUnit.trim();
    const conversionFactor = productForm.conversionFactor.trim();
    if (Boolean(conversionUnit) !== Boolean(conversionFactor)) {
      showToast('warning', 'Enter both a purchase unit and its base-unit quantity, or leave both fields blank.');
      return;
    }
    const isBaseUnit = conversionUnit.toLowerCase() === productForm.baseUnitCode.trim().toLowerCase();
    const isIdentityConversion = /^1(?:\.0+)?$/.test(conversionFactor);
    if (conversionUnit && isBaseUnit && !isIdentityConversion) {
      setError('The purchase unit matches the base unit. Leave the optional conversion blank or choose a different purchase unit.');
      return;
    }
    const openingQuantity = productForm.openingQuantity.trim();
    if (openingQuantity && !/^(?:[1-9][0-9]{0,9})(?:\.[0-9]{1,4})?$|^0\.[0-9]{0,3}[1-9]$/.test(openingQuantity)) {
      const validationMessage = 'Enter an opening quantity greater than 0, or leave it blank for no stock.';
      setError(validationMessage);
      showToast('error', validationMessage);
      return;
    }
    if (componentDrafts.some(({ name, quantity, quantityUnknown }) => !name.trim() || (!quantityUnknown && !quantity))) {
      setError('Type a material name for every row, and enter its quantity or tick "Quantity unknown".');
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
      const response = await apiRequest(editingProductId ? `/api/v1/catalog/products/${encodeURIComponent(editingProductId)}` : '/api/v1/catalog/products', accessToken, {
        method: editingProductId ? 'PATCH' : 'POST',
        body: JSON.stringify({
          sku: productForm.sku,
          name: productForm.name,
          category: productForm.category,
          productType: productForm.productType,
          description: productForm.description,
          baseUnitCode: productForm.baseUnitCode,
          salePriceNpr: productForm.salePriceNpr,
          expectedCostNpr: productForm.expectedCostNpr,
          conversions,
          components: componentDrafts.map((draft) => {
            const match = products.find((item) =>
              item.name.toLowerCase() === draft.name.trim().toLowerCase() ||
              item.sku.toLowerCase() === draft.name.trim().toLowerCase());
            return {
              ...(match ? { productId: match.id } : { name: draft.name.trim() }),
              quantity: draft.quantityUnknown ? null : draft.quantity,
            };
          }),
        }),
      });
      let result: unknown;
      try {
        result = await response.json();
      } catch {
        throw new Error('The catalog returned an unreadable response. Please try again.');
      }
      if (!response.ok) throw responseError(result, 'Product could not be saved.');
      const product = parseProduct(result);
      setProducts((current) => [...current.filter((item) => item.id !== product.id), product].sort((a, b) => a.name.localeCompare(b.name)));
      setMovementForm((current) => ({ ...current, productId: current.productId || product.id }));
      setDetailProductId(product.id);
      // Opening stock is posted in the same submit, right after the product
      // exists, valued at the expected cost. Blank quantity = no stock.
      // If the movement fails the product stays saved and the movement form
      // below is prefilled so the owner can record it in one click.
      let openingStockFailure = '';
      if (openingQuantity && !editingProductId) {
        const warehouseCode = productForm.openingWarehouseCode.trim() || 'MAIN';
        try {
          const movementResponse = await apiRequest('/api/v1/inventory/movements', accessToken, {
            method: 'POST',
            body: JSON.stringify({
              productId: product.id,
              type: 'opening',
              quantity: openingQuantity,
              unitCode: product.base_unit_code,
              unitCostNpr: productForm.expectedCostNpr,
              warehouseCode,
              reference: 'Opening stock',
              idempotencyKey: crypto.randomUUID(),
            }),
          });
          const movementBody: unknown = await movementResponse.json();
          if (!movementResponse.ok) throw responseError(movementBody, 'Opening stock could not be recorded.');
        } catch (movementError) {
          openingStockFailure = errorMessage(movementError, 'Opening stock could not be recorded.');
          setMovementForm((current) => ({
            ...current,
            productId: product.id,
            type: 'opening',
            quantity: openingQuantity,
            unitCode: product.base_unit_code,
            unitCostNpr: productForm.expectedCostNpr,
            warehouseCode,
            reference: 'Opening stock',
          }));
        }
      }
      let imageUploadFailure = '';
      if (productImage) {
        try {
          await uploadProductImage(product.id, productImage);
        } catch (uploadError) {
          imageUploadFailure = errorMessage(uploadError, 'Image upload failed.');
        }
      }
      setProductForm({
        sku: '',
        name: '',
        category: '',
        productType: 'finished_good',
        description: '',
        baseUnitCode: 'piece',
        salePriceNpr: '0',
        expectedCostNpr: '0',
        conversionUnit: '',
        conversionFactor: '',
        openingQuantity: '',
        openingWarehouseCode: 'MAIN',
      });
      setProductImage(null);
      setComponentDrafts([]);
      const openingRecorded = Boolean(openingQuantity) && !openingStockFailure;
      const successMessage = openingRecorded
        ? `Product ${product.sku} saved with opening stock ${openingQuantity} ${product.base_unit_code}.`
        : `Product ${product.sku} ${editingProductId ? 'updated' : 'saved'}.`;
      showToast('success', imageUploadFailure
        ? `Product ${product.sku} was saved. Open its details to retry the image upload.`
        : successMessage);
      if (openingStockFailure) {
        const failureMessage = `Product ${product.sku} was saved, but its opening stock could not be recorded: ${openingStockFailure} Stock Movement is filled in — tap Record movement to retry.`;
        setError(failureMessage);
        showToast('error', failureMessage);
      } else if (imageUploadFailure) {
        setError(`Product was saved, but its image could not be uploaded: ${imageUploadFailure}`);
        showToast('error', `Product ${product.sku} saved, but its image could not be uploaded.`);
      } else {
        showToast('success', successMessage);
      }
      setProductModalOpen(false);
      if (openingStockFailure) setMovementModalOpen(true);
      setEditingProductId('');
      if (openingRecorded) await loadInventory();
    } catch (saveError) {
      showToast('error', errorMessage(saveError, 'Product could not be saved.'));
    } finally {
      setSubmittingProduct(false);
    }
  }

  async function createMovement(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError('');
    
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
          reference: (movementForm.type === 'adjustment_out' || movementForm.type === 'adjustment_in') ? [movementReason, movementForm.reference.trim()].filter(Boolean).join(': ') : movementForm.reference,
          linkedProductId: movementForm.type === 'material_issue' ? movementForm.linkedProductId || null : null,
          linkedLabel: movementForm.type === 'material_issue' ? movementForm.linkedLabel : '',
          quantityUnknown: movementForm.type === 'material_issue' && movementForm.quantityUnknown,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw responseError(result, 'Stock movement could not be recorded.');
      showToast('success', 'Stock movement recorded.');
      setMovementForm((current) => ({
        ...current,
        quantity: '',
        unitCostNpr: '',
        reference: '',
        linkedProductId: '',
        linkedLabel: '',
        quantityUnknown: false,
      }));
      setMovementModalOpen(false);
      await loadInventory();
    } catch (saveError) {
      showToast('error', errorMessage(saveError, 'Stock movement could not be recorded.'));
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
      showToast('error', validationMessage);
      return;
    }
    setError('');
    
    setUploadingImage(true);
    try {
      await uploadProductImage(detailProduct.id, file);
      showToast('success', `Image saved for ${detailProduct.sku}.`);
    } catch (uploadError) {
      const failureMessage = `Image could not be saved for ${detailProduct.sku}: ${errorMessage(uploadError, 'Product image could not be uploaded.')}`;
      setError(failureMessage);
      showToast('error', failureMessage);
    } finally {
      setUploadingImage(false);
    }
  }

  return (
    <section className="preview-page live-inventory-page" aria-label={`${title} live page`}>
      <header className="inventory-page-head">
        <div>
          <h1>Products</h1>
          <p>Finished goods you sell and raw materials you use — with live stock counts.</p>
        </div>
        <div className="inventory-head-actions">
          <button type="button" className="secondary-action" onClick={() => openMovement()} disabled={products.length === 0}><RotateCw size={16} /> Stock Movement</button>
          <button type="button" className="primary-action" onClick={openAddProduct}><Plus size={16} /> Add Product</button>
        </div>
      </header>

      {error && <ErrorState title="This needs attention" description={error} onRetry={() => void loadInventory()} />}
      <section className="inventory-products panel" aria-label="Products">
        <div className="inventory-tabs" role="tablist" aria-label="Product type filter">
          {([['all', 'All Products'], ['finished', 'Finished Goods (Sellable)'], ['raw', 'Raw Materials (Non-sellable)'], ['low', 'Low Stock']] as [ProductTab, string][]).map(([value, label]) => (
            <button key={value} type="button" role="tab" aria-selected={productTab === value} className={productTab === value ? 'inventory-tab active' : 'inventory-tab'} onClick={() => setProductTab(value)}>{label} <span>{tabCounts[value]}</span></button>
          ))}
        </div>
        <div className="inventory-toolbar">
          <label className="inventory-search"><Search size={16} /><input aria-label="Search products" value={productSearch} onChange={(event) => setProductSearch(event.target.value)} placeholder="Search SKU, product or category" /></label>
          <label className="inventory-filter">Category<CustomSelect aria-label="Filter by category" value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)}><option value="">All categories</option>{categories.map((category) => <option key={category} value={category}>{category}</option>)}</CustomSelect></label>
          <label className="inventory-filter">Sort<CustomSelect aria-label="Sort products" value={productSort} onChange={(event) => setProductSort(event.target.value as ProductSort)}><option value="name">Name A–Z</option><option value="stock_asc">Stock: low to high</option><option value="stock_desc">Stock: high to low</option><option value="price_asc">Price: low to high</option><option value="price_desc">Price: high to low</option></CustomSelect></label>
          <div className="inventory-view-toggle" aria-label="View mode">
            <button type="button" aria-label="Grid view" aria-pressed={productView === 'grid'} className={productView === 'grid' ? 'active' : ''} onClick={() => setProductView('grid')}><LayoutGrid size={16} /></button>
            <button type="button" aria-label="List view" aria-pressed={productView === 'list'} className={productView === 'list' ? 'active' : ''} onClick={() => setProductView('list')}><List size={16} /></button>
          </div>
        </div>
        {loading ? <p className="inventory-no-products">Loading products…</p> : filteredProducts.length > 0 ? (
          <div className={productView === 'grid' ? 'inventory-card-grid' : 'inventory-card-list'}>
            {filteredProducts.map((product) => {
              const stock = stockOf(product);
              const status = stockStatus(stock.quantity);
              const raw = product.product_type === 'raw_material';
              return (
                <article className="inventory-card" key={product.id}>
                  <div className="inventory-card-media">
                    {product.image_url ? <img src={product.image_url} alt="" loading="lazy" /> : <span className="inventory-card-initial" aria-hidden>{product.name.trim().charAt(0).toUpperCase() || 'P'}</span>}
                    <span className={`inventory-type-badge ${raw ? 'raw' : 'finished'}`}>{raw ? 'Raw Material · Non-sellable' : 'Finished Good · Sellable'}</span>
                  </div>
                  <div className="inventory-card-body">
                    <div className="inventory-card-title"><strong>{product.name}</strong><span className="record-id">{product.sku}</span></div>
                    <span className="inventory-card-meta">{product.category || 'Uncategorized'}{stock.warehouses.length ? ` · ${stock.warehouses.join(', ')}` : ''}</span>
                    <div className="inventory-stock-count"><strong>{trimDecimal(stock.quantity)} {product.base_unit_code}</strong><span>in stock</span><em className={`inventory-stock-status ${status.tone}`}>{status.label}</em></div>
                    <div className="inventory-card-price"><span>{raw ? 'Cost' : 'Sale price'} / {product.base_unit_code}</span><b>{formatNpr(raw ? product.expected_cost_npr : product.sale_price_npr)}</b></div>
                    <div className="inventory-card-actions">
                      <button type="button" className="quiet-action view-action" onClick={() => setDetailProductId(product.id)}><Eye size={15} /> View</button>
                      <button type="button" className="quiet-action edit-action" onClick={() => openEditProduct(product)}><Pencil size={15} /> Edit</button>
                      <button type="button" className="quiet-action movement-action" onClick={() => openMovement(product)}><RotateCw size={15} /> Stock Movement</button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <EmptyState title={products.length === 0 ? 'No products yet' : 'No products match this filter'} description={products.length === 0 ? 'Add your first finished good or raw material.' : 'Try another tab, category or search.'} action={<button type="button" className="primary-action" onClick={openAddProduct}>Add Product</button>} />
        )}
      </section>

      <section className="preview-table-panel panel list-panel" aria-label="Live stock balances">
        <div className="preview-table-toolbar">
          <div className="preview-table-title"><h2>Stock balances</h2></div>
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
                  <td>{trimDecimal(balance.quantity)} {product?.base_unit_code ?? ''}</td>
                  <td>{formatNpr(balance.average_unit_cost_npr)}</td>
                  <td>{formatNpr(balance.inventory_value_npr)}</td>
                  <td>{balance.warehouse_code}</td>
                </tr>
              ))}
              {!loading && visibleBalances.length === 0 && (
                <tr><td colSpan={6}><EmptyState title="No stock yet" description="Add a product, then record its opening stock." action={<button type="button" className="primary-action" onClick={() => openMovement()}>Record opening stock</button>} /></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="preview-table-panel panel" aria-label="Live stock movement history">
        <div className="preview-table-toolbar">
          <div className="preview-table-title"><h2>Stock ledger</h2><p>Bought · issued · damaged · balance</p></div>
          <span className="live-record-pill"><RotateCw size={14} /> {movements.length} movements</span>
        </div>
        <div className="preview-table-scroll">
          <table className="preview-table">
            <thead><tr><th scope="col">Reference</th><th scope="col">Product</th><th scope="col">Movement</th><th scope="col">Quantity</th><th scope="col">Balance after</th><th scope="col">Unit cost</th><th scope="col">Warehouse / time</th></tr></thead>
            <tbody>
              {movements.map((movement) => {
                const product = products.find((candidate) => candidate.id === movement.product_id);
                return (
                  <tr key={movement.id}>
                    <td><span className="record-id">{movement.source_reference || movement.id.slice(0, 8)}</span></td>
                    <td><strong className="record-primary">{product?.name ?? product?.sku ?? movement.product_id}</strong></td>
                    <td>{movementLabel(movement.movement_type)}{(movement.linked_label || movement.linked_product_id) && <small> → {movement.linked_label || products.find((item) => item.id === movement.linked_product_id)?.name || 'linked product'}</small>}</td>
                    <td>{movement.quantity_unknown ? 'Quantity unknown' : `${trimDecimal(movement.quantity_delta)} ${movement.unit_code}`}</td><td>{trimDecimal(runningBalance(movements, movement))} {movement.unit_code}</td>
                    <td>{formatNpr(movement.unit_cost_npr)}</td>
                    <td>{movement.warehouse_code}<small>{new Date(movement.created_at).toLocaleString('en-NP')}</small></td>
                  </tr>
                );
              })}
              {!loading && movements.length === 0 && (
                <tr><td colSpan={7}><EmptyState title="No stock movements yet" description="Opening stock, purchases and sales will appear here as movements." action={<button type="button" className="primary-action" onClick={() => openMovement()}>Record first movement</button>} /></td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
      <section className="preview-table-panel panel" aria-label="Material consumption report">
        <div className="preview-table-toolbar"><div className="preview-table-title"><h2>Material consumption</h2><p>Issued to product / order</p></div></div>
        <div className="preview-table-scroll"><table className="preview-table">
          <thead><tr><th scope="col">Used for</th><th scope="col">Material</th><th scope="col">Issued</th><th scope="col">Unknown qty</th></tr></thead>
          <tbody>{consumptionRows(movements, products).map((row) => (
            <tr key={row.key}><td><strong className="record-primary">{row.linked}</strong></td><td>{row.material}</td><td>{row.quantity} {row.unit}</td><td>{row.unknown}</td></tr>
          ))}{consumptionRows(movements, products).length === 0 && <tr><td colSpan={4}><EmptyState title="No material issued yet" description="Use Stock Movement and choose Material issue." /></td></tr>}</tbody>
        </table></div>
      </section>
      <EquipmentSection accessToken={accessToken} />
      {productModalOpen && (
        <ModalShell title={editingProductId ? 'Edit Product' : 'Add Product'} subtitle={editingProductId ? 'SKU and base unit stay fixed so stock history stays correct.' : 'Finished good you sell, or raw material you use.'} icon={<Plus size={18} />} size="lg" busy={submittingProduct} onClose={() => setProductModalOpen(false)} onSubmit={(event) => void createProduct(event)} footer={<><button type="button" className="secondary-action" onClick={() => setProductModalOpen(false)}>Cancel</button><button type="submit" className="primary-action" disabled={submittingProduct}>{submittingProduct ? 'Saving…' : editingProductId ? 'Save changes' : 'Save product'}</button></>}>
          <div className="live-form-grid">
            <label>SKU<input required disabled={Boolean(editingProductId)} maxLength={64} placeholder="e.g. SOF-001" value={productForm.sku} onChange={(event) => setProductForm({ ...productForm, sku: event.target.value })} /></label>
            <label>Product name<input required maxLength={160} placeholder="e.g. Sofa 4 seated pink" value={productForm.name} onChange={(event) => setProductForm({ ...productForm, name: event.target.value })} /></label>
            <CategorySelect value={productForm.category} existingCategories={products.map((product) => product.category)} onChange={(category) => setProductForm({ ...productForm, category })} />
            <label>Product type<CustomSelect required aria-label="Product type" value={productForm.productType} onChange={(event) => setProductForm({ ...productForm, productType: event.target.value as ProductType })}>{productTypeOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</CustomSelect><small className="field-hint">Raw material never sold.</small></label>
            <label className="inventory-description-field">Description<textarea maxLength={2000} rows={3} value={productForm.description} onChange={(event) => setProductForm({ ...productForm, description: event.target.value })} placeholder="Details that help staff identify the exact item" /></label>
            <label>Base unit code<CustomSelect required disabled={Boolean(editingProductId)} aria-label="Base unit code" value={productForm.baseUnitCode} placeholder="Select unit, e.g. Piece" onChange={(event) => setProductForm({ ...productForm, baseUnitCode: event.target.value })}>{unitOptions.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}</CustomSelect><small className="field-hint">Counted/sold unit.</small></label>
            <label>Sale price per base unit (NPR)<input required inputMode="decimal" placeholder="e.g. 65000" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" value={productForm.salePriceNpr} onChange={(event) => setProductForm({ ...productForm, salePriceNpr: event.target.value })} /></label>
            <label>Expected cost per base unit (NPR)<input required inputMode="decimal" placeholder="e.g. 45000" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" value={productForm.expectedCostNpr} onChange={(event) => setProductForm({ ...productForm, expectedCostNpr: event.target.value })} /></label>
            <label>Optional purchase unit<CustomSelect aria-label="Optional purchase unit" value={productForm.conversionUnit} placeholder="None — bought in base unit" onChange={(event) => setProductForm({ ...productForm, conversionUnit: event.target.value, conversionFactor: event.target.value ? productForm.conversionFactor : '' })}><option value="">None — bought in base unit</option>{unitOptions.filter((unit) => unit.value !== productForm.baseUnitCode).map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}</CustomSelect><small className="field-hint">Only if bought differently.</small></label>
{productForm.conversionUnit && <label>Base units per purchase unit<input aria-label="Base units per purchase unit" inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,6})?" value={productForm.conversionFactor} onChange={(event) => setProductForm({ ...productForm, conversionFactor: event.target.value })} placeholder="e.g. 12 pieces in one box" /><small className="field-hint">How many {productForm.baseUnitCode} are in one {productForm.conversionUnit}?</small></label>}
            {!editingProductId && <label>Opening quantity (optional)<input aria-label="Opening quantity" inputMode="decimal" placeholder="e.g. 5 — leave blank for no stock" value={productForm.openingQuantity} onChange={(event) => setProductForm({ ...productForm, openingQuantity: event.target.value })} /><small className="field-hint">Optional — stock you already have.</small></label>}
            {!editingProductId && productForm.openingQuantity.trim() && <label>Opening warehouse code<input aria-label="Opening warehouse code" maxLength={40} placeholder="e.g. MAIN" value={productForm.openingWarehouseCode} onChange={(event) => setProductForm({ ...productForm, openingWarehouseCode: event.target.value })} /><small className="field-hint">Optional — MAIN = main godown.</small></label>}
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
            <div className="inventory-materials-heading"><div><h3>Materials / components</h3></div><button className="secondary-action" type="button" onClick={() => setComponentDrafts((current) => [...current, { name: '', quantity: '', quantityUnknown: false }])}>Add material</button></div>
            
            {componentDrafts.map((component, index) => (
              <div className="inventory-material-row" key={`component-${index}`}>
                <label>Material<input required maxLength={160} list="material-suggestions" value={component.name} onChange={(event) => setComponentDrafts((current) => current.map((item, row) => row === index ? { ...item, name: event.target.value } : item))} placeholder="e.g. Teak wood, foam, fabric" /></label>
                <label>Quantity per product<input inputMode="decimal" disabled={component.quantityUnknown} pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,6})?" value={component.quantityUnknown ? '' : component.quantity} onChange={(event) => setComponentDrafts((current) => current.map((item, row) => row === index ? { ...item, quantity: event.target.value } : item))} placeholder={component.quantityUnknown ? 'Quantity unknown' : 'e.g. 2.5'} /></label>
                <label className="inventory-unknown-qty"><input type="checkbox" checked={component.quantityUnknown} onChange={(event) => setComponentDrafts((current) => current.map((item, row) => row === index ? { ...item, quantityUnknown: event.target.checked } : item))} /> Quantity unknown</label>
                <button className="quiet-action" type="button" aria-label={`Remove material ${index + 1}`} onClick={() => setComponentDrafts((current) => current.filter((_, row) => row !== index))}>Remove</button>
              </div>
            ))}
            <datalist id="material-suggestions">{products.map((product) => <option key={product.id} value={product.name} />)}</datalist>
          </div>
        </ModalShell>
      )}
      {movementModalOpen && (
        <ModalShell title="Stock Movement" subtitle="Opening stock, material issue, or adjustment for broken, lost or miscounted stock." icon={<RotateCw size={18} />} size="lg" busy={submittingMovement} onClose={() => setMovementModalOpen(false)} onSubmit={(event) => void createMovement(event)} footer={<><button type="button" className="secondary-action" onClick={() => setMovementModalOpen(false)}>Cancel</button><button type="submit" className="primary-action" disabled={submittingMovement || products.length === 0}>{submittingMovement ? 'Recording…' : 'Record movement'}</button></>}>
          <div className="live-form-grid">
            <label>Product<CustomSelect required value={movementForm.productId} onChange={(event) => setMovementForm({ ...movementForm, productId: event.target.value, unitCode: '' })}><option value="">Select a product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.sku} · {product.name}</option>)}</CustomSelect></label>
            <label>Movement<CustomSelect value={movementForm.type} onChange={(event) => setMovementForm({ ...movementForm, type: event.target.value as MovementType })}>{movementOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</CustomSelect></label>
            <p className="movement-explanation">{selectedMovement?.explanation}{selectedProduct ? ` Current stock: ${trimDecimal(stockOf(selectedProduct).quantity)} ${selectedProduct.base_unit_code}.` : ''}</p>
            {(movementForm.type === 'adjustment_out' || movementForm.type === 'adjustment_in') && <label>Reason<CustomSelect aria-label="Adjustment reason" value={movementReason} onChange={(event) => setMovementReason(event.target.value)}>{adjustmentReasons.map((reason) => <option key={reason} value={reason}>{reason}</option>)}</CustomSelect></label>}
            <label>Quantity<input required={!movementForm.quantityUnknown} disabled={movementForm.quantityUnknown} inputMode="decimal" placeholder={movementForm.quantityUnknown ? 'Quantity unknown' : 'e.g. 5'} pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,4})?" value={movementForm.quantityUnknown ? '' : movementForm.quantity} onChange={(event) => setMovementForm({ ...movementForm, quantity: event.target.value })} /></label>
            <label>Unit<CustomSelect required value={movementForm.unitCode || selectedProduct?.base_unit_code || ''} onChange={(event) => setMovementForm({ ...movementForm, unitCode: event.target.value })} disabled={!selectedProduct}>{selectedProduct?.conversions.map((conversion) => <option key={conversion.unitCode} value={conversion.unitCode}>{conversion.unitCode} ({conversion.toBaseFactor} base units)</option>)}</CustomSelect></label>
            {selectedMovement?.incoming && <label>Cost per selected unit (NPR)<input required inputMode="decimal" placeholder="e.g. 45000" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?" value={movementForm.unitCostNpr} onChange={(event) => setMovementForm({ ...movementForm, unitCostNpr: event.target.value })} /></label>}
            <label>Warehouse code<input required maxLength={40} placeholder="e.g. MAIN" value={movementForm.warehouseCode} onChange={(event) => setMovementForm({ ...movementForm, warehouseCode: event.target.value })} /></label>
            {movementForm.type === 'material_issue' && <>
              <label>Used for (finished product)<CustomSelect aria-label="Used for finished product" value={movementForm.linkedProductId} onChange={(event) => setMovementForm({ ...movementForm, linkedProductId: event.target.value })}><option value="">Select finished product</option>{products.filter((product) => product.product_type === 'finished_good').map((product) => <option key={product.id} value={product.id}>{product.sku} · {product.name}</option>)}</CustomSelect><small className="field-hint">Or type order below.</small></label>
              <label>Custom order / batch<input maxLength={160} placeholder="e.g. 10 lowbeds" value={movementForm.linkedLabel} onChange={(event) => setMovementForm({ ...movementForm, linkedLabel: event.target.value })} /></label>
              <label className="inventory-unknown-qty"><input type="checkbox" checked={movementForm.quantityUnknown} onChange={(event) => setMovementForm({ ...movementForm, quantityUnknown: event.target.checked })} /> Quantity unknown</label>
            </>}
            <label>Reference<input maxLength={120} value={movementForm.reference} onChange={(event) => setMovementForm({ ...movementForm, reference: event.target.value })} placeholder="Optional purchase or note reference" /></label>
          </div>
        </ModalShell>
      )}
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
                <p>{detailProduct.category || 'Uncategorized'} · {productTypeLabel(detailProduct.product_type)} · {detailProduct.base_unit_code}</p>
                {detailProduct.description && <p className="inventory-detail-description">{detailProduct.description}</p>}
                <div className="inventory-stock-count"><strong>{trimDecimal(stockOf(detailProduct).quantity)} {detailProduct.base_unit_code}</strong><span>in stock{stockOf(detailProduct).warehouses.length ? ` · ${stockOf(detailProduct).warehouses.join(', ')}` : ''}</span><em className={`inventory-stock-status ${stockStatus(stockOf(detailProduct).quantity).tone}`}>{stockStatus(stockOf(detailProduct).quantity).label}</em></div>
                <div className="inventory-card-actions"><button type="button" className="quiet-action" onClick={() => { setDetailProductId(''); openEditProduct(detailProduct); }}><Pencil size={15} /> Edit</button><button type="button" className="quiet-action" onClick={() => { setDetailProductId(''); openMovement(detailProduct); }}><RotateCw size={15} /> Stock Movement</button></div>
                <div className="inventory-detail-prices">
                  <div><span>Sale price / {detailProduct.base_unit_code}</span><strong>{formatNpr(detailProduct.sale_price_npr)}</strong></div>
                  <div><span>Expected cost / {detailProduct.base_unit_code}</span><strong>{formatNpr(detailProduct.expected_cost_npr)}</strong></div>
                </div>
                <h3>Units</h3>
                <ul className="inventory-detail-list">{detailProduct.conversions.map((conversion) => <li key={conversion.unitCode}><span>{conversion.unitCode}</span><span>{conversion.toBaseFactor} {detailProduct.base_unit_code}</span></li>)}</ul>
                <h3>Materials / composition</h3>
                {detailProduct.components.length > 0
                  ? <ul className="inventory-detail-list">{detailProduct.components.map((component, index) => <li key={component.productId ?? `${component.name}-${index}`}><span>{component.sku ? `${component.sku} · ` : ''}{component.name}</span><span>{component.quantity === null ? 'Quantity unknown' : `${trimDecimal(component.quantity)} ${component.unitCode}`}</span></li>)}</ul>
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


function movementLabel(type: string): string {
  return ({ opening: 'Opening stock', adjustment_in: 'Found / issued back', adjustment_out: 'Damage / loss', material_issue: 'Material issue', purchase: 'Bought', sale: 'Sold' } as Record<string, string>)[type] ?? type.replaceAll('_', ' ');
}
function runningBalance(movements: StockMovement[], target: StockMovement): string {
  const chronological = [...movements].reverse();
  let balance = 0;
  for (const movement of chronological) {
    if (movement.product_id === target.product_id && movement.warehouse_code === target.warehouse_code) {
      balance += Number(movement.quantity_delta) || 0;
    }
    if (movement.id === target.id) break;
  }
  return String(Math.round(balance * 10000) / 10000);
}
function consumptionRows(movements: StockMovement[], products: Product[]) {
  const rows = new Map<string, { key: string; linked: string; material: string; quantity: number; unit: string; unknown: number }>();
  for (const movement of movements.filter((item) => item.movement_type === 'material_issue')) {
    const linked = movement.linked_label || products.find((item) => item.id === movement.linked_product_id)?.name || 'Linked product';
    const material = products.find((item) => item.id === movement.product_id)?.name ?? movement.product_id;
    const key = `${linked}|${material}|${movement.unit_code}`;
    const row = rows.get(key) ?? { key, linked, material, quantity: 0, unit: movement.unit_code, unknown: 0 };
    if (movement.quantity_unknown) row.unknown += 1;
    else row.quantity += Math.abs(Number(movement.quantity_delta) || 0);
    rows.set(key, row);
  }
  return [...rows.values()];
}
async function readResponse(response: Response, fallback: string): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error(fallback);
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
      !('productId' in item) || (item.productId !== null && typeof item.productId !== 'string') ||
      !('sku' in item) || typeof item.sku !== 'string' ||
      !('name' in item) || typeof item.name !== 'string' ||
      !('quantity' in item) || (item.quantity !== null && typeof item.quantity !== 'string') ||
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
    product_type: normalizeProductType('product_type' in value ? value.product_type : undefined),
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
      linked_product_id: 'linked_product_id' in item && typeof item.linked_product_id === 'string' ? item.linked_product_id : null,
      linked_label: 'linked_label' in item && typeof item.linked_label === 'string' ? item.linked_label : '',
      quantity_unknown: 'quantity_unknown' in item && item.quantity_unknown === true,
      created_at: item.created_at,
    };
  });
}

function responseError(value: unknown, fallback: string): Error {
  return new Error(errorMessageFromBody(value, fallback));
}

function isBusinessType(value: unknown): value is BusinessType {
  return value === 'furniture' || value === 'tiles_marble' || value === 'hardware';
}

export function trimDecimal(value: string | number): string {
  const number = Number(value);
  if (!Number.isFinite(number)) return String(value);
  return number.toLocaleString('en-NP', { maximumFractionDigits: 4 });
}
function stockStatus(quantity: number): { label: string; tone: string } {
  if (quantity <= 0) return { label: 'Out of stock', tone: 'out' };
  if (quantity <= 5) return { label: 'Low stock', tone: 'low' };
  return { label: 'In stock', tone: 'in' };
}
function formatNpr(amount: string): string {
  return `NPR ${Number(amount).toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
