'use strict';
// The outbox rules (allowed recipients, approve mode, caps, dry run, one outreach and one follow-up per address), MIME, SMTP and alerts.
const test = require('node:test'), assert = require('node:assert');
const { EventEmitter } = require('events');
const { tempHome, Q } = require('./helpers'); tempHome();
const config = require('../src/config'), outbox = require('../src/email/outbox'), mime = require('../src/email/mime'), alerts = require('../src/email/alerts');

const S = (over = {}) => config.merge(config.settings({ mode: 'live' }), { email: { method: 'smtp', daily_cap: 2, allowed_recipients: ['friend@example.org'], ...over } });
const job = { title: 'Backend Engineer', company: 'Acme', url: 'https://jobs.example.com/1' };

test('recruiter addresses come from job posts; no-reply addresses are ignored', () => {
  assert.deepStrictEqual(outbox.emailsIn('Send CVs to Hiring@Acme.example.com or noreply@acme.example.com (logo@x.png)'), ['hiring@acme.example.com']);
});

test('only allowed recipients: your list, recruiters from posts, yourself', () => {
  const s = S(), q = Q();
  assert.match(outbox.queue({ to: 'stranger@example.net', subject: 's', text: 't' }, s, q).refused, /not an allowed recipient/);
  assert.ok(outbox.queue({ to: 'friend@example.org', subject: 's', text: 't' }, s, q).id);
  outbox.recordRecruiter('hiring@acme.example.com', job);
  const r = outbox.queue({ to: 'hiring@acme.example.com', subject: 's', text: 't', job }, s, q);
  assert.strictEqual(r.status, 'pending', 'approve mode by default'); assert.strictEqual(r.why, 'recruiter from a job post');
  assert.match(outbox.queue({ to: 'hiring@acme.example.com', subject: 's2', text: 't' }, s, q).refused, /exists already/);
  assert.match(outbox.queue({ to: 'recruiter@other.example.com', subject: 's', text: 't' }, config.merge(s, { email: { allow_recruiters_from_job_posts: false } }), q).refused, /not an allowed/);
});

test('flush: pending waits, approved goes, the daily cap holds, dry run sends nothing', async () => {
  const sent = [], send = async x => { sent.push(x.to); return { id: 'm' + sent.length }; };
  let f = await outbox.flush(S(), send);
  assert.deepStrictEqual(sent, [], 'nothing approved yet');
  assert.strictEqual(outbox.approve('all'), 2);
  f = await outbox.flush(config.merge(S(), { mode: 'dry-run' }), send, { dry: true });
  assert.strictEqual(sent.length, 0); assert.strictEqual(f.held.length, 2);
  outbox.queue({ to: 'friend@example.org', subject: 'third', text: 't', kind: 'followup' }, config.merge(S(), { email: { approve_mode: false } }), Q());
  f = await outbox.flush(S(), send);
  assert.strictEqual(sent.length, 2, 'daily cap 2'); assert.strictEqual(f.held[0].why, 'daily email cap reached');
});

test('follow-ups: one, after N days, never after a reply', () => {
  const l = outbox.all(), o = l.find(x => x.kind === 'outreach' && x.status === 'sent' && x.to.startsWith('hiring@'));
  assert.ok(o); o.sentAt = Date.now() - 8 * 864e5; require('../src/store').writeJson(outbox.FILE(), l);
  assert.strictEqual(outbox.dueFollowups(S()).length, 1);
  outbox.markReplied(o.to);
  assert.strictEqual(outbox.dueFollowups(S()).length, 0);
});

test('templates refuse to send with a missing value', () => {
  const t = outbox.render('outreach', { title: 'Backend Engineer', company: 'Acme', name: 'Robin Sample', phone: '+91 9000000001', pitch: 'I build things.' });
  assert.strictEqual(t.subject, 'Application for Backend Engineer - Robin Sample');
  assert.throws(() => outbox.render('outreach', { title: 'x', company: 'y', name: '', phone: '1', pitch: 'p' }), /missing name/);
});

test('MIME: headers cannot be injected; attachments are encoded', () => {
  const raw = mime.build({ from: 'A <a@example.com>', to: 'b@example.com', subject: 'Hi\r\nBcc: evil@example.com', text: 'hello' });
  assert.ok(!/^Bcc:/m.test(raw));
  assert.throws(() => mime.build({ from: 'a@example.com', to: 'not an address', subject: 's', text: 't' }), /invalid recipient/);
  const withFile = mime.build({ from: 'a@example.com', to: 'b@example.com', subject: 's', text: 't', attach: __filename });
  assert.match(withFile, /multipart\/mixed/); assert.match(withFile, /filename="email.test.js"/);
});

test('SMTP: the protocol runs in order and stops on a refused login', async () => {
  process.env.SMTP_USER = 'robin.sample@example.com'; process.env.SMTP_PASS = 'app-password-for-tests';
  const fake = (replies) => () => { const s = new EventEmitter(); s.write = line => { s.lines.push(line); const r = replies.shift(); if (r) setImmediate(() => s.emit('data', r)); }; s.lines = []; s.end = () => { }; s.destroy = () => { }; setImmediate(() => s.emit('data', '220 hello\r\n')); fake.last = s; return s; };
  const smtp = require('../src/email/smtp');
  await smtp.sendRaw('Subject: x\r\n\r\nbody', { to: ['b@example.com'], connectFn: fake(['250-hi\r\n250 ok\r\n', '334 VXNlcm5hbWU6\r\n', '334 UGFzc3dvcmQ6\r\n', '235 ok\r\n', '250 ok\r\n', '250 ok\r\n', '354 go\r\n', '250 queued\r\n', '221 bye\r\n']) });
  assert.deepStrictEqual(fake.last.lines.map(l => l.split(':')[0].split(' ')[0].trim()).slice(0, 2), ['EHLO', 'AUTH']);
  await assert.rejects(smtp.sendRaw('x', { to: ['b@example.com'], connectFn: fake(['250 ok\r\n', '334 a\r\n', '334 b\r\n', '535 bad\r\n']) }), /login refused/);
});

test('job-alert emails: job links by site', () => {
  const l = alerts.linksIn(['<a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trk=x">', 'https://www.naukri.com/job-listings-python-developer-acme-pune-2-to-4-years-011224000123?src=alert',
    'https://in.indeed.com/rc/clk?jk=0123456789abcdef&amp;from=ja']);
  assert.deepStrictEqual(l, { linkedin: ['4012345678'], naukri: ['https://www.naukri.com/job-listings-python-developer-acme-pune-2-to-4-years-011224000123'], indeed: ['0123456789abcdef'] });
});

test('alerts.collect reads each alert email once (fake Gmail)', async () => {
  const msg = { payload: { mimeType: 'text/html', body: { data: Buffer.from('https://www.linkedin.com/jobs/view/4099999999/').toString('base64url') } } };
  const g = { search: async () => [{ id: 'a1' }], get: async () => msg, bodies: require('../src/email/gmail-api').bodies };
  assert.deepStrictEqual((await alerts.collect(g)).linkedin, ['4099999999']);
  assert.strictEqual((await alerts.collect(g)).read, 0);
});
