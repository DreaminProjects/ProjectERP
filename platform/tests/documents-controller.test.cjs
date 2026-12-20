const test = require('node:test');
const assert = require('node:assert/strict');
const { ConflictException, BadRequestException } = require('@nestjs/common');
const {
  DocumentsController,
  calculateDocumentTotals,
} = require('../services/inventory/dist/documents.controller.js');

const tenantId = '11111111-1111-4111-8111-111111111111';
const userId = '22222222-2222-4222-8222-222222222222';
const productId = '33333333-3333-4333-8333-333333333333';
const docId = '44444444-4444-4444-8444-444444444444';
const perms = JSON.stringify(['inventory:read', 'inventory:write']);

test('calculateDocumentTotals computes exact subtotal, discounts, and 13% Nepal VAT', () => {
  const result = calculateDocumentTotals(
    [
      {
        productName: 'Vitrified Tile 600x600',
        quantity: '10',
        unitCode: 'box',
        unitPriceNpr: '1250.00',
        discountNpr: '500.00',
      },
      {
        productName: 'Tile Adhesive',
        quantity: '5',
        unitCode: 'bag',
        unitPriceNpr: '800.00',
      },
    ],
    '1000.00',
    true,
  );

  // Line 1: 12500 - 500 = 12000; Line 2: 4000; Subtotal: 16000
  // Taxable: 16000 - 1000 = 15000; VAT 13%: 1950; Total: 16950
  assert.equal(result.subtotalNpr, '16000.00');
  assert.equal(result.discountNpr, '1000.00');
  assert.equal(result.vatNpr, '1950.00');
  assert.equal(result.totalNpr, '16950.00');
});

test('calculateDocumentTotals omits VAT when disabled and rejects excessive discount', () => {
  const noVat = calculateDocumentTotals(
    [{ productName: 'Cement Bag', quantity: '2', unitCode: 'bag', unitPriceNpr: '750.50' }],
    '0',
    false,
  );
  assert.equal(noVat.vatNpr, '0.00');
  assert.equal(noVat.totalNpr, '1501.00');

  assert.throws(
    () =>
      calculateDocumentTotals(
        [{ productName: 'Hinge Set', quantity: '1', unitCode: 'box', unitPriceNpr: '500.00' }],
        '600.00',
        true,
      ),
    BadRequestException,
  );
});

test('convertDocument converts quotation to sales_order and marks source approved', async () => {
  const queries = [];
  const client = {
    async query(sql, values) {
      queries.push({ sql, values });
      if (sql.includes('FROM erp_documents') && sql.includes('FOR UPDATE')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: docId,
              doc_type: 'quotation',
              status: 'draft',
              party_id: null,
              party_name_snapshot: 'Himalayan Interiors',
              warehouse_code: 'MAIN',
              external_reference: 'REF-1',
              vat_enabled: true,
              subtotal_npr: '10000.00',
              discount_npr: '0.00',
              vat_npr: '1300.00',
              total_npr: '11300.00',
              due_date: null,
              notes: 'Quote note',
            },
          ],
        };
      }
      if (sql.includes('FROM erp_document_lines')) {
        return {
          rowCount: 1,
          rows: [
            {
              line_order: 0,
              product_id: productId,
              sku_snapshot: 'SOFA-01',
              product_name_snapshot: '3-Seater Sofa',
              quantity: '1.0000',
              unit_code: 'piece',
              unit_price_npr: '10000.00',
              discount_npr: '0.00',
              line_total_npr: '10000.00',
            },
          ],
        };
      }
      if (sql.includes('INTO erp_document_sequences')) {
        return { rowCount: 1, rows: [{ last_number: 7 }] };
      }
      if (sql.includes('INSERT INTO erp_documents')) {
        return {
          rowCount: 1,
          rows: [
            {
              id: values[0],
              doc_type: values[2],
              doc_number: values[3],
              status: 'draft',
            },
          ],
        };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };

  const controller = new DocumentsController({
    query: async () => ({ rowCount: 0, rows: [] }),
    connect: async () => client,
  });

  const result = await controller.convertDocument(docId, tenantId, userId, perms);
  assert.equal(result.document.doc_type, 'sales_order');
  assert.match(result.document.doc_number, /^SO-\d{4}-0007$/);
  assert.ok(queries.some((q) => q.sql.includes("UPDATE erp_documents SET status = 'approved'")));
  assert.ok(queries.some((q) => q.sql === 'COMMIT'));
});

test('createTransfer rolls back when source warehouse stock is insufficient', async () => {
  let rolledBack = false;
  const client = {
    async query(sql) {
      if (sql === 'ROLLBACK') {
        rolledBack = true;
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('FROM warehouse_transfers')) {
        return { rowCount: 0, rows: [] };
      }
      if (sql.includes('INTO erp_document_sequences')) {
        return { rowCount: 1, rows: [{ last_number: 1 }] };
      }
      if (sql.includes('INSERT INTO warehouse_transfers')) {
        return { rowCount: 1, rows: [{ id: docId, transfer_number: 'TR-2026-0001' }] };
      }
      if (sql.includes('FROM stock_balances')) {
        return {
          rowCount: 1,
          rows: [{ quantity: '2.0000', inventory_value_npr: '1000.00', average_unit_cost_npr: '500.000000' }],
        };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {},
  };

  const controller = new DocumentsController({
    query: async () => ({ rowCount: 0, rows: [] }),
    connect: async () => client,
  });

  await assert.rejects(
    () =>
      controller.createTransfer(
        {
          fromWarehouse: 'MAIN',
          toWarehouse: 'GODOWN-2',
          idempotencyKey: '55555555-5555-4555-8555-555555555555',
          lines: [{ productId, productName: 'Cement Bag', quantity: '10', unitCode: 'bag' }],
        },
        tenantId,
        userId,
        perms,
      ),
    ConflictException,
  );
  assert.equal(rolledBack, true);
});
