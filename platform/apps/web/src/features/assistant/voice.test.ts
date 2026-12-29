import { describe, expect, it, vi } from 'vitest';
import { describeAnswer, listenOnce, parseVoiceEdit, speak, speechSupported, whatsappShareUrl } from './voice';

describe('parseVoiceEdit', () => {
  it('parses Nepali quantity correction', () => {
    expect(parseVoiceEdit('hoina, 18 ota')).toEqual({ field: 'quantity', value: '18' });
    expect(parseVoiceEdit('hoina athara ota')).toEqual({ field: 'quantity', value: '18' });
  });
  it('parses price and paid edits with hajar', () => {
    expect(parseVoiceEdit('price 800')).toEqual({ field: 'unitPriceNpr', value: '800' });
    expect(parseVoiceEdit('advance 6 hajar')).toEqual({ field: 'paidNpr', value: '6000' });
  });
  it('ignores non-edit commands', () => {
    expect(parseVoiceEdit('Ram lai 20 ota chair')).toBeNull();
    expect(parseVoiceEdit('aja ko hisab')).toBeNull();
  });
});

describe('speech helpers', () => {
  it('reports unsupported browsers for text fallback', async () => {
    expect(speechSupported({})).toBe(false);
    await expect(listenOnce('ne-NP', undefined, {})).rejects.toThrow(/Type the command/);
  });
  it('returns final transcript from recognition', async () => {
    class Fake {
      lang = ''; interimResults = false; continuous = true; maxAlternatives = 0;
      onresult: any; onerror: any; onend: any;
      start() {
        this.onresult({ results: [{ isFinal: true, 0: { transcript: 'aja ko hisab' } }] });
        this.onend();
      }
      stop() {}
    }
    await expect(listenOnce('ne-NP', undefined, { SpeechRecognition: Fake }))
      .resolves.toBe('aja ko hisab');
  });
  it('speaks with matching language when available', () => {
    const speakFn = vi.fn();
    class Utterance { lang = ''; voice: any; constructor(public text: string) {} }
    const win = { SpeechSynthesisUtterance: Utterance,
      speechSynthesis: { cancel: vi.fn(), speak: speakFn, getVoices: () => [{ lang: 'ne-NP' }] } };
    expect(speak('Posted', 'ne-NP', win)).toBe(true);
    expect(speakFn.mock.calls[0][0].lang).toBe('ne-NP');
    expect(speak('Posted', 'ne-NP', {})).toBe(false);
  });
});

describe('answers and WhatsApp share', () => {
  it('describes daily summary for speech and sharing', () => {
    const text = describeAnswer('daily_summary', { sales_today_npr: '15000',
      purchases_today_npr: '0', cash_in_today_npr: '5000', cash_out_today_npr: '0',
      customer_credit_npr: '10000', low_stock_products: '2' });
    expect(text).toContain('Aja ko hisab');
    expect(whatsappShareUrl(text)).toContain('https://wa.me/?text=');
    expect(decodeURIComponent(whatsappShareUrl(text))).toContain('Sales Rs. 15000');
  });
});
