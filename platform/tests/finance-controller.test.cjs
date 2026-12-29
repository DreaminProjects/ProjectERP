const assert = require('node:assert/strict');
const test = require('node:test');
const { ConflictException } = require('@nestjs/common');
const { FinanceController } = require('../services/inventory/dist/finance.controller.js');

const tenantId = '550e8400-e29b-41d4-a716-446655440010';
const userId = '550e8400-e29b-41d4-a716-446655440011';
const transactionId = '550e8400-e29b-41d4-a716-446655440012';
const partyId = '550e8400-e29b-41d4-a716-446655440013';

function settlementDatabase({ duplicate = false, transactionOpen = true, transactionUpdated = false } = {}) {
  const statements = [];
  const client = {
    async query(sql) {
      statements.push(sql);
      if (sql.includes('FROM account_settlements') && sql.includes('idempotency_key = $2')) {
        return duplicate
          ? { rowCount: 1, rows: [{
            id: transactionId,
            transaction_id: transactionId,
            transaction_type: 'sale',
            amount_npr: '50.00',
            payment_date: '2026-03-01',
            reference: 'BANK-1',
          }] }
          : { rowCount: 0, rows: [] };
      }
      if (sql.includes('SELECT party_id FROM inventory_transactions')) {
        return transactionOpen
          ? { rowCount: 1, rows: [{ party_id: partyId }] }
          : { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM account_parties') && sql.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [{ id: partyId }] };
      }
      if (sql.includes('UPDATE inventory_transactions')) {
        return { rowCount: transactionUpdated ? 1 : 0, rows: [] };
      }
      if (sql.includes('UPDATE account_parties')) {
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('receipt_sequences')) return { rowCount: 1, rows: [{ receipt_no: '1' }] };
      if (sql.includes('INSERT INTO account_settlements')) {
        return { rowCount: 1, rows: [{ id: transactionId, receipt_no: '1' }] };
      }
      return { rowCount: 0, rows: [] };
    },
    release() {},
  };
  return {
    statements,
    client,
    database: {
      async connect() { return client; },
      async query() { throw new Error('Unexpected non-transactional query.'); },
    },
  };
}

function settlementRequest(overrides = {}) {
  return {
    transactionId,
    idempotencyKey: '550e8400-e29b-41d4-a716-446655440014',
    amountNpr: '50.00',
    paymentDate: '2026-03-01',
    reference: 'BANK-1',
    ...overrides,
  };
}

test('settlement overpayment rolls back before changing account balances', async () => {
  const { database, statements } = settlementDatabase();
  const controller = new FinanceController(database);

  await assert.rejects(
    controller.settle('customer', settlementRequest(), tenantId, userId, JSON.stringify(['sales:write'])),
    (error) => error instanceof ConflictException,
  );
  assert.ok(statements.includes('ROLLBACK'));
  assert.ok(!statements.some((sql) => sql.includes('UPDATE account_parties')));
  assert.ok(!statements.some((sql) => sql.includes('INSERT INTO account_settlements')));
});

test('settlement retry with the same idempotency key does not apply the payment twice', async () => {
  const { database, statements } = settlementDatabase({ duplicate: true });
  const controller = new FinanceController(database);

  const result = await controller.settle(
    'customer',
    settlementRequest(),
    tenantId,
    userId,
    JSON.stringify(['sales:write']),
  );

  assert.equal(result.duplicate, true);
  assert.ok(statements.includes('COMMIT'));
  assert.ok(!statements.some((sql) => sql.includes('UPDATE inventory_transactions')));
});

test('reusing a payment key with a different payload is rejected', async () => {
  const { database, statements } = settlementDatabase({ duplicate: true });
  const controller = new FinanceController(database);

  await assert.rejects(
    controller.settle(
      'customer',
      settlementRequest({ amountNpr: '75.00' }),
      tenantId,
      userId,
      JSON.stringify(['sales:write']),
    ),
    (error) => error instanceof ConflictException,
  );
  assert.ok(statements.includes('ROLLBACK'));
  assert.ok(!statements.some((sql) => sql.includes('UPDATE inventory_transactions')));
});

test('valid settlement updates the transaction and commits its history row', async () => {
  const { database, statements } = settlementDatabase({ transactionUpdated: true });
  const controller = new FinanceController(database);

  const result = await controller.settle(
    'supplier',
    settlementRequest(),
    tenantId,
    userId,
    JSON.stringify(['purchases:write']),
  );

  assert.equal(result.duplicate, false);
  assert.ok(statements.some((sql) => sql.includes('UPDATE inventory_transactions')));
  assert.ok(statements.some((sql) => sql.includes('UPDATE account_parties')));
  assert.ok(statements.some((sql) => sql.includes('INSERT INTO account_settlements')));
  assert.ok(statements.includes('COMMIT'));
});
