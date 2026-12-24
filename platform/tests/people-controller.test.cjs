const assert = require('node:assert/strict');
const test = require('node:test');
const { PeopleController } = require('../services/inventory/dist/people.controller.js');

const tenantId = '550e8400-e29b-41d4-a716-446655440020';
const userId = '550e8400-e29b-41d4-a716-446655440021';
const permissions = JSON.stringify(['*']);

test('attendance range returns employees and entries for the 5-day window', async () => {
  const queries = [];
  const controller = new PeopleController({
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.includes('FROM people_records') && sql.includes('employment_type')) {
        return { rows: [{ person_id: 'e1', name: 'Anil', employment_type: 'full_time' }] };
      }
      return { rows: [{ person_id: 'e1', date: '2026-12-23', status: 'present', hours_worked: '8', note: '' }] };
    },
  });
  const result = await controller.attendanceRange('2026-12-19', '2026-12-23', tenantId, userId, permissions);
  assert.equal(result.from, '2026-12-19');
  assert.equal(result.to, '2026-12-23');
  assert.equal(result.employees.length, 1);
  assert.equal(result.entries[0].hours_worked, '8');
  assert.ok(queries.every((q) => q.params[0] === tenantId), 'tenant-scoped');
});

test('attendance range rejects inverted or oversized ranges', async () => {
  const controller = new PeopleController({ async query() { return { rows: [] }; } });
  await assert.rejects(() => controller.attendanceRange('2026-12-23', '2026-12-19', tenantId, userId, permissions));
  await assert.rejects(() => controller.attendanceRange('2026-01-01', '2026-12-23', tenantId, userId, permissions));
});

test('payments due separates salary dues from supplier purchase dues', async () => {
  const controller = new PeopleController({
    async query(sql) {
      if (sql.includes('FROM payroll_obligations')) {
        return { rows: [{ id: 'o1', name: 'Anil', record_type: 'employee', balance_npr: '750.00' }] };
      }
      if (sql.includes('FROM payroll_payments')) return { rows: [] };
      if (sql.includes('FROM inventory_transactions')) {
        assert.match(sql, /party_type = 'supplier'/);
        assert.match(sql, /balance_npr > 0/);
        return { rows: [{ transaction_id: 't1', supplier_name: 'Timber', balance_npr: '4000.00' }] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
  });
  const result = await controller.paymentsDue(tenantId, userId, permissions);
  assert.equal(result.salaryDues[0].record_type, 'employee');
  assert.equal(result.supplierDues[0].supplier_name, 'Timber');
});
