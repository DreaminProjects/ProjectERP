import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AssistantChat } from './AssistantChat';

const draft = {
  id: '11111111-1111-4111-8111-111111111111', intent: 'record_sale', status: 'proposed',
  transcript: 'Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance', language: 'mixed', source: 'text',
  confidence: { intent: 0.85, quantity: 0.9 },
  payload: { partyName: 'Ram', paidNpr: '5000', lines: [
    { productId: '22222222-2222-4222-8222-222222222222', productName: 'Chair', quantity: '20', unitCode: 'pcs', unitPriceNpr: '750' }] },
  created_at: '2026-12-23T00:00:00Z',
};

function mockFetch(handler: (url: string, init?: any) => any) {
  const calls: { url: string; body?: any }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: any) => {
    const body = init?.body ? JSON.parse(init.body) : undefined;
    calls.push({ url, body });
    const data = handler(url, init);
    return { ok: data.__status ? data.__status < 400 : true, status: data.__status ?? 200,
      json: async () => data };
  }));
  return calls;
}
const base = (url: string) => url.endsWith('/draft-actions') ? { drafts: [] }
  : url.endsWith('/chat-status') ? { available: false } : null;

beforeEach(() => { localStorage.clear(); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('AssistantChat (chatbot + voice surface)', () => {
  it('typed sale becomes an inline confirm card; nothing posts until Confirm', async () => {
    const calls = mockFetch((url) => base(url)
      ?? (url.endsWith('/parse') ? { intent: 'record_sale', draft, warnings: [] }
        : url.endsWith('/confirm') ? { draft: { ...draft, status: 'posted', posted_ref: 'TXN-1' } }
        : {}));
    render(<AssistantChat accessToken="token" />);
    fireEvent.change(screen.getByLabelText('Message the assistant'),
      { target: { value: 'Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/kei post bhayeko chhaina/)).toBeTruthy();
    expect(screen.getByText(/Total Rs\. 15,000/)).toBeTruthy();
    // Zero unconfirmed postings: only parse was called, no confirm yet.
    expect(calls.some((c) => c.url.endsWith('/confirm'))).toBe(false);
    expect(calls.find((c) => c.url.endsWith('/parse'))?.body.source).toBe('text');
    fireEvent.click(screen.getByRole('button', { name: /Confirm & post/ }));
    expect((await screen.findAllByText(/Posted\. Reference TXN-1/)).length).toBeGreaterThan(0);
  });

  it('cancel draft posts nothing', async () => {
    const calls = mockFetch((url) => base(url)
      ?? (url.endsWith('/parse') ? { intent: 'record_sale', draft, warnings: [] }
        : url.endsWith('/reject') ? { draft: { ...draft, status: 'rejected' } } : {}));
    render(<AssistantChat accessToken="token" />);
    fireEvent.click(screen.getByRole('button', { name: /Ram lai 20 ota chair/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Cancel draft/ }));
    expect(await screen.findByText(/Draft cancelled\. Nothing was posted/)).toBeTruthy();
    expect(calls.some((c) => c.url.endsWith('/confirm'))).toBe(false);
  });

  it('read-only balance question answers from data, no draft created', async () => {
    mockFetch((url) => base(url) ?? { intent: 'check_party_balance', warnings: [],
      answer: { partyName: 'Ram', partyType: 'customer', balanceNpr: '10000' } });
    render(<AssistantChat accessToken="token" />);
    fireEvent.click(screen.getByRole('button', { name: /Ram ko baki kati chha/ }));
    expect(await screen.findByText(/Customer Ram: baki \(balance\) Rs\. 10000/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Confirm & post/ })).toBeNull();
  });

  it('ambiguous product returns choices and resubmits the selection', async () => {
    let parses = 0;
    const calls = mockFetch((url) => {
      if (base(url)) return base(url);
      parses += 1;
      return parses === 1
        ? { intent: 'record_sale', needsChoice: 'product', warnings: [],
            candidates: [{ id: 'p1', label: 'Wooden Chair', score: 0.9 }, { id: 'p2', label: 'Plastic Chair', score: 0.88 }] }
        : { intent: 'record_sale', draft, warnings: [] };
    });
    render(<AssistantChat accessToken="token" />);
    fireEvent.change(screen.getByLabelText('Message the assistant'), { target: { value: 'Ram lai 2 ota kursi' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    fireEvent.click(await screen.findByRole('button', { name: /Wooden Chair/ }));
    await waitFor(() => expect(screen.getByText(/Draft ready/)).toBeTruthy());
    expect(calls.filter((c) => c.url.endsWith('/parse'))[1].body.selectedProductId).toBe('p1');
  });

  it('AI-understood draft is labelled and AI status shown honestly', async () => {
    mockFetch((url) => url.endsWith('/chat-status') ? { available: true }
      : base(url) ?? { intent: 'record_sale', draft, warnings: [],
          understanding: { mode: 'ai', provider: 'groq' } });
    render(<AssistantChat accessToken="token" />);
    expect(await screen.findByText(/AI understanding: on/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Message the assistant'),
      { target: { value: 'Aaja Ram le 2 ota kursi lagyo' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/AI understood \(groq\)/)).toBeTruthy();
    expect(screen.getByText(/kei post bhayeko chhaina/)).toBeTruthy();
  });

  it('voice assistant stays present beside chat (push-to-talk + language)', () => {
    mockFetch((url) => base(url) ?? {});
    render(<AssistantChat accessToken="token" />);
    expect(screen.getByRole('button', { name: /Push to talk/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Voice language/ })).toBeTruthy();
    expect(screen.getByLabelText('Message the assistant')).toBeTruthy();
  });

  it('unmatched product offers create/pick/edit instead of a dead end', async () => {
    let parseCount = 0;
    const calls = mockFetch((url) => {
      if (url.endsWith('/catalog/products')) return { id: 'new-sofa-id', name: 'Sofa' };
      const b = base(url); if (b) return b;
      if (url.endsWith('/parse')) {
        parseCount += 1;
        return parseCount === 1
          ? { intent: 'record_sale', warnings: [], needsProduct: { name: 'sofa', catalog: [{ id: 'p9', name: 'Wooden Chair' }] } }
          : { intent: 'record_sale', draft, warnings: [] };
      }
      return {};
    });
    render(<AssistantChat accessToken="token" />);
    fireEvent.change(screen.getByLabelText('Message the assistant'),
      { target: { value: 'Ram le 65000 ko sofa kinyo' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/could not match "sofa"/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Wooden Chair/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Edit the name/ })).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Sale price in NPR'), { target: { value: '65000' } });
    fireEvent.click(screen.getByRole('button', { name: /Create & continue/ }));
    await waitFor(() => expect(screen.getByText(/Draft ready/)).toBeTruthy());
    const create = calls.find((c) => c.url.endsWith('/catalog/products'));
    expect(create?.body).toMatchObject({ name: 'sofa', salePriceNpr: '65000' });
    expect(calls.filter((c) => c.url.endsWith('/parse'))[1].body.selectedProductId).toBe('new-sofa-id');
  });

  it('Devanagari purchase recovery: purchase price, Did-you-mean, no stale 65000', async () => {
    mockFetch((url) => {
      const b = base(url); if (b) return b;
      if (url.endsWith('/parse')) return {
        intent: 'record_purchase', warnings: [],
        reply: 'Did you mean "Sofa"? Tap it, or create "safa" as a new product — nothing is posted yet.',
        needsProduct: { name: 'safa', intent: 'record_purchase', partyName: 'भैरव सपना',
          quantity: 10, unitCode: 'pcs', totalNpr: 50000, unitPriceNpr: 5000,
          priceKind: 'purchase',
          suggestions: [{ id: 'p1', label: 'Sofa', score: 0.9 }],
          catalog: [{ id: 'p1', name: 'Sofa' }] } };
      return {};
    });
    render(<AssistantChat accessToken="token" />);
    fireEvent.change(screen.getByLabelText('Message the assistant'),
      { target: { value: 'hello मलाई भैरव सपनाबाट १० वटा सफा ५० हजार पर्ने किन्नुपर्ने थियो।' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/Did you mean "Sofa"/)).toBeTruthy();
    expect(screen.getByText(/भैरव सपना · 10 pcs · total Rs\. 50,000/)).toBeTruthy();
    const price = screen.getByLabelText('Purchase price in NPR') as HTMLInputElement;
    expect(price.value).toBe('5000');
    expect(price.placeholder).not.toBe('65000');
    expect(screen.queryByLabelText('Sale price in NPR')).toBeNull();
  });

  it('quantity follow-up resumes pending command; stock unknown has no stale price', async () => {
    let parseCount = 0;
    const calls = mockFetch((url) => {
      const b = base(url); if (b) return b;
      if (url.endsWith('/parse')) {
        parseCount += 1;
        if (parseCount === 1) return { intent: 'record_sale', warnings: [],
          reply: 'Sofa kati ota? Quantity bhannus — jastai "दुईवटा" wa "2 ota".',
          pendingCommand: 'Ram lai sofa', suggestions: ['2 ota', '5 ota', '10 ota'] };
        if (parseCount === 2) return { intent: 'record_sale', draft, warnings: [] };
        return { intent: 'check_stock_price', warnings: [], answer: null,
          reply: '"chair" catalog ma chhaina — stock herna mildaina.',
          needsProduct: { name: 'chair', intent: 'check_stock_price',
            priceKind: 'catalog', catalog: [{ id: 'p1', name: 'Sofa' }] } };
      }
      return {};
    });
    render(<AssistantChat accessToken="token" />);
    fireEvent.change(screen.getByLabelText('Message the assistant'),
      { target: { value: 'Ram lai sofa' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/kati ota/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Message the assistant'),
      { target: { value: 'दुईवटा' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    await waitFor(() => expect(screen.getByText(/Draft ready/)).toBeTruthy());
    const parses = calls.filter((c) => c.url.endsWith('/parse'));
    expect(parses[1].body.pendingCommand).toBe('Ram lai sofa');
    fireEvent.change(screen.getByLabelText('Message the assistant'),
      { target: { value: 'Chair kati chha?' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/catalog ma chhaina/)).toBeTruthy();
    const price = screen.getByLabelText('Sale price in NPR') as HTMLInputElement;
    expect(price.value).toBe('');
    expect(price.placeholder).not.toContain('65000');
  });

  it('agent greeting and clarification render tappable suggestions', async () => {
    mockFetch((url, init) => {
      const b = base(url); if (b) return b;
      const body = JSON.parse(init.body);
      return body.transcript === 'के छ खबर'
        ? { intent: 'greeting', reply: 'Namaste! Ke garne?', suggestions: ['Aja ko hisab'] }
        : { intent: 'clarify', reply: 'Tyo bujhna sakina.', suggestions: ['Aja ko hisab', 'Chair kati chha?'] };
    });
    render(<AssistantChat accessToken="token" />);
    fireEvent.change(screen.getByLabelText('Message the assistant'), { target: { value: 'के छ खबर' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/Namaste! Ke garne/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Confirm & post/ })).toBeNull();
    fireEvent.change(screen.getByLabelText('Message the assistant'), { target: { value: 'asdf qwer' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/Tyo bujhna sakina/)).toBeTruthy();
    expect(screen.getAllByRole('button', { name: 'Aja ko hisab' }).length).toBeGreaterThan(0);
  });

  it('confirm by chat text sends pendingDraftId and posts via server', async () => {
    let parses = 0;
    const calls = mockFetch((url) => {
      const b = base(url); if (b) return b;
      if (url.endsWith('/parse')) {
        parses += 1;
        return parses === 1
          ? { intent: 'record_sale', draft, warnings: [] }
          : { intent: 'confirm_draft', reply: 'Huncha — posted. Reference TXN-9.',
              draft: { ...draft, status: 'posted', posted_ref: 'TXN-9' } };
      }
      return {};
    });
    render(<AssistantChat accessToken="token" />);
    fireEvent.change(screen.getByLabelText('Message the assistant'),
      { target: { value: 'Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/Total Rs\. 15,000/)).toBeTruthy();
    expect(screen.getByText(/Balance \(udharo\) Rs\. 10,000/)).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Message the assistant'), { target: { value: 'confirm gara' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/Huncha — posted/)).toBeTruthy();
    expect(calls.filter((c) => c.url.endsWith('/parse'))[1].body.pendingDraftId).toBe(draft.id);
  });

  it('unknown customer offers create/pick/edit recovery', async () => {
    mockFetch((url) => base(url) ?? { intent: 'check_party_balance', answer: null,
      reply: '"Hari" list ma chhaina.',
      needsParty: { name: 'Hari', partyType: 'customer',
        parties: [{ id: 'p1', name: 'Ram', partyType: 'customer' }] } });
    render(<AssistantChat accessToken="token" />);
    fireEvent.change(screen.getByLabelText('Message the assistant'),
      { target: { value: 'Hari ko baki kati chha?' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/list ma chhaina/)).toBeTruthy();
    expect(screen.getByLabelText('New party name')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Ram \(customer\)/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: /Create & continue/ })).toBeTruthy();
  });

  it('Hari Sofa set draft shows quantity/party options and patches choices', async () => {
    const hariDraft = { ...draft, confidence: { party: 0.6, quantity: 0.5 },
      options: { unitOptions: ['set'], configuredUnit: 'set',
        parties: [{ id: 'p1', name: 'Ram', partyType: 'customer' }] },
      payload: { partyName: 'Hari', newParty: { name: 'Hari' }, paidNpr: '0', lines: [
        { productId: 'sofa', productName: 'Sofa 4 Head', quantity: '1',
          unitCode: 'set', unitPriceNpr: '50000' }] } };
    const calls = mockFetch((url, init) => {
      const b = base(url); if (b) return b;
      if (url.endsWith('/parse')) return { intent: 'record_sale', draft: hariDraft, warnings: [] };
      if (init?.method === 'PATCH') {
        const body = JSON.parse(init.body);
        return { draft: { ...hariDraft, payload: body.payload,
          confidence: { party: body.payload.acknowledgedParty ? 1 : 0.6,
            quantity: body.payload.acknowledgedQuantity ? 1 : 0.5 } } };
      }
      return {};
    });
    render(<AssistantChat accessToken="token" />);
    fireEvent.change(screen.getByLabelText('Message the assistant'),
      { target: { value: 'Hari lai Sofa 4 Head 50000 ma becheko' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    expect(await screen.findByText(/Quantity kati/)).toBeTruthy();
    expect(screen.getAllByText(/Sofa 4 Head/).length).toBeGreaterThan(1);
    fireEvent.click(screen.getByRole('button', { name: '1 set' }));
    await waitFor(() => expect(calls.some((c) => c.body?.payload?.acknowledgedQuantity)).toBe(true));
    fireEvent.click(screen.getByRole('button', { name: /Use Hari \(new\)/ }));
    await waitFor(() => expect(calls.some((c) => c.body?.payload?.acknowledgedParty)).toBe(true));
  });

  it('unconfigured unit clarification resubmits selected configured unit', async () => {
    let parses = 0;
    const calls = mockFetch((url) => {
      const b = base(url); if (b) return b;
      parses += 1;
      return parses === 1
        ? { intent: 'record_sale', warnings: [],
            reply: 'Chair is configured in "piece", "dozen", but you said "box". Tap a configured unit.',
            clarification: { field: 'unit', productName: 'Chair', requestedUnit: 'box',
              options: [{ label: '2 piece', value: 'piece' }, { label: '2 dozen', value: 'dozen' }] } }
        : { intent: 'record_sale', draft, warnings: [] };
    });
    render(<AssistantChat accessToken="token" />);
    fireEvent.change(screen.getByLabelText('Message the assistant'),
      { target: { value: 'Ram lai 2 box chair 15000 ma becheko' } });
    fireEvent.click(screen.getByRole('button', { name: /Send/ }));
    fireEvent.click(await screen.findByRole('button', { name: '2 piece' }));
    await waitFor(() => expect(screen.getByText(/Draft ready/)).toBeTruthy());
    expect(calls.filter((c) => c.url.endsWith('/parse'))[1].body.selectedUnitCode).toBe('piece');
  });
});
