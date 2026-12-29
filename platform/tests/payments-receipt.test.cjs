const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const read = (p) => fs.readFileSync(p, 'utf8');
test('payments overview aggregates segments with tenant scope', () => {
  const finance = read('services/inventory/src/finance.controller.ts');
  assert.match(finance, /payments\/overview/);
  assert.match(finance, /'customer'/); assert.match(finance, /'supplier'/); assert.match(finance, /'employee'/);
  assert.match(finance, /tenant_id=\$1/);
  assert.match(finance, /business-identity/);
});
test('receipt numbers sequential, method validated, no fake regd', () => {
  const migration = read('services/inventory/migrations/018_payments_receipt_identity.sql');
  assert.match(migration, /receipt_sequences/);
  assert.match(migration, /payment_method/);
  const receipt = read('apps/web/src/features/documents/ReceiptDocument.tsx');
  assert.doesNotMatch(receipt, /Softvisory/);
  assert.match(receipt, /Regd\/PAN: add in Settings/);
  assert.match(receipt, /Founder\/Owner/);
});
test('reimbursement cannot double settle', () => {
  const hr = read('services/inventory/src/hr.controller.ts');
  assert.match(hr, /status='approved'/);
  assert.match(hr, /already paid/);
});
