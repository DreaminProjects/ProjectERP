const test = require('node:test');
const assert = require('node:assert/strict');
const { rewriteServicePath } = require('../apps/api-gateway/dist/proxy-path.js');

test('gateway restores the service prefix stripped by the mounted proxy path', () => {
  assert.equal(rewriteServicePath('auth', '/login'), '/auth/login');
  assert.equal(rewriteServicePath('inventory', '/items?limit=20'), '/inventory/items?limit=20');
});

test('auth route contract: login, refresh, admin login, forgot password', () => {
  // Gateway mounts /api/v1/auth and strips it; rewrite restores /auth prefix.
  assert.equal(rewriteServicePath('auth', '/login'), '/auth/login');
  assert.equal(rewriteServicePath('auth', '/refresh'), '/auth/refresh');
  assert.equal(rewriteServicePath('auth', '/billing/admin/login'), '/auth/billing/admin/login');
  assert.equal(rewriteServicePath('auth', '/billing/owner/forgot-password'), '/auth/billing/owner/forgot-password');
  assert.equal(rewriteServicePath('inventory', '/notifications/stream'), '/inventory/notifications/stream');
});

test('frontend API paths are composed exactly once', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const webSrc = path.join(__dirname, '..', 'apps', 'web', 'src');
  const sources = fs.readdirSync(webSrc, { recursive: true })
    .filter((name) => /\.(ts|tsx)$/.test(name) && !name.includes('.test.'))
    .map((name) => fs.readFileSync(path.join(webSrc, name), 'utf8'))
    .join('\n');
  for (const expected of [
    '/api/v1/auth/login',
    '/api/v1/auth/refresh',
    '/api/v1/auth/billing/admin/login',
    '/api/v1/auth/billing/owner/forgot-password',
    '/api/v1/inventory/notifications/stream',
  ]) {
    assert.ok(sources.includes(expected), `missing ${expected}`);
  }
  assert.ok(!sources.includes('/api/v1/auth/auth/'), 'double auth prefix');
  assert.ok(!sources.includes('/billing/billing/'), 'double billing prefix');
  assert.ok(!sources.includes('/api/api/'), 'double api prefix');
});
