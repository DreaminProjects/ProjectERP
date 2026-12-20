const test = require('node:test');
const assert = require('node:assert/strict');
const { BadRequestException } = require('@nestjs/common');
const {
  validateJournalLines,
  AccountingController,
} = require('../services/inventory/dist/accounting.controller.js');

const accA = '11111111-1111-4111-8111-111111111111';
const accB = '22222222-2222-4222-8222-222222222222';
const accC = '33333333-3333-4333-8333-333333333333';
const tenantId = '44444444-4444-4444-8444-444444444444';

test('validateJournalLines accepts balanced multi-line entries with exact paisa precision', () => {
  const result = validateJournalLines([
    { accountId: accA, debitNpr: '1250.33', creditNpr: '0' },
    { accountId: accB, debitNpr: '1249.67', creditNpr: '0' },
    { accountId: accC, debitNpr: '0', creditNpr: '2500.00' },
  ]);
  assert.equal(result.totalDebitNpr, '2500.00');
  assert.equal(result.totalCreditNpr, '2500.00');
  assert.equal(result.lines.length, 3);
});

test('validateJournalLines rejects unbalanced entries and both debit+credit on one line', () => {
  assert.throws(
    () =>
      validateJournalLines([
        { accountId: accA, debitNpr: '100.00', creditNpr: '0' },
        { accountId: accB, debitNpr: '0', creditNpr: '99.99' },
      ]),
    BadRequestException,
  );
  assert.throws(
    () =>
      validateJournalLines([
        { accountId: accA, debitNpr: '100.00', creditNpr: '100.00' },
        { accountId: accB, debitNpr: '0', creditNpr: '100.00' },
      ]),
    BadRequestException,
  );
});

test('trialBalance computes balanced totals and P&L / Balance Sheet summary', async () => {
  const controller = new AccountingController({
    query: async () => ({
      rowCount: 3,
      rows: [
        { id: accA, account_code: '1010', account_name: 'Cash', account_type: 'asset', total_debit_npr: '15000.00', total_credit_npr: '3000.00' },
        { id: accB, account_code: '4010', account_name: 'Sales Revenue', account_type: 'revenue', total_debit_npr: '0.00', total_credit_npr: '15000.00' },
        { id: accC, account_code: '5100', account_name: 'Rent', account_type: 'expense', total_debit_npr: '3000.00', total_credit_npr: '0.00' },
      ],
    }),
    connect: async () => {
      throw new Error('not used');
    },
  });

  const tb = await controller.trialBalance(tenantId, JSON.stringify(['accounting:read']));
  assert.equal(tb.totals.balanced, true);
  assert.equal(tb.totals.totalDebitNpr, '18000.00');
  assert.equal(tb.totals.totalCreditNpr, '18000.00');
  assert.equal(tb.statements.revenueNpr, '15000.00');
  assert.equal(tb.statements.expenseNpr, '3000.00');
  assert.equal(tb.statements.netProfitNpr, '12000.00');
  assert.equal(tb.statements.assetsNpr, '12000.00');
});
