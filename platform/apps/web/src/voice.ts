// Slice 3: browser speech helpers. $0, no API keys: Web Speech API where
// available (Chrome/Edge; Safari/Firefox may lack recognition), text fallback
// always works. Recognition language is selectable because mixed
// Nepali/English speech is recognised best with ne-NP for most shops.

export type VoiceLang = 'ne-NP' | 'en-US';

interface RecognitionLike {
  lang: string; interimResults: boolean; continuous: boolean; maxAlternatives: number;
  start(): void; stop(): void;
  onresult: ((e: any) => void) | null; onerror: ((e: any) => void) | null; onend: (() => void) | null;
}

export function recognitionCtor(win: any = globalThis): (new () => RecognitionLike) | null {
  return win.SpeechRecognition ?? win.webkitSpeechRecognition ?? null;
}
export const speechSupported = (win: any = globalThis) => recognitionCtor(win) !== null;

export function listenOnce(lang: VoiceLang, onInterim?: (text: string) => void,
  win: any = globalThis): Promise<string> {
  const Ctor = recognitionCtor(win);
  if (!Ctor) return Promise.reject(new Error('Speech recognition is not available in this browser. Type the command instead.'));
  return new Promise((resolve, reject) => {
    const rec = new Ctor();
    rec.lang = lang; rec.interimResults = true; rec.continuous = false; rec.maxAlternatives = 1;
    let finalText = '';
    rec.onresult = (e: any) => {
      let interim = '';
      for (const result of e.results) {
        if (result.isFinal) finalText += result[0].transcript;
        else interim += result[0].transcript;
      }
      if (interim) onInterim?.(interim);
    };
    rec.onerror = (e: any) => reject(new Error(
      e?.error === 'not-allowed' ? 'Microphone permission was denied. Allow the microphone or type the command.'
        : e?.error === 'no-speech' ? 'No speech heard. Try again closer to the microphone.'
        : 'Speech recognition failed. Type the command instead.'));
    rec.onend = () => finalText.trim() ? resolve(finalText.trim())
      : reject(new Error('No speech heard. Try again or type the command.'));
    rec.start();
  });
}

export function speak(text: string, lang: VoiceLang, win: any = globalThis): boolean {
  if (!win.speechSynthesis || !win.SpeechSynthesisUtterance) return false;
  win.speechSynthesis.cancel();
  const utterance = new win.SpeechSynthesisUtterance(text);
  utterance.lang = lang;
  const voice = win.speechSynthesis.getVoices?.()
    .find((v: any) => v.lang?.toLowerCase().startsWith(lang.slice(0, 2)));
  if (voice) utterance.voice = voice;
  win.speechSynthesis.speak(utterance);
  return true;
}

// Voice edit before confirm: "hoina, 18 ota", "no, 18 pieces", "quantity 18",
// "price 800", "paid 6000" / "advance 6 hajar". Returns null if not an edit.
export interface VoiceEdit { field: 'quantity' | 'unitPriceNpr' | 'paidNpr'; value: string }
const WORD_NUMBERS: Record<string, number> = {
  ek: 1, dui: 2, tin: 3, char: 4, panch: 5, chha: 6, saat: 7, aath: 8, nau: 9, das: 10,
  eghara: 11, bahra: 12, tehra: 13, chaudha: 14, pandhra: 15, sohra: 16, satra: 17,
  athara: 18, unnais: 19, bis: 20, pachis: 25, tis: 30, chalis: 40, pachas: 50, saya: 100,
};
export function parseVoiceEdit(raw: string): VoiceEdit | null {
  const text = ` ${raw.toLowerCase().replace(/[.,]/g, ' ')} `;
  if (!/(hoina|haina|no\b|change|badal|quantity|qty|price|mulya|paid|advance|tireko)/.test(text)) return null;
  const tokens = text.trim().split(/\s+/);
  let amount: number | null = null;
  for (let i = 0; i < tokens.length; i++) {
    const digit = tokens[i].match(/^\d+(\.\d+)?$/);
    const base = digit ? Number(tokens[i]) : WORD_NUMBERS[tokens[i]];
    if (base === undefined) continue;
    const next = tokens[i + 1];
    amount = next === 'hajar' || next === 'thousand' ? base * 1000
      : next === 'lakh' ? base * 100000 : base;
    break;
  }
  if (amount === null || amount <= 0) return null;
  if (/(price|mulya|rate)/.test(text)) return { field: 'unitPriceNpr', value: String(amount) };
  if (/(paid|advance|tireko|diyo)/.test(text)) return { field: 'paidNpr', value: String(amount) };
  return { field: 'quantity', value: String(amount) };
}

export function describeAnswer(intent: string, answer: any): string {
  if (!answer) return 'No answer found.';
  if (intent === 'daily_summary') {
    return `Aja ko hisab. Sales Rs. ${answer.sales_today_npr}, purchases Rs. ${answer.purchases_today_npr}, ` +
      `cash in Rs. ${answer.cash_in_today_npr}, cash out Rs. ${answer.cash_out_today_npr}. ` +
      `Customer udharo Rs. ${answer.customer_credit_npr}. Low stock products ${answer.low_stock_products}.`;
  }
  if (intent === 'check_stock_price') {
    const stock = (answer.stock ?? []).map((s: any) => `${s.warehouse_code} ${s.quantity}`).join(', ') || 'no stock';
    return `${answer.productName}: stock ${stock} ${answer.unitCode ?? ''}, price Rs. ${answer.salePriceNpr ?? 'not set'}.`;
  }
  if (intent === 'check_party_balance') {
    const who = answer.partyType === 'supplier' ? 'Supplier' : 'Customer';
    return `${who} ${answer.partyName}: baki (balance) Rs. ${answer.balanceNpr}.`;
  }
  return JSON.stringify(answer);
}

// WhatsApp daily summary without credentials: a share link the owner taps;
// nothing is sent automatically and no fake delivery is claimed.
export const whatsappShareUrl = (text: string) =>
  `https://wa.me/?text=${encodeURIComponent(text)}`;
