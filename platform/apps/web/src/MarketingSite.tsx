import { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Bot,
  Boxes,
  Check,
  CheckCircle2,
  ChevronRight,
  CirclePlay,
  Code2,
  Layers3,
  Mail,
  Menu,
  MessageSquareText,
  Phone,
  Play,
  Pause,
  ReceiptText,
  ShieldCheck,
  Sparkles,
  Store,
  X,
} from 'lucide-react';
import { apiFetchRaw } from './api-client';

interface Plan {
  code: string;
  name: string;
  monthly_price_npr: string;
  max_users: number;
  features: { code: string; name: string; enabled?: boolean }[];
}

const demoSteps = [
  { title: 'Know your business at a glance', copy: 'See sales, stock, customer balances, and daily priorities in one calm workspace.' },
  { title: 'Keep every order moving', copy: 'Connect customers, quotations, purchases, and inventory without duplicate entry.' },
  { title: 'Make smarter decisions', copy: 'Use AI-assisted conversations and clear business reports to move with confidence.' },
];

export function MarketingSite() {
  const [plans, setPlans] = useState<Plan[]>([]);
  const [plansLoading, setPlansLoading] = useState(true);
  const [plansError, setPlansError] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [playing, setPlaying] = useState(true);
  const [demoStep, setDemoStep] = useState(0);

  useEffect(() => {
    let active = true;
    void apiFetchRaw('/api/v1/auth/billing/plans')
      .then(async (response) => {
        if (!response.ok) throw new Error('Pricing is temporarily unavailable.');
        const result: unknown = await response.json();
        if (!Array.isArray(result)) throw new Error('Pricing response was invalid.');
        if (active) setPlans(result as Plan[]);
      })
      .catch(() => {
        if (active) setPlansError(true);
      })
      .finally(() => {
        if (active) setPlansLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!demoOpen || !playing) return;
    const timer = window.setInterval(() => {
      setDemoStep((current) => (current + 1) % demoSteps.length);
    }, 4200);
    return () => window.clearInterval(timer);
  }, [demoOpen, playing]);

  useEffect(() => {
    if (!demoOpen) return;
    function closeOnEscape(event: KeyboardEvent): void {
      if (event.key === 'Escape') setDemoOpen(false);
    }
    window.addEventListener('keydown', closeOnEscape);
    return () => window.removeEventListener('keydown', closeOnEscape);
  }, [demoOpen]);

  function openDemo(): void {
    setDemoStep(0);
    setPlaying(true);
    setDemoOpen(true);
  }

  return (
    <main className="softvisory-site">
      <header className="soft-header">
        <a className="soft-brand" href="/" aria-label="Softvisory home">
          <span className="soft-brand-mark"><span /></span>
          <span className="soft-brand-name">softvisory<small>SOFTWARE THAT MOVES YOU FORWARD</small></span>
        </a>
        <button
          className="soft-mobile-toggle"
          type="button"
          aria-label={mobileMenuOpen ? 'Close menu' : 'Open menu'}
          aria-expanded={mobileMenuOpen}
          onClick={() => setMobileMenuOpen((open) => !open)}
        >
          {mobileMenuOpen ? <X size={20} /> : <Menu size={20} />}
        </button>
        <nav className={`soft-nav ${mobileMenuOpen ? 'is-open' : ''}`} aria-label="Main navigation">
          <a href="#services" onClick={() => setMobileMenuOpen(false)}>Services</a>
          <a href="#solutions" onClick={() => setMobileMenuOpen(false)}>Solutions</a>
          <a href="#pricing" onClick={() => setMobileMenuOpen(false)}>Pricing</a>
          <a href="#about" onClick={() => setMobileMenuOpen(false)}>About</a>
          <a href="#contact" onClick={() => setMobileMenuOpen(false)}>Contact</a>
          <a className="soft-login-link" href="/login">Client sign in <ArrowUpRight size={14} /></a>
          <a className="soft-nav-cta" href="/request-trial">Start free trial <ArrowRight size={15} /></a>
        </nav>
      </header>

      <section className="soft-hero">
        <div className="soft-hero-glow soft-hero-glow-one" />
        <div className="soft-hero-glow soft-hero-glow-two" />
        <div className="soft-hero-content">
          <div className="soft-eyebrow"><span className="soft-eyebrow-dot" /> SOFTWARE BUILT FOR WHAT'S NEXT</div>
          <h1>Make work flow.<br /><span>Make business grow.</span></h1>
          <p className="soft-hero-copy">
            Smart ERP, helpful AI, and custom software that bring your business into focus—so your team can spend less time managing work and more time moving forward.
          </p>
          <div className="soft-hero-actions">
            <a className="soft-button soft-button-primary" href="/request-trial">Start your 15-day free trial <ArrowRight size={17} /></a>
            <button className="soft-button soft-button-quiet" type="button" onClick={openDemo}><CirclePlay size={19} /> Watch product demo</button>
          </div>
          <div className="soft-hero-trust"><ShieldCheck size={16} /><span>Personalized onboarding</span><i /> <span>No payment for your trial</span></div>
        </div>

        <div className="soft-product-stage" aria-label="Preview of the Smart Business ERP dashboard">
          <div className="soft-orbit soft-orbit-a" />
          <div className="soft-orbit soft-orbit-b" />
          <div className="soft-product-window">
            <div className="soft-window-top">
              <span className="soft-window-brand"><span className="soft-mini-mark">sb</span> Smart Business</span>
              <span className="soft-window-user"><span /> Workspace</span>
            </div>
            <div className="soft-window-body">
              <aside className="soft-window-side">
                <span className="soft-side-active"><Layers3 size={13} /> Overview</span>
                <span><ReceiptText size={13} /> Sales</span>
                <span><Boxes size={13} /> Inventory</span>
                <span><Store size={13} /> Workshop</span>
              </aside>
              <div className="soft-window-main">
                <div className="soft-window-heading"><div><small>DEMO WORKSPACE</small><strong>Business overview</strong></div><span>Today⌄</span></div>
                <div className="soft-mini-metrics">
                  <div><small>Sales this month</small><strong>NPR 8.42L</strong><i>↗ 12.8%</i></div>
                  <div><small>Stocked products</small><strong>1,284</strong><i className="soft-metric-neutral">Across 4 categories</i></div>
                  <div><small>Customer credit</small><strong>NPR 2.16L</strong><i className="soft-metric-warn">18 accounts</i></div>
                </div>
                <div className="soft-chart-card"><div><strong>Business pulse</strong><small>Sales & purchases · last 7 days</small></div><div className="soft-chart"><span /><span /><span /><span /><span /><span /><span /></div></div>
                <div className="soft-window-bottom"><span><CheckCircle2 size={12} /> Inventory synced</span><span>Updated just now</span></div>
              </div>
            </div>
          </div>
          <div className="soft-float-card soft-float-stock"><span><Boxes size={14} /></span><div><small>Stock health</small><strong>Looking good</strong></div><i /></div>
          <div className="soft-float-card soft-float-ai"><span><Sparkles size={14} /></span><div><small>Business assistant</small><strong>Ready when you are</strong></div></div>
        </div>
        <a className="soft-scroll-cue" href="#services"><span>Explore what we build</span><ArrowDown size={15} /></a>
      </section>

      <section className="soft-proof-strip" aria-label="Softvisory capabilities">
        <span>ONE PARTNER FOR YOUR DIGITAL OPERATIONS</span>
        <div><Layers3 size={17} /> Business ERP</div><i />
        <div><Bot size={17} /> AI assistants</div><i />
        <div><Code2 size={17} /> Custom software</div>
      </section>

      <section className="soft-section soft-services" id="services">
        <div className="soft-section-heading">
          <span className="soft-kicker">WHAT WE DO</span>
          <h2>Technology that works<br />as hard as you do.</h2>
          <p>From your first digital workflow to a complete business platform, we make the complicated feel simple.</p>
        </div>
        <div className="soft-service-grid">
          <article className="soft-service-card">
            <span className="soft-service-icon service-erp"><Layers3 size={21} /></span>
            <span className="soft-card-number">01 / BUSINESS SYSTEMS</span>
            <h3>ERP for the whole business</h3>
            <p>Bring sales, inventory, purchasing, finance, people, and production together in one dependable workspace.</p>
            <a href="#solutions">Explore ERP <ArrowRight size={15} /></a>
          </article>
          <article className="soft-service-card">
            <span className="soft-service-icon service-ai"><MessageSquareText size={21} /></span>
            <span className="soft-card-number">02 / AI THAT HELPS</span>
            <h3>AI chatbots for business</h3>
            <p>Give customers quick answers and help teams find information, qualify enquiries, and handle repetitive tasks.</p>
            <a href="#contact">Talk about AI <ArrowRight size={15} /></a>
          </article>
          <article className="soft-service-card">
            <span className="soft-service-icon service-dev"><Code2 size={21} /></span>
            <span className="soft-card-number">03 / BUILT FOR YOU</span>
            <h3>Custom software & apps</h3>
            <p>Get a focused web or mobile application shaped around your processes, integrations, and next stage of growth.</p>
            <a href="#contact">Discuss a project <ArrowRight size={15} /></a>
          </article>
        </div>
      </section>

      <section className="soft-solutions" id="solutions">
        <div className="soft-solutions-copy">
          <span className="soft-kicker soft-kicker-light">A BETTER WAY TO RUN OPERATIONS</span>
          <h2>From the first order<br />to the final report.</h2>
          <p>Know what is happening across your business without chasing spreadsheets, messages, and disconnected tools.</p>
          <a className="soft-button soft-button-light" href="/request-trial">See it in your business <ArrowRight size={16} /></a>
        </div>
        <div className="soft-solution-list">
          {[
            ['01', 'Sell and serve', 'Quotes, invoices, customers, credit, and clear payment tracking.'],
            ['02', 'Buy and stock', 'Purchases, suppliers, stock movements, and smarter replenishment.'],
            ['03', 'Build and deliver', 'Production, material use, labour costs, and finished goods.'],
            ['04', 'Understand and improve', 'Connected reports and AI assistance to spot what needs attention.'],
          ].map(([number, title, copy]) => (
            <article key={number}><span>{number}</span><div><h3>{title}</h3><p>{copy}</p></div><ChevronRight size={17} /></article>
          ))}
        </div>
      </section>

      <section className="soft-pricing soft-section" id="pricing">
        <div className="soft-section-heading soft-section-heading-center">
          <span className="soft-kicker">CLEAR, BUSINESS-READY PLANS</span>
          <h2>Start small. Scale with confidence.</h2>
          <p>Choose the right workspace for your team. Every trial includes 15 days to explore before you decide.</p>
        </div>
        {plansLoading ? (
          <div className="soft-pricing-note" role="status">Loading current plans…</div>
        ) : plans.length > 0 ? (
          <div className="soft-plan-grid">
            {plans.map((plan, index) => (
              <article className={`soft-plan-card ${index === 1 ? 'soft-plan-featured' : ''}`} key={plan.code}>
                {index === 1 && <span className="soft-plan-ribbon">POPULAR CHOICE</span>}
                <span className="soft-plan-name">{plan.name}</span>
                <p>For businesses ready to bring their operations together.</p>
                <div className="soft-plan-price"><strong>{formatNpr(plan.monthly_price_npr)}</strong><span>/ month</span></div>
                <div className="soft-plan-seats">{plan.max_users} team member{plan.max_users === 1 ? '' : 's'} included</div>
                <ul>
                  {(plan.features ?? []).filter((feature) => feature.enabled !== false).slice(0, 5).map((feature) => (
                    <li key={feature.code}><Check size={15} />{feature.name}</li>
                  ))}
                  <li><Check size={15} />15-day free trial</li>
                </ul>
                <a className={`soft-plan-cta ${index === 1 ? 'is-featured' : ''}`} href="/request-trial">Try this plan <ArrowRight size={15} /></a>
              </article>
            ))}
          </div>
        ) : (
          <div className="soft-pricing-contact">
            <div><span className="soft-service-icon service-erp"><Sparkles size={20} /></span><div><strong>{plansError ? 'Let’s find your right-fit plan.' : 'Plans for the way you work.'}</strong><p>Tell us about your team and we’ll help you choose a setup that fits.</p></div></div>
            <a className="soft-button soft-button-primary" href="mailto:contact.softvisory@gmail.com?subject=Softvisory%20pricing%20enquiry">Get pricing <ArrowRight size={16} /></a>
          </div>
        )}
        <p className="soft-pricing-footnote"><ShieldCheck size={14} /> No payment required to request your 15-day trial. Access begins after workspace approval.</p>
      </section>

      <section className="soft-about" id="about">
        <div className="soft-about-mark"><span className="soft-brand-mark"><span /></span><span>SOFTVISORY<br /><small>YOUR TECHNOLOGY PARTNER</small></span></div>
        <div className="soft-about-copy">
          <span className="soft-kicker">ABOUT SOFTVISORY</span>
          <h2>Good technology should<br />make business feel easier.</h2>
          <p>Softvisory helps businesses turn everyday operational challenges into thoughtful software. We pair practical business understanding with modern engineering to deliver systems your people can actually use.</p>
          <div className="soft-about-values"><span><CheckCircle2 size={16} /> Practical by design</span><span><CheckCircle2 size={16} /> Built around your team</span><span><CheckCircle2 size={16} /> Ready to grow with you</span></div>
        </div>
      </section>

      <section className="soft-contact" id="contact">
        <div><span className="soft-kicker soft-kicker-light">LET’S MAKE YOUR NEXT MOVE</span><h2>Have a business challenge<br />in mind?</h2><p>Tell us what you’re trying to improve. We’ll help you find a practical next step.</p></div>
        <div className="soft-contact-actions">
          <a className="soft-contact-link" href="tel:+9779861544600"><span><Phone size={17} /></span><div><small>CALL US</small><strong>9861544600</strong></div><ArrowUpRight size={16} /></a>
          <a className="soft-contact-link" href="mailto:contact.softvisory@gmail.com"><span><Mail size={17} /></span><div><small>EMAIL US</small><strong>contact.softvisory@gmail.com</strong></div><ArrowUpRight size={16} /></a>
          <button className="soft-button soft-button-light" type="button" onClick={openDemo}><CirclePlay size={17} /> Watch the product demo</button>
        </div>
      </section>

      <footer className="soft-footer">
        <a className="soft-brand" href="/" aria-label="Softvisory home">
          <span className="soft-brand-mark"><span /></span><span className="soft-brand-name">softvisory<small>SOFTWARE THAT MOVES YOU FORWARD</small></span>
        </a>
        <span>Thoughtful software. Better business.</span>
        <div><a href="/login">Client sign in</a><a href="/request-trial">Request a trial</a><a href="mailto:contact.softvisory@gmail.com">Contact</a></div>
        <small>© {new Date().getFullYear()} Softvisory. All rights reserved.</small>
      </footer>

      {demoOpen && (
        <div className="soft-demo-backdrop" role="presentation" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setDemoOpen(false);
        }}>
          <section className="soft-demo-dialog" role="dialog" aria-modal="true" aria-labelledby="soft-demo-title">
            <div className="soft-demo-top"><div><span className="soft-demo-live"><i /> PRODUCT WALKTHROUGH</span><h2 id="soft-demo-title">A clearer view of your business.</h2></div><button type="button" className="soft-demo-close" aria-label="Close demo" onClick={() => setDemoOpen(false)}><X size={20} /></button></div>
            <div className="soft-demo-screen">
              <div className="soft-demo-screen-header"><span className="soft-mini-mark">sb</span><strong>Smart Business</strong><span className="soft-demo-screen-status"><i /> Demo workspace</span></div>
              <div className="soft-demo-screen-content">
                <div className="soft-demo-screen-sidebar"><span className="active"><Layers3 size={14} /> Overview</span><span><ReceiptText size={13} /> Sales</span><span><Boxes size={14} /> Inventory</span><span><Store size={14} /> Workshop</span></div>
                <div className="soft-demo-screen-main">
                  <div className="soft-demo-caption"><small>YOUR BUSINESS, CONNECTED</small><strong>{demoSteps[demoStep].title}</strong><p>{demoSteps[demoStep].copy}</p></div>
                  <div className={`soft-demo-visual demo-scene-${demoStep}`}>
                    {demoStep === 0 && <><div className="demo-stat"><small>Sales this month</small><strong>NPR 8.42L</strong><span>↗ 12.8%</span></div><div className="demo-stat"><small>Stocked products</small><strong>1,284</strong><span>Across 4 categories</span></div><div className="demo-chart"><span /><span /><span /><span /><span /><span /><span /><span /><span /><span /></div></>}
                    {demoStep === 1 && <><div className="demo-order"><span className="demo-order-icon"><ReceiptText size={14} /></span><div><small>ORDER · SO-1084</small><strong>Custom dining set</strong><span>Customer · Maya Home</span></div><b>In production</b></div><div className="demo-order"><span className="demo-order-icon"><Boxes size={14} /></span><div><small>INVENTORY CHECK</small><strong>Oak wood · 24.5 ft³</strong><span>Materials reserved for order</span></div><b className="demo-order-green">Ready</b></div></>}
                    {demoStep === 2 && <><div className="demo-chat-bubble">How did sales do this week?</div><div className="demo-chat-reply"><span><Sparkles size={14} /> Business assistant</span><p>Sales are up <strong>12.8%</strong> from last week. Wardrobes led the increase. Two popular items may need restocking soon.</p></div></>}
                  </div>
                </div>
              </div>
              <div className="soft-demo-controls"><button type="button" onClick={() => setPlaying((current) => !current)} aria-label={playing ? 'Pause demo' : 'Play demo'}>{playing ? <Pause size={15} /> : <Play size={15} />}</button><div className="soft-demo-progress" aria-label={`Demo scene ${demoStep + 1} of ${demoSteps.length}`}>{demoSteps.map((step, index) => <button key={step.title} type="button" aria-label={`Show scene ${index + 1}: ${step.title}`} aria-current={index === demoStep ? 'step' : undefined} onClick={() => { setDemoStep(index); setPlaying(false); }}><span style={{ width: index === demoStep ? '100%' : index < demoStep ? '100%' : '0%' }} /></button>)}</div><span>{String(demoStep + 1).padStart(2, '0')} / {String(demoSteps.length).padStart(2, '0')}</span></div>
            </div>
            <div className="soft-demo-bottom"><span>Explore how a connected workspace could work for your business.</span><a href="mailto:contact.softvisory@gmail.com?subject=Book%20a%20Softvisory%20ERP%20demo">Request a live demo <ArrowRight size={15} /></a></div>
          </section>
        </div>
      )}
    </main>
  );
}

function formatNpr(value: string): string {
  const amount = Number(value);
  if (!Number.isFinite(amount)) return 'Contact us';
  return `NPR ${amount.toLocaleString('en-NP', { maximumFractionDigits: 0 })}`;
}
