import { useCallback, useEffect, useState } from 'react';

interface DraftLine { productId: string; productName?: string; quantity: string; unitCode: string; unitPriceNpr: string }
interface Draft {
  id: string; intent: string; status: string; transcript: string; language: string;
  confidence?: Record<string, number>;
  payload: { partyName?: string; newParty?: { name: string }; paidNpr?: string; amountNpr?: string; lines?: DraftLine[] };
  posted_ref?: string | null; error_message?: string; created_at: string;
}
interface Candidate { id: string; label: string; score: number }
const money = (n: number) => `Rs. ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const total = (d: Draft) => (d.payload.lines ?? []).reduce((s, l) => s + Number(l.quantity) * Number(l.unitPriceNpr), 0);

export function DraftActionsPage({ accessToken }: { accessToken: string }) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [transcript, setTranscript] = useState('');
  const [answer, setAnswer] = useState('');
  const [choices, setChoices] = useState<{ kind: string; candidates: Candidate[] } | null>(null);
  const headers = { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' };

  const load = useCallback(async () => {
    const res = await fetch('/api/v1/inventory/draft-actions', { headers });
    if (!res.ok) { setError('Could not load draft actions.'); return; }
    setDrafts((await res.json()).drafts ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accessToken]);
  useEffect(() => { void load(); }, [load]);

  async function act(draft: Draft, action: 'confirm' | 'reject') {
    setError(''); setNotice('');
    const res = await fetch(`/api/v1/inventory/draft-actions/${draft.id}/${action}`, { method: 'POST', headers });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.message ?? 'Action failed. Draft kept for review.'); await load(); return; }
    setNotice(action === 'confirm' ? `Posted. Reference ${data.draft.posted_ref}` : 'Draft rejected.');
    await load();
  }

  async function editLine(draft: Draft, index: number, field: 'quantity' | 'unitPriceNpr', value: string) {
    const lines = (draft.payload.lines ?? []).map((l, i) => (i === index ? { ...l, [field]: value } : l));
    const res = await fetch(`/api/v1/inventory/draft-actions/${draft.id}`, {
      method: 'PATCH', headers, body: JSON.stringify({ payload: { ...draft.payload, lines } }),
    });
    if (!res.ok) { setError('Edit was not saved. Check the numbers.'); return; }
    await load();
  }

  async function parse(selected?: { selectedProductId?: string; selectedPartyId?: string }) {
    setError(''); setNotice(''); setAnswer('');
    const res = await fetch('/api/v1/inventory/draft-actions/parse', {
      method: 'POST', headers,
      body: JSON.stringify({ transcript, idempotencyKey: crypto.randomUUID(), ...selected }),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) { setError(data.message ?? 'Could not parse that. Try again.'); return; }
    if (data.needsChoice) {
      setChoices({ kind: data.needsChoice, candidates: data.candidates ?? [] });
      setNotice(`Which ${data.needsChoice} did you mean?`);
      return;
    }
    setChoices(null);
    if (data.answer) setAnswer(JSON.stringify(data.answer, null, 2));
    if (data.warnings?.length) setNotice(data.warnings.join(' '));
    if (data.draft) setNotice(`Draft created — check the card below and confirm. ${data.warnings?.join(' ') ?? ''}`);
    await load();
  }

  return (
    <section>
      <h2>Voice drafts — confirm before posting</h2>
      <p>Speak or type in Nepali, English or mixed. The agent drafts the action;
        nothing posts until you confirm a card. Try: “Ram lai 20 ota chair, 15 hajar ma,
        5 hajar advance”, “Chair kati chha?”, or “Aja ko hisab”.</p>
      <label>
        Command
        <input value={transcript} onChange={(e) => setTranscript(e.target.value)}
          placeholder="Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance" style={{ width: '100%' }} />
      </label>
      <button type="button" onClick={() => void parse()}>Create draft / Answer</button>
      {choices && <div>{choices.candidates.map((c) => (
        <button key={c.id} type="button" onClick={() => void parse(
          choices.kind === 'product' ? { selectedProductId: c.id } : { selectedPartyId: c.id })}>
          {c.label} ({Math.round(c.score * 100)}%)
        </button>))}</div>}
      {answer && <pre>{answer}</pre>}
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {drafts.length === 0 && <p>No drafts yet. Proposed actions will appear here for confirmation.</p>}
      {drafts.map((draft) => {
        const t = total(draft); const paid = Number(draft.payload.paidNpr ?? draft.payload.amountNpr ?? 0);
        const editable = ['proposed', 'edited', 'failed'].includes(draft.status);
        return (
          <article key={draft.id} style={{ border: '1px solid #ccc', borderRadius: 12, padding: 16, margin: '12px 0' }}>
            <strong>{draft.intent.replace('_', ' ')}</strong> · {draft.status}
            {draft.transcript && <p>“{draft.transcript}”</p>}
            {draft.confidence && Object.entries(draft.confidence).filter(([, v]) => v < 0.8).length > 0 && (
              <p style={{ background: '#fff3cd', padding: 8 }}>
                ⚠ Check carefully: {Object.entries(draft.confidence)
                  .filter(([, v]) => v < 0.8)
                  .map(([k, v]) => `${k} ${Math.round(v * 100)}%`).join(', ')}
              </p>)}
            <p style={{ fontSize: 20 }}>{draft.payload.partyName || draft.payload.newParty?.name || 'Party'}</p>
            {(draft.payload.lines ?? []).map((line, i) => (
              <div key={i}>
                {line.productName || line.productId}{' '}
                <input aria-label="Quantity" defaultValue={line.quantity} disabled={!editable}
                  onBlur={(e) => void editLine(draft, i, 'quantity', e.target.value)} style={{ width: 70 }} /> {line.unitCode} × Rs.
                <input aria-label="Unit price" defaultValue={line.unitPriceNpr} disabled={!editable}
                  onBlur={(e) => void editLine(draft, i, 'unitPriceNpr', e.target.value)} style={{ width: 90 }} />
                {' = '}{money(Number(line.quantity) * Number(line.unitPriceNpr))}
              </div>
            ))}
            {draft.payload.lines && <p>Total {money(t)} · Paid {money(paid)} · Balance (udharo) {money(t - paid)}</p>}
            {draft.payload.amountNpr && <p>Payment {money(Number(draft.payload.amountNpr))}</p>}
            {draft.error_message && <p role="alert">{draft.error_message}</p>}
            {draft.status === 'posted' && <p>Posted ✓ Reference {draft.posted_ref}</p>}
            {editable && <>
              <button type="button" onClick={() => void act(draft, 'confirm')}>Confirm &amp; post</button>{' '}
              <button type="button" onClick={() => void act(draft, 'reject')}>Reject</button>
            </>}
          </article>
        );
      })}
    </section>
  );
}
