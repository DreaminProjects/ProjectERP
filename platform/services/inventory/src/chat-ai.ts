// Optional LLM intent-understanding layer for the Assistant chatbot.
//
// Security contract:
// - Provider keys are read from server environment ONLY. They are never
//   returned to clients, logged, or included in errors/status responses.
// - The LLM never posts anything. It only converts free-form Nepali /
//   English / Roman-Nepali text into a strictly validated intent object;
//   the existing DraftAction propose -> confirm/edit -> post pipeline and
//   tenant/auth checks decide everything after that.
// - Only the user's own message is sent to a provider (no catalog, party
//   lists, balances, or other tenant data). Read-only answers are computed
//   deterministically from the database by the controller.
// - Any provider failure falls through Groq -> Gemini -> Mistral -> the
//   deterministic parser. Chat keeps working with AI disabled/unconfigured.
import { messageAmounts, ParseResult, tokenize, VoiceIntent } from './voice-parser';

export type ChatProvider = 'groq' | 'gemini' | 'mistral';
export type AiIntent = VoiceIntent | 'general_question' | 'unknown'
  | 'greeting' | 'help' | 'low_stock' | 'top_udharo' | 'recent_transactions'
  | 'create_product' | 'create_party' | 'confirm_draft' | 'cancel_draft';

export interface AiUnderstanding {
  intent: AiIntent;
  language: 'ne' | 'en' | 'mixed';
  partyName?: string;
  productQuery?: string;
  quantity?: number;
  unitCode?: string;
  totalNpr?: number;
  paidNpr?: number;
  amountNpr?: number;
  direction?: 'received' | 'paid';
  confidence: number;
  reply?: string;
  provider: ChatProvider;
}

interface ProviderConfig {
  provider: ChatProvider;
  apiKey: string;
  model: string;
}

const DEFAULT_MODELS: Record<ChatProvider, string> = {
  groq: 'openai/gpt-oss-120b',
  gemini: 'gemini-3.8-flash',
  mistral: 'ministral-8b-2512',
};
const KEY_ENV: Record<ChatProvider, string> = {
  groq: 'GROQ_API_KEY', gemini: 'GEMINI_API_KEY', mistral: 'MISTRAL_API_KEY',
};
const MODEL_ENV: Record<ChatProvider, string> = {
  groq: 'CHAT_MODEL_GROQ', gemini: 'CHAT_MODEL_GEMINI', mistral: 'CHAT_MODEL_MISTRAL',
};
const ORDER: ChatProvider[] = ['groq', 'gemini', 'mistral'];
const UNITS = new Set(['pcs', 'pc', 'piece', 'pieces', 'ota', 'wata', 'set', 'box', 'bag', 'bora', 'kg', 'ltr', 'sqft', 'm', 'dozen', 'sheet', 'cft']);
const INTENTS = new Set<string>([
  'record_sale', 'record_purchase', 'record_payment', 'check_stock_price',
  'daily_summary', 'check_party_balance', 'general_question', 'unknown',
  'greeting', 'help', 'low_stock', 'top_udharo', 'recent_transactions',
  'create_product', 'create_party', 'confirm_draft', 'cancel_draft',
]);

function cleanKey(value: string | undefined): string {
  const key = (value ?? '').trim();
  if (!key || /^(replace-|your-|placeholder|changeme)/i.test(key)) return '';
  return key;
}

export function chatAiConfig(env: NodeJS.ProcessEnv = process.env) {
  const timeoutRaw = Number(env.CHAT_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(timeoutRaw)
    ? Math.min(60000, Math.max(1000, Math.trunc(timeoutRaw))) : 20000;
  const rateRaw = Number(env.CHAT_RATE_LIMIT_PER_MINUTE);
  const rateLimitPerMinute = Number.isFinite(rateRaw) && rateRaw > 0
    ? Math.min(600, Math.trunc(rateRaw)) : 20;
  const providers: ProviderConfig[] = ORDER.map((provider) => ({
    provider,
    apiKey: cleanKey(env[KEY_ENV[provider]]),
    model: (env[MODEL_ENV[provider]] ?? '').trim() || DEFAULT_MODELS[provider],
  }));
  return {
    enabled: /^(true|1|yes)$/i.test((env.CHAT_ENABLED ?? '').trim()),
    timeoutMs,
    rateLimitPerMinute,
    providers,
  };
}

/** Booleans + model names only. Never includes key material. */
export function chatAiStatus(env: NodeJS.ProcessEnv = process.env) {
  const config = chatAiConfig(env);
  const providers = Object.fromEntries(config.providers.map((p) => [
    p.provider, { configured: Boolean(p.apiKey), model: p.model },
  ]));
  return {
    enabled: config.enabled,
    available: config.enabled && config.providers.some((p) => p.apiKey),
    providers,
  };
}

const SYSTEM_PROMPT = [
  'You extract business intent from one message written in Nepali, English, Roman Nepali, or a mix,',
  'for a Nepal shop ERP (furniture, tiles/marble/sanitary, hardware).',
  'Reply with ONLY one JSON object, no markdown, with keys:',
  'intent (one of record_sale, record_purchase, record_payment, check_stock_price, daily_summary,',
  'check_party_balance, greeting, help, low_stock, top_udharo, recent_transactions,',
  'create_product, create_party, confirm_draft, cancel_draft, general_question, unknown),',
  'language (ne, en, or mixed),',
  'partyName, productQuery, quantity, unitCode, totalNpr, paidNpr, amountNpr,',
  'direction (received or paid, payments only), confidence (0 to 1), reply (general_question only).',
  'Amounts are NPR numbers: "15 hajar" = 15000, "1 lakh 50 hajar" = 150000.',
  'Devanagari digits/words count too: १० = 10, ५० हजार = 50000, पचास हजार = 50000.',
  '"मलाई भैरव सपनाबाट १० वटा सफा ५० हजार पर्ने किन्नुपर्ने थियो" is record_purchase:',
  'partyName भैरव सपना, productQuery sofa (सफा is a speech near-miss of सोफा), quantity 10, totalNpr 50000.',
  'Amounts and quantities must come from THIS message only — never from earlier context or examples.',
  'totalNpr is the full sale/purchase amount; paidNpr is advance/paid part; amountNpr is a payment amount.',
  'Buyer-subject Nepali "Ram le 65000 ko sofa kinyo" means Ram bought FROM the shop: record_sale,',
  'partyName Ram, productQuery sofa, totalNpr 65000, quantity 1 if not spoken.',
  '"Supplier bata kinyo" or "maile kinyo" means the shop bought: record_purchase.',
  'Extract only what the message actually says. Never invent products, parties, quantities, or amounts.',
  'Omit fields you are unsure about. For general_question, reply briefly and do not state any',
  'business figures, stock, or balances — you have no access to the shop data.',
  'Use unknown when the message is not about the shop or cannot be understood.',
].join(' ');

/** Strict schema validation of LLM output. Returns null on anything invalid. */
export function validateAiUnderstanding(
  value: unknown, provider: ChatProvider,
): AiUnderstanding | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const raw = value as Record<string, unknown>;
  if (typeof raw.intent !== 'string' || !INTENTS.has(raw.intent)) return null;
  const language = raw.language === 'ne' || raw.language === 'en' ? raw.language : 'mixed';
  const text = (v: unknown, max: number): string | undefined | null => {
    if (v === undefined || v === null || v === '') return undefined;
    if (typeof v !== 'string' || v.trim().length > max) return null;
    return v.trim();
  };
  const number = (v: unknown, max: number, allowZero: boolean): number | undefined | null => {
    if (v === undefined || v === null || v === '') return undefined;
    const n = typeof v === 'string' ? Number(v) : v;
    if (typeof n !== 'number' || !Number.isFinite(n) || n > max) return null;
    if (allowZero ? n < 0 : n <= 0) return null;
    return n;
  };
  const partyName = text(raw.partyName, 160);
  const productQuery = text(raw.productQuery, 160);
  const reply = text(raw.reply, 800);
  const quantity = number(raw.quantity, 1_000_000, false);
  const totalNpr = number(raw.totalNpr, 1e12, true);
  const paidNpr = number(raw.paidNpr, 1e12, true);
  const amountNpr = number(raw.amountNpr, 1e12, false);
  if (partyName === null || productQuery === null || reply === null || quantity === null
    || totalNpr === null || paidNpr === null || amountNpr === null) {
    return null;
  }
  const unitCode = typeof raw.unitCode === 'string' && UNITS.has(raw.unitCode.toLowerCase())
    ? raw.unitCode.toLowerCase() : undefined;
  const direction = raw.direction === 'received' || raw.direction === 'paid'
    ? raw.direction : undefined;
  const confidenceRaw = typeof raw.confidence === 'number' ? raw.confidence : 0.7;
  const confidence = Math.min(1, Math.max(0, confidenceRaw));
  if (paidNpr !== undefined && totalNpr !== undefined && paidNpr > totalNpr) return null;
  return {
    intent: raw.intent as AiIntent, language,
    partyName: partyName ?? undefined, productQuery: productQuery ?? undefined,
    quantity: quantity ?? undefined, unitCode,
    totalNpr: totalNpr ?? undefined, paidNpr: paidNpr ?? undefined,
    amountNpr: amountNpr ?? undefined, direction, confidence,
    reply: reply ?? undefined, provider,
  };
}

function parseJsonText(text: string): unknown {
  const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(cleaned);
}

type FetchFn = typeof fetch;

async function callOpenAiCompatible(
  config: ProviderConfig, url: string, message: string,
  timeoutMs: number, fetchFn: FetchFn,
): Promise<unknown> {
  const response = await fetchFn(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: JSON.stringify({
      model: config.model, temperature: 0, max_tokens: 500,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: SYSTEM_PROMPT },
        { role: 'user', content: message },
      ],
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error(`${config.provider} request failed`);
  const data: any = await response.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') throw new Error(`${config.provider} empty response`);
  return parseJsonText(content);
}

async function callGemini(
  config: ProviderConfig, message: string, timeoutMs: number, fetchFn: FetchFn,
): Promise<unknown> {
  const url = 'https://generativelanguage.googleapis.com/v1beta/models/'
    + `${encodeURIComponent(config.model)}:generateContent`;
  const response = await fetchFn(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': config.apiKey },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
      contents: [{ role: 'user', parts: [{ text: message }] }],
      generationConfig: {
        temperature: 0, maxOutputTokens: 500, responseMimeType: 'application/json',
      },
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) throw new Error('gemini request failed');
  const data: any = await response.json();
  const content = data?.candidates?.[0]?.content?.parts
    ?.map((part: any) => part?.text ?? '').join('');
  if (!content) throw new Error('gemini empty response');
  return parseJsonText(content);
}

/**
 * Try providers in order. Returns null when AI is disabled, unconfigured,
 * or every provider fails/returns invalid output — caller then uses the
 * deterministic parser result. Errors are swallowed without logging any
 * request/response material (which could contain the user's message).
 */
export async function understandWithAi(
  message: string,
  options: { env?: NodeJS.ProcessEnv; fetchFn?: FetchFn } = {},
): Promise<AiUnderstanding | null> {
  const config = chatAiConfig(options.env ?? process.env);
  if (!config.enabled) return null;
  const fetchFn = options.fetchFn ?? fetch;
  const text = message.slice(0, 2000);
  for (const provider of config.providers) {
    if (!provider.apiKey) continue;
    try {
      const raw = provider.provider === 'groq'
        ? await callOpenAiCompatible(provider,
            'https://api.groq.com/openai/v1/chat/completions', text, config.timeoutMs, fetchFn)
        : provider.provider === 'mistral'
          ? await callOpenAiCompatible(provider,
              'https://api.mistral.ai/v1/chat/completions', text, config.timeoutMs, fetchFn)
          : await callGemini(provider, text, config.timeoutMs, fetchFn);
      const validated = validateAiUnderstanding(raw, provider.provider);
      if (validated) return validated;
    } catch { /* fall through to next provider / deterministic parser */ }
  }
  return null;
}

/**
 * Deterministic-first: only spend AI quota when the parser result is
 * incomplete or probably a guess (e.g. default sale with no sale/purchase
 * verb). Complete standard commands never leave the server.
 */
export function deterministicNeedsAi(parsed: ParseResult, transcript: string): boolean {
  const joined = ` ${tokenize(transcript).join(' ')} `;
  switch (parsed.intent) {
    case 'daily_summary':
      return false;
    case 'check_party_balance':
      return !parsed.partyName;
    case 'check_stock_price':
      return !parsed.productQuery;
    case 'record_payment':
      return !parsed.partyName || !parsed.amountNpr;
    default: {
      if (!parsed.quantity || !parsed.productQuery) return true;
      const hasVerb = /(beche|bechyo|becheko|sold|kinye|kine|kinyo|kineko|kinnu|kinnuparne|chahiyo|bought|purchase|lyaye|lyayeko|lieko|liye|kharid|supplier|suppliers|sale)/.test(joined);
      const hasPartyMarker = /( lai | bata | to | from )/.test(joined);
      return !hasVerb && !hasPartyMarker;
    }
  }
}

/** Convert validated AI output into the parser result shape the pipeline uses. */
export function aiToParseResult(ai: AiUnderstanding, fallback: ParseResult,
  transcript = ''): ParseResult | null {
  if (!['record_sale', 'record_purchase', 'record_payment', 'check_stock_price',
    'daily_summary', 'check_party_balance'].includes(ai.intent)) return null;
  // Strong deterministic direction (supplier/bata/purchase verb, or sale
  // verb) beats an LLM flip: Sanam Suppliers purchase must stay purchase.
  if ((fallback.confidence.intent ?? 0) >= 0.85
    && (fallback.intent === 'record_purchase' || fallback.intent === 'record_sale')
    && (ai.intent === 'record_purchase' || ai.intent === 'record_sale')
    && ai.intent !== fallback.intent) {
    ai = { ...ai, intent: fallback.intent };
  }
  const sameIntent = ai.intent === fallback.intent;
  const pick = <T,>(aiValue: T | undefined, fallbackValue: T | undefined): T | undefined =>
    aiValue ?? (sameIntent ? fallbackValue : undefined);
  const warnings: string[] = [];
  // Amount guard: LLM figures must be stated in THIS message. A figure
  // from earlier context/examples (stale 65000) is replaced by the
  // deterministic message amount, or dropped with a warning.
  const stated = transcript ? messageAmounts(transcript) : [];
  const guardAmount = (value: number | undefined, fallbackValue: number | undefined,
    label: string): number | undefined => {
    if (value === undefined || !stated.length) return value;
    const qty = ai.quantity ?? fallback.quantity;
    const ok = stated.includes(value)
      || (qty !== undefined && qty > 0 && stated.some((a) => a * qty === value || a / qty === value));
    if (ok) return value;
    warnings.push(`AI ${label} did not match this message — used the amount you stated.`);
    return fallbackValue !== undefined && stated.includes(fallbackValue)
      ? fallbackValue : stated[0];
  };
  const guardedTotal = guardAmount(ai.totalNpr, sameIntent ? fallback.totalNpr : undefined, 'total');
  const guardedPaid = ai.paidNpr !== undefined && stated.length && !stated.includes(ai.paidNpr)
    ? (sameIntent && fallback.paidNpr !== undefined && stated.includes(fallback.paidNpr)
      ? fallback.paidNpr : undefined) : ai.paidNpr;
  const guardedAmount = guardAmount(ai.amountNpr, sameIntent ? fallback.amountNpr : undefined, 'amount');
  const result: ParseResult = {
    intent: ai.intent as VoiceIntent,
    language: ai.language,
    partyName: pick(ai.partyName, fallback.partyName),
    productQuery: pick(ai.productQuery, fallback.productQuery),
    quantity: pick(ai.quantity, fallback.quantity),
    unitCode: pick(ai.unitCode, fallback.unitCode), unitExplicit: Boolean(ai.unitCode ?? fallback.unitExplicit),
    totalNpr: guardedTotal ?? (sameIntent ? fallback.totalNpr : undefined),
    paidNpr: guardedPaid ?? (sameIntent ? fallback.paidNpr : undefined),
    amountNpr: guardedAmount ?? (sameIntent ? fallback.amountNpr : undefined),
    direction: pick(ai.direction, fallback.direction),
    confidence: { ...(sameIntent ? fallback.confidence : {}), intent: ai.confidence },
    warnings,
  };
  if ((result.intent === 'record_sale' || result.intent === 'record_purchase')) {
    if (!result.quantity && result.productQuery && result.totalNpr !== undefined) {
      result.quantity = 1;
      result.confidence.quantity = 0.5;
      warnings.push('Quantity not spoken — assumed 1. Check the card before confirming.');
    }
    if (!result.quantity) warnings.push('Quantity not heard.');
    if (!result.productQuery) warnings.push('Product not heard.');
    if (!result.partyName) warnings.push('Party name not heard — a new party can be created on confirm.');
    if (result.totalNpr === undefined) warnings.push('Total amount not heard; catalog price will be used.');
    if (result.quantity && result.quantity > 1 && result.totalNpr !== undefined) {
      warnings.push(`Rs. ${result.totalNpr.toLocaleString('en-IN')} treated as the total for ${result.quantity} `
        + `(Rs. ${Math.round((result.totalNpr / result.quantity) * 100) / 100} each) — edit the card if that was per piece.`);
    }
  }
  if (result.intent === 'record_payment') {
    if (!result.amountNpr) warnings.push('Amount not heard. How much?');
    if (!result.partyName) warnings.push('Party name not heard.');
  }
  if (result.intent === 'check_stock_price' && !result.productQuery) {
    warnings.push('Which product? Say the product name.');
  }
  if (result.intent === 'check_party_balance' && !result.partyName) {
    warnings.push('Whose balance? Say the customer or supplier name.');
  }
  return result;
}

/** Simple per tenant+user sliding-window limiter for AI calls. */
export class ChatRateLimiter {
  private readonly hits = new Map<string, number[]>();

  allow(key: string, limitPerMinute: number, now = Date.now()): boolean {
    const windowStart = now - 60_000;
    const recent = (this.hits.get(key) ?? []).filter((t) => t > windowStart);
    if (recent.length >= limitPerMinute) {
      this.hits.set(key, recent);
      return false;
    }
    recent.push(now);
    this.hits.set(key, recent);
    if (this.hits.size > 5000) {
      for (const [k, v] of this.hits) {
        if (!v.some((t) => t > windowStart)) this.hits.delete(k);
      }
    }
    return true;
  }
}
