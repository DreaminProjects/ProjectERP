import { useCallback, useEffect, useState } from 'react';

interface DraftLine { productId: string; productName?: string; quantity: string; unitCode: string; unitPriceNpr: string }
interface Draft {
  id: string; intent: string; status: string; transcript: string; language: string;
  payload: { partyName?: string; newParty?: { name: string }; paidNpr?: string; amountNpr?: string; lines?: DraftLine[] };
  posted_ref?: string | null; error_message?: string; created_at: string;
}
const money = (n: number) => `Rs. ${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const total = (d: Draft) => (d.payload.lines ?? []).reduce((s, l) => s + Number(l.quantity) * Number(l.unitPriceNpr), 0);

export function DraftActionsPage({ accessToken }: { accessToken: string }) {
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [transcript, setTranscript] = useState('');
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

  return (
    <section>
      <h2>Voice drafts — confirm before posting</h2>
      <p>Slice 1: text/manual drafts only. Voice and Nepali parsing arrive in slice 2.
        Nothing posts until you confirm a card.</p>
      <label>
        Test transcript (saved with a manual draft from Sales/Purchases for now)
        <input value={transcript} onChange={(e) => setTranscript(e.target.value)}
          placeholder="Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance" style={{ width: '100%' }} />
      </label>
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
