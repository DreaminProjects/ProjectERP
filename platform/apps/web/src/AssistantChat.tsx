// Chatbot + voice assistant in one conversation. Typed chat and push-to-talk
// voice share the same server pipeline (POST /inventory/draft-actions/parse):
// money/stock commands become a DraftAction confirm/edit card inline, and
// nothing posts until the owner taps Confirm. Read-only questions (stock,
// price, party balance, "aja ko hisab") answer from real data. Deterministic
// parser first; optional server-side AI understanding (env keys never reach
// the browser) only when basic parsing is uncertain. History is localStorage (this browser
// only); drafts themselves live on the server and survive reloads.
import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { Bot, Mic, Send, Trash2, User } from 'lucide-react';
import { describeAnswer, listenOnce, parseVoiceEdit, speak, speechSupported, VoiceLang, whatsappShareUrl } from './voice';

export interface DraftLine { productId: string; productName?: string; quantity: string; unitCode: string; unitPriceNpr: string }
export interface Draft {
  id: string; intent: string; status: string; transcript: string; language: string; source?: string;
  confidence?: Record<string, number>;
  payload: { partyName?: string; newParty?: { name: string }; paidNpr?: string; amountNpr?: string; lines?: DraftLine[] };
  posted_ref?: string | null; error_message?: string; created_at: string;
}
interface Candidate { id: string; label: string; score: number }
export interface ChatMessage {
  id: string; role: 'user' | 'assistant'; text: string; source?: 'text' | 'voice';
  draft?: Draft; choices?: { kind: string; candidates: Candidate[]; command: string };
  summary?: boolean; understanding?: { mode: 'ai' | 'deterministic'; provider?: string };
}
const STORAGE_KEY = 'projecterp-assistant-chat-v1';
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
    const parsed = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.slice(-100) : [];
  } catch { return []; }
}

export function AssistantChat({ accessToken }: { accessToken: string }) {
  const [messages, setMessages] = useState<ChatMessage[]>(loadHistory);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [lang, setLang] = useState<VoiceLang>('ne-NP');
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
      const res = await fetch('/api/v1/inventory/draft-actions', { headers });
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
    fetch('/api/v1/inventory/draft-actions/chat-status', { headers })
      .then(async (res) => { if (!cancelled && res.ok) setAiAvailable(Boolean((await res.json()).available)); })
      .catch(() => { if (!cancelled) setAiAvailable(false); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);

  const say = (text: string, extra: Partial<ChatMessage> = {}) =>
    setMessages((prev) => [...prev, { id: uid(), role: 'assistant', text, ...extra }]);
  const replaceDraft = (draft: Draft) =>
    setMessages((prev) => prev.map((m) => (m.draft?.id === draft.id ? { ...m, draft } : m)));

  async function send(command: string, source: 'text' | 'voice',
    selected?: { selectedProductId?: string; selectedPartyId?: string }) {
    const text = command.trim();
    if (!text || busy) return;
    if (!selected) {
      setMessages((prev) => [...prev, { id: uid(), role: 'user', text, source }]);
    }
    setBusy(true);
    try {
      // A spoken/typed correction applies to the newest open draft card.
      const open = [...messages].reverse().find((m) => m.draft && editable(m.draft))?.draft;
      const edit = !selected && open ? parseVoiceEdit(text) : null;
      if (edit && open) { await applyEdit(open, edit.field, edit.value); return; }

      const res = await fetch('/api/v1/inventory/draft-actions/parse', {
        method: 'POST', headers,
        body: JSON.stringify({ transcript: text, source, idempotencyKey: uid(), ...selected }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        say(data.message ?? 'Could not understand that. Try one of the examples below.');
        return;
      }
      if (data.needsChoice) {
        say(`Which ${data.needsChoice} did you mean? Tap one — I will not guess.`,
          { understanding: data.understanding,
            choices: { kind: data.needsChoice, candidates: data.candidates ?? [], command: text } });
        return;
      }
      if (data.answer) {
        const answer = describeAnswer(data.intent, data.answer);
        say(answer, { summary: data.intent === 'daily_summary', understanding: data.understanding });
        if (source === 'voice') speak(answer, lang);
      } else if (data.intent && !data.draft) {
        say(data.reply || (data.warnings ?? []).join(' ') || 'I could not find that in your data yet.',
          { understanding: data.understanding });
      }
      if (data.draft) {
        const warnings = (data.warnings ?? []).join(' ');
        say(`Draft ready — check the card and Confirm to post. Nothing is posted yet.${warnings ? ` ${warnings}` : ''}`,
          { draft: data.draft, understanding: data.understanding });
        if (source === 'voice') speak('Draft ready. Check the card, then confirm.', lang);
      }
    } catch {
      say('Network error — nothing was posted. Check the connection and send again.');
    } finally { setBusy(false); }
  }

  async function applyEdit(draft: Draft, field: 'quantity' | 'unitPriceNpr' | 'paidNpr', value: string) {
    const payload = field === 'paidNpr'
      ? { ...draft.payload, paidNpr: value }
      : { ...draft.payload, lines: (draft.payload.lines ?? []).map((l, i) => (i === 0 ? { ...l, [field]: value } : l)) };
    const res = await fetch(`/api/v1/inventory/draft-actions/${draft.id}`, {
      method: 'PATCH', headers, body: JSON.stringify({ payload }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { say(data.message ?? 'Edit was not saved. Check the numbers.'); return; }
    replaceDraft(data.draft);
    say(`Updated ${field === 'paidNpr' ? 'paid amount' : field} to ${value}. Check the card, then Confirm.`);
  }

  async function editLine(draft: Draft, index: number, field: 'quantity' | 'unitPriceNpr', value: string) {
    const lines = (draft.payload.lines ?? []).map((l, i) => (i === index ? { ...l, [field]: value } : l));
    const res = await fetch(`/api/v1/inventory/draft-actions/${draft.id}`, {
      method: 'PATCH', headers, body: JSON.stringify({ payload: { ...draft.payload, lines } }) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { say(data.message ?? 'Edit was not saved. Check the numbers.'); return; }
    replaceDraft(data.draft);
  }

  async function act(draft: Draft, action: 'confirm' | 'reject') {
    setBusy(true);
    try {
      const res = await fetch(`/api/v1/inventory/draft-actions/${draft.id}/${action}`, { method: 'POST', headers });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        say(data.message ?? 'Action failed. Draft kept for review — nothing extra was posted.');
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
      say(e instanceof Error ? e.message : 'Speech recognition failed. Type the command instead.');
    } finally { setListening(false); setInterim(''); }
  }

  function onSubmit(e: FormEvent) {
    e.preventDefault();
    const text = input; setInput('');
    void send(text, 'text');
  }

  return (
    <section className="assistant-chat" aria-label="Business assistant chat and voice">
      <div className="assistant-chat-head">
        <div>
          <h2>Assistant — chat &amp; voice</h2>
          <p>Type or speak in Nepali, English or mixed. Sales, purchases and payments become a
            draft card first — nothing posts until you Confirm.</p>
          {aiAvailable !== null && <p className="assistant-ai-status">
            {aiAvailable
              ? 'AI understanding: on — free-form phrasing works; figures still come from your data.'
              : 'AI understanding: off — standard commands still work.'}</p>}
        </div>
        <div className="assistant-chat-tools">
          <label>Voice language{' '}
            <select aria-label="Voice language" value={lang} onChange={(e) => setLang(e.target.value as VoiceLang)}>
              <option value="ne-NP">Nepali (mixed)</option>
              <option value="en-US">English</option>
            </select>
          </label>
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
              {m.draft && <DraftCard draft={m.draft} busy={busy}
                onConfirm={() => void act(m.draft!, 'confirm')}
                onReject={() => void act(m.draft!, 'reject')}
                onEditLine={(i, f, v) => void editLine(m.draft!, i, f, v)} />}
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

function DraftCard({ draft, busy, onConfirm, onReject, onEditLine }: {
  draft: Draft; busy: boolean;
  onConfirm: () => void; onReject: () => void;
  onEditLine: (index: number, field: 'quantity' | 'unitPriceNpr', value: string) => void;
}) {
  const t = draftTotal(draft);
  const paid = Number(draft.payload.paidNpr ?? draft.payload.amountNpr ?? 0);
  const canEdit = editable(draft);
  const unsure = Object.entries(draft.confidence ?? {}).filter(([, v]) => v < 0.8);
  return (
    <article className="assistant-draft" aria-label={`${draft.intent.replace('_', ' ')} draft, ${draft.status}`}>
      <header><strong>{draft.intent.replace('_', ' ')}</strong><span>{draft.status}</span></header>
      {unsure.length > 0 && canEdit && (
        <p className="assistant-draft-warn">Check carefully: {unsure.map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')}</p>)}
      <p className="assistant-draft-party">{draft.payload.partyName || draft.payload.newParty?.name || 'Party'}</p>
      {(draft.payload.lines ?? []).map((line, i) => (
        <div key={i} className="assistant-draft-line">
          <span>{line.productName || line.productId}</span>
          <input aria-label="Quantity" defaultValue={line.quantity} disabled={!canEdit} inputMode="decimal"
            onBlur={(e) => e.target.value !== line.quantity && onEditLine(i, 'quantity', e.target.value)} />
          <span>{line.unitCode} × Rs.</span>
          <input aria-label="Unit price" defaultValue={line.unitPriceNpr} disabled={!canEdit} inputMode="decimal"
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
