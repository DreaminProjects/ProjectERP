const assert = require('node:assert/strict');
const test = require('node:test');
const { CrmController, parseLead, crmKpis } = require('../services/inventory/dist/crm.controller.js');
const { routeAgentMessage } = require('../services/inventory/dist/agent-router.js');
const tenantId = '550e8400-e29b-41d4-a716-446655440030';
const userId = '550e8400-e29b-41d4-a716-446655440031';
const leadId = '550e8400-e29b-41d4-a716-446655440032';
const customerId = '550e8400-e29b-41d4-a716-446655440033';
const permissions = JSON.stringify(['*']);

test('lead validation rejects won-by-edit and lost without reason', () => {
  assert.throws(() => parseLead({ name: 'Ram', stage: 'won' }), /converting/);
  assert.throws(() => parseLead({ name: 'Ram', stage: 'lost' }), /lost reason/);
  assert.equal(parseLead({ name: 'Ram', phone: '9812345678', expectedAmountNpr: '65000' }).stage, 'new');
});

test('duplicate phone/email returns warning before saving', async () => {
  const controller = new CrmController({ async query(sql) {
    if (sql.includes('UNION ALL')) return { rows: [{ kind: 'lead', id: leadId, name: 'Ram', phone: '9812345678' }] };
    throw new Error('should not insert');
  } });
  const result = await controller.create({ name: 'Ram Sharma', phone: '9812345678' }, tenantId, userId, permissions);
  assert.equal(result.duplicateWarning, true);
  assert.equal(result.duplicates.length, 1);
});

test('conversion links existing customer once and is idempotent', async () => {
  const lead = { id: leadId, tenant_id: tenantId, name: 'Ram Sharma', company: '', phone: '9812345678',
    email: '', address: '', product_interest: 'Sofa', expected_amount_npr: '65000', stage: 'negotiation',
    customer_id: null, quote_document_id: null, custom_order_id: null, notes: '' };
  let customerInserts = 0;
  const client = { async query(sql) {
    if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
    if (sql.includes('FROM crm_leads') && sql.includes('FOR UPDATE')) return { rows: [lead], rowCount: 1 };
    if (sql.includes('FROM account_parties')) return { rows: [{ id: customerId }], rowCount: 1 };
    if (sql.includes('INSERT INTO account_parties')) { customerInserts += 1; return { rows: [] }; }
    if (sql.includes('UPDATE crm_leads')) return { rows: [{ ...lead, stage: 'won', customer_id: customerId }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  }, release() {} };
  const controller = new CrmController({ connect: async () => client, async query() { return { rows: [] }; } });
  const result = await controller.convert(leadId, { target: 'customer' }, tenantId, userId, permissions);
  assert.equal(result.convertedId, customerId);
  assert.equal(result.lead.stage, 'won');
  assert.equal(customerInserts, 0);
});

test('KPIs count open pipeline, overdue and conversion', () => {
  const now = new Date('2026-12-29T06:00:00Z');
  const kpis = crmKpis([
    { stage: 'new', expected_amount_npr: '65000', probability: 20, next_follow_up_at: '2026-12-29T05:00:00Z' },
    { stage: 'won', expected_amount_npr: '10000', probability: 100, converted_at: '2026-12-20T00:00:00Z' },
    { stage: 'lost', expected_amount_npr: '5000', probability: 0 },
  ], now);
  assert.equal(kpis.openLeads, 1);
  assert.equal(kpis.pipelineValueNpr, 65000);
  assert.equal(kpis.overdue, 1);
  assert.equal(kpis.conversionRate, 50);
});

test('assistant parses add lead and follow-ups today', () => {
  const lead = routeAgentMessage('Add lead Ram Sharma 9812345678 sofa 65000', false);
  assert.equal(lead.intent, 'create_lead');
  assert.equal(lead.lead.name, 'Ram Sharma');
  assert.equal(lead.lead.phone, '9812345678');
  assert.equal(lead.lead.expectedAmountNpr, '65000');
  assert.equal(routeAgentMessage('Aja follow-up kas kas lai chha?', false).intent, 'follow_ups_today');
});

test('CRM write requires crm permission', async () => {
  const controller = new CrmController({ async query() { return { rows: [] }; } });
  await assert.rejects(
    () => controller.create({ name: 'Ram' }, tenantId, userId, JSON.stringify(['sales:read'])),
    /does not allow CRM/);
});
