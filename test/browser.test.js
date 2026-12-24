'use strict';
// The real form filler and step loop in a real (headless) browser, on a local fake application form (no network, no job site).
// Skipped when no Playwright browser is installed.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path');
const { tempHome, Q } = require('./helpers'); const HOME = tempHome();
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('/opt/ms-playwright')) process.env.PLAYWRIGHT_BROWSERS_PATH = '/opt/ms-playwright';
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

test('the browser refuses to start on a profile that is not the agent\'s', { skip }, async () => {
  const settings = config.merge(config.settings(), { browser: { profile_dir: path.join(HOME, 'not-ours') } });
  await assert.rejects(new Session(settings).open({ headless: true }), /not the one set up/);
});
