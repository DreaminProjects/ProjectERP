const test = require('node:test');
const assert = require('node:assert/strict');
const { EmailService, emailStatus, renderEmail } = require('../services/auth/dist/email.js');

test('email status is honest when Resend is not configured', () => {
  assert.deepEqual(emailStatus({}), { configured: false, from: null, appUrl: 'https://projecterp-web.vercel.app' });
  assert.equal(emailStatus({ RESEND_API_KEY: 'x', EMAIL_FROM: 'Softvisory <admin@example.com>', APP_URL: 'https://app.example.com/' }).configured, true);
});

test('branded email escapes user content and includes text action', () => {
  const rendered = renderEmail({ to: 'o@example.com', subject: 'x', heading: '<Trial>', paragraphs: ['A & B'], actionLabel: 'Activate', actionUrl: 'https://example.com/?a=1&b=2' });
  assert.match(rendered.html, /&lt;Trial&gt;/);
  assert.match(rendered.html, /A &amp; B/);
  assert.match(rendered.text, /Activate: https:\/\/example\.com/);
});

test('send returns not_configured and failed instead of silent success', async () => {
  const oldKey = process.env.RESEND_API_KEY; const oldFrom = process.env.EMAIL_FROM; const oldFetch = global.fetch;
  delete process.env.RESEND_API_KEY; delete process.env.EMAIL_FROM;
  assert.equal((await new EmailService().send({ to: 'o@example.com', subject: 'x', heading: 'x', paragraphs: [] })).status, 'not_configured');
  process.env.RESEND_API_KEY = 'test'; process.env.EMAIL_FROM = 'Softvisory <admin@example.com>';
  global.fetch = async () => ({ ok: false, status: 403, json: async () => ({ message: 'domain not verified' }) });
  const failed = await new EmailService().send({ to: 'o@example.com', subject: 'x', heading: 'x', paragraphs: [] });
  assert.equal(failed.status, 'failed'); assert.match(failed.error, /domain/);
  global.fetch = async () => ({ ok: true, status: 200, json: async () => ({ id: 'email_123' }) });
  assert.deepEqual(await new EmailService().send({ to: 'o@example.com', subject: 'x', heading: 'x', paragraphs: [] }), { status: 'sent', providerId: 'email_123' });
  global.fetch = oldFetch;
  if (oldKey === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = oldKey;
  if (oldFrom === undefined) delete process.env.EMAIL_FROM; else process.env.EMAIL_FROM = oldFrom;
});
