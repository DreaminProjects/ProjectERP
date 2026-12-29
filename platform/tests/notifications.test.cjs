const assert = require('node:assert/strict');
const test = require('node:test');
const { notificationFor } = require('../apps/api-gateway/dist/notifications');
const { NotificationsController } = require('../services/inventory/dist/notifications.controller');

test('gateway maps feature mutations to notification events', () => {
  assert.equal(notificationFor('POST', '/api/v1/inventory/transactions/sale').type, 'sale_saved');
  assert.equal(notificationFor('POST', '/api/v1/inventory/transactions/purchase').type, 'purchase_saved');
  assert.equal(notificationFor('POST', '/api/v1/inventory/settlements/customer').type, 'payment_collected');
  assert.equal(notificationFor('POST', '/api/v1/inventory/movements').type, 'stock_movement');
  assert.equal(notificationFor('POST', '/api/v1/inventory/crm/leads').type, 'crm_lead_added');
  assert.equal(notificationFor('PATCH', '/api/v1/inventory/custom-orders/abc').type, 'custom_order_updated');
  assert.equal(notificationFor('POST', '/api/v1/auth/trial-requests').audience, 'platform');
  assert.equal(notificationFor('GET', '/api/v1/inventory/transactions/sale'), null);
  assert.equal(notificationFor('POST', '/api/v1/inventory/notifications/read-all'), null);
  assert.equal(notificationFor('POST', '/api/v1/auth/login'), null);
});

function fakePool() {
  const rows = [];
  return {
    rows,
    async query(text, values = []) {
      if (text.includes('INSERT INTO notifications') && text.includes('RETURNING')) {
        if (rows.some((row) => row.dedupe_key === values[8])) return { rows: [], rowCount: 0 };
        const row = { id: `n${rows.length + 1}`, tenant_id: values[1], type: values[3], title: values[4], body: values[5], link: values[6], actor_id: values[2], dedupe_key: values[8], created_at: new Date(), read: false };
        rows.push(row);
        return { rows: [{ id: row.id, created_at: row.created_at }], rowCount: 1 };
      }
      if (text.includes('FROM notifications n')) return { rows, rowCount: rows.length };
      return { rows: [], rowCount: 1 };
    },
  };
}
const loopback = { socket: { remoteAddress: '127.0.0.1' } };

test('emit persists once per dedupe key and list returns unread count', async () => {
  const pool = fakePool();
  const controller = new NotificationsController(pool);
  const body = { tenantId: 't1', actorId: 'u1', type: 'sale_saved', title: 'Sale saved', link: '/sales', dedupeKey: 'req:1' };
  assert.equal((await controller.emit(body, undefined, loopback)).created, true);
  assert.equal((await controller.emit(body, undefined, loopback)).created, false);
  const list = await controller.list({ 'x-tenant-id': 't1', 'x-user-id': 'u2', 'x-user-role': 'owner', 'x-user-permissions': '[]' });
  assert.equal(list.unread, 1);
  assert.equal(list.notifications[0].title, 'Sale saved');
});

test('emit rejects non-loopback callers without the internal secret', async () => {
  const controller = new NotificationsController(fakePool());
  await assert.rejects(
    controller.emit({ tenantId: 't1', type: 'x', title: 'y' }, undefined, { socket: { remoteAddress: '203.0.113.9' } }),
    /Internal notifications only/,
  );
});
