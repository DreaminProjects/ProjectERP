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

function createHarness({ componentRows = [{ id: componentId }], imageKey = null, imageStorage: storageOverride = null } = {}) {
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
          if (text.includes('SELECT sku, base_unit_code FROM products')) return { rows: [{ sku: 'TABLE-01', base_unit_code: 'piece' }], rowCount: 1 };
          if (text.includes('SELECT image_key FROM products')) return { rows: [{ image_key: currentImageKey }], rowCount: 1 };
          if (text.includes('UPDATE products SET image_key')) currentImageKey = values[2];
          return { rows: [], rowCount: 1 };
        },
        release() {},
      };
    },
  };
  const imageStorage = storageOverride ?? {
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

// Real 320x200 JPEG fixture (dining table illustration), base64-embedded
// because snapshot pushes are UTF-8 only.
const diningJpeg = Buffer.from(
`/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAUDBAQEAwUEBAQFBQUGBwwIBwcHBw8LCwkMEQ8SEhEPERETFhwXExQaFRERGCEYGh0d\nHx8fExciJCIeJBweHx7/2wBDAQUFBQcGBw4ICA4eFBEUHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4eHh4e\nHh4eHh4eHh7/wAARCADIAUADASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUF\nBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVW\nV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi\n4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAEC\nAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVm\nZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq\n8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD7AooorIoKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAoo\nooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAK\nKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKA\nCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACivnL/hp/wD6kf8A8qv/\nANpo/wCGn/8AqR//ACq//aaj2ke5wf2nhf5vwf8AkfRtFfOX/DT/AP1I/wD5Vf8A7TR/w0//ANSP/wCVX/7TR7SPcP7Twv8AN+D/\nAMj6Norzn4K/FD/hZH9rf8SP+y/7O8n/AJe/O8zzPM/2FxjZ75zXo1Ummro66VWNWKnB3TCiivOfjV8UP+Fb/wBk/wDEj/tT+0fO\n/wCXvyfL8vy/9hs53+2MUNpK7CrVjSi5zdkj0aivnL/hp/8A6kf/AMqv/wBpo/4af/6kf/yq/wD2mp9pHucn9p4X+b8H/kfRtFfO\nX/DT/wD1I/8A5Vf/ALTR/wANP/8AUj/+VX/7TR7SPcP7Twv834P/ACPo2iiirO8KKK+cv+Gn/wDqR/8Ayq//AGmk5KO5z18TSoW9\no7XPo2ivnL/hp/8A6kf/AMqv/wBpo/4af/6kf/yq/wD2mp9pHuYf2nhf5vwf+R9G0V85f8NP/wDUj/8AlV/+016P8Ffih/wsj+1v\n+JH/AGX/AGd5P/L353meZ5n+wuMbPfOaanFuyLpY6hVkoQldvyZ6NRRRVHYFFFFABRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRR\nQAUUUUAfnLRRRXEfBhRRRQB9G/sVf8zb/wBuf/tevo2vnL9ir/mbf+3P/wBr19G11U/hR9bln+6x+f5sK+cv21f+ZS/7fP8A2hX0\nbXzl+2r/AMyl/wBvn/tCip8LDM/91l8vzR85UUUVynyQUUUUAfo1RRRXafeBX5y1+jVfnLWNboeDnf2Pn+gUUUVgeCFfRv7FX/M2\n/wDbn/7Xr5yr6N/Yq/5m3/tz/wDa9aU/iR35Z/vUfn+TPo2iiiuk+tCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKK\nKAPzloooriPgwooooA+jf2Kv+Zt/7c//AGvX0bXzl+xV/wAzb/25/wDtevo2uqn8KPrcs/3WPz/NhXzl+2r/AMyl/wBvn/tCvo2v\nnL9tX/mUv+3z/wBoUVPhYZn/ALrL5fmj5yooorlPkgooooA/Rqiiiu0+8Cvzlr9Gq/OWsa3Q8HO/sfP9AooorA8EK+jf2Kv+Zt/7\nc/8A2vXzlX0b+xV/zNv/AG5/+160p/Ejvyz/AHqPz/Jn0bRRRXSfWhRRRQAUUUUAFFFFABRRRQAUUUUAFFFFABRRXnv/AAur4Z/9\nDL/5I3H/AMbqZTjH4nYqNOU/hVz0KivPf+F1fDP/AKGX/wAkbj/43R/wur4Z/wDQy/8Akjcf/G6n21P+ZfeX7Cr/ACv7j0KivPf+\nF1fDP/oZf/JG4/8AjdH/AAur4Z/9DL/5I3H/AMbo9tT/AJl94ewq/wAr+4+J6Kf5cn9xvyo8uT+435Vy8y7nwv1at/I/uYyin+XJ\n/cb8qPLk/uN+VHMu4fVq38j+5n0V+xV/zNv/AG5/+16+ja+Uv2XvGfhvwb/wkX/CSaibD7Z9m8jNvJJv2ebu+4pxjcvX1r2v/hdX\nwz/6GX/yRuP/AI3XRCrBRs2j6vLMPV+qx919enmz0KvnL9tX/mUv+3z/ANoV6X/wur4Z/wDQy/8Akjcf/G68U/ah8Z+G/GX/AAjv\n/CN6ib/7H9p8/FvJHs3+Vt++ozna3T0onVg42TQZnh6v1WXuvp080eJUU/y5P7jflR5cn9xvyrn5l3PlPq1b+R/cxlFP8uT+435U\neXJ/cb8qOZdw+rVv5H9zP0Xorz3/AIXV8M/+hl/8kbj/AON0f8Lq+Gf/AEMv/kjcf/G66vbU/wCZfefdewq/yv7j0Kvzlr7Y/wCF\n1fDP/oZf/JG4/wDjdfFXlyf3G/KsqlSErWZ4WdYeq+T3X16PyGUU/wAuT+435UeXJ/cb8qy5l3PC+rVv5H9zGV9G/sVf8zb/ANuf\n/tevnXy5P7jflXtX7L3jPw34N/4SL/hJNRNh9s+zeRm3kk37PN3fcU4xuXr61cJxUrtndlmHrfWo+4+vR9mfVtFee/8AC6vhn/0M\nv/kjcf8Axuj/AIXV8M/+hl/8kbj/AON1v7an/MvvPrPYVf5X9x6FRXnv/C6vhn/0Mv8A5I3H/wAbo/4XV8M/+hl/8kbj/wCN0e2p\n/wAy+8PYVf5X9x6FRXnv/C6vhn/0Mv8A5I3H/wAbrutMvbXUtNtdRspfNtbqFJ4X2ldyMAynBwRkEcHmqjOMtncmVOcPiVixRRRV\nEBRRRQAUUUUAFFFFABX571+hFfnvXnY/7Pz/AEPUyz7Xy/UKKKK889UKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAoo\nooAKKKKACiiigAooooAKKKKACvuf4Z/8k38Mf9ge0/8ARKV8MV9z/DP/AJJv4Y/7A9p/6JSu7AfEzzcy+GJ0NFFFemeQFFFFABRR\nRQAUUUUAFeOf8M6+Cf8AoKeIf/AiH/41XsdFROnGfxI0p1Z0/hdjxz/hnXwT/wBBTxD/AOBEP/xqvIP2kPAOk/Dr+wf7CvNRm/tD\n7R532t43x5flbdu1Fx98569q+wq+av24f+ZQ/wC33/2hXPWoU4wbSOnD4irKok5Hzn9tuv8Anr/46K9f/Zv8A6T8Rf7e/t281GH+\nz/s/k/ZHjTPmebu3bkbP3Bjp3rxevpX9h7/mb/8Aty/9r1zUYRlNJo7MRUlGm2mdl/wzr4J/6CniH/wIh/8AjVH/AAzr4J/6CniH\n/wACIf8A41XsdFd31el/Keb9arfzHjn/AAzr4J/6CniH/wACIf8A41R/wzr4J/6CniH/AMCIf/jVex0UfV6X8ofWq38x45/wzr4J\n/wCgp4h/8CIf/jVH/DOvgn/oKeIf/AiH/wCNV7HRR9Xpfyh9arfzHjn/AAzr4J/6CniH/wACIf8A41R/wzr4J/6CniH/AMCIf/jV\nex0UfV6X8ofWq38x45/wzr4J/wCgp4h/8CIf/jVH/DOvgn/oKeIf/AiH/wCNV7HRR9Xpfyh9arfzHjn/AAzr4J/6CniH/wACIf8A\n41R/wzr4J/6CniH/AMCIf/jVex0UfV6X8ofWq38x45/wzr4J/wCgp4h/8CIf/jVH/DOvgn/oKeIf/AiH/wCNV7HRR9Xpfyh9arfz\nHjn/AAzr4J/6CniH/wACIf8A41R/wzr4J/6CniH/AMCIf/jVex0UfV6X8ofWq38x45/wzr4J/wCgp4h/8CIf/jVH/DOvgn/oKeIf\n/AiH/wCNV7HRR9Xpfyh9arfzHjn/AAzr4J/6CniH/wACIf8A41R/wzr4J/6CniH/AMCIf/jVex0UfV6X8ofWq38x8q/tC/C7QfAH\nguz1nRL7VZbibUUtmF1JG67DHIxICoDnKDv614R9tuv+ev8A46K+sf20P+SXab/2G4v/AERPXyLXFXpxjOyR6OGqznC7Z6h+z14U\nsfH/AI0vNG1u6vIreHTnuVNqyI28SRqASykYw57ele7/APDOvgn/AKCniH/wIh/+NV5R+xf/AMlR1L/sCS/+j4K+uq3oUacoXaOb\nE4ipCdlI8c/4Z18E/wDQU8Q/+BEP/wAar1fQtOg0fRLDSLZ5HgsbaO2iaQgsVRQoJIAGcDsBVyiumFKEPhRyTrTqaSdwoooqzMKK\nKKACiiigAooooAKKKKACvmr9uH/mUP8At9/9oV9K181ftw/8yh/2+/8AtCscR/DZvhf4qPmqvpX9h7/mb/8Aty/9r181V9K/sPf8\nzf8A9uX/ALXrjw/8RHfiv4TPpWiiivSPJCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAPD/ANtD/kl2m/8AYbi/\n9ET18i19dftof8ku03/sNxf+iJ6+Ra8/E/GephP4Z7h+xf8A8lR1L/sCS/8Ao+CvrqvkX9i//kqOpf8AYEl/9HwV9dV04b4Dkxf8\nQKKKK3OYKKKKACiiigAooooAKKKKACiiigAr5q/bh/5lD/t9/wDaFfStfNX7cP8AzKH/AG+/+0KxxH8Nm+F/io+aq+lf2Hv+Zv8A\n+3L/ANr181V9K/sPf8zf/wBuX/teuPD/AMRHfiv4TPpWiiivSPJCiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKAP\nD/20P+SXab/2G4v/AERPXyLX11+2h/yS7Tf+w3F/6Inr5Frz8T8Z6mE/hnuH7F//ACVHUv8AsCS/+j4K+uq+Rf2L/wDkqOpf9gSX\n/wBHwV9dV04b4Dkxf8QKKKK3OYKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiig\nAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooo\noAKKKKACiiigAooooAKKKKACiiigAooooAKKKKACiiigAooooA//2Q==`.replace(/\n/g, ''),
  'base64',
);

test('image persists via database fallback when object storage is not configured', async () => {
  const saved = {};
  for (const key of ['PRODUCT_IMAGE_S3_BUCKET', 'PRODUCT_IMAGE_S3_ENDPOINT', 'PRODUCT_IMAGE_S3_ACCESS_KEY', 'PRODUCT_IMAGE_S3_SECRET_KEY']) {
    saved[key] = process.env[key];
    delete process.env[key];
  }
  try {
    const storage = new ProductImageStorage();
    assert.equal(storage.isConfigured(), false);
    const harness = createHarness({ imageStorage: storage });
    const uploaded = await harness.controller.uploadImage(
      productId, { buffer: diningJpeg, size: diningJpeg.length }, tenantId, permissions,
    );
    assert.ok(uploaded.image_url.startsWith('data:image/jpeg;base64,'));
    // Reload path: list/get must return the same displayable image.
    const reloaded = await harness.controller.get(productId, tenantId, permissions);
    assert.equal(reloaded.image_url, uploaded.image_url);
    const listed = await harness.controller.list(tenantId, permissions);
    assert.equal(listed.products[0].image_url, uploaded.image_url);
    await storage.delete(uploaded.image_url); // fallback delete is a no-op
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test('fallback rejects images over 2 MB with a plain storage message', async () => {
  const saved = process.env.PRODUCT_IMAGE_S3_BUCKET;
  delete process.env.PRODUCT_IMAGE_S3_BUCKET;
  try {
    const storage = new ProductImageStorage();
    const big = Buffer.concat([diningJpeg, Buffer.alloc(2 * 1024 * 1024)]);
    await assert.rejects(
      storage.put(tenantId, productId, { buffer: big, size: big.length }),
      /larger than 2 MB/,
    );
  } finally {
    if (saved !== undefined) process.env.PRODUCT_IMAGE_S3_BUCKET = saved;
  }
});

test('updates product details but keeps SKU and base unit immutable', async () => {
  const harness = createHarness();
  const product = await harness.controller.update(
    productId,
    createBody({ name: 'Oak dining table', salePriceNpr: '26000.00' }),
    tenantId,
    permissions,
  );
  assert.equal(product.sku, 'TABLE-01');
  assert.ok(harness.statements.some(({ text }) => text.includes('UPDATE products SET name')));
  assert.ok(harness.statements.some(({ text }) => text === 'COMMIT'));

  await assert.rejects(
    harness.controller.update(productId, createBody({ sku: 'TABLE-02' }), tenantId, permissions),
    /SKU and base unit cannot be changed/,
  );
});
