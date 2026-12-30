import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, BarChart3, BriefcaseBusiness, ChevronLeft, ChevronRight, Coins, Download, Eye, Filter, Maximize2, MoreVertical, Pencil, Phone, Plus, Printer, ReceiptText, RotateCcw, Search, ShoppingCart, Store, Trash2, Truck, Users, Wallet, X } from 'lucide-react';
import { ReceiptDocument, type BusinessIdentity } from '../documents/ReceiptDocument';
import { PartySelectorWithCreate, type InlineNewParty, type PartyOption } from '../parties/PartySelectorWithCreate';
import { CustomSelect, DateField, todayIso } from '../../components/controls';
import { unitOptions } from '../inventory/units';
import { CategorySelect, normalizeProductType, productTypeOptions, type ProductType } from '../inventory/categories';
import { apiRequest, errorMessage, errorMessageFromBody } from '../../lib/api-client';
import { EmptyState, ErrorState, FieldError, SuccessToast, showToast } from '../../components/ui-states';
import { ModalShell } from '../../components/modal';
import { firstInvalidFieldId, hasMoneyFormErrors, validateMoneyForm, type MoneyFormErrors } from '../../components/validation';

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
  total_npr: string;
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
  receipt_no?: string;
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
  receipt_no?: string;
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
  const [identity, setIdentity] = useState<BusinessIdentity>({});
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [pan, setPan] = useState('');
  const [address, setAddress] = useState('');
  const [partyModalOpen, setPartyModalOpen] = useState(false);
  const [editingParty, setEditingParty] = useState<Party | null>(null);
  const [partyTab, setPartyTab] = useState<'all' | 'balance' | 'settled'>('all');
  const [partySearch, setPartySearch] = useState('');
  const [partySort, setPartySort] = useState('name');
  const [partyFilterOpen, setPartyFilterOpen] = useState(false);
  const [partyPage, setPartyPage] = useState(1);
  const [partyRows, setPartyRows] = useState(10);
  const [selectedParties, setSelectedParties] = useState<Set<string>>(new Set());
  const [partyDues, setPartyDues] = useState<{id:string;name:string;balance_npr:string;age_days:number}[] | null>(null);
  const [partyMenuId, setPartyMenuId] = useState('');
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
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [notes, setNotes] = useState('');
  const [previewExpanded, setPreviewExpanded] = useState(false);
  const [lines, setLines] = useState<Line[]>([emptyLine()]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
      const [fieldErrors, setFieldErrors] = useState<MoneyFormErrors>({ lines: {} });
  
  async function load(): Promise<void> {
    setError('');
    try {
      const responses = await Promise.all([
        apiRequest('/api/v1/catalog/products', accessToken),
        apiRequest('/api/v1/inventory/parties', accessToken),
        apiRequest('/api/v1/inventory/balances', accessToken),
        ...(!isDocument ? [apiRequest('/api/v1/inventory/payments/overview?days=30', accessToken).catch(() => null)] : []),
        ...(isDocument ? [
          apiRequest(`/api/v1/inventory/transactions/${mode}`, accessToken),
          apiRequest('/api/v1/inventory/business-identity', accessToken).catch(() => null),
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
      const crmPrefill = mode === 'sale' ? sessionStorage.getItem('crm-sale-prefill') : null;
      if (crmPrefill) {
        try {
          const prefill = JSON.parse(crmPrefill) as { customerId?: string; productInterest?: string; expectedAmountNpr?: string };
          if (prefill.customerId && selectedParties.some((party) => party.id === prefill.customerId)) setPartyId(prefill.customerId);
          if (prefill.productInterest) setReference(`CRM: ${prefill.productInterest}`);
          if (prefill.expectedAmountNpr) setNotes(`CRM expected amount NPR ${prefill.expectedAmountNpr}. Select the product and confirm price before saving.`);
        } catch { /* ignore stale prefill */ }
        sessionStorage.removeItem('crm-sale-prefill');
      } else {
        setPartyId((current) => selectedParties.some((party) => party.id === current) ? current : selectedParties[0]?.id ?? '');
      }
      if (!isDocument) {
        const duesResponse = responses[3]; const duesResult: unknown = duesResponse ? await duesResponse.json().catch(() => null) : null;
        const dues = duesResult && typeof duesResult === 'object' && 'dues' in duesResult && Array.isArray((duesResult as {dues:unknown}).dues)
          ? (duesResult as {dues:{id:string;segment:string;name:string;balance_npr:string;age_days:number}[]}).dues.filter((d)=>d.segment===partyType)
          : null;
        setPartyDues(dues);
      }
      if (isDocument) {
        const transactionResult: unknown = await responses[3].json();
        if (!responses[3].ok) throw toError(transactionResult, 'Could not load transactions.');
        setTransactions(readTransactions(transactionResult));
        const identityResult: unknown = responses[4] ? await responses[4].json().catch(() => ({})) : {};
        if (responses[4]?.ok && identityResult && typeof identityResult === 'object' && 'identity' in identityResult) {
          setIdentity((identityResult as { identity: BusinessIdentity }).identity ?? {});
        }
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


  const partyLabel = partyType === 'supplier' ? 'Supplier' : 'Customer';
  const partyTotalNpr = parties.reduce((sum, party) => sum + Number(party.total_npr || 0), 0);
  const partyOutstandingNpr = parties.reduce((sum, party) => sum + Number(party.balance_npr || 0), 0);
  const partyPaidNpr = partyTotalNpr - partyOutstandingNpr;
  const partiesWithBalance = parties.filter((party) => Number(party.balance_npr) > 0);
  const overdueDues = (partyDues ?? []).filter((due) => due.age_days > 30);
  const ageingBuckets = [[0,30,'0–30 days'],[31,60,'31–60 days'],[61,90,'61–90 days'],[91,Infinity,'90+ days']].map(([min,max,label]) => {
    const rows = (partyDues ?? []).filter((due) => due.age_days >= Number(min) && due.age_days <= Number(max));
    return { label: String(label), count: rows.length, total: rows.reduce((sum,row)=>sum+Number(row.balance_npr||0),0) };
  });
  const oldestDue = [...(partyDues ?? [])].sort((a,b)=>b.age_days-a.age_days)[0];
  const visibleParties = useMemo(() => {
    const query = partySearch.trim().toLowerCase();
    const filtered = parties.filter((party) => {
      if (partyTab === 'balance' && !(Number(party.balance_npr) > 0)) return false;
      if (partyTab === 'settled' && Number(party.balance_npr) > 0) return false;
      if (!query) return true;
      return [party.name, party.phone, party.email, party.address, party.pan].join(' ').toLowerCase().includes(query);
    });
    return [...filtered].sort((a, b) => {
      if (partySort === 'outstanding') return Number(b.balance_npr) - Number(a.balance_npr);
      if (partySort === 'total') return Number(b.total_npr) - Number(a.total_npr);
      if (partySort === 'recent') return String(b.last_transaction_at ?? '').localeCompare(String(a.last_transaction_at ?? ''));
      return a.name.localeCompare(b.name);
    });
  }, [parties, partyTab, partySearch, partySort]);
  const partyPageCount = Math.max(1, Math.ceil(visibleParties.length / partyRows));
  const safePartyPage = Math.min(partyPage, partyPageCount);
  const pagedParties = visibleParties.slice((safePartyPage - 1) * partyRows, safePartyPage * partyRows);

  function exportPartiesCsv(rows: Party[]): void {
    const header = ['Name', 'Phone', 'Email', 'Address', 'PAN', partyType === 'supplier' ? 'Total purchases (NPR)' : 'Total sales (NPR)', 'Outstanding (NPR)', 'Status', 'Transactions'];
    const escape = (value: string) => `"${value.replace(/"/g, '""')}"`;
    const lines = rows.map((party) => [party.name, party.phone, party.email, party.address, party.pan, party.total_npr, party.balance_npr, Number(party.balance_npr) > 0 ? 'Outstanding' : 'Settled', String(party.transaction_count)].map(escape).join(','));
    const blob = new Blob([[header.map(escape).join(','), ...lines].join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${partyType}s.csv`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('success', `Exported ${rows.length} ${partyType}${rows.length === 1 ? '' : 's'} to CSV.`);
  }

  function openAddParty(): void {
    setEditingParty(null);
    setName(''); setPhone(''); setEmail(''); setPan(''); setAddress('');
    setPartyFieldErrors({});
    setPartyModalOpen(true);
  }

  function openEditParty(party: Party): void {
    setEditingParty(party);
    setName(party.name); setPhone(party.phone); setEmail(party.email); setPan(party.pan); setAddress(party.address);
    setPartyFieldErrors({});
    setPartyMenuId('');
    setPartyModalOpen(true);
  }

  async function createParty(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const errors: Record<string, string> = {};
    if (!name.trim()) errors.name = `Enter the ${partyType} name, e.g. Ram Sharma.`;
    if (phone.trim() && !/^[+0-9][0-9\s-]{6,19}$/.test(phone.trim())) errors.phone = 'Enter a valid phone number, e.g. 98XXXXXXXX, or leave it blank.';
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) errors.email = 'Enter a valid email, e.g. ram@example.com, or leave it blank.';
    if (pan.trim() && !/^[0-9]{9}$/.test(pan.trim())) errors.pan = 'Enter a valid 9-digit PAN, e.g. 601234567, or leave it blank.';
    setPartyFieldErrors(errors);
    if (Object.keys(errors).length > 0) {
      showToast('warning', 'Please fix the highlighted fields and save again.');
      document.getElementById(`party-${Object.keys(errors)[0]}`)?.focus();
      return;
    }
    setSubmitting(true);
    setError('');
    
    try {
      const response = await apiRequest(editingParty ? `/api/v1/inventory/parties/${editingParty.id}` : '/api/v1/inventory/parties', accessToken, {
        method: editingParty ? 'PATCH' : 'POST',
        body: JSON.stringify({ type: partyType, name: name.trim(), phone: phone.trim(), email: email.trim(), pan: pan.trim(), address: address.trim() }),
      });
      const result: unknown = await response.json();
      if (!response.ok) throw toError(result, 'Party could not be saved.');
      const createdParty = readCreatedParty(result);
      setName(''); setPhone(''); setEmail(''); setPan(''); setAddress('');
      setPartyModalOpen(false);
      showToast('success', editingParty
        ? `${partyLabel} ${createdParty.name} updated.`
        : isRecord(result) && result.duplicate
          ? `${createdParty.name} already exists — linked to the existing account, balance and history kept together.`
          : `${partyLabel} ${createdParty.name} saved.`);
      setEditingParty(null);
      await load();
      setPartyId(createdParty.id);
    } catch (saveError) {
      const msg = errorMessage(saveError, 'Party could not be saved.');
      showToast('error', `${partyType === 'supplier' ? 'Supplier' : 'Customer'} not saved: ${msg}`);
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
      showToast('success', `Product ${created.sku} created and selected. Enter the received quantity and confirm the supplier's price.`);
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
      showToast('warning', 'Please fix the highlighted fields and save again.');
      if (firstId) document.getElementById(firstId)?.focus();
      return;
    }
    setSubmitting(true);
    setError('');
    
    try {
      const payload: Record<string, unknown> = {
        reference,
        warehouseCode,
        paidNpr,
        paymentMethod,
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
      showToast('success', mode === 'purchase'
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
      showToast('error', errorMessage(saveError, 'Transaction could not be saved.'));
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
    setParties((current) => [...current, { ...created, pan: '', address: '', total_npr: '0.00', transaction_count: 0, last_transaction_at: null }].sort((a, b) => a.name.localeCompare(b.name)));
    setPartyId(created.id);
    setInlineNewParty(null);
    showToast('success', `${partyType === 'supplier' ? 'Supplier' : 'Customer'} ${created.name} created and selected.`);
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
    setReference(''); setPaidNpr('0'); setPaymentMethod('cash'); setNotes(''); setInlineNewParty(null);
    setLines([emptyLine()]); setFieldErrors({ lines: {} });
    document.getElementById('txn-party')?.focus();
  }

  return (
    <section className="preview-page live-inventory-page" aria-label={`${title} live page`}>
      {isDocument ? (
        <header className="page-title-row txn-page-header">
          <div><h1>{title}</h1><p>{mode === 'sale' ? 'Record sales to customers' : 'Record stock purchases from suppliers'}</p></div>
        </header>
      ) : (
        <header className="page-title-row">
          <div><h1>{title}</h1><p>{partyType === 'supplier' ? 'Manage your suppliers, balances and transactions.' : 'Manage your customers, balances and transactions.'}</p></div>
          <button type="button" className="primary-action" onClick={openAddParty}><Plus size={16} /> Add {partyLabel}</button>
        </header>
      )}

      {error && <ErrorState title="This needs attention" description={error} onRetry={() => void load()} retrying={loading} />}

      {isDocument ? (
        <>
        {mode === 'sale' && !loading && !error && availableProducts.length === 0 && (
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
            unavailable={Boolean(error)}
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
                <label>Payment Method<CustomSelect aria-label="Payment Method" value={paymentMethod} onChange={(event) => setPaymentMethod(event.target.value)}>
                  <option value="cash">Cash</option><option value="bank">Bank</option><option value="esewa">eSewa</option>
                  <option value="khalti">Khalti</option><option value="cheque">Cheque</option><option value="other">Other</option>
                </CustomSelect></label>
                <label>Paid Now (NPR)<input placeholder="e.g. 10000" id="txn-paid" inputMode="decimal" value={paidNpr} aria-invalid={fieldErrors.paidNpr ? true : undefined} aria-describedby={fieldErrors.paidNpr ? 'txn-paid-error' : undefined} onChange={(event) => { setPaidNpr(event.target.value); setFieldErrors((c) => ({ ...c, paidNpr: undefined })); }} /><FieldError id="txn-paid-error">{fieldErrors.paidNpr}</FieldError></label>
              </div>
            </section>
            <section className="txn-subpanel" aria-label="Notes">
              <h3><span className="txn-section-icon"><ReceiptText size={15} /></span> Notes <small>(Optional)</small></h3>
              <label className="txn-notes-label">Note<textarea placeholder="Add a note..." maxLength={300} value={notes} onChange={(event) => setNotes(event.target.value)} /></label>
              <small className="field-hint">Shown on the preview.</small>
            </section>
          </div>
          <div className="txn-form-footer">
            <div className="txn-footer-totals">
              <div><span>Subtotal</span><strong>{formatNprCents(totalCents)}</strong></div>
              <div><span>Paid Now</span><strong>{formatNprCents(paidCents)}</strong></div>
              <div><span>{mode === 'sale' ? 'Due Amount' : 'Payable Amount'}</span><strong className="txn-summary-due">{formatNprCents(dueCents)}</strong></div>
            </div>
            <div className="txn-footer-actions">
              <button type="button" className="secondary-action" onClick={clearForm}><RotateCcw size={15} /> Clear</button>
              <button className="primary-action" type="submit" disabled={submitting}>{submitting ? 'Saving…' : mode === 'purchase' ? 'Save Purchase' : 'Save Sale'}</button>
            </div>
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
{identity.logoDataUrl
              ? <img className="txn-preview-logo" src={identity.logoDataUrl} alt={`${identity.legalName || businessName} logo`} />
              : <div className="receipt-logo-fallback" aria-hidden>{(identity.legalName || businessName).trim().charAt(0).toUpperCase()}</div>}
            <strong className="txn-preview-business">{identity.legalName || identity.displayName || businessName}</strong>
            <div className="txn-preview-meta">
              {[identity.address, identity.city].filter(Boolean).length > 0 && <span>{[identity.address, identity.city].filter(Boolean).join(', ')}</span>}
              {(identity.phone || identity.email) && <span>{[identity.phone, identity.email].filter(Boolean).join(' · ')}</span>}
              <span>{identity.registrationNumber ? `Regd/PAN: ${identity.registrationNumber}` : 'Regd/PAN: add in Settings'}</span>
              {identity.ownerName && <span>Founder/Owner: {identity.ownerName}</span>}
            </div>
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
              <div><dt>Subtotal</dt><dd>{formatNprCents(totalCents)}</dd></div>
              <div><dt>Paid Now ({paymentMethod})</dt><dd>{formatNprCents(paidCents)}</dd></div>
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
        <div className="party-page list-page">
          <div className={`needs-attention-strip${partiesWithBalance.length ? '' : ' all-clear'}`} role="status">
            <strong><AlertTriangle size={16} /> Needs Attention <span>{overdueDues.length || partiesWithBalance.length}</span></strong>
            {partiesWithBalance.length ? <button type="button" onClick={() => { setPartyTab('balance'); setPartySort('outstanding'); setPartyPage(1); }}>{partiesWithBalance.length} {partyType}{partiesWithBalance.length===1?'':'s'} with balance · {formatNpr(String(partyOutstandingNpr))} outstanding{overdueDues.length ? ` · ${overdueDues.length} due${overdueDues.length===1?'':'s'} overdue 30+ days` : ''} View →</button>
            : <span>All {partyType} balances settled.</span>}
          </div>
          <div className="party-quick-actions" aria-label="Quick actions">
            <a className="party-quick-action primary" href={`/payments?tab=${partyType}${oldestDue ? `&due=${encodeURIComponent(oldestDue.id)}` : ''}`}><Wallet size={18} /><span>{partyType==='supplier'?'Pay oldest due':'Collect oldest due'}</span><small>{oldestDue ? `${oldestDue.name} · ${oldestDue.age_days} days` : 'No open dues'}</small></a>
            <button type="button" className="party-quick-action" onClick={openAddParty}><Plus size={18} /><span>New {partyLabel.toLowerCase()} account</span><small>Create record</small></button>
            <button type="button" className="party-quick-action" onClick={() => { setPartyTab('balance'); setPartySort('outstanding'); }}><Coins size={18} /><span>With balance</span><small>{partiesWithBalance.length} accounts</small></button>
            <button type="button" className="party-quick-action" onClick={() => exportPartiesCsv(visibleParties)}><Download size={18} /><span>Export CSV</span><small>{visibleParties.length} shown</small></button>
          </div>
          {partyDues && <section className="ageing-panel panel" aria-label={`${partyLabel} due ageing`}><div className="ageing-head"><h2>Due ageing</h2><span>Real open dues by age</span></div><div className="ageing-grid">{ageingBuckets.map((bucket)=><div key={bucket.label} className={bucket.label==='90+ days' && bucket.count ? 'ageing-bucket danger':'ageing-bucket'}><span>{bucket.label}</span><strong>{formatNpr(String(bucket.total))}</strong><small>{bucket.count} due{bucket.count===1?'':'s'}</small></div>)}</div></section>}
          <div className="list-kpis">
            <div className="list-kpi"><span className="list-kpi-icon"><Users size={20} /></span><div><span>Total {partyLabel}s</span><strong>{parties.length}</strong><small>{partiesWithBalance.length} with balance</small></div></div>
            <div className="list-kpi"><span className="list-kpi-icon"><ShoppingCart size={20} /></span><div><span>{partyType === 'supplier' ? 'Total Purchases' : 'Total Sales'}</span><strong>{formatNpr(String(partyTotalNpr))}</strong><small>All recorded</small></div></div>
            <div className="list-kpi"><span className="list-kpi-icon"><Wallet size={20} /></span><div><span>{partyType === 'supplier' ? 'Total Paid' : 'Total Collected'}</span><strong>{formatNpr(String(partyPaidNpr))}</strong><small>Settled so far</small></div></div>
            <div className="list-kpi"><span className="list-kpi-icon"><Coins size={20} /></span><div><span>Outstanding</span><strong className={partyOutstandingNpr > 0 ? 'list-outstanding' : ''}>{formatNpr(String(partyOutstandingNpr))}</strong><small>{overdueDues.length} overdue 30+ days</small></div></div>
          </div>
          <section className="preview-table-panel panel list-panel">
            <div className="list-toolbar">
              <div className="list-tabs" role="tablist" aria-label={`${partyLabel} filter`}>
                <button type="button" role="tab" aria-selected={partyTab === 'all'} className={partyTab === 'all' ? 'active' : ''} onClick={() => { setPartyTab('all'); setPartyPage(1); }}>All {partyLabel}s ({parties.length})</button>
                <button type="button" role="tab" aria-selected={partyTab === 'balance'} className={partyTab === 'balance' ? 'active' : ''} onClick={() => { setPartyTab('balance'); setPartyPage(1); }}>With balance ({parties.filter((party) => Number(party.balance_npr) > 0).length})</button>
                <button type="button" role="tab" aria-selected={partyTab === 'settled'} className={partyTab === 'settled' ? 'active' : ''} onClick={() => { setPartyTab('settled'); setPartyPage(1); }}>Settled ({parties.filter((party) => !(Number(party.balance_npr) > 0)).length})</button>
              </div>
              <div className="list-toolbar-actions">
                <label className="list-search"><Search size={16} /><input aria-label={`Search ${partyType}s`} placeholder={`Search ${partyType}s...`} value={partySearch} onChange={(event) => { setPartySearch(event.target.value); setPartyPage(1); }} /></label>
                <div className="list-filter-wrap">
                  <button type="button" className="secondary-action" aria-expanded={partyFilterOpen} onClick={() => setPartyFilterOpen((open) => !open)}><Filter size={15} /> Filter</button>
                  {partyFilterOpen && (
                    <div className="list-filter-pop">
                      <label>Sort by<CustomSelect aria-label="Sort parties" value={partySort} onChange={(event) => { setPartySort(event.target.value); setPartyPage(1); }}>
                        <option value="name">Name (A–Z)</option>
                        <option value="outstanding">Outstanding (high first)</option>
                        <option value="total">{partyType === 'supplier' ? 'Total purchases' : 'Total sales'} (high first)</option>
                        <option value="recent">Most recent transaction</option>
                      </CustomSelect></label>
                    </div>
                  )}
                </div>
                <button type="button" className="secondary-action" onClick={() => exportPartiesCsv(selectedParties.size > 0 ? visibleParties.filter((party) => selectedParties.has(party.id)) : visibleParties)}><Download size={15} /> {selectedParties.size > 0 ? `Export (${selectedParties.size})` : 'Export'}</button>
              </div>
            </div>
            <div className="preview-table-scroll"><table className="preview-table list-table"><thead><tr>
              <th><input type="checkbox" aria-label="Select all on this page" checked={pagedParties.length > 0 && pagedParties.every((party) => selectedParties.has(party.id))} onChange={(event) => setSelectedParties((current) => { const next = new Set(current); pagedParties.forEach((party) => event.target.checked ? next.add(party.id) : next.delete(party.id)); return next; })} /></th>
              <th>{partyLabel} Name</th><th>Phone</th><th>Email</th><th>Address / PAN</th><th>{partyType === 'supplier' ? 'Total Purchases' : 'Total Sales'}</th><th>Outstanding</th><th>Status</th><th>Actions</th>
            </tr></thead><tbody>
              {pagedParties.map((party) => {
                const outstanding = Number(party.balance_npr) > 0;
                return <tr key={party.id}>
                  <td><input type="checkbox" aria-label={`Select ${party.name}`} checked={selectedParties.has(party.id)} onChange={(event) => setSelectedParties((current) => { const next = new Set(current); if (event.target.checked) next.add(party.id); else next.delete(party.id); return next; })} /></td>
                  <td><span className="list-party-cell"><span className="list-party-icon">{partyType === 'supplier' ? <Store size={16} /> : <Users size={16} />}</span><span><strong className="record-primary">{party.name}</strong><small className="record-sub">{party.transaction_count > 0 ? `${party.transaction_count} record${party.transaction_count === 1 ? '' : 's'}${party.last_transaction_at ? ` · last ${new Date(party.last_transaction_at).toLocaleDateString('en-NP')}` : ''}` : 'No records yet'}</small></span></span></td>
                  <td>{party.phone || '—'}</td>
                  <td>{party.email || '—'}</td>
                  <td>{party.address || (party.pan ? `PAN ${party.pan}` : '—')}{party.address && party.pan ? <small className="record-sub">PAN {party.pan}</small> : null}</td>
                  <td>{formatNpr(party.total_npr)}</td>
                  <td><strong className={outstanding ? 'list-outstanding' : ''}>{formatNpr(party.balance_npr)}</strong></td>
                  <td><span className={`list-status ${outstanding ? 'due' : 'settled'}`}>{outstanding ? 'Outstanding' : 'Settled'}</span></td>
                  <td><span className="list-row-actions">
                    {outstanding && <a className="party-row-settle" href={`/payments?tab=${partyType}`}>{partyType==='supplier'?'Pay':'Collect'}</a>}
                    <button type="button" className="row-action" aria-label={`Edit ${party.name}`} title="Edit" onClick={() => openEditParty(party)}><Pencil size={15} /></button>
                    <span className="list-menu-wrap">
                      <button type="button" className="row-action" aria-label={`More actions for ${party.name}`} aria-expanded={partyMenuId === party.id} onClick={() => setPartyMenuId((current) => current === party.id ? '' : party.id)}><MoreVertical size={15} /></button>
                      {partyMenuId === party.id && (
                        <span className="list-menu">
                          <button type="button" onClick={() => openEditParty(party)}>Edit details</button>
                          {party.phone && <a href={`tel:${party.phone}`}><Phone size={13} /> Call {party.phone}</a>}
                          {outstanding && <a href={`/payments?tab=${partyType}`}>{partyType === 'supplier' ? 'Settle in Payments' : 'Collect in Payments'}</a>}
                          <button type="button" onClick={() => { exportPartiesCsv([party]); setPartyMenuId(''); }}>Export this {partyType}</button>
                        </span>
                      )}
                    </span>
                  </span></td>
                </tr>;
              })}
              {!loading && visibleParties.length === 0 && <tr><td colSpan={9}><EmptyState title={parties.length === 0 ? `No ${partyType} accounts yet` : `No ${partyType}s match`} description={parties.length === 0 ? `Add your first ${partyType} to track udharo, advances and history.` : 'Try a different search or tab.'} action={parties.length === 0 ? <button type="button" className="primary-action" onClick={openAddParty}>Add {partyLabel}</button> : undefined} /></td></tr>}
            </tbody></table></div>
            <div className="list-pagination">
              <span>{visibleParties.length === 0 ? `Showing 0 of 0 ${partyType}s` : `Showing ${(safePartyPage - 1) * partyRows + 1}–${Math.min(safePartyPage * partyRows, visibleParties.length)} of ${visibleParties.length} ${partyType}s`}</span>
              <div className="list-pagination-controls">
                <label>Rows per page:<CustomSelect aria-label="Rows per page" value={String(partyRows)} onChange={(event) => { setPartyRows(Number(event.target.value)); setPartyPage(1); }}>
                  <option value="10">10</option><option value="25">25</option><option value="50">50</option>
                </CustomSelect></label>
                <button type="button" className="row-action" aria-label="Previous page" disabled={safePartyPage <= 1} onClick={() => setPartyPage(safePartyPage - 1)}><ChevronLeft size={16} /></button>
                {Array.from({ length: partyPageCount }, (_, index) => index + 1).filter((page) => page === 1 || page === partyPageCount || Math.abs(page - safePartyPage) <= 1).map((page) => (
                  <button key={page} type="button" className={`list-page-btn ${page === safePartyPage ? 'active' : ''}`} aria-label={`Page ${page}`} aria-current={page === safePartyPage ? 'page' : undefined} onClick={() => setPartyPage(page)}>{page}</button>
                ))}
                <button type="button" className="row-action" aria-label="Next page" disabled={safePartyPage >= partyPageCount} onClick={() => setPartyPage(safePartyPage + 1)}><ChevronRight size={16} /></button>
              </div>
            </div>
          </section>
          {partyModalOpen && (
            <ModalShell title={editingParty ? `Edit ${partyLabel}` : `Add ${partyLabel}`} size="md" busy={submitting} noValidate
              icon={<BriefcaseBusiness size={18} />}
              subtitle={partyType === 'supplier' ? 'Supplier account for purchases and payable balance.' : 'Customer account for udharo, advances and history.'}
              onClose={() => { setPartyModalOpen(false); setEditingParty(null); }} onSubmit={(event) => void createParty(event)}
              footer={<>
                <button type="button" className="secondary-action" disabled={submitting} onClick={() => { setPartyModalOpen(false); setEditingParty(null); }}>Cancel</button>
                <button className="primary-action" type="submit" disabled={submitting}>{submitting ? 'Saving…' : editingParty ? 'Save changes' : `Save ${partyLabel}`}</button>
              </>}>
              <div className="live-form-grid">
                  <label>Name<input id="party-name" placeholder="e.g. Ram Sharma" maxLength={160} value={name} aria-invalid={partyFieldErrors.name ? true : undefined} onChange={(event) => setName(event.target.value)} /><small className="field-hint">As on invoice.</small><FieldError id="party-name-error">{partyFieldErrors.name}</FieldError></label>
                  <label>Phone<input id="party-phone" placeholder="e.g. 98XXXXXXXX" inputMode="tel" maxLength={40} value={phone} aria-invalid={partyFieldErrors.phone ? true : undefined} onChange={(event) => setPhone(event.target.value)} /><small className="field-hint">Optional — for follow-up.</small><FieldError id="party-phone-error">{partyFieldErrors.phone}</FieldError></label>
                  <label>Email<input id="party-email" placeholder="e.g. ram@example.com" type="email" maxLength={254} value={email} aria-invalid={partyFieldErrors.email ? true : undefined} onChange={(event) => setEmail(event.target.value)} /><small className="field-hint">Optional.</small><FieldError id="party-email-error">{partyFieldErrors.email}</FieldError></label>
                  <label>PAN (VAT invoice)<input id="party-pan" placeholder="e.g. 601234567" inputMode="numeric" maxLength={9} value={pan} aria-invalid={partyFieldErrors.pan ? true : undefined} onChange={(event) => setPan(event.target.value.replace(/[^0-9]/g, ''))} /><small className="field-hint">Optional — 9 digits.</small><FieldError id="party-pan-error">{partyFieldErrors.pan}</FieldError></label>
                  <label>Address<input id="party-address" placeholder="e.g. Kawasoti-3, Nawalpur" maxLength={300} value={address} onChange={(event) => setAddress(event.target.value)} /><small className="field-hint">Optional.</small></label>
                </div>
                            </ModalShell>
          )}
        </div>
      )}

      {isDocument && (<div className="transaction-bottom-matrix"><section id="txn-history" className="preview-table-panel panel transaction-history">
        <div className="preview-table-toolbar"><div className="preview-table-title"><h2>{mode === 'purchase' ? 'Purchase receipts' : 'Sales receipts'}</h2></div><span className="live-record-pill">{loading ? 'Loading…' : `${transactions.length} receipts`}</span></div>
        <div className="preview-table-scroll"><table className="preview-table"><thead><tr><th>Reference</th><th>{partyType}</th><th>Items</th><th>Total</th><th>Paid</th><th>Outstanding</th><th>Date</th><th>Details</th></tr></thead><tbody>
          {transactions.map((transaction) => <tr key={transaction.id}><td><span className="record-id">{transaction.receipt_no ? `#${transaction.receipt_no}` : transaction.reference || transaction.id.slice(0, 8)}</span></td><td>{transaction.party_name}</td><td>{transaction.line_count}</td><td>{formatNpr(transaction.total_npr)}</td><td>{formatNpr(transaction.paid_npr)}</td><td>{formatNpr(transaction.balance_npr)}</td><td>{new Date(transaction.created_at).toLocaleDateString('en-NP')}</td><td><button type="button" className="row-action" aria-label={`Inspect ${transaction.receipt_no ? `#${transaction.receipt_no}` : transaction.reference || transaction.id.slice(0, 8)}`} title="View receipt items" disabled={loadingDetail} onClick={() => void inspectTransaction(transaction.id)}><Eye size={14} /></button></td></tr>)}
          {!loading && transactions.length === 0 && <tr><td colSpan={8}><EmptyState title="No receipts yet" /></td></tr>}
        </tbody></table></div>
      </section>
      {selectedDetail && (
        <section className="panel detail-drawer" aria-label="Receipt item breakdown">
          <div className="detail-drawer-head">
            <div>
              <h2>Receipt {selectedDetail.receipt_no ? `#${selectedDetail.receipt_no}` : selectedDetail.reference || selectedDetail.id.slice(0, 8)} · {selectedDetail.party_name}</h2>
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
            invoiceNo: selectedDetail.receipt_no ? `${selectedDetail.transaction_type === 'sale' ? 'INV' : 'PUR'}-${selectedDetail.receipt_no}` : selectedDetail.reference || selectedDetail.id.slice(0, 8),
            identity,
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
</div>)}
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
      total_npr: typeof item.total_npr === 'string' ? item.total_npr : '0.00',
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
    total_npr: typeof party.total_npr === 'string' ? party.total_npr : '0.00',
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
