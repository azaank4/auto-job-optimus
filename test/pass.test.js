'use strict';
// A whole pass with a fake site and no browser: caps, the needs-you list, stored questions, notification text, resume follow-ups,
// open answers from the resume (fake LLM), outreach to a recruiter from the post (approve mode), and the lock.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), YAML = require('yaml');
const { tempHome, Q, RESUME } = require('./helpers'); const HOME = tempHome();
const paths = require('../src/paths'), sites = require('../src/sites'), store = require('../src/store');

const resume = path.join(HOME, 'resume.txt'); fs.writeFileSync(resume, RESUME);
const q = Q(); q.resume.current_path = resume;
fs.writeFileSync(paths.questionnaire(), YAML.stringify(q));
fs.writeFileSync(paths.settings(), YAML.stringify({ sites: { linkedin: { enabled: false }, fake: { enabled: true, daily_cap: 2 } }, daily_total_cap: 10,
  notify: { desktop: false, daily_summary_at: '' }, email: { method: 'smtp' }, llm: { open_answers: true } }));
process.env.LLM_BASE_URL = 'http://127.0.0.1:9/v1';   // configured, but the fake fetch below answers

let calls = 0;
sites.SITES.fake = { name: 'fake', host: /fake/, applies: true, loginUrl: 'about:blank', async pass(S, ctx) {
  calls++;
  const covered = ctx.A.__learned && Object.keys(ctx.A.__learned).length;
  return { site: 'fake', submitted: covered ? [{ title: 'Backend Engineer', company: 'Acme', url: 'https://jobs.example.com/2' }] : [], dryRuns: [{ title: 'Python Developer', company: 'Acme', url: 'https://jobs.example.com/1', filled: [{ q: 'First name', a: ctx.A.firstName }] }],
    needsYou: [{ title: 'Backend Engineer', company: 'Acme', url: 'https://jobs.example.com/2', why: 'questions not covered by your answers', asked: [{ q: 'Describe a backend project you built', kind: 'text' }, { q: 'Do you hold a valid driving licence?', kind: 'yesno' }] }],
    notes: [], skipped: {}, tried: 2, recruiters: [{ email: 'hiring@acme.example.com', title: 'Python Developer', company: 'Acme', url: 'https://jobs.example.com/1', site: 'fake' }] };
} };

test('a dry pass records everything and asks the user the exact questions', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ choices: [{ message: { content: 'I built a billing service in Python and FastAPI that processes 40000 invoices a day.' } }] }) });
  const sent = [];
  require('../src/notify').send = async (s, title, body) => { sent.push({ title, body }); return ['test']; };
  try {
    const pass = require('../src/pass');
    const r = await pass.run({ now: true, session: { close() { } } });
    assert.strictEqual(r.mode, 'dry-run');
    assert.deepStrictEqual(r.sites.map(s => [s.site, s.dryRuns, s.needsYou]), [['fake', 1, 1]]);
    // needs-you list and questions
    assert.strictEqual(require('../src/needs-you').list().length, 1);
    const pending = require('../src/answers/questions').pending().filter(e => e.source === 'form');
    assert.deepStrictEqual(pending.map(e => e.q), ['Do you hold a valid driving licence?'], 'the open question was answered from the resume facts');
    const learned = require('../src/answers/questions').learned();
    assert.match(Object.values(learned)[0], /billing service/);
    // notification names the exact questions
    const n = sent.find(x => /need you/.test(x.title));
    assert.match(n.body, /couldn't be processed because it needs more answers/); assert.match(n.body, /driving licence/);
    // resume follow-ups were generated on first sight of the resume
    assert.ok(require('../src/answers/questions').pending().some(e => e.source === 'resume' && /Kubernetes/.test(e.q)));
    // outreach queued for approval (recruiter from the post), not sent
    const ob = require('../src/email/outbox').all();
    assert.strictEqual(ob.length, 1); assert.strictEqual(ob[0].status, 'pending'); assert.strictEqual(ob[0].attach, resume);
    // dry-run cap counted apart
    assert.strictEqual(require('../src/caps').used('fake', { dry: true }), 1);
    assert.strictEqual(require('../src/caps').used('fake', { dry: false }), 0);
    // second pass: the job is submitted after the answers covered it -> off the needs-you list
    await pass.run({ now: true, session: { close() { } } });
    assert.ok(store.events({ days: 1 }).some(e => e.kind === 'SUBMITTED'));
  } finally { globalThis.fetch = realFetch; }
});

test('a pass is skipped while another holds the lock, and outside active hours', async () => {
  const L = require('../src/lock').acquire();
  const r = await require('../src/pass').run({ now: true, session: { close() { } } });
  assert.match(r.notes.join(), /another pass is running/); L.release();
  assert.strictEqual(require('../src/pass').inHours('09:00-17:00', new Date(2026, 0, 1, 8, 0)), false);
  assert.strictEqual(require('../src/pass').inHours('22:00-06:00', new Date(2026, 0, 1, 23, 0)), true);
});
