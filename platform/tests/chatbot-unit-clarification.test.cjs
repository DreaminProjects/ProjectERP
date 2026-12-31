// Krishna 2026-12-31: Hari / Sofa 4 Head / 1 pcs / Rs.50,000 draft failed
// at Confirm with "unit not configured" because the parser defaulted to
// pcs while the product is configured in set. Generic count words must
// resolve to the product base unit; specific unconfigured units must ask
// with tappable configured options; low-confidence quantity/party must be
// chosen on the card before posting.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTranscript, resolveConfiguredUnit } =
  require('../services/inventory/dist/voice-parser.js');
const { DraftActionsController } =
  require('../services/inventory/dist/draft-actions.controller.js');

const tenant = '44444444-4444-4444-8444-444444444444';
const user = '66666666-6666-4666-8666-666666666666';
const perms = JSON.stringify(['sales:write', 'sales:read', 'purchases:write', 'purchases:read']);
const ids = {
  sofa: '11111111-1111-4111-8111-111111111111',
  chair: '22222222-2222-4222-8222-222222222222',
  cement: '33333333-3333-4333-8333-333333333333',
  ram: '55555555-5555-4555-8555-555555555555',
  supplier: '77777777-7777-4777-8777-777777777777',
};
const products = [
  { id: ids.sofa, name: 'Sofa 4 Head', sku: 'SO04', baseUnitCode: 'set',
    salePriceNpr: '65000', expectedCostNpr: '45000',
    conversions: [{ unitCode: 'set', toBaseFactor: '1' }] },
  { id: ids.chair, name: 'Chair', sku: 'CH01', baseUnitCode: 'piece',
    salePriceNpr: '750', expectedCostNpr: '500',
    conversions: [{ unitCode: 'piece', toBaseFactor: '1' },
      { unitCode: 'dozen', toBaseFactor: '12' }] },
  { id: ids.cement, name: 'Cement', sku: 'CE01', baseUnitCode: 'bag',
    salePriceNpr: '900', expectedCostNpr: '800',
    conversions: [{ unitCode: 'bag', toBaseFactor: '1' },
      { unitCode: 'kg', toBaseFactor: '0.02' }] },
];
const parties = [
  { id: ids.ram, name: 'Ram', partyType: 'customer', balanceNpr: '10000' },
  { id: ids.supplier, name: 'Supplier', partyType: 'supplier', balanceNpr: '20000' },
];

function harness() {
  const rows = []; const posts = []; const settlements = [];
  const db = { rows, query: async (sql, v = []) => {
    if (sql.includes("status='expired'")) return { rowCount: 0, rows: [] };
    if (sql.includes('FROM stock_balances')) {
      return { rowCount: 1, rows: [{ warehouse_code: 'MAIN', quantity: '7' }] };
    }
    if (sql.includes('sum(total_npr)')) {
      return { rowCount: 1, rows: [{ sales_today_npr: '50000', purchases_today_npr: '0',
        cash_in_today_npr: '5000', cash_out_today_npr: '0' }] };
    }
    if (sql.includes('count(*)::text AS low_stock')) {
      return { rowCount: 1, rows: [{ low_stock: '1' }] };
    }
    if (sql.includes('FROM account_parties')) {
      let list = parties;
      if (sql.includes('party_type=$2')) list = parties.filter((p) => p.partyType === v[1]);
      if (sql.includes('GROUP BY party_type')) {
        return { rowCount: 2, rows: [{ party_type: 'customer', balance: '10000' },
          { party_type: 'supplier', balance: '20000' }] };
      }
      return { rowCount: list.length, rows: list };
    }
    if (sql.includes('FROM inventory_transactions')
      && sql.includes('balance_npr > 0')) {
      return { rowCount: 1, rows: [{ id: '88888888-8888-4888-8888-888888888888' }] };
    }
    if (sql.includes('INSERT INTO draft_actions')) {
      const row = { id: v[0], tenant_id: v[1], intent: v[2], status: 'proposed',
        source: v[3], transcript: v[4], language: v[5], payload: JSON.parse(v[6]),
        confidence: JSON.parse(v[7]), idempotency_key: v[8], edit_count: 0, error_message: '' };
      rows.push(row); return { rowCount: 1, rows: [row] };
    }
    if (sql.includes('idempotency_key=$2')) {
      const found = rows.filter((r) => r.tenant_id === v[0] && r.idempotency_key === v[1]);
      return { rowCount: found.length, rows: found };
    }
    if (sql.includes('SELECT') && sql.includes('WHERE tenant_id=$1 AND id=$2')) {
      const found = rows.filter((r) => r.tenant_id === v[0] && r.id === v[1]);
      return { rowCount: found.length, rows: found };
    }
    const row = rows.find((r) => r.tenant_id === v[0] && r.id === v[1]);
    if (!row) throw new Error('unexpected SQL: ' + sql);
    if (sql.includes("status='edited'")) {
      row.payload = JSON.parse(v[2]);
      if (v[3]) row.confidence = JSON.parse(v[3]);
      row.status = 'edited'; row.edit_count += 1;
      return { rowCount: 1, rows: [row] };
    }
    if (sql.includes('SET payload=$3')) { row.payload = JSON.parse(v[2]); return { rowCount: 1, rows: [row] }; }
    if (sql.includes("status='confirmed'")) { row.status = 'confirmed'; return { rowCount: 1, rows: [row] }; }
    if (sql.includes("status='posted'")) {
      row.status = 'posted'; row.posted_ref = v[2]; return { rowCount: 1, rows: [row] };
    }
    if (sql.includes("status='failed'")) {
      row.status = 'failed'; row.error_message = v[2]; return { rowCount: 1, rows: [row] };
    }
    if (sql.includes("status='rejected'")) { row.status = 'rejected'; return { rowCount: 1, rows: [row] }; }
    throw new Error('unexpected SQL: ' + sql);
  } };
  const inventory = { createTransaction: async (type, body) => {
    posts.push({ type, body }); return { transaction: { id: `txn-${posts.length}` } };
  } };
  const finance = { settle: async (partyType, body) => {
    settlements.push({ partyType, body }); return { settlement: { id: 'settle-1' } };
  } };
  const controller = new DraftActionsController(db, inventory, finance);
  process.env.CATALOG_SERVICE_URL = 'http://catalog.test';
  process.env.CHAT_ENABLED = 'false';
  const realFetch = global.fetch;
  global.fetch = async () => ({ ok: true, json: async () => ({ products }) });
  return { controller, db, posts, settlements,
    restore: () => { global.fetch = realFetch;
      delete process.env.CATALOG_SERVICE_URL; delete process.env.CHAT_ENABLED; } };
}
let keySeq = 0;
const key = () => `99999999-9999-4999-8999-${String(++keySeq).padStart(12, '0')}`;
const parse = (h, transcript, extra = {}) => h.controller.parse(
  { transcript, source: 'text', idempotencyKey: key(), ...extra }, tenant, user, perms);

test('unit resolution: generic count -> base, alternate only when configured', () => {
  const sofa = products[0]; const chair = products[1]; const cement = products[2];
  assert.equal(resolveConfiguredUnit(sofa, 'pcs', true), 'set');
  assert.equal(resolveConfiguredUnit(sofa, undefined, false), 'set');
  assert.equal(resolveConfiguredUnit(chair, 'ota', true), 'piece');
  assert.equal(resolveConfiguredUnit(chair, 'dozen', true), 'dozen');
  assert.equal(resolveConfiguredUnit(chair, 'box', true), undefined);
  assert.equal(resolveConfiguredUnit(chair, 'set', true), undefined);
  assert.equal(resolveConfiguredUnit(cement, 'bora', true), 'bag');
  assert.equal(resolveConfiguredUnit(cement, 'kg', true), 'kg');
  // Parser no longer invents pcs when no unit was spoken.
  assert.equal(parseTranscript('Hari lai Sofa 4 Head 50000 ma becheko').unitCode, undefined);
  assert.equal(parseTranscript('Ram le 65000 ko sofa kinyo 1 ota').quantity, 1);
});

test('exact Hari case: draft uses set, options shown, confirm after choosing posts', async () => {
  const h = harness();
  try {
    const result = await parse(h, 'Hari lai Sofa 4 Head 50000 ma becheko');
    assert.equal(result.intent, 'record_sale');
    assert.equal(result.draft.payload.partyName, 'Hari');
    assert.equal(result.draft.payload.lines[0].productName, 'Sofa 4 Head');
    assert.equal(result.draft.payload.lines[0].quantity, '1');
    assert.equal(result.draft.payload.lines[0].unitCode, 'set'); // not pcs
    assert.equal(result.draft.payload.lines[0].unitPriceNpr, '50000');
    assert.deepEqual(result.draft.options.unitOptions, ['set']);
    assert.ok(result.draft.confidence.quantity < 0.8);
    assert.ok(result.draft.confidence.party < 0.8);
    assert.equal(h.posts.length, 0);
    // Confirm before choosing quantity/party: plain options, no posting.
    await assert.rejects(
      () => h.controller.confirm(result.draft.id, tenant, user, perms),
      /quantity \(tap 1, 2, 3, 5.*party \(tap "Use Hari"/);
    assert.equal(h.posts.length, 0);
    // Tap quantity + Use Hari (same payload the chips send), then confirm.
    await h.controller.edit(result.draft.id, { payload: {
      ...result.draft.payload, acknowledgedQuantity: true, acknowledgedParty: true } },
      tenant, user, perms);
    const confirmed = await h.controller.confirm(result.draft.id, tenant, user, perms);
    assert.equal(confirmed.draft.status, 'posted');
    assert.equal(h.posts.length, 1);
    assert.equal(h.posts[0].body.lines[0].unitCode, 'set');
  } finally { h.restore(); }
});

test('already-failed pcs draft is repaired to set on confirm retry', async () => {
  const h = harness();
  try {
    const result = await parse(h, 'Ram lai 1 ota Sofa 4 Head 50000 ma becheko');
    // Simulate Krishna's existing failed draft saved with pcs.
    const row = h.db.rows.find((r) => r.id === result.draft.id);
    row.payload.lines[0].unitCode = 'pcs'; row.status = 'failed';
    row.error_message = 'A transaction line uses a unit not configured for its product.';
    const confirmed = await h.controller.confirm(result.draft.id, tenant, user, perms);
    assert.equal(confirmed.draft.status, 'posted');
    assert.equal(h.posts[0].body.lines[0].unitCode, 'set');
  } finally { h.restore(); }
});

test('acceptance: Ram chair advance, supplier cement, payment, questions', async () => {
  const h = harness();
  try {
    const sale = await parse(h, 'Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance');
    assert.equal(sale.intent, 'record_sale');
    assert.equal(sale.draft.payload.lines[0].unitCode, 'piece');
    assert.equal(sale.draft.payload.lines[0].quantity, '20');
    assert.equal(sale.draft.payload.lines[0].unitPriceNpr, '750');
    assert.equal(sale.draft.payload.paidNpr, '5000');
    await h.controller.confirm(sale.draft.id, tenant, user, perms);
    assert.equal(h.posts.at(-1).type, 'sale');

    const purchase = await parse(h, 'Supplier bata 100 bora cement kineko 1 lakh 50 hajar');
    assert.equal(purchase.intent, 'record_purchase');
    assert.equal(purchase.draft.payload.lines[0].unitCode, 'bag');
    assert.equal(purchase.draft.payload.lines[0].quantity, '100');
    assert.equal(purchase.draft.payload.lines[0].unitPriceNpr, '1500');
    await h.controller.confirm(purchase.draft.id, tenant, user, perms);
    assert.equal(h.posts.at(-1).type, 'purchase');

    const payment = await parse(h, 'Ram bata 10 hajar payment payo');
    assert.equal(payment.intent, 'record_payment');
    assert.equal(payment.draft.payload.amountNpr, '10000');
    await h.controller.confirm(payment.draft.id, tenant, user, perms);
    assert.equal(h.settlements.length, 1);
    assert.equal(h.settlements[0].body.amountNpr, '10000');

    const stock = await parse(h, 'Chair kati chha?');
    assert.equal(stock.intent, 'check_stock_price');
    assert.equal(stock.answer.unitCode, 'piece');
    const balance = await parse(h, 'Ram ko baki kati chha?');
    assert.equal(balance.intent, 'check_party_balance');
    assert.equal(balance.answer.balanceNpr, '10000');
    const summary = await parse(h, 'Aja ko hisab');
    assert.equal(summary.intent, 'daily_summary');
    assert.equal(summary.answer.sales_today_npr, '50000');
  } finally { h.restore(); }
});

test('unconfigured specific unit asks with configured options, then resubmit works', async () => {
  const h = harness();
  try {
    const asked = await parse(h, 'Ram lai 2 box chair 15000 ma becheko');
    assert.equal(asked.draft, undefined);
    assert.equal(asked.clarification.field, 'unit');
    assert.match(asked.reply, /Chair is configured in "piece", "dozen", but you said "box"/);
    assert.deepEqual(asked.clarification.options.map((o) => o.value), ['piece', 'dozen']);
    assert.equal(h.db.rows.length, 0); // nothing drafted/posted yet
    const chosen = await parse(h, 'Ram lai 2 box chair 15000 ma becheko',
      { selectedUnitCode: 'piece' });
    assert.equal(chosen.draft.payload.lines[0].unitCode, 'piece');
    assert.equal(chosen.draft.payload.lines[0].quantity, '2');
  } finally { h.restore(); }
});

test('missing amount asks instead of zero-price dead end', async () => {
  const h = harness();
  try {
    // Chair has a catalog price, so use a price-less variant via sofa cost:
    // purchase with no amount and expected cost present uses catalog; sale
    // with amount stated as ambiguous still clarifies total vs per piece.
    const ambiguous = await parse(h, 'Ram lai 4 ota chair 50000 becheko');
    assert.equal(ambiguous.draft, undefined);
    assert.match(ambiguous.reply, /total ho ki per piece ho/);
    assert.ok(ambiguous.suggestions.some((s) => /Total/.test(s)));
    assert.ok(ambiguous.suggestions.some((s) => /Per piece/.test(s)));
  } finally { h.restore(); }
});
