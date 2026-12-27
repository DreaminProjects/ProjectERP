import { useEffect, useState } from 'react';
import { AlertTriangle, Layers, Plus } from 'lucide-react';
import { CustomSelect } from './controls';
import { apiFetch, errorMessage, errorMessageFromBody } from './api-client';
import { EmptyState, ErrorState } from './ui-states';

interface MaterialLot {
  id: string;
  product_name: string;
  lot_type: 'tile_shade' | 'marble_slab' | 'sanitary_batch';
  shade_code: string;
  batch_code: string;
  dimensions: string;
  warehouse_code: string;
  quantity_available: string;
  unit_code: string;
  notes: string;
}

interface BreakageLog {
  id: string;
  lot_id: string | null;
  product_name: string;
  quantity: string;
  unit_code: string;
  reason: string;
  estimated_loss_npr: string;
  warehouse_code: string;
  notes: string;
  created_at: string;
}

const lotTypeLabels: Record<MaterialLot['lot_type'], string> = {
  tile_shade: 'Tile shade / batch',
  marble_slab: 'Marble / granite slab',
  sanitary_batch: 'Sanitaryware batch',
};

function formatNpr(val: string | number): string {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 'Rs. 0.00';
  return `Rs. ${num.toLocaleString('en-NP', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function TilesLotBreakagePanel({ accessToken }: { accessToken: string }) {
  const [lots, setLots] = useState<MaterialLot[]>([]);
  const [logs, setLogs] = useState<BreakageLog[]>([]);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [saving, setSaving] = useState(false);

  // Lot draft
  const [productName, setProductName] = useState('');
  const [lotType, setLotType] = useState<MaterialLot['lot_type']>('tile_shade');
  const [shadeCode, setShadeCode] = useState('');
  const [batchCode, setBatchCode] = useState('');
  const [dimensions, setDimensions] = useState('');
  const [warehouseCode, setWarehouseCode] = useState('MAIN');
  const [qty, setQty] = useState('');
  const [unitCode, setUnitCode] = useState('box');

  // Breakage draft
  const [breakLotId, setBreakLotId] = useState('');
  const [breakProduct, setBreakProduct] = useState('');
  const [breakQty, setBreakQty] = useState('1');
  const [breakUnit, setBreakUnit] = useState('piece');
  const [breakReason, setBreakReason] = useState('unloading');
  const [breakLoss, setBreakLoss] = useState('0');
  const [breakNotes, setBreakNotes] = useState('');

  const headers = {
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json',
  };

  async function loadAll(): Promise<void> {
    setError('');
    const results = await Promise.allSettled([
      apiFetch('/api/v1/inventory/material-lots', { accessToken }),
      apiFetch('/api/v1/inventory/breakage-logs', { accessToken }),
    ]);
    const [lotsRes, logsRes] = results;
    if (lotsRes.status === 'fulfilled') {
      const data = (await lotsRes.value.json()) as { lots?: MaterialLot[] };
      setLots(Array.isArray(data.lots) ? data.lots : []);
    }
    if (logsRes.status === 'fulfilled') {
      const data = (await logsRes.value.json()) as { logs?: BreakageLog[] };
      setLogs(Array.isArray(data.logs) ? data.logs : []);
    }
    const failed = results.find((r) => r.status === 'rejected');
    if (failed && failed.status === 'rejected') {
      setError(errorMessage(failed.reason, 'Could not load lot records.'));
    }
  }

  useEffect(() => {
    void loadAll();
  }, [accessToken]);

  async function saveLot(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const res = await apiFetch('/api/v1/inventory/material-lots', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          productName,
          lotType,
          shadeCode,
          batchCode,
          dimensions,
          warehouseCode,
          quantityAvailable: qty,
          unitCode,
        }),
      });
      const result = (await res.json()) as { message?: string };
      if (!res.ok) throw new Error(errorMessageFromBody(result, 'Could not save lot.'));
      setMessage('Material lot saved.');
      setProductName('');
      setShadeCode('');
      setBatchCode('');
      setDimensions('');
      setQty('');
      await loadAll();
    } catch (err) {
      setError(errorMessage(err, 'Could not save lot.'));
    } finally {
      setSaving(false);
    }
  }

  async function saveBreakage(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSaving(true);
    setError('');
    setMessage('');
    try {
      const linked = lots.find((l) => l.id === breakLotId);
      const res = await apiFetch('/api/v1/inventory/breakage-logs', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          lotId: breakLotId || undefined,
          productName: linked?.product_name || breakProduct,
          quantity: breakQty,
          unitCode: linked?.unit_code || breakUnit,
          reason: breakReason,
          estimatedLossNpr: breakLoss || '0',
          warehouseCode: linked?.warehouse_code || warehouseCode,
          notes: breakNotes,
        }),
      });
      const result = (await res.json()) as { message?: string };
      if (!res.ok) throw new Error(errorMessageFromBody(result, 'Could not record breakage.'));
      setMessage('Breakage log recorded.');
      setBreakLotId('');
      setBreakProduct('');
      setBreakQty('1');
      setBreakLoss('0');
      setBreakNotes('');
      await loadAll();
    } catch (err) {
      setError(errorMessage(err, 'Could not record breakage.'));
    } finally {
      setSaving(false);
    }
  }

  const totalLoss = logs.reduce((sum, l) => sum + Number(l.estimated_loss_npr || 0), 0);

  return (
    <div className="vertical-stack">
      {error && <ErrorState title="This needs attention" description={error} onRetry={() => void loadAll()} />}
      {message && <div className="live-form-message success" role="status">{message}</div>}

      <div className="live-inventory-forms">
        <form className="panel live-form-card" onSubmit={(e) => void saveLot(e)}>
          <div className="live-form-heading">
            <span className="metric-icon metric-icon-stock"><Layers size={16} /></span>
            <div>
              <h2>Add shade, slab or sanitary lot</h2>
              <p>Keep matching tile shades, marble slab dimensions & sanitary batches separated.</p>
            </div>
          </div>
          <div className="live-form-grid">
            <label>Lot type
              <CustomSelect value={lotType} onChange={(e) => setLotType(e.target.value as MaterialLot['lot_type'])}>
                <option value="tile_shade">Tile shade / batch</option>
                <option value="marble_slab">Marble / granite slab</option>
                <option value="sanitary_batch">Sanitaryware batch</option>
              </CustomSelect>
            </label>
            <label>Product / design name
              <input value={productName} onChange={(e) => setProductName(e.target.value)} placeholder="e.g. Statuario Gloss 600x1200" required />
            </label>
            <label>Shade / tonality code
              <input value={shadeCode} onChange={(e) => setShadeCode(e.target.value)} placeholder="e.g. S-14" />
            </label>
            <label>Batch / lot code
              <input value={batchCode} onChange={(e) => setBatchCode(e.target.value)} placeholder="e.g. B2026-09" />
            </label>
            <label>Dimensions (for slabs)
              <input value={dimensions} onChange={(e) => setDimensions(e.target.value)} placeholder="e.g. 9ft x 5ft" />
            </label>
            <label>Warehouse
              <input placeholder="e.g. MAIN" value={warehouseCode} onChange={(e) => setWarehouseCode(e.target.value)} required />
            </label>
            <label>Available quantity
              <input placeholder="e.g. 5" type="number" min="0.0001" step="any" value={qty} onChange={(e) => setQty(e.target.value)} required />
            </label>
            <label>Unit
              <input value={unitCode} onChange={(e) => setUnitCode(e.target.value)} placeholder="box / slab / set" required />
            </label>
          </div>
          <button type="submit" className="primary-action" disabled={saving}>
            <Plus size={14} /> Save lot
          </button>
        </form>

        <form className="panel live-form-card" onSubmit={(e) => void saveBreakage(e)}>
          <div className="live-form-heading">
            <span className="metric-icon metric-icon-payable"><AlertTriangle size={16} /></span>
            <div>
              <h2>Record breakage / damage</h2>
              <p>Total recorded loss: <strong>{formatNpr(totalLoss)}</strong></p>
            </div>
          </div>
          <div className="live-form-grid">
            <label>Deduct from lot (optional)
              <CustomSelect value={breakLotId} onChange={(e) => setBreakLotId(e.target.value)}>
                <option value="">Standalone log</option>
                {lots.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.product_name} {l.shade_code ? `[${l.shade_code}]` : ''} ({l.quantity_available} {l.unit_code})
                  </option>
                ))}
              </CustomSelect>
            </label>
            {!breakLotId && (
              <label>Product / item name
                <input placeholder="e.g. Sofa 4 seated pink" value={breakProduct} onChange={(e) => setBreakProduct(e.target.value)} required />
              </label>
            )}
            <label>Quantity broken
              <input placeholder="e.g. 5" type="number" min="0.0001" step="any" value={breakQty} onChange={(e) => setBreakQty(e.target.value)} required />
            </label>
            {!breakLotId && (
              <label>Unit
                <input placeholder="e.g. piece" value={breakUnit} onChange={(e) => setBreakUnit(e.target.value)} required />
              </label>
            )}
            <label>Reason
              <CustomSelect value={breakReason} onChange={(e) => setBreakReason(e.target.value)}>
                <option value="unloading">Unloading</option>
                <option value="transit">Transit</option>
                <option value="cutting">Cutting / sizing</option>
                <option value="showroom">Showroom handling</option>
                <option value="installation">Site installation</option>
                <option value="other">Other</option>
              </CustomSelect>
            </label>
            <label>Estimated loss (NPR)
              <input placeholder="e.g. 65000" type="number" min="0" step="0.01" value={breakLoss} onChange={(e) => setBreakLoss(e.target.value)} />
            </label>
          </div>
          <label className="erp-full-field">Notes
            <input value={breakNotes} onChange={(e) => setBreakNotes(e.target.value)} placeholder="Driver, site, or replacement note" />
          </label>
          <button type="submit" className="primary-action" disabled={saving}>
            Log breakage
          </button>
        </form>
      </div>

      <div className="panel preview-table-panel">
        <div className="preview-table-toolbar">
          <div className="preview-table-title">
            <h2>Active shade, slab & sanitary lots</h2>
            <p>{lots.length} lot(s) tracked</p>
          </div>
        </div>
        {lots.length === 0 ? (
          <EmptyState title="No lots recorded yet" description="Add tile shades, marble slabs, or sanitaryware batches above to reserve matching stock for customer rooms." action={<button type="button" className="primary-action" onClick={() => document.querySelector<HTMLInputElement>('.live-form-card input, form input')?.focus()}>Add first lot</button>} />
        ) : (
          <div className="table-scroll">
            <table className="preview-table">
              <thead>
                <tr>
                  <th>Product</th>
                  <th>Type</th>
                  <th>Shade / Batch</th>
                  <th>Dimensions</th>
                  <th>Warehouse</th>
                  <th>Available</th>
                </tr>
              </thead>
              <tbody>
                {lots.map((l) => (
                  <tr key={l.id}>
                    <td><strong>{l.product_name}</strong></td>
                    <td>{lotTypeLabels[l.lot_type]}</td>
                    <td>{[l.shade_code, l.batch_code].filter(Boolean).join(' · ') || '—'}</td>
                    <td>{l.dimensions || '—'}</td>
                    <td>{l.warehouse_code}</td>
                    <td><span className="paid-pill">{l.quantity_available} {l.unit_code}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="panel preview-table-panel">
        <div className="preview-table-toolbar">
          <div className="preview-table-title">
            <h2>Breakage & damage history</h2>
            <p>{logs.length} event(s)</p>
          </div>
        </div>
        {logs.length === 0 ? (
          <EmptyState title="No breakage events logged" description="Breakage you record above will appear here with its estimated loss." />
        ) : (
          <div className="table-scroll">
            <table className="preview-table">
              <thead>
                <tr>
                  <th>Item</th>
                  <th>Qty</th>
                  <th>Reason</th>
                  <th>Est. Loss</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id}>
                    <td><strong>{log.product_name}</strong></td>
                    <td>{log.quantity} {log.unit_code}</td>
                    <td>{log.reason}</td>
                    <td>{formatNpr(log.estimated_loss_npr)}</td>
                    <td>{log.notes || '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
