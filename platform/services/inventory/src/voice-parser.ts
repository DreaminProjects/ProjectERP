// Nepali / English / mixed intent parser for the 5 voice MVP commands.
// Pure and deterministic: no LLM, no posting. Money/stock intents become
// DraftActions for human confirmation; read-only intents answer directly.

export type VoiceIntent = 'record_sale' | 'record_purchase' | 'record_payment'
  | 'check_stock_price' | 'daily_summary' | 'check_party_balance';
export interface PartyRef { id: string; name: string; partyType: 'customer' | 'supplier' }
export interface ProductRef {
  id: string; name: string; sku?: string; baseUnitCode: string;
  salePriceNpr?: string; expectedCostNpr?: string;
  conversions?: { unitCode: string; toBaseFactor: string }[];
}
export interface Candidate { id: string; label: string; score: number }
export interface ParseResult {
  intent: VoiceIntent; language: 'ne' | 'en' | 'mixed';
  partyName?: string; productQuery?: string; quantity?: number; unitCode?: string;
  totalNpr?: number; paidNpr?: number; amountNpr?: number; unitExplicit?: boolean;
  unitPriceNpr?: number; amountKind?: 'total' | 'unit' | 'ambiguous';
  direction?: 'received' | 'paid';
  confidence: Record<string, number>; warnings: string[];
}

const NEPALI_NUMBERS: Record<string, number> = {
  ek: 1, dui: 2, tin: 3, char: 4, paanch: 5, panch: 5, chha: 6, saat: 7, sat: 7,
  aath: 8, nau: 9, das: 10, eghara: 11, bahra: 12, tehra: 13, chaudha: 14,
  pandhra: 15, sohra: 16, satra: 17, athara: 18, unnais: 19, bis: 20, bees: 20,
  pachis: 25, tis: 30, tees: 30, chalis: 40, pachaas: 50, pachas: 50, sathi: 60,
  sattari: 70, asi: 80, nabbe: 90, saya: 100, saye: 100,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30,
  forty: 40, fifty: 50, hundred: 100,
};
const MULTIPLIERS: Record<string, number> = {
  hajar: 1000, hazar: 1000, thousand: 1000, lakh: 100000, lac: 100000,
  karod: 10000000, crore: 10000000,
};
// Nepali product aliases -> English catalog terms.
export const PRODUCT_ALIASES: Record<string, string[]> = {
  kursi: ['chair'], chair: ['chair'], mej: ['table'], table: ['table'], palang: ['bed'], khat: ['bed'],
  daraz: ['wardrobe', 'cupboard'], sofa: ['sofa'], dhoka: ['door'], jhyal: ['window'],
  cement: ['cement'], sariya: ['rod', 'rebar', 'iron'], rod: ['rod', 'rebar'],
  inta: ['brick'], baluwa: ['sand'], giti: ['aggregate', 'gravel'],
  tile: ['tile', 'tiles'], tiles: ['tile', 'tiles'], marble: ['marble'],
  commode: ['commode', 'toilet'], basin: ['basin'], dhara: ['tap', 'faucet'],
  pipe: ['pipe'], paint: ['paint'], rang: ['paint'], plywood: ['plywood'],
  kath: ['wood', 'timber'], screw: ['screw'], kila: ['nail'], kabja: ['hinge'],
};
// Speech-recognition near misses (सफा heard for सोफा/sofa): suggest the
// catalog product, never silently auto-select or create a duplicate.
export const NEAR_MISS_ALIASES: Record<string, string[]> = {
  safa: ['sofa'], sopha: ['sofa'], sofar: ['sofa'], 'सफा': ['sofa'],
  kursi2: ['chair'], cheyar: ['chair'], tebal: ['table'], siment: ['cement'],
};
export const isNearMissQuery = (q: string) => Boolean(NEAR_MISS_ALIASES[q.toLowerCase().trim()]);
const UNITS: Record<string, string> = {
  ota: 'pcs', wata: 'pcs', piece: 'pcs', pieces: 'pcs', pcs: 'pcs', pc: 'pcs',
  set: 'set', sets: 'set', box: 'box', boxes: 'box', bora: 'bag', bag: 'bag', bags: 'bag',
  kg: 'kg', kilo: 'kg', litre: 'ltr', liter: 'ltr', ltr: 'ltr', sqft: 'sqft', 'sq.ft': 'sqft',
  meter: 'm', metre: 'm', dozen: 'dozen', sheet: 'sheet', sheets: 'sheet', cft: 'cft',
};
const UNIT_SYNONYMS: string[][] = [
  ['pcs', 'pc', 'piece', 'pieces', 'ota', 'wata', 'unit', 'units'],
  ['set', 'sets'], ['box', 'boxes'], ['bag', 'bags', 'bora'],
  ['kg', 'kilo', 'kilogram', 'kilograms'], ['ltr', 'litre', 'liter', 'litres', 'liters'],
  ['m', 'meter', 'metre', 'meters', 'metres'], ['sqft', 'sq.ft'],
  ['sheet', 'sheets'], ['dozen'], ['cft'],
];
export function configuredUnits(product: ProductRef): string[] {
  const units = [product.baseUnitCode,
    ...(product.conversions ?? []).map((conversion) => conversion.unitCode)];
  return [...new Map(units.filter(Boolean).map((unit) => [unit.toLowerCase(), unit])).values()];
}
/**
 * Resolve a spoken unit against what the product actually supports.
 * Generic count words (ota/pcs/piece) mean "one of this product", so they
 * resolve to its configured base unit (e.g. Sofa 4 Head in set, Chair in
 * piece). A specific alternate (set/box/bag/kg...) is used only when that
 * unit or an equivalent synonym is configured; otherwise undefined tells
 * the caller to ask with the configured options instead of dead-ending.
 */
export function resolveConfiguredUnit(
  product: ProductRef, requested?: string, explicit = Boolean(requested),
): string | undefined {
  const configured = configuredUnits(product);
  if (!requested || !explicit) return product.baseUnitCode;
  const wanted = requested.toLowerCase();
  const exact = configured.find((unit) => unit.toLowerCase() === wanted);
  if (exact) return exact;
  if (UNIT_SYNONYMS[0].includes(wanted)) return product.baseUnitCode;
  const group = UNIT_SYNONYMS.find((synonyms) => synonyms.includes(wanted));
  return group
    ? configured.find((unit) => group.includes(unit.toLowerCase()))
    : undefined;
}

export function parseAmount(text: string): number | undefined {
  const tokens = tokenize(text);
  for (let i = 0; i < tokens.length; i++) {
    const base = numericToken(tokens[i]);
    if (base === undefined) continue;
    const mult = MULTIPLIERS[tokens[i + 1] ?? ''];
    if (mult) {
      let value = base * mult;
      // "1 lakh 50 hajar" compound
      const next = numericToken(tokens[i + 2] ?? '');
      const nextMult = MULTIPLIERS[tokens[i + 3] ?? ''];
      if (next !== undefined && nextMult && nextMult < mult) value += next * nextMult;
      return value;
    }
  }
  return undefined;
}
function numericToken(token: string): number | undefined {
  if (/^\d+(?:\.\d+)?$/.test(token)) return Number(token);
  return NEPALI_NUMBERS[token];
}
// Devanagari Nepali (voice input often returns Devanagari script) mapped
// to the roman tokens the parser/router understand. Unknown Devanagari
// words stay as-is; the agent clarifies rather than misfiring them into
// transactions (live bug: "के छ खबर" greeting became a sale).
export const DEVANAGARI_WORDS: Record<string, string> = {
  'के': 'ke', 'छ': 'chha', 'खबर': 'khabar', 'नमस्ते': 'namaste', 'नमस्कार': 'namaskar',
  'सन्चै': 'sanchai', 'आज': 'aja', 'हिसाब': 'hisab', 'बाँकी': 'baki', 'बाकी': 'baki',
  'कति': 'kati', 'बेचेँ': 'beche', 'बेचेको': 'becheko', 'बेच्यो': 'bechyo',
  'किन्यो': 'kinyo', 'किने': 'kine', 'किनेको': 'kineko', 'लाई': 'lai', 'ले': 'le',
  'बाट': 'bata', 'ओटा': 'ota', 'वटा': 'ota', 'हजार': 'hajar', 'लाख': 'lakh',
  'पैसा': 'paisa', 'तिरेको': 'tireko', 'पायो': 'payo', 'दिए': 'diye', 'दिएको': 'diyeko',
  'कुर्सी': 'chair', 'सोफा': 'sofa', 'टेबल': 'table', 'सिमेन्ट': 'cement',
  'उधारो': 'udharo', 'स्टक': 'stock', 'मूल्य': 'mulya', 'धन्यवाद': 'dhanyabad',
  'सहयोग': 'sahayog', 'गर्नुहोस्': 'garnus', 'गर': 'gara', 'होइन': 'hoina',
  'हो': 'ho', 'हुन्छ': 'huncha', 'रद्द': 'cancel', 'एक': 'ek', 'दुई': 'dui',
  'तीन': 'tin', 'चार': 'char', 'पाँच': 'panch', 'छह': 'chha', 'सात': 'sat',
  'आठ': 'aath', 'नौ': 'nau', 'दश': 'das', 'बीस': 'bis', 'सय': 'saya',
  'मैले': 'maile', 'नयाँ': 'naya', 'ग्राहक': 'grahak', 'सामान': 'saman',
  'पसल': 'pasal', 'बिक्री': 'bikri', 'खरिद': 'kharid', 'भुक्तानी': 'payment',
  'को': 'ko', 'मा': 'ma', 'छैन': 'chhaina', 'भयो': 'bhayo', 'राम': 'ram',
  'श्याम': 'shyam', 'सीता': 'sita', 'हरि': 'hari', 'देखाऊ': 'dekha', 'देखाउ': 'dekha',
  'मलाई': 'malai', 'हामीलाई': 'hamilai', 'किन्नुपर्ने': 'kinnuparne',
  'किन्नुपर्छ': 'kinnuparne', 'किन्नु': 'kinnu', 'किनेँ': 'kine', 'किनेका': 'kineko',
  'पर्ने': 'parne', 'चाहियो': 'chahiyo', 'चाहिएको': 'chahiyo', 'ल्याउनु': 'lyaye',
  'सप्लाईस': 'suppliers', 'सप्लायर्स': 'suppliers', 'सप्लायर': 'supplier', 'सनन': 'sanam',
  'ल्याएको': 'lyayeko', 'ल्याएँ': 'lyaye', 'ल्यायो': 'lyayo', 'लिएको': 'lieko',
  'लिएँ': 'liye', 'लिए': 'liye', 'लियो': 'liyo', 'किन्यौं': 'kinyeu', 'किनियो': 'kiniyo',
  'बेच्नु': 'beche', 'सफा': 'safa', 'गोटा': 'ota', 'प्रति': 'prati',
  'रुपैयाँ': 'rupaiya', 'रुपियाँ': 'rupaiya', 'करोड': 'karod',
  'जम्मा': 'jamma', 'सबै': 'sabai', 'कुल': 'kul', 'दर': 'rate',
  'दस': 'das', 'एघार': 'eghara', 'बाह्र': 'bahra', 'तेह्र': 'tehra', 'चौध': 'chaudha',
  'पन्ध्र': 'pandhra', 'सोह्र': 'sohra', 'सत्र': 'satra', 'अठार': 'athara',
  'उन्नाइस': 'unnais', 'पच्चीस': 'pachis', 'तीस': 'tis', 'चालीस': 'chalis',
  'पचास': 'pachas', 'साठी': 'sathi', 'सत्तरी': 'sattari', 'असी': 'asi', 'नब्बे': 'nabbe',
};
export function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}
export function normalizeDevanagariDigits(text: string): string {
  return text.replace(/[०-९]/g, (d) => String('०१२३४५६७८९'.indexOf(d)));
}
export function tokenize(text: string): string[] {
  const raw = normalizeDevanagariDigits(text).toLowerCase()
    .replace(/[.,!?;:'"()।]/g, ' ').split(/\s+/).filter(Boolean);
  const out: string[] = [];
  for (const token of raw) {
    if (DEVANAGARI_WORDS[token]) { out.push(DEVANAGARI_WORDS[token]); continue; }
    // Attached postpositions: सपनाबाट = सपना + बाट, रामलाई = राम + लाई.
    const suffix = ['वटा', 'ओटा', 'गोटा', 'बाट', 'लाई', 'ले', 'को', 'मा'].find(
      (suf) => token.endsWith(suf)
        && token.length > suf.length + (['वटा', 'ओटा', 'गोटा'].includes(suf) ? 0 : 1));
    if (suffix) {
      const stem = token.slice(0, -suffix.length);
      out.push(DEVANAGARI_WORDS[stem] ?? stem,
        DEVANAGARI_WORDS[suffix] ?? (['वटा', 'ओटा', 'गोटा'].includes(suffix) ? 'ota' : suffix));
    } else out.push(token);
  }
  return out;
}
/** Quantity-only follow-up answer: "दुईवटा", "2 ota", "dui ota", "दुई". */
export function parseQuantityOnly(text: string): number | undefined {
  const tokens = tokenize(text).filter((t) => !['ota', 'wata', 'piece', 'pieces', 'pcs', 'pc'].includes(t));
  if (tokens.length !== 1) return undefined;
  const value = numericToken(tokens[0]);
  return value !== undefined && value > 0 && value < 100000 ? value : undefined;
}
/** All money amounts stated in this message only (never prior context). */
export function messageAmounts(text: string): number[] {
  return extractAmounts(tokenize(text));
}

export function parseTranscript(raw: string): ParseResult {
  const text = raw.trim();
  const tokens = tokenize(text);
  const joined = ` ${tokens.join(' ')} `;
  const language = detectLanguage(tokens);
  const warnings: string[] = [];
  const confidence: Record<string, number> = {};

  if (/(aja|today).*(hisab|summary|report)|daily summary|hisab (dekha|bhan|sunau)/.test(joined)) {
    return { intent: 'daily_summary', language, confidence: { intent: 0.95 }, warnings };
  }
  // Read-only party balance: "Ram ko baki kati chha?", "Sita balance?"
  if (/(ko baki|balance|udharo kati|kati tirna|baki kati)/.test(joined)
    && !PRODUCT_ALIASES[tokens[0] ?? '']
    && !/(payo|paisakyo|tireko|diye|received|beche|bechyo|sold|kine|kinyo|bought)/.test(joined)) {
    const partyName = extractPartyName(tokens.filter((t) =>
      !['baki','balance','udharo','kati','chha','cha','ko','ho','tirna'].includes(t)));
    if (partyName) confidence.party = 0.8; else warnings.push('Whose balance? Say the customer or supplier name.');
    return { intent: 'check_party_balance', language, partyName,
      confidence: { intent: 0.9, ...confidence }, warnings };
  }
  const isStockQuery = /(kati|how (much|many)|stock|price|mulya|rate).*(chha|cha|ho|available|stock|price|mulya|rate|\?)/.test(joined)
    && !/(beche|bechyo|sold|kine|kinyo|bought)/.test(joined);
  if (isStockQuery) {
    const productQuery = extractProductQuery(tokens);
    if (productQuery) confidence.product = 0.8; else warnings.push('Which product? Say the product name.');
    return { intent: 'check_stock_price', language, productQuery, confidence: { intent: 0.9, ...confidence }, warnings };
  }

  const paidMatch = /(advance|paid|tireko|tire|diye|diyeko|payo|paisakyo)/.test(joined);
  const isPaymentOnly = /(payment|paisa|rakam)/.test(joined)
    && /(payo|paisakyo|tireko|tire|diye|received|paid|ayo|aayo|aayeko)/.test(joined)
    && !/(beche|bechyo|sold|kine|kinyo|bought|ota|piece)/.test(joined);
  const amounts = extractAmounts(tokens);

  if (isPaymentOnly) {
    const direction = /(diye|diyeko|tireko|tire|paid)/.test(joined) && !/(payo|received)/.test(joined)
      ? 'paid' : 'received';
    const partyName = extractPartyName(tokens);
    if (amounts[0] !== undefined) confidence.amount = 0.9; else warnings.push('Amount not heard. How much?');
    if (partyName) confidence.party = 0.75; else warnings.push('Party name not heard.');
    return { intent: 'record_payment', language, partyName, amountNpr: amounts[0],
      direction, confidence: { intent: 0.85, ...confidence }, warnings };
  }

  // Buyer-subject Nepali: "Ram le 65000 ko sofa kinyo" = Ram bought FROM
  // the shop -> sale. Shop-buying is "Supplier bata kinyo" (bata = from)
  // or "maile kinyo" (I bought) -> purchase.
  // Purchase verbs in every form Krishna actually speaks/types:
  // kinye/kineye (I bought), lieko/lyayeko (brought/took), kinnu (to buy).
  // A supplier-looking party name (Sanam Suppliers / सनन सप्लाईस, traders,
  // distributors) means the shop bought FROM them — never a sale to them.
  const supplierHint = /(supplier|suppliers|trader|traders|distributor|distributors|wholesale)/.test(joined);
  const purchaseVerb = /(kinye|kineye|kinyeu|kiniyo|kine|kinyo|kineko|kinera|kinnu|kinnuparne|chahiyo|bought|purchase|lyaye|lyayeko|lyaeko|lyayo|lieko|liye|liyo|kharid)/.test(joined);
  const saleVerb = /(beche|bechyo|becheko|bechne|sold|bikri)/.test(joined);
  const leIndex = tokens.indexOf('le');
  const buyerSubject = leIndex > 0
    && !['maile', 'hami', 'tapai', 'ma'].includes(tokens[leIndex - 1])
    && /(kinyo|kineko|kincha|kinya)/.test(joined)
    && !joined.includes(' bata ') && !supplierHint;
  const shopBuying = /(maile|malai|hamilai|hami le)/.test(joined) && purchaseVerb;
  const isPurchase = !saleVerb && (supplierHint && (purchaseVerb || joined.includes(' bata '))
    || shopBuying
    || (!buyerSubject && purchaseVerb && !joined.includes(' lai '))
    || joined.includes(' bata ') && purchaseVerb);
  const intent: VoiceIntent = isPurchase ? 'record_purchase' : 'record_sale';
  const intentConfidence = saleVerb || shopBuying || (joined.includes(' bata ') && purchaseVerb) ? 0.9
    : supplierHint && purchaseVerb ? 0.85
    : buyerSubject || purchaseVerb ? 0.8 : 0.55;
  if (supplierHint && isPurchase && leIndex > 0) {
    warnings.push('Party name looks like a supplier, so this is a purchase (kharid), not a sale. Check the card.');
  }
  let quantity = extractQuantity(tokens);
  const unitCode = tokens.map((t) => UNITS[t]).find(Boolean);
  const productQuery = extractProductQuery(tokens);
  const partyName = extractPartyName(tokens);
  // Amount order: total first, advance/paid second when present.
  // Rate vs total: "prati ota 12500" / "ek ko 12500" / "rate 12500" is
  // per piece; "jamma 50000" / "sabai ko 50000" / "50000 ma" is total.
  // Qty>1 amount with NO marker is ambiguous — clarify, never guess.
  const unitMarker = /(prati|per (piece|ota|unit)|ek ko|each|rate)/.test(joined);
  const totalMarker = /(jamma|total|sabai ko|kul|parne)/.test(joined)
    || new RegExp(`\\b${amounts[0] ?? ''} ma\\b`).test(joined)
    || /hajar ma|lakh ma/.test(joined);
  let amountKind: 'total' | 'unit' | 'ambiguous' | undefined;
  let unitPriceNpr: number | undefined;
  let totalNpr = amounts[0];
  const paidNpr = paidMatch && amounts.length > 1 ? amounts[1]
    : paidMatch && amounts.length === 1 && quantity !== undefined ? undefined : undefined;
  // Amount-only phrasing ("65000 ko sofa"): quantity defaults to 1, shown
  // editable on the draft card — never silently hidden.
  if (quantity === undefined && productQuery && totalNpr !== undefined) {
    quantity = 1;
    confidence.quantity = 0.5;
    warnings.push('Quantity not spoken — assumed 1. Check the card before confirming.');
  } else if (quantity !== undefined) confidence.quantity = 0.9;
  else warnings.push('Quantity not heard.');
  if (productQuery) confidence.product = 0.8; else warnings.push('Product not heard.');
  if (partyName) confidence.party = 0.6; else warnings.push('Party name not heard — a new party can be created on confirm.');
  if (totalNpr !== undefined) confidence.total = 0.9; else warnings.push('Total amount not heard; catalog price will be used.');
  if (paidNpr !== undefined) confidence.paid = 0.9;
  if (totalNpr !== undefined && quantity !== undefined) {
    if (unitMarker && quantity > 1) {
      amountKind = 'unit'; unitPriceNpr = totalNpr; totalNpr = totalNpr * quantity;
      warnings.push(`Rate Rs. ${unitPriceNpr.toLocaleString('en-IN')} x ${quantity} = total Rs. ${totalNpr.toLocaleString('en-IN')}.`);
    } else if (unitMarker || totalMarker || quantity === 1) {
      amountKind = unitMarker && quantity === 1 ? 'unit' : 'total';
      if (amountKind === 'unit') unitPriceNpr = totalNpr;
      else if (quantity > 1) warnings.push(`Rs. ${totalNpr.toLocaleString('en-IN')} total for ${quantity} `
        + `(rate Rs. ${Math.round((totalNpr / quantity) * 100) / 100} each).`);
    } else if (quantity > 1) {
      amountKind = 'ambiguous';
      warnings.push(`Rs. ${totalNpr.toLocaleString('en-IN')} total ho ki per piece ho? Confirm garnus.`);
    }
  }
  return { intent, language, partyName, productQuery, quantity, unitCode, unitExplicit: Boolean(unitCode),
    totalNpr, paidNpr, unitPriceNpr, amountKind,
    confidence: { intent: intentConfidence, ...confidence }, warnings };
}

function detectLanguage(tokens: string[]): 'ne' | 'en' | 'mixed' {
  const ne = tokens.filter((t) => ['lai', 'ota', 'hajar', 'lakh', 'becheko', 'beche', 'kineko',
    'aja', 'hisab', 'baki', 'balance', 'ko', 'ho', 'udharo', 'advance', 'ma', 'chha', 'hoina'].includes(t)).length;
  const en = tokens.filter((t) => ['sold', 'bought', 'to', 'for', 'the', 'how', 'much', 'today'].includes(t)).length;
  if (ne && en) return 'mixed';
  return ne ? 'ne' : en ? 'en' : 'mixed';
}
function extractAmounts(tokens: string[]): number[] {
  const amounts: number[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const base = numericToken(tokens[i]);
    if (base === undefined) continue;
    const mult = MULTIPLIERS[tokens[i + 1] ?? ''];
    if (mult) {
      let value = base * mult;
      const next = numericToken(tokens[i + 2] ?? '');
      const nextMult = MULTIPLIERS[tokens[i + 3] ?? ''];
      if (next !== undefined && nextMult && nextMult < mult) { value += next * nextMult; i += 2; }
      amounts.push(value); i += 1;
    } else if (base >= 100 && /^\d+$/.test(tokens[i]) && !UNITS[tokens[i + 1] ?? '']) {
      amounts.push(base); // plain rupee amount e.g. 15000
    }
  }
  return amounts;
}
function extractQuantity(tokens: string[]): number | undefined {
  // Explicit quantity first: "65000 ko sofa kinyo 1 ota" is qty 1, never
  // the Rs. 65,000 amount. Then number-before-product, then a small
  // number before an ordinary word ("20 chair").
  for (let i = 0; i < tokens.length; i++) {
    const value = numericToken(tokens[i]);
    if (value === undefined || MULTIPLIERS[tokens[i + 1] ?? '']) continue;
    if (tokens[i] === 'chha' && !UNITS[tokens[i + 1] ?? '']
      && !PRODUCT_ALIASES[tokens[i + 1] ?? '']) continue;
    if (UNITS[tokens[i + 1] ?? '']) return value;
  }
  for (let i = 0; i < tokens.length; i++) {
    const value = numericToken(tokens[i]);
    if (value === undefined || MULTIPLIERS[tokens[i + 1] ?? '']) continue;
    if (PRODUCT_ALIASES[tokens[i + 1] ?? ''] || NEAR_MISS_ALIASES[tokens[i + 1] ?? '']) return value;
  }
  for (let i = 0; i < tokens.length; i++) {
    const value = numericToken(tokens[i]);
    if (value === undefined || value >= 1000 || MULTIPLIERS[tokens[i + 1] ?? '']) continue;
    const next = tokens[i + 1];
    if (next && !['ma', 'lai', 'advance', 'rs', 'rupees', 'rupaiya', 'ko'].includes(next)) return value;
  }
  return undefined;
}
const STOP = new Set(['lai', 'ma', 'becheko', 'beche', 'bechyo', 'sold', 'kineko', 'kine', 'kinyo',
  'bought', 'advance', 'udharo', 'hajar', 'lakh', 'ota', 'wata', 'kati', 'chha', 'cha', 'stock',
  'price', 'mulya', 'rate', 'to', 'for', 'from', 'payment', 'paisa', 'payo', 'diye', 'tireko',
  'aja', 'hisab', 'baki', 'balance', 'ko', 'ho', 'rs', 'rupees', 'rupaiya', 'piece', 'pieces', 'pcs',
  'le', 'kinyo', 'kineko', 'kincha', 'kinya', 'hello', 'hi', 'malai', 'hamilai',
  'maile', 'kinnu', 'kinnuparne', 'parne', 'chahiyo', 'bata', 'prati', 'kharid',
  'kinye', 'kineye', 'kinyeu', 'kiniyo', 'lieko', 'liye', 'liyo', 'lyayeko', 'lyaeko', 'lyayo', 'lyaye',
  'prati', 'per', 'each', 'rate', 'jamma', 'total', 'sabai', 'kul']);
function extractProductQuery(tokens: string[]): string | undefined {
  const alias = tokens.find((t) => PRODUCT_ALIASES[t] || NEAR_MISS_ALIASES[t]);
  if (alias) return alias;
  const qtyIndex = tokens.findIndex((t, i) => numericToken(t) !== undefined && !MULTIPLIERS[tokens[i + 1] ?? '']);
  if (qtyIndex >= 0) {
    const after = tokens.slice(qtyIndex + 1).filter((t) => !STOP.has(t) && numericToken(t) === undefined);
    if (after.length) return after[0];
  }
  const words = tokens.filter((t) => !STOP.has(t) && numericToken(t) === undefined && !UNITS[t]);
  if (tokens.includes('kati')) return words[0];
  return words.length > 1 ? words[1] : undefined;
}
function extractPartyName(tokens: string[]): string | undefined {
  tokens = tokens.filter((t) => !['hello', 'hi', 'hey', 'namaste', 'malai', 'hamilai'].includes(t));
  const le = tokens.indexOf('le');
  if (le > 0 && !['maile', 'hami', 'tapai', 'ma'].includes(tokens[le - 1])) {
    return capitalize(tokens.slice(0, le).join(' '));
  }
  const lai = tokens.indexOf('lai');
  if (lai > 0) return capitalize(tokens.slice(0, lai).join(' '));
  const from = tokens.indexOf('from');
  if (from >= 0 && tokens[from + 1]) return capitalize(tokens[from + 1]);
  const to = tokens.indexOf('to');
  if (to >= 0 && tokens[to + 1] && !STOP.has(tokens[to + 1])) return capitalize(tokens[to + 1]);
  const bata = tokens.indexOf('bata');
  if (bata > 0) return capitalize(tokens.slice(0, bata).join(' '));
  if (tokens[0] && !STOP.has(tokens[0]) && numericToken(tokens[0]) === undefined
    && !PRODUCT_ALIASES[tokens[0]]) {
    // Leading multi-word party: "Sanam Suppliers sofa 4 ota" (no marker).
    const name: string[] = [];
    for (const t of tokens) {
      if (STOP.has(t) || numericToken(t) !== undefined || PRODUCT_ALIASES[t] || UNITS[t]) break;
      name.push(t); if (name.length >= 3) break;
    }
    return capitalize(name.join(' '));
  }
  return undefined;
}
function capitalize(s: string): string {
  return s.replace(/\b\w/g, (c) => c.toUpperCase());
}

// ---- Fuzzy matching with aliases ----
export function matchCandidates<T extends { id: string; name: string }>(
  query: string, items: T[], extraTerms: (item: T) => string[] = () => [],
): Candidate[] {
  const q = query.toLowerCase().trim();
  const terms = [q, ...(PRODUCT_ALIASES[q] ?? []), ...(NEAR_MISS_ALIASES[q] ?? [])];
  return items.map((item) => {
    // Empty terms (e.g. missing SKU) must never match: ''.includes x is
    // true for every query and made "chair" match Sofa at its price.
    const haystacks = [item.name.toLowerCase(), tokenize(item.name).join(' '),
      ...extraTerms(item).map((s) => s.toLowerCase())].filter((h) => h.trim().length > 1);
    let score = 0;
    for (const [termIndex, term] of terms.entries()) {
      const aliasFactor = termIndex === 0 ? 1
        : NEAR_MISS_ALIASES[q]?.includes(term) ? 0.9 : 0.97;
      for (const hay of haystacks) {
        if (hay === term) score = Math.max(score, aliasFactor);
        else if (hay.split(/\s+/).includes(term)) score = Math.max(score, 0.95);
        else if (hay.includes(term) || term.includes(hay)) score = Math.max(score, 0.85);
        else score = Math.max(score,
          Math.max(...hay.split(/\s+/).map((word) => similarity(term, word))) * 0.9);
      }
    }
    return { id: item.id, label: item.name, score: Math.round(score * 100) / 100 };
  }).filter((c) => c.score >= 0.5).sort((a, b) => b.score - a.score).slice(0, 3);
}
export function isAmbiguous(candidates: Candidate[]): boolean {
  return candidates.length > 1 && candidates[0].score - candidates[1].score < 0.12
    && candidates[0].score < 0.99;
}
function similarity(a: string, b: string): number {
  const dist = levenshtein(a, b);
  return 1 - dist / Math.max(a.length, b.length, 1);
}
function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) dp[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return dp[a.length][b.length];
}
