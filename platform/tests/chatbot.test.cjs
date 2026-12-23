// Chatbot slice: text chat shares the voice parser + DraftAction pipeline.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTranscript } = require('../services/inventory/dist/voice-parser.js');
const { DraftActionsController } = require('../services/inventory/dist/draft-actions.controller.js');

const tenant = '44444444-4444-4444-8444-444444444444';
const user = '66666666-6666-4666-8666-666666666666';
const party = '22222222-2222-4222-8222-222222222222';
const key = '33333333-3333-4333-8333-333333333333';
const perms = JSON.stringify(['sales:write', 'sales:read', 'purchases:write']);

test('balance question parses read-only, payment still records', () => {
  const q = parseTranscript('Ram ko baki kati chha?');
  assert.equal(q.intent, 'check_party_balance');
  assert.equal(q.partyName, 'Ram');
  assert.equal(parseTranscript('Sita balance').intent, 'check_party_balance');
  assert.equal(parseTranscript('Ram bata 10 hajar payment payo').intent, 'record_payment');
  assert.equal(parseTranscript('Aja ko hisab').intent, 'daily_summary');
});

function controllerWith(parties) {
  const inserted = [];
  const db = { query: async (sql, v = []) => {
    if (sql.includes('FROM account_parties')) return { rowCount: parties.length, rows: parties };
    if (sql.includes('idempotency_key=$2')) return { rowCount: 0, rows: [] };
    if (sql.includes('INSERT INTO draft_actions')) {
      const row = { id: v[0], intent: v[2], status: 'proposed', source: v[3],
        transcript: v[4], payload: JSON.parse(v[6]) };
      inserted.push(row); return { rowCount: 1, rows: [row] };
    }
    throw new Error('unexpected SQL: ' + sql);
  } };
  return { controller: new DraftActionsController(db, {}, {}), inserted };
}

test('chat balance answer comes from party data; unknown party warns, invents nothing', async () => {
  const { controller } = controllerWith([
    { id: party, name: 'Ram', partyType: 'customer', balanceNpr: '10000' }]);
  const hit = await controller.parse(
    { transcript: 'Ram ko baki kati chha?', source: 'text' }, tenant, user, perms);
  assert.equal(hit.answer.balanceNpr, '10000');
  assert.equal(hit.draft, undefined);
  const miss = await controller.parse(
    { transcript: 'Hari ko baki kati chha?', source: 'text' }, tenant, user, perms);
  assert.equal(miss.answer, null);
  // No dead end: unknown party returns a create/pick/edit recovery card.
  assert.equal(miss.needsParty.name, 'Hari');
  assert.match(miss.reply, /Hari/);
});

test('invalid chat source is rejected', async () => {
  const { controller } = controllerWith([]);
  await assert.rejects(
    controller.parse({ transcript: 'aja ko hisab', source: 'sms' }, tenant, user, perms),
    /Invalid command source/);
});
