import { BrandLogo } from './brand';
import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Menu, X } from 'lucide-react';
import { apiFetchRaw } from '../../lib/api-client';

/**
 * Softvisory landing — ledger design supplied by Krishna (Google Sites
 * reference, 2026-12-27): cream paper, ink, one deep-green accent, mono
 * uppercase labels, hairline borders. Demo numbers are illustrative and
 * labelled DEMO; pricing comes from the real plans API with an honest
 * fallback to the published 900 / 1,900 / 2,900 monthly plans. Billing
 * is monthly only, so there is no annual toggle.
 */
interface Plan {
  code: string;
  name: string;
  monthly_price_npr: string;
  max_users: number;
  features: { code: string; name: string; enabled?: boolean }[];
}

const FALLBACK_PLANS: Plan[] = [
  { code: 'starter', name: 'Starter', monthly_price_npr: '900', max_users: 1, features: [
    { code: 'credit', name: 'Customer credit' }, { code: 'supplier', name: 'Supplier credit' },
    { code: 'workshop', name: 'Furniture workshop' }, { code: 'inventory', name: 'Inventory & stock' },
    { code: 'purchases', name: 'Purchases & suppliers' } ] },
  { code: 'business', name: 'Business', monthly_price_npr: '1900', max_users: 5, features: [
    { code: 'credit', name: 'Customer credit' }, { code: 'supplier', name: 'Supplier credit' },
    { code: 'accounting', name: 'Accounting & cashbook' }, { code: 'workshop', name: 'Furniture workshop' },
    { code: 'reports', name: 'Business reports' } ] },
  { code: 'enterprise', name: 'Enterprise', monthly_price_npr: '2900', max_users: 10, features: [
    { code: 'credit', name: 'Customer credit' }, { code: 'supplier', name: 'Supplier credit' },
    { code: 'accounting', name: 'Accounting & cashbook' }, { code: 'workshop', name: 'Furniture workshop' },
    { code: 'hardware', name: 'Hardware units' } ] },
];

type Category = 'All' | 'Tiles' | 'Hardware' | 'Furniture';
const CATEGORIES: Category[] = ['All', 'Tiles', 'Hardware', 'Furniture'];

const DEMO_STOCK = [
  { code: 'TL-606', item: 'Kajaria Vitrified 60×60 Tiles', category: 'Tiles', qty: '420 Sq.Ft (26 Box)', godown: 'Kalanki Godown', status: 'IN STOCK' },
  { code: 'FR-204', item: 'Teak Wood 6-Seater Dining Set', category: 'Furniture', qty: '4 Sets', godown: 'Lalitpur Showroom', status: 'LOW STOCK' },
  { code: 'HW-112', item: 'Brass Door Hinges 4"', category: 'Hardware', qty: '640 Pcs (32 Box)', godown: 'Kathmandu Main', status: 'IN STOCK' },
  { code: 'HW-401', item: 'Shivam Cement 50kg', category: 'Hardware', qty: '58 Bag', godown: 'Kalanki Godown', status: 'REORDER' },
  { code: 'TL-818', item: 'Kohler Ceramic Basin', category: 'Tiles', qty: '19 Pcs', godown: 'Lalitpur Showroom', status: 'IN STOCK' },
  { code: 'FR-309', item: 'Plywood 18mm Marine Grade', category: 'Furniture', qty: '115 Sheet', godown: 'Kalanki Godown', status: 'IN STOCK' },
] as const;

const PULSE = [
  { day: 'Sun', sales: 88, purchases: 52 }, { day: 'Mon', sales: 114, purchases: 68 },
  { day: 'Tue', sales: 96, purchases: 41 }, { day: 'Wed', sales: 138, purchases: 74 },
  { day: 'Thu', sales: 110, purchases: 57 }, { day: 'Fri', sales: 161, purchases: 82 },
  { day: 'Sat', sales: 134, purchases: 49 },
];

const MODULES = ['Overview', 'Inventory & Stock', 'Tile Calculator', 'Accounting & Udharo'] as const;

export function MarketingSite() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [category, setCategory] = useState<Category>('All');
  const [moduleIndex, setModuleIndex] = useState(0);
  const [tileArea, setTileArea] = useState('240');
  const [tileCoverage, setTileCoverage] = useState('16');

  useEffect(() => {
    let active = true;
    void apiFetchRaw('/api/v1/auth/billing/plans')
      .then(async (response) => {
        if (!response.ok) throw new Error('unavailable');
        const result: unknown = await response.json();
        if (!Array.isArray(result) || result.length === 0) throw new Error('invalid');
        if (active) setPlans(result as Plan[]);
      })
      .catch(() => { if (active) setPlans(FALLBACK_PLANS); })
      .finally(() => { if (active) setPlansLoading(false); });
    return () => { active = false; };
  }, []);

  const stock = useMemo(
    () => DEMO_STOCK.filter((row) => category === 'All' || row.category === category),
    [category],
  );
  const tileBoxes = useMemo(() => {
    const area = Number(tileArea); const coverage = Number(tileCoverage);
    if (!Number.isFinite(area) || !Number.isFinite(coverage) || area <= 0 || coverage <= 0) return null;
    return Math.ceil((area * 1.1) / coverage); // +10% cutting/wastage allowance
  }, [tileArea, tileCoverage]);

  return (
    <main className="ledger-site">
      <header className="ledger-header">
        <a className="ledger-brand" href="/" aria-label="Softvisory home"><BrandLogo className="brand-logo-header" /></a>
        <button className="ledger-menu-toggle" type="button" aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
        <nav className={`ledger-nav ${menuOpen ? 'is-open' : ''}`} aria-label="Main navigation">
          <a href="#solutions" onClick={() => setMenuOpen(false)}>Solutions</a>
          <a href="#workspace" onClick={() => setMenuOpen(false)}>Workspace</a>
          <a href="#modules" onClick={() => setMenuOpen(false)}>Modules</a>
          <a href="#pricing" onClick={() => setMenuOpen(false)}>Pricing</a>
          <a className="ledger-signin" href="/login">Client sign in</a>
          <a className="ledger-cta" href="/request-trial">Start 15-day trial <ArrowRight size={15} /></a>
        </nav>
      </header>

      <section className="ledger-hero">
        <div className="ledger-hero-copy">
          <span className="ledger-badge">NEPAL · RETAIL &amp; DISTRIBUTION ERP</span>
          <h1>Make work flow.<br />Make business <span className="ledger-underline">grow.</span></h1>
          <p>
            Unified inventory, multi-godown stock tracking, IRD/VAT 13% billing, and customer{' '}
            <strong>udharo</strong> credit accounting — purpose-built for <strong>furniture showrooms</strong>,{' '}
            <strong>hardware stores</strong>, and <strong>tile distributors</strong> across Nepal.
          </p>
          <div className="ledger-hero-actions">
            <a className="ledger-button-primary" href="/request-trial">Start 15-day free trial <ArrowRight size={16} /></a>
            <a className="ledger-button-quiet" href="#workspace">Open live workspace ↓</a>
          </div>
          <dl className="ledger-hero-facts">
            <div><dt>CURRENCY</dt><dd>NPR (Rs.)</dd></div>
            <div><dt>TAX FORMAT</dt><dd>IRD / VAT 13%</dd></div>
            <div><dt>WAREHOUSES</dt><dd>Multi-Godown</dd></div>
          </dl>
        </div>

        <div className="ledger-card" aria-label="Demo ledger card, illustrative numbers">
          <div className="ledger-card-head"><span>LIVE LEDGER CARD · DEMO</span><span className="ledger-synced">■ SYNCED</span></div>
          <div className="ledger-card-locations"><span>● Kathmandu Main</span><span>● Lalitpur Showroom</span><span>● Kalanki Godown</span></div>
          <div className="ledger-card-stats">
            <div><small>MONTHLY SALES</small><strong>8,42,500</strong><span className="ledger-up">NPR · +12.4%</span></div>
            <div><small>ACTIVE SKUS</small><strong>1,284</strong><span>3 locations</span></div>
            <div><small>UDHARO DUE</small><strong className="ledger-due">2,16,000</strong><span>NPR · 18 accts</span></div>
          </div>
          <div className="ledger-pulse">
            <div className="ledger-pulse-head"><span>7-DAY LEDGER PULSE (SALES VS PURCHASES)</span>
              <span><i className="ledger-swatch-sales" /> Sales <i className="ledger-swatch-purchase" /> Purchase</span></div>
            <div className="ledger-bars" aria-hidden="true">
              {PULSE.map((d) => (
                <div className="ledger-bar-group" key={d.day}>
                  <span className="ledger-bar-sales" style={{ height: `${(d.sales / 180) * 100}%` }} />
                  <span className="ledger-bar-purchase" style={{ height: `${(d.purchases / 180) * 100}%` }} />
                  <small>{d.day}</small>
                </div>
              ))}
            </div>
          </div>
          <div className="ledger-card-foot"><span>Demo data — illustrative only</span><span>VAT Invoice Series: #A-0412</span></div>
        </div>
      </section>

      <section className="ledger-workspace" id="workspace">
        <div className="ledger-section-head">
          <div>
            <span className="ledger-kicker">INTERACTIVE SANDBOX · DEMO DATA</span>
            <h2>Smart Business ERP Workspace</h2>
            <p>Switch modules, filter trade categories, calculate tile boxes, or review udharo — with demo data.</p>
          </div>
          <div className="ledger-filter" role="group" aria-label="Filter by trade category">
            {CATEGORIES.map((c) => (
              <button key={c} type="button" aria-pressed={category === c}
                className={category === c ? 'is-active' : ''} onClick={() => setCategory(c)}>{c.toUpperCase()}</button>
            ))}
          </div>
        </div>

        <div className="ledger-workbench" id="modules">
          <div className="ledger-workbench-head"><span><strong>SOFTVISORY://WORKBENCH</strong> / Demo Traders Pvt. Ltd.</span>
            <span>FILTER: {category.toUpperCase()} CATEGORIES</span></div>
          <div className="ledger-workbench-body">
            <aside className="ledger-modules" aria-label="Workspace modules">
              {MODULES.map((name, index) => (
                <button key={name} type="button" aria-pressed={moduleIndex === index}
                  className={moduleIndex === index ? 'is-active' : ''} onClick={() => setModuleIndex(index)}>
                  <small>{String(index + 1).padStart(2, '0')}</small> {name}
                </button>
              ))}
              <div className="ledger-godowns"><strong>GODOWNS ONLINE</strong>
                <span>KTM-01 · Main Store</span><span>LTP-02 · Showroom</span><span>KLK-03 · Main Godown</span></div>
            </aside>

            <div className="ledger-module-main">
              {moduleIndex === 0 && (<>
                <div className="ledger-stat-row">
                  <div><small>MONTHLY SALES</small><strong>NPR 8,42,500</strong><span className="ledger-up">↗ +12.4% vs last mo</span></div>
                  <div><small>STOCK VALUE</small><strong>NPR 42,10,000</strong><span>Across 3 godowns</span></div>
                  <div><small>TOTAL SKUS</small><strong>1,284</strong><span>Multi-unit tracked</span></div>
                  <div><small>LOW / REORDER</small><strong className="ledger-due">2</strong><span>Action recommended</span></div>
                </div>
                <div className="ledger-panel">
                  <div className="ledger-panel-head"><div><strong>Business Pulse — 7-Day Sales vs. Purchases</strong>
                    <small>Filtered by: {category} Categories (NPR)</small></div>
                    <span><i className="ledger-swatch-sales" /> Sales <i className="ledger-swatch-purchase" /> Purchases</span></div>
                  <div className="ledger-bars ledger-bars-large" aria-hidden="true">
                    {PULSE.map((d) => (
                      <div className="ledger-bar-group" key={d.day}>
                        <span className="ledger-bar-sales" style={{ height: `${(d.sales / 180) * 100}%` }} />
                        <span className="ledger-bar-purchase" style={{ height: `${(d.purchases / 180) * 100}%` }} />
                        <small>{d.day}</small>
                      </div>
                    ))}
                  </div>
                </div>
                <StockTable rows={stock} />
              </>)}

              {moduleIndex === 1 && <StockTable rows={stock} />}

              {moduleIndex === 2 && (
                <div className="ledger-panel ledger-calculator">
                  <strong>Tile box calculator</strong>
                  <p>Enter the floor area and one box coverage. We add 10% for cutting and wastage.</p>
                  <label>Floor area (sq. ft)<span className="ledger-hint">Numbers only, e.g. 240</span>
                    <input placeholder="e.g. 120" inputMode="decimal" value={tileArea} onChange={(e) => setTileArea(e.target.value)} /></label>
                  <label>Coverage per box (sq. ft)<span className="ledger-hint">Printed on the box, e.g. 16</span>
                    <input placeholder="e.g. 16" inputMode="decimal" value={tileCoverage} onChange={(e) => setTileCoverage(e.target.value)} /></label>
                  <p className="ledger-calc-result" role="status">
                    {tileBoxes === null ? 'Enter valid numbers to calculate boxes.' : `You need about ${tileBoxes} boxes (including 10% wastage).`}
                  </p>
                </div>
              )}

              {moduleIndex === 3 && (
                <div className="ledger-panel">
                  <div className="ledger-panel-head"><strong>Udharo — customer credit due (demo)</strong><span>18 ACCOUNTS</span></div>
                  <table className="ledger-table"><thead><tr><th>Customer</th><th>Due (NPR)</th><th>Oldest bill</th><th>Status</th></tr></thead>
                    <tbody>
                      <tr><td>Ram Furniture House</td><td>84,000</td><td>12 days</td><td><span className="ledger-status is-low">FOLLOW UP</span></td></tr>
                      <tr><td>Sita Hardware</td><td>52,500</td><td>4 days</td><td><span className="ledger-status is-ok">CURRENT</span></td></tr>
                      <tr><td>Himal Tiles Centre</td><td>79,500</td><td>21 days</td><td><span className="ledger-status is-reorder">OVERDUE</span></td></tr>
                    </tbody></table>
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      <section className="ledger-build" id="solutions">
        <div className="ledger-build-head">
          <div><span className="ledger-kicker">WHAT WE BUILD</span><h2>Systems built around your operations.</h2></div>
          <p>One partner for your business ERP, practical AI assistants, and custom web or mobile applications.</p>
        </div>
        <div className="ledger-build-grid">
          <article><span>01 / BUSINESS SYSTEMS</span><h3>ERP for the whole business</h3>
            <p>Bring sales, inventory, purchasing, finance, people, and production together in one dependable workspace.</p>
            <a href="#workspace">Explore ERP →</a></article>
          <article><span>02 / AI THAT HELPS</span><h3>AI chatbots for business</h3>
            <p>Give customers quick answers and help teams find information, qualify enquiries, and handle repetitive tasks.</p>
            <a href="mailto:contact.softvisory@gmail.com?subject=AI%20chatbot%20enquiry">Talk about AI →</a></article>
          <article><span>03 / BUILT FOR YOU</span><h3>Custom software &amp; apps</h3>
            <p>Get a focused web or mobile application shaped around your processes, integrations, and next stage of growth.</p>
            <a href="mailto:contact.softvisory@gmail.com?subject=Custom%20software%20project">Start a project →</a></article>
        </div>
      </section>

      <section className="ledger-pricing" id="pricing">
        <span className="ledger-kicker">PRICING</span>
        <h2>Transparent NPR plans</h2>
        <p className="ledger-pricing-note">Monthly billing. No payment required to request your 15-day trial — access begins after workspace approval.</p>
        {plansLoading ? <p role="status">Loading current plans…</p> : (
          <div className="ledger-plan-grid">
            {plans.map((plan, index) => (
              <article className={`ledger-plan ${index === 1 ? 'is-popular' : ''}`} key={plan.code}>
                <div className="ledger-plan-head"><span>{plan.name.toUpperCase()}</span>
                  {index === 1 && <span className="ledger-popular">POPULAR CHOICE</span>}</div>
                <p>For businesses ready to bring their operations together.</p>
                <div className="ledger-plan-price">{formatNpr(plan.monthly_price_npr)}</div>
                <div className="ledger-plan-cycle">/ month · billed monthly</div>
                <ul>
                  <li>— {plan.max_users} team member{plan.max_users === 1 ? '' : 's'} included</li>
                  {(plan.features ?? []).filter((f) => f.enabled !== false).slice(0, 5)
                    .map((f) => <li key={f.code}>— {f.name}</li>)}
                  <li>— 15-day free trial</li>
                </ul>
                <a className={`ledger-plan-cta ${index === 1 ? 'is-featured' : ''}`} href="/request-trial">
                  Try this plan{index === 1 ? ' →' : ''}</a>
              </article>
            ))}
          </div>
        )}
      </section>

      <footer className="ledger-footer">
        <div className="ledger-footer-grid">
          <div>
            <span className="ledger-footer-logo"><BrandLogo className="brand-logo-footer" /></span>
            <p>Architectural-grade ERP for Furniture Showrooms, Hardware &amp; Building Materials, and Tiles &amp; Sanitary Ware.</p>
          </div>
          <nav aria-label="Product"><span>PRODUCT</span><a href="#workspace">Live Workspace</a><a href="/login">Client sign in</a><a href="#modules">Trade Modules</a><a href="#pricing">Pricing (NPR)</a></nav>
          <nav aria-label="Trades"><span>TRADES</span><a href="#workspace">Tiles &amp; Sanitary</a><a href="#workspace">Hardware Stores</a><a href="#workspace">Furniture Workshops</a></nav>
          <div className="ledger-footer-contact"><span>CONTACT</span>
            <a href="mailto:contact.softvisory@gmail.com">contact.softvisory@gmail.com</a>
            <a href="tel:+9779861544600">9861544600</a>
            <span>Nepal (NPT +05:45)</span></div>
        </div>
        <div className="ledger-footer-base">
          <span>© {new Date().getFullYear()} Softvisory. All rights reserved.</span>
          <span>Built for Nepali Retail &amp; Distribution.</span>
        </div>
      </footer>
    </main>
  );
}

function StockTable({ rows }: { rows: readonly (typeof DEMO_STOCK)[number][] }) {
  return (
    <div className="ledger-panel ledger-stock">
      <div className="ledger-panel-head"><strong>LIVE STOCK SNAPSHOT · DEMO</strong><a href="/request-trial">Manage all SKUs →</a></div>
      <div className="ledger-table-wrap">
        <table className="ledger-table">
          <thead><tr><th>Code</th><th>Item Description</th><th>Category</th><th>Unit Qty</th><th>Godown</th><th>Status</th></tr></thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.code}><td className="ledger-mono">{row.code}</td><td>{row.item}</td>
                <td className="ledger-mono">{row.category}</td><td className="ledger-mono">{row.qty}</td>
                <td>{row.godown}</td>
                <td><span className={`ledger-status ${row.status === 'IN STOCK' ? 'is-ok' : row.status === 'LOW STOCK' ? 'is-low' : 'is-reorder'}`}>{row.status}</span></td></tr>
            ))}
            {rows.length === 0 && <tr><td colSpan={6}>No demo items in this category.</td></tr>}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function formatNpr(value: string): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 'Contact us';
  return `NPR ${amount.toLocaleString('en-NP', { maximumFractionDigits: 0 })}`;
}
