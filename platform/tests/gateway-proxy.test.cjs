const test = require('node:test');
const assert = require('node:assert/strict');
const { rewriteServicePath } = require('../apps/api-gateway/dist/proxy-path.js');

test('gateway restores the service prefix stripped by the mounted proxy path', () => {
  assert.equal(rewriteServicePath('auth', '/login'), '/auth/login');
  assert.equal(rewriteServicePath('inventory', '/items?limit=20'), '/inventory/items?limit=20');
});
