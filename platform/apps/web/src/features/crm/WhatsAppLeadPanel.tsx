import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Archive, Copy, Download, MessageCircle, Plus, Printer } from 'lucide-react';
import { apiFetch, errorMessage } from '../../lib/api-client';
import { CustomSelect } from '../../components/controls';
import { showToast } from '../../components/ui-states';

export function normalizeWhatsAppPhone(value: string) {
  let d = value.replace(/\D/g, '');
  if (d.startsWith('00')) d = d.slice(2);
  if (/^0?9[678]\d{8}$/.test(d)) d = `977${d.replace(/^0/, '')}`;
  return d;
}
export const whatsAppLink = (phone: string, message: string, code: string) =>
  `https://wa.me/${normalizeWhatsAppPhone(phone)}?text=${encodeURIComponent(`${message.trim()} [${code}]`)}`;
const channelLabels: Record<string,string> = { facebook:'Facebook', instagram:'Instagram', tiktok:'TikTok', shop:'Shop QR', website:'Website', other:'Other' };
const templates = {
  roman_nepali: (p: string) => `Namaste, malai ${p || 'product'} ko price ra details chahiyo.`,
  english: (p: string) => `Hello, please share the price and details for ${p || 'this product'}.`,
};

export function WhatsAppLeadPanel({ accessToken, businessName, onAddLead }: {
  accessToken: string; businessName?: string;
  onAddLead: (prefill: Record<string, string>) => void;
}) {
  const [shopPhone, setShopPhone] = useState('');
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [form, setForm] = useState({ name: '', channel: 'facebook', product: '', language: 'roman_nepali', message: templates.roman_nepali('') });
  const [qr, setQr] = useState<Record<string, string>>({});
  async function load() {
    try {
      const r = await apiFetch('/api/v1/inventory/crm/whatsapp', { accessToken });
      const b = await r.json(); setShopPhone(b.shopPhone ?? ''); setCampaigns(b.campaigns ?? []);
    } catch (e) { showToast('error', errorMessage(e, 'WhatsApp campaigns could not load.')); }
  }
  useEffect(() => { void load(); }, [accessToken]);
  useEffect(() => {
    campaigns.filter((c) => !c.archived && shopPhone).forEach(async (c) => {
      const url = await QRCode.toDataURL(whatsAppLink(shopPhone, c.message, c.code), { width: 512, margin: 2 });
      setQr((q) => ({ ...q, [c.id]: url }));
    });
  }, [campaigns, shopPhone]);
  async function savePhone() {
    try {
      const r = await apiFetch('/api/v1/inventory/crm/whatsapp/settings', { accessToken, method: 'PATCH', body: JSON.stringify({ shopPhone }) });
      const b = await r.json(); setShopPhone(b.shopPhone); showToast('success', 'Shop WhatsApp number saved.');
    } catch (e) { showToast('error', errorMessage(e, 'Number could not be saved.')); }
  }
  async function create(e: React.FormEvent) {
    e.preventDefault();
    try {
      await apiFetch('/api/v1/inventory/crm/whatsapp/campaigns', { accessToken, method: 'POST', body: JSON.stringify(form) });
      showToast('success', 'WhatsApp campaign saved.'); await load();
    } catch (err) { showToast('error', errorMessage(err, 'Campaign could not be saved.')); }
  }
  async function archive(c: any) {
    await apiFetch(`/api/v1/inventory/crm/whatsapp/campaigns/${c.id}`, { accessToken, method: 'PATCH', body: JSON.stringify({ archived: !c.archived }) });
    await load();
  }
  function poster(c: any) {
    const w = window.open('', '_blank'); if (!w) return;
    w.document.write(`<title>${businessName ?? 'WhatsApp us'}</title><body style="font-family:Arial;text-align:center;padding:40px"><h1>${businessName ?? 'WhatsApp us'}</h1><p>Scan to ask on WhatsApp</p><img src="${qr[c.id]}" width="420"><h2>${c.product || c.name}</h2><p>${c.code}</p><script>print()</script></body>`);
    w.document.close();
  }
  return <section id="whatsapp-lead-links" className="panel whatsapp-leads" aria-label="WhatsApp lead links">
    <header><h2><MessageCircle size={19} /> WhatsApp lead links & QR</h2>
      <span className="manual-badge">Manual capture — no auto leads</span></header>
    <p className="whatsapp-purpose">Create a shareable WhatsApp link or QR for Facebook, Instagram or your shop. Customers tap it and message you with the product already written; then tap <strong>Add lead from WhatsApp</strong> to save them in CRM.</p>
    <div className="whatsapp-phone-row">
      <label>Shop WhatsApp number<input value={shopPhone} onChange={(e) => setShopPhone(e.target.value)} placeholder="e.g. 9812345678" /></label>
      <button type="button" className="secondary-action" onClick={() => void savePhone()}>Save number</button>
    </div>
    <form className="whatsapp-grid" onSubmit={create}>
      <label>Campaign name<input required value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="e.g. Facebook Sofa Offer" /></label>
      <label>Channel<CustomSelect value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
        {Object.entries(channelLabels).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</CustomSelect></label>
      <label>Product<input value={form.product} onChange={(e) => setForm({ ...form, product: e.target.value, message: templates[form.language as keyof typeof templates](e.target.value) })} placeholder="e.g. Sofa" /></label>
      <label>Language<CustomSelect value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value, message: templates[e.target.value as keyof typeof templates](form.product) })}>
        <option value="roman_nepali">Roman Nepali</option><option value="english">English</option></CustomSelect></label>
      <label className="wide">Customer message <small>Prefilled when customer opens WhatsApp</small><textarea value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} /></label>
      <button className="primary-action"><Plus size={16} /> Save campaign</button>
    </form>
    <div className="whatsapp-saved-head"><h3>Saved campaigns</h3><span>{campaigns.length} saved</span></div>
    {campaigns.length===0 && <p className="whatsapp-empty">No campaign yet. Save one above to get its link and QR.</p>}
    <div className="whatsapp-campaigns">{campaigns.map((c) => {
      const link = shopPhone ? whatsAppLink(shopPhone, c.message, c.code) : '';
      return <article key={c.id} className={c.archived ? 'archived' : ''}>
        {qr[c.id] && <img src={qr[c.id]} alt={`QR for ${c.code}`} />}
        <div><strong>{c.name}</strong><small>{c.code} · {channelLabels[c.channel] ?? c.channel} · {c.product || 'General'}{c.archived ? ' · Archived' : ''}</small>
          <code>{link || 'Save shop number first'}</code>
          <div className="whatsapp-actions">
            <button type="button" disabled={!link} onClick={() => { void navigator.clipboard.writeText(link); showToast('success', 'WhatsApp link copied.'); }}><Copy size={14} /> Copy link</button>
            <a href={link || '#'} target="_blank" rel="noreferrer">Test</a>
            {qr[c.id] && <a href={qr[c.id]} download={`${c.code}.png`}><Download size={14} /> QR PNG</a>}
            <button type="button" disabled={!qr[c.id]} onClick={() => poster(c)}><Printer size={14} /> Print poster</button>
            <button type="button" onClick={() => onAddLead({ source: 'whatsapp', product_interest: c.product, notes: `WhatsApp campaign ${c.code} (${channelLabels[c.channel] ?? c.channel})` })}>Add lead from WhatsApp</button>
            <button type="button" onClick={() => void archive(c)}><Archive size={14} /> {c.archived ? 'Restore' : 'Archive'}</button>
          </div></div>
      </article>;
    })}</div>
  </section>;
}
