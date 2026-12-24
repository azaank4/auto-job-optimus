'use strict';
// Your own site adapters, with no browser and no network: loaded from <AUTOAPPLY_HOME>/sites and settings.sites.extra, broken files
// reported and skipped without stopping the others, the `sites new` templates load, and whole passes with a user adapter: dry-run
// default, the daily caps (dry and live), the needs-you list and the questions list.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), YAML = require('yaml');
const { tempHome, Q } = require('./helpers'); const HOME = tempHome();
const paths = require('../src/paths'), sites = require('../src/sites'), caps = require('../src/caps'), config = require('../src/config');

const DIR = path.join(HOME, 'sites'), EXTRA = path.join(HOME, 'elsewhere');
fs.mkdirSync(DIR, { recursive: true }); fs.mkdirSync(EXTRA, { recursive: true });

// a user adapter in the simple form (search + apply); it records its calls on globalThis.__acme
globalThis.__acme = { searches: 0, applied: [] };
fs.writeFileSync(path.join(DIR, 'acme.js'), `'use strict';
module.exports = {
  name: 'acme', host: 'jobs.example.com', loginUrl: 'https://jobs.example.com/login',
  async search(S, page, ctx) { globalThis.__acme.searches++; return [1, 2, 3, 4, 5].map(i => ({ url: 'https://jobs.example.com/acme/' + i, title: 'Backend Engineer', company: 'Acme' })); },
  async apply(S, page, job, ctx) {
    globalThis.__acme.applied.push({ url: job.url, dry: ctx.dry });
    if (job.url.endsWith('/1')) return { status: 'questions', why: 'not covered', asked: [{ q: 'Do you hold a valid driving licence?', kind: 'yesno' }] };
    return ctx.dry ? { status: 'dry', filled: [{ q: 'First name', a: ctx.A.firstName }] } : { status: 'submitted' };
  },
};
`);
// broken files: a syntax error, a wrong shape, a YAML adapter without a Submit selector, a built-in name, the reserved name
fs.writeFileSync(path.join(DIR, 'broken.js'), 'module.exports = { name: "broken", \n');
fs.writeFileSync(path.join(DIR, 'bad-shape.js'), 'module.exports = { name: "Bad Name", host: "x.example.com", apply() {} };\n');
fs.writeFileSync(path.join(DIR, 'no-submit.yaml'), 'name: no-submit\nhost: x.example.com\napply: { form: form }\n');
fs.writeFileSync(path.join(DIR, 'linkedin.js'), 'module.exports = { name: "linkedin", host: "x.example.com", apply() {} };\n');
fs.writeFileSync(path.join(DIR, 'extra.js'), 'module.exports = { name: "extra", host: "x.example.com", apply() {} };\n');
// a YAML adapter kept elsewhere, listed in settings.sites.extra
fs.writeFileSync(path.join(EXTRA, 'lever-demo.yaml'), YAML.stringify({ name: 'lever-demo', host: 'jobs.example.org', url_pattern: 'jobs\\.example\\.org/demo/[a-f0-9-]+$',
  apply: { form: '#application-form', fields: { '[name=name]': 'name', '[name=email]': 'email' }, submit: '#btn-submit', success_text: 'Application submitted' } }));

fs.writeFileSync(paths.questionnaire(), YAML.stringify(Q()));
const writeSettings = (mode) => fs.writeFileSync(paths.settings(), YAML.stringify({ mode, daily_total_cap: 10, per_pass_max: 3,
  sites: { linkedin: { enabled: false }, acme: { enabled: true, daily_cap: 2 }, extra: [EXTRA] }, notify: { desktop: false, daily_summary_at: '' } }));
writeSettings('dry-run');
require('../src/notify').send = async () => [];
const SESSION = { close() { }, async tab() { return {}; } };   // the adapter above never touches the page

test('user adapters load from the sites folder and settings.sites.extra; broken ones are reported and skipped', () => {
  const { sites: all, problems } = sites.load({ force: true, settings: config.settings() });
  assert.ok(all.linkedin && all.naukri, 'built-ins are still there');
  assert.strictEqual(all.acme.source, path.join(DIR, 'acme.js'));
  assert.strictEqual(all.acme.applies, true);
  assert.strictEqual(typeof all.acme.pass, 'function', 'the shared pass loop is added');
  assert.strictEqual(all.acme.matches('https://jobs.example.com/acme/1'), true);
  assert.strictEqual(all.acme.matches('https://elsewhere.example.net/acme/1'), false);
  assert.strictEqual(all['lever-demo'].source, path.join(EXTRA, 'lever-demo.yaml'));
  assert.strictEqual(all['lever-demo'].matches('https://jobs.example.org/demo/ab12-cd34'), true);
  assert.strictEqual(all['lever-demo'].matches('https://jobs.example.org/other/ab12'), false);
  assert.strictEqual(sites.get('linkedin').source, 'built-in', 'a user file cannot replace a built-in');
  const bad = Object.fromEntries(problems.map(p => [path.basename(p.file), p.error]));
  assert.deepStrictEqual(Object.keys(bad).sort(), ['bad-shape.js', 'broken.js', 'extra.js', 'linkedin.js', 'no-submit.yaml']);
  assert.match(bad['bad-shape.js'], /lower case/);
  assert.match(bad['no-submit.yaml'], /apply\.submit/);
  assert.match(bad['linkedin.js'], /built-in/);
  assert.match(bad['extra.js'], /reserved/);
  assert.strictEqual(sites.get('broken'), null);
});

test('the templates of `autoapply sites new` load as they are', () => {
  for (const [tpl, ext] of [['site-adapter.js', '.js'], ['site-form.yaml', '.yaml']]) {
    const f = path.join(HOME, 'tpl-check-' + ext.slice(1) + ext);
    fs.writeFileSync(f, fs.readFileSync(path.join(paths.REPO, 'templates', tpl), 'utf8').replace(/__NAME__/g, 'my-site'));
    const a = sites.loadFile(f);
    assert.strictEqual(a.name, 'my-site'); assert.strictEqual(a.applies, true); assert.strictEqual(typeof a.pass, 'function');
  }
});

test('a user adapter gets the dry-run default, the daily caps, the needs-you list and the questions list', async () => {
  const pass = require('../src/pass'), needs = require('../src/needs-you'), questions = require('../src/answers/questions');
  // pass 1, dry run (the default): cap 2 -> two dry runs, the job with an unknown question goes on the needs-you list
  let r = await pass.run({ now: true, session: SESSION });
  assert.strictEqual(r.mode, 'dry-run');
  assert.deepStrictEqual(r.sites.map(s => [s.site, s.dryRuns, s.needsYou]), [['acme', 2, 1]]);
  assert.ok(globalThis.__acme.applied.every(a => a.dry === true), 'apply() was told it is a dry run');
  assert.ok(r.notes.some(n => /broken\.js: .*\(skipped\)/.test(n)), 'the broken file is in the pass notes');
  assert.strictEqual(caps.used('acme', { dry: true }), 2);
  assert.strictEqual(caps.used('acme', { dry: false }), 0);
  assert.deepStrictEqual(needs.list().map(j => [j.site, j.url]), [['acme', 'https://jobs.example.com/acme/1']]);
  assert.ok(questions.pending().some(e => /driving licence/.test(e.q)));
  // pass 2: the dry-run cap is used up, the adapter is not called
  const searches = globalThis.__acme.searches;
  r = await pass.run({ now: true, session: SESSION });
  assert.ok(r.notes.includes('acme: daily cap reached'));
  assert.strictEqual(globalThis.__acme.searches, searches);
  // live mode: its own cap of 2 submits, then the cap stops it
  writeSettings('live'); globalThis.__acme.applied = [];
  r = await pass.run({ now: true, session: SESSION });
  assert.deepStrictEqual(r.sites.map(s => [s.site, s.submitted, s.dryRuns]), [['acme', 2, 0]]);
  assert.ok(globalThis.__acme.applied.every(a => a.dry === false));
  assert.strictEqual(caps.used('acme', { dry: false }), 2);
  r = await pass.run({ now: true, session: SESSION });
  assert.ok(r.notes.includes('acme: daily cap reached'));
  // a user adapter that is not enabled never runs (lever-demo is loaded but not in settings.sites)
  assert.ok(!r.sites.some(s => s.site === 'lever-demo'));
});
