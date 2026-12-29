import { useEffect, useState } from 'react';
import { Plus, Wrench } from 'lucide-react';
import { CustomSelect, DateField } from '../../components/controls';
import { apiRequest, errorMessage } from '../../lib/api-client';
import { EmptyState, showToast } from '../../components/ui-states';

/* Equipment asset register: machines/tools, separate from inventory stock.
   Simple straight-line depreciation: cost / useful life per year. */
export interface Equipment {
  id: string;
  name: string;
  quantity: number;
  location: string;
  purchase_date: string | null;
  purchase_cost_npr: string;
  condition: string;
  maintenance_note: string;
  useful_life_years: number;
}

export function annualDepreciation(costNpr: string, usefulLifeYears: number): number {
  const cost = Number(costNpr);
  if (!Number.isFinite(cost) || usefulLifeYears < 1) return 0;
  return cost / usefulLifeYears;
}

export function bookValue(equipment: Equipment, today = new Date()): number {
  const cost = Number(equipment.purchase_cost_npr);
  if (!Number.isFinite(cost)) return 0;
  if (!equipment.purchase_date) return cost;
  const years = Math.max(0, (today.getTime() - new Date(equipment.purchase_date).getTime()) / (365.25 * 24 * 3600 * 1000));
  return Math.max(0, cost - annualDepreciation(equipment.purchase_cost_npr, equipment.useful_life_years) * years);
}

const conditions = [
  { value: 'new', label: 'New' },
  { value: 'good', label: 'Good' },
  { value: 'needs_repair', label: 'Needs repair' },
  { value: 'broken', label: 'Broken' },
];

export function EquipmentSection({ accessToken }: { accessToken: string }) {
  const [equipment, setEquipment] = useState<Equipment[]>([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({
    name: '', quantity: '1', location: '', purchaseDate: '', purchaseCostNpr: '',
    condition: 'good', maintenanceNote: '', usefulLifeYears: '10',
  });

  async function load() {
    try {
      const response = await apiRequest('/api/v1/inventory/equipment', accessToken);
      const body = await response.json() as { equipment?: Equipment[] };
      if (response.ok && Array.isArray(body.equipment)) setEquipment(body.equipment);
    } catch { /* register is supplementary; keep page usable */ }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); }, [accessToken]);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await apiRequest('/api/v1/inventory/equipment', accessToken, {
        method: 'POST',
        body: JSON.stringify({
          name: form.name, quantity: Number(form.quantity), location: form.location,
          purchaseDate: form.purchaseDate || null, purchaseCostNpr: form.purchaseCostNpr || '0',
          condition: form.condition, maintenanceNote: form.maintenanceNote,
          usefulLifeYears: Number(form.usefulLifeYears),
        }),
      });
      const body = await response.json() as { message?: string };
      if (!response.ok) throw new Error(body.message || 'Equipment could not be saved.');
      showToast('success', `Equipment ${form.name} saved.`);
      setFormOpen(false);
      setForm({ name: '', quantity: '1', location: '', purchaseDate: '', purchaseCostNpr: '', condition: 'good', maintenanceNote: '', usefulLifeYears: '10' });
      await load();
    } catch (error) {
      showToast('error', errorMessage(error, 'Equipment could not be saved.'));
    } finally { setSaving(false); }
  }

  const format = (value: number) => `NPR ${value.toLocaleString('en-NP', { maximumFractionDigits: 0 })}`;

  return (
    <section className="preview-table-panel panel" aria-label="Equipment register">
      <div className="preview-table-toolbar">
        <div className="preview-table-title">
          <h2>Equipment register</h2>
          <p>Machines &amp; tools — not stock, never sold.</p>
        </div>
        <button type="button" className="primary-action" onClick={() => setFormOpen((open) => !open)}>
          <Plus size={14} /> Add equipment
        </button>
      </div>
      {formOpen && (
        <form className="live-form-grid" onSubmit={(event) => void save(event)}>
          <label>Equipment name<input required maxLength={160} placeholder="e.g. Panel saw machine" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label>Quantity<input required inputMode="numeric" placeholder="e.g. 1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} /></label>
          <label>Location<input maxLength={160} placeholder="e.g. Workshop" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} /></label>
          <label>Purchase date<DateField value={form.purchaseDate} onChange={(e) => setForm({ ...form, purchaseDate: e.target.value })} /></label>
          <label>Purchase cost (NPR)<input inputMode="decimal" placeholder="e.g. 150000" value={form.purchaseCostNpr} onChange={(e) => setForm({ ...form, purchaseCostNpr: e.target.value })} /></label>
          <label>Condition<CustomSelect aria-label="Condition" value={form.condition} onChange={(e) => setForm({ ...form, condition: e.target.value })}>{conditions.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}</CustomSelect></label>
          <label>Useful life (years)<input inputMode="numeric" placeholder="e.g. 10" value={form.usefulLifeYears} onChange={(e) => setForm({ ...form, usefulLifeYears: e.target.value })} /><small className="field-hint">For depreciation.</small></label>
          <label>Maintenance note<input maxLength={500} placeholder="e.g. Blade changed Jestha" value={form.maintenanceNote} onChange={(e) => setForm({ ...form, maintenanceNote: e.target.value })} /></label>
          <button className="primary-action" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save equipment'}</button>
        </form>
      )}
      <div className="preview-table-scroll">
        <table className="preview-table">
          <thead><tr><th scope="col">Equipment</th><th scope="col">Qty</th><th scope="col">Location</th><th scope="col">Condition</th><th scope="col">Cost</th><th scope="col">Depreciation / yr</th><th scope="col">Book value</th><th scope="col">Maintenance</th></tr></thead>
          <tbody>
            {equipment.map((item) => (
              <tr key={item.id}>
                <td><strong className="record-primary"><Wrench size={13} /> {item.name}</strong>{item.purchase_date && <small>{item.purchase_date}</small>}</td>
                <td>{item.quantity}</td>
                <td>{item.location || '—'}</td>
                <td>{conditions.find((c) => c.value === item.condition)?.label ?? item.condition}</td>
                <td>{format(Number(item.purchase_cost_npr))}</td>
                <td>{format(annualDepreciation(item.purchase_cost_npr, item.useful_life_years))}</td>
                <td>{format(bookValue(item))}</td>
                <td>{item.maintenance_note || '—'}</td>
              </tr>
            ))}
            {!loading && equipment.length === 0 && (
              <tr><td colSpan={8}><EmptyState title="No equipment yet" description="Add machines and tools here — separate from stock." action={<button type="button" className="primary-action" onClick={() => setFormOpen(true)}>Add equipment</button>} /></td></tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
