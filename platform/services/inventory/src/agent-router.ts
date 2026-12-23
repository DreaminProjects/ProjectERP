// Supervised-agent intent router for the Assistant.
//
// Krishna's requirement: "should handle messages like agentic ai and auto
// detects how to respond accordingly". Every message is classified first:
// conversation (greeting/help/thanks), read-only questions answered from
// real data, write actions that become DraftAction confirm cards, and
// corrections/confirm/cancel aimed at the pending draft. Anything unclear
// gets a clarifying question with tappable options — never a bare error.
//
// Safety contract (unchanged): this router never posts money/stock. Write
// intents still flow through the DraftAction propose -> confirm pipeline;
// read-only answers are computed server-side from the database; the
// optional LLM only classifies/extracts and its output is validated.
import { hasDevanagari, parseAmount, tokenize } from './voice-parser';

export type AgentIntent =
  | 'greeting' | 'help' | 'thanks'
  | 'low_stock' | 'top_udharo' | 'recent_transactions'
  | 'create_product' | 'create_party'
  | 'confirm_draft' | 'cancel_draft' | 'edit_draft'
  | 'clarify';

export interface DraftEdit {
  field: 'quantity' | 'unitPriceNpr' | 'paidNpr' | 'partyName';
  value: string;
}

export interface AgentRoute {
  intent: AgentIntent;
  language: 'ne' | 'en' | 'mixed';
  reply?: string;
  suggestions?: string[];
  edit?: DraftEdit;
  /** For create_product / create_party: the name the user asked to add. */
  name?: string;
  partyType?: 'customer' | 'supplier';
}

export const AGENT_SUGGESTIONS = [
  'Aja ko hisab',
  'Ram le 65000 ko sofa kinyo',
  'Chair kati chha?',
  'Ram ko baki kati chha?',
  'Kun stock sakina lagyo?',
  'Sabaibhanda dherai udharo kas ko chha?',
];

const HELP_REPLY_NE =
  'Ma tapai ko pasal assistant hu. Ma yesari sahayog garna sakchhu:\n'
  + '• Bikri/kharid lekhnu: "Ram le 65000 ko sofa kinyo" — draft card aauchha, Confirm garepachi matra post huncha\n'
  + '• Hisab sodhnu: "Aja ko hisab", "Ram ko baki kati chha?", "Chair kati chha?"\n'
  + '• Stock/udharo check: "Kun stock sakina lagyo?", "Sabaibhanda dherai udharo kas ko chha?"\n'
  + '• Draft sachyaunu: "tyo 2 ota gar", "price 60000 gar", ani "confirm gara" wa "cancel gara"';
const HELP_REPLY_EN =
  'I am your shop assistant. I can help with:\n'
  + '• Recording sales/purchases: "Ram le 65000 ko sofa kinyo" — you get a draft card, nothing posts until you Confirm\n'
  + '• Asking figures: "Aja ko hisab" (today), "Ram ko baki kati chha?" (balance), "Chair kati chha?" (stock)\n'
  + '• Stock/credit checks: "Kun stock sakina lagyo?" (low stock), "Sabaibhanda dherai udharo kas ko chha?"\n'
  + '• Fixing a draft: "tyo 2 ota gar", "price 60000 gar", then "confirm gara" or "cancel gara"';

function languageOf(tokens: string[]): 'ne' | 'en' | 'mixed' {
  const ne = tokens.some((t) => ['namaste', 'aja', 'hisab', 'baki', 'kati', 'chha', 'cha',
    'gara', 'gar', 'hoina', 'haina', 'kas', 'kun', 'sahayog', 'dhanyabad', 'udharo',
    'sakina', 'lagyo', 'tyo', 'ota', 'hajar', 'lakh', 'naya', 'thap'].includes(t));
  const en = tokens.some((t) => ['hello', 'hi', 'help', 'today', 'stock', 'low', 'recent',
    'confirm', 'cancel', 'price', 'add', 'new', 'customer', 'supplier', 'product',
    'thanks', 'thank', 'what', 'how', 'show', 'list'].includes(t));
  return ne && en ? 'mixed' : ne ? 'ne' : en ? 'en' : 'mixed';
}

const cap = (s: string) => s.replace(/\b\w/g, (c) => c.toUpperCase());
const cleanName = (s: string) => cap(s.replace(/\s+/g, ' ').trim()
  .replace(/\s+(add|thap|gara|gar|banau|create)$/i, '')
  .replace(/\s+(add|thap|gara|gar|banau|create)$/i, ''));

/**
 * Classify a message that the deterministic business parser should not
 * guess at. Returns null when the message looks like a sale / purchase /
 * payment / stock / balance / summary command for the existing pipeline.
 */
export function routeAgentMessage(raw: string, hasPendingDraft: boolean): AgentRoute | null {
  const text = raw.trim();
  const tokens = tokenize(text);
  const joined = ` ${tokens.join(' ')} `;
  const language = languageOf(tokens);
  if (!tokens.length) return clarify(language);

  // --- Conversation -------------------------------------------------------
  if (/^(namaste|namaskar|hello|hi|hey|hlo|good (morning|afternoon|evening)|sanchai( chha)?|kasto chha|ke chha( khabar)?|khabar|ke khabar)[\s!.]*$/.test(joined.trim())
    || /^(namaste|namaskar|hello|hi|hey)\b/.test(joined.trim()) && tokens.length <= 3) {
    return { intent: 'greeting', language, suggestions: AGENT_SUGGESTIONS.slice(0, 4),
      reply: language === 'en'
        ? 'Namaste! I can record sales/purchases, check stock and udharo, and show today\'s hisab. What shall we do?'
        : 'Namaste! Bikri-kharid lekhna, stock ra udharo check garna, aja ko hisab herna ma sahayog garchhu. Ke garne?' };
  }
  if (/(dhanyabad|thank(s| you)|ramro|great|nice)/.test(joined) && tokens.length <= 5
    && !/(beche|kine|kinyo|sold|bought|payment)/.test(joined)) {
    return { intent: 'thanks', language, suggestions: AGENT_SUGGESTIONS.slice(0, 3),
      reply: language === 'en' ? 'You are welcome. Anything else for the shop?'
        : 'Dhanyabad! Pasal ko aru kei kaam chha?' };
  }
  if (/(^|\s)(help|sahayog|madat)(\s|$)|ke garna sakchhau|what can you do|kasari (use|chalaune)|options? (dekha|chha)/.test(joined)) {
    return { intent: 'help', language, suggestions: AGENT_SUGGESTIONS,
      reply: language === 'en' ? HELP_REPLY_EN : HELP_REPLY_NE };
  }

  // --- Pending-draft control (confirm / cancel / edit by chat text) -------
  const isConfirm = /^(confirm( gara| garnus| gar)?|ho|huncha|thik chha|ok(ay)?|yes|post( gara| gar)?|save( gara| gar)?)[\s!.]*$/.test(joined.trim());
  const isCancel = /^(cancel( gara| garnus| gar)?|haina|hoina|no|nahi|reject( gara)?|delete( gara)?|hata)[\s!.]*$/.test(joined.trim());
  if (isConfirm || isCancel) {
    if (!hasPendingDraft) {
      return { intent: 'clarify', language, suggestions: AGENT_SUGGESTIONS.slice(0, 4),
        reply: language === 'en'
          ? 'There is no pending draft to confirm or cancel right now. Tell me a sale or ask a question first.'
          : 'Ahile confirm/cancel garna pending draft chhaina. Pahila bikri bhannus wa prashna sodhnus.' };
    }
    return { intent: isConfirm ? 'confirm_draft' : 'cancel_draft', language };
  }
  const edit = parseDraftEdit(text, tokens, joined);
  if (edit) {
    if (!hasPendingDraft) {
      return { intent: 'clarify', language, suggestions: AGENT_SUGGESTIONS.slice(0, 4),
        reply: language === 'en'
          ? 'There is no pending draft to edit. Tell me the sale/purchase first, then correct it.'
          : 'Sachyauna pending draft chhaina. Pahila bikri/kharid bhannus, ani sachyaunus.' };
    }
    return { intent: 'edit_draft', language, edit };
  }

  // --- Read-only questions the old parser did not cover -------------------
  if (/(low stock|stock sakina|sakina lagyo|stock kam|kun.*stock|reorder|stock.*(kam|sakine|khattam))/.test(joined)) {
    return { intent: 'low_stock', language };
  }
  if (/(sabaibhanda dherai udharo|top (customer|udharo|credit)|dherai (udharo|baki)|kas ko (dherai )?baki|who owes|biggest (udharo|credit|balance))/.test(joined)) {
    return { intent: 'top_udharo', language };
  }
  if (/(recent|pachhillo|bharkhar|latest|last).*(sale|bikri|purchase|kharid|transaction|record)|aja.*(bikri|sale) (list|dekha)/.test(joined)) {
    return { intent: 'recent_transactions', language };
  }

  // --- Explicit create requests -------------------------------------------
  const partyCreate = text.match(/(?:naya|new|add|create|thap)\s+(customer|supplier|grahak)\s+([a-zA-Z][a-zA-Z .'-]*?)(?:\s+(?:add|thap|gara|gar|banau|create))?$/i)
    ?? text.match(/(customer|supplier|grahak)\s+([a-zA-Z][a-zA-Z .'-]*?)\s+(?:add|thap|banau|create)\s*(?:gara|gar)?$/i);
  if (partyCreate) {
    return { intent: 'create_party', language,
      partyType: /supplier/i.test(partyCreate[1]) ? 'supplier' : 'customer',
      name: cleanName(partyCreate[2]) };
  }
  const productCreate = text.match(/(?:naya|new|add|create|thap)\s+(?:product|saman|item)\s+([a-zA-Z][a-zA-Z0-9 .'-]*?)(?:\s+(?:add|thap|gara|gar|banau|create))?$/i)
    ?? text.match(/(?:product|saman|item)\s+([a-zA-Z][a-zA-Z0-9 .'-]*?)\s+(?:add|thap|banau|create)\s*(?:gara|gar)?$/i);
  if (productCreate) {
    return { intent: 'create_product', language, name: cleanName(productCreate[1]) };
  }

  return null;
}

/** "tyo 2 ota gar", "price 60000 gar", "advance 5 hajar", "Ram hoina Shyam". */
export function parseDraftEdit(raw: string, tokens = tokenize(raw),
  joined = ` ${tokens.join(' ')} `): DraftEdit | null {
  // Party correction: "<old> hoina/haina <new>" with no numbers involved.
  const partySwap = raw.match(/^([a-zA-Z][a-zA-Z .'-]*?)\s+(?:hoina|haina|not)\s+([a-zA-Z][a-zA-Z .'-]*)$/i);
  if (partySwap && !/\d/.test(raw)) {
    return { field: 'partyName', value: cleanName(partySwap[2]) };
  }
  const amount = parseAmount(raw) ?? plainNumber(tokens);
  if (amount === undefined || amount <= 0) return null;
  if (/(price|mulya|rate)/.test(joined)
    && /(gar|gara|hoina|haina|change|badal|tyo)/.test(joined)
    && !/(beche|bechyo|sold|kine|kinyo|bought|lai|bata)/.test(joined)) {
    return { field: 'unitPriceNpr', value: String(amount) };
  }
  if (/(advance|paid|tireko|diyo|payo)/.test(joined)
    && /(gar|gara|hoina|haina|change|badal|tyo)/.test(joined)
    && !/(beche|bechyo|sold|kine|kinyo|bought|payment|lai|bata)/.test(joined)) {
    return { field: 'paidNpr', value: String(amount) };
  }
  // Quantity correction needs an edit marker so a fresh sale like
  // "Ram lai 20 ota chair" is never mistaken for an edit.
  if (/(tyo|hoina|haina|quantity|qty|change|badal|gar|gara)\b/.test(joined)
    && /(ota|wata|piece|pcs|set|box|bora|bag|kg)/.test(joined)
    && !/(beche|bechyo|sold|kine|kinyo|bought|lai|bata)/.test(joined)) {
    return { field: 'quantity', value: String(amount) };
  }
  return null;
}

function plainNumber(tokens: string[]): number | undefined {
  for (const token of tokens) {
    if (/^\d+(?:\.\d+)?$/.test(token)) return Number(token);
  }
  return undefined;
}

/** Friendly clarification with tappable options — the no-dead-end reply. */
export function clarify(language: 'ne' | 'en' | 'mixed' = 'mixed'): AgentRoute {
  return { intent: 'clarify', language, suggestions: AGENT_SUGGESTIONS.slice(0, 4),
    reply: language === 'en'
      ? 'I could not connect that to the shop yet. Did you mean one of these? Tap one, or tell me a sale like "Ram le 65000 ko sofa kinyo".'
      : 'Tyo bujhna sakina. Yini madhye kun ho? Tap garnus, wa bikri bhannus — jastai "Ram le 65000 ko sofa kinyo".' };
}

/**
 * True when the business parser only guessed (default sale with no verb,
 * missing product/quantity) — the agent should clarify or ask the LLM
 * instead of creating a nonsense draft.
 */
export function parserGuessIsWeak(parsed: {
  intent: string; productQuery?: string; quantity?: number; totalNpr?: number;
  partyName?: string; amountNpr?: number;
}, transcript: string): boolean {
  const joined = ` ${tokenize(transcript).join(' ')} `;
  if (parsed.intent === 'record_sale' || parsed.intent === 'record_purchase') {
    const hasVerb = /(beche|bechyo|becheko|sold|kine|kinyo|kineko|kincha|kinnu|kinnuparne|chahiyo|bought|purchase|lyaye|lyayeko|sale|lagyo|diye|diyeko)/.test(joined);
    const hasPartyMarker = /( lai | bata | le | to | from )/.test(joined);
    if (!hasVerb && !hasPartyMarker) return true;
    if (!parsed.productQuery && !parsed.quantity) return true;
    // Untranslated Devanagari names/products are legitimate (भैरव सपना);
    // only clarify when the command itself is incomplete.
    if (hasDevanagari(transcript) && (!parsed.productQuery || !parsed.quantity)
      && tokenize(transcript).some((t) => hasDevanagari(t))) return true;
  }
  if (parsed.intent === 'record_payment' && !parsed.amountNpr) return true;
  return false;
}

export const npr = (value: string | number) =>
  `Rs. ${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
