'use strict';
// The real form filler and step loop in a real (headless) browser, on a local fake application form (no network, no job site).
// Skipped when no Playwright browser is installed.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path');
const { tempHome, Q } = require('./helpers'); const HOME = tempHome();
const config = require('../src/config'), profile = require('../src/browser/profile');
const { Session } = require('../src/browser/session'), { runSteps } = require('../src/sites/common');

let exe = ''; try { exe = require('playwright').chromium.executablePath(); } catch { }
const skip = !exe || !fs.existsSync(exe) ? 'no Playwright browser installed' : false;

const FORM = `<!doctype html><html><body><h1>Backend Engineer</h1>
<div role="dialog" id="dlg"><h3>Apply to Acme</h3>
 <div id="s1"><label for="fn">First name *</label><input id="fn" required>
  <label for="ph">Mobile phone number *</label><input id="ph" type="tel" required>
  <label for="np">Notice period *</label><select id="np" required><option value="">Select an option</option><option value="a">Immediate</option><option value="b">1 Month</option><option value="c">3 Months</option></select>
  <fieldset><legend>Are you willing to relocate to Pune?</legend><input type="radio" name="rel" id="ry" value="y"><label for="ry">Yes</label><input type="radio" name="rel" id="rn" value="n"><label for="rn">No</label></fieldset>
  <button id="next" aria-label="Continue to next step">Next</button></div>
 <div id="s2" hidden><label for="d">Describe a backend project you built *</label><textarea id="d" required></textarea>
  <input type="checkbox" id="pp" required><label for="pp">I agree to the privacy policy</label>
  <button id="sub">Submit application</button></div>
</div>
<script>
 document.getElementById('next').onclick = () => { if (!fn.value || !ph.value || !np.value) return; s1.hidden = true; s2.hidden = false; };
 document.getElementById('sub').onclick = () => { if (!d.value || !pp.checked) return; window.__sent = { fn: fn.value, ph: ph.value, np: np.value, rel: ry.checked, d: d.value };
   dlg.remove(); document.body.insertAdjacentHTML('beforeend', '<p>Your application was sent to Acme</p>'); };
</script></body></html>`;

test('fills a multi-step form from the answers: dry run, unknown question, live submit', { skip, timeout: 120000 }, async () => {
  const file = path.join(HOME, 'form.html'); fs.writeFileSync(file, FORM);
  const settings = config.merge(config.settings(), { browser: { headless: true } });
  profile.create(settings.browser.profile_dir);
  const S = await new Session(settings).open({ headless: true });
  try {
    const page = await S.tab(/^$/), url = 'file://' + file, A = config.toAnswers(Q());
    const opt = extra => ({ A, root: '[role="dialog"]', confirm: p => p.evaluate(() => /application was sent/i.test(document.body.innerText)), ...extra });

    await page.goto(url);
    const q = await runSteps(S, page, opt({ dry: false }));
    assert.strictEqual(q.status, 'questions');
    assert.deepStrictEqual(q.asked.map(x => x.q), ['Describe a backend project you built *']);
    assert.ok(q.filled.some(f => f.q.startsWith('First name') && f.a === 'Robin'));

    const learned = { ...A, __learned: { [config.qkey('Describe a backend project you built *')]: 'I built a billing service in Python.' } };
    await page.goto(url);
    const d = await runSteps(S, page, opt({ A: learned, dry: true }));
    assert.strictEqual(d.status, 'dry');
    assert.strictEqual(await page.evaluate(() => window.__sent || null), null, 'a dry run never submits');

    await page.goto(url);
    const live = await runSteps(S, page, opt({ A: learned, dry: false }));
    assert.strictEqual(live.status, 'submitted');
    assert.deepStrictEqual(await page.evaluate(() => window.__sent), { fn: 'Robin', ph: '9000000001', np: 'b', rel: true, d: 'I built a billing service in Python.' });
  } finally { await S.close(); }
});

// a Greenhouse-style career page: the form opens with an Apply button; the notice period is left to the shared form filler
const CAREERS = `<!doctype html><html><head><title>Careers at Acme</title></head><body>
<h1 class="app-title">Backend Engineer</h1><div class="company-name">Acme</div><div id="content">Build Python services. 2+ years of experience.</div>
<a id="apply_button" href="#app" onclick="document.getElementById('application_form').hidden = false">Apply for this job</a>
<form id="application_form" hidden>
 <label for="first_name">First Name *</label><input id="first_name" required>
 <label for="last_name">Last Name *</label><input id="last_name" required>
 <label for="email">Email *</label><input id="email" type="email" required>
 <label for="notice">Notice period *</label><select id="notice" required><option value="">Select</option><option value="0">Immediate</option><option value="30">1 Month</option><option value="90">3 Months</option></select>
 <button id="submit_app" type="submit">Submit Application</button>
</form>
<script>
 application_form.onsubmit = e => { e.preventDefault(); window.__sent = { fn: first_name.value, ln: last_name.value, em: email.value, np: notice.value };
   application_form.remove(); document.body.insertAdjacentHTML('beforeend', '<p>Thank you for applying to Acme.</p>'); };
</script></body></html>`;

test('the YAML adapter on a local career page: dry run stops before Submit, live submits, a missing answer stops', { skip, timeout: 120000 }, async () => {
  const file = path.join(HOME, 'careers.html'); fs.writeFileSync(file, CAREERS);
  const { fromConfig } = require('../src/sites/form-adapter');
  const cfg = fields => ({ name: 'acme-careers', host: 'boards.example.com', url_pattern: 'careers\\.html$', wait_ms: 500,
    job: { title: 'h1.app-title', company: '.company-name', description: '#content' },
    apply: { button: '#apply_button', form: '#application_form', fields, submit: '#submit_app', success_text: 'Thank you for applying' } });
  const site = fromConfig(cfg({ '#first_name': 'firstName', '#last_name': 'lastName', '#email': 'email' }), { source: 'test' });
  const settings = config.merge(config.settings(), { browser: { headless: true } });
  profile.create(settings.browser.profile_dir);
  const S = await new Session(settings).open({ headless: true });
  const sent = async () => { for (const p of S.ctx.pages()) { const v = await p.evaluate(() => window.__sent || null).catch(() => null); if (v) return v; } return null; };
  try {
    const url = 'file://' + file, A = config.toAnswers(Q()), prefs = Q().preferences;
    const ctx = dry => ({ A, prefs, dry, max: 1, urls: [url], deadline: Date.now() + 60e3 });

    const d = await site.pass(S, ctx(true));
    assert.deepStrictEqual([d.dryRuns.length, d.submitted.length, d.needsYou.length], [1, 0, 0], JSON.stringify(d.needsYou));
    assert.strictEqual(d.dryRuns[0].title, 'Backend Engineer');
    assert.ok(d.dryRuns[0].filled.some(f => f.q === '#first_name' && f.a === 'Robin'));
    assert.ok(d.dryRuns[0].filled.some(f => /notice period/i.test(f.q) && f.a === '1 Month'), 'the shared filler answered the rest');
    assert.strictEqual(await sent(), null, 'a dry run never submits');

    const live = await site.pass(S, ctx(false));
    assert.deepStrictEqual([live.submitted.length, live.needsYou.length], [1, 0], JSON.stringify(live.needsYou));
    assert.deepStrictEqual(await sent(), { fn: 'Robin', ln: 'Sample', em: 'robin.sample@example.com', np: '30' });

    // a field mapped to an answer the questionnaire does not have (portfolio): stopped, on the needs-you list, nothing guessed
    const gap = fromConfig(cfg({ '#first_name': 'portfolio' }), { source: 'test' });
    const g = await gap.pass(S, { ...ctx(true), test: true });
    assert.strictEqual(g.dryRuns.length, 0);
    assert.match(g.needsYou[0].why, /no value for "portfolio"/);
  } finally { await S.close(); }
});

test('the browser refuses to start on a profile that is not the agent\'s', { skip }, async () => {
  const settings = config.merge(config.settings(), { browser: { profile_dir: path.join(HOME, 'not-ours') } });
  await assert.rejects(new Session(settings).open({ headless: true }), /not the one set up/);
});

// LinkedIn draws its Easy Apply form in several ways (real test on Windows, 25 Dec 2026: "the Easy Apply form did not open")
test('LinkedIn: the form is seen in a shadow root and as a plain form on the /apply/ page, not on a job page without one', { skip, timeout: 60000 }, async () => {
  const { chromium } = require('playwright'), li = require('../src/sites/linkedin');
  const b = await chromium.launch({ headless: true, args: process.platform === 'linux' ? ['--no-sandbox'] : [] });
  try {
    const page = await b.newPage();
    const pages = {
      'https://www.linkedin.com/jobs/view/1/': '<h1>AI Engineer</h1><button>Easy Apply</button><button>Save</button>',
      'https://www.linkedin.com/jobs/view/2/': '<div id="host"></div><script>const r = host.attachShadow({ mode: "open" }); r.innerHTML = \'<div role="dialog"><h3>Apply to Acme</h3><input><button>Next</button></div>\';</script>',
      'https://www.linkedin.com/jobs/view/4/': '<header><button>Skip to search</button><nav><button>Home</button><button>Messaging</button></nav></header><h1>AI Engineer</h1><p>No longer accepting applications</p><button>Save</button>',
      'https://www.linkedin.com/jobs/view/3/apply/?openSDUIApplyFlow=true': '<main><h2>Contact info</h2><label>Phone<input></label><button aria-label="Continue to next step">Next</button></main>',
    };
    await page.route('https://www.linkedin.com/**', r => r.fulfill({ contentType: 'text/html', body: '<!doctype html><html><body>' + (pages[r.request().url()] || '') + '</body></html>' }));
    const seen = async url => { await page.goto(url); return page.evaluate(li.pageDialogOpen); };
    assert.strictEqual(await seen('https://www.linkedin.com/jobs/view/1/'), false, 'a job page is not a form');
    assert.match(await page.evaluate(li.pageApplyDiag), /buttons: Easy Apply \/ Save/);
    await page.goto('https://www.linkedin.com/jobs/view/4/');
    assert.match(await page.evaluate(li.pageApplyDiag), /page says: No longer accepting applications; buttons: Save$/, 'a closed job: its state, and no navigation buttons');
    assert.strictEqual(await seen('https://www.linkedin.com/jobs/view/2/'), true, 'a dialog in a shadow root');
    assert.strictEqual(await seen('https://www.linkedin.com/jobs/view/3/apply/?openSDUIApplyFlow=true'), true, 'a plain form on the apply page');
  } finally { await b.close(); }
});

// LinkedIn's newer form: Yes/No radios whose labels are not tied to the inputs (real test on Windows, 25 Dec 2026: "This is a
// contractual position ... Do you still would like to apply?* Yes No" went unanswered although the answers say contract work is fine)
test('a Yes/No question whose labels are not tied to the radios is answered from the answers', { skip, timeout: 60000 }, async () => {
  const { chromium } = require('playwright'), { fillStep } = require('../src/browser/forms');
  const b = await chromium.launch({ headless: true, args: process.platform === 'linux' ? ['--no-sandbox'] : [] });
  try {
    const page = await b.newPage();
    await page.setContent(`<div role="dialog"><h3>Additional questions</h3>
      <fieldset><legend>This is a contractual position for one year and may be extended. Do you still would like to apply for this role? *</legend>
        <div><input type="radio" name="c" value="urn:opt:1"><span>Yes</span></div><div><input type="radio" name="c" value="urn:opt:2"><span>No</span></div></fieldset>
      <fieldset><legend>Have you worked on production stage AI projects? *</legend>
        <div><input type="radio" name="p" value="urn:opt:3"><span>Yes</span></div><div><input type="radio" name="p" value="urn:opt:4"><span>No</span></div></fieldset>
      <fieldset><legend>Are you willing to work in shifts? *</legend>
        <label for="s1"><span style="position:absolute;clip:rect(0 0 0 0)">Are you willing to work in shifts?</span> Yes</label><input type="radio" name="s" id="s1" value="on">
        <label for="s2"><span style="position:absolute;clip:rect(0 0 0 0)">Are you willing to work in shifts?</span> No</label><input type="radio" name="s" id="s2" value="on"></fieldset>
      <fieldset><legend>Are you open to working on a contract basis? *</legend>
        <div><div><label for="m1">Are you open to working on a contract basis?</label><input type="radio" name="m" id="m1" value="on"></div><span>No</span></div>
        <div><div><label for="m2">Are you open to working on a contract basis?</label><input type="radio" name="m" id="m2" value="on"></div><span>Yes</span></div></fieldset>
      <button>Review</button></div>`);
    const q = Q(); q.policies = { ...(q.policies || {}), contract_ok: true, shifts_ok: false }; const A = config.toAnswers(q);
    const r = await page.evaluate(fillStep, { A, root: '[role="dialog"]' });
    assert.strictEqual(await page.evaluate(() => document.querySelector('input[name="c"]:checked').value), 'urn:opt:1', JSON.stringify(r));
    assert.strictEqual(await page.evaluate(() => document.querySelector('input[name="s"]:checked').id), 's2', 'LinkedIn\'s labels: the whole question, then the option');
    assert.strictEqual(await page.evaluate(() => document.querySelector('input[name="m"]:checked').id), 'm2', 'LinkedIn: both radios labelled with the question, the words apart, in order');
    assert.strictEqual(r.unknown.length, 1, 'the question about his own work is still asked, never guessed: ' + JSON.stringify(r.unknown));
    assert.match(r.unknown[0], /production stage AI projects/);
  } finally { await b.close(); }
});
