// Krishna 2026-12-28: talking PURCHASE, assistant made a SALE draft to
// supplier सनन सप्लाईस (Sanam Suppliers), Sofa 4 x 12500 = 50000 udharo,
// then clarification with stale Ram/sofa chips. Regression: purchase
// verbs + supplier-name hint + party-role flip + dynamic chips.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTranscript } = require('../services/inventory/dist/voice-parser.js');
const { routeAgentMessage, clarify } = require('../services/inventory/dist/agent-router.js');
const { aiToParseResult } = require('../services/inventory/dist/chat-ai.js');
const { DraftActionsController } =
  require('../services/inventory/dist/draft-actions.controller.js');

const purchases = [
  'Sanam Suppliers bata 4 ota sofa 50000 ma kinye',
  'Sanam Suppliers bata 4 ota sofa 50 hajar ma kineko',
  'सनन सप्लाईसबाट ४ वटा सोफा ५० हजारमा किनेँ',
  'सनन सप्लाईस बाट ४ वटा सोफा ५०००० मा ल्याएको',
  'Sanam Suppliers le 4 ota sofa 50000 ma kinyo',
  'maile Sanam bata 4 ota sofa 50000 ma lieko',
  'supplier bata sofa kinnu chha 4 ota 50000',
  'Sanam Traders bata 10 ota chair 30000 ma lyayeko',
];
for (const text of purchases) {
  test(`purchase not sale: ${text}`, () => {
    const parsed = parseTranscript(text);
    assert.equal(parsed.intent, 'record_purchase', JSON.stringify(parsed));
    assert.equal(parsed.quantity, text.includes('10') ? 10 : 4);
  });
}
test('exact Krishna case amounts', () => {
  const parsed = parseTranscript('सनन सप्लाईसबाट ४ वटा सोफा ५० हजारमा किनेँ');
  assert.equal(parsed.totalNpr, 50000);
  assert.match(parsed.partyName, /Sanam Suppliers/i);
  assert.ok(parsed.confidence.intent >= 0.85);
  assert.ok(parsed.confidence.party <= 0.6); // unmatched name, honest
});
test('real sale stays sale', () => {
  assert.equal(parseTranscript('Ram le 65000 ko sofa kinyo').intent, 'record_sale');
  assert.equal(parseTranscript('Ram lai 20 ota chair 15 hajar ma becheko').intent, 'record_sale');
  assert.equal(parseTranscript('रामले सोफा किन्यो ६५ हजारमा').intent, 'record_sale');
});
test('clarify chips are dynamic, not stale Ram examples', () => {
  const route = clarify('mixed', 'Sanam Suppliers sofa 4 ota 50000');
  assert.ok(route.suggestions.some((s) => s.includes('Sanam Suppliers bata')));
  assert.ok(!route.suggestions.some((s) => s.startsWith('Ram le')));
});
test('correction follow-up switches draft to purchase', () => {
  const route = routeAgentMessage('hoina, purchase ho', true);
  assert.equal(route.intent, 'edit_draft');
  assert.deepEqual(route.edit, { field: 'intent', value: 'record_purchase' });
  const back = routeAgentMessage('kharid hoina, bikri ho', true);
  assert.deepEqual(back.edit, { field: 'intent', value: 'record_sale' });
});
test('LLM cannot flip strong deterministic purchase to sale', () => {
  const fallback = parseTranscript('Sanam Suppliers bata 4 ota sofa 50000 ma kinye');
  const ai = { intent: 'record_sale', language: 'mixed', partyName: 'Sanam Suppliers',
    productQuery: 'sofa', quantity: 4, totalNpr: 50000, confidence: 0.9 };
  assert.equal(aiToParseResult(ai, fallback, 'Sanam Suppliers bata 4 ota sofa 50000 ma kinye').intent,
    'record_purchase');
});
test('known supplier party flips sale draft to purchase, zero posting', async () => {
  const tenant = '44444444-4444-4444-8444-444444444444';
  const user = '66666666-6666-4666-8666-666666666666';
  const supplier = { id: '22222222-2222-4222-8222-222222222222',
    name: 'Sanam Suppliers', partyType: 'supplier' };
  let inserts = 0;
  const db = { query: async (sql) => {
    if (sql.includes('INSERT INTO draft_actions')) {
      inserts += 1;
      return { rowCount: 1, rows: [{ id: 'draft-1', intent: 'record_purchase', status: 'proposed' }] };
    }
    if (sql.includes('FROM account_parties')) return { rowCount: 1, rows: [supplier] };
    return { rowCount: 0, rows: [] };
  } };
  process.env.CATALOG_SERVICE_URL = 'http://catalog.test';
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ products: [
    { id: '11111111-1111-4111-8111-111111111111', name: 'Sofa 4 Head', sku: 'SO4',
      baseUnitCode: 'pcs', salePriceNpr: '65000', expectedCostNpr: '45000' }] }) });
  try {
    const controller = new DraftActionsController(db, {}, {});
    // Even phrased as buyer-subject, saved supplier role wins.
    const result = await controller.parse({
      transcript: 'Sanam Suppliers le 4 ota sofa 50000 ma kinyo', source: 'text',
      idempotencyKey: '33333333-3333-4333-8333-333333333333',
    }, tenant, user, JSON.stringify(['sales:write', 'purchases:write']));
    assert.equal(result.intent, 'record_purchase');
    assert.ok(result.warnings.some((w) => /supplier|purchase/i.test(w)));
    assert.equal(inserts, 1); // draft only, nothing posted
  } finally { global.fetch = realFetch; delete process.env.CATALOG_SERVICE_URL; }
});

test('rate vs total markers', () => {
  const rate = parseTranscript('Sanam Suppliers bata 4 ota sofa prati ota 12500 ma kinye');
  assert.equal(rate.amountKind, 'unit'); assert.equal(rate.unitPriceNpr, 12500);
  assert.equal(rate.totalNpr, 50000);
  const ekko = parseTranscript('Ram lai 4 ota chair ek ko 5000 becheko');
  assert.equal(ekko.amountKind, 'unit'); assert.equal(ekko.totalNpr, 20000);
  const jamma = parseTranscript('Sanam bata 4 ota sofa jamma 50000 kinye');
  assert.equal(jamma.amountKind, 'total'); assert.equal(jamma.totalNpr, 50000);
  const ma = parseTranscript('Sanam bata 4 ota sofa 50000 ma kinye');
  assert.equal(ma.amountKind, 'total');
  const amb = parseTranscript('Sanam bata 4 ota sofa 50000 kinye');
  assert.equal(amb.amountKind, 'ambiguous');
  const one = parseTranscript('Ram le 65000 ko sofa kinyo');
  assert.notEqual(one.amountKind, 'ambiguous');
});
