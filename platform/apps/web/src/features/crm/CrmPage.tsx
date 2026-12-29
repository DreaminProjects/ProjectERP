import { useEffect, useMemo, useState } from 'react';
import { Building2, CalendarClock, LayoutGrid, List, Mail, MapPin, MessageCircle, Package, Phone, Plus, Search, Target, UserRound, Wallet, X } from 'lucide-react';
import { apiFetch, errorMessage } from '../../lib/api-client';
import { CustomSelect, DateTimeField } from '../../components/controls';
import { ModalSection, ModalShell } from '../../components/modal';
import { EmptyState, ErrorState, showToast } from '../../components/ui-states';
import { WhatsAppLeadPanel } from './WhatsAppLeadPanel';

export const CRM_STAGES = [
  { id: 'new', label: 'New' }, { id: 'contacted', label: 'Contacted' },
  { id: 'quote_sent', label: 'Quote Sent' }, { id: 'negotiation', label: 'Negotiation' },
  { id: 'won', label: 'Won' }, { id: 'lost', label: 'Lost' },
] as const;
const SOURCES = ['walk_in', 'phone', 'whatsapp', 'facebook', 'instagram', 'referral', 'website', 'exhibition', 'other'];
type Lead = Record<string, any>;
type Data = { leads: Lead[]; activities: Lead[]; employees: Lead[]; customers: Lead[]; kpis: any; reports: any };
const npr = (v: unknown) => `NPR ${Number(v || 0).toLocaleString('en-NP', { maximumFractionDigits: 0 })}`;
const label = (v: string) => v.replaceAll('_', ' ').replace(/\b\w/g, (c) => c.toUpperCase());
const when = (v?: string) => v ? new Intl.DateTimeFormat('en-NP', {
  month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Kathmandu',
}).format(new Date(v)) : 'Not set';
const localInput = (v?: string) => {
  if (!v) return '';
  const d = new Date(v); const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function CrmPage({ accessToken, businessName, onNavigate }: {
  accessToken: string; businessName?: string; onNavigate?: (page: string) => void;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<'kanban' | 'list'>('kanban');
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const [assignee, setAssignee] = useState('');
  const [due, setDue] = useState('');
  const [editing, setEditing] = useState<Lead | null | 'new'>(null);
  const [selected, setSelected] = useState<Lead | null>(null);
  const [duplicates, setDuplicates] = useState<Lead[] | null>(null);
  const [pendingBody, setPendingBody] = useState<Record<string, unknown> | null>(null);
  const [prefill, setPrefill] = useState<Lead | null>(null);

  async function load() {
    setError('');
    try {
      const response = await apiFetch('/api/v1/inventory/crm/overview', { accessToken });
      const body = await response.json() as Data;
      setData(body);
      setSelected((current) => current ? body.leads.find((l) => l.id === current.id) ?? null : null);
    } catch (cause) { setError(errorMessage(cause, 'CRM pipeline could not be loaded.')); }
  }
  useEffect(() => { void load(); }, [accessToken]);
  useEffect(() => { if (data && window.location.hash === '#whatsapp-lead-links') document.getElementById('whatsapp-lead-links')?.scrollIntoView({ block: 'start' }); }, [data]);

  async function request(path: string, method: string, body: unknown, message: string) {
    setBusy(true);
    try {
      const response = await apiFetch(path, { accessToken, method, body: JSON.stringify(body) });
      const result = await response.json().catch(() => ({}));
      if (result.duplicateWarning) { setDuplicates(result.duplicates); setPendingBody(body as Record<string, unknown>); return result; }
      showToast('success', message);
      await load();
      return result;
    } catch (cause) {
      showToast('error', errorMessage(cause, 'CRM record could not be saved.'));
      return null;
    } finally { setBusy(false); }
  }

  const leads = useMemo(() => {
    const term = search.trim().toLowerCase();
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' });
    return (data?.leads ?? []).filter((lead) => {
      if (term && ![lead.name, lead.company, lead.phone, lead.email, lead.product_interest]
        .some((v) => String(v ?? '').toLowerCase().includes(term))) return false;
      if (source && lead.source !== source) return false;
      if (assignee && lead.assigned_employee_id !== assignee) return false;
      if (due === 'overdue' && (!lead.next_follow_up_at || new Date(lead.next_follow_up_at) >= new Date()
        || ['won', 'lost'].includes(lead.stage))) return false;
      if (due === 'today' && (!lead.next_follow_up_at
        || new Date(lead.next_follow_up_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kathmandu' }) !== today
        || ['won', 'lost'].includes(lead.stage))) return false;
      return true;
    });
  }, [data, search, source, assignee, due]);

  async function saveLead(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = Object.fromEntries(new FormData(event.currentTarget).entries());
    const body = { ...form, probability: Number(form.probability || 0),
      nextFollowUpAt: form.nextFollowUpAt ? new Date(String(form.nextFollowUpAt)).toISOString() : '' };
    const result = editing === 'new' || prefill
      ? await request('/api/v1/inventory/crm/leads', 'POST', body, 'Lead saved.')
      : await request(`/api/v1/inventory/crm/leads/${(editing as Lead).id}`, 'PATCH', body, 'Lead updated.');
    if (result && !result.duplicateWarning) { setEditing(null); setPrefill(null); }
  }

  async function moveStage(lead: Lead, stage: string) {
    if (stage === lead.stage) return;
    if (stage === 'won') { setSelected(lead); showToast('error', 'Convert the lead to mark it Won.'); return; }
    const lostReason = stage === 'lost' ? window.prompt('Why was this lead lost?') ?? '' : '';
    if (stage === 'lost' && !lostReason.trim()) return;
    await request(`/api/v1/inventory/crm/leads/${lead.id}/stage`, 'POST', { stage, lostReason }, 'Stage updated.');
  }

  async function convert(lead: Lead, target: string) {
    const result = await request(`/api/v1/inventory/crm/leads/${lead.id}/convert`, 'POST', { target },
      target === 'sale_prefill' ? 'Lead converted. Sale is ready to create.' : 'Lead converted.');
    if (result?.salePrefill) {
      sessionStorage.setItem('crm-sale-prefill', JSON.stringify(result.salePrefill));
      onNavigate?.('sales');
    }
  }

  const kpis = data?.kpis ?? {};
  return <section className="live-inventory-page crm-page" aria-label="CRM Pipeline">
    <header className="page-title-row crm-head">
      <div><h1>CRM Pipeline</h1><p>Enquiries, follow-ups and quote conversion before the sale.</p></div>
      <div className="crm-head-actions">
        <div className="crm-view-toggle" role="group" aria-label="Pipeline view">
          <button type="button" className={view === 'kanban' ? 'active' : ''} onClick={() => setView('kanban')}><LayoutGrid size={15} /> Kanban</button>
          <button type="button" className={view === 'list' ? 'active' : ''} onClick={() => setView('list')}><List size={15} /> List</button>
        </div>
        <button type="button" className="secondary-action" onClick={() => document.getElementById('whatsapp-lead-links')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}><MessageCircle size={16} /> WhatsApp lead links</button>
        <button type="button" className="primary-action" onClick={() => setEditing('new')}><Plus size={16} /> Add lead</button>
      </div>
    </header>
    {error && <ErrorState title="CRM needs attention" description={error} onRetry={() => void load()} />}
    {!data && !error && <p role="status">Loading CRM pipeline…</p>}
    {data && <>
      <div className="crm-kpis">
        <Kpi icon={<Target size={19} />} label="Open leads" value={kpis.openLeads ?? 0} />
        <Kpi icon={<Wallet size={19} />} label="Pipeline value" value={npr(kpis.pipelineValueNpr)} />
        <Kpi icon={<CalendarClock size={19} />} label="Follow-ups today" value={kpis.followUpsToday ?? 0} />
        <Kpi icon={<CalendarClock size={19} />} label="Overdue" value={kpis.overdue ?? 0} danger={Number(kpis.overdue) > 0} />
        <Kpi icon={<Target size={19} />} label="Won this month" value={kpis.wonThisMonth ?? 0} />
        <Kpi icon={<Package size={19} />} label="Conversion" value={`${kpis.conversionRate ?? 0}%`} />
      </div>
      <div className="panel crm-filters">
        <label className="crm-search"><Search size={15} /><input value={search} onChange={(e) => setSearch(e.target.value)}
          placeholder="Search name, phone, product…" aria-label="Search leads" /></label>
        <CustomSelect value={source} onChange={(e) => setSource(e.target.value)} aria-label="Filter by source">
          <option value="">All sources</option>{SOURCES.map((s) => <option key={s} value={s}>{label(s)}</option>)}
        </CustomSelect>
        <CustomSelect value={assignee} onChange={(e) => setAssignee(e.target.value)} aria-label="Filter by assignee">
          <option value="">All assignees</option>
          {data.employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </CustomSelect>
        <CustomSelect value={due} onChange={(e) => setDue(e.target.value)} aria-label="Filter by follow-up">
          <option value="">All follow-ups</option><option value="today">Due today</option><option value="overdue">Overdue</option>
        </CustomSelect>
      </div>
      {view === 'kanban' ? <div className="crm-board">
        {CRM_STAGES.map((stage) => {
          const rows = leads.filter((l) => l.stage === stage.id);
          return <div key={stage.id} className="crm-column"
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              const lead = leads.find((l) => l.id === e.dataTransfer.getData('text/plain'));
              if (lead) void moveStage(lead, stage.id);
            }}>
            <header><strong>{stage.label}</strong><span>{rows.length} · {npr(rows.reduce((s, l) => s + Number(l.expected_amount_npr || 0), 0))}</span></header>
            {rows.map((lead) => <LeadCard key={lead.id} lead={lead} busy={busy}
              onOpen={() => setSelected(lead)} onStage={(s) => void moveStage(lead, s)} />)}
            {!rows.length && <p className="crm-empty">No leads</p>}
          </div>;
        })}
      </div> : <div className="panel crm-list">
        {leads.length ? <table><thead><tr><th>Lead</th><th>Interest</th><th>Stage</th><th>Expected</th><th>Follow-up</th><th>Assignee</th></tr></thead>
          <tbody>{leads.map((lead) => <tr key={lead.id} onClick={() => setSelected(lead)}>
            <td><strong>{lead.name}</strong><small>{lead.company || lead.phone || lead.email}</small></td>
            <td>{lead.product_interest || '—'}</td><td>{label(lead.stage)}</td>
            <td>{npr(lead.expected_amount_npr)}</td><td>{when(lead.next_follow_up_at)}</td>
            <td>{lead.assigned_employee_name || 'Unassigned'}</td></tr>)}</tbody></table>
          : <EmptyState title="No leads match" description="Add a lead or clear the filters." />}
      </div>}
      <WhatsAppLeadPanel accessToken={accessToken} businessName={businessName} onAddLead={(p) => { setPrefill(p); setEditing(p); }} />
      <div className="crm-reports">
        <Report title="By source" rows={data.reports?.bySource ?? []} />
        <Report title="By stage" rows={data.reports?.byStage ?? []} />
        <Report title="By assignee" rows={data.reports?.byAssignee ?? []} />
      </div>
    </>}
    {editing && <LeadModal lead={editing === 'new' ? null : editing} employees={data?.employees ?? []}
      busy={busy} onClose={() => setEditing(null)} onSubmit={saveLead} />}
    {duplicates && <ModalShell title="Possible duplicate" size="sm" busy={busy}
      subtitle="Same phone or email already exists." onClose={() => { setDuplicates(null); setPendingBody(null); }}
      footer={<>
        <button type="button" className="secondary-action" onClick={() => { setDuplicates(null); setPendingBody(null); }}>Cancel</button>
        <button type="button" className="primary-action" disabled={busy} onClick={async () => {
          const result = await request('/api/v1/inventory/crm/leads', 'POST', { ...pendingBody, force: true }, 'Lead saved.');
          if (result) { setDuplicates(null); setPendingBody(null); setEditing(null); }
        }}>Save anyway</button>
      </>}>
      <ul>{duplicates.map((d) => <li key={`${d.kind}-${d.id}`}>{label(d.kind)}: {d.name} · {d.phone || d.email}</li>)}</ul>
    </ModalShell>}
    {selected && <LeadDrawer lead={selected} activities={(data?.activities ?? []).filter((a) => a.lead_id === selected.id)}
      busy={busy} onClose={() => setSelected(null)} onEdit={() => setEditing(selected)}
      onConvert={(target) => void convert(selected, target)}
      onActivity={async (body) => { await request(`/api/v1/inventory/crm/leads/${selected.id}/activities`, 'POST', body, 'Activity saved.'); }}
      onComplete={async (id) => { await request(`/api/v1/inventory/crm/activities/${id}`, 'PATCH', { done: true }, 'Activity completed.'); }} />}
  </section>;
}

function Kpi({ icon, label: text, value, danger }: { icon?: React.ReactNode; label: string; value: unknown; danger?: boolean }) {
  return <article className={`panel crm-kpi${danger ? ' danger' : ''}`}><span className="crm-kpi-icon">{icon}</span><span>{text}</span><strong>{String(value)}</strong></article>;
}
function Report({ title, rows }: { title: string; rows: Lead[] }) {
  return <article className="panel crm-report"><h2>{title}</h2>
    {rows.length ? rows.map((r) => <div key={r.name}><span>{label(String(r.name))}</span>
      <strong>{r.count} · {npr(r.valueNpr)}</strong></div>) : <p>No data yet.</p>}</article>;
}
function LeadCard({ lead, busy, onOpen, onStage }: {
  lead: Lead; busy: boolean; onOpen: () => void; onStage: (stage: string) => void;
}) {
  const overdue = lead.next_follow_up_at && new Date(lead.next_follow_up_at) < new Date()
    && !['won', 'lost'].includes(lead.stage);
  return <article className="crm-card" draggable onDragStart={(e) => e.dataTransfer.setData('text/plain', lead.id)}>
    <button type="button" className="crm-card-main" onClick={onOpen}>
      <strong>{lead.name}</strong>
      <span>{lead.company || lead.product_interest || label(lead.source)}</span>
      <span className="crm-card-value">{npr(lead.expected_amount_npr)} · {lead.probability}%</span>
      <span className={overdue ? 'crm-overdue' : ''}><CalendarClock size={13} /> {when(lead.next_follow_up_at)}</span>
      <small>{lead.assigned_employee_name || 'Unassigned'} · {label(lead.source)}</small>
    </button>
    <div className="crm-card-actions">
      {lead.phone && <a href={`tel:${lead.phone}`} aria-label={`Call ${lead.name}`}><Phone size={15} /></a>}
      {lead.phone && <a target="_blank" rel="noreferrer" aria-label={`WhatsApp ${lead.name}`}
        href={`https://wa.me/${String(lead.phone).replace(/\D/g, '').replace(/^0/, '977')}?text=${encodeURIComponent(`Namaste ${lead.name}, regarding ${lead.product_interest || 'your enquiry'}`)}`}>
        <MessageCircle size={15} /></a>}
      <CustomSelect value={lead.stage} disabled={busy} aria-label={`Stage for ${lead.name}`}
        onChange={(e) => onStage(e.target.value)}>
        {CRM_STAGES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </CustomSelect>
    </div>
  </article>;
}

function LeadModal({ lead, employees, busy, onClose, onSubmit }: {
  lead: Lead | null; employees: Lead[]; busy: boolean; onClose: () => void;
  onSubmit: (event: React.FormEvent<HTMLFormElement>) => Promise<void>;
}) {
  const [stage, setStage] = useState(lead?.stage === 'won' ? 'negotiation' : lead?.stage ?? 'new');
  const [probability, setProbability] = useState(Number(lead?.probability ?? 20));
  const req = <span className="modal-required" aria-hidden> *</span>;
  return <ModalShell title={lead ? 'Edit lead' : 'Add lead'} size="lg" busy={busy} onClose={onClose} onSubmit={onSubmit}
    icon={<Target size={19} />}
    subtitle="Enquiry details, expected value and next follow-up."
    footer={<>
      <button type="button" className="secondary-action" disabled={busy} onClick={onClose}>Cancel</button>
      <button className="primary-action" disabled={busy}>{busy ? 'Saving…' : lead ? 'Save changes' : 'Save lead'}</button>
    </>}>
    <ModalSection title="Contact">
      <label><span>Name{req}</span><span className="modal-input-icon"><UserRound size={16} />
        <input name="name" required maxLength={160} defaultValue={lead?.name ?? ''} placeholder="e.g. Ram Sharma" /></span></label>
      <label>Company<span className="modal-input-icon"><Building2 size={16} />
        <input name="company" maxLength={160} defaultValue={lead?.company ?? ''} placeholder="e.g. Hotel Everest" /></span></label>
      <label>Phone<span className="modal-input-icon"><Phone size={16} />
        <input name="phone" inputMode="tel" maxLength={40} defaultValue={lead?.phone ?? ''} placeholder="e.g. 9812345678" /></span>
        <small className="modal-hint">For call and WhatsApp follow-up.</small></label>
      <label>Email<span className="modal-input-icon"><Mail size={16} />
        <input name="email" type="email" maxLength={254} defaultValue={lead?.email ?? ''} placeholder="e.g. ram@example.com" /></span></label>
      <label>Address<span className="modal-input-icon"><MapPin size={16} />
        <input name="address" maxLength={300} defaultValue={lead?.address ?? ''} placeholder="e.g. Kawasoti-3" /></span></label>
      <label>Source<CustomSelect name="source" aria-label="Lead source" defaultValue={lead?.source ?? 'walk_in'}>
        {SOURCES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</CustomSelect>
        <small className="modal-hint">Where this enquiry came from.</small></label>
    </ModalSection>
    <ModalSection title="Opportunity">
      <label>Product interest<span className="modal-input-icon"><Package size={16} />
        <input name="productInterest" maxLength={200} defaultValue={lead?.product_interest ?? ''} placeholder="e.g. Sofa 4 head" /></span></label>
      <label>Expected amount (NPR)<span className="modal-input-icon"><Wallet size={16} />
        <input name="expectedAmountNpr" inputMode="decimal" defaultValue={lead?.expected_amount_npr ?? ''} placeholder="e.g. 65000" /></span></label>
      <div className="modal-field">Probability
        <span className="modal-probability">
          <input type="range" min="0" max="100" step="5" value={probability} aria-label="Probability percent"
            onChange={(event) => setProbability(Number(event.target.value))} />
          <input name="probability" type="number" min="0" max="100" value={probability} aria-label="Probability value"
            onChange={(event) => setProbability(Math.max(0, Math.min(100, Number(event.target.value || 0))))} />
        </span>
        <small className="modal-hint">Chance this lead becomes a sale.</small></div>
      <label>Stage<CustomSelect name="stage" aria-label="Lead stage" value={stage}
        onChange={(event) => setStage(event.target.value)}>
        {CRM_STAGES.filter((s) => s.id !== 'won').map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
      </CustomSelect><small className="modal-hint">Won is set by converting the lead.</small></label>
      {stage === 'lost' && <label className="modal-wide"><span>Lost reason{req}</span>
        <input name="lostReason" required maxLength={300} defaultValue={lead?.lost_reason ?? ''}
          placeholder="e.g. Bought from another shop" /></label>}
    </ModalSection>
    <ModalSection title="Follow-up">
      <label>Assigned employee<CustomSelect name="assignedEmployeeId" aria-label="Assigned employee"
        defaultValue={lead?.assigned_employee_id ?? ''}>
        <option value="">Unassigned</option>{employees.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
      </CustomSelect></label>
      <div className="modal-field">Next follow-up
        <DateTimeField name="nextFollowUpAt" aria-label="Next follow-up" defaultValue={localInput(lead?.next_follow_up_at)} />
        <small className="modal-hint">Date and time to call or message.</small></div>
      <label className="modal-wide">Notes<textarea name="notes" maxLength={1000} defaultValue={lead?.notes ?? ''}
        placeholder="e.g. Asked for delivery before Dashain" /></label>
    </ModalSection>
  </ModalShell>;
}

function LeadDrawer({ lead, activities, busy, onClose, onEdit, onConvert, onActivity, onComplete }: {
  lead: Lead; activities: Lead[]; busy: boolean; onClose: () => void; onEdit: () => void;
  onConvert: (target: string) => void; onActivity: (body: unknown) => Promise<void>;
  onComplete: (id: string) => Promise<void>;
}) {
  return <div className="crm-drawer-backdrop"><aside className="crm-drawer" aria-label={`Lead ${lead.name}`}>
    <header><div><h2>{lead.name}</h2><p>{lead.company || lead.product_interest || label(lead.source)}</p></div>
      <button type="button" onClick={onClose} aria-label="Close lead"><X size={18} /></button></header>
    <div className="crm-detail-grid">
      <span>Stage<strong>{label(lead.stage)}</strong></span>
      <span>Expected<strong>{npr(lead.expected_amount_npr)} · {lead.probability}%</strong></span>
      <span>Phone<strong>{lead.phone || '—'}</strong></span>
      <span>Follow-up<strong>{when(lead.next_follow_up_at)}</strong></span>
      <span>Assignee<strong>{lead.assigned_employee_name || 'Unassigned'}</strong></span>
      <span>Source<strong>{label(lead.source)}</strong></span>
    </div>
    {lead.notes && <p className="crm-notes">{lead.notes}</p>}
    <div className="crm-actions">
      {lead.phone && <a className="secondary-action" href={`tel:${lead.phone}`}><Phone size={15} /> Call</a>}
      {lead.phone && <a className="secondary-action" target="_blank" rel="noreferrer"
        href={`https://wa.me/${String(lead.phone).replace(/\D/g, '').replace(/^0/, '977')}`}>
        <MessageCircle size={15} /> WhatsApp</a>}
      {lead.stage !== 'won' && <button type="button" className="secondary-action" onClick={onEdit}>Edit</button>}
    </div>
    {lead.stage !== 'won' && lead.stage !== 'lost' && <div className="panel crm-convert">
      <h3>Convert</h3><p>Links one customer. CRM conversion posts no stock or money.</p>
      <div className="crm-actions">
        <button type="button" disabled={busy} onClick={() => onConvert('customer')}>Customer</button>
        <button type="button" disabled={busy} onClick={() => onConvert('quote')}>Quote draft</button>
        <button type="button" disabled={busy} onClick={() => onConvert('custom_order')}>Custom order</button>
        <button type="button" className="primary-action" disabled={busy} onClick={() => onConvert('sale_prefill')}>Create sale</button>
      </div></div>}
    {lead.stage === 'won' && <p className="crm-won">Won · Customer: {lead.customer_name || 'linked'}</p>}
    <form className="panel crm-activity-form" onSubmit={async (event) => {
      event.preventDefault();
      const form = Object.fromEntries(new FormData(event.currentTarget).entries());
      await onActivity({ ...form, dueAt: form.dueAt ? new Date(String(form.dueAt)).toISOString() : '' });
      event.currentTarget.reset();
    }}>
      <h3>Add activity / follow-up</h3>
      <div className="crm-form-grid">
        <label>Type<CustomSelect name="activityType" defaultValue="follow_up">
          {['call', 'whatsapp', 'email', 'meeting', 'note', 'quote', 'follow_up'].map((t) =>
            <option key={t} value={t}>{label(t)}</option>)}
        </CustomSelect></label>
        <label>Title<input name="title" required placeholder="e.g. Call about sofa price" /></label>
        <div className="modal-field">Due<DateTimeField name="dueAt" aria-label="Activity due" /></div>
        <label>Details<input name="details" placeholder="e.g. Asked for discount" /></label>
      </div>
      <button className="primary-action" disabled={busy}>Save activity</button>
    </form>
    <h3>Timeline</h3>
    <div className="crm-timeline">
      {activities.length ? activities.map((activity) => <article key={activity.id}>
        <div><strong>{activity.title}</strong><small>{label(activity.activity_type)} · {when(activity.created_at)}
          {activity.due_at ? ` · Due ${when(activity.due_at)}` : ''}</small>
          {activity.details && <p>{activity.details}</p>}</div>
        {!activity.done_at && activity.due_at && <button type="button" disabled={busy}
          onClick={() => void onComplete(activity.id)}>Done</button>}
        {activity.done_at && <span className="crm-done">Done</span>}
      </article>) : <p>No activity yet.</p>}
    </div>
  </aside></div>;
}
