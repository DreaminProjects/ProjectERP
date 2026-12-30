const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { generateKeyPairSync } = require('node:crypto');

const platform = path.resolve(__dirname, '..');
const repo = path.resolve(platform, '..');
const supervisor = require('../infra/render/supervisor.cjs');

test('supervisor: per-service database + internal ports, gateway on $PORT', () => {
  const env = { PGHOST: 'db.example', PGUSER: 'u', PGPASSWORD: 'p', PORT: '10000' };
  for (const service of supervisor.SERVICES) {
    const child = supervisor.childEnv(service, env);
    assert.equal(child.PGDATABASE, service.database);
    assert.equal(child.PORT, String(service.port));
    // Internal services must never win Render's public port scan.
    assert.equal(child.HOST, '127.0.0.1');
    assert.equal(child.PGPOOL_MAX, '2');
  }
  assert.equal(supervisor.databaseFor({ name: 'auth', database: 'auth' }, { AUTH_PGDATABASE: 'auth_prod' }), 'auth_prod');
  const gateway = supervisor.gatewayEnv(env);
  assert.equal(gateway.PORT, '10000');
  assert.equal(gateway.AUTH_SERVICE_URL, 'http://127.0.0.1:3004');
  assert.equal(gateway.INVENTORY_SERVICE_URL, 'http://127.0.0.1:3002');
});

test('supervisor: missing env reported by name only; backoff caps at 10s', () => {
  assert.deepEqual(supervisor.missingEnv({}), [
    'PGHOST', 'PGUSER', 'PGPASSWORD', 'AUTH_JWT_PRIVATE_KEY', 'GATEWAY_JWT_PUBLIC_KEY',
  ]);
  assert.deepEqual(supervisor.missingEnv({
    PGHOST: 'h', PGUSER: 'u', PGPASSWORD: 'p',
    AUTH_JWT_PRIVATE_KEY_PATH: '/run/secrets/k', GATEWAY_JWT_PUBLIC_KEY: 'x',
  }), []);
  assert.equal(supervisor.backoffDelay(0), 1000);
  assert.equal(supervisor.backoffDelay(3), 8000);
  assert.equal(supervisor.backoffDelay(20), 10000);
});

test('JWT keys load from base64 or PEM env (auth + gateway helpers)', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();
  const auth = require('../services/auth/dist/jwt-key.js');
  const gateway = require('../apps/api-gateway/dist/jwt-key.js');
  assert.equal(auth.decodeKeyMaterial(Buffer.from(privPem).toString('base64')), privPem);
  assert.equal(gateway.decodeKeyMaterial(pubPem), pubPem);
  assert.equal(gateway.decodeKeyMaterial(pubPem.replace(/\n/g, '\\n')), pubPem);
  assert.throws(() => auth.decodeKeyMaterial('not-a-key'), /neither PEM/);
  process.env.TEST_JWT_KEY = Buffer.from(pubPem).toString('base64');
  assert.equal(gateway.readJwtKey('TEST_JWT_KEY', 'TEST_JWT_KEY_PATH'), pubPem);
  delete process.env.TEST_JWT_KEY;
});

test('PGSSLMODE=require enables SSL in every service pool config', () => {
  for (const svc of ['auth', 'catalog', 'inventory', 'sales']) {
    const { pgSslConfig } = require(`../services/${svc}/dist/database.js`);
    assert.deepEqual(pgSslConfig({ PGSSLMODE: 'require' }), { rejectUnauthorized: false }, svc);
    assert.deepEqual(pgSslConfig({ PGSSLMODE: 'verify-full' }), { rejectUnauthorized: true }, svc);
    assert.equal(pgSslConfig({}), undefined, svc);
  }
});

test('render.yaml: one free Singapore docker service, secrets sync:false', () => {
  const yaml = fs.readFileSync(path.join(repo, 'render.yaml'), 'utf8');
  assert.match(yaml, /plan: free/);
  assert.match(yaml, /region: singapore/);
  assert.match(yaml, /healthCheckPath: \/health\/live/);
  assert.match(yaml, /dockerfilePath: \.\/platform\/Dockerfile\.render/);
  for (const key of ['PGHOST', 'PGPASSWORD', 'AUTH_JWT_PRIVATE_KEY', 'GATEWAY_JWT_PUBLIC_KEY']) {
    assert.match(yaml, new RegExp(`- key: ${key}\\n\\s+sync: false`), key);
  }
  assert.doesNotMatch(yaml, /BEGIN (RSA )?PRIVATE KEY|gsk_|re_[A-Za-z0-9]{10}/);
});

test('vercel.json: production-only deploys, rewrites, SPA fallback, microphone allowed', () => {
  const config = JSON.parse(fs.readFileSync(path.join(platform, 'apps/web/vercel.json'), 'utf8'));
  // Hobby allows 100 deployments/day. Deny every branch (including names
  // with slashes), then allow only the production branch back. Branch/PR
  // preview deployments must not consume the quota needed by main.
  assert.deepEqual(config.git.deploymentEnabled, { '**': false, main: true });
  // An ignored build still counts as a deployment, so it cannot protect
  // the daily quota; do not add ignoreCommand as a quota workaround.
  assert.equal(config.ignoreCommand, undefined);
  const rewrites = Object.fromEntries(config.rewrites.map((r) => [r.source, r.destination]));
  assert.match(rewrites['/api/:path*'], /projecterp-api\.onrender\.com\/api/);
  assert.match(rewrites['/health/:path*'], /projecterp-api\.onrender\.com\/health/);
  assert.equal(config.rewrites.at(-1).destination, '/index.html');
  const headers = Object.fromEntries(config.headers[0].headers.map((h) => [h.key, h.value]));
  assert.match(headers['Permissions-Policy'], /microphone=\(self\)/);
  assert.match(headers['Content-Security-Policy'], /connect-src 'self'/);
});

test('Dockerfile.render: builds all backends, non-root, supervisor entry', () => {
  const dockerfile = fs.readFileSync(path.join(platform, 'Dockerfile.render'), 'utf8');
  for (const ws of ['api-gateway', 'auth-service', 'catalog-service', 'inventory-service', 'sales-service']) {
    assert.match(dockerfile, new RegExp(ws), ws);
  }
  assert.match(dockerfile, /USER node/);
  assert.match(dockerfile, /supervisor\.cjs/);
});

test('supervisor: modular monolith default, gateway first, services rollback', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const source = fs.readFileSync(path.join(__dirname, '..', 'infra', 'render', 'supervisor.cjs'), 'utf8');
  assert.match(source, /BACKEND_MODE \|\| 'monolith'/);
  assert.match(source, /startMonolith/);
  const gatewayStart = source.indexOf('gateway.bootstrap');
  const migrations = source.indexOf('await runMigrations(env)');
  assert.ok(gatewayStart > -1 && migrations > gatewayStart, 'gateway binds $PORT before migrations');
  assert.match(source, /mod\.bootstrap\(service\.port, '127\.0\.0\.1'\)/);
});

test('supervisor: downstream not-ready is non-fatal; notifications pool is @Optional', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const supervisor = fs.readFileSync(path.join(__dirname, '..', 'infra', 'render', 'supervisor.cjs'), 'utf8');
  assert.match(supervisor, /not ready yet, continuing/);
  const notifications = fs.readFileSync(path.join(__dirname, '..', 'services', 'inventory', 'src', 'notifications.controller.ts'), 'utf8');
  assert.match(notifications, /constructor\(@Optional\(\) pool\?: Pool\)/);
});

test('supervisor: heap caps + inventory/auth start first (512MB stability)', () => {
  assert.deepEqual(supervisor.SERVICES.map((s) => s.name), ['inventory', 'auth', 'catalog', 'sales']);
  const totalHeap = Object.values(supervisor.HEAP_MB).reduce((a, b) => a + b, 0);
  assert.ok(totalHeap <= 288, `total heap cap ${totalHeap}MB`);
  assert.match(supervisor.nodeArgsFor('inventory')[0], /--max-old-space-size=80/);
});

test('database pools: singleton per process with idle-error handler', () => {
  for (const svc of ['catalog', 'inventory', 'sales']) {
    const { createPool } = require(`../services/${svc}/dist/database.js`);
    const a = createPool(`smart-business-${svc}`);
    const b = createPool(`smart-business-${svc}-again`);
    assert.equal(a, b, `${svc} pool must be shared`);
    assert.ok(a.listenerCount('error') >= 1, `${svc} pool needs idle-error handler`);
    assert.equal(a.options.max <= 5, true);
  }
});
