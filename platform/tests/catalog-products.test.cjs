const assert = require('node:assert/strict');
const test = require('node:test');
const { BadRequestException } = require('@nestjs/common');
const { ProductsController } = require('../services/catalog/dist/products.controller');
const { ProductImageStorage } = require('../services/catalog/dist/product-image-storage');

const tenantId = '550e8400-e29b-41d4-a716-446655440000';
const userId = '550e8400-e29b-41d4-a716-446655440001';
const productId = '550e8400-e29b-41d4-a716-446655440002';
const componentId = '550e8400-e29b-41d4-a716-446655440003';
const permissions = JSON.stringify(['catalog:read', 'catalog:write']);

function productRow(overrides = {}) {
  return {
    id: productId,
    sku: 'TABLE-01',
    name: 'Oak table',
    category: 'Furniture',
    business_type: 'furniture',
    description: 'Solid oak dining table',
    image_key: null,
    base_unit_code: 'piece',
    sale_price_npr: '24000.00',
    expected_cost_npr: '15000.00',
    conversions: [{ unitCode: 'piece', toBaseFactor: '1.000000' }],
    components: [{
      productId: componentId,
      sku: 'WOOD-01',
      name: 'Oak board',
      quantity: '4.000000',
      unitCode: 'piece',
    }],
    ...overrides,
  };
}

function createHarness({ componentRows = [{ id: componentId }], imageKey = null } = {}) {
  const statements = [];
  const deletedImages = [];
  let currentImageKey = imageKey;
  let createdProductId = productId;
  const database = {
    async query(text, values) {
      statements.push({ text, values });
      return { rows: [productRow({ id: createdProductId, image_key: currentImageKey })], rowCount: 1 };
    },
    async connect() {
      return {
        async query(text, values) {
          statements.push({ text, values });
          if (text.includes('INSERT INTO products')) createdProductId = values[0];
          if (text.includes('SELECT id FROM products')) return { rows: componentRows, rowCount: componentRows.length };
          if (text.includes('SELECT image_key FROM products')) return { rows: [{ image_key: currentImageKey }], rowCount: 1 };
          if (text.includes('UPDATE products SET image_key')) currentImageKey = values[2];
          return { rows: [], rowCount: 1 };
        },
        release() {},
      };
    },
  };
  const imageStorage = {
    async put() {
      return 'new-image-key';
    },
    async signedUrl(key) {
      return `https://images.example/${key}`;
    },
    async delete(key) {
      deletedImages.push(key);
    },
  };
  return {
    controller: new ProductsController(database, imageStorage),
    imageStorage,
    statements,
    deletedImages,
  };
}

function createBody(overrides = {}) {
  return {
    sku: 'TABLE-01',
    name: 'Oak table',
    category: 'Furniture',
    description: 'Solid oak dining table',
    baseUnitCode: 'piece',
    salePriceNpr: '24000.00',
    expectedCostNpr: '15000.00',
    conversions: [],
    components: [{ productId: componentId, quantity: '4' }],
    ...overrides,
  };
}

test('creates a product with tenant-scoped material composition and a signed private image URL', async () => {
  const harness = createHarness({ imageKey: 'tenant/products/table/image.png' });
  const product = await harness.controller.create(
    createBody(),
    tenantId,
    userId,
    permissions,
    'furniture',
  );

  assert.equal(product.image_url, 'https://images.example/tenant/products/table/image.png');
  assert.equal(product.image_key, undefined);
  const componentCheck = harness.statements.find(({ text }) => text.includes('SELECT id FROM products'));
  assert.deepEqual(componentCheck.values, [tenantId, [componentId]]);
  const componentInsert = harness.statements.find(({ text }) => text.includes('INSERT INTO product_components'));
  assert.deepEqual(componentInsert.values, [tenantId, componentInsert.values[1], componentId, null, '4']);
  assert.ok(harness.statements.some(({ text }) => text === 'COMMIT'));
});

test('rejects materials outside the active tenant and rolls back product creation', async () => {
  const harness = createHarness({ componentRows: [] });

  await assert.rejects(
    harness.controller.create(createBody(), tenantId, userId, permissions, 'furniture'),
    /Every material must be an active product in this workspace/,
  );

  assert.ok(harness.statements.some(({ text }) => text === 'ROLLBACK'));
  assert.ok(!harness.statements.some(({ text }) => text.includes('INSERT INTO product_components')));
});

test('rejects duplicate materials before opening a database transaction', async () => {
  const harness = createHarness();
  const duplicate = createBody({
    components: [
      { productId: componentId, quantity: '1' },
      { productId: componentId, quantity: '2' },
    ],
  });

  await assert.rejects(
    harness.controller.create(duplicate, tenantId, userId, permissions, 'furniture'),
    /A material can only be listed once/,
  );

  assert.equal(harness.statements.length, 0);
});

test('replaces an image using the authenticated tenant product and cleans up the old object', async () => {
  const harness = createHarness({ imageKey: 'tenant/products/table/old.png' });
  const image = {
    buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    size: 8,
  };

  const result = await harness.controller.uploadImage(productId, image, tenantId, permissions);

  assert.equal(result.image_url, 'https://images.example/new-image-key');
  assert.deepEqual(harness.deletedImages, ['tenant/products/table/old.png']);
  assert.ok(harness.statements.some(({ text, values }) =>
    text.includes('UPDATE products SET image_key') && values[0] === tenantId && values[1] === productId,
  ));
});

test('rejects invalid image bytes and oversized uploads before accessing storage', async () => {
  const storage = new ProductImageStorage();

  await assert.rejects(
    storage.put(tenantId, productId, { buffer: Buffer.from('not an image'), size: 12 }),
    (error) => error instanceof BadRequestException && /valid PNG, JPEG, or WebP/.test(error.message),
  );
  await assert.rejects(
    storage.put(tenantId, productId, { buffer: Buffer.alloc(5 * 1024 * 1024 + 1), size: 5 * 1024 * 1024 + 1 }),
    (error) => error instanceof BadRequestException && /no larger than 5 MB/.test(error.message),
  );
});

test('creates free-text materials with unknown quantity (imported/homemade)', async () => {
  const harness = createHarness({ componentRows: [] });
  await harness.controller.create(
    createBody({ components: [{ name: 'Imported foam', quantity: null }, { name: 'Fabric', quantity: '3.5' }] }),
    tenantId, userId, permissions, 'furniture',
  );
  const inserts = harness.statements.filter(({ text }) => text.includes('INSERT INTO product_components'));
  assert.equal(inserts.length, 2);
  assert.deepEqual(inserts[0].values.slice(2), [null, 'Imported foam', null]);
  assert.deepEqual(inserts[1].values.slice(2), [null, 'Fabric', '3.5']);
  // No catalog lookup needed for free-text materials
  assert.ok(!harness.statements.some(({ text }) => text.includes('SELECT id FROM products')));
});
