const assert = require('node:assert/strict');
const test = require('node:test');
const {
  calculateDiscount,
  calculateNewYearOffer,
  compareDecimalAmounts,
  isBillingFeature,
  isDecimalAmount,
  matchesReceiptType,
} = require('../services/auth/dist/billing.js');

test('fixed and percentage discounts use exact two-decimal currency arithmetic', () => {
  assert.deepEqual(calculateDiscount('1900.00', 'fixed', '125.50'), {
    discount: '125.50',
    payable: '1774.50',
  });
  assert.deepEqual(calculateDiscount('19.99', 'percentage', '10.00'), {
    discount: '2.00',
    payable: '17.99',
  });
});

test('New Year offer rounds advertised prices to whole rupees', () => {
  assert.deepEqual(calculateNewYearOffer('499.00'), { discount: '249.00', payable: '250.00' });
  assert.deepEqual(calculateNewYearOffer('999.00'), { discount: '499.00', payable: '500.00' });
  assert.deepEqual(calculateNewYearOffer('1999.00'), { discount: '999.00', payable: '1000.00' });
});

test('decimal validation rejects excessive precision and billing features are allowlisted', () => {
  assert.equal(isDecimalAmount('700.00'), true);
  assert.equal(isDecimalAmount('700.001'), false);
  assert.equal(isDecimalAmount('-1.00'), false);
  assert.equal(compareDecimalAmounts('900.00', '899.99'), 1);
  assert.equal(isBillingFeature('supplier_credit'), true);
  assert.equal(isBillingFeature('arbitrary_access'), false);
});

test('receipt uploads must match the declared JPEG, PNG, or PDF signature', () => {
  assert.equal(matchesReceiptType(Buffer.from([0xff, 0xd8, 0xff, 0x00]), 'image/jpeg'), true);
  assert.equal(
    matchesReceiptType(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), 'image/png'),
    true,
  );
  assert.equal(matchesReceiptType(Buffer.from('%PDF-1.7'), 'application/pdf'), true);
  assert.equal(matchesReceiptType(Buffer.from('%PDF-1.7'), 'image/png'), false);
});
