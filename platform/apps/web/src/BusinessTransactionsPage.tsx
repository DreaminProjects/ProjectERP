import { useEffect, useMemo, useRef, useState } from 'react';
import { BarChart3, BriefcaseBusiness, Download, Eye, Maximize2, Plus, Printer, ReceiptText, RotateCcw, ShoppingCart, Trash2, Truck, X } from 'lucide-react';
import { BrandLogo } from './brand';
import { ReceiptDocument } from './ReceiptDocument';
import { PartySelectorWithCreate, type InlineNewParty, type PartyOption } from './PartySelectorWithCreate';
import { CustomSelect, DateField, todayIso } from './controls';
import { unitOptions } from './units';
import { CategorySelect, normalizeProductType, productTypeOptions, type ProductType } from './categories';
import { apiRequest, errorMessage, errorMessageFromBody } from './api-client';
import { EmptyState, ErrorState, FieldError, SuccessToast } from './ui-states';
import { firstInvalidFieldId, hasMoneyFormErrors, validateMoneyForm, type MoneyFormErrors } from './validation';

type Mode = 'purchase' | 'sale' | 'supplier' | 'customer';

interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  product_type: ProductType;
  base_unit_code: string;
  sale_price_npr: string;
  expected_cost_npr: string;
  conversions: { unitCode: string; toBaseFactor: string }[];
}

interface Party {
  id: string;
  party_type: 'supplier' | 'customer';
  name: string;
  phone: string;
  email: string;
  pan: string;
  address: string;
  balance_npr: string;
  transaction_count: number;
  last_transaction_at: string | null;
}

interface StockBalance {
  product_id: string;
  warehouse_code: string;
  quantity: string;
}

interface Transaction {
  id: string;
  reference: string;
  warehouse_code?: string;
  total_npr: string;
  paid_npr: string;
  balance_npr: string;
  created_at: string;
  party_name: string;
  line_count: number;
}

interface TransactionDetail {
  id: string;
  transaction_type: 'purchase' | 'sale';
  reference: string;
  warehouse_code: string;
  total_npr: string;
  paid_npr: string;
  balance_npr: string;
  created_at: string;
  party_name: string;
  party_phone: string;
  party_email: string;
  party_pan?: string;
  party_address?: string;
  lines: {
    id: string;
    product_id: string;
    quantity: string;
    unit_code: string;
    unit_price_npr: string;
    line_total_npr: string;
  }[];
  settlements: {
    id: string;
    amount_npr: string;
    payment_date: string;
    reference: string;
  }[];
}

interface Settlement {
  id: string;
  transaction_id: string;
  party_name: string;
  amount_npr: string;
  payment_date: string;
  reference: string;
}

interface Line {
  productId: string;
  quantity: string;
  unitCode: string;
  unitPriceNpr: string;
}

interface QuickProductDraft {
  sku: string;
  name: string;
  category: string;
  productType: ProductType;
  baseUnitCode: string;
  salePriceNpr: string;
  expectedCostNpr: string;
  conversionUnit: string;
  conversionFactor: string;
}

interface Props {
  accessToken: string;
  mode: Mode;
  title: string;
  businessName?: string;
}

export function BusinessTransactionsPage({ accessToken, mode, title, businessName = 'Your business' }: Props) {
  const isDocument = mode === 'purchase' || mode === 'sale';
  const partyType = mode === 'purchase' || mode === 'supplier' ? 'supplier' : 'customer';
  const [products, setProducts] = useState<Product[]>([]);
  const [stockBalances, setStockBalances] = useState<StockBalance[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [pan, setPan] = useState('');
  const [address, setAddress] = useState('');
  const [partyModalOpen, setPartyModalOpen] = useState(false);
  const [partyFieldErrors, setPartyFieldErrors] = useState<Record<string, string>>({});
  const [quickProductLine, setQuickProductLine] = useState<number | null>(null);
  const [quickProductDraft, setQuickProductDraft] = useState<QuickProductDraft>(emptyQuickProductDraft());
  const [quickProductError, setQuickProductError] = useState('');
  const [savingQuickProduct, setSavingQuickProduct] = useState(false);
  const [partyId, setPartyId] = useState('');
  const [inlineNewParty, setInlineNewParty] = useState<InlineNewParty | null>(null);
  const [selectedDetail, setSelectedDetail] = useState<TransactionDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [reference, setReference] = useState('');
  const [warehouseCode, setWarehouseCode] = useState('MAIN');
  const [paidNpr, setPaidNpr] = useState('0');
  const [notes, setNotes] = useState('');
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [toast, setToast] = useState('');
  const [fieldErrors, setFieldErrors] = useState<MoneyFormErrors>({ lines: {} });
  const settlementRequest = useRef<{ signature: string; key: string } | null>(null);

  async function load(): Promise<void> {
    setError('');
    try {
      const responses = await Promise.all([
        apiRequest('/api/v1/catalog/products', accessToken),
        apiRequest('/api/v1/inventory/parties', accessToken),
        apiRequest('/api/v1/inventory/balances', accessToken),
        ...(isDocument ? [
          apiRequest(`/api/v1/inventory/transactions/${mode}`, accessToken),
          apiRequest(`/api/v1/inventory/settlements/${partyType}`, accessToken),
        ] : []),
      ]);
      const productResult: unknown = await responses[0].json();
      const partyResult: unknown = await responses[1].json();
      const balanceResult: unknown = await responses[2].json();
      if (!responses[0].ok) throw toError(productResult, 'Could not load products.');
      if (!responses[1].ok) throw toError(partyResult, 'Could not load account parties.');
      if (!responses[2].ok) throw toError(balanceResult, 'Could not load stock availability.');
      const nextProducts = readProducts(productResult);
      const allParties = readParties(partyResult);
      const selectedParties = allParties.filter((party) => party.party_type === partyType);
      setProducts(nextProducts);
      setStockBalances(readBalances(balanceResult));
      setParties(selectedParties);
      setPartyId((current) => selectedParties.some((party) => party.id === current) ? current : selectedParties[0]?.id ?? '');
      if (isDocument) {
        const transactionResult: unknown = await responses[3].json();
        if (!responses[3].ok) throw toError(transactionResult, 'Could not load transactions.');
        setTransactions(readTransactions(transactionResult));
        const settlementResult: unknown = await responses[4].json();
        if (!responses[4].ok) throw toError(settlementResult, 'Could not load payment history.');
        setSettlements(readSettlements(settlementResult));
      }
    } catch (loadError) {
      setError(errorMessage(loadError, 'Business records could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [accessToken, mode]);

  const totalCents = useMemo(() => lines.reduce((sum, line) => {
    return sum + lineTotalCents(line);
  }, 0n), [lines]);

  async function createParty(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = `Enter the ${partyType} name, e.g. Ram Sharma.`;
    if (phone.trim() && !/^[+0-9][0-9\s-]{6,19}$/.test(phone.trim())) errors.phone = 'Enter a valid phone number, e.g. 98XXXXXXXX, or leave it blank.';
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = 'Enter a valid email, e.g. ram@example.com, or leave it blank.';
    if (pan.trim() && !/^[0-9]{9}$/.test(pan.trim())) errors.pan = 'Enter a valid 9-digit PAN, e.g. 601234567, or leave it blank.';
    setPartyFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      setToast('Please fix the highlighted fields and save again.');
      document.getElementById(`party-${Object.keys(errors)[0]}`)?.focus();
      return;
    }
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      const response = await apiRequest('/api/v1/inventory/parties', accessToken, {
        method: 'POST',
        body: JSON.stringify({ type: partyType, name: name.trim(), phone: phone.trim(), email: email.trim(), pan: pan.trim(), address: address.trim() }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw toError(result, 'Party could not be saved.');
      const createdParty = readCreatedParty(result);
      setName(''); setPhone(''); setEmail(''); setPan(''); setAddress('');
      setPartyModalOpen(false);
      setToast(isRecord(result) && result.duplicate
        ? `${createdParty.name} already exists — linked to the existing account, balance and history kept together.`
        : `${partyType === 'supplier' ? 'Supplier' : 'Customer'} ${createdParty.name} saved.`);
      await load();
      setPartyId(createdParty.id);
    } catch (saveError) {
      const msg = errorMessage(saveError, 'Party could not be saved.');
      setError(msg);
      setToast(`${partyType === 'supplier' ? 'Supplier' : 'Customer'} not saved: ${msg}`);
    } finally {
      setSubmitting(false);
    }
  }

  function openQuickProduct(lineIndex: number): void {
    setQuickProductError('');
    setQuickProductDraft({
      ...emptyQuickProductDraft(),
      name: '',
    });
    setQuickProductLine(lineIndex);
  }

  function closeQuickProduct(): void {
    if (savingQuickProduct) return;
    setQuickProductLine(null);
    setQuickProductDraft(emptyQuickProductDraft());
    setQuickProductError('');
  }

  async function createProductFromPurchase(lineIndex: number): Promise<void> {
    const sku = quickProductDraft.sku.trim();
    const productName = quickProductDraft.name.trim();
    const baseUnitCode = quickProductDraft.baseUnitCode.trim();
    const salePriceNpr = quickProductDraft.salePriceNpr.trim();
    const expectedCostNpr = quickProductDraft.expectedCostNpr.trim();
    const conversionUnit = quickProductDraft.conversionUnit.trim();
    const conversionFactor = quickProductDraft.conversionFactor.trim();
    const unitPattern = /^[a-zA-Z][a-zA-Z0-9._-]{0,15}$/;
    const pricePattern = /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,2})?$/;
    const factorPattern = /^(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,6})?$/;

    if (!sku || !productName || !baseUnitCode || !salePriceNpr || !expectedCostNpr) {
      setQuickProductError('Enter the SKU, product name, base unit, sale price, and expected cost.');
      return;
    }
    if (sku.length > 64 || productName.length > 160 || quickProductDraft.category.trim().length > 100) {
      setQuickProductError('Check the length of the SKU, product name, and category.');
      return;
    }
    if (!unitPattern.test(baseUnitCode)) {
      setQuickProductError('Use a valid base unit code, such as piece, kg, or sheet.');
      return;
    }
    if (!pricePattern.test(salePriceNpr) || !pricePattern.test(expectedCostNpr)) {
      setQuickProductError('Enter valid non-negative prices with up to two decimal places.');
      return;
    }
    if (Boolean(conversionUnit) !== Boolean(conversionFactor)) {
      setQuickProductError('Enter both the purchase unit and its base-unit conversion, or leave both blank.');
      return;
    }
    if (
      conversionUnit &&
      (!unitPattern.test(conversionUnit) ||
        conversionUnit.toLowerCase() === baseUnitCode.toLowerCase() ||
        !factorPattern.test(conversionFactor) ||
        Number(conversionFactor) <= 0)
    ) {
      setQuickProductError('Enter a different purchase unit and a valid positive base-unit conversion.');
      return;
    }

    setSavingQuickProduct(true);
    setQuickProductError('');
    try {
      const conversions = conversionUnit ? [{ unitCode: conversionUnit, toBaseFactor: conversionFactor }] : [];
      const response = await apiRequest('/api/v1/catalog/products', accessToken, {
        method: 'POST',
        body: JSON.stringify({
          sku,
          name: productName,
          category: quickProductDraft.category.trim(),
          productType: quickProductDraft.productType,
          baseUnitCode,
          salePriceNpr,
          expectedCostNpr,
          conversions,
        }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw toError(result, 'Product could not be created.');
      const created = readProducts({ products: [result] })[0];
      if (!created) throw new Error('The catalog returned an invalid product.');
      const purchaseUnitCode = conversionUnit
        ? created.conversions.find((unit) => unit.unitCode === conversionUnit.toLowerCase())?.unitCode ?? created.base_unit_code
        : created.base_unit_code;
      setProducts((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
      setLines((current) => current.map((line, index) => index === lineIndex
        ? {
            ...line,
            productId: created.id,
            unitCode: purchaseUnitCode,
            unitPriceNpr: defaultUnitPrice(created, purchaseUnitCode, 'purchase'),
          }
        : line));
      setMessage(`Product ${created.sku} created and selected. Enter the received quantity and confirm the supplier's price.`);
      setQuickProductLine(null);
      setQuickProductDraft(emptyQuickProductDraft());
    } catch (saveError) {
      setQuickProductError(errorMessage(saveError, 'Product could not be created.'));
    } finally {
      setSavingQuickProduct(false);
    }
  }

  async function createTransaction(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (submitting) return; // busy guard: a double tap must not post twice
    const paidValue = Number(paidNpr || 0);
    const balanceDueCents = totalCents - BigInt(Math.round(paidValue * 100));
    const errors = validateMoneyForm({
      lines,
      // Walk-in fully-paid sale needs no customer; udharo/advance does.
      partyRequired: mode === 'purchase' || balanceDueCents > 0n,
      partySelected: Boolean(partyId || inlineNewParty?.name),
      partyLabel: partyType,
      productRequired: true,
      paidNpr,
    });
    setFieldErrors(errors);
    if (mode === 'sale' && balanceDueCents > 0n && !partyId && inlineNewParty?.name && !inlineNewParty.phone) {
      errors.party = 'Udharo balance needs the customer phone number so the balance can be followed up.';
    }
    if (hasMoneyFormErrors(errors)) {
      if (errors.party && mode === 'sale' && balanceDueCents > 0n) {
        errors.party = 'Udharo balance needs a customer: select or add the customer (name and phone) so the balance is tracked.';
      }
      const firstId = firstInvalidFieldId(errors, 'txn');
      if (firstId) document.getElementById(firstId)?.focus();
      return;
    }
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      const payload: Record<string, unknown> = {
        reference,
        warehouseCode,
        paidNpr,
        idempotencyKey: crypto.randomUUID(),
        lines,
      };
      if (partyId) {
        payload.partyId = partyId;
      } else if (inlineNewParty?.name) {
        payload.newParty = inlineNewParty;
      }
      // No party + fully paid sale = walk-in; backend links walk-in account.
      const response = await apiRequest(`/api/v1/inventory/transactions/${mode}`, accessToken, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw toError(result, 'Transaction could not be saved.');
      setToast(mode === 'purchase'
        ? `Purchase received — ${formatNprCents(totalCents)}. Supplier balance updated.`
        : balanceDueCents > 0n
          ? `Sale saved — ${formatNprCents(totalCents)}. Udharo balance ${formatNprCents(balanceDueCents)} tracked on the customer.`
          : `Sale saved — ${formatNprCents(totalCents)}. Fully paid${partyId || inlineNewParty?.name ? ', customer history updated' : ' walk-in sale'}.`);
      setReference('');
      setPaidNpr('0');
      setInlineNewParty(null);
      setLines([emptyLine(products[0])]);
      await load();
    } catch (saveError) {
      setError(errorMessage(saveError, 'Transaction could not be saved.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function inspectTransaction(transactionId: string): Promise<void> {
    setLoadingDetail(true);
    setError('');
    try {
      const response = await apiRequest(`/api/v1/inventory/transactions/${mode}/${transactionId}`, accessToken);
      const result: unknown = await response.json();
      if (!response.ok) throw toError(result, 'Could not load receipt details.');
      if (isRecord(result) && isRecord(result.transaction)) {
        setSelectedDetail(result.transaction as unknown as TransactionDetail);
      }
    } catch (detailError) {
      setError(errorMessage(detailError, 'Could not load receipt details.'));
    } finally {
      setLoadingDetail(false);
    }
  }

  function handleQuickPartyCreated(created: PartyOption): void {
    setParties((current) => [...current, { ...created, pan: '', address: '', transaction_count: 0, last_transaction_at: null }].sort((a, b) => a.name.localeCompare(b.name)));
    setPartyId(created.id);
    setInlineNewParty(null);
    setMessage(`${partyType === 'supplier' ? 'Supplier' : 'Customer'} ${created.name} created and selected.`);
  }

  async function createSettlement(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      const payment = {
        transactionId: form.get('transactionId'),
        amountNpr: form.get('amountNpr'),
        paymentDate: form.get('paymentDate'),
        reference: form.get('reference'),
      };
      const signature = JSON.stringify(payment);
      const key = settlementRequest.current?.signature === signature
        ? settlementRequest.current.key
        : crypto.randomUUID();
      settlementRequest.current = { signature, key };
      const response = await apiRequest(`/api/v1/inventory/settlements/${partyType}`, accessToken, {
        method: 'POST',
        body: JSON.stringify({ ...payment, idempotencyKey: key }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw toError(result, 'Payment could not be recorded.');
      settlementRequest.current = null;
      setMessage(partyType === 'customer' ? 'Customer payment recorded.' : 'Supplier payment recorded.');
      formElement.reset();
      await load();
    } catch (saveError) {
      setError(errorMessage(saveError, 'Payment could not be recorded.'));
    } finally {
      setSubmitting(false);
    }
  }

  function updateLine(index: number, patch: Partial<Line>): void {
    setFieldErrors((current) => {
      const next = { ...current, lines: { ...current.lines } };
      delete next.lines[`${index}.product`];
      delete next.lines[`${index}.quantity`];
      delete next.lines[`${index}.rate`];
      return next;
    });
    setLines((current) => current.map((line, lineIndex) => {
      if (lineIndex !== index) return line;
      const updated = { ...line, ...patch };
      if (patch.productId) {
        const product = products.find((candidate) => candidate.id === patch.productId);
        updated.unitCode = product?.base_unit_code ?? '';
        updated.unitPriceNpr = product ? defaultUnitPrice(product, updated.unitCode, mode) : '';
      } else if (patch.unitCode) {
        const product = products.find((candidate) => candidate.id === updated.productId);
        if (product) updated.unitPriceNpr = defaultUnitPrice(product, patch.unitCode, mode);
      }
      return updated;
    }));
  }

  const availableProducts = useMemo(() => products.filter((product) => {
    if (mode !== 'sale') return true;
    if (product.product_type !== 'finished_good') return false; // raw material never sold
    return stockBalances.some((balance) =>
      balance.product_id === product.id &&
      balance.warehouse_code === warehouseCode &&
      Number(balance.quantity) > 0,
    );
  }), [mode, products, stockBalances, warehouseCode]);

  function availableStock(productId: string): string {
    return stockBalances.find((balance) =>
      balance.product_id === productId && balance.warehouse_code === warehouseCode,
    )?.quantity ?? '0';
  }

  const selectedParty = parties.find((party) => party.id === partyId);
  const previewPartyName = selectedParty?.name ?? inlineNewParty?.name ?? (mode === 'sale' ? 'Walk-in customer' : 'Select supplier');
  const previewPartyPhone = selectedParty?.phone ?? inlineNewParty?.phone ?? '';
  const paidCents = BigInt(Math.round((Number(paidNpr) || 0) * 100));
  const dueCents = totalCents - paidCents;
  const totalQty = lines.reduce((sum, line) => sum + (Number(line.quantity) || 0), 0);
  function clearForm(): void {
    setReference(''); setPaidNpr('0'); setNotes(''); setInlineNewParty(null);
    setLines([emptyLine()]); setFieldErrors({ lines: {} });
    document.getElementById('txn-party')?.focus();
  }

  return (
    <section className="preview-page live-inventory-page" aria-label={`${title} live page`}>
      {isDocument ? (
        <header className="txn-banner">
          <div className="txn-banner-icon" aria-hidden="true">{mode === 'sale' ? <ShoppingCart size={26} /> : <Truck size={26} />}</div>
          <div className="txn-banner-text">
            <h1>{title}</h1>
            <p>{mode === 'sale' ? 'Create a new sales receipt' : 'Receive stock from a supplier'}</p>
          </div>
          <svg className="txn-banner-art" viewBox="0 0 220 90" aria-hidden="true"><rect x="118" y="52" width="18" height="38" rx="3"/><rect x="144" y="38" width="18" height="52" rx="3"/><rect x="170" y="24" width="18" height="66" rx="3"/><path d="M0 78 Q60 48 120 66 T220 58 V90 H0 Z"/></svg>
          <div className="txn-banner-actions">
            <button type="button" className="txn-banner-primary" onClick={clearForm}><Plus size={16} /> {mode === 'sale' ? 'New Sale' : 'New Purchase'}</button>
            <button type="button" className="txn-banner-action" onClick={() => document.getElementById('txn-history')?.scrollIntoView({ behavior: 'smooth' })}><ReceiptText size={16} /> {mode === 'sale' ? 'Sales Receipts' : 'Purchase Receipts'}</button>
            <a className="txn-banner-action" href="/reports"><BarChart3 size={16} /> Analytics</a>
          </div>
        </header>
      ) : (
        <header className="page-title-row">
          <div><h1>{title}</h1><p>For udharo, advance or VAT invoice.</p></div>
          <button type="button" className="primary-action" onClick={() => { setPartyFieldErrors({}); setPartyModalOpen(true); }}><Plus size={16} /> Add {partyType}</button>
        </header>
      )}

      {error && <ErrorState title="This needs attention" description={error} onRetry={() => void load()} retrying={loading} />}
      {message && <div className="live-form-message success" role="status">{message}</div>}
      <SuccessToast message={toast} onDismiss={() => setToast('')} />

      {isDocument ? (
        <>
        {mode === 'sale' && !loading && availableProducts.length === 0 && (
          <div className="live-form-message error" role="status">
            No products are in stock at {warehouseCode}. Receive or add stock before recording a sale.
          </div>
        )}
        <div className="txn-workspace">
        <form id="txn-form" className="live-form-card panel transaction-form" noValidate onSubmit={(event) => void createTransaction(event)}>
          <div className="txn-form-heading"><span className="txn-section-icon"><ReceiptText size={17} /></span><h2>{mode === 'sale' ? 'Sales Form' : 'Purchase Form'}</h2></div>
          <div className="transaction-top-matrix">
          <section className="ledger-section transaction-meta" aria-label="Party">
          <PartySelectorWithCreate
            compact
            accessToken={accessToken}
            partyType={partyType}
            parties={parties}
            selectedPartyId={partyId}
            onSelectParty={(id) => { setPartyId(id); setFieldErrors((c) => ({ ...c, party: undefined })); }}
            onPartyCreated={handleQuickPartyCreated}
            onInlineDraftChange={setInlineNewParty}
            fieldId="txn-party"
            fieldError={fieldErrors.party}
          />
          </section>
          <section className="ledger-section ledger-meta-row" aria-label="Reference and warehouse">
            <div className="live-form-grid transaction-meta-grid">
              <label>Reference<input aria-label="Reference" maxLength={120} value={reference} onChange={(event) => setReference(event.target.value)} placeholder="e.g. Bill 101" /></label>
              <label>Warehouse<input placeholder="e.g. MAIN" required maxLength={40} value={warehouseCode} onChange={(event) => setWarehouseCode(event.target.value)} /></label>
            </div>
          </section>
          </div>
          <section className="ledger-section" aria-label="Items">
          <div className="transaction-lines">
            <div className="transaction-lines-heading"><h2>Items</h2><button className="secondary-action" type="button" onClick={() => setLines((current) => [...current, emptyLine(products[0])])}><Plus size={14} /> Add item</button></div>
            <div className="transaction-table-head" aria-hidden="true"><span>Product</span><span>Qty</span><span>Unit</span><span>Price (NPR)</span><span>Total</span><span /></div>
            {lines.map((line, index) => {
              const product = products.find((candidate) => candidate.id === line.productId);
              const units = product?.conversions ?? [];
              const matchingProducts = availableProducts;
              const quickProductSaving = quickProductLine === index && savingQuickProduct;
              return <div className="transaction-line-group" key={index}>
                <div className="transaction-line">
                  <div className="transaction-product-picker">
                    <label><CustomSelect searchable aria-label="Product" placeholder="Search name or SKU" id={`txn-line-${index}-product`} aria-invalid={fieldErrors.lines[`${index}.product`] ? true : undefined} aria-describedby={fieldErrors.lines[`${index}.product`] ? `txn-line-${index}-product-error` : undefined} required value={line.productId} onChange={(event) => {
                      updateLine(index, { productId: event.target.value });
                    }}><option value="">Select product</option>{matchingProducts.map((item) => <option key={item.id} value={item.id}>{item.sku} · {item.name}{mode === 'sale' ? ` · Available ${availableStock(item.id)} ${item.base_unit_code}` : ''}</option>)}</CustomSelect><FieldError id={`txn-line-${index}-product-error`}>{fieldErrors.lines[`${index}.product`]}</FieldError></label>
                    {(
                      <button
                        type="button"
                        className="product-create-link"
                        aria-expanded={quickProductLine === index}
                        aria-label={quickProductLine === index ? 'Close new product form' : 'Create new product'}
                        disabled={quickProductSaving}
                        onClick={() => quickProductLine === index ? closeQuickProduct() : openQuickProduct(index)}
                      >
                        {quickProductLine === index ? <X size={14} /> : <Plus size={14} />}
                        {quickProductLine === index ? 'Close' : 'New product'}
                      </button>
                    )}
                  </div>
                  <label><input aria-label="Quantity" placeholder="e.g. 5" id={`txn-line-${index}-quantity`} inputMode="decimal" value={line.quantity} aria-invalid={fieldErrors.lines[`${index}.quantity`] ? true : undefined} aria-describedby={fieldErrors.lines[`${index}.quantity`] ? `txn-line-${index}-quantity-error` : undefined} onChange={(event) => updateLine(index, { quantity: event.target.value })} /><FieldError id={`txn-line-${index}-quantity-error`}>{fieldErrors.lines[`${index}.quantity`]}</FieldError></label>
                  <label><CustomSelect aria-label="Unit" required value={line.unitCode} onChange={(event) => updateLine(index, { unitCode: event.target.value })} disabled={!product || quickProductSaving}>{units.map((unit) => <option key={unit.unitCode} value={unit.unitCode}>{unit.unitCode}</option>)}</CustomSelect></label>
                  <label><input aria-label="Price per unit (NPR)" placeholder="e.g. 65000" id={`txn-line-${index}-rate`} inputMode="decimal" value={line.unitPriceNpr} aria-invalid={fieldErrors.lines[`${index}.rate`] ? true : undefined} aria-describedby={fieldErrors.lines[`${index}.rate`] ? `txn-line-${index}-rate-error` : undefined} onChange={(event) => updateLine(index, { unitPriceNpr: event.target.value })} /><FieldError id={`txn-line-${index}-rate-error`}>{fieldErrors.lines[`${index}.rate`]}</FieldError></label>
                  <output className="transaction-line-total" aria-label={`Line total for item ${index + 1}`}><strong>{formatNprCents(lineTotalCents(line))}</strong></output>
                  <button className="remove-line" type="button" aria-label={`Remove item ${index + 1}`} disabled={lines.length === 1 || savingQuickProduct} onClick={() => setLines((current) => current.filter((_, lineIndex) => lineIndex !== index))}><Trash2 size={16} /></button>
                </div>
                {quickProductLine === index && (
                  <div className="product-quick-create" role="group" aria-label="Create product for this document">
                    <div className="product-quick-create-heading">
                      <div>
                        <h4>New catalog product</h4>
                        <p>Quick-create only.</p>
                      </div>
                      <button type="button" className="row-action" aria-label="Close product form" disabled={savingQuickProduct} onClick={closeQuickProduct}><X size={14} /></button>
                    </div>
                    {quickProductError && <div className="live-form-message error" role="alert">{quickProductError}</div>}
                    <div className="product-quick-create-grid">
                      <label>SKU<input placeholder="e.g. SOF-001" maxLength={64} value={quickProductDraft.sku} onChange={(event) => setQuickProductDraft((current) => ({ ...current, sku: event.target.value }))} /></label>
                      <label>Product name<input placeholder="e.g. Sofa 4 seated pink" maxLength={160} value={quickProductDraft.name} onChange={(event) => setQuickProductDraft((current) => ({ ...current, name: event.target.value }))} /></label>
                      <CategorySelect value={quickProductDraft.category} existingCategories={products.map((product) => product.category)} onChange={(category) => setQuickProductDraft((current) => ({ ...current, category }))} />
                      <label>Product type<CustomSelect required aria-label="Product type" value={quickProductDraft.productType} onChange={(event) => setQuickProductDraft((current) => ({ ...current, productType: event.target.value as ProductType }))}>{productTypeOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</CustomSelect></label>
                      <label>Base unit code<CustomSelect required aria-label="Base unit code" value={quickProductDraft.baseUnitCode} placeholder="Select unit, e.g. Piece" onChange={(event) => setQuickProductDraft((current) => ({ ...current, baseUnitCode: event.target.value }))}>{unitOptions.map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}</CustomSelect></label>
                      <label>Sale price per base unit (NPR)<input placeholder="e.g. 65000" inputMode="decimal" value={quickProductDraft.salePriceNpr} onChange={(event) => setQuickProductDraft((current) => ({ ...current, salePriceNpr: event.target.value }))} /></label>
                      <label>Expected cost per base unit (NPR)<input placeholder="e.g. 65000" inputMode="decimal" value={quickProductDraft.expectedCostNpr} onChange={(event) => setQuickProductDraft((current) => ({ ...current, expectedCostNpr: event.target.value }))} /></label>
                      <label>Optional purchase unit<CustomSelect aria-label="Optional purchase unit" value={quickProductDraft.conversionUnit} placeholder="None — bought in base unit" onChange={(event) => setQuickProductDraft((current) => ({ ...current, conversionUnit: event.target.value, conversionFactor: event.target.value ? current.conversionFactor : '' }))}><option value="">None — bought in base unit</option>{unitOptions.filter((unit) => unit.value !== quickProductDraft.baseUnitCode).map((unit) => <option key={unit.value} value={unit.value}>{unit.label}</option>)}</CustomSelect></label>
                      {quickProductDraft.conversionUnit && <label>Base units per purchase unit<input inputMode="decimal" placeholder="e.g. 12 pieces in one box" value={quickProductDraft.conversionFactor} onChange={(event) => setQuickProductDraft((current) => ({ ...current, conversionFactor: event.target.value }))} /></label>}
                    </div>
                    <button className="primary-action" type="button" disabled={savingQuickProduct} onClick={() => void createProductFromPurchase(index)}>
                      {savingQuickProduct ? 'Saving product…' : 'Save & add product'}
                    </button>
                  </div>
                )}
              </div>;
            })}
          </div>
          </section>
          <div className="txn-payment-notes">
            <section className="txn-subpanel" aria-label="Payment">
              <h3><span className="txn-section-icon"><ReceiptText size={15} /></span> Payment</h3>
              <div className="txn-payment-grid">
                <label>Paid now (NPR)<input placeholder="e.g. 10000" id="txn-paid" inputMode="decimal" value={paidNpr} aria-invalid={fieldErrors.paidNpr ? true : undefined} aria-describedby={fieldErrors.paidNpr ? 'txn-paid-error' : undefined} onChange={(event) => { setPaidNpr(event.target.value); setFieldErrors((c) => ({ ...c, paidNpr: undefined })); }} /><FieldError id="txn-paid-error">{fieldErrors.paidNpr}</FieldError></label>
                <div className="txn-due-box"><span>{mode === 'sale' ? 'Due Amount (Udharo)' : 'Payable Amount'}</span><strong>{formatNprCents(dueCents)}</strong></div>
              </div>
            </section>
            <section className="txn-subpanel" aria-label="Notes">
              <h3><span className="txn-section-icon"><ReceiptText size={15} /></span> Notes <small>(Optional)</small></h3>
              <label className="txn-notes-label">Note<textarea placeholder="Add a note..." maxLength={300} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
              <small className="field-hint">Shown on the preview.</small>
            </section>
          </div>
          <div className="txn-green-summary">
            <div><span>Total Items</span><strong>{totalQty}</strong></div>
            <div><span>Total Amount</span><strong>{formatNprCents(totalCents)}</strong></div>
          </div>
          <div className="txn-form-actions">
            <button type="button" className="secondary-action" onClick={clearForm}><RotateCcw size={15} /> Clear Form</button>
            <span className="txn-actions-spacer" />
            <button type="button" className="secondary-action" onClick={() => document.getElementById('txn-preview')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}><Eye size={15} /> Preview Receipt</button>
            <button className="primary-action" type="submit" disabled={submitting}>{submitting ? 'Saving…' : mode === 'purchase' ? 'Receive purchase' : 'Save Sales Receipt'}</button>
          </div>
        </form>
        <aside id="txn-preview" className={`txn-preview panel${previewExpanded ? ' expanded' : ''}`} aria-label="Live receipt preview">
          <div className="txn-preview-head">
            <span className="txn-section-icon"><ReceiptText size={17} /></span>
            <h2>{mode === 'sale' ? 'Sales Receipt' : 'Purchase Receipt'}</h2>
            <span className="txn-draft-pill">Draft preview</span>
            <button type="button" className="row-action" aria-label={previewExpanded ? 'Close expanded preview' : 'Expand preview'} onClick={() => setPreviewExpanded((v) => !v)}>{previewExpanded ? <X size={15} /> : <Maximize2 size={15} />}</button>
          </div>
          <div className="txn-preview-body">
            <BrandLogo className="txn-preview-logo" />
            <strong className="txn-preview-business">{businessName}</strong>
            <div className="txn-preview-meta">
              <span>Date: {new Date().toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}</span>
              <span>Warehouse: {warehouseCode || '—'}</span>
              <span>{partyType === 'customer' ? 'Customer' : 'Supplier'}: {previewPartyName}</span>
              {previewPartyPhone && <span>Contact: {previewPartyPhone}</span>}
              {reference.trim() && <span>Reference: {reference.trim()}</span>}
            </div>
            <div className="preview-table-scroll"><table className="preview-table txn-preview-table">
              <thead><tr><th>#</th><th>Product</th><th>Qty</th><th>Unit</th><th>Price (NPR)</th><th>Total (NPR)</th></tr></thead>
              <tbody>{lines.map((line, index) => {
                const product = products.find((candidate) => candidate.id === line.productId);
                return <tr key={index}><td>{index + 1}</td><td>{product ? product.name : '—'}</td><td>{line.quantity || '—'}</td><td>{line.unitCode || '—'}</td><td>{line.unitPriceNpr || '0.00'}</td><td>{formatNprCents(lineTotalCents(line))}</td></tr>;
              })}</tbody>
            </table></div>
            <dl className="txn-preview-totals">
              <div><dt>Total Amount</dt><dd>{formatNprCents(totalCents)}</dd></div>
              <div><dt>Paid Now</dt><dd>{formatNprCents(paidCents)}</dd></div>
              <div className="txn-preview-due"><dt>{mode === 'sale' ? 'Due Amount' : 'Payable'}</dt><dd>{formatNprCents(dueCents)}</dd></div>
            </dl>
            {notes.trim() && <p className="txn-preview-notes">{notes.trim()}</p>}
            <p className="txn-preview-thanks">{mode === 'sale' ? 'Thank you for your purchase!' : 'Thank you.'}</p>
            <small className="field-hint">Draft — receipt number is assigned when you save. Print/download from the saved receipt below.</small>
          </div>
        </aside>
        </div>
        </>
      ) : (
        <div className="party-page">
          <section className="preview-table-panel panel">
            <div className="preview-table-toolbar"><div className="preview-table-title"><h2>{partyType === 'supplier' ? 'Supplier balances' : 'Customer balances'}</h2></div><span className="live-record-pill">{loading ? 'Loading…' : `${parties.length} accounts`}</span></div>
            <div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Name</th><th>Phone</th><th>Email</th><th>PAN</th><th>History</th><th>Outstanding (NPR)</th></tr></thead><tbody>
              {parties.map((party) => <tr key={party.id}><td><strong className="record-primary">{party.name}</strong>{party.address && <small className="record-sub">{party.address}</small>}</td><td>{party.phone || '—'}</td><td>{party.email || '—'}</td><td>{party.pan || '—'}</td><td>{party.transaction_count > 0 ? `${party.transaction_count} record${party.transaction_count === 1 ? '' : 's'}${party.last_transaction_at ? ` · last ${new Date(party.last_transaction_at).toLocaleDateString('en-NP')}` : ''}` : 'No records yet'}</td><td>{formatNpr(party.balance_npr)}</td></tr>)}
              {!loading && parties.length === 0 && <tr><td colSpan={6}><EmptyState title={`No ${partyType} accounts yet`} description={`Add your first ${partyType} to track udharo, advances and history.`} action={<button type="button" className="primary-action" onClick={() => setPartyModalOpen(true)}>Add {partyType}</button>} /></td></tr>}
            </tbody></table></div>
          </section>
          {partyModalOpen && (
            <div className="command-overlay" role="dialog" aria-modal="true" aria-label={`Add ${partyType}`} onClick={() => !submitting && setPartyModalOpen(false)}>
              <form className="party-modal-card panel" noValidate onClick={(event) => event.stopPropagation()} onSubmit={(event) => void createParty(event)}>
                <div className="live-form-heading"><span className="metric-icon metric-icon-stock"><BriefcaseBusiness size={18} /></span><div><h2>Add {partyType}</h2></div>
                <button type="button" className="row-action" aria-label="Close" disabled={submitting} onClick={() => setPartyModalOpen(false)}><X size={16} /></button></div>
                <div className="live-form-grid">
                  <label>Name<input id="party-name" placeholder="e.g. Ram Sharma" maxLength={160} value={name} aria-invalid={partyFieldErrors.name ? true : undefined} onChange={(event) => setName(event.target.value)} /><small className="field-hint">As on invoice.</small><FieldError id="party-name-error">{partyFieldErrors.name}</FieldError></label>
                  <label>Phone<input id="party-phone" placeholder="e.g. 98XXXXXXXX" inputMode="tel" maxLength={40} value={phone} aria-invalid={partyFieldErrors.phone ? true : undefined} onChange={(event) => setPhone(event.target.value)} /><small className="field-hint">Optional — for follow-up.</small><FieldError id="party-phone-error">{partyFieldErrors.phone}</FieldError></label>
                  <label>Email<input id="party-email" placeholder="e.g. ram@example.com" type="email" maxLength={254} value={email} aria-invalid={partyFieldErrors.email ? true : undefined} onChange={(event) => setEmail(event.target.value)} /><small className="field-hint">Optional.</small><FieldError id="party-email-error">{partyFieldErrors.email}</FieldError></label>
                  <label>PAN (VAT invoice)<input id="party-pan" placeholder="e.g. 601234567" inputMode="numeric" maxLength={9} value={pan} aria-invalid={partyFieldErrors.pan ? true : undefined} onChange={(event) => setPan(event.target.value.replace(/[^0-9]/g, ''))} /><small className="field-hint">Optional — 9 digits.</small><FieldError id="party-pan-error">{partyFieldErrors.pan}</FieldError></label>
                  <label>Address<input id="party-address" placeholder="e.g. Kawasoti-3, Nawalpur" maxLength={300} value={address} onChange={(event) => setAddress(event.target.value)} /><small className="field-hint">Optional.</small></label>
                </div>
                <div className="party-modal-actions">
                  <button type="button" className="secondary-action" disabled={submitting} onClick={() => setPartyModalOpen(false)}>Cancel</button>
                  <button className="primary-action" type="submit" disabled={submitting}>{submitting ? 'Saving…' : `Save ${partyType}`}</button>
                </div>
              </form>
            </div>
          )}
        </div>
      )}

      {isDocument && (<div className="transaction-bottom-matrix"><section id="txn-history" className="preview-table-panel panel transaction-history">
        <div className="preview-table-toolbar"><div className="preview-table-title"><h2>{mode === 'purchase' ? 'Purchase receipts' : 'Sales receipts'}</h2></div><span className="live-record-pill">{loading ? 'Loading…' : `${transactions.length} receipts`}</span></div>
        <div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Reference</th><th>{partyType}</th><th>Items</th><th>Total</th><th>Paid</th><th>Outstanding</th><th>Date</th><th>Details</th></tr></thead><tbody>
          {transactions.map((transaction) => <tr key={transaction.id}><td><span className="record-id">{transaction.reference || transaction.id.slice(0, 8)}</span></td><td>{transaction.party_name}</td><td>{transaction.line_count}</td><td>{formatNpr(transaction.total_npr)}</td><td>{formatNpr(transaction.paid_npr)}</td><td>{formatNpr(transaction.balance_npr)}</td><td>{new Date(transaction.created_at).toLocaleDateString('en-NP')}</td><td><button type="button" className="row-action" aria-label={`Inspect ${transaction.reference || transaction.id.slice(0, 8)}`} title="View receipt items" disabled={loadingDetail} onClick={() => void inspectTransaction(transaction.id)}><Eye size={14} /></button></td></tr>)}
          {!loading && transactions.length === 0 && <tr><td colSpan={8}><EmptyState title="No receipts yet" /></td></tr>}
        </tbody></table></div>
      </section>
      {selectedDetail && (
        <section className="panel detail-drawer" aria-label="Receipt item breakdown">
          <div className="detail-drawer-head">
            <div>
              <h2>{selectedDetail.reference || selectedDetail.id.slice(0, 8)} · {selectedDetail.party_name}</h2>
              <p>Warehouse: {selectedDetail.warehouse_code} · Total {formatNpr(selectedDetail.total_npr)} · Paid {formatNpr(selectedDetail.paid_npr)} · Due {formatNpr(selectedDetail.balance_npr)}</p>
            </div>
            <button type="button" className="row-action" aria-label="Close receipt breakdown" onClick={() => setSelectedDetail(null)}><X size={15} /></button>
          </div>
          <div className="receipt-actions">
            <button type="button" className="secondary-action" onClick={() => window.print()}><Printer size={14} /> Print</button>
            <button type="button" className="primary-action" onClick={() => window.print()}><Download size={14} /> Download PDF</button>
          </div>
          <ReceiptDocument data={{
            kind: selectedDetail.transaction_type,
            businessName,
            invoiceNo: selectedDetail.reference || selectedDetail.id.slice(0, 8),
            dateIso: selectedDetail.created_at,
            partyName: selectedDetail.party_name,
            partyPhone: selectedDetail.party_phone,
            partyEmail: selectedDetail.party_email,
            partyPan: selectedDetail.party_pan,
            partyAddress: selectedDetail.party_address,
            warehouseCode: selectedDetail.warehouse_code,
            totalNpr: selectedDetail.total_npr,
            paidNpr: selectedDetail.paid_npr,
            balanceNpr: selectedDetail.balance_npr,
            lines: selectedDetail.lines.map((line) => {
              const prod = products.find((item) => item.id === line.product_id);
              return { sku: prod?.sku ?? '—', name: prod?.name ?? line.product_id, quantity: line.quantity, unitCode: line.unit_code, unitPriceNpr: line.unit_price_npr, lineTotalNpr: line.line_total_npr };
            }),
          }} />
        </section>
      )}
      <section className="live-form-card panel transaction-collection">
        <form onSubmit={(event) => void createSettlement(event)}>
          <h2>{partyType === 'customer' ? 'Record customer collection' : 'Record supplier payment'}</h2>
                    <div className="live-form-grid">
            <label>Open transaction<CustomSelect name="transactionId" required defaultValue=""><option value="" disabled>Select transaction</option>{transactions.filter((transaction) => Number(transaction.balance_npr) > 0).map((transaction) => <option key={transaction.id} value={transaction.id}>{transaction.reference || transaction.id.slice(0, 8)} · {transaction.party_name} · Due NPR {transaction.balance_npr}</option>)}</CustomSelect></label>
            <label>Amount (NPR)<input placeholder="e.g. 10000" name="amountNpr" required inputMode="decimal" pattern="(?:0\.(?:0[1-9]|[1-9][0-9]?)|[1-9][0-9]{0,9}(?:\.[0-9]{1,2})?)" /></label>
            <label>Payment date<DateField name="paymentDate" required defaultValue={todayIso()} /></label>
            <label>Reference<input aria-label="Reference" placeholder="e.g. BILL-1024 or note" name="reference" maxLength={120} /></label>
          </div>
          <button className="primary-action" disabled={submitting || !transactions.some((transaction) => Number(transaction.balance_npr) > 0)}>{submitting ? 'Saving…' : 'Record payment'}</button>
        </form>
        <h3>Payment history</h3>
        <div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Date</th><th>Contact</th><th>Amount</th><th>Reference</th></tr></thead><tbody>
          {settlements.map((settlement) => <tr key={settlement.id}><td>{settlement.payment_date}</td><td>{settlement.party_name}</td><td>{formatNpr(settlement.amount_npr)}</td><td>{settlement.reference || '—'}</td></tr>)}
          {!settlements.length && <tr><td colSpan={4}><EmptyState title="No payments recorded" description="Payments you record against open receipts will appear here." action={<button type="button" className="primary-action" onClick={() => document.getElementById('txn-form')?.scrollIntoView({ behavior: 'smooth' })}>Go to receipts</button>} /></td></tr>}
        </tbody></table></div>
      </section></div>)}
    </section>
  );
}

function emptyLine(product?: Product): Line {
  return {
    productId: product?.id ?? '',
    quantity: '',
    unitCode: product?.base_unit_code ?? '',
    unitPriceNpr: '',
  };
}

function emptyQuickProductDraft(): QuickProductDraft {
  return {
    sku: '',
    name: '',
    category: '',
    productType: 'finished_good',
    baseUnitCode: '',
    salePriceNpr: '',
    expectedCostNpr: '',
    conversionUnit: '',
    conversionFactor: '',
  };
}


function readProducts(value: unknown): Product[] {
  if (!isRecord(value) || !Array.isArray(value.products)) throw new Error('The catalog returned invalid products.');
  return value.products.map((item): Product => {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      typeof item.sku !== 'string' ||
      typeof item.name !== 'string' ||
      typeof item.base_unit_code !== 'string' ||
      typeof item.sale_price_npr !== 'string' ||
      typeof item.expected_cost_npr !== 'string' ||
      !Array.isArray(item.conversions)
    ) {
      throw new Error('The catalog returned an invalid product.');
    }
    const conversions = item.conversions.map((unit) => {
      if (!isRecord(unit) || typeof unit.unitCode !== 'string' || typeof unit.toBaseFactor !== 'string') {
        throw new Error('The catalog returned an invalid unit conversion.');
      }
      return { unitCode: unit.unitCode, toBaseFactor: unit.toBaseFactor };
    });
    return {
      id: item.id,
      sku: item.sku,
      name: item.name,
      category: typeof item.category === 'string' ? item.category : '',
      product_type: normalizeProductType(item.product_type),
      base_unit_code: item.base_unit_code,
      sale_price_npr: item.sale_price_npr,
      expected_cost_npr: item.expected_cost_npr,
      conversions,
    };
  });
}

function readParties(value: unknown): Party[] {
  if (!isRecord(value) || !Array.isArray(value.parties)) throw new Error('The inventory service returned invalid parties.');
  return value.parties.map((item): Party => {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      (item.party_type !== 'supplier' && item.party_type !== 'customer') ||
      typeof item.name !== 'string' ||
      typeof item.phone !== 'string' ||
      (item.email !== undefined && typeof item.email !== 'string') ||
      typeof item.balance_npr !== 'string'
    ) {
      throw new Error('The inventory service returned an invalid account party.');
    }
    return {
      id: item.id,
      party_type: item.party_type,
      name: item.name,
      phone: item.phone,
      email: typeof item.email === 'string' ? item.email : '',
      pan: typeof item.pan === 'string' ? item.pan : '',
      address: typeof item.address === 'string' ? item.address : '',
      transaction_count: typeof item.transaction_count === 'number' ? item.transaction_count : 0,
      last_transaction_at: typeof item.last_transaction_at === 'string' ? item.last_transaction_at : null,
      balance_npr: item.balance_npr,
    };
  });
}

function readCreatedParty(value: unknown): Party {
  if (!isRecord(value) || !isRecord(value.party)) throw new Error('The saved account response is invalid.');
  const party = value.party;
  if (
    typeof party.id !== 'string' ||
    (party.party_type !== 'supplier' && party.party_type !== 'customer') ||
    typeof party.name !== 'string' ||
    typeof party.phone !== 'string' ||
    (party.email !== undefined && typeof party.email !== 'string') ||
    typeof party.balance_npr !== 'string'
  ) {
    throw new Error('The saved account response is invalid.');
  }
  return {
    id: party.id,
    party_type: party.party_type,
    name: party.name,
    phone: party.phone,
    email: typeof party.email === 'string' ? party.email : '',
    pan: typeof party.pan === 'string' ? party.pan : '',
    address: typeof party.address === 'string' ? party.address : '',
    transaction_count: 0,
    last_transaction_at: null,
    balance_npr: party.balance_npr,
  };
}

function readBalances(value: unknown): StockBalance[] {
  if (!isRecord(value) || !Array.isArray(value.balances)) {
    throw new Error('The inventory service returned invalid stock availability.');
  }
  return value.balances.map((item): StockBalance => {
    if (
      !isRecord(item) ||
      typeof item.product_id !== 'string' ||
      typeof item.warehouse_code !== 'string' ||
      typeof item.quantity !== 'string'
    ) {
      throw new Error('The inventory service returned an invalid stock balance.');
    }
    return {
      product_id: item.product_id,
      warehouse_code: item.warehouse_code,
      quantity: item.quantity,
    };
  });
}

function readTransactions(value: unknown): Transaction[] {
  if (!isRecord(value) || !Array.isArray(value.transactions)) throw new Error('The inventory service returned invalid transactions.');
  return value.transactions.map((item): Transaction => {
    if (
      !isRecord(item) ||
      typeof item.id !== 'string' ||
      typeof item.reference !== 'string' ||
      typeof item.total_npr !== 'string' ||
      typeof item.paid_npr !== 'string' ||
      typeof item.balance_npr !== 'string' ||
      typeof item.created_at !== 'string' ||
      typeof item.party_name !== 'string' ||
      typeof item.line_count !== 'number'
    ) {
      throw new Error('The inventory service returned an invalid transaction.');
    }
    return {
      id: item.id,
      reference: item.reference,
      total_npr: item.total_npr,
      paid_npr: item.paid_npr,
      balance_npr: item.balance_npr,
      created_at: item.created_at,
      party_name: item.party_name,
      line_count: item.line_count,
    };
  });
}

function readSettlements(value: unknown): Settlement[] {
  if (!isRecord(value) || !Array.isArray(value.settlements)) throw new Error('The inventory service returned invalid payments.');
  return value.settlements.map((item): Settlement => {
    if (!isRecord(item) || typeof item.id !== 'string' || typeof item.transaction_id !== 'string' ||
        typeof item.party_name !== 'string' || typeof item.amount_npr !== 'string' ||
        typeof item.payment_date !== 'string' || typeof item.reference !== 'string') {
      throw new Error('The inventory service returned an invalid payment.');
    }
    return {
      id: item.id,
      transaction_id: item.transaction_id,
      party_name: item.party_name,
      amount_npr: item.amount_npr,
      payment_date: item.payment_date,
      reference: item.reference,
    };
  });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function toError(value: unknown, fallback: string): Error {
  return new Error(errorMessageFromBody(value, fallback));
}

function formatNpr(amount: string): string {
  const [whole = '0', fraction = ''] = amount.split('.');
  return `NPR ${BigInt(whole || '0').toLocaleString('en-NP')}.${fraction.padEnd(2, '0').slice(0, 2)}`;
}

function toScaledInteger(value: string, precision: number): bigint {
  if (!new RegExp(`^(?:0|[1-9]\\d{0,9})(?:\\.\\d{1,${precision}})?$`).test(value)) return 0n;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * 10n ** BigInt(precision) + BigInt(fraction.padEnd(precision, '0'));
}

function lineTotalCents(line: Line): bigint {
  const quantity = toScaledInteger(line.quantity, 4);
  const unitPriceCents = toScaledInteger(line.unitPriceNpr, 2);
  return (quantity * unitPriceCents + 5000n) / 10000n;
}

function defaultUnitPrice(product: Product, unitCode: string, mode: 'purchase' | 'sale' | 'supplier' | 'customer'): string {
  const basePrice = mode === 'purchase' ? product.expected_cost_npr : product.sale_price_npr;
  const factor = product.conversions.find((conversion) => conversion.unitCode === unitCode)?.toBaseFactor ?? '1';
  const convertedCents = (
    toScaledInteger(basePrice, 2) * toScaledInteger(factor, 6) + 500000n
  ) / 1000000n;
  return `${convertedCents / 100n}.${String(convertedCents % 100n).padStart(2, '0')}`;
}

function formatNprCents(cents: bigint): string {
  const whole = cents / 100n;
  const fraction = (cents % 100n).toString().padStart(2, '0');
  return `NPR ${whole.toLocaleString('en-NP')}.${fraction}`;
}
