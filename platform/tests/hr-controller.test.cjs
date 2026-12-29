const assert = require('node:assert/strict');
const test = require('node:test');
const { HrController } = require('../services/inventory/dist/hr.controller.js');
const tenantId = '550e8400-e29b-41d4-a716-446655440020';
const userId = '550e8400-e29b-41d4-a716-446655440021';
const employeeId = '550e8400-e29b-41d4-a716-446655440022';
const permissions = JSON.stringify(['*']);

test('HR overview is tenant scoped and reports provider not configured', async () => {
  const queries = [];
  const controller = new HrController({ async query(sql, params) { queries.push({ sql, params }); return { rows: [] }; } });
  const result = await controller.overview(tenantId, userId, permissions);
  assert.equal(result.providerStatus.whatsapp, 'not_configured');
  assert.equal(result.settings.weekend, 'Saturday');
  assert.ok(queries.every((q) => q.params[0] === tenantId));
});

test('leave request calculates days and validates employee', async () => {
  let inserted;
  const controller = new HrController({ async query(sql, params) { inserted = params; return { rows: [{ id: 'x', days: params[7] }], rowCount: 1 }; } });
  const result = await controller.create('leave-requests', { personId: employeeId, leaveType: 'Casual', startDate: '2026-12-29', endDate: '2026-12-31' }, tenantId, userId, permissions);
  assert.equal(result.record.days, '3');
  assert.equal(inserted[1], tenantId);
});

test('outbox is honest provider_not_configured with WhatsApp share link', async () => {
  const controller = new HrController({ async query() { return { rows: [{ status: 'provider_not_configured' }], rowCount: 1 }; } });
  const result = await controller.create('outbox', { channel: 'whatsapp', recipientPhone: '9812345678', body: 'Namaste' }, tenantId, userId, permissions);
  assert.equal(result.providerConfigured, false);
  assert.match(result.shareUrl, /^https:\/\/wa\.me\/9812345678/);
});

test('HR write requires permission', async () => {
  const controller = new HrController({ async query() { return { rows: [] }; } });
  await assert.rejects(() => controller.create('departments', { name: 'Sales' }, tenantId, userId, JSON.stringify(['people:read'])));
});

test('manual attendance blank hours derives from check-in/out, never NPR error', async () => {
  let inserted;
  const controller = new HrController({ async query(sql, params) { inserted = params; return { rows: [{ hours_worked: params[5] }], rowCount: 1 }; } });
  const result = await controller.create('attendance-manual',
    { personId: employeeId, date: '2026-12-30', status: 'present', hoursWorked: '', checkIn: '08:00', checkOut: '17:00' },
    tenantId, userId, permissions);
  assert.equal(result.record.hours_worked, '9');
  assert.equal(inserted[5], '9');
});

test('manual attendance blank hours without times defaults to 8; invalid hours plain message', async () => {
  const controller = new HrController({ async query(sql, params) { return { rows: [{ hours_worked: params[5] }], rowCount: 1 }; } });
  const result = await controller.create('attendance-manual',
    { personId: employeeId, date: '2026-12-30', status: 'present', hoursWorked: '' }, tenantId, userId, permissions);
  assert.equal(result.record.hours_worked, '8');
  await assert.rejects(
    () => controller.create('attendance-manual',
      { personId: employeeId, date: '2026-12-30', status: 'present', hoursWorked: '30' }, tenantId, userId, permissions),
    /Enter hours between 0 and 24\./,
  );
});
