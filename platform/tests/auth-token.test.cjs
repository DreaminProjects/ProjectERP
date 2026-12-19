const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const { mkdtempSync, rmSync, writeFileSync } = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { importSPKI, jwtVerify } = require('jose');

const temporaryDirectory = mkdtempSync(path.join(os.tmpdir(), 'smart-business-auth-test-'));
const privateKeyPath = path.join(temporaryDirectory, 'private.pem');
const { privateKey, publicKey } = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  publicKeyEncoding: { type: 'spki', format: 'pem' },
});
writeFileSync(privateKeyPath, privateKey, { mode: 0o600 });
process.env.AUTH_JWT_PRIVATE_KEY_PATH = privateKeyPath;

const { TokenService } = require('../services/auth/dist/token.service.js');
const { isTenantRole, ROLE_PERMISSIONS } = require('../services/auth/dist/permissions.js');

test('access tokens bind the subject, tenant, role, permissions, issuer, and audience', async () => {
  const service = new TokenService();
  await service.onModuleInit();
  const user = {
    id: '550e8400-e29b-41d4-a716-446655440000',
    tenantId: '6ba7b810-9dad-41d1-80b4-00c04fd430c8',
    email: 'owner@example.test',
    displayName: 'Business Owner',
    role: 'owner',
    businessType: 'tiles_marble',
    subscriptionStatus: 'trialing',
    billingAccessUntil: 1766000000,
    entitlements: ['inventory', 'sales'],
    maxUsers: 1,
    activeUserCount: 1,
  };
  const token = await service.createAccessToken(user);
  const { payload, protectedHeader } = await jwtVerify(token, await importSPKI(publicKey, 'RS256'), {
    algorithms: ['RS256'],
    issuer: 'smart-business-nepal-auth',
    audience: 'smart-business-nepal-api',
  });

  assert.equal(protectedHeader.alg, 'RS256');
  assert.equal(protectedHeader.kid, 'auth-key-1');
  assert.equal(payload.sub, user.id);
  assert.equal(payload.tid, user.tenantId);
  assert.equal(payload.role, user.role);
  assert.equal(payload.businessType, user.businessType);
  assert.equal(payload.subscriptionStatus, user.subscriptionStatus);
  assert.equal(payload.billingAccessUntil, user.billingAccessUntil);
  assert.deepEqual(payload.entitlements, user.entitlements);
  assert.equal(payload.maxUsers, user.maxUsers);
  assert.equal(payload.activeUserCount, user.activeUserCount);
  assert.deepEqual(payload.permissions, ['*']);
  assert.equal(payload.exp - payload.iat, 15 * 60);
});

test('tenant roles are a closed set with least-privilege permission maps', () => {
  assert.equal(isTenantRole('sales'), true);
  assert.equal(isTenantRole('superuser'), false);
  assert.equal(isTenantRole(undefined), false);
  assert.ok(ROLE_PERMISSIONS.auditor.includes('reports:read'));
  assert.ok(!ROLE_PERMISSIONS.auditor.includes('sales:write'));
  assert.ok(!ROLE_PERMISSIONS.sales.includes('accounting:write'));
});

test.after(() => {
  rmSync(temporaryDirectory, { recursive: true, force: true });
});
