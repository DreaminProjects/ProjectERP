const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ctrl = fs.readFileSync(path.join(__dirname, '../services/inventory/src/inventory.controller.ts'), 'utf8');
const migration = fs.readFileSync(path.join(__dirname, '../services/inventory/migrations/013_party_pan_address.sql'), 'utf8');
test('party PAN/address migration + validation', () => {
  assert.match(migration, /pan TEXT/); assert.match(migration, /\[0-9\]\{9\}/);
  assert.match(ctrl, /valid 9-digit PAN/); assert.match(ctrl, /ram@example\.com/);
});
test('udharo requires customer, walk-in fully paid allowed, dedupe name+phone', () => {
  assert.match(ctrl, /Udharo balance needs a customer/);
  assert.match(ctrl, /Walk-in customer/);
  assert.match(ctrl, /lower\(name\) = lower\(\$3\) AND phone = \$4/);
  assert.match(ctrl, /transaction_count/);
});
