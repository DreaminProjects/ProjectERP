import { useEffect, useMemo, useState } from 'react';
import { Eye, Plus, RotateCw, Trash2, Wrench, X } from 'lucide-react';
import { PartySelectorWithCreate, type InlineNewParty, type PartyOption } from './PartySelectorWithCreate';
import { CustomSelect, DateField } from './controls';
import { apiRequest, errorMessage, errorMessageFromBody } from './api-client';
import { EmptyState, ErrorState } from './ui-states';

const REPAIR_TYPE_OPTIONS = [
  { value: 'customer_repair', label: 'Customer repair' },
  { value: 'warranty_repair', label: 'Warranty claim' },
  { value: 'showroom_refurbish', label: 'Showroom refurbishment' },
  { value: 'site_adjustment', label: 'On-site adjustment' },
] as const;

const REPAIR_STATUS_OPTIONS = [
  { value: 'received', label: 'Received' },
  { value: 'diagnosing', label: 'Diagnosing' },
  { value: 'in_repair', label: 'In repair' },
  { value: 'completed', label: 'Completed' },
  { value: 'delivered', label: 'Delivered' },
  { value: 'cancelled', label: 'Cancelled' },
] as const;

const ADJUSTMENT_REASON_OPTIONS = [
  { value: 'damage_breakage', label: 'Damage / Breakage (Stock Out)', incoming: false },
  { value: 'customer_return', label: 'Customer Return (Stock In)', incoming: true },
  { value: 'supplier_return', label: 'Supplier Return (Stock Out)', incoming: false },
  { value: 'audit_gain', label: 'Stock Count Gain (Stock In)', incoming: true },
  { value: 'audit_loss', label: 'Stock Count Loss / Shrinkage (Stock Out)', incoming: false },
  { value: 'workshop_scrap', label: 'Workshop Scrap / Offcut (Stock Out)', incoming: false },
] as const;

interface ProductOption {
  id: string;
  sku: string;
  name: string;
  base_unit_code: string;
  expected_cost_npr: string;
  conversions: { unitCode: string; toBaseFactor: string }[];
}

interface RepairSummary {
  id: string;
  job_number: string;
  party_id: string | null;
  party_name: string;
  party_phone: string;
  product_id: string | null;
  item_name: string;
  issue_description: string;
  repair_type: string;
  status: string;
  assigned_to: string;
  warehouse_code: string;
  labor_charge_npr: string;
  parts_charge_npr: string;
  total_charge_npr: string;
  paid_npr: string;
  balance_npr: string;
  due_date: string | null;
  resolution_notes: string;
  part_count: number;
  created_at: string;
}

interface RepairDetail extends RepairSummary {
  parts: {
    id: string;
    product_id: string | null;
    part_name: string;
    quantity: string;
    unit_code: string;
    unit_cost_npr: string;
    issued_from_stock: boolean;
  }[];
}

interface AdjustmentLog {
  id: string;
  product_id: string;
  party_id: string | null;
  party_name: string;
  adjustment_reason: string;
  warehouse_code: string;
  quantity_delta: string;
  unit_code: string;
  cost_impact_npr: string;
  settlement_amount_npr: string;
  notes: string;
  created_at: string;
}

interface PartLine {
  productId: string;
  partName: string;
  quantity: string;
  unitCode: string;
  unitCostNpr: string;
}

export function RepairsAdjustmentsPage({ accessToken, title }: { accessToken: string; title: string }) {
  const [activeTab, setActiveTab] = useState<'repairs' | 'adjustments'>('repairs');
  const [parties, setParties] = useState<PartyOption[]>([]);
  const [products, setProducts] = useState<ProductOption[]>([]);
  const [repairs, setRepairs] = useState<RepairSummary[]>([]);
  const [adjustments, setAdjustments] = useState<AdjustmentLog[]>([]);
  const [selectedRepair, setSelectedRepair] = useState<RepairDetail | null>(null);

  // Repair form state
  const [partyId, setPartyId] = useState('');
  const [inlineCustomer, setInlineCustomer] = useState<InlineNewParty | null>(null);
  const [repairProductId, setRepairProductId] = useState('');
  const [itemName, setItemName] = useState('');
  const [repairType, setRepairType] = useState('customer_repair');
  const [issueDescription, setIssueDescription] = useState('');
  const [assignedTo, setAssignedTo] = useState('');
  const [warehouseCode, setWarehouseCode] = useState('MAIN');
  const [laborChargeNpr, setLaborChargeNpr] = useState('0');
  const [paidNpr, setPaidNpr] = useState('0');
  const [dueDate, setDueDate] = useState('');
  const [resolutionNotes, setResolutionNotes] = useState('');
  const [deductPartsFromStock, setDeductPartsFromStock] = useState(false);
  const [parts, setParts] = useState<PartLine[]>([]);
  const [repairStatusFilter, setRepairStatusFilter] = useState('all');

  // Adjustment form state
  const [adjReason, setAdjReason] = useState<string>('damage_breakage');
  const [adjProductId, setAdjProductId] = useState('');
  const [adjQuantity, setAdjQuantity] = useState('');
  const [adjUnitCode, setAdjUnitCode] = useState('');
  const [adjUnitCostNpr, setAdjUnitCostNpr] = useState('0');
  const [adjWarehouseCode, setAdjWarehouseCode] = useState('MAIN');
  const [adjPartyId, setAdjPartyId] = useState('');
  const [adjCreditNpr, setAdjCreditNpr] = useState('0');
  const [adjReference, setAdjReference] = useState('');
  const [adjNotes, setAdjNotes] = useState('');

  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function load(): Promise<void> {
    setError('');
    try {
      const [partyRes, productRes, repairRes, adjRes] = await Promise.all([
        apiRequest('/api/v1/inventory/parties', accessToken),
        apiRequest('/api/v1/catalog/products', accessToken),
        apiRequest('/api/v1/inventory/repairs', accessToken),
        apiRequest('/api/v1/inventory/adjustments', accessToken),
      ]);
      const [partyData, productData, repairData, adjData] = await Promise.all([
        partyRes.json() as Promise<Record<string, unknown>>,
        productRes.json() as Promise<Record<string, unknown>>,
        repairRes.json() as Promise<Record<string, unknown>>,
        adjRes.json() as Promise<Record<string, unknown>>,
      ]);
      if (!partyRes.ok) throw new Error(readError(partyData, 'Could not load contacts.'));
      if (!productRes.ok) throw new Error(readError(productData, 'Could not load products.'));
      if (!repairRes.ok) throw new Error(readError(repairData, 'Could not load repair jobs.'));
      if (!adjRes.ok) throw new Error(readError(adjData, 'Could not load stock adjustments.'));

      setParties(Array.isArray(partyData.parties) ? partyData.parties as PartyOption[] : []);
      const loadedProducts = Array.isArray(productData.products) ? productData.products as ProductOption[] : [];
      setProducts(loadedProducts);
      setAdjProductId((current) => current || loadedProducts[0]?.id || '');
      setRepairs(Array.isArray(repairData.repairs) ? repairData.repairs as RepairSummary[] : []);
      setAdjustments(Array.isArray(adjData.adjustments) ? adjData.adjustments as AdjustmentLog[] : []);
    } catch (err) {
      setError(errorMessage(err, 'Repairs and adjustments could not be loaded.'));
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, [accessToken]);

  const customers = useMemo(() => parties.filter((p) => p.party_type === 'customer'), [parties]);
  const suppliers = useMemo(() => parties.filter((p) => p.party_type === 'supplier'), [parties]);
  const selectedAdjProduct = useMemo(() => products.find((p) => p.id === adjProductId), [products, adjProductId]);
  const selectedReasonMeta = useMemo(
    () => ADJUSTMENT_REASON_OPTIONS.find((opt) => opt.value === adjReason) ?? ADJUSTMENT_REASON_OPTIONS[0],
    [adjReason],
  );

  const repairPartsTotal = useMemo(
    () => parts.reduce((sum, p) => sum + (Number(p.quantity) || 0) * (Number(p.unitCostNpr) || 0), 0),
    [parts],
  );
  const repairGrandTotal = (Number(laborChargeNpr) || 0) + repairPartsTotal;

  const visibleRepairs = useMemo(
    () => (repairStatusFilter === 'all' ? repairs : repairs.filter((r) => r.status === repairStatusFilter)),
    [repairs, repairStatusFilter],
  );

  async function createRepair(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      const payload: Record<string, unknown> = {
        productId: repairProductId || undefined,
        itemName,
        issueDescription,
        repairType,
        assignedTo,
        warehouseCode,
        laborChargeNpr: laborChargeNpr || '0',
        paidNpr: paidNpr || '0',
        dueDate: dueDate || undefined,
        resolutionNotes,
        deductPartsFromStock,
        parts: parts.map((part) => ({
          productId: part.productId || null,
          partName: part.partName,
          quantity: part.quantity,
          unitCode: part.unitCode,
          unitCostNpr: part.unitCostNpr || '0',
        })),
        idempotencyKey: crypto.randomUUID(),
      };
      if (partyId) payload.partyId = partyId;
      else if (inlineCustomer?.name) payload.newCustomer = inlineCustomer;

      const response = await apiRequest('/api/v1/inventory/repairs', accessToken, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      const result = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new Error(readError(result, 'Repair job could not be saved.'));
      setMessage('Repair job recorded.');
      setItemName('');
      setRepairProductId('');
      setIssueDescription('');
      setAssignedTo('');
      setLaborChargeNpr('0');
      setPaidNpr('0');
      setDueDate('');
      setResolutionNotes('');
      setParts([]);
      setInlineCustomer(null);
      await load();
    } catch (err) {
      setError(errorMessage(err, 'Repair job could not be saved.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function inspectRepair(repairId: string): Promise<void> {
    setError('');
    try {
      const response = await apiRequest(`/api/v1/inventory/repairs/${repairId}`, accessToken);
      const result = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new Error(readError(result, 'Could not load repair details.'));
      setSelectedRepair(result.repair as RepairDetail);
    } catch (err) {
      setError(errorMessage(err, 'Could not load repair details.'));
    }
  }

  async function updateRepairStatus(repairId: string, status: string): Promise<void> {
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      const response = await apiRequest(`/api/v1/inventory/repairs/${repairId}`, accessToken, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      const result = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new Error(readError(result, 'Could not update repair status.'));
      setSelectedRepair(result.repair as RepairDetail);
      setMessage(`Repair status updated to ${status.replace('_', ' ')}.`);
      await load();
    } catch (err) {
      setError(errorMessage(err, 'Could not update repair status.'));
    } finally {
      setSubmitting(false);
    }
  }

  async function createAdjustment(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitting(true);
    setError('');
    setMessage('');
    try {
      const response = await apiRequest('/api/v1/inventory/adjustments', accessToken, {
        method: 'POST',
        body: JSON.stringify({
          productId: adjProductId,
          reason: adjReason,
          partyId: adjPartyId || undefined,
          quantity: adjQuantity,
          unitCode: adjUnitCode || selectedAdjProduct?.base_unit_code || 'piece',
          unitCostNpr: selectedReasonMeta.incoming ? adjUnitCostNpr : '0',
          creditAdjustmentNpr: adjPartyId ? adjCreditNpr : '0',
          warehouseCode: adjWarehouseCode,
          reference: adjReference,
          notes: adjNotes,
          idempotencyKey: crypto.randomUUID(),
        }),
      });
      const result = (await response.json()) as Record<string, unknown>;
      if (!response.ok) throw new Error(readError(result, 'Stock adjustment could not be recorded.'));
      setMessage('Stock adjustment / return recorded.');
      setAdjQuantity('');
      setAdjCreditNpr('0');
      setAdjReference('');
      setAdjNotes('');
      await load();
    } catch (err) {
      setError(errorMessage(err, 'Stock adjustment could not be recorded.'));
    } finally {
      setSubmitting(false);
    }
  }

  function addPartLine(): void {
    setParts((current) => [
      ...current,
      { productId: '', partName: '', quantity: '1', unitCode: 'piece', unitCostNpr: '0' },
    ]);
  }

  function updatePartLine(index: number, patch: Partial<PartLine>): void {
    setParts((current) =>
      current.map((line, i) => {
        if (i !== index) return line;
        const next = { ...line, ...patch };
        if (patch.productId !== undefined) {
          const prod = products.find((p) => p.id === patch.productId);
          if (prod) {
            next.partName = prod.name;
            next.unitCode = prod.base_unit_code;
            next.unitCostNpr = prod.expected_cost_npr;
          }
        }
        return next;
      }),
    );
  }

  return (
    <section className="preview-page live-inventory-page" aria-label={`${title} live page`}>
      <header className="page-title-row">
        <div>
          <div className="eyebrow"><span className="eyebrow-line" /> REPAIRS, RETURNS & STOCK CONTROL</div>
          <h1>{title}</h1>
          <p>Manage customer/showroom repair jobs, spare-part consumption, breakage write-offs, and sales/purchase returns.</p>
        </div>
        <div className="inline-button-group" role="tablist" aria-label="Repairs and adjustments tabs">
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'repairs'}
            className={activeTab === 'repairs' ? 'primary-action' : 'secondary-action'}
            onClick={() => setActiveTab('repairs')}
          >
            <Wrench size={14} /> Repairs & Service ({repairs.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'adjustments'}
            className={activeTab === 'adjustments' ? 'primary-action' : 'secondary-action'}
            onClick={() => setActiveTab('adjustments')}
          >
            <RotateCw size={14} /> Returns & Adjustments ({adjustments.length})
          </button>
        </div>
      </header>

      {error && <ErrorState title="This needs attention" description={error} onRetry={() => void load()} />}
      {message && <div className="live-form-message success" role="status">{message}</div>}

      {activeTab === 'repairs' ? (
        <>
          <form className="live-form-card panel transaction-form" onSubmit={(event) => void createRepair(event)}>
            <div className="live-form-heading">
              <span className="metric-icon metric-icon-credit"><Wrench size={18} /></span>
              <div>
                <h2>Log repair or adjustment job</h2>
                <p>Select or add a customer (or leave blank for internal showroom refurbishment) and track parts & labor.</p>
              </div>
            </div>

            <PartySelectorWithCreate
              accessToken={accessToken}
              partyType="customer"
              parties={customers}
              selectedPartyId={partyId}
              onSelectParty={setPartyId}
              allowEmpty
              emptyLabel="In-house / Showroom item (no customer)"
              onPartyCreated={(created) => {
                setParties((current) => [...current, created].sort((a, b) => a.name.localeCompare(b.name)));
                setPartyId(created.id);
                setInlineCustomer(null);
                setMessage(`Customer ${created.name} created and selected.`);
              }}
              onInlineDraftChange={setInlineCustomer}
            />

            <div className="live-form-grid">
              <label>
                Item / product to repair
                <input
                  required
                  maxLength={180}
                  value={itemName}
                  onChange={(event) => setItemName(event.target.value)}
                  placeholder="e.g. Teak Dining Chair / Sliding Door Track"
                />
              </label>
              <label>
                Catalog item (optional)
                <CustomSelect
                  value={repairProductId}
                  onChange={(event) => {
                    const id = event.target.value;
                    setRepairProductId(id);
                    const prod = products.find((p) => p.id === id);
                    if (prod && !itemName) setItemName(prod.name);
                  }}
                >
                  <option value="">Non-catalog / custom item</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
                  ))}
                </CustomSelect>
              </label>
              <label>
                Job type
                <CustomSelect value={repairType} onChange={(event) => setRepairType(event.target.value)}>
                  {REPAIR_TYPE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </CustomSelect>
              </label>
              <label>
                Assigned technician
                <input maxLength={160} value={assignedTo} onChange={(event) => setAssignedTo(event.target.value)} placeholder="Technician / carpenter name" />
              </label>
              <label>
                Issue description
                <input required maxLength={1000} value={issueDescription} onChange={(event) => setIssueDescription(event.target.value)} placeholder="Broken leg joint, re-polishing, hinge replacement" />
              </label>
              <label>
                Warehouse (for spare parts)
                <input placeholder="e.g. MAIN" required maxLength={40} value={warehouseCode} onChange={(event) => setWarehouseCode(event.target.value)} />
              </label>
              <label>
                Labor / service charge (NPR)
                <input placeholder="e.g. 5000" required inputMode="decimal" value={laborChargeNpr} onChange={(event) => setLaborChargeNpr(event.target.value)} />
              </label>
              <label>
                Paid now (NPR)
                <input placeholder="e.g. 65000" required inputMode="decimal" value={paidNpr} onChange={(event) => setPaidNpr(event.target.value)} />
              </label>
              <label>
                Promised completion date
                <DateField value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
              </label>
              <label>
                Initial inspection / resolution notes
                <input maxLength={1000} value={resolutionNotes} onChange={(event) => setResolutionNotes(event.target.value)} placeholder="Optional diagnostic notes" />
              </label>
            </div>

            <div className="transaction-lines">
              <div className="transaction-lines-heading">
                <div>
                  <h3>Spare parts & repair materials</h3>
                  <label className="checkbox-inline">
                    <input
                      type="checkbox"
                      checked={deductPartsFromStock}
                      onChange={(event) => setDeductPartsFromStock(event.target.checked)}
                    />
                    Deduct linked catalog parts from warehouse stock automatically
                  </label>
                </div>
                <button type="button" className="secondary-action" onClick={addPartLine}>
                  <Plus size={14} /> Add spare part
                </button>
              </div>
              {parts.map((part, index) => (
                <div className="repair-part-row" key={index}>
                  <label>
                    Catalog part (optional)
                    <CustomSelect value={part.productId} onChange={(event) => updatePartLine(index, { productId: event.target.value })}>
                      <option value="">Manual / non-stock part</option>
                      {products.map((p) => (
                        <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
                      ))}
                    </CustomSelect>
                  </label>
                  <label>
                    Part name
                    <input placeholder="e.g. Hinge" required maxLength={160} value={part.partName} onChange={(event) => updatePartLine(index, { partName: event.target.value })} />
                  </label>
                  <label>
                    Qty
                    <input placeholder="e.g. 5" required inputMode="decimal" value={part.quantity} onChange={(event) => updatePartLine(index, { quantity: event.target.value })} />
                  </label>
                  <label>
                    Unit
                    <input placeholder="e.g. piece" required maxLength={16} value={part.unitCode} onChange={(event) => updatePartLine(index, { unitCode: event.target.value })} />
                  </label>
                  <label>
                    Unit cost (NPR)
                    <input placeholder="e.g. 65000" required inputMode="decimal" value={part.unitCostNpr} onChange={(event) => updatePartLine(index, { unitCostNpr: event.target.value })} />
                  </label>
                  <button
                    type="button"
                    className="remove-line"
                    aria-label={`Remove spare part ${index + 1}`}
                    onClick={() => setParts((current) => current.filter((_, i) => i !== index))}
                  >
                    <Trash2 size={15} />
                  </button>
                </div>
              ))}
            </div>

            <div className="transaction-total">
              <span>Total repair charge (Labor + Parts)</span>
              <strong>NPR {repairGrandTotal.toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
            </div>

            <button className="primary-action" type="submit" disabled={submitting}>
              <Wrench size={15} /> {submitting ? 'Saving…' : 'Create repair job'}
            </button>
          </form>

          <section className="preview-table-panel panel">
            <div className="preview-table-toolbar">
              <div className="preview-table-title">
                <h2>Repair & service queue</h2>
                <p>Track open repairs, warranty claims, and service billing</p>
              </div>
              <div className="preview-table-controls">
                <label className="status-filter">
                  <CustomSelect aria-label="Filter repair status" value={repairStatusFilter} onChange={(event) => setRepairStatusFilter(event.target.value)}>
                    <option value="all">All statuses</option>
                    {REPAIR_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </CustomSelect>
                </label>
                <span className="live-record-pill">{loading ? 'Loading…' : `${visibleRepairs.length} jobs`}</span>
              </div>
            </div>
            <div className="preview-table-scroll">
              <table className="preview-table">
                <thead>
                  <tr>
                    <th>Job #</th>
                    <th>Customer / Source</th>
                    <th>Item & issue</th>
                    <th>Status</th>
                    <th>Total charge</th>
                    <th>Balance</th>
                    <th>Inspect</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleRepairs.map((repair) => (
                    <tr key={repair.id}>
                      <td><span className="record-id">{repair.job_number}</span></td>
                      <td>
                        <strong className="record-primary">{repair.party_name}</strong>
                        <small>{repair.repair_type.replace('_', ' ')}</small>
                      </td>
                      <td>
                        <strong className="record-primary">{repair.item_name}</strong>
                        <small>{repair.issue_description}</small>
                      </td>
                      <td>
                        <span className={`record-status ${repair.status === 'completed' || repair.status === 'delivered' ? 'status-positive' : 'status-warning'}`}>
                          {repair.status.replace('_', ' ')}
                        </span>
                      </td>
                      <td>NPR {repair.total_charge_npr}</td>
                      <td>NPR {repair.balance_npr}</td>
                      <td>
                        <button
                          type="button"
                          className="row-action"
                          aria-label={`Inspect repair ${repair.job_number}`}
                          onClick={() => void inspectRepair(repair.id)}
                        >
                          <Eye size={14} />
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!loading && visibleRepairs.length === 0 && (
                    <tr><td colSpan={7}><EmptyState title="No repair jobs yet" description="Log a repair job above to track it to completion." action={<button type="button" className="primary-action" onClick={() => document.querySelector<HTMLInputElement>('.live-form-card input, form input')?.focus()}>Log first repair job</button>} /></td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {selectedRepair && (
            <section className="panel detail-drawer" aria-label="Repair job details">
              <div className="detail-drawer-head">
                <div>
                  <div className="eyebrow"><span className="eyebrow-line" /> REPAIR JOB DETAIL</div>
                  <h2>{selectedRepair.job_number} · {selectedRepair.item_name}</h2>
                  <p>
                    Customer: {selectedRepair.party_name} · Technician: {selectedRepair.assigned_to || 'Unassigned'} ·
                    Labor NPR {selectedRepair.labor_charge_npr} · Parts NPR {selectedRepair.parts_charge_npr}
                  </p>
                  <p>Issue: {selectedRepair.issue_description}</p>
                </div>
                <button type="button" className="row-action" aria-label="Close repair details" onClick={() => setSelectedRepair(null)}>
                  <X size={15} />
                </button>
              </div>
              <div className="detail-actions-bar">
                <label className="status-inline-select">
                  Job status
                  <CustomSelect
                    aria-label="Update repair status"
                    value={selectedRepair.status}
                    disabled={submitting}
                    onChange={(event) => void updateRepairStatus(selectedRepair.id, event.target.value)}
                  >
                    {REPAIR_STATUS_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>{opt.label}</option>
                    ))}
                  </CustomSelect>
                </label>
              </div>
              <div className="preview-table-scroll">
                <table className="preview-table">
                  <thead><tr><th>Spare part</th><th>Qty</th><th>Unit</th><th>Unit cost</th><th>Stock deducted</th></tr></thead>
                  <tbody>
                    {selectedRepair.parts.map((part) => (
                      <tr key={part.id}>
                        <td><strong className="record-primary">{part.part_name}</strong></td>
                        <td>{part.quantity}</td>
                        <td>{part.unit_code}</td>
                        <td>NPR {part.unit_cost_npr}</td>
                        <td>{part.issued_from_stock ? 'Yes (warehouse)' : 'Manual'}</td>
                      </tr>
                    ))}
                    {selectedRepair.parts.length === 0 && (
                      <tr><td className="empty-table" colSpan={5}>No spare parts recorded on this job.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </>
      ) : (
        <>
          <form className="live-form-card panel transaction-form" onSubmit={(event) => void createAdjustment(event)}>
            <div className="live-form-heading">
              <span className="metric-icon metric-icon-stock"><RotateCw size={18} /></span>
              <div>
                <h2>Record stock adjustment, breakage, or return</h2>
                <p>Updates warehouse stock balances, valuation, and audit logs atomically.</p>
              </div>
            </div>

            <div className="live-form-grid">
              <label>
                Adjustment / return reason
                <CustomSelect value={adjReason} onChange={(event) => {
                  setAdjReason(event.target.value);
                  setAdjPartyId('');
                }}>
                  {ADJUSTMENT_REASON_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>{opt.label}</option>
                  ))}
                </CustomSelect>
              </label>
              <label>
                Product
                <CustomSelect
                  required
                  value={adjProductId}
                  onChange={(event) => {
                    const id = event.target.value;
                    setAdjProductId(id);
                    const prod = products.find((p) => p.id === id);
                    if (prod) {
                      setAdjUnitCode(prod.base_unit_code);
                      setAdjUnitCostNpr(prod.expected_cost_npr);
                    }
                  }}
                >
                  <option value="">Select product</option>
                  {products.map((p) => (
                    <option key={p.id} value={p.id}>{p.sku} · {p.name}</option>
                  ))}
                </CustomSelect>
              </label>
              <label>
                Quantity
                <input placeholder="e.g. 5" required inputMode="decimal" pattern="(?:0|[1-9][0-9]{0,9})(?:\.[0-9]{1,4})?" value={adjQuantity} onChange={(event) => setAdjQuantity(event.target.value)} />
              </label>
              <label>
                Unit
                <CustomSelect required value={adjUnitCode || selectedAdjProduct?.base_unit_code || ''} onChange={(event) => setAdjUnitCode(event.target.value)} disabled={!selectedAdjProduct}>
                  {selectedAdjProduct?.conversions.map((u) => (
                    <option key={u.unitCode} value={u.unitCode}>{u.unitCode}</option>
                  ))}
                </CustomSelect>
              </label>
              {selectedReasonMeta.incoming && (
                <label>
                  Return / restock unit cost (NPR)
                  <input placeholder="e.g. 65000" required inputMode="decimal" value={adjUnitCostNpr} onChange={(event) => setAdjUnitCostNpr(event.target.value)} />
                </label>
              )}
              <label>
                Warehouse
                <input placeholder="e.g. MAIN" required maxLength={40} value={adjWarehouseCode} onChange={(event) => setAdjWarehouseCode(event.target.value)} />
              </label>
              {(adjReason === 'customer_return' || adjReason === 'supplier_return') && (
                <>
                  <label>
                    {adjReason === 'customer_return' ? 'Customer (optional credit adjustment)' : 'Supplier (optional payable adjustment)'}
                    <CustomSelect value={adjPartyId} onChange={(event) => setAdjPartyId(event.target.value)}>
                      <option value="">No account balance adjustment</option>
                      {(adjReason === 'customer_return' ? customers : suppliers).map((p) => (
                        <option key={p.id} value={p.id}>{p.name} · Due NPR {p.balance_npr}</option>
                      ))}
                    </CustomSelect>
                  </label>
                  <label>
                    Balance credit reduction (NPR)
                    <input placeholder="e.g. 65000" inputMode="decimal" value={adjCreditNpr} onChange={(event) => setAdjCreditNpr(event.target.value)} disabled={!adjPartyId} />
                  </label>
                </>
              )}
              <label>
                Reference
                <input maxLength={120} value={adjReference} onChange={(event) => setAdjReference(event.target.value)} placeholder="Return slip / audit ref" />
              </label>
              <label>
                Reason notes
                <input maxLength={500} value={adjNotes} onChange={(event) => setAdjNotes(event.target.value)} placeholder="Describe breakage, defect, or return details" />
              </label>
            </div>

            <button className="primary-action" type="submit" disabled={submitting || !adjProductId}>
              <RotateCw size={15} /> {submitting ? 'Recording…' : 'Record adjustment'}
            </button>
          </form>

          <section className="preview-table-panel panel">
            <div className="preview-table-toolbar">
              <div className="preview-table-title">
                <h2>Returns & stock adjustment log</h2>
                <p>Traceable history of breakage, customer/supplier returns, and audit adjustments</p>
              </div>
              <span className="live-record-pill">{loading ? 'Loading…' : `${adjustments.length} entries`}</span>
            </div>
            <div className="preview-table-scroll">
              <table className="preview-table">
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Reason</th>
                    <th>Product</th>
                    <th>Qty delta</th>
                    <th>Cost impact</th>
                    <th>Party / Credit adj.</th>
                    <th>Notes</th>
                  </tr>
                </thead>
                <tbody>
                  {adjustments.map((adj) => {
                    const prod = products.find((p) => p.id === adj.product_id);
                    return (
                      <tr key={adj.id}>
                        <td>{new Date(adj.created_at).toLocaleDateString('en-NP')}</td>
                        <td><span className="record-status status-neutral">{adj.adjustment_reason.replaceAll('_', ' ')}</span></td>
                        <td><strong className="record-primary">{prod ? `${prod.sku} · ${prod.name}` : adj.product_id}</strong></td>
                        <td>{adj.quantity_delta} {adj.unit_code}</td>
                        <td>NPR {adj.cost_impact_npr}</td>
                        <td>{adj.party_name ? `${adj.party_name} (NPR ${adj.settlement_amount_npr})` : '—'}</td>
                        <td>{adj.notes || '—'}</td>
                      </tr>
                    );
                  })}
                  {!loading && adjustments.length === 0 && (
                    <tr><td colSpan={7}><EmptyState title="No adjustments or returns yet" description="Record a stock adjustment above and it will appear here." action={<button type="button" className="primary-action" onClick={() => document.querySelector<HTMLInputElement>('.live-form-card input, form input')?.focus()}>Record first adjustment</button>} /></td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}
    </section>
  );
}


function readError(value: Record<string, unknown>, fallback: string): string {
  return errorMessageFromBody(value, fallback);
}
