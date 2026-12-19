import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createSign, randomUUID } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test, expect } from '@playwright/test';

const platformRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const tenantId = randomUUID();
const userId = randomUUID();
const sku = `E2E-${randomUUID().slice(0, 8)}`;

function createAccessToken(tenant = tenantId, user = userId): string {
  const now = Math.floor(Date.now() / 1000);
  const header = encode({ alg: 'RS256', typ: 'JWT' });
  const payload = encode({
    sub: user,
    tid: tenant,
    role: 'owner',
    permissions: ['*'],
    iss: 'smart-business-nepal-auth',
    aud: 'smart-business-nepal-api',
    iat: now,
    exp: now + 600,
    jti: randomUUID(),
    businessType: 'furniture',
    subscriptionStatus: 'active',
    billingAccessUntil: now + 3600,
    entitlements: ['inventory', 'sales', 'purchases'],
    maxUsers: 5,
    activeUserCount: 1,
  });
  const signature = createSign('RSA-SHA256')
    .update(`${header}.${payload}`)
    .end()
    .sign(readFileSync(process.env.TEST_JWT_PRIVATE_KEY_PATH ?? resolve(platformRoot, 'secrets/auth-jwt-private.pem')))
    .toString('base64url');
  return `${header}.${payload}.${signature}`;
}

function encode(value: unknown): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

test.afterAll(async () => {
  const inventoryCleanup = `
    const { Pool } = require('pg');
    const pool = new Pool();
    const tenantId = process.argv[1];
    (async () => {
      try {
        await pool.query('BEGIN');
        await pool.query('DELETE FROM party_account_entries WHERE tenant_id = $1', [tenantId]);
        await pool.query('DELETE FROM business_document_lines WHERE tenant_id = $1', [tenantId]);
        await pool.query('DELETE FROM stock_movements WHERE tenant_id = $1', [tenantId]);
        await pool.query('DELETE FROM business_documents WHERE tenant_id = $1', [tenantId]);
        await pool.query('DELETE FROM business_parties WHERE tenant_id = $1', [tenantId]);
        await pool.query('DELETE FROM stock_balances WHERE tenant_id = $1', [tenantId]);
        await pool.query('COMMIT');
      } catch (error) {
        await pool.query('ROLLBACK');
        throw error;
      } finally {
        await pool.end();
      }
    })().catch((error) => { console.error(error.message); process.exitCode = 1; });
  `;
  const catalogCleanup = `
    const { Pool } = require('pg');
    const pool = new Pool();
    const tenantId = process.argv[1];
    (async () => {
      try {
        await pool.query('BEGIN');
        await pool.query('DELETE FROM product_unit_conversions WHERE tenant_id = $1', [tenantId]);
        await pool.query('DELETE FROM products WHERE tenant_id = $1', [tenantId]);
        await pool.query('COMMIT');
      } catch (error) {
        await pool.query('ROLLBACK');
        throw error;
      } finally {
        await pool.end();
      }
    })().catch((error) => { console.error(error.message); process.exitCode = 1; });
  `;
  for (const [service, script] of [['inventory', inventoryCleanup], ['catalog', catalogCleanup]]) {
    execFileSync('docker', ['compose', 'exec', '-T', service, 'node', '-e', script, tenantId], {
      cwd: platformRoot,
      stdio: 'ignore',
    });
  }
});

test('receives supplier stock and posts customer sale and balances', async ({ page }) => {
  const accessToken = createAccessToken();
  await page.route('**/api/v1/auth/refresh', async (route) => {
    await route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ message: 'No session' }) });
  });
  await page.route('**/api/v1/auth/login', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        accessToken,
        user: {
          id: userId,
          tenantId,
          email: 'e2e@example.test',
          displayName: 'E2E Owner',
          role: 'owner',
          businessType: 'furniture',
          subscriptionStatus: 'active',
          billingAccessUntil: Math.floor(Date.now() / 1000) + 3600,
          entitlements: ['inventory', 'sales', 'purchases'],
          maxUsers: 5,
          activeUserCount: 1,
        },
      }),
    });
  });

  await page.goto('/');
  await page.getByLabel('Business workspace').fill('e2e-workspace');
  await page.getByLabel('Email address').fill('e2e@example.test');
  await page.getByLabel('Password').fill('runtime-e2e-password');
  await page.getByRole('button', { name: /sign in/i }).click();
  await expect(page.getByRole('heading', { name: 'Furniture store' })).toBeVisible();

  await page.getByRole('button', { name: 'Inventory & materials' }).click();
  await page.getByLabel('SKU').fill(sku);
  await page.getByLabel('Product name').fill('Runtime test plywood');
  await page.getByLabel('Base unit code').fill('sheet');
  await page.getByLabel('Sale price per base unit (NPR)').fill('100');
  await page.getByLabel('Expected cost per base unit (NPR)').fill('50');
  await page.getByRole('button', { name: 'Save product' }).click();
  await expect(page.getByText(`Product ${sku} saved. Record its opening stock below.`)).toBeVisible();

  await page.getByLabel('Quantity').fill('10');
  await page.getByLabel('Cost per selected unit (NPR)').fill('50');
  await page.getByLabel('Reference').fill('E2E-OPENING');
  await page.getByRole('button', { name: 'Record movement' }).click();
  await expect(page.getByText('10.0000 sheet')).toBeVisible();

  await page.getByRole('button', { name: 'Purchases & suppliers' }).click();
  await page.getByRole('heading', { name: 'Receive purchase' }).waitFor();
  await page.getByLabel('Supplier name').fill('Runtime Test Supplier');
  await page.getByLabel('Phone').fill('9800000000');
  await page.getByRole('button', { name: 'Add supplier' }).click();
  await expect(page.getByText('Supplier saved.')).toBeVisible();

  await page.getByLabel('Product').selectOption({ index: 1 });
  await page.getByLabel('Quantity').fill('5');
  await page.getByLabel('Price per unit (NPR)').fill('60');
  await page.getByLabel('Paid now (NPR)').fill('100');
  await page.getByLabel('Reference').fill('E2E-BILL-1');
  await page.getByRole('button', { name: 'Receive purchase' }).click();
  await expect(page.getByText('Purchase received and supplier balance updated.')).toBeVisible();
  await expect(page.locator('.supplier-management').getByText(/200\.00/)).toBeVisible();

  await page.getByRole('button', { name: 'Customers & credit' }).click();
  await page.getByLabel('Name').fill('Runtime Test Customer');
  await page.getByLabel('Phone').fill('9811111111');
  await page.getByRole('button', { name: 'Save customer' }).click();
  await expect(page.getByText('Customer saved.')).toBeVisible();

  await page.getByRole('button', { name: 'Sales & invoices' }).click();
  await page.getByLabel('Customer').selectOption({ index: 1 });
  await page.getByLabel('Product').selectOption({ index: 1 });
  await page.getByLabel('Quantity').fill('2');
  await page.getByLabel('Price per unit (NPR)').fill('100');
  await page.getByLabel('Paid now (NPR)').fill('50');
  await page.getByLabel('Reference').fill('E2E-SALE-1');
  await page.getByRole('button', { name: 'Save sales receipt' }).click();
  await expect(page.getByText('Sales receipt saved and customer balance updated.')).toBeVisible();
  await expect(page.locator('.transaction-history').getByText(/150\.00/)).toBeVisible();

  await page.getByLabel('Quantity').fill('99');
  await page.getByLabel('Price per unit (NPR)').fill('100');
  await page.getByLabel('Paid now (NPR)').fill('0');
  await page.getByLabel('Reference').fill('E2E-OUT-OF-STOCK');
  await page.getByRole('button', { name: 'Save sales receipt' }).click();
  await expect(page.getByRole('alert')).toContainText('This sale would make stock negative.');
  await expect(page.locator('.transaction-history tbody tr')).toHaveCount(1);

  await page.getByRole('button', { name: 'Inventory & materials' }).click();
  await expect(page.getByText('13.0000 sheet')).toBeVisible();

  const unauthenticated = await page.request.get('/api/v1/inventory/parties');
  expect(unauthenticated.status()).toBe(401);
  const isolated = await page.request.get('/api/v1/inventory/parties', {
    headers: { authorization: `Bearer ${createAccessToken(randomUUID(), randomUUID())}` },
  });
  expect(isolated.status()).toBe(200);
  expect(await isolated.json()).toMatchObject({ parties: [] });
  const protectedTenant = await page.request.get('/api/v1/catalog/products', {
    headers: {
      authorization: `Bearer ${accessToken}`,
      'x-tenant-id': randomUUID(),
      'x-user-permissions': '[]',
    },
  });
  expect(protectedTenant.status()).toBe(200);
  expect(JSON.stringify(await protectedTenant.json())).toContain(sku);
});
