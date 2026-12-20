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

export type PreviewPageId =
  | 'sales'
  | 'inventory'
  | 'workflow'
  | 'adjustments'
  | 'customers'
  | 'suppliers'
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
  suppliers: { furniture: 'Purchases & suppliers', tiles_marble: 'Purchases & suppliers', hardware: 'Purchases & suppliers' },
  employees: { furniture: 'Employees & attendance', tiles_marble: 'Employees & attendance', hardware: 'Employees & attendance' },
  payroll: { furniture: 'Payees & partial pay', tiles_marble: 'Payees & partial pay', hardware: 'Payees & partial pay' },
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

export function PagePreview({
  page,
  businessType,
  accessToken,
}: {
  page: PreviewPageId;
  businessType: BusinessType;
  accessToken: string;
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
            <label>Room length (ft)<input type="number" min="0.1" step="0.1" value={length} onChange={(event) => setLength(event.target.value)} /></label>
            <label>Room width (ft)<input type="number" min="0.1" step="0.1" value={width} onChange={(event) => setWidth(event.target.value)} /></label>
            <label>Cutting wastage<select value={wastage} onChange={(event) => setWastage(event.target.value)}><option value="">Select</option><option value="5">5%</option><option value="10">10%</option><option value="15">15%</option></select></label>
            <label>Area per box (sq. ft.)<input type="number" min="0.1" step="0.1" value={coverage} onChange={(event) => setCoverage(event.target.value)} /></label>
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
