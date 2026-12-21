const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTranscript, parseAmount, matchCandidates, isAmbiguous } =
  require('../services/inventory/dist/voice-parser.js');

test('Nepali sale example parses to draft fields', () => {
  const r = parseTranscript('Ram lai 20 ota chair, 15 hajar ma, 5 hajar advance');
  assert.equal(r.intent, 'record_sale');
  assert.equal(r.partyName, 'Ram');
  assert.equal(r.quantity, 20);
  assert.equal(r.productQuery, 'chair');
  assert.equal(r.totalNpr, 15000);
  assert.equal(r.paidNpr, 5000);
});
test('English sale', () => {
  const r = parseTranscript('Sold 10 tables to Sita for 50 thousand');
  assert.equal(r.intent, 'record_sale');
  assert.equal(r.quantity, 10);
  assert.equal(r.totalNpr, 50000);
});
test('purchase with lakh compound', () => {
  const r = parseTranscript('Supplier bata 100 bora cement kineko 1 lakh 50 hajar');
  assert.equal(r.intent, 'record_purchase');
  assert.equal(r.quantity, 100);
  assert.equal(r.totalNpr, 150000);
});
test('payment received', () => {
  const r = parseTranscript('Ram bata 10 hajar payment payo');
  assert.equal(r.intent, 'record_payment');
  assert.equal(r.amountNpr, 10000);
  assert.equal(r.direction, 'received');
});
test('stock query read-only', () => {
  const r = parseTranscript('Chair kati chha?');
  assert.equal(r.intent, 'check_stock_price');
  assert.equal(r.productQuery, 'chair');
});
test('daily summary', () => {
  assert.equal(parseTranscript('Aja ko hisab').intent, 'daily_summary');
  assert.equal(parseTranscript('today summary').intent, 'daily_summary');
});
test('Nepali number words', () => {
  assert.equal(parseAmount('panch hajar'), 5000);
  assert.equal(parseAmount('dui lakh'), 200000);
  const r = parseTranscript('Ram lai panch ota kursi, das hajar ma');
  assert.equal(r.quantity, 5);
  assert.equal(r.totalNpr, 10000);
});
test('alias + fuzzy matching and ambiguity', () => {
  const products = [
    { id: '1', name: 'Wooden Chair' }, { id: '2', name: 'Plastic Chair' },
    { id: '3', name: 'Dining Table' },
  ];
  const kursi = matchCandidates('kursi', products);
  assert.ok(kursi.length >= 2);
  assert.equal(isAmbiguous(kursi), true);
  const table = matchCandidates('table', products);
  assert.equal(table[0].id, '3');
  assert.equal(isAmbiguous(table), false);
  const typo = matchCandidates('chiar', products);
  assert.ok(typo.length >= 1);
});
test('missing fields warn instead of guessing', () => {
  const r = parseTranscript('Ram lai chair becheko');
  assert.ok(r.warnings.length >= 2);
});
test('live verification phrases: price ho + payment ayo', () => {
  assert.equal(parseTranscript('Chair ko price kati ho?').intent, 'check_stock_price');
  const pay = parseTranscript('Ram bata 4 hajar payment ayo');
  assert.equal(pay.intent, 'record_payment');
  assert.equal(pay.amountNpr, 4000);
  assert.equal(pay.direction, 'received');
});
test('stock query product extraction', () => {
  assert.equal(parseTranscript('Tap kati baki chha?').productQuery, 'tap');
  assert.equal(parseTranscript('Chair ko price kati ho?').productQuery, 'chair');
});
