// Supervised-agent slice: auto-detect intent and respond accordingly.
// Conversation, read-only answers from data, draft control by chat text,
// clarification instead of dead ends. Zero unconfirmed postings throughout.
const test = require('node:test');
const assert = require('node:assert/strict');
const { routeAgentMessage, parseDraftEdit, parserGuessIsWeak } =
  require('../services/inventory/dist/agent-router.js');
const { DraftActionsController } =
  require('../services/inventory/dist/draft-actions.controller.js');

const tenant = '44444444-4444-4444-8444-444444444444';
const user = '66666666-6666-4666-8666-666666666666';
const product = '11111111-1111-4111-8111-111111111111';
const party = '22222222-2222-4222-8222-222222222222';
const key = '33333333-3333-4333-8333-333333333333';
const perms = JSON.stringify(['sales:write', 'sales:read', 'purchases:write', 'customers:write']);
const parties = [
  { id: party, name: 'Ram', partyType: 'customer', balanceNpr: '10000' },
  { id: '77777777-7777-4777-8777-777777777777', name: 'Shyam', partyType: 'customer', balanceNpr: '25000' },
];

function fakeDb() {
  const rows = [];
  return { rows, query: async (sql, v = []) => {
    if (sql.includes("status='expired'")) return { rowCount: 0, rows: [] };
    if (sql.includes('FROM stock_balances')) {
      return { rowCount: 1, rows: [{ product_id: product, quantity: '3' }] };
    }
    if (sql.includes('FROM inventory_transactions tr')) {
      return { rowCount: 1, rows: [{ transactionType: 'sale', totalNpr: '65000',
        balanceNpr: '65000', createdAt: '2026-12-23', partyName: 'Ram' }] };
    }
    if (sql.includes('FROM account_parties')) {
      const list = sql.includes('balance_npr > 0')
        ? [...parties].sort((a, b) => Number(b.balanceNpr) - Number(a.balanceNpr)) : parties;
      return { rowCount: list.length, rows: list };
    }
    if (sql.includes('INSERT INTO draft_actions')) {
      const row = { id: v[0], tenant_id: v[1], intent: v[2], status: 'proposed', source: v[3],
        transcript: v[4], language: v[5], payload: JSON.parse(v[6]),
        confidence: JSON.parse(v[7]), idempotency_key: v[8], edit_count: 0, error_message: '' };
      rows.push(row); return { rowCount: 1, rows: [row] };
    }
    if (sql.includes('idempotency_key=$2')) {
      const r = rows.filter((x) => x.tenant_id === v[0] && x.idempotency_key === v[1]);
      return { rowCount: r.length, rows: r };
    }
    if (sql.includes('SELECT') && sql.includes('WHERE tenant_id=$1 AND id=$2')) {
      const r = rows.filter((x) => x.tenant_id === v[0] && x.id === v[1]);
      return { rowCount: r.length, rows: r };
    }
    const row = rows.find((x) => x.tenant_id === v[0] && x.id === v[1]);
    if (sql.includes("status='edited'")) {
      row.payload = JSON.parse(v[2]); if (v[3]) row.confidence = JSON.parse(v[3]); row.status = 'edited'; row.edit_count += 1;
      return { rowCount: 1, rows: [row] };
    }
    if (sql.includes("status='rejected'")) { row.status = 'rejected'; return { rowCount: 1, rows: [row] }; }
    if (sql.includes("status='confirmed'")) { row.status = 'confirmed'; return { rowCount: 1, rows: [row] }; }
    if (sql.includes("status='posted'")) {
      row.status = 'posted'; row.posted_ref = v[2]; return { rowCount: 1, rows: [row] };
    }
    if (sql.includes("status='failed'")) { row.status = 'failed'; return { rowCount: 1, rows: [row] }; }
    throw new Error('unexpected SQL: ' + sql);
  } };
}

function controllerWithCatalog() {
  const db = fakeDb();
  const posts = [];
  const inventory = { createTransaction: async (type, body) => {
    posts.push({ type, body }); return { transaction: { id: 'sale-record-1' } };
  } };
  const controller = new DraftActionsController(db, inventory, {});
  process.env.CATALOG_SERVICE_URL = 'http://catalog.test';
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ products: [
    { id: product, name: 'Sofa', baseUnitCode: 'pcs', salePriceNpr: '65000' }] }) });
  return { controller, db, posts, restore: () => {
    global.fetch = realFetch; delete process.env.CATALOG_SERVICE_URL;
  } };
}

test('router classifies conversation, questions, create, draft control', () => {
  assert.equal(routeAgentMessage('namaste', false).intent, 'greeting');
  assert.equal(routeAgentMessage('hello', false).intent, 'greeting');
  assert.equal(routeAgentMessage('help', false).intent, 'help');
  assert.equal(routeAgentMessage('ke garna sakchhau?', false).intent, 'help');
  assert.equal(routeAgentMessage('dhanyabad', false).intent, 'thanks');
  assert.equal(routeAgentMessage('kun stock sakina lagyo?', false).intent, 'low_stock');
  assert.equal(routeAgentMessage('sabaibhanda dherai udharo kas ko chha?', false).intent, 'top_udharo');
  assert.equal(routeAgentMessage('pachhillo bikri dekha', false).intent, 'recent_transactions');
  assert.equal(routeAgentMessage('naya customer Hari add gara', false).intent, 'create_party');
  assert.equal(routeAgentMessage('naya product wardrobe add gara', false).intent, 'create_product');
  assert.equal(routeAgentMessage('confirm gara', true).intent, 'confirm_draft');
  assert.equal(routeAgentMessage('ho', true).intent, 'confirm_draft');
  assert.equal(routeAgentMessage('cancel gara', true).intent, 'cancel_draft');
  assert.equal(routeAgentMessage('haina', true).intent, 'cancel_draft');
  // No pending draft: confirm clarifies instead of erroring.
  assert.equal(routeAgentMessage('confirm gara', false).intent, 'clarify');
  // Business commands fall through to the parser pipeline.
  assert.equal(routeAgentMessage('Ram le 65000 ko sofa kinyo', false), null);
  assert.equal(routeAgentMessage('Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance', true), null);
  assert.equal(routeAgentMessage('aja ko hisab', false), null);
  assert.equal(routeAgentMessage('Ram ko baki kati chha?', false), null);
});

test('draft edits parse quantity, price, paid, party swap', () => {
  assert.deepEqual(parseDraftEdit('tyo 2 ota gar'), { field: 'quantity', value: '2' });
  assert.deepEqual(parseDraftEdit('price 60000 gar'), { field: 'unitPriceNpr', value: '60000' });
  assert.deepEqual(parseDraftEdit('advance 5 hajar gar'), { field: 'paidNpr', value: '5000' });
  assert.deepEqual(parseDraftEdit('Ram hoina Shyam'), { field: 'partyName', value: 'Shyam' });
  assert.equal(parseDraftEdit('Ram lai 20 ota chair'), null);
  assert.equal(parserGuessIsWeak(
    { intent: 'record_sale', productQuery: 'qwer' }, 'asdf qwer'), true);
});

test('greeting and help answer with suggestions, no draft, no posting', async () => {
  const { controller, posts, restore } = controllerWithCatalog();
  try {
    const greet = await controller.parse({ transcript: 'namaste', source: 'text' }, tenant, user, perms);
    assert.equal(greet.intent, 'greeting');
    assert.match(greet.reply, /Namaste/);
    assert.ok(greet.suggestions.length >= 3);
    const help = await controller.parse({ transcript: 'help', source: 'text' }, tenant, user, perms);
    assert.match(help.reply, /Confirm/);
    assert.equal(posts.length, 0);
  } finally { restore(); }
});

test('read-only agent questions answer from data', async () => {
  const { controller, restore } = controllerWithCatalog();
  try {
    const low = await controller.parse(
      { transcript: 'kun stock sakina lagyo?', source: 'text' }, tenant, user, perms);
    assert.equal(low.intent, 'low_stock');
    assert.match(low.reply, /Sofa 3 pcs/);
    const top = await controller.parse(
      { transcript: 'sabaibhanda dherai udharo kas ko chha?', source: 'text' }, tenant, user, perms);
    assert.match(top.reply, /Shyam Rs\. 25,000/);
    const recent = await controller.parse(
      { transcript: 'pachhillo bikri dekha', source: 'text' }, tenant, user, perms);
    assert.match(recent.reply, /Bikri Ram Rs\. 65,000/);
  } finally { restore(); }
});

test('gibberish clarifies with options instead of a nonsense draft', async () => {
  const { controller, db, posts, restore } = controllerWithCatalog();
  try {
    const result = await controller.parse(
      { transcript: 'asdf qwer zxcv', source: 'text', idempotencyKey: key }, tenant, user, perms);
    assert.equal(result.intent, 'clarify');
    assert.ok(result.suggestions.length >= 3);
    assert.equal(result.draft, undefined);
    assert.equal(db.rows.length, 0);
    assert.equal(posts.length, 0);
  } finally { restore(); }
});

test('acceptance flow: sale draft, edit by text, confirm by text posts once', async () => {
  const { controller, posts, restore } = controllerWithCatalog();
  try {
    const drafted = await controller.parse(
      { transcript: 'Ram le 65000 ko sofa kinyo', source: 'text', idempotencyKey: key },
      tenant, user, perms);
    assert.equal(drafted.draft.status, 'proposed');
    assert.equal(posts.length, 0); // zero unconfirmed postings
    const draftId = drafted.draft.id;

    const edited = await controller.parse(
      { transcript: 'tyo 2 ota gar', source: 'text', pendingDraftId: draftId }, tenant, user, perms);
    assert.equal(edited.intent, 'edit_draft');
    assert.equal(edited.draft.payload.lines[0].quantity, '2');
    assert.equal(posts.length, 0);

    const swapped = await controller.parse(
      { transcript: 'Ram hoina Shyam', source: 'text', pendingDraftId: draftId }, tenant, user, perms);
    assert.equal(swapped.draft.payload.partyName, 'Shyam');
    assert.equal(posts.length, 0);

    const confirmed = await controller.parse(
      { transcript: 'confirm gara', source: 'text', pendingDraftId: draftId }, tenant, user, perms);
    assert.equal(confirmed.draft.status, 'posted');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].type, 'sale');
  } finally { restore(); }
});

test('cancel by text posts nothing; create-party returns recovery card', async () => {
  const { controller, posts, restore } = controllerWithCatalog();
  try {
    const drafted = await controller.parse(
      { transcript: 'Ram le 65000 ko sofa kinyo', source: 'text', idempotencyKey: key },
      tenant, user, perms);
    const cancelled = await controller.parse(
      { transcript: 'cancel gara', source: 'text', pendingDraftId: drafted.draft.id },
      tenant, user, perms);
    assert.equal(cancelled.draft.status, 'rejected');
    assert.equal(posts.length, 0);

    const create = await controller.parse(
      { transcript: 'naya customer Hari add gara', source: 'text' }, tenant, user, perms);
    assert.equal(create.intent, 'create_party');
    assert.equal(create.needsParty.name, 'Hari');
    assert.equal(create.needsParty.partyType, 'customer');
    assert.ok(create.needsParty.parties.length >= 2);
  } finally { restore(); }
});

test('live bug: Devanagari greeting "के छ खबर" is smalltalk, never a sale', async () => {
  assert.equal(routeAgentMessage('के छ खबर', false).intent, 'greeting');
  assert.equal(routeAgentMessage('नमस्ते', false).intent, 'greeting');
  assert.equal(routeAgentMessage('ke chha khabar', false).intent, 'greeting');
  assert.equal(routeAgentMessage('sanchai chha?', false).intent, 'greeting');
  const { controller, db, posts, restore } = controllerWithCatalog();
  try {
    // Even with a pending draft context, greeting inherits no price/product.
    const drafted = await controller.parse(
      { transcript: 'Ram le 65000 ko sofa kinyo', source: 'voice', idempotencyKey: key },
      tenant, user, perms);
    const greet = await controller.parse(
      { transcript: 'के छ खबर', source: 'voice', pendingDraftId: drafted.draft.id },
      tenant, user, perms);
    assert.equal(greet.intent, 'greeting');
    assert.equal(greet.draft, undefined);
    assert.equal(greet.needsProduct, undefined);
    assert.equal(db.rows.length, 1); // only the real sale draft
    assert.equal(posts.length, 0);
    // Unclear Devanagari clarifies instead of product recovery.
    const unclear = await controller.parse(
      { transcript: 'झ्याल ढोका बनाउने मान्छे', source: 'voice',
        idempotencyKey: '88888888-8888-4888-8888-888888888888' }, tenant, user, perms);
    assert.equal(unclear.intent, 'clarify');
    assert.equal(unclear.needsProduct, undefined);
    // Devanagari daily summary + balance still work.
    assert.equal(routeAgentMessage('आज को हिसाब', false), null); // parser intent
  } finally { restore(); }
});

test('live case: sale with advance shows total, paid, udharo balance', async () => {
  const { controller, posts, restore } = controllerWithCatalog();
  try {
    // Catalog mock returns Sofa; chair query falls to recovery, so use the
    // exact phrasing shape with the mocked product for the draft math.
    const result = await controller.parse(
      { transcript: 'Ram lai 20 ota sofa, 15 hajar ma, 5 hajar advance',
        source: 'text', idempotencyKey: key }, tenant, user, perms);
    assert.equal(result.draft.intent, 'record_sale');
    const line = result.draft.payload.lines[0];
    assert.equal(line.quantity, '20');
    assert.equal(line.unitPriceNpr, '750'); // 15000 / 20 derived
    assert.equal(result.draft.payload.paidNpr, '5000'); // advance kept, not dropped
    const total = Number(line.quantity) * Number(line.unitPriceNpr);
    assert.equal(total, 15000);
    assert.equal(total - Number(result.draft.payload.paidNpr), 10000); // udharo
    assert.equal(posts.length, 0); // zero unconfirmed postings
    const confirmed = await controller.parse(
      { transcript: 'confirm gara', source: 'text', pendingDraftId: result.draft.id },
      tenant, user, perms);
    assert.equal(confirmed.draft.status, 'posted');
    assert.equal(posts.length, 1);
    assert.equal(posts[0].body.paidNpr, '5000'); // advance posts with the sale
  } finally { restore(); }
});

test('live case: Devanagari purchase voice, near-miss sofa, no stale price', async () => {
  const { parseTranscript, messageAmounts } =
    require('../services/inventory/dist/voice-parser.js');
  const { aiToParseResult } = require('../services/inventory/dist/chat-ai.js');
  const msg = 'hello मलाई भैरव सपनाबाट १० वटा सफा ५० हजार पर्ने किन्नुपर्ने थियो।';
  const parsed = parseTranscript(msg);
  assert.equal(parsed.intent, 'record_purchase');
  assert.equal(parsed.partyName, 'भैरव सपना');
  assert.equal(parsed.quantity, 10); // १० Devanagari numerals
  assert.equal(parsed.totalNpr, 50000); // ५० हजार
  assert.deepEqual(messageAmounts(msg), [50000]);
  assert.match(parsed.warnings.join(' '), /total for 10/);
  // Devanagari number words too.
  assert.equal(parseTranscript('मलाई पचास हजार पर्ने सोफा किन्नुपर्ने थियो').totalNpr, 50000);
  // Mocked LLM returning the stale 65000: guard replaces with stated amount.
  const guarded = aiToParseResult(
    { intent: 'record_purchase', language: 'ne', partyName: 'भैरव सपना',
      productQuery: 'सफा', quantity: 10, totalNpr: 65000, confidence: 0.9,
      provider: 'groq' }, parsed, msg);
  assert.equal(guarded.totalNpr, 50000);
  assert.match(guarded.warnings.join(' '), /did not match this message/);

  const { controller, db, posts, restore } = controllerWithCatalog();
  try {
    // Catalog has Sofa: near-miss सफा suggests it before create-new.
    const result = await controller.parse(
      { transcript: msg, source: 'voice', idempotencyKey: key }, tenant, user, perms);
    assert.equal(result.intent, 'record_purchase');
    assert.match(result.reply, /Did you mean "Sofa"/);
    assert.equal(result.needsProduct.suggestions[0].label, 'Sofa');
    assert.equal(result.needsProduct.priceKind, 'purchase');
    assert.equal(result.needsProduct.partyName, 'भैरव सपना');
    assert.equal(result.needsProduct.quantity, 10);
    assert.equal(result.needsProduct.totalNpr, 50000);
    assert.equal(result.needsProduct.unitPriceNpr, 5000); // 10 x 5000, never 65000
    assert.equal(result.draft, undefined);
    assert.equal(posts.length, 0);
    // Tapping the suggestion resubmits and drafts the purchase at 5000 each.
    const drafted = await controller.parse(
      { transcript: msg, source: 'voice', idempotencyKey: key,
        selectedProductId: product }, tenant, user, perms);
    assert.equal(drafted.draft.intent, 'record_purchase');
    assert.equal(drafted.draft.payload.partyName, 'भैरव सपना');
    assert.equal(drafted.draft.payload.lines[0].quantity, '10');
    assert.equal(drafted.draft.payload.lines[0].unitPriceNpr, '5000');
    assert.equal(db.rows.length, 1);
    assert.equal(posts.length, 0); // still unconfirmed
  } finally { restore(); }
});

test('pitch-critical: stock question, quantity follow-up, no stale values', async () => {
  const { parseQuantityOnly } = require('../services/inventory/dist/voice-parser.js');
  assert.equal(parseQuantityOnly('दुईवटा'), 2);
  assert.equal(parseQuantityOnly('2 ota'), 2);
  assert.equal(parseQuantityOnly('dui ota'), 2);
  assert.equal(parseQuantityOnly('छवटा'), 6);
  const { controller, posts, restore } = controllerWithCatalog(); // catalog: Sofa only
  try {
    // 1) Unknown-product stock question: catalog answer, never sale recovery.
    const stock = await controller.parse(
      { transcript: 'Chair kati chha?', source: 'text', idempotencyKey: key },
      tenant, user, perms);
    assert.equal(stock.intent, 'check_stock_price');
    assert.match(stock.reply, /catalog ma chhaina/);
    assert.equal(stock.needsProduct.priceKind, 'catalog');
    assert.equal(stock.needsProduct.unitPriceNpr, undefined);
    assert.equal(stock.needsProduct.totalNpr, undefined);
    assert.equal(stock.draft, undefined);
    // 2) Quantity clarification resumes on follow-up answer.
    const ask = await controller.parse(
      { transcript: 'Ram lai sofa', source: 'text', idempotencyKey: key },
      tenant, user, perms);
    assert.match(ask.reply, /kati ota/);
    assert.equal(ask.pendingCommand, 'Ram lai sofa');
    const resumed = await controller.parse(
      { transcript: 'दुईवटा', source: 'voice', idempotencyKey: key,
        pendingCommand: ask.pendingCommand }, tenant, user, perms);
    assert.equal(resumed.draft.intent, 'record_sale');
    assert.equal(resumed.draft.payload.lines[0].quantity, '2');
    assert.equal(posts.length, 0);
    // 3) Sequential unrelated commands: no first-command values leak.
    const first = await controller.parse(
      { transcript: 'Ram le 65000 ko wardrobe kinyo', source: 'text',
        idempotencyKey: '99999999-9999-4999-8999-999999999999' }, tenant, user, perms);
    assert.equal(first.needsProduct.unitPriceNpr, 65000);
    const second = await controller.parse(
      { transcript: 'Chair kati chha?', source: 'text',
        idempotencyKey: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' }, tenant, user, perms);
    assert.equal(second.needsProduct.unitPriceNpr, undefined);
    assert.equal(second.needsProduct.totalNpr, undefined);
    assert.ok(!JSON.stringify(second.needsProduct).includes('65000'));
  } finally { restore(); }
});
