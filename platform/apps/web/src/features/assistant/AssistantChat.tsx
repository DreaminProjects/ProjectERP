// Chatbot + voice assistant in one conversation. Typed chat and push-to-talk
// voice share the same server pipeline (POST /inventory/draft-actions/parse):
// money/stock commands become a DraftAction confirm/edit card inline, and
// nothing posts until the owner taps Confirm. Read-only questions (stock,
// price, party balance, "aja ko hisab") answer from real data. Deterministic
// parser first; optional server-side AI understanding (env keys never reach
// the browser) only when basic parsing is uncertain. History is localStorage (this browser
// only); drafts themselves live on the server and survive reloads.
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Bot, Check, ChevronDown, Mic, PackagePlus, Pencil, Send, Trash2, User } from 'lucide-react';
import { describeAnswer, listenOnce, speak, speechSupported, VoiceLang, whatsappShareUrl } from './voice';
import { apiFetchRaw, errorMessage, errorMessageFromBody } from '../../lib/api-client';

export interface DraftLine { productId: string; productName?: string; quantity: string; unitCode: string; unitPriceNpr: string }
export interface Draft {
  id: string; intent: string; status: string; transcript: string; language: string; source?: string;
  confidence?: Record<string, number>;
  options?: { unitOptions?: string[]; configuredUnit?: string; productName?: string;
    catalogPriceNpr?: number;
    parties?: { id: string; name: string; partyType: string }[] };
  payload: { partyId?: string; partyName?: string; newParty?: { name: string }; acknowledgedParty?: boolean; acknowledgedQuantity?: boolean;
    paidNpr?: string; amountNpr?: string; lines?: DraftLine[]; name?: string; phone?: string;
    productInterest?: string; expectedAmountNpr?: string };
  posted_ref?: string | null; error_message?: string; created_at: string;
}
interface Candidate { id: string; label: string; score: number }
export interface ChatMessage {
  id: string; role: 'user' | 'assistant'; text: string; source?: 'text' | 'voice';
  draft?: Draft; choices?: { kind: string; candidates: Candidate[]; command: string };
  needsProduct?: { name: string; catalog: { id: string; name: string }[]; command: string;
    intent?: string; partyName?: string; name?: string; phone?: string; productInterest?: string; expectedAmountNpr?: string; quantity?: number; unitCode?: string;
    totalNpr?: number; unitPriceNpr?: number; priceKind?: 'purchase' | 'sale' | 'catalog';
    suggestions?: { id: string; label: string; score: number }[] };
  needsParty?: { name: string; partyType: string;
    parties: { id: string; name: string; partyType: string }[]; command: string };
  suggestions?: string[];
  clarification?: { field: string; productName?: string; requestedUnit?: string;
    options: { label: string; value: string }[]; command: string };
  pendingCommand?: string;
  items?: { label: string; value: string }[];
  summary?: boolean; understanding?: { mode: 'ai' | 'deterministic'; provider?: string };
}
const STORAGE_KEY = 'projecterp-assistant-chat-v2';
const LEGACY_STORAGE_KEY = 'projecterp-assistant-chat-v1';
const money = (n: number) => `Rs. ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const draftTotal = (d: Draft) => (d.payload.lines ?? []).reduce((s, l) => s + Number(l.quantity) * Number(l.unitPriceNpr), 0);
const editable = (d: Draft) => ['proposed', 'edited', 'failed'].includes(d.status);
const uid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now() + Math.random()));

export const SUGGESTIONS = [
  'Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance',
  'Supplier bata 100 bora cement kineko 1 lakh 50 hajar',
  'Ram bata 10 hajar payment payo',
  'Chair kati chha?',
  'Ram ko baki kati chha?',
  'Aja ko hisab',
];

function loadHistory(): ChatMessage[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.slice(-100) : [];
    }
    // Migrate v1 history as text only: stale recovery/draft cards from older
    // builds (e.g. placeholder prices) must not reappear as actionable cards.
    const legacy = localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!legacy) return [];
    const parsed = JSON.parse(legacy);
    if (!Array.isArray(parsed)) return [];
    return parsed.slice(-100).map((message: ChatMessage) => ({
      id: message.id, role: message.role, text: message.text, source: message.source,
    }));
  } catch { return []; }
}

export function AssistantChat({ accessToken, embedded = false, onAiStatus }: {
  accessToken: string;
  embedded?: boolean;
  onAiStatus?: (available: boolean | null) => void;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>(loadHistory);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [lang, setLang] = useState<VoiceLang>('ne-NP');
  const [langOpen, setLangOpen] = useState(false);
  const [aiAvailable, setAiAvailable] = useState<boolean | null>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(messages.slice(-100))); } catch { /* storage full/blocked */ }
    const el = scrollRef.current; if (el && typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight });
  }, [messages]);

  // Refresh draft snapshots from the server on open, so cards confirmed or
  // rejected elsewhere (or before a reload) show their real status.
  const refreshDrafts = useCallback(async () => {
    try {
      const res = await apiFetchRaw('/api/v1/inventory/draft-actions', { headers });
      if (!res.ok) return;
      const drafts: Draft[] = (await res.json()).drafts ?? [];
      const byId = new Map(drafts.map((d) => [d.id, d]));
      setMessages((prev) => prev.map((m) => (m.draft && byId.has(m.draft.id)
        ? { ...m, draft: byId.get(m.draft.id) } : m)));
    } catch { /* offline: keep local snapshots */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);
  useEffect(() => { void refreshDrafts(); }, [refreshDrafts]);

  // Honest AI labelling: server reports booleans only, never keys.
  useEffect(() => {
    let cancelled = false;
    apiFetchRaw('/api/v1/inventory/draft-actions/chat-status', { headers })
      .then(async (res) => {
        if (!cancelled && res.ok) {
          const available = Boolean((await res.json()).available);
          setAiAvailable(available);
          onAiStatus?.(available);
        }
      })
      .catch(() => { if (!cancelled) { setAiAvailable(false); onAiStatus?.(false); } });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  const say = (text: string, extra: Partial<ChatMessage> = {}) =>
    setMessages((prev) => [...prev, { id: uid(), role: 'assistant', text, ...extra }]);
  const replaceDraft = (draft: Draft) =>
    setMessages((prev) => prev.map((m) => (m.draft?.id === draft.id ? { ...m, draft } : m)));

  async function send(command: string, source: 'text' | 'voice',
    selected?: { selectedProductId?: string; selectedPartyId?: string; selectedUnitCode?: string }) {
    const text = command.trim();
    if (!text || busy) return;
    if (!selected) {
      setMessages((prev) => [...prev, { id: uid(), role: 'user', text, source }]);
    }
    setBusy(true);
    try {
      // Multi-turn context: the newest open draft travels with the message
      // so "tyo 2 ota gar" / "confirm gara" act on it server-side.
      const open = [...messages].reverse().find((m) => m.draft && editable(m.draft))?.draft;
      const pendingCommand = [...messages].reverse()
        .find((m) => m.role === 'assistant')?.pendingCommand;
      const res = await apiFetchRaw('/api/v1/inventory/draft-actions/parse', {
        method: 'POST', headers,
        body: JSON.stringify({ transcript: text, source, idempotencyKey: uid(),
          ...(open && !selected ? { pendingDraftId: open.id } : {}),
          ...(pendingCommand && !selected ? { pendingCommand } : {}), ...selected }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        say(errorMessageFromBody(data, 'Could not understand that. Try one of the examples below.', res.status));
        return;
      }
      if (data.clarification) {
        say(data.reply || 'Tap one option — nothing is posted yet.',
          { understanding: data.understanding, pendingCommand: data.pendingCommand,
            clarification: { ...data.clarification, command: text } });
        return;
      }
      if (data.needsProduct) {
        say(data.reply || `I could not match "${data.needsProduct.name || 'that product'}" to your catalog. Create it, pick an existing product, or edit the name — nothing is posted yet.`,
          { understanding: data.understanding,
            needsProduct: { ...data.needsProduct, command: text } });
        return;
      }
      if (data.needsParty) {
        say(data.reply || 'Customer/supplier match bhayena — naya banaune, chhanne, wa naam sachyaune?',
          { understanding: data.understanding,
            needsParty: { ...data.needsParty, command: text } });
        return;
      }
      if (data.needsChoice) {
        say(`Which ${data.needsChoice} did you mean? Tap one — I will not guess.`,
          { understanding: data.understanding,
            choices: { kind: data.needsChoice, candidates: data.candidates ?? [], command: text } });
        return;
      }
      if (data.draft && ['confirm_draft', 'cancel_draft', 'edit_draft'].includes(data.intent)) {
        replaceDraft(data.draft);
        say(data.reply || 'Huncha.', { understanding: data.understanding,
          suggestions: data.suggestions });
        if (source === 'voice') speak(data.reply || 'Huncha.', lang);
        return;
      }
      if (data.answer) {
        const answer = data.reply || describeAnswer(data.intent, data.answer);
        say(answer, { summary: data.intent === 'daily_summary', understanding: data.understanding,
          items: answerItems(data.intent, data.answer), suggestions: data.suggestions,
          pendingCommand: data.pendingCommand });
        if (source === 'voice') speak(answer, lang);
      } else if (data.intent && !data.draft) {
        say(data.reply || (data.warnings ?? []).join(' ') || 'Tyo data ma bhettiyena.',
          { understanding: data.understanding, suggestions: data.suggestions,
            pendingCommand: data.pendingCommand });
        if (source === 'voice' && data.reply) speak(data.reply, lang);
      }
      if (data.draft) {
        const warnings = (data.warnings ?? []).join(' ');
        say(`Draft ready — card check garera Confirm garnus, wa "confirm gara" bhannus. Ahile kei post bhayeko chhaina.${warnings ? ` ${warnings}` : ''}`,
          { draft: data.draft, understanding: data.understanding });
        if (source === 'voice') speak('Draft ready. Check the card, then confirm.', lang);
      }
    } catch {
      say('Network error — nothing was posted. Check the connection and send again.');
    } finally { setBusy(false); }
  }

  async function editDraft(draft: Draft, payload: Draft['payload']) {
    const res = await apiFetchRaw(`/api/v1/inventory/draft-actions/${draft.id}`, {
      method: 'PATCH', headers, body: JSON.stringify({ payload }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { say(errorMessageFromBody(data, 'Edit was not saved. Check the numbers.', res.status)); return; }
    replaceDraft(data.draft);
  }
  async function editLine(draft: Draft, index: number,
    field: 'quantity' | 'unitPriceNpr' | 'unitCode', value: string) {
    const lines = (draft.payload.lines ?? []).map((l, i) => (i === index ? { ...l, [field]: value } : l));
    await editDraft(draft, { ...draft.payload, lines });
  }

  async function act(draft: Draft, action: 'confirm' | 'reject') {
    setBusy(true);
    try {
      const res = await apiFetchRaw(`/api/v1/inventory/draft-actions/${draft.id}/${action}`, { method: 'POST', headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        say(errorMessageFromBody(data, 'Action failed. Draft kept for review — nothing extra was posted.', res.status));
        await refreshDrafts();
        return;
      }
      replaceDraft(data.draft);
      const msg = action === 'confirm'
        ? `Posted. Reference ${data.draft.posted_ref}.` : 'Draft cancelled. Nothing was posted.';
      say(msg); speak(msg, lang);
    } catch { say('Network error. The draft is unchanged — try again.'); }
    finally { setBusy(false); }
  }

  async function listen() {
    setListening(true); setInterim('');
    try {
      const text = await listenOnce(lang, setInterim);
      setInterim('');
      await send(text, 'voice');
    } catch (e) {
      say(errorMessage(e, 'Speech recognition failed. Type the command instead.'));
    } finally { setListening(false); setInterim(''); }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input; setInput('');
    void send(text, 'text');
  }

  return (
    <section className={`assistant-chat ${embedded ? 'assistant-chat-embedded' : ''}`} aria-label="Business assistant chat and voice">
      <div className="assistant-chat-head">
        {!embedded && (
          <div>
            <h2>Assistant — chat &amp; voice</h2>
            <p>Type or speak in Nepali, English or mixed. Sales, purchases and payments become a
              draft card first — nothing posts until you Confirm.</p>
            {aiAvailable !== null && <p className="assistant-ai-status">
              {aiAvailable
                ? 'AI understanding: on — free-form phrasing works; figures still come from your data.'
                : 'AI understanding: off — standard commands still work.'}</p>}
          </div>
        )}
        {embedded && (
          <p className="assistant-embedded-intro">
            Type or speak in Nepali, English or mixed. Nothing posts until you Confirm.
          </p>
        )}
        <div className="assistant-chat-tools">
          <div className="assistant-lang">
            <span id="assistant-lang-label">Voice language</span>
            <button type="button" className="assistant-lang-button" aria-haspopup="listbox" aria-expanded={langOpen}
              aria-labelledby="assistant-lang-label" onClick={() => setLangOpen((open) => !open)}>
              {lang === 'ne-NP' ? 'Nepali (mixed)' : 'English'} <ChevronDown size={15} />
            </button>
            {langOpen && (
              <div className="assistant-lang-menu" role="listbox" aria-label="Voice language">
                {([['ne-NP', 'Nepali (mixed)'], ['en-US', 'English']] as [VoiceLang, string][]).map(([value, label]) => (
                  <button key={value} type="button" role="option" aria-selected={lang === value}
                    onClick={() => { setLang(value); setLangOpen(false); }}>
                    {label}{lang === value && <Check size={15} />}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button type="button" className="assistant-clear" aria-label="Clear chat history"
            onClick={() => { setMessages([]); try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ } }}>
            <Trash2 size={15} /> Clear
          </button>
        </div>
      </div>

      <div className="assistant-messages" ref={scrollRef} aria-live="polite">
        {messages.length === 0 && (
          <div className="assistant-msg assistant">
            <Bot size={16} aria-hidden />
            <p>Namaste! Ask me “Chair kati chha?”, “Ram ko baki kati chha?” or “Aja ko hisab” —
              or tell me a sale: “Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance”.</p>
          </div>
        )}
        {messages.map((m) => (
          <div key={m.id} className={`assistant-msg ${m.role}`}>
            {m.role === 'assistant' ? <Bot size={16} aria-hidden /> : <User size={16} aria-hidden />}
            <div className="assistant-msg-body">
              <p>{m.text}{m.source === 'voice' && m.role === 'user' ? ' (voice)' : ''}</p>
              {m.role === 'assistant' && m.understanding && (
                <p className="assistant-understanding">
                  {m.understanding.mode === 'ai'
                    ? `AI understood${m.understanding.provider ? ` (${m.understanding.provider})` : ''} — check before confirming`
                    : 'Basic parser'}</p>)}
              {m.summary && (
                <p><a href={whatsappShareUrl(m.text)} target="_blank" rel="noreferrer">
                  Share daily summary on WhatsApp</a> (you choose the recipient — nothing sends automatically)</p>
              )}
              {m.choices && (
                <div className="assistant-choices">
                  {m.choices.candidates.map((c) => (
                    <button key={c.id} type="button" disabled={busy}
                      onClick={() => void send(m.choices!.command, 'text',
                        m.choices!.kind === 'product' ? { selectedProductId: c.id } : { selectedPartyId: c.id })}>
                      {c.label} ({Math.round(c.score * 100)}%)
                    </button>
                  ))}
                </div>
              )}
              {m.clarification && (
                <div className="assistant-choices" aria-label={`Choose ${m.clarification.field}`}>
                  {m.clarification.options.map((option) => (
                    <button key={option.value} type="button" disabled={busy}
                      onClick={() => void send(m.clarification!.command, 'text',
                        { selectedUnitCode: option.value })}>
                      {option.label}
                    </button>
                  ))}
                </div>
              )}
              {m.items && m.items.length > 0 && (
                <ul className="assistant-answer-list">
                  {m.items.map((item, i) => (
                    <li key={i}><span>{item.label}</span><strong>{item.value}</strong></li>
                  ))}
                </ul>
              )}
              {m.suggestions && m.suggestions.length > 0 && (
                <div className="assistant-choices assistant-suggestions">
                  {m.suggestions.map((suggestion) => (
                    <button key={suggestion} type="button" disabled={busy}
                      onClick={() => void send(suggestion, 'text')}>{suggestion}</button>
                  ))}
                </div>
              )}
              {m.needsParty && (
                <PartyRecovery needsParty={m.needsParty} busy={busy} headers={headers}
                  onPick={(id) => void send(m.needsParty!.command, 'text', { selectedPartyId: id })}
                  onCreated={(name) => say(`"${name}" ${m.needsParty!.partyType} banayo. Aba feri bhannus — jastai "${name} ko baki kati chha?"`)}
                  onEditName={() => setInput(m.needsParty!.command)} />
              )}
              {m.needsProduct && (
                <ProductRecovery needsProduct={m.needsProduct} busy={busy} headers={headers}
                  onPick={(id) => void send(m.needsProduct!.command, 'text', { selectedProductId: id })}
                  onEditName={() => setInput(m.needsProduct!.command)} />
              )}
              {m.draft && <DraftCard draft={m.draft} busy={busy}
                onConfirm={() => void act(m.draft!, 'confirm')}
                onReject={() => void act(m.draft!, 'reject')}
                onEditLine={(i, f, v) => void editLine(m.draft!, i, f, v)}
                onEditDraft={(payload) => void editDraft(m.draft!, payload)}
                onEditName={() => setInput(m.draft!.transcript)} />}
            </div>
          </div>
        ))}
        {interim && <p className="assistant-interim">Listening: “{interim}”</p>}
        {busy && <p className="assistant-interim">Working…</p>}
      </div>

      <div className="assistant-chips" aria-label="Example commands">
        {SUGGESTIONS.map((s) => (
          <button key={s} type="button" disabled={busy} onClick={() => void send(s, 'text')}>{s}</button>
        ))}
      </div>

      <form className="assistant-input" onSubmit={onSubmit}>
        <label className="assistant-input-label" htmlFor="assistant-command">Message the assistant</label>
        <input id="assistant-command" value={input} onChange={(e) => setInput(e.target.value)}
          placeholder="Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance" autoComplete="off" />
        <button type="button" className="assistant-mic" disabled={listening || busy || !speechSupported()}
          aria-label={listening ? 'Listening' : 'Push to talk'} onClick={() => void listen()}>
          <Mic size={17} /> {listening ? 'Listening…' : 'Push to talk'}
        </button>
        <button type="submit" className="assistant-send" disabled={busy || !input.trim()}>
          <Send size={17} /> Send
        </button>
      </form>
      {!speechSupported() && <p className="assistant-note">
        Voice input is not available in this browser — typing works fully. Chrome/Edge support push-to-talk.</p>}
    </section>
  );
}

// Structured list rendering for agent read-only answers (low stock,
// top udharo, recent records, daily summary) inside the panel.
function answerItems(intent: string, answer: any): { label: string; value: string }[] | undefined {
  if (!answer) return undefined;
  if (intent === 'daily_summary') return [
    { label: 'Sales today', value: money(Number(answer.sales_today_npr ?? 0)) },
    { label: 'Purchases today', value: money(Number(answer.purchases_today_npr ?? 0)) },
    { label: 'Cash in', value: money(Number(answer.cash_in_today_npr ?? 0)) },
    { label: 'Cash out', value: money(Number(answer.cash_out_today_npr ?? 0)) },
    { label: 'Customer udharo', value: money(Number(answer.customer_credit_npr ?? 0)) },
    { label: 'Low stock products', value: String(answer.low_stock_products ?? 0) },
  ];
  if (Array.isArray(answer.items)) return answer.items.map((item: any) => ({
    label: item.productName ?? item.name ?? item.partyName ?? 'Item',
    value: item.quantity !== undefined ? `${item.quantity} ${item.unitCode ?? ''}`.trim()
      : item.balanceNpr !== undefined && intent === 'top_udharo' ? money(Number(item.balanceNpr))
      : item.totalNpr !== undefined
        ? `${item.transactionType === 'sale' ? 'Bikri' : 'Kharid'} ${money(Number(item.totalNpr))}`
        : '',
  }));
  return undefined;
}

function ProductRecovery({ needsProduct, busy, headers, onPick, onEditName }: {
  needsProduct: NonNullable<ChatMessage['needsProduct']>;
  busy: boolean; headers: Record<string, string>;
  onPick: (productId: string) => void; onEditName: () => void;
}) {
  const isPurchase = needsProduct.priceKind === 'purchase'
    || needsProduct.intent === 'record_purchase';
  const [name, setName] = useState(needsProduct.name);
  const [unit, setUnit] = useState(needsProduct.unitCode || 'pcs');
  // Prefill only from the current message (unit price derived from its
  // stated total) — never an example/stale amount.
  const [price, setPrice] = useState(
    needsProduct.unitPriceNpr !== undefined ? String(needsProduct.unitPriceNpr) : '');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  async function create() {
    if (!name.trim() || creating) return;
    setCreating(true); setError('');
    try {
      const sku = name.trim().toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40)
        || `ITEM-${Date.now()}`;
      const res = await apiFetchRaw('/api/v1/catalog/products', {
        method: 'POST', headers,
        body: JSON.stringify({ sku, name: name.trim(), category: 'General', description: '',
          baseUnitCode: unit.trim() || 'pcs',
          salePriceNpr: isPurchase ? '0' : price || '0',
          expectedCostNpr: isPurchase ? price || '0' : '0' }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(errorMessageFromBody(data, 'Product could not be created.', res.status));
      onPick(data.id ?? data.product?.id);
    } catch (cause) {
      setError(errorMessage(cause, 'Product could not be created.'));
    } finally { setCreating(false); }
  }
  return (
    <div className="assistant-recovery">
      {needsProduct.suggestions && needsProduct.suggestions.length > 0 && (
        <div className="assistant-recovery-pick">
          <span>Did you mean:</span>
          <div className="assistant-choices">
            {needsProduct.suggestions.map((item) => (
              <button key={item.id} type="button" disabled={busy} onClick={() => onPick(item.id)}>
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}
      {needsProduct.totalNpr !== undefined && needsProduct.quantity !== undefined && (
        <p className="assistant-recovery-note">
          {needsProduct.partyName ? `${needsProduct.partyName} · ` : ''}
          {needsProduct.quantity} {needsProduct.unitCode || 'pcs'} · total {money(needsProduct.totalNpr)}
          {needsProduct.unitPriceNpr !== undefined
            ? ` (${money(needsProduct.unitPriceNpr)} each — edit if that was per piece)` : ''}
        </p>
      )}
      <div className="assistant-recovery-create">
        <label>New product name
          <input placeholder="e.g. Sofa 4 seated pink" value={name} onChange={(e) => setName(e.target.value)} aria-label="New product name" />
        </label>
        <label>Unit
          <input placeholder="e.g. piece" value={unit} onChange={(e) => setUnit(e.target.value)} aria-label="Product unit" />
        </label>
        <div className="assistant-choices" aria-label="Choose product unit">
          {['piece', 'set', 'box', 'bag', 'kg', 'sqft'].map((option) => (
            <button key={option} type="button" disabled={busy || creating}
              aria-pressed={unit === option} onClick={() => setUnit(option)}>{option}</button>
          ))}
        </div>
        <label>{isPurchase ? 'Purchase price (NPR per unit)'
          : needsProduct.priceKind === 'catalog' ? 'Sale price (NPR, optional)' : 'Sale price (NPR)'}
          <input value={price} onChange={(e) => setPrice(e.target.value)} inputMode="decimal"
            aria-label={isPurchase ? 'Purchase price in NPR' : 'Sale price in NPR'}
            placeholder="Enter price" />
        </label>
        <button type="button" className="assistant-confirm" disabled={busy || creating || !name.trim()} onClick={() => void create()}>
          <PackagePlus size={15} /> {creating ? 'Creating…' : 'Create & continue'}
        </button>
      </div>
      {error && <p role="alert" className="assistant-recovery-error">{error}</p>}
      {needsProduct.catalog.length > 0 && (
        <div className="assistant-recovery-pick">
          <span>Or pick from your catalog:</span>
          <div className="assistant-choices">
            {needsProduct.catalog.slice(0, 12).map((item) => (
              <button key={item.id} type="button" disabled={busy} onClick={() => onPick(item.id)}>{item.name}</button>
            ))}
          </div>
        </div>
      )}
      <button type="button" className="assistant-recovery-edit" onClick={onEditName}>
        <Pencil size={14} /> Edit the name and resend
      </button>
    </div>
  );
}


function PartyRecovery({ needsParty, busy, headers, onPick, onCreated, onEditName }: {
  needsParty: { name: string; partyType: string;
    parties: { id: string; name: string; partyType: string }[]; command: string };
  busy: boolean; headers: Record<string, string>;
  onPick: (partyId: string) => void; onCreated: (name: string) => void; onEditName: () => void;
}) {
  const [name, setName] = useState(needsParty.name);
  const [phone, setPhone] = useState('');
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState('');
  async function create() {
    if (!name.trim() || creating) return;
    setCreating(true); setError('');
    try {
      const res = await apiFetchRaw('/api/v1/inventory/parties', {
        method: 'POST', headers,
        body: JSON.stringify({ type: needsParty.partyType, name: name.trim(), phone: phone.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(errorMessageFromBody(data, 'Party could not be created.', res.status));
      onCreated(name.trim());
    } catch (cause) {
      setError(errorMessage(cause, 'Party could not be created.'));
    } finally { setCreating(false); }
  }
  return (
    <div className="assistant-recovery">
      <div className="assistant-recovery-create">
        <label>{needsParty.partyType === 'supplier' ? 'New supplier name' : 'New customer name'}
          <input placeholder="e.g. Ram Sharma" value={name} onChange={(e) => setName(e.target.value)} aria-label="New party name" />
        </label>
        <label>Phone (optional)
          <input placeholder="e.g. 98XXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} aria-label="Party phone" inputMode="tel" />
        </label>
        <button type="button" className="assistant-confirm" disabled={busy || creating || !name.trim()}
          onClick={() => void create()}>
          <PackagePlus size={15} /> {creating ? 'Creating…' : 'Create & continue'}
        </button>
      </div>
      {error && <p role="alert" className="assistant-recovery-error">{error}</p>}
      {needsParty.parties.length > 0 && (
        <div className="assistant-recovery-pick">
          <span>Or pick from your list:</span>
          <div className="assistant-choices">
            {needsParty.parties.slice(0, 12).map((item) => (
              <button key={item.id} type="button" disabled={busy} onClick={() => onPick(item.id)}>
                {item.name} ({item.partyType})
              </button>
            ))}
          </div>
        </div>
      )}
      <button type="button" className="assistant-recovery-edit" onClick={onEditName}>
        <Pencil size={14} /> Edit the name and resend
      </button>
    </div>
  );
}

function DraftCard({ draft, busy, onConfirm, onReject, onEditLine, onEditDraft, onEditName }: {
  draft: Draft; busy: boolean;
  onConfirm: () => void; onReject: () => void;
  onEditLine: (index: number, field: 'quantity' | 'unitPriceNpr' | 'unitCode', value: string) => void;
  onEditDraft: (payload: Draft['payload']) => void;
  onEditName: () => void;
}) {
  const t = draftTotal(draft);
  const paid = Number(draft.payload.paidNpr ?? draft.payload.amountNpr ?? 0);
  const canEdit = editable(draft);
  const unsure = Object.entries(draft.confidence ?? {}).filter(([, v]) => v < 0.8);
  return (
    <article className="assistant-draft" aria-label={`${draft.intent.replace('_', ' ')} draft, ${draft.status}`}>
      <header><strong>{draft.intent.replace('_', ' ')}</strong><span>{draft.status}</span></header>
      {unsure.length > 0 && canEdit && (
        <p className="assistant-draft-warn">Check carefully: {unsure.map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')}
          {' '}— tap an option below or edit the card. Confirm stays blocked until quantity/party are chosen.</p>)}
      {canEdit && draft.payload.lines?.[0] && (
        <div className="assistant-draft-options">
          {(draft.confidence?.quantity ?? 1) < 0.8 && (
            <div>
              <span>Quantity kati?</span>
              <div className="assistant-choices" aria-label="Choose quantity">
                {[1, 2, 3, 5, 10].map((qty) => (
                  <button key={qty} type="button" disabled={busy}
                    onClick={() => {
                      const line = draft.payload.lines![0];
                      const total = Number(line.quantity) * Number(line.unitPriceNpr);
                      const lines = draft.payload.lines!.map((item, i) => i === 0
                        ? { ...item, quantity: String(qty),
                            unitPriceNpr: String(Math.round((total / qty) * 100) / 100) } : item);
                      onEditDraft({ ...draft.payload, lines, acknowledgedQuantity: true });
                    }}>{qty} {draft.payload.lines![0].unitCode}</button>
                ))}
              </div>
            </div>
          )}
          {(draft.options?.unitOptions?.length ?? 0) > 1 && (
            <div>
              <span>Unit chhannus:</span>
              <div className="assistant-choices" aria-label="Choose configured unit">
                {draft.options!.unitOptions!.map((unit) => (
                  <button key={unit} type="button" disabled={busy}
                    aria-pressed={draft.payload.lines![0].unitCode === unit}
                    onClick={() => onEditLine(0, 'unitCode', unit)}>{unit}</button>
                ))}
              </div>
            </div>
          )}
          {(draft.confidence?.party ?? 1) < 0.8 && draft.payload.partyName && (
            <div>
              <span>Party sahi ho?</span>
              <div className="assistant-choices" aria-label="Choose party">
                <button type="button" disabled={busy}
                  onClick={() => onEditDraft({ ...draft.payload, acknowledgedParty: true })}>
                  Use {draft.payload.partyName} (new)
                </button>
                {(draft.options?.parties ?? []).slice(0, 6).map((party) => (
                  <button key={party.id} type="button" disabled={busy}
                    onClick={() => {
                      const { newParty: _newParty, ...rest } = draft.payload;
                      onEditDraft({ ...rest, partyId: party.id, partyName: party.name,
                        acknowledgedParty: true });
                    }}>{party.name}</button>
                ))}
                <button type="button" disabled={busy} onClick={onEditName}>Edit name</button>
              </div>
            </div>
          )}
          {!(Number(draft.payload.lines[0].unitPriceNpr) > 0) && (
            <div>
              <span>Amount chahiyo:</span>
              <div className="assistant-choices" aria-label="Choose amount">
                {Boolean(draft.options?.catalogPriceNpr) && (
                  <button type="button" disabled={busy}
                    onClick={() => onEditLine(0, 'unitPriceNpr', String(draft.options!.catalogPriceNpr))}>
                    Use catalog price {money(draft.options!.catalogPriceNpr!)}
                  </button>
                )}
                <button type="button" disabled={busy} onClick={onEditName}>Edit amount and resend</button>
              </div>
            </div>
          )}
        </div>
      )}
      <p className="assistant-draft-party">{draft.payload.partyName || draft.payload.newParty?.name || draft.payload.name || 'Party'}</p>
      {draft.intent === 'create_lead' && <p>Lead{draft.payload.phone ? ` · ${draft.payload.phone}` : ''}{draft.payload.productInterest ? ` · ${draft.payload.productInterest}` : ''}{draft.payload.expectedAmountNpr ? ` · Expected ${money(Number(draft.payload.expectedAmountNpr))}` : ''}</p>}
      {(draft.payload.lines ?? []).map((line, i) => (
        <div key={i} className="assistant-draft-line">
          <span>{line.productName || line.productId}</span>
          <input placeholder="e.g. 5" aria-label="Quantity" defaultValue={line.quantity} disabled={!canEdit} inputMode="decimal"
            onBlur={(e) => e.target.value !== line.quantity && onEditLine(i, 'quantity', e.target.value)} />
          <span>{line.unitCode} × Rs.</span>
          <input placeholder="e.g. 65000" aria-label="Unit price" defaultValue={line.unitPriceNpr} disabled={!canEdit} inputMode="decimal"
            onBlur={(e) => e.target.value !== line.unitPriceNpr && onEditLine(i, 'unitPriceNpr', e.target.value)} />
          <span>= {money(Number(line.quantity) * Number(line.unitPriceNpr))}</span>
        </div>
      ))}
      {draft.payload.lines && <p>Total {money(t)} · Paid {money(paid)} · Balance (udharo) {money(t - paid)}</p>}
      {draft.payload.amountNpr && <p>Payment {money(Number(draft.payload.amountNpr))}</p>}
      {draft.error_message && <p role="alert">{draft.error_message}</p>}
      {draft.status === 'posted' && <p>Posted. Reference {draft.posted_ref}</p>}
      {draft.status === 'rejected' && <p>Cancelled — nothing was posted.</p>}
      {canEdit && (
        <div className="assistant-draft-actions">
          <button type="button" className="assistant-confirm" disabled={busy} onClick={onConfirm}>Confirm &amp; post</button>
          <button type="button" disabled={busy} onClick={onReject}>Cancel draft</button>
          <span>or say/type “hoina, 18 ota” to correct</span>
        </div>
      )}
    </article>
  );
}
