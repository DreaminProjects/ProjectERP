import { useState } from 'react';
import { Banknote, Calculator, CircleHelp, Factory, FileText, Hammer, KanbanSquare, Layers } from 'lucide-react';
import type { BusinessType } from './dashboard-data';
import { InventoryPage } from './InventoryPage';
import { FinancePage } from './FinancePage';
import { WorkshopPage } from './WorkshopPage';
import { ProductionPage } from './ProductionPage';
import { RepairsAdjustmentsPage } from './RepairsAdjustmentsPage';
import { FurnitureKanbanBoard } from './FurnitureKanbanBoard';
import { TilesLotBreakagePanel } from './TilesLotBreakagePanel';
import { HardwareChequeRegister } from './HardwareChequeRegister';
import { AccountingSuitePanel } from './AccountingSuitePanel';
import { CustomSelect } from './controls';

export type PreviewPageId =
  | 'sales'
  | 'inventory'
  | 'workflow'
  | 'adjustments'
  | 'customers'
  | 'suppliers'
  | 'purchases'
  | 'employees'
  | 'payroll'
  | 'accounting'
  | 'scanner'
  | 'copilot'
  | 'reports'
  | 'compliance'
  | 'settings';

const pageTitles: Record<PreviewPageId, Record<BusinessType, string>> = {
  sales: { furniture: 'Sales & invoices', tiles_marble: 'Sales & invoices', hardware: 'Sales & invoices' },
  inventory: { furniture: 'Inventory & materials', tiles_marble: 'Inventory, slabs & sanitary', hardware: 'Inventory & stock' },
  workflow: { furniture: 'Custom orders & workshop', tiles_marble: 'Area, quotes & sanitary', hardware: 'Units & warehouse flow' },
  adjustments: { furniture: 'Returns & adjustments', tiles_marble: 'Breakage, returns & warranty', hardware: 'Returns & stock adjustments' },
  customers: { furniture: 'Customers & credit', tiles_marble: 'Customers & credit', hardware: 'Customers & contractor credit' },
  suppliers: { furniture: 'Suppliers & balances', tiles_marble: 'Suppliers & balances', hardware: 'Suppliers & balances' },
  purchases: { furniture: 'Purchases & suppliers', tiles_marble: 'Purchases & suppliers', hardware: 'Purchases & suppliers' },
  employees: { furniture: 'Employees & attendance', tiles_marble: 'Employees & attendance', hardware: 'Employees & attendance' },
  payroll: { furniture: 'Payments due', tiles_marble: 'Payments due', hardware: 'Payments due' },
  accounting: { furniture: 'Accounting & cashbook', tiles_marble: 'Accounting & cashbook', hardware: 'Accounting & cashbook' },
  scanner: { furniture: 'Supplier bill scanner', tiles_marble: 'Supplier bill scanner', hardware: 'Supplier bill scanner' },
  copilot: { furniture: 'Business insights', tiles_marble: 'Business insights', hardware: 'Business insights' },
  reports: { furniture: 'Reports & insights', tiles_marble: 'Reports & insights', hardware: 'Reports & insights' },
  compliance: { furniture: 'IRD & sync center', tiles_marble: 'IRD & sync center', hardware: 'IRD & sync center' },
  settings: { furniture: 'Workspace settings', tiles_marble: 'Workspace settings', hardware: 'Workspace settings' },
};

export function getPageTitle(page: PreviewPageId, businessType: BusinessType): string {
  return pageTitles[page][businessType];
}

export type WorkspaceInfo = {
  tenantName?: string; displayName: string; email: string; role: string;
  subscriptionStatus: string; maxUsers: number; activeUserCount: number;
};

export function PagePreview({
  page,
  businessType,
  accessToken,
  workspace,
}: {
  page: PreviewPageId;
  businessType: BusinessType;
  accessToken: string;
  workspace?: WorkspaceInfo;
}) {
  const title = getPageTitle(page, businessType);
  if (page === 'inventory') {
    return <InventoryPage accessToken={accessToken} businessType={businessType} title={title} />;
  }
  if (page === 'workflow' && businessType === 'tiles_marble') {
    return <TilesWorkflowView accessToken={accessToken} title={title} />;
  }
  if (page === 'workflow') {
    return <IndustryWorkflowView accessToken={accessToken} businessType={businessType} title={title} />;
  }
  if (page === 'adjustments') {
    return <RepairsAdjustmentsPage accessToken={accessToken} title={title} />;
  }
  if (page === 'accounting') {
    return <AccountingWorkspaceView accessToken={accessToken} />;
  }
  if (page === 'reports') {
    return <FinancePage accessToken={accessToken} page={page} />;
  }
  if (page === 'settings') {
    return <WorkspaceSettings businessType={businessType} workspace={workspace} />;
  }
  if (page === 'compliance') {
    return <IrdSyncCenter />;
  }
  return (
    <section className="preview-page" aria-label={`${title} availability`}>
      <header className="page-title-row">
        <div><div className="eyebrow"><span className="eyebrow-line" /> WORKSPACE MODULE</div><h1>{title}</h1></div>
      </header>
      <section className="preview-table-panel panel">
        <div className="preview-table-title">
          <h2>This module is not active yet</h2>
          <p>No sample or mock business records are shown. Saved workspace records will appear here when the workflow is implemented.</p>
        </div>
      </section>
    </section>
  );
}

function AccountingWorkspaceView({ accessToken }: { accessToken: string }) {
  const [tab, setTab] = useState<'cashbook' | 'coa' | 'journals' | 'trial_balance' | 'vat_books'>('cashbook');
  return (
    <div className="preview-page">
      <div className="erp-tab-bar" role="tablist" aria-label="Accounting modules">
        <button role="tab" type="button" aria-selected={tab === 'cashbook'} className={`erp-tab ${tab === 'cashbook' ? 'active' : ''}`} onClick={() => setTab('cashbook')}>
          Cashbook
        </button>
        <button role="tab" type="button" aria-selected={tab === 'coa'} className={`erp-tab ${tab === 'coa' ? 'active' : ''}`} onClick={() => setTab('coa')}>
          Chart of accounts
        </button>
        <button role="tab" type="button" aria-selected={tab === 'journals'} className={`erp-tab ${tab === 'journals' ? 'active' : ''}`} onClick={() => setTab('journals')}>
          Journal entries
        </button>
        <button role="tab" type="button" aria-selected={tab === 'trial_balance'} className={`erp-tab ${tab === 'trial_balance' ? 'active' : ''}`} onClick={() => setTab('trial_balance')}>
          Trial balance & P&L
        </button>
        <button role="tab" type="button" aria-selected={tab === 'vat_books'} className={`erp-tab ${tab === 'vat_books' ? 'active' : ''}`} onClick={() => setTab('vat_books')}>
          VAT books (draft)
        </button>
      </div>
      {tab === 'cashbook'
        ? <FinancePage accessToken={accessToken} page="accounting" />
        : <AccountingSuitePanel accessToken={accessToken} section={tab} />}
    </div>
  );
}

function IndustryWorkflowView({
  accessToken,
  businessType,
  title,
}: {
  accessToken: string;
  businessType: BusinessType;
  title: string;
}) {
  const [tab, setTab] = useState<'workshop' | 'manufacturing' | 'kanban' | 'cheques'>('workshop');
  return (
    <div className="preview-page">
      <div className="inline-button-group" aria-label="Industry workflow sections">
        <button type="button" className={tab === 'workshop' ? 'primary-action' : 'secondary-action'} onClick={() => setTab('workshop')}>
          <Hammer size={14} /> Custom orders
        </button>
        {businessType === 'furniture' && (
          <button type="button" className={tab === 'kanban' ? 'primary-action' : 'secondary-action'} onClick={() => setTab('kanban')}>
            <KanbanSquare size={14} /> Production Kanban
          </button>
        )}
        {businessType === 'hardware' && (
          <button type="button" className={tab === 'cheques' ? 'primary-action' : 'secondary-action'} onClick={() => setTab('cheques')}>
            <Banknote size={14} /> PDC cheque register
          </button>
        )}
        <button type="button" className={tab === 'manufacturing' ? 'primary-action' : 'secondary-action'} onClick={() => setTab('manufacturing')}>
          <Factory size={14} /> Manufacturing
        </button>
      </div>
      {tab === 'workshop' && <WorkshopPage accessToken={accessToken} title={title} />}
      {tab === 'kanban' && <FurnitureKanbanBoard accessToken={accessToken} />}
      {tab === 'cheques' && <HardwareChequeRegister accessToken={accessToken} />}
      {tab === 'manufacturing' && <ProductionPage accessToken={accessToken} />}
    </div>
  );
}

function TilesWorkflowView({ accessToken, title }: { accessToken: string; title: string }) {
  const [tab, setTab] = useState<'calculator' | 'lots' | 'custom_orders' | 'manufacturing'>('calculator');
  return (
    <div className="preview-page">
      <div className="inline-button-group">
        <button type="button" className={tab === 'calculator' ? 'primary-action' : 'secondary-action'} onClick={() => setTab('calculator')}>
          <Calculator size={14} /> Area & quote calculator
        </button>
        <button type="button" className={tab === 'lots' ? 'primary-action' : 'secondary-action'} onClick={() => setTab('lots')}>
          <Layers size={14} /> Shade lots & breakage
        </button>
        <button type="button" className={tab === 'custom_orders' ? 'primary-action' : 'secondary-action'} onClick={() => setTab('custom_orders')}>
          <Hammer size={14} /> Custom cut & fabrication orders
        </button>
        <button type="button" className={tab === 'manufacturing' ? 'primary-action' : 'secondary-action'} onClick={() => setTab('manufacturing')}>
          <Factory size={14} /> Manufacturing
        </button>
      </div>
      {tab === 'calculator' && <TileCalculator title={title} />}
      {tab === 'lots' && <TilesLotBreakagePanel accessToken={accessToken} />}
      {tab === 'custom_orders' && <WorkshopPage accessToken={accessToken} title="Custom cut & fabrication orders" />}
      {tab === 'manufacturing' && <ProductionPage accessToken={accessToken} />}
    </div>
  );
}

function TileCalculator({ title }: { title: string }) {
  const [length, setLength] = useState('');
  const [width, setWidth] = useState('');
  const [wastage, setWastage] = useState('');
  const [coverage, setCoverage] = useState('');
  const safeLength = Number(length) > 0 ? Number(length) : 0;
  const safeWidth = Number(width) > 0 ? Number(width) : 0;
  const safeWastage = Number(wastage) >= 0 ? Number(wastage) : 0;
  const safeCoverage = Number(coverage) > 0 ? Number(coverage) : 1;
  const ready = safeLength > 0 && safeWidth > 0 && wastage !== '' && safeCoverage > 0;
  const area = safeLength * safeWidth;
  const adjustedArea = area * (1 + safeWastage / 100);
  const boxes = Math.ceil(adjustedArea / safeCoverage);

  return (
    <section className="preview-page" aria-label={`${title} calculator`}>
      <header className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> TILE & MARBLE TOOLS</div><h1>{title}</h1><p>Enter measurements to calculate a material estimate.</p></div></header>
      <div className="calculator-layout">
        <section className="calculator-card panel">
          <div className="calculator-card-title"><span className="metric-icon metric-icon-stock"><Calculator size={18} /></span><div><h2>Room & tile details</h2><p>No values are prefilled.</p></div></div>
          <div className="calculator-fields">
            <label>Room length (ft)<input placeholder="e.g. 12" type="number" min="0.1" step="0.1" value={length} onChange={(event) => setLength(event.target.value)} /></label>
            <label>Room width (ft)<input placeholder="e.g. 10" type="number" min="0.1" step="0.1" value={width} onChange={(event) => setWidth(event.target.value)} /></label>
            <label>Cutting wastage<CustomSelect value={wastage} onChange={(event) => setWastage(event.target.value)}><option value="">Select</option><option value="5">5%</option><option value="10">10%</option><option value="15">15%</option></CustomSelect></label>
            <label>Area per box (sq. ft.)<input placeholder="e.g. 16" type="number" min="0.1" step="0.1" value={coverage} onChange={(event) => setCoverage(event.target.value)} /></label>
          </div>
          <div className="calculator-note"><CircleHelp size={15} /> Calculation only; no quote, price, or inventory record is saved.</div>
        </section>
        <section className="quote-preview panel">
          <div className="quote-heading"><div><span className="eyebrow">CALCULATION</span><h2>Room coverage</h2></div><FileText size={19} /></div>
          <div className="quote-line"><span>Room area</span><strong>{ready ? `${area.toLocaleString('en-NP', { maximumFractionDigits: 2 })} sq. ft.` : '—'}</strong></div>
          <div className="quote-line"><span>With wastage</span><strong>{ready ? `${adjustedArea.toLocaleString('en-NP', { maximumFractionDigits: 2 })} sq. ft.` : '—'}</strong></div>
          <div className="quote-total"><span>Whole boxes</span><strong>{ready ? boxes.toLocaleString('en-NP') : '—'}</strong></div>
          <p>Confirm coverage and wastage against the actual product and project before ordering.</p>
        </section>
      </div>
    </section>
  );
}

function WorkspaceSettings({ businessType, workspace }: { businessType: BusinessType; workspace?: WorkspaceInfo }) {
  const [defaultHours, setDefaultHours] = useState(() => {
    try { return localStorage.getItem('projecterp.defaultFullTimeHours') || '8'; } catch { return '8'; }
  });
  const [saved, setSaved] = useState(false);
  const saveHours = () => {
    try { localStorage.setItem('projecterp.defaultFullTimeHours', defaultHours); } catch { /* storage blocked */ }
    setSaved(true);
  };
  return (
    <section className="preview-page" aria-label="Workspace settings">
      <header className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> WORKSPACE</div>
        <h1>Workspace settings</h1><p>Read-only business profile and plan. Only the attendance preference below can be changed, and it is saved on this device.</p></div><span className="live-record-pill">READ-ONLY PROFILE</span></header>
      <div className="payments-due-cards">
        <div className="reports-stat"><small>Business</small><strong>{workspace?.tenantName || 'Your workspace'}</strong>
          <p>{businessType.replace('_', ' ')} workspace</p></div>
        <div className="reports-stat"><small>Signed in as</small><strong>{workspace?.displayName || '—'}</strong>
          <p>{workspace?.email || ''} · {workspace?.role || ''}</p></div>
        <div className="reports-stat"><small>Subscription</small><strong>{workspace?.subscriptionStatus || '—'}</strong>
          <p>{workspace ? `${workspace.activeUserCount} of ${workspace.maxUsers} users` : ''}</p></div>
      </div>
      <section className="live-form-card panel"><h2>Attendance preference</h2>
        <div className="live-form-grid">
          <label>Full-time hours per day
            <input placeholder="e.g. BILL-1024 or note" type="number" min="1" max="24" step="0.25" value={defaultHours}
              onChange={(event) => { setDefaultHours(event.target.value); setSaved(false); }} />
          </label>
        </div>
        <p>Used as the default when you tick a full-time employee present. Each day can still be edited in attendance.</p>
        <button type="button" className="primary-action" onClick={saveHours}>Save preference</button>
        {saved && <div role="status" className="live-form-message success">Preference saved on this device.</div>}
      </section>
      <section className="live-form-card panel"><h2>Business profile changes</h2>
        <p>Business name, type and plan are managed by the platform administrator so billing and records stay consistent. Contact your administrator to change them.</p>
      </section>
    </section>
  );
}

function IrdSyncCenter() {
  return (
    <section className="preview-page" aria-label="IRD and sync center">
      <header className="page-title-row"><div><div className="eyebrow"><span className="eyebrow-line" /> COMPLIANCE</div>
        <h1>IRD &amp; sync center</h1><p>Guidance only — this workspace is not connected to IRD and nothing is submitted from here.</p></div>
        <span className="live-record-pill">NOT CONNECTED</span></header>
      <div className="payments-due-cards">
        <div className="reports-stat"><small>IRD CBMS sync</small><strong>Not connected</strong>
          <p>Sales are saved in this workspace only. Nothing is sent to IRD yet.</p></div>
        <div className="reports-stat"><small>VAT books</small><strong>Draft available</strong>
          <p>See Accounting &amp; cashbook → VAT books (draft) for purchase/sales VAT summaries.</p></div>
        <div className="reports-stat"><small>Tax invoices</small><strong>Coming next</strong>
          <p>VAT tax invoice format and CBMS submission are planned; do not file from this screen.</p></div>
      </div>
      <section className="live-form-card panel"><h2>Before connecting IRD</h2>
        <ul>
          <li>Confirm your PAN/VAT registration details with your accountant.</li>
          <li>Keep using your current IRD-approved billing process until CBMS sync is announced live here.</li>
          <li>When sync launches, this page will show connection status, last sync and any rejected bills.</li>
        </ul>
      </section>
    </section>
  );
}
