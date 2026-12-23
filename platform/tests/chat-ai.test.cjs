// LLM chatbot layer: mocked providers only — no real keys, no network.
// Invariants: keys never leak into responses/status, AI only proposes
// drafts (zero unconfirmed postings), every failure falls back to the
// deterministic parser.
const test = require('node:test');
const assert = require('node:assert/strict');
const {
  chatAiStatus, validateAiUnderstanding, understandWithAi,
  deterministicNeedsAi, ChatRateLimiter,
} = require('../services/inventory/dist/chat-ai.js');
const { parseTranscript } = require('../services/inventory/dist/voice-parser.js');
const { DraftActionsController } = require('../services/inventory/dist/draft-actions.controller.js');

const FAKE = 'fake-test-key-not-real';
const tenant = '44444444-4444-4444-8444-444444444444';
const user = '66666666-6666-4666-8666-666666666666';
const party = '22222222-2222-4222-8222-222222222222';
const product = '55555555-5555-4555-8555-555555555555';
const key = '33333333-3333-4333-8333-333333333333';
const perms = JSON.stringify(['sales:write', 'sales:read', 'purchases:write']);

const envAll = {
  CHAT_ENABLED: 'true', GROQ_API_KEY: FAKE, GEMINI_API_KEY: FAKE, MISTRAL_API_KEY: FAKE,
};
const saleJson = {
  intent: 'record_sale', language: 'mixed', partyName: 'Ram', productQuery: 'kursi',
  quantity: 2, unitCode: 'pcs', totalNpr: 15000, paidNpr: 0, confidence: 0.9,
};
const openAiReply = (obj) => ({
  ok: true, status: 200,
  json: async () => ({ choices: [{ message: { content: JSON.stringify(obj) } }] }),
});
const geminiReply = (obj) => ({
  ok: true, status: 200,
  json: async () => ({ candidates: [{ content: { parts: [{ text: JSON.stringify(obj) }] } }] }),
});
const fail = { ok: false, status: 429, json: async () => ({}) };

test('status reports booleans/models only, never key material', () => {
  const status = chatAiStatus(envAll);
  assert.equal(status.available, true);
  assert.equal(status.providers.groq.configured, true);
  assert.equal(status.providers.gemini.model, 'gemini-3.8-flash');
  assert.ok(!JSON.stringify(status).includes(FAKE));
  assert.equal(chatAiStatus({ CHAT_ENABLED: 'false', GROQ_API_KEY: FAKE }).available, false);
  assert.equal(chatAiStatus({ CHAT_ENABLED: 'true' }).available, false);
});

test('validation rejects bad intents, ranges, oversized strings, paid>total', () => {
  assert.equal(validateAiUnderstanding({ intent: 'delete_everything' }, 'groq'), null);
  assert.equal(validateAiUnderstanding({ intent: 'record_sale', quantity: -1 }, 'groq'), null);
  assert.equal(validateAiUnderstanding({ intent: 'record_sale', quantity: 1e9 }, 'groq'), null);
  assert.equal(validateAiUnderstanding(
    { intent: 'record_sale', partyName: 'x'.repeat(500) }, 'groq'), null);
  assert.equal(validateAiUnderstanding(
    { intent: 'record_sale', totalNpr: 100, paidNpr: 200 }, 'groq'), null);
  assert.equal(validateAiUnderstanding('not json object', 'groq'), null);
  const ok = validateAiUnderstanding(saleJson, 'groq');
  assert.equal(ok.intent, 'record_sale');
  assert.equal(ok.quantity, 2);
});

test('provider chain: Groq fails, Gemini answers; invalid JSON falls through', async () => {
  const urls = [];
  const fetchFn = async (url) => {
    urls.push(url);
    if (url.includes('groq')) return fail;
    if (url.includes('generativelanguage')) return geminiReply(saleJson);
    return fail;
  };
  const ai = await understandWithAi('aaja Ram le kursi lagyo', { env: envAll, fetchFn });
  assert.equal(ai.provider, 'gemini');
  assert.equal(ai.intent, 'record_sale');
  assert.equal(urls.length, 2);

  const badJson = async (url) => (url.includes('mistral')
    ? openAiReply(saleJson)
    : { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'oops' } }],
        candidates: [{ content: { parts: [{ text: '{"intent":"hack"}' }] } }] }) });
  const ai2 = await understandWithAi('x', { env: envAll, fetchFn: badJson });
  assert.equal(ai2.provider, 'mistral');
});

test('all providers down or disabled -> null (deterministic fallback), no fetch when off', async () => {
  let calls = 0;
  const fetchFn = async () => { calls += 1; return fail; };
  assert.equal(await understandWithAi('x', { env: envAll, fetchFn }), null);
  assert.equal(calls, 3);
  calls = 0;
  assert.equal(await understandWithAi('x',
    { env: { CHAT_ENABLED: 'false', GROQ_API_KEY: FAKE }, fetchFn }), null);
  assert.equal(calls, 0);
});

test('deterministic-first: standard commands need no AI, paraphrases do', () => {
  assert.equal(deterministicNeedsAi(
    parseTranscript('Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance'),
    'Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance'), false);
  assert.equal(deterministicNeedsAi(parseTranscript('Aja ko hisab'), 'Aja ko hisab'), false);
  assert.equal(deterministicNeedsAi(
    parseTranscript('Ram ko baki kati chha?'), 'Ram ko baki kati chha?'), false);
  assert.equal(deterministicNeedsAi(
    parseTranscript('Aaja Ram le 2 ota kursi lagyo, 15 hajar pachhi dinchha'),
    'Aaja Ram le 2 ota kursi lagyo, 15 hajar pachhi dinchha'), true);
});

test('rate limiter caps per user per minute', () => {
  const limiter = new ChatRateLimiter();
  const now = Date.now();
  assert.equal(limiter.allow('t:u', 2, now), true);
  assert.equal(limiter.allow('t:u', 2, now), true);
  assert.equal(limiter.allow('t:u', 2, now), false);
  assert.equal(limiter.allow('t:other', 2, now), true);
  assert.equal(limiter.allow('t:u', 2, now + 61000), true);
});

function controllerWithDb() {
  const inserted = [];
  const db = { query: async (sql, v = []) => {
    if (sql.includes('FROM account_parties')) {
      return { rowCount: 1, rows: [{ id: party, name: 'Ram', partyType: 'customer' }] };
    }
    if (sql.includes('idempotency_key=$2')) return { rowCount: 0, rows: [] };
    if (sql.includes('INSERT INTO draft_actions')) {
      const row = { id: v[0], intent: v[2], status: 'proposed', source: v[3],
        transcript: v[4], payload: JSON.parse(v[6]) };
      inserted.push(row); return { rowCount: 1, rows: [row] };
    }
    throw new Error('unexpected SQL: ' + sql);
  } };
  const neverPost = { createTransaction: async () => { throw new Error('must not post'); } };
  const neverSettle = { settle: async () => { throw new Error('must not settle'); } };
  return { controller: new DraftActionsController(db, neverPost, neverSettle), inserted };
}

test('AI paraphrase becomes a proposed draft only; key never in response', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, envAll, { CATALOG_SERVICE_URL: 'http://catalog.test' });
  const realFetch = global.fetch;
  global.fetch = async (url) => {
    if (String(url).includes('groq')) return openAiReply(saleJson);
    if (String(url).includes('catalog.test')) {
      return { ok: true, json: async () => ({ products: [
        { id: product, name: 'Chair', baseUnitCode: 'pcs', salePriceNpr: '7500' }] }) };
    }
    return fail;
  };
  try {
    const { controller, inserted } = controllerWithDb();
    const result = await controller.parse(
      { transcript: 'Aaja Ram le 2 ota kursi lagyo, 15 hajar pachhi dinchha',
        source: 'text', idempotencyKey: key }, tenant, user, perms);
    assert.equal(result.understanding.mode, 'ai');
    assert.equal(result.understanding.provider, 'groq');
    assert.equal(result.draft.status, 'proposed'); // zero unconfirmed postings
    assert.equal(inserted.length, 1);
    assert.equal(result.draft.payload.lines[0].quantity, '2');
    assert.equal(result.draft.payload.lines[0].unitPriceNpr, '7500');
    assert.ok(!JSON.stringify(result).includes(FAKE));
    // chat-status is authenticated and key-free
    const status = controller.chatStatus(tenant, user, perms);
    assert.equal(status.available, true);
    assert.ok(!JSON.stringify(status).includes(FAKE));
    assert.throws(() => controller.chatStatus(undefined, user, perms), /tenant/);
  } finally {
    global.fetch = realFetch;
    for (const k of Object.keys(envAll)) delete process.env[k];
    delete process.env.CATALOG_SERVICE_URL;
    Object.assign(process.env, saved);
  }
});

test('AI down + standard command: deterministic draft still created', async () => {
  const saved = { ...process.env };
  Object.assign(process.env, envAll, { CATALOG_SERVICE_URL: 'http://catalog.test' });
  const realFetch = global.fetch;
  let providerCalls = 0;
  global.fetch = async (url) => {
    if (String(url).includes('catalog.test')) {
      return { ok: true, json: async () => ({ products: [
        { id: product, name: 'Chair', baseUnitCode: 'pcs', salePriceNpr: '750' }] }) };
    }
    providerCalls += 1; return fail;
  };
  try {
    const { controller, inserted } = controllerWithDb();
    const result = await controller.parse(
      { transcript: 'Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance',
        source: 'text', idempotencyKey: key }, tenant, user, perms);
    assert.equal(result.understanding.mode, 'deterministic');
    assert.equal(result.draft.status, 'proposed');
    assert.equal(inserted.length, 1);
    assert.equal(providerCalls, 0); // quota saved on standard commands
  } finally {
    global.fetch = realFetch;
    for (const k of Object.keys(envAll)) delete process.env[k];
    delete process.env.CATALOG_SERVICE_URL;
    Object.assign(process.env, saved);
  }
});
