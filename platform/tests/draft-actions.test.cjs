const test = require('node:test');
const assert = require('node:assert/strict');
const { DraftActionsController, validatePayload, parseCreate } =
  require('../services/inventory/dist/draft-actions.controller.js');

const tenant = '44444444-4444-4444-8444-444444444444';
const otherTenant = '55555555-5555-4555-8555-555555555555';
const user = '66666666-6666-4666-8666-666666666666';
const product = '11111111-1111-4111-8111-111111111111';
const party = '22222222-2222-4222-8222-222222222222';
const key = '33333333-3333-4333-8333-333333333333';
const perms = JSON.stringify(['sales:write', 'sales:read', 'purchases:write']);
const salePayload = { partyId: party, partyName: 'Ram', paidNpr: '5000', lines: [
  { productId: product, productName: 'Chair', quantity: '20', unitCode: 'pcs', unitPriceNpr: '750' }] };

function fakeDb() {
  const rows = [];
  return { rows, query: async (sql, v = []) => {
    if (sql.includes('UPDATE draft_actions SET status=\'expired\'')) return { rowCount: 0, rows: [] };
    if (sql.startsWith('\n      INSERT') || sql.includes('INSERT INTO draft_actions')) {
      const row = { id: v[0], tenant_id: v[1], intent: v[2], status: 'proposed', source: v[3],
        transcript: v[4], language: v[5], payload: JSON.parse(v[6]), confidence: JSON.parse(v[7]),
        idempotency_key: v[8], created_by: v[9], edit_count: 0, error_message: '' };
      rows.push(row); return { rowCount: 1, rows: [row] };
    }
    if (sql.includes('idempotency_key=$2')) {
      const r = rows.filter((x) => x.tenant_id === v[0] && x.idempotency_key === v[1]);
      return { rowCount: r.length, rows: r };
    }
    if (sql.includes('WHERE tenant_id=$1 AND id=$2') && sql.includes('SELECT') && !sql.includes('UPDATE')) {
      const r = rows.filter((x) => x.tenant_id === v[0] && x.id === v[1]);
      return { rowCount: r.length, rows: r };
    }
    if (sql.includes("status='edited'")) {
      const r = rows.find((x) => x.tenant_id === v[0] && x.id === v[1]);
      r.payload = JSON.parse(v[2]); r.status = 'edited'; r.edit_count += 1;
      return { rowCount: 1, rows: [r] };
    }
    if (sql.includes("status='rejected'")) {
      const r = rows.find((x) => x.tenant_id === v[0] && x.id === v[1]); r.status = 'rejected';
      return { rowCount: 1, rows: [r] };
    }
    if (sql.includes("status='confirmed'")) {
      const r = rows.find((x) => x.tenant_id === v[0] && x.id === v[1]); r.status = 'confirmed';
      return { rowCount: 1, rows: [r] };
    }
    if (sql.includes("status='posted'")) {
      const r = rows.find((x) => x.tenant_id === v[0] && x.id === v[1]);
      r.status = 'posted'; r.posted_ref = v[2]; return { rowCount: 1, rows: [r] };
    }
    if (sql.includes("status='failed'")) {
      const r = rows.find((x) => x.tenant_id === v[0] && x.id === v[1]);
      r.status = 'failed'; r.error_message = v[2]; return { rowCount: 1, rows: [r] };
    }
    throw new Error('unexpected SQL: ' + sql);
  } };
}

test('validatePayload accepts sale and rejects bad payment/lines', () => {
  assert.equal(validatePayload('record_sale', salePayload).lines[0].quantity, '20');
  assert.throws(() => validatePayload('record_sale', { partyId: party, lines: [] }));
  assert.throws(() => validatePayload('record_payment',
    { partyType: 'customer', transactionId: 'x', amountNpr: '10', paymentDate: '2026-12-21' }));
  assert.equal(parseCreate({ intent: 'record_sale', idempotencyKey: key,
    transcript: 'Ram lai 20 ota chair', language: 'mixed', payload: salePayload }).intent, 'record_sale');
});

test('draft lifecycle: create idempotent, tenant isolated, edit, confirm posts once', async () => {
  const db = fakeDb(); let posts = 0;
  const inventory = { createTransaction: async (type, body) => {
    posts += 1; assert.equal(type, 'sale'); assert.ok(body.idempotencyKey);
    return { transaction: { id: 'txn-1' } }; } };
  const c = new DraftActionsController(db, inventory, {});
  const body = { intent: 'record_sale', idempotencyKey: key, transcript: 'Ram lai chair', payload: salePayload };
  const first = await c.create(body, tenant, user, perms);
  const again = await c.create(body, tenant, user, perms);
  assert.equal(again.duplicate, true); assert.equal(db.rows.length, 1);
  await assert.rejects(() => c.get(first.draft.id, otherTenant, perms), /not found/i);
  const edited = await c.edit(first.draft.id,
    { payload: { ...salePayload, lines: [{ ...salePayload.lines[0], quantity: '18' }] } },
    tenant, user, perms);
  assert.equal(edited.draft.status, 'edited'); assert.equal(edited.draft.edit_count, 1);
  const confirmed = await c.confirm(first.draft.id, tenant, user, perms);
  assert.equal(confirmed.draft.status, 'posted'); assert.equal(confirmed.draft.posted_ref, 'txn-1');
  const reconfirm = await c.confirm(first.draft.id, tenant, user, perms);
  assert.equal(reconfirm.duplicate, true); assert.equal(posts, 1);
});

test('reject works and failed posting marks draft failed', async () => {
  const db = fakeDb();
  const c = new DraftActionsController(db,
    { createTransaction: async () => { throw new Error('Insufficient stock'); } }, {});
  const a = await c.create({ intent: 'record_sale', idempotencyKey: key, payload: salePayload }, tenant, user, perms);
  await assert.rejects(() => c.confirm(a.draft.id, tenant, user, perms), /Insufficient stock/);
  assert.equal(db.rows[0].status, 'failed');
  const rejected = await c.reject(a.draft.id, tenant, user, perms);
  assert.equal(rejected.draft.status, 'rejected');
});
