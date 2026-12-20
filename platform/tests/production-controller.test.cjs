const assert = require('node:assert/strict');
const test = require('node:test');
const { ConflictException } = require('@nestjs/common');

process.env.CATALOG_SERVICE_URL = 'http://catalog';
const { ProductionController } = require('../services/inventory/dist/production.controller.js');

const tenantId = '550e8400-e29b-41d4-a716-446655440010';
const userId = '550e8400-e29b-41d4-a716-446655440011';
const orderId = '550e8400-e29b-41d4-a716-446655440012';
const finishedId = '550e8400-e29b-41d4-a716-446655440013';
const materialId = '550e8400-e29b-41d4-a716-446655440014';
const createKey = '550e8400-e29b-41d4-a716-446655440015';
const completeKey = '550e8400-e29b-41d4-a716-446655440016';

const products = [
  { id: finishedId, sku: 'TABLE-1', name: 'Dining table', base_unit_code: 'piece', conversions: [{ unitCode: 'piece', toBaseFactor: '1' }] },
  { id: materialId, sku: 'WOOD-1', name: 'Oak board', base_unit_code: 'piece', conversions: [{ unitCode: 'piece', toBaseFactor: '1' }] },
];

function productionDatabase({ materialQuantity = '5.0000', completed = false } = {}) {
  const statements = [];
  const movements = [];
  const materialRows = [];
  const storage = {
    order: {
      id: orderId,
      order_number: 'MFG-TEST0001',
      reference: 'JOB-1',
      output_product_id: finishedId,
      warehouse_code: 'MAIN',
      planned_quantity: '4.0000',
      produced_quantity: null,
      material_cost_npr: '0.00',
      labor_cost_npr: '0.00',
      equipment_cost_npr: '0.00',
      total_cost_npr: '0.00',
      status: completed ? 'completed' : 'draft',
      notes: '',
      created_at: '2026-03-01T00:00:00.000Z',
      completed_at: completed ? '2026-03-01T01:00:00.000Z' : null,
      completion_idempotency_key: completed ? completeKey : null,
      completion_payload_hash: completed ? null : null,
    },
    balances: new Map([
      [materialId, { product_id: materialId, quantity: materialQuantity, inventory_value_npr: '500.00', average_unit_cost_npr: '100.000000' }],
      [finishedId, { product_id: finishedId, quantity: '5.0000', inventory_value_npr: '500.00', average_unit_cost_npr: '100.000000' }],
    ]),
  };
  const orderSummary = () => ({
    ...storage.order,
    materials: [...materialRows],
  });
  const client = {
    async query(sql, values = []) {
      statements.push({ sql, values });
      if (sql.includes('pg_advisory_xact_lock')) return { rowCount: 1, rows: [] };
      if (sql.includes('FROM production_orders') && sql.includes('completion_idempotency_key = $2')) {
        return storage.order.completion_idempotency_key === values[1]
          ? { rowCount: 1, rows: [{ id: orderId, completion_payload_hash: storage.order.completion_payload_hash }] }
          : { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM production_orders') && sql.includes('idempotency_key = $2')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM production_orders') && sql.includes('FOR UPDATE')) {
        return { rowCount: 1, rows: [storage.order] };
      }
      if (sql.includes('FROM stock_balances') && sql.includes('ANY($3::uuid[])')) {
        return { rowCount: 2, rows: [...storage.balances.values()] };
      }
      if (sql.includes('round($1::numeric * $2::numeric, 2)')) {
        return { rowCount: 1, rows: [{ cost: '200.00' }] };
      }
      if (sql.includes('($1::numeric - $2::numeric)')) {
        return { rowCount: 1, rows: [{ quantity: '3.0000', value: '300.00', average_cost: '100.000000' }] };
      }
      if (sql.includes('round($1::numeric / $2::numeric, 6)')) {
        const [value, quantity] = values;
        const average = sql.includes('AS unit_cost')
          ? '225.000000'
          : value === '950.00' && quantity === '7.0000'
            ? '135.714286'
            : '100.000000';
        return { rowCount: 1, rows: [{ unit_cost: average, average_cost: average }] };
      }
      if (sql.includes('CASE WHEN $1::numeric = 0')) {
        return { rowCount: 1, rows: [{ average_cost: '100.000000' }] };
      }
      if (sql.includes('($1::numeric + $2::numeric)')) {
        return { rowCount: 1, rows: [{ quantity: '7.0000', value: '950.00' }] };
      }
      if (sql.includes('UPDATE stock_balances')) {
        const [, productId, , quantity, value, averageCost] = values;
        storage.balances.set(productId, {
          product_id: productId,
          quantity,
          inventory_value_npr: value,
          average_unit_cost_npr: averageCost,
        });
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("INSERT INTO stock_movements") && sql.includes("'production_issue'")) {
        movements.push({ type: 'production_issue', values });
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes("INSERT INTO stock_movements") && sql.includes("'production_receipt'")) {
        movements.push({ type: 'production_receipt', values });
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('INSERT INTO production_order_materials')) {
        materialRows.push({
          product_id: values[3],
          product_name: values[4],
          unit_code: values[5],
          quantity: values[6],
          unit_cost_npr: values[7],
          cost_npr: values[8],
        });
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('UPDATE production_orders')) {
        storage.order = {
          ...storage.order,
          status: 'completed',
          produced_quantity: values[2],
          material_cost_npr: values[3],
          labor_cost_npr: values[4],
          equipment_cost_npr: values[5],
          total_cost_npr: values[6],
          completion_idempotency_key: values[7],
          completion_payload_hash: values[8],
          completed_at: '2026-03-01T01:00:00.000Z',
        };
        return { rowCount: 1, rows: [] };
      }
      if (sql.includes('FROM production_orders o')) {
        return { rowCount: 1, rows: [orderSummary()] };
      }
      return { rowCount: 0, rows: [] };
    },
    release() {},
  };
  return {
    statements,
    movements,
    storage,
    database: {
      async query(sql, values = []) {
        if (sql.includes('SELECT output_product_id, status')) {
          return { rowCount: 1, rows: [{
            output_product_id: finishedId,
            status: storage.order.status,
            completion_idempotency_key: storage.order.completion_idempotency_key,
            completion_payload_hash: storage.order.completion_payload_hash,
          }] };
        }
        if (sql.includes('FROM production_orders o')) return { rowCount: 1, rows: [orderSummary()] };
        if (sql.includes('SELECT output_product_id FROM production_orders')) {
          return { rowCount: 1, rows: [{ output_product_id: finishedId }] };
        }
        throw new Error(`Unexpected database query: ${sql}`);
      },
      async connect() { return client; },
    },
  };
}

function mockCatalog() {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    if (String(url).endsWith('/catalog/products')) return { ok: true, json: async () => ({ products }) };
    const id = String(url).split('/').at(-1);
    const product = products.find((item) => item.id === id);
    return product
      ? { ok: true, json: async () => product }
      : { status: 404, ok: false, json: async () => ({}) };
  };
  return () => { global.fetch = originalFetch; };
}

function completionRequest(overrides = {}) {
  return {
    producedQuantity: '2',
    materials: [{ productId: materialId, quantity: '2', unitCode: 'piece' }],
    laborCostNpr: '200.00',
    equipmentCostNpr: '50.00',
    idempotencyKey: completeKey,
    ...overrides,
  };
}

test('creating a production order saves a draft without changing stock', async () => {
  const restoreFetch = mockCatalog();
  try {
    const { database, statements, movements } = productionDatabase();
    const controller = new ProductionController(database);
    const result = await controller.create(
      {
        outputProductId: finishedId,
        plannedQuantity: '4',
        warehouseCode: 'MAIN',
        reference: 'JOB-1',
        notes: '',
        idempotencyKey: createKey,
      },
      tenantId,
      userId,
      JSON.stringify(['inventory:write']),
    );

    assert.equal(result.duplicate, false);
    assert.equal(result.productionOrder.status, 'draft');
    assert.ok(statements.some(({ sql }) => sql.includes('INSERT INTO production_orders')));
    assert.ok(!statements.some(({ sql }) => sql.includes('UPDATE stock_balances')));
    assert.equal(movements.length, 0);
  } finally {
    restoreFetch();
  }
});

test('production completion consumes stocked materials and posts actual cost to finished inventory', async () => {
  const restoreFetch = mockCatalog();
  try {
    const { database, statements, movements, storage } = productionDatabase();
    const controller = new ProductionController(database);
    const result = await controller.complete(
      orderId,
      completionRequest(),
      tenantId,
      userId,
      JSON.stringify(['inventory:write']),
    );

    assert.equal(result.duplicate, false);
    assert.equal(result.productionOrder.status, 'completed');
    assert.equal(result.productionOrder.material_cost_npr, '200.00');
    assert.equal(result.productionOrder.labor_cost_npr, '200.00');
    assert.equal(result.productionOrder.equipment_cost_npr, '50.00');
    assert.equal(result.productionOrder.total_cost_npr, '450.00');
    assert.equal(storage.balances.get(materialId).quantity, '3.0000');
    assert.equal(storage.balances.get(finishedId).quantity, '7.0000');
    assert.equal(storage.balances.get(finishedId).inventory_value_npr, '950.00');
    assert.deepEqual(movements.map((movement) => movement.type), ['production_issue', 'production_receipt']);
    assert.ok(statements.some(({ sql }) => sql.includes('INSERT INTO production_order_materials')));
    assert.ok(statements.some(({ sql }) => sql === 'COMMIT'));
  } finally {
    restoreFetch();
  }
});

test('insufficient component stock rolls back without posting any production movements', async () => {
  const restoreFetch = mockCatalog();
  try {
    const { database, statements, movements } = productionDatabase({ materialQuantity: '1.0000' });
    const controller = new ProductionController(database);

    await assert.rejects(
      controller.complete(
        orderId,
        completionRequest(),
        tenantId,
        userId,
        JSON.stringify(['inventory:write']),
      ),
      (error) => error instanceof ConflictException,
    );
    assert.ok(statements.some(({ sql }) => sql === 'ROLLBACK'));
    assert.equal(movements.length, 0);
    assert.ok(!statements.some(({ sql }) => sql.includes('UPDATE production_orders')));
  } finally {
    restoreFetch();
  }
});

test('completion retry with the same key and payload does not post stock twice', async () => {
  const restoreFetch = mockCatalog();
  try {
    const { database, storage, movements } = productionDatabase({ completed: true });
    storage.order.completion_payload_hash = require('node:crypto')
      .createHash('sha256')
      .update(JSON.stringify({
        producedQuantity: '2',
        materials: [{ productId: materialId, quantity: '2', unitCode: 'piece' }],
        laborCostNpr: '200.00',
        equipmentCostNpr: '50.00',
      }))
      .digest('hex');
    const controller = new ProductionController(database);
    const result = await controller.complete(
      orderId,
      completionRequest(),
      tenantId,
      userId,
      JSON.stringify(['inventory:write']),
    );
    assert.equal(result.duplicate, true);
    assert.equal(movements.length, 0);
  } finally {
    restoreFetch();
  }
});
