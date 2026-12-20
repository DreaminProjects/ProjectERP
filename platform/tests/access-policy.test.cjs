const assert = require('node:assert/strict');
const test = require('node:test');
const { getAccessFailure, getRequiredFeatures, getSeatLimitFailure } = require('../apps/api-gateway/dist/access-policy.js');

test('active and trialing subscriptions require an unexpired access end date', () => {
  assert.equal(getAccessFailure('trialing', 200, [], undefined, 100), undefined);
  assert.equal(getAccessFailure('active', 200, [], undefined, 100), undefined);
  assert.equal(getAccessFailure('active', 100, [], undefined, 100).code, 'SUBSCRIPTION_EXPIRED');
  assert.equal(getAccessFailure('trialing', null, [], undefined, 100).code, 'SUBSCRIPTION_EXPIRED');
});

test('inactive subscriptions and features outside the plan are denied', () => {
  assert.equal(getAccessFailure('suspended', 200, [], undefined, 100).statusCode, 402);
  assert.equal(getAccessFailure('unconfigured', null, [], undefined, 100).statusCode, 402);
  assert.equal(
    getAccessFailure('active', 200, ['inventory'], 'sales', 100).code,
    'FEATURE_NOT_INCLUDED',
  );
  assert.equal(getAccessFailure('active', 200, ['sales'], 'sales', 100), undefined);
});

test('purchase and sale receipt routes require both inventory and their module entitlement', () => {
  assert.deepEqual(
    getRequiredFeatures('inventory', '/api/v1/inventory/transactions/purchase'),
    ['inventory', 'purchases'],
  );
  assert.deepEqual(
    getRequiredFeatures('inventory', '/api/v1/inventory/transactions/sale'),
    ['inventory', 'sales'],
  );
  assert.deepEqual(getRequiredFeatures('inventory', '/api/v1/inventory/balances'), ['inventory']);
  assert.deepEqual(
    getRequiredFeatures('inventory', '/api/v1/inventory/people/attendance'),
    ['inventory', 'attendance'],
  );
  assert.deepEqual(
    getRequiredFeatures('inventory', '/api/v1/inventory/people/payroll'),
    ['inventory', 'staff_payments'],
  );
  assert.deepEqual(
    getRequiredFeatures('inventory', '/api/v1/inventory/people/records'),
    ['inventory', 'attendance', 'staff_payments'],
  );
});

test('manufacturing routes require workspace inventory and workshop entitlements', () => {
  assert.deepEqual(
    getRequiredFeatures('inventory', '/api/v1/inventory/production-orders'),
    ['inventory', 'furniture_workshop'],
  );
  assert.deepEqual(
    getRequiredFeatures('inventory', '/api/v1/inventory/production-orders/550e8400/complete', 'POST'),
    ['inventory', 'furniture_workshop'],
  );
});

test('plan seat limits block excess non-owner users but preserve owner billing access', () => {
  assert.equal(getSeatLimitFailure('sales', 5, 5), undefined);
  assert.equal(getSeatLimitFailure('sales', 6, 5).code, 'SEAT_LIMIT_EXCEEDED');
  assert.equal(getSeatLimitFailure('owner', 6, 1), undefined);
});

test('settlement reads follow transaction entitlements while writes require credit entitlement', () => {
  const path = '/api/v1/inventory/settlements/customer';
  assert.deepEqual(getRequiredFeatures('inventory', path, 'GET'), ['inventory', 'sales']);
  assert.deepEqual(getRequiredFeatures('inventory', path, 'POST'), ['inventory', 'sales', 'customer_credit']);
});
