import { BrandLogo } from './brand';
import '@fontsource-variable/manrope';
import '@fontsource-variable/fraunces';
import '@fontsource/noto-sans-devanagari/400.css';
import '@fontsource/noto-sans-devanagari/600.css';
import '@fontsource/noto-sans-devanagari/700.css';
import { useEffect, useState } from 'react';
import {
  ArrowRight, Calculator, Check, Menu, MessageCircle, Mic, Package,
  ReceiptText, ShieldCheck, ShoppingCart, Users, Wallet, X,
} from 'lucide-react';
import { apiFetchRaw } from '../../lib/api-client';
import { NEW_YEAR_OFFER, newYearOfferPrice } from './new-year-offer';

/**
 * Softvisory landing — conversion redesign (2026-12-30).
 * Patterns only, inspired by modern B2B SaaS (specific hero, real product
 * visual, pain -> benefit, comparison, pricing, FAQ, repeated single CTA).
 * No copied assets/copy, no fake testimonials/logos/stats: demo numbers are
 * labelled demo, pricing comes from the plans API with published fallback.
 * WhatsApp lead capture is described honestly as manual (link/QR + staff
 * adds the lead); no auto-lead claim. Logo used exactly as supplied.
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
    { code: 'inventory', name: 'Inventory & stock' }, { code: 'sales', name: 'Sales & receipts' },
    { code: 'credit', name: 'Customer udharo' }, { code: 'supplier', name: 'Supplier dues' },
    { code: 'assistant', name: 'Nepali / English assistant' } ] },
  { code: 'business', name: 'Business', monthly_price_npr: '1900', max_users: 5, features: [
    { code: 'inventory', name: 'Inventory & stock' }, { code: 'accounting', name: 'Accounting & cashbook' },
    { code: 'crm', name: 'CRM & WhatsApp lead links' }, { code: 'hr', name: 'Employees & attendance' },
    { code: 'assistant', name: 'Nepali / English assistant' } ] },
  { code: 'enterprise', name: 'Enterprise', monthly_price_npr: '2900', max_users: 10, features: [
    { code: 'inventory', name: 'Inventory & stock' }, { code: 'accounting', name: 'Accounting & cashbook' },
    { code: 'crm', name: 'CRM & WhatsApp lead links' }, { code: 'payroll', name: 'Payroll & reimbursements' },
    { code: 'support', name: 'Priority setup support' } ] },
];

const PLAN_BLURB: Record<string, string> = {
  starter: 'For one owner-run shop moving off the register.',
  business: 'For a growing shop with staff, udharo and enquiries to follow up.',
  enterprise: 'For bigger teams that need payroll and more seats.',
};

const VOICE_EXAMPLES = [
  { id: 'sale', label: 'Sale', said: '“Ram le 65,000 ko sofa kinyo”',
    draft: [['Type', 'Sale'], ['Customer', 'Ram'], ['Item', 'Sofa × 1'], ['Amount', 'NPR 65,000']],
    note: 'Stock and customer balance update only after you confirm.' },
  { id: 'purchase', label: 'Purchase', said: '“सनन सप्लाईसबाट ४ वटा सोफा ५० हजारमा किनेँ”',
    draft: [['Type', 'Purchase'], ['Supplier', 'Sanam Suppliers'], ['Item', 'Sofa × 4'], ['Amount', 'NPR 50,000 total']],
    note: 'Supplier purchase is never mistaken for a customer sale.' },
  { id: 'ask', label: 'Ask', said: '“Aja ko hisab kati chha?”',
    draft: [['Answer', 'Today: sales, cash in, udharo due'], ['Source', 'Your real records']],
    note: 'Questions answer from your data — nothing is posted.' },
] as const;

const PAINS = [
  { pain: '“Stock kati chha?” — nobody is sure', fix: 'Live stock by item and godown, with low-stock warnings before you run out.' },
  { pain: 'Udharo written in three different registers', fix: 'Every customer and supplier balance in one place, with full payment history.' },
  { pain: 'Enquiries lost in Facebook and WhatsApp chats', fix: 'WhatsApp lead links + QR, then a CRM pipeline so follow-ups do not slip.' },
];

const MODULES = [
  { icon: Package, title: 'Inventory & stock', text: 'Finished goods and raw materials, opening stock, material issue and adjustments.' },
  { icon: ReceiptText, title: 'Sales & receipts', text: 'Bills with paid / balance, printable A4 and thermal receipts, VAT-ready format.' },
  { icon: Wallet, title: 'Udharo & payments', text: 'Customer, supplier and employee dues — collect, settle and see who owes what.' },
  { icon: ShoppingCart, title: 'Purchases & suppliers', text: 'Buy stock and record supplier payable together, so nothing is missed.' },
  { icon: MessageCircle, title: 'CRM & WhatsApp leads', text: 'Share a link or QR; customers message you, staff save the lead in one tap.' },
  { icon: Users, title: 'Employees & payroll', text: 'Attendance, leave, salary structure, payroll and reimbursements.' },
];

const COMPARISON: [string, string, string][] = [
  ['Stock check', 'Walk to godown and count', 'See live stock from phone or computer'],
  ['Udharo balance', 'Search register pages', 'One balance + full history per customer'],
  ['New enquiry', 'Chat buried in WhatsApp', 'Lead saved with follow-up date'],
  ['Day-end hisab', 'Calculator and guesswork', 'Sales, cash and dues already totalled'],
  ['Staff access', 'Everyone sees the register', 'Owner controls who sees what'],
];

const FAQS = [
  ['Do I need a computer?', 'No. Softvisory runs in the browser on phone, tablet or computer. A computer helps for printing receipts, but daily entry works from a phone.'],
  ['How does the 15-day trial work?', 'Request a trial, we approve and activate your workspace, then you use the full product for 15 days. No payment is required to request the trial. If you continue, the limited New Year offer gives 50% off for your first 3 months and setup is free.'],
  ['How does the New Year 50% offer work?', 'Every plan is half price for the first 3 paid months after your 15-day free trial: Starter NPR 450/month, Business NPR 950/month and Enterprise NPR 1,450/month. Regular monthly pricing applies after month 3, and setup is free.'],
  ['Can I bring my existing stock and udharo?', 'Yes. Enter opening stock once, add customers with their current due, and continue from there. Setup help is available during onboarding.'],
  ['Does the assistant post entries by itself?', 'No. It prepares a draft from what you type or say in Nepali or English, and nothing is saved until you check and confirm. If an amount is unclear, it asks instead of guessing.'],
  ['Do WhatsApp messages become leads automatically?', 'Not yet. You share a WhatsApp link or QR; the customer messages you with the product already written, and staff tap “Add lead from WhatsApp” to save them in CRM. We will not claim automation that is not live.'],
  ['What if my staff should not see everything?', 'Owner and admin control access. Staff only see the areas they are allowed to use.'],
];

const WHATSAPP_DEMO = 'https://wa.me/9779861544600?text=' +
  encodeURIComponent('Namaste, malai Softvisory ko demo hernu chha.');

export function MarketingSite() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [voiceId, setVoiceId] = useState<(typeof VOICE_EXAMPLES)[number]['id']>('sale');
  const voice = VOICE_EXAMPLES.find((v) => v.id === voiceId) ?? VOICE_EXAMPLES[0];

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

  const closeMenu = () => setMenuOpen(false);

  useEffect(() => {
    const items = document.querySelectorAll('.sv-site [data-reveal]');
    if (!('IntersectionObserver' in window)) {
      items.forEach((item) => item.classList.add('is-revealed'));
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-revealed');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12 });
    items.forEach((item) => observer.observe(item));
    return () => observer.disconnect();
  }, []);

  return (
    <main className="sv-site">
      <a className="sv-skip" href="#main-content">Skip to content</a>
      <header className="sv-header">
        <a className="sv-brand" href="/" aria-label="Softvisory home"><BrandLogo className="brand-logo-header" /></a>
        <button className="sv-menu-toggle" type="button" aria-label={menuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={menuOpen} onClick={() => setMenuOpen((open) => !open)}>
          {menuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
        <nav className={`sv-nav ${menuOpen ? 'is-open' : ''}`} aria-label="Main navigation">
          <a href="#product" onClick={closeMenu}>Product</a>
          <a href="#how" onClick={closeMenu}>How it works</a>
          <a href="#pricing" onClick={closeMenu}>Pricing</a>
          <a href="#faq" onClick={closeMenu}>FAQ</a>
          <a href="/login" onClick={closeMenu}>Client sign in</a>
          <a className="sv-nav-cta" href="/request-trial" onClick={closeMenu}>Start 15-day trial <ArrowRight size={15} /></a>
        </nav>
      </header>

      <a className="sv-offer-banner" href="#pricing">
        <strong>{NEW_YEAR_OFFER.headline}</strong>
        <span>{NEW_YEAR_OFFER.terms}</span>
        <span className="sv-offer-banner-cta">See offer prices <ArrowRight size={15} /></span>
      </a>

      <section className="sv-hero" id="main-content">
        <div className="sv-hero-copy">
          <span className="sv-badge">For furniture, hardware &amp; tiles shops in Nepal</span>
          <h1>Stock, udharo and sales — <em>clear</em> in one place.</h1>
          <p>
            Softvisory replaces the register book for your shop: live stock, customer
            udharo, supplier dues, receipts and follow-ups — with a Nepali / English
            assistant that drafts entries for your confirmation.
          </p>
          <div className="sv-hero-actions">
            <a className="sv-button-primary" href="/request-trial">Start 15-day free trial <ArrowRight size={16} /></a>
            <a className="sv-button-quiet" href={WHATSAPP_DEMO} target="_blank" rel="noreferrer">
              <MessageCircle size={16} /> Chat on WhatsApp</a>
          </div>
          <p className="sv-microtrust">
            <ShieldCheck size={15} /> 15-day free trial · New Year 50% off first 3 months · Setup free
          </p>
        </div>

        <div className="sv-product-wrap"><span className="sv-float-chip">Udharo due<br/><strong>NPR 2,16,000</strong></span><div className="sv-product" role="img"
          aria-label="Demo Softvisory workspace showing stock, udharo due and an assistant sale draft waiting for confirmation">
          <div className="sv-product-bar"><span className="sv-dot" /><span className="sv-dot" /><span className="sv-dot" />
            <strong>Demo workspace</strong><span className="sv-demo-tag">DEMO DATA</span></div>
          <div className="sv-product-body">
            <aside className="sv-product-side" aria-hidden="true">
              <span className="is-active">Dashboard</span><span>Inventory</span><span>Sales</span>
              <span>Payments</span><span>CRM Pipeline</span><span>Employees</span>
            </aside>
            <div className="sv-product-main">
              <div className="sv-kpis">
                <div><small>Today sales</small><strong>NPR 84,500</strong></div>
                <div><small>Udharo due</small><strong className="sv-due">NPR 2,16,000</strong></div>
                <div><small>Low stock</small><strong>3 items</strong></div>
              </div>
              <ul className="sv-stock-rows">
                <li><span>Sofa 4 Head</span><b>20 pcs</b><em className="is-ok">In stock</em></li>
                <li><span>Dining Table</span><b>19 pcs</b><em className="is-ok">In stock</em></li>
                <li><span>Plywood 18mm</span><b>6 sheets</b><em className="is-low">Low</em></li>
              </ul>
              <div className="sv-assistant-card">
                <p className="sv-said"><Mic size={14} /> “Ram le 65,000 ko sofa kinyo”</p>
                <p className="sv-draft">Draft sale · Ram · Sofa × 1 · <strong>NPR 65,000</strong></p>
                <div className="sv-draft-actions"><span>Confirm</span><span className="is-quiet">Edit</span></div>
              </div>
            </div>
          </div>
        </div></div>
      </section>

      <div className="sv-ledger-strip" aria-label="Built for shop trades">
        <span>Furniture</span><span>Hardware</span><span>Tiles &amp; marble</span>
        <span>Sanitary</span><span>Home decor</span><span>Made for Nepal</span>
      </div>

      <section className="sv-section" id="product" data-reveal>
        <div className="sv-section-head">
          <span className="sv-kicker">The register problem</span>
          <h2>Sound familiar?</h2>
        </div>
        <div className="sv-pain-grid">
          {PAINS.map((item, index) => (
            <article key={item.pain}>
              <span className="sv-index">0{index + 1}</span>
              <h3>{item.pain}</h3>
              <p><Check size={16} /> {item.fix}</p>
            </article>
          ))}
        </div>
      </section>

      <section className="sv-section sv-section-alt" id="how" data-reveal>
        <div className="sv-split">
          <div>
            <span className="sv-kicker">Nepali / English assistant</span>
            <h2>Say it. Check it. Confirm it.</h2>
            <p className="sv-lead">
              Type or speak the way you already talk in the shop. Softvisory prepares
              the entry, you confirm — nothing posts behind your back, and unclear
              amounts are asked, never guessed.
            </p>
            <ol className="sv-steps">
              <li><strong>Say or type</strong><span>Roman Nepali, Devanagari or English.</span></li>
              <li><strong>Check the draft</strong><span>Customer, item, quantity and amount, clearly shown.</span></li>
              <li><strong>Confirm</strong><span>Stock, udharo and cash update together.</span></li>
            </ol>
          </div>
          <div className="sv-voice-demo">
            <div className="sv-voice-tabs" role="group" aria-label="Assistant examples">
              {VOICE_EXAMPLES.map((example) => (
                <button key={example.id} type="button" aria-pressed={voiceId === example.id}
                  className={voiceId === example.id ? 'is-active' : ''}
                  onClick={() => setVoiceId(example.id)}>{example.label}</button>
              ))}
            </div>
            <p className="sv-said-large"><Mic size={16} /> {voice.said}</p>
            <dl className="sv-draft-table">
              {voice.draft.map(([label, value]) => (
                <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
              ))}
            </dl>
            <p className="sv-voice-note">{voice.note}</p>
            <a className="sv-text-link" href="/request-trial">Try it with your own shop data <ArrowRight size={15} /></a>
          </div>
        </div>
      </section>

      <section className="sv-section" data-reveal>
        <div className="sv-section-head">
          <span className="sv-kicker">One workspace</span>
          <h2>Everything the shop runs on</h2>
          <p>No separate apps for stock, bills, udharo and staff.</p>
        </div>
        <div className="sv-module-grid">
          {MODULES.map(({ icon: Icon, title, text }, index) => (
            <article key={title} className={index === 0 ? 'is-wide' : ''}>
              <span className="sv-index">0{index + 1}</span>
              <span className="sv-module-icon"><Icon size={20} /></span>
              <h3>{title}</h3><p>{text}</p>
            </article>
          ))}
        </div>
        <p className="sv-module-note"><Calculator size={15} /> Tiles shop? Tile box calculation with wastage is built into the workspace.</p>
      </section>

      <section className="sv-section sv-section-alt" data-reveal>
        <div className="sv-split">
          <div>
            <span className="sv-kicker">WhatsApp enquiries</span>
            <h2>Turn chats into customers you follow up</h2>
            <p className="sv-lead">
              Create a WhatsApp link or printable QR for Facebook, Instagram or your
              shop counter. The customer taps it and messages you with the product
              already written — then staff save the lead in CRM in one tap.
            </p>
            <p className="sv-honest">Honest note: leads are saved by staff today. Automatic capture is not live yet, so we do not claim it.</p>
          </div>
          <div className="sv-wa-card" aria-label="Example WhatsApp enquiry">
            <p className="sv-wa-from">Customer message</p>
            <p className="sv-wa-bubble">Namaste, malai Sofa ko price ra details chahiyo. [WA-FB-SOFA-01]</p>
            <div className="sv-wa-flow">
              <span>Link / QR shared</span><ArrowRight size={14} />
              <span>Customer messages</span><ArrowRight size={14} />
              <span>Lead + follow-up in CRM</span>
            </div>
          </div>
        </div>
      </section>

      <section className="sv-section" data-reveal>
        <div className="sv-section-head">
          <span className="sv-kicker">Register vs Softvisory</span>
          <h2>Same shop. Less searching.</h2>
        </div>
        <div className="sv-table-wrap">
          <table className="sv-compare">
            <thead><tr><th scope="col">Daily job</th><th scope="col">Register book</th><th scope="col">Softvisory</th></tr></thead>
            <tbody>
              {COMPARISON.map(([job, before, after]) => (
                <tr key={job}><th scope="row">{job}</th><td>{before}</td><td>{after}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="sv-onboard" data-reveal aria-label="How the trial starts">
        <div><span className="sv-index">Day 0</span><h3>Request trial</h3><p>Tell us your shop type. No payment to request.</p></div>
        <div><span className="sv-index">Day 1</span><h3>Workspace ready</h3><p>We approve and activate your shop workspace.</p></div>
        <div><span className="sv-index">Week 1</span><h3>Opening stock + udharo</h3><p>Enter what you have and who owes what, once.</p></div>
        <div><span className="sv-index">Day 15</span><h3>Decide with real hisab</h3><p>Continue with 50% off for your first 3 months, setup free.</p></div>
      </section>

      <section className="sv-section sv-section-alt" id="pricing" data-reveal>
        <div className="sv-section-head">
          <span className="sv-kicker">New Year Offer</span>
          <h2>50% off every plan for 3 months</h2>
          <p>{NEW_YEAR_OFFER.terms} No payment required to request your trial — access begins after workspace approval.</p>
        </div>
        {plansLoading ? <p role="status">Loading current plans…</p> : (
          <div className="sv-plan-grid">
            {plans.map((plan, index) => {
              const offerPrice = newYearOfferPrice(plan.monthly_price_npr);
              return (
              <article className={`sv-plan ${index === 1 ? 'is-popular' : ''}`} key={plan.code}>
                <div className="sv-plan-head"><span>{plan.name}</span>
                  <span className="sv-plan-badges">
                    <span className="sv-offer-badge">50% OFF</span>
                    {index === 1 && <span className="sv-popular">Most shops choose this</span>}
                  </span></div>
                <p>{PLAN_BLURB[plan.code] ?? 'For businesses ready to bring their operations together.'}</p>
                <div className="sv-plan-regular"><s>{formatNpr(plan.monthly_price_npr)} / month</s></div>
                <div className="sv-plan-price">{offerPrice === null ? 'Contact us' : formatNpr(String(offerPrice))}<span> / month</span></div>
                <p className="sv-plan-offer-note">First 3 months after trial, then {formatNpr(plan.monthly_price_npr)} / month</p>
                <ul>
                  <li><Check size={15} /> {plan.max_users} team member{plan.max_users === 1 ? '' : 's'} included</li>
                  {(plan.features ?? []).filter((f) => f.enabled !== false).slice(0, 5)
                    .map((f) => <li key={f.code}><Check size={15} /> {f.name}</li>)}
                  <li><Check size={15} /> 15-day free trial · setup free</li>
                </ul>
                <a className={`sv-plan-cta ${index === 1 ? 'is-featured' : ''}`} href="/request-trial">
                  Start with {plan.name} <ArrowRight size={15} /></a>
              </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="sv-section" id="faq" data-reveal>
        <div className="sv-section-head">
          <span className="sv-kicker">FAQ</span>
          <h2>Questions shop owners ask</h2>
        </div>
        <div className="sv-faq">
          {FAQS.map(([question, answer]) => (
            <details key={question}>
              <summary>{question}</summary>
              <p>{answer}</p>
            </details>
          ))}
        </div>
      </section>

      <section className="sv-final-cta">
        <h2>See your shop clearly from day one.</h2>
        <p>Start with opening stock and today’s udharo. 15 days free, then 50% off your first 3 months — setup free.</p>
        <div className="sv-hero-actions is-centred">
          <a className="sv-button-light" href="/request-trial">Start 15-day free trial <ArrowRight size={16} /></a>
          <a className="sv-button-outline-light" href={WHATSAPP_DEMO} target="_blank" rel="noreferrer">
            <MessageCircle size={16} /> Ask on WhatsApp</a>
        </div>
      </section>

      <footer className="sv-footer">
        <div className="sv-footer-grid">
          <div>
            <span className="sv-footer-logo"><BrandLogo className="brand-logo-footer" /></span>
            <p>Shop software for furniture, hardware, tiles and sanitary businesses in Nepal.</p>
          </div>
          <nav aria-label="Product"><span>Product</span>
            <a href="#product">Why Softvisory</a><a href="#how">Assistant</a>
            <a href="#pricing">Pricing</a><a href="/login">Client sign in</a></nav>
          <nav aria-label="Get started"><span>Get started</span>
            <a href="/request-trial">15-day trial</a><a href="#faq">FAQ</a>
            <a href={WHATSAPP_DEMO} target="_blank" rel="noreferrer">WhatsApp demo</a></nav>
          <div className="sv-footer-contact"><span>Contact</span>
            <a href="mailto:contact.softvisory@gmail.com">contact.softvisory@gmail.com</a>
            <a href="tel:+9779861544600">9861544600</a>
            <span>Nepal (NPT +05:45)</span></div>
        </div>
        <div className="sv-footer-base">
          <span>© {new Date().getFullYear()} Softvisory. All rights reserved.</span>
          <span>Demo numbers on this page are illustrative.</span>
        </div>
      </footer>

      <div className="sv-sticky-cta">
        <a href="/request-trial">Start 15-day free trial</a>
        <a className="is-wa" href={WHATSAPP_DEMO} target="_blank" rel="noreferrer" aria-label="Chat on WhatsApp">
          <MessageCircle size={18} /></a>
      </div>
    </main>
  );
}

function formatNpr(value: string): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 'Contact us';
  return `NPR ${amount.toLocaleString('en-NP', { maximumFractionDigits: 0 })}`;
}
