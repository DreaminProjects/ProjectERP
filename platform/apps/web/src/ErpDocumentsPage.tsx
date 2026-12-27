import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowRightLeft,
  Download,
  Eye,
  FileText,
  Plus,
  Printer,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { CustomSelect, DateField } from './controls';
import { apiFetch, errorMessage, errorMessageFromBody } from './api-client';
import { EmptyState, ErrorState, FieldError } from './ui-states';
import { firstInvalidFieldId, hasMoneyFormErrors, validateMoneyForm, validateQuantity, type MoneyFormErrors } from './validation';

type DocTab =
  | 'quotation'
  | 'sales_order'
  | 'delivery_challan'
  | 'purchase_order'
  | 'returns'
  | 'transfers';

type ErpDocType =
  | 'quotation'
  | 'sales_order'
  | 'delivery_challan'
  | 'purchase_order'
  | 'sales_return'
  | 'purchase_return';

interface Product {
  id: string;
  sku: string;
  name: string;
  base_unit_code: string;
  sale_price_npr: string;
}

interface Party {
  id: string;
  party_type: 'supplier' | 'customer';
  name: string;
}

interface ErpDocument {
  id: string;
  doc_type: ErpDocType;
  doc_number: string;
  status: string;
  party_name: string;
  warehouse_code: string;
  external_reference: string;
  vat_enabled: boolean;
  subtotal_npr: string;
  discount_npr: string;
  vat_npr: string;
  total_npr: string;
  due_date: string | null;
  notes: string;
  created_at: string;
  line_count?: number;
  lines?: {
    id?: string;
    sku: string;
    product_name: string;
    quantity: string;
    unit_code: string;
    unit_price_npr: string;
    discount_npr: string;
    line_total_npr: string;
  }[];
}

interface WarehouseTransfer {
  id: string;
  transfer_number: string;
  from_warehouse: string;
  to_warehouse: string;
  status: string;
  notes: string;
  line_count: number;
  created_at: string;
}

interface DraftLine {
  productId: string;
  sku: string;
  productName: string;
  quantity: string;
  unitCode: string;
  unitPriceNpr: string;
  discountNpr: string;
}

const tabs: { id: DocTab; label: string }[] = [
  { id: 'quotation', label: 'Quotations' },
  { id: 'sales_order', label: 'Sales orders' },
  { id: 'delivery_challan', label: 'Delivery challans' },
  { id: 'purchase_order', label: 'Purchase orders' },
  { id: 'returns', label: 'Returns' },
  { id: 'transfers', label: 'Godown transfers' },
];

const docTypeLabels: Record<ErpDocType, string> = {
  quotation: 'Quotation / Proforma',
  sales_order: 'Sales Order',
  delivery_challan: 'Delivery Challan',
  purchase_order: 'Purchase Order',
  sales_return: 'Sales Return',
  purchase_return: 'Purchase Return',
};

function emptyDraftLine(): DraftLine {
  return {
    productId: '',
    sku: '',
    productName: '',
    quantity: '1',
    unitCode: 'piece',
    unitPriceNpr: '0',
    discountNpr: '0',
  };
}

function formatNpr(value: string | number): string {
  const num = typeof value === 'number' ? value : Number(value || 0);
  if (!Number.isFinite(num)) return 'Rs. 0.00';
  return `Rs. ${num.toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function csvCell(value: unknown): string {
  const text = String(value ?? '');
  return `"${text.replaceAll('"', '""')}"`;
}

export function ErpDocumentsPage({
  accessToken,
  businessLabel,
}: {
  accessToken: string;
  businessLabel: string;
}) {
  const [activeTab, setActiveTab] = useState<DocTab>('quotation');
  const [documents, setDocuments] = useState<ErpDocument[]>([]);
  const [transfers, setTransfers] = useState<WarehouseTransfer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [selectedDoc, setSelectedDoc] = useState<ErpDocument | null>(null);

  // Document form state
  const [returnKind, setReturnKind] = useState<'sales_return' | 'purchase_return'>('sales_return');
  const [partyId, setPartyId] = useState('');
  const [partyName, setPartyName] = useState('');
  const [warehouseCode, setWarehouseCode] = useState('MAIN');
  const [externalRef, setExternalRef] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [notes, setNotes] = useState('');
  const [discountNpr, setDiscountNpr] = useState('0');
  const [vatEnabled, setVatEnabled] = useState(true);
  const [lines, setLines] = useState<DraftLine[]>([emptyDraftLine()]);
  const [saving, setSaving] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<MoneyFormErrors>({ lines: {} });
  const [transferQtyError, setTransferQtyError] = useState('');

  // Transfer form state
  const [fromWarehouse, setFromWarehouse] = useState('MAIN');
  const [toWarehouse, setToWarehouse] = useState('GODOWN-2');
  const [transferNotes, setTransferNotes] = useState('');
  const [transferProductId, setTransferProductId] = useState('');
  const [transferQty, setTransferQty] = useState('1');

  const authHeaders = {
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json',
  };

  async function loadData(): Promise<void> {
    setLoading(true);
    setError('');
    const results = await Promise.allSettled([
      apiFetch('/api/v1/inventory/documents', { accessToken }),
      apiFetch('/api/v1/inventory/transfers', { accessToken }),
      apiFetch('/api/v1/catalog/products', { accessToken }),
      apiFetch('/api/v1/inventory/parties', { accessToken }),
    ]);
    const [docsRes, transfersRes, productsRes, partiesRes] = results;
    if (docsRes.status === 'fulfilled') {
      const data = (await docsRes.value.json()) as { documents?: ErpDocument[] };
      setDocuments(Array.isArray(data.documents) ? data.documents : []);
    }
    if (transfersRes.status === 'fulfilled') {
      const data = (await transfersRes.value.json()) as { transfers?: WarehouseTransfer[] };
      setTransfers(Array.isArray(data.transfers) ? data.transfers : []);
    }
    if (productsRes.status === 'fulfilled') {
      const data = (await productsRes.value.json()) as { products?: Product[] };
      setProducts(Array.isArray(data.products) ? data.products : []);
    }
    if (partiesRes.status === 'fulfilled') {
      const data = (await partiesRes.value.json()) as { parties?: Party[] };
      setParties(Array.isArray(data.parties) ? data.parties : []);
    }
    const failed = results.find((r) => r.status === 'rejected');
    if (failed && failed.status === 'rejected') {
      setError(errorMessage(failed.reason, 'Could not load documents.'));
    }
    setLoading(false);
  }

  useEffect(() => {
    void loadData();
  }, [accessToken]);

  const filteredDocs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return documents.filter((doc) => {
      const matchesTab = activeTab === 'returns'
        ? doc.doc_type === 'sales_return' || doc.doc_type === 'purchase_return'
        : doc.doc_type === activeTab;
      if (!matchesTab) return false;
      if (!q) return true;
      return (
        doc.doc_number.toLowerCase().includes(q) ||
        doc.party_name.toLowerCase().includes(q) ||
        doc.external_reference.toLowerCase().includes(q)
      );
    });
  }, [documents, activeTab, search]);

  const liveTotals = useMemo(() => {
    const subtotal = lines.reduce((sum, line) => {
      const qty = Number(line.quantity) || 0;
      const price = Number(line.unitPriceNpr) || 0;
      const disc = Number(line.discountNpr) || 0;
      return sum + Math.max(0, qty * price - disc);
    }, 0);
    const docDisc = Math.min(subtotal, Math.max(0, Number(discountNpr) || 0));
    const taxable = Math.max(0, subtotal - docDisc);
    const vat = vatEnabled ? taxable * 0.13 : 0;
    return { subtotal, discount: docDisc, vat, total: taxable + vat };
  }, [lines, discountNpr, vatEnabled]);

  function handleSelectProduct(index: number, productId: string): void {
    const found = products.find((p) => p.id === productId);
    setLines((current) =>
      current.map((line, i) => {
        if (i !== index) return line;
        if (!found) return { ...line, productId: '' };
        return {
          ...line,
          productId: found.id,
          sku: found.sku,
          productName: found.name,
          unitCode: found.base_unit_code || 'piece',
          unitPriceNpr: found.sale_price_npr || '0',
        };
      }),
    );
  }

  async function handleCreateDocument(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (activeTab === 'transfers' || saving) return; // busy guard
    const errors = validateMoneyForm({
      lines: lines.map((line) => ({ productId: line.productId, productName: line.productName, quantity: line.quantity, unitPriceNpr: line.unitPriceNpr })),
      partyRequired: false, // quotations may be walk-in; saved party stays optional
      partySelected: Boolean(partyId || partyName.trim()),
      productRequired: true,
    });
    setFieldErrors(errors);
    if (hasMoneyFormErrors(errors)) {
      const firstId = firstInvalidFieldId(errors, 'doc');
      if (firstId) document.getElementById(firstId)?.focus();
      return;
    }
    setSaving(true);
    setError('');
    setMessage('');
    const docType: ErpDocType = activeTab === 'returns' ? returnKind : activeTab;

    try {
      const response = await apiFetch('/api/v1/inventory/documents', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          docType,
          partyId: partyId || undefined,
          partyName: partyName || parties.find((p) => p.id === partyId)?.name || '',
          warehouseCode,
          externalReference: externalRef,
          vatEnabled,
          discountNpr: discountNpr || '0',
          dueDate: dueDate || undefined,
          notes,
          lines,
        }),
      });
      const result = (await response.json()) as { document?: ErpDocument; message?: string };
      if (!response.ok) throw new Error(errorMessageFromBody(result, 'Could not save document.'));
      setMessage(`Saved ${result.document?.doc_number ?? 'document'}.`);
      setComposerOpen(false);
      setLines([emptyDraftLine()]);
      setExternalRef('');
      setNotes('');
      setDiscountNpr('0');
      await loadData();
    } catch (err) {
      setError(errorMessage(err, 'Could not save document.'));
    } finally {
      setSaving(false);
    }
  }

  async function handleConvert(doc: ErpDocument): Promise<void> {
    setError('');
    setMessage('');
    try {
      const response = await apiFetch(`/api/v1/inventory/documents/${doc.id}/convert`, {
        method: 'POST',
        headers: authHeaders,
      });
      const result = (await response.json()) as { document?: ErpDocument; message?: string };
      if (!response.ok) throw new Error(errorMessageFromBody(result, 'Conversion failed.'));
      const next = result.document;
      setMessage(`Converted ${doc.doc_number} → ${next?.doc_number ?? 'new document'}.`);
      if (next?.doc_type === 'sales_order') setActiveTab('sales_order');
      if (next?.doc_type === 'delivery_challan') setActiveTab('delivery_challan');
      await loadData();
    } catch (err) {
      setError(errorMessage(err, 'Conversion failed.'));
    }
  }

  async function handleOpenDetail(doc: ErpDocument): Promise<void> {
    try {
      const response = await apiFetch(`/api/v1/inventory/documents/${doc.id}`, {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      if (!response.ok) throw new Error('Could not load document details.');
      const result = (await response.json()) as { document?: ErpDocument };
      setSelectedDoc(result.document ?? doc);
    } catch (err) {
      setError(errorMessage(err, 'Could not load document details.'));
    }
  }

  async function handleCreateTransfer(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const product = products.find((p) => p.id === transferProductId);
    if (!product) {
      setError('Select a product to transfer.');
      return;
    }
    const qtyError = validateQuantity(transferQty);
    setTransferQtyError(qtyError);
    if (qtyError) {
      document.getElementById('transfer-qty')?.focus();
      return;
    }
    if (saving) return; // busy guard
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const response = await apiFetch('/api/v1/inventory/transfers', {
        method: 'POST',
        headers: authHeaders,
        body: JSON.stringify({
          fromWarehouse,
          toWarehouse,
          notes: transferNotes,
          idempotencyKey: crypto.randomUUID(),
          lines: [
            {
              productId: product.id,
              productName: product.name,
              quantity: transferQty,
              unitCode: product.base_unit_code || 'piece',
            },
          ],
        }),
      });
      const result = (await response.json()) as { transfer?: WarehouseTransfer; message?: string };
      if (!response.ok) throw new Error(errorMessageFromBody(result, 'Transfer failed.'));
      setMessage(`Transferred via ${result.transfer?.transfer_number ?? 'challan'}.`);
      setTransferNotes('');
      setTransferQty('1');
      await loadData();
    } catch (err) {
      setError(errorMessage(err, 'Transfer failed.'));
    } finally {
      setSaving(false);
    }
  }

  function exportCsv(): void {
    const headers = ['Number', 'Type', 'Status', 'Party', 'Warehouse', 'Subtotal NPR', 'Discount NPR', 'VAT NPR', 'Total NPR', 'Date'];
    const rows = filteredDocs.map((d) => [
      d.doc_number,
      docTypeLabels[d.doc_type],
      d.status,
      d.party_name,
      d.warehouse_code,
      d.subtotal_npr,
      d.discount_npr,
      d.vat_npr,
      d.total_npr,
      d.created_at,
    ]);
    const csv = [headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `erp-${activeTab}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <section className="preview-page erp-docs-page" aria-label="Orders, quotes and returns">
      <header className="page-title-row">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> END-TO-END DOCUMENTS</div>
          <h1>Orders, quotes & returns</h1>
          <p>Create quotations, convert to sales orders & delivery challans, apply 13% VAT & discounts, print, or transfer stock between godowns.</p>
        </div>
        <div className="inline-button-group">
          {activeTab !== 'transfers' && (
            <button type="button" className="secondary-action" onClick={exportCsv} disabled={filteredDocs.length === 0}>
              <Download size={14} /> Export CSV
            </button>
          )}
          {activeTab !== 'transfers' && (
            <button type="button" className="primary-action" onClick={() => setComposerOpen((open) => !open)}>
              <Plus size={15} /> {composerOpen ? 'Close form' : 'New document'}
            </button>
          )}
        </div>
      </header>

      <div className="erp-tab-bar" role="tablist" aria-label="Document categories">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            role="tab"
            type="button"
            aria-selected={activeTab === tab.id}
            className={`erp-tab ${activeTab === tab.id ? 'active' : ''}`}
            onClick={() => {
              setActiveTab(tab.id);
              setComposerOpen(false);
            }}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {error && <ErrorState title="This needs attention" description={error} onRetry={() => void loadData()} retrying={loading} />}
      {message && <div className="live-form-message success" role="status">{message}</div>}

      {activeTab === 'transfers' ? (
        <div className="erp-transfer-layout">
          <form className="panel live-form-card" noValidate onSubmit={(e) => void handleCreateTransfer(e)}>
            <div className="live-form-heading">
              <span className="metric-icon metric-icon-stock"><ArrowRightLeft size={16} /></span>
              <div>
                <h2>Godown / warehouse transfer</h2>
                <p>Atomically move stock between locations with paired ledger movements.</p>
              </div>
            </div>
            <div className="live-form-grid">
              <label>From warehouse
                <input placeholder="e.g. MAIN" value={fromWarehouse} onChange={(e) => setFromWarehouse(e.target.value)} required />
              </label>
              <label>To warehouse
                <input placeholder="e.g. MAIN" value={toWarehouse} onChange={(e) => setToWarehouse(e.target.value)} required />
              </label>
              <label>Product
                <CustomSelect value={transferProductId} onChange={(e) => setTransferProductId(e.target.value)} required>
                  <option value="">Select product…</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                  ))}
                </CustomSelect>
              </label>
              <label>Quantity
                <input placeholder="e.g. 5" id="transfer-qty" inputMode="decimal" value={transferQty} aria-invalid={transferQtyError ? true : undefined} aria-describedby={transferQtyError ? 'transfer-qty-error' : undefined} onChange={(e) => { setTransferQty(e.target.value); setTransferQtyError(''); }} />
                <FieldError id="transfer-qty-error">{transferQtyError}</FieldError>
              </label>
            </div>
            <label className="erp-full-field">Notes / vehicle / driver
              <input value={transferNotes} onChange={(e) => setTransferNotes(e.target.value)} placeholder="Optional transit reference" />
            </label>
            <button type="submit" className="primary-action" disabled={saving}>
              {saving ? 'Transferring…' : 'Post transfer challan'}
            </button>
          </form>

          <div className="panel preview-table-panel">
            <div className="preview-table-toolbar">
              <div className="preview-table-title">
                <h2>Recent transfers</h2>
                <p>Completed inter-warehouse stock movements</p>
              </div>
            </div>
            {transfers.length === 0 ? (
              <EmptyState
                title="No godown transfers yet"
                description="Post your first transfer challan to track movement across stores or godowns."
                action={<button type="button" className="primary-action" onClick={() => document.getElementById('transfer-qty')?.focus()}>Post transfer</button>}
              />
            ) : (
              <div className="table-scroll">
                <table className="preview-table">
                  <thead>
                    <tr>
                      <th>Transfer #</th>
                      <th>Route</th>
                      <th>Lines</th>
                      <th>Notes</th>
                      <th>Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transfers.map((tr) => (
                      <tr key={tr.id}>
                        <td><strong>{tr.transfer_number}</strong></td>
                        <td>{tr.from_warehouse} → {tr.to_warehouse}</td>
                        <td>{tr.line_count}</td>
                        <td>{tr.notes || '—'}</td>
                        <td><span className="paid-pill">{tr.status}</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      ) : (
        <>
          {composerOpen && (
            <form className="panel live-form-card erp-composer" noValidate onSubmit={(e) => void handleCreateDocument(e)}>
              <div className="live-form-heading">
                <span className="metric-icon metric-icon-sales"><FileText size={16} /></span>
                <div>
                  <h2>
                    New {activeTab === 'returns' ? docTypeLabels[returnKind] : docTypeLabels[activeTab]}
                  </h2>
                  <p>Totals are calculated with exact decimal arithmetic on save.</p>
                </div>
              </div>

              <div className="live-form-grid">
                {activeTab === 'returns' && (
                  <label>Return type
                    <CustomSelect value={returnKind} onChange={(e) => setReturnKind(e.target.value as 'sales_return' | 'purchase_return')}>
                      <option value="sales_return">Sales return (Credit note draft)</option>
                      <option value="purchase_return">Purchase return (Debit note draft)</option>
                    </CustomSelect>
                  </label>
                )}
                <label>Saved party (optional)
                  <CustomSelect value={partyId} onChange={(e) => setPartyId(e.target.value)}>
                    <option value="">Walk-in / enter name</option>
                    {parties.map((p) => (
                      <option key={p.id} value={p.id}>{p.name} ({p.party_type})</option>
                    ))}
                  </CustomSelect>
                </label>
                <label>Party / customer name
                  <input value={partyName} onChange={(e) => setPartyName(e.target.value)} placeholder="Leave blank if selected above" />
                </label>
                <label>Warehouse
                  <input placeholder="e.g. MAIN" value={warehouseCode} onChange={(e) => setWarehouseCode(e.target.value)} required />
                </label>
                <label>External reference
                  <input value={externalRef} onChange={(e) => setExternalRef(e.target.value)} placeholder="PO / site / quote ref" />
                </label>
                <label>Due / valid until
                  <DateField value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                </label>
              </div>

              <div className="erp-lines-wrap">
                <div className="erp-lines-head">
                  <strong>Line items</strong>
                  <button type="button" className="secondary-action" onClick={() => setLines((c) => [...c, emptyDraftLine()])}>
                    <Plus size={13} /> Add line
                  </button>
                </div>
                {lines.map((line, index) => (
                  <div className="erp-line-row" key={index}>
                    <CustomSelect value={line.productId} onChange={(e) => handleSelectProduct(index, e.target.value)}>
                      <option value="">Catalog item…</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>{p.sku} — {p.name}</option>
                      ))}
                    </CustomSelect>
                    <input
                      id={`doc-line-${index}-product`}
                      aria-label={`Item description for line ${index + 1}`}
                      aria-invalid={fieldErrors.lines[`${index}.product`] ? true : undefined}
                      aria-describedby={fieldErrors.lines[`${index}.product`] ? `doc-line-${index}-product-error` : undefined}
                      value={line.productName}
                      onChange={(e) => setLines((c) => c.map((l, i) => i === index ? { ...l, productName: e.target.value } : l))}
                      placeholder="Item description"
                    />
                    <input
                      id={`doc-line-${index}-quantity`}
                      aria-label={`Quantity for line ${index + 1}`}
                      aria-invalid={fieldErrors.lines[`${index}.quantity`] ? true : undefined}
                      aria-describedby={fieldErrors.lines[`${index}.quantity`] ? `doc-line-${index}-quantity-error` : undefined}
                      inputMode="decimal"
                      value={line.quantity}
                      onChange={(e) => setLines((c) => c.map((l, i) => i === index ? { ...l, quantity: e.target.value } : l))}
                      placeholder="Qty"
                    />
                    <input
                      value={line.unitCode}
                      onChange={(e) => setLines((c) => c.map((l, i) => i === index ? { ...l, unitCode: e.target.value } : l))}
                      placeholder="Unit"
                      required
                    />
                    <input
                      id={`doc-line-${index}-rate`}
                      aria-label={`Rate in NPR for line ${index + 1}`}
                      aria-invalid={fieldErrors.lines[`${index}.rate`] ? true : undefined}
                      aria-describedby={fieldErrors.lines[`${index}.rate`] ? `doc-line-${index}-rate-error` : undefined}
                      inputMode="decimal"
                      value={line.unitPriceNpr}
                      onChange={(e) => setLines((c) => c.map((l, i) => i === index ? { ...l, unitPriceNpr: e.target.value } : l))}
                      placeholder="Rate NPR"
                    />
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Remove line"
                      disabled={lines.length === 1}
                      onClick={() => setLines((c) => c.filter((_, i) => i !== index))}
                    >
                      <Trash2 size={14} />
                    </button>
                    <FieldError id={`doc-line-${index}-product-error`}>{fieldErrors.lines[`${index}.product`]}</FieldError>
                    <FieldError id={`doc-line-${index}-quantity-error`}>{fieldErrors.lines[`${index}.quantity`]}</FieldError>
                    <FieldError id={`doc-line-${index}-rate-error`}>{fieldErrors.lines[`${index}.rate`]}</FieldError>
                  </div>
                ))}
              </div>

              <div className="erp-totals-row">
                <div className="erp-totals-controls">
                  <label>Document discount (NPR)
                    <input placeholder="e.g. 65000" type="number" min="0" step="0.01" value={discountNpr} onChange={(e) => setDiscountNpr(e.target.value)} />
                  </label>
                  <label className="checkbox-inline">
                    <input type="checkbox" checked={vatEnabled} onChange={(e) => setVatEnabled(e.target.checked)} />
                    <span>Apply Nepal VAT (13%)</span>
                  </label>
                  <label className="erp-full-field">Notes / terms
                    <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Delivery terms, site notes, payment schedule" />
                  </label>
                </div>
                <div className="erp-totals-summary">
                  <div><span>Subtotal</span><strong>{formatNpr(liveTotals.subtotal)}</strong></div>
                  <div><span>Discount</span><strong>− {formatNpr(liveTotals.discount)}</strong></div>
                  <div><span>VAT (13%)</span><strong>{formatNpr(liveTotals.vat)}</strong></div>
                  <div className="erp-grand-total"><span>Grand total</span><strong>{formatNpr(liveTotals.total)}</strong></div>
                </div>
              </div>

              <button type="submit" className="primary-action" disabled={saving}>
                {saving ? 'Saving…' : 'Save document'}
              </button>
            </form>
          )}

          <div className="panel preview-table-panel">
            <div className="preview-table-toolbar">
              <div className="preview-table-title">
                <h2>{tabs.find((t) => t.id === activeTab)?.label}</h2>
                <p>{loading ? 'Loading…' : `${filteredDocs.length} record(s)`}</p>
              </div>
              <div className="table-search">
                <Search size={14} />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search number or party…"
                />
              </div>
            </div>

            {filteredDocs.length === 0 ? (
              <EmptyState
                title="No documents yet"
                description={`Create your first ${tabs.find((t) => t.id === activeTab)?.label.toLowerCase()} record.`}
                action={<button type="button" className="primary-action" onClick={() => setComposerOpen(true)}>Create document</button>}
              />
            ) : (
              <div className="table-scroll">
                <table className="preview-table">
                  <thead>
                    <tr>
                      <th>Doc #</th>
                      <th>Party</th>
                      <th>Warehouse</th>
                      <th>VAT</th>
                      <th>Total</th>
                      <th>Status</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredDocs.map((doc) => (
                      <tr key={doc.id}>
                        <td><strong>{doc.doc_number}</strong></td>
                        <td>{doc.party_name || '—'}</td>
                        <td>{doc.warehouse_code}</td>
                        <td>{doc.vat_enabled ? '13%' : 'Non-VAT'}</td>
                        <td><strong>{formatNpr(doc.total_npr)}</strong></td>
                        <td><span className={doc.status === 'approved' || doc.status === 'completed' ? 'paid-pill' : 'due-pill'}>{doc.status}</span></td>
                        <td>
                          <div className="inline-button-group">
                            <button type="button" className="secondary-action" onClick={() => void handleOpenDetail(doc)}>
                              <Eye size={13} /> View / Print
                            </button>
                            {doc.doc_type === 'quotation' && doc.status !== 'cancelled' && (
                              <button type="button" className="secondary-action" onClick={() => void handleConvert(doc)}>
                                To order <ArrowRight size={12} />
                              </button>
                            )}
                            {doc.doc_type === 'sales_order' && doc.status !== 'cancelled' && (
                              <button type="button" className="secondary-action" onClick={() => void handleConvert(doc)}>
                                To challan <ArrowRight size={12} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {selectedDoc && (
        <div className="command-overlay" role="dialog" aria-modal="true" aria-label="Printable document preview" onClick={() => setSelectedDoc(null)}>
          <div className="erp-print-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="erp-print-actions no-print">
              <button type="button" className="primary-action" onClick={() => window.print()}>
                <Printer size={14} /> Print / Save PDF
              </button>
              <button type="button" className="icon-button" aria-label="Close preview" onClick={() => setSelectedDoc(null)}>
                <X size={18} />
              </button>
            </div>
            <header className="erp-print-header">
              <div>
                <strong>{businessLabel}</strong>
                <small>Smart Business Nepal · Internal Document (Non-IRD draft)</small>
              </div>
              <div className="erp-print-meta">
                <h2>{docTypeLabels[selectedDoc.doc_type]}</h2>
                <span>{selectedDoc.doc_number}</span>
                <small>Status: {selectedDoc.status.toUpperCase()}</small>
              </div>
            </header>
            <div className="erp-print-parties">
              <div>
                <small>PARTY / CLIENT</small>
                <strong>{selectedDoc.party_name || 'Walk-in'}</strong>
              </div>
              <div>
                <small>WAREHOUSE</small>
                <strong>{selectedDoc.warehouse_code}</strong>
              </div>
              <div>
                <small>REFERENCE</small>
                <strong>{selectedDoc.external_reference || '—'}</strong>
              </div>
            </div>
            <table className="erp-print-table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Unit</th>
                  <th>Rate</th>
                  <th>Total</th>
                </tr>
              </thead>
              <tbody>
                {(selectedDoc.lines ?? []).map((line, i) => (
                  <tr key={line.id ?? i}>
                    <td>{i + 1}</td>
                    <td>{line.product_name} {line.sku ? `(${line.sku})` : ''}</td>
                    <td>{line.quantity}</td>
                    <td>{line.unit_code}</td>
                    <td>{formatNpr(line.unit_price_npr)}</td>
                    <td>{formatNpr(line.line_total_npr)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div className="erp-print-totals">
              <div><span>Subtotal</span><strong>{formatNpr(selectedDoc.subtotal_npr)}</strong></div>
              <div><span>Discount</span><strong>− {formatNpr(selectedDoc.discount_npr)}</strong></div>
              <div><span>VAT {selectedDoc.vat_enabled ? '(13%)' : '(0%)'}</span><strong>{formatNpr(selectedDoc.vat_npr)}</strong></div>
              <div className="erp-grand-total"><span>Total NPR</span><strong>{formatNpr(selectedDoc.total_npr)}</strong></div>
            </div>
            {selectedDoc.notes && <p className="erp-print-notes"><strong>Notes:</strong> {selectedDoc.notes}</p>}
          </div>
        </div>
      )}
    </section>
  );
}
