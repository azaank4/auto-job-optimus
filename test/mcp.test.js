'use strict';
// The Playwright MCP backend against a fake MCP server over stdio (test/fake-mcp-server.js): the protocol, the extension token
// (taken from the environment, never shown), the Chrome profile checks, own tabs only, and the site adapters on scripted pages.
// No network, no browser, no real account.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), net = require('net'), crypto = require('crypto');
const { tempHome, Q } = require('./helpers'); const HOME = tempHome();
const config = require('../src/config'), paths = require('../src/paths');
const { McpSession, evalResult } = require('../src/browser/mcp-session');
const { parseTabs, redact } = require('../src/browser/mcp-client');
const chromeProfile = require('../src/browser/chrome-profile');
const { openSession } = require('../src/browser/session');

const FAKE = path.join(__dirname, 'fake-mcp-server.js');
const TOKEN = 'pmx-' + crypto.randomBytes(18).toString('hex');   // invented, unique per run
const freePort = () => new Promise(r => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
let PORT = 0, n = 0;

function settings(mcp = {}) {
  return config.merge(config.settings(), { browser: { backend: 'mcp', mcp: { profile: 'Profile 2', user_data_dir: '', command: process.execPath, args: [FAKE], check_port: PORT, ...mcp } } });
}
// a fresh fake browser: tabs at connect, scripted page replies, which Chrome profile it "is"
function fake({ tabs = [{ url: 'about:blank', title: '' }], current = 0, profile = 'A', pages = {}, ...rest } = {}) {
  const dir = path.join(HOME, 'fake'); fs.mkdirSync(dir, { recursive: true });
  const id = ++n, state = path.join(dir, `state-${id}.json`), logf = path.join(dir, `log-${id}.jsonl`);
  fs.writeFileSync(state, JSON.stringify({ tabs, current, profile, storageDir: dir, pages, ...rest }));
  process.env.FAKE_MCP_STATE = state; process.env.FAKE_MCP_LOG = logf;
  return { state: () => JSON.parse(fs.readFileSync(state, 'utf8')), log: () => fs.existsSync(logf) ? fs.readFileSync(logf, 'utf8').trim().split('\n').filter(Boolean).map(l => JSON.parse(l)) : [], logText: () => fs.existsSync(logf) ? fs.readFileSync(logf, 'utf8') : '' };
}
// everything this process writes to stdout/stderr while fn runs
async function captured(fn) {
  const o = process.stdout.write, e = process.stderr.write; let text = '';
  process.stdout.write = function (c, ...a) { text += String(c); return o.call(this, c, ...a); };
  process.stderr.write = function (c, ...a) { text += String(c); return e.call(this, c, ...a); };
  try { return { value: await fn(), text }; } catch (err) { return { error: err, text }; } finally { process.stdout.write = o; process.stderr.write = e; }
}

test.before(async () => { PORT = await freePort(); process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN = TOKEN; });

test('speaks MCP over stdio (initialize, initialized, roots, tools/list, tools/call); the token reaches the server only in its environment', async () => {
  const f = fake();
  const { value: S, text, error } = await captured(async () => { const S = await openSession(settings()); await S.close(); return S; });
  assert.ifError(error);
  assert.ok(S instanceof McpSession, 'browser.backend mcp opens the MCP session');
  const log = f.log();
  assert.deepStrictEqual(log[0].argv.slice(-5), ['--extension', '--profile-dir-name', 'Profile 2', '--session-name', 'auto-job-optimus']);
  assert.strictEqual(log[0].tokenSha, crypto.createHash('sha256').update(TOKEN).digest('hex'), 'the server got the token from its environment');
  const init = log.find(x => x.method === 'initialize');
  assert.ok(init.params.protocolVersion && init.params.clientInfo.name === 'auto-job-optimus');
  assert.ok(log.some(x => x.notification === 'notifications/initialized'));
  const roots = log.find(x => x.reply === 'roots-1');
  assert.deepStrictEqual(roots.result.roots.map(r => r.uri), [require('url').pathToFileURL(paths.state('mcp-files')).href], 'only the tool\'s upload folder is offered');
  assert.ok(log.some(x => x.method === 'tools/list'));
  assert.ok(log.some(x => x.tool === 'browser_evaluate' && x.fn === 'pageProfileMarker'), 'tools/call browser_evaluate ran');
  assert.ok(S.notes.some(x => /paired with the Chrome profile "Profile 2"/.test(x)));
  // the token is nowhere: not in what this process printed, the server's arguments, its log, the notes, the tool's files
  const files = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? files(path.join(d, e.name)) : [path.join(d, e.name)]);
  for (const [where, t] of [['output', text], ['server log', f.logText()], ['notes', S.notes.join('\n')], ...files(HOME).filter(p => !/localstorage-|state-\d+\.json$/.test(p)).map(p => [p, fs.readFileSync(p, 'utf8')])])
    assert.ok(!t.includes(TOKEN), 'the token appears in ' + where);
});

test('refuses to start without the token, and never starts the server', async () => {
  const f = fake();
  delete process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN;
  try { await assert.rejects(openSession(settings()), /PLAYWRIGHT_MCP_EXTENSION_TOKEN is not set/); }
  finally { process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN = TOKEN; }
  assert.deepStrictEqual(f.log(), []);
});

test('a server that prints the token: the error message shows *** instead', async () => {
  fake({ failInit: true });
  const { error, text } = await captured(() => openSession(settings()));
  assert.ok(error, 'open failed');
  assert.match(error.message, /\*\*\*/);
  assert.ok(!error.message.includes(TOKEN) && !text.includes(TOKEN));
  assert.strictEqual(redact('a ' + TOKEN + ' b', [TOKEN]), 'a *** b');
});

test('Chrome profile: the first run pairs it, the same profile runs, another profile is refused (and its tab closed)', async () => {
  fs.rmSync(paths.state('chrome-profile.json'), { force: true });
  fake({ profile: 'A' });
  let S = await openSession(settings()); assert.ok(S.notes.some(x => /paired/.test(x))); await S.close();
  fake({ profile: 'A' });
  S = await openSession(settings()); assert.ok(!S.notes.some(x => /paired/.test(x)), 'already paired: no new pairing'); await S.close();

  const other = fake({ profile: 'B', tabs: [{ url: 'https://mail.example.com/', title: 'Mail' }] });
  await assert.rejects(openSession(settings()), /NOT the profile "Profile 2"/);
  assert.deepStrictEqual(other.state().tabs.map(t => t.url), ['https://mail.example.com/'], 'only the user\'s tab is left');

  // the settings now name another profile, but the token still connects the paired one
  fake({ profile: 'A' });
  await assert.rejects(openSession(settings({ profile: 'Profile 3' })), /paired as "Profile 2", not "Profile 3"/);
});

test('Chrome profile settings: a path, a missing folder or a profile without the extension is refused', () => {
  assert.throws(() => chromeProfile.checkConfig({ profile: '' }), /no Chrome profile is set/);
  assert.throws(() => chromeProfile.checkConfig({ profile: 'Chrome/Profile 2' }), /FOLDER NAME only/);
  const udd = path.join(HOME, 'chrome-data'); fs.mkdirSync(path.join(udd, 'Profile 2'), { recursive: true });
  fs.writeFileSync(path.join(udd, 'Local State'), JSON.stringify({ profile: { info_cache: { 'Profile 2': { name: 'Job hunt' } } } }));
  assert.throws(() => chromeProfile.checkConfig({ profile: 'Profile 9', user_data_dir: udd }), /does not exist/);
  assert.throws(() => chromeProfile.checkConfig({ profile: 'Profile 2', user_data_dir: udd }), /Playwright Extension is not installed in the Chrome profile "Profile 2" \(Job hunt\)/);
  fs.mkdirSync(path.join(udd, 'Profile 2', 'Extensions', chromeProfile.EXTENSION_ID), { recursive: true });
  assert.deepStrictEqual(chromeProfile.checkConfig({ profile: 'Profile 2', user_data_dir: udd }), { profile: 'Profile 2', name: 'Job hunt' });
});

async function ownTabsOnly() {
  const user = [{ url: 'https://mail.example.com/inbox', title: 'Mail' }, { url: 'https://news.example.com/', title: 'News' }];
  const f = fake({ tabs: user, current: 1, pages: { pageClick: true }, popupOn: { fn: 'pageClick', url: 'https://apply.example.com/form' } });
  const S = await openSession(settings());
  const page = await S.tab(/(^|\.)jobs\.example\.com$/);
  assert.ok(page.index >= 2, 'a new tab, not one of yours');
  await S.goto(page, 'https://jobs.example.com/1', 0);
  assert.strictEqual(await S.eval(page, function pageClick(sel) { return sel; }, '#apply'), true);
  const pages = await S.pages();
  assert.ok(pages.some(p => p.url() === 'https://apply.example.com/form'), 'the pop-up of our tab is ours');
  await S.close();
  assert.deepStrictEqual(f.state().tabs.map(t => t.url), user.map(t => t.url), 'your tabs are all still open');
  const touched = f.log().filter(x => x.tool && (x.tab != null || x.index != null)).map(x => x.index != null ? x.index : x.tab);
  assert.ok(touched.length > 3 && touched.every(i => i >= 2), 'no step ran in, selected or closed one of your tabs: ' + touched.join(','));
}
test('works only in new tabs of its own (and their pop-ups) and closes only those', ownTabsOnly);
test('a navigation the site aborts (net::ERR_ABORTED): tried again, then accepted on the same site, refused elsewhere', async () => {
  const f = fake({ abortNav: { match: '/jobs/view/1/', times: 2, landUrl: 'https://jobs.example.com/jobs/view/1/?ref=x' } });
  const S = await openSession(settings());
  const page = await S.tab(/(^|\.)jobs\.example\.com$/);
  await S.goto(page, 'https://jobs.example.com/jobs/view/1/', 0);
  assert.strictEqual(f.log().filter(x => x.aborted).length, 2, 'tried twice');
  assert.ok(S.notes.some(n => /moved on by itself/.test(n)));
  const st = f.state(); st.abortNav = { match: '/jobs/view/2/', times: 2, landUrl: 'https://elsewhere.example.org/' }; fs.writeFileSync(process.env.FAKE_MCP_STATE, JSON.stringify(st));
  await assert.rejects(S.goto(page, 'https://jobs.example.com/jobs/view/2/', 0), /ERR_ABORTED/);
  await S.close();
});
// @playwright/mcp 0.0.88 (Dec 2026) prints the tab list under "### Result" and no longer after other steps: found by the real test on Windows
test('the same with the newer bridge format (tab list under "### Result")', async () => {
  process.env.FAKE_MCP_NEW_TABS = '1';
  try { await ownTabsOnly(); } finally { delete process.env.FAKE_MCP_NEW_TABS; }
});

test('a tab that no longer shows our page is left open', async () => {
  const f = fake();
  const S = await openSession(settings());
  const page = await S.tab(/example\.com/); await S.goto(page, 'https://jobs.example.com/1', 0);
  const st = f.state(); st.tabs[page.index].url = 'https://bank.example.org/'; fs.writeFileSync(process.env.FAKE_MCP_STATE, JSON.stringify(st));   // you used that tab meanwhile
  await S.close();
  assert.deepStrictEqual(f.state().tabs.map(t => t.url), ['https://bank.example.org/']);
  assert.ok(S.notes.some(x => /left tab/.test(x)));
});

const site = fields => require('../src/sites/form-adapter').fromConfig({ name: 'acme-careers', host: 'boards.example.com', url_pattern: 'boards\\.example\\.com/acme/jobs/\\d+$', wait_ms: 500,
  job: { title: 'h1.app-title', company: '.company-name', description: '#content' },
  apply: { button: '#apply_button', form: '#application_form', fields, submit: '#submit_app', success_text: 'Thank you for applying' } }, { source: 'test' });
const PAGES = {
  pageRead: { title: 'Backend Engineer', company: 'Acme', desc: 'Build Python services. 2+ years of experience.', applied: false, signedOut: false },
  pageClick: true, pageHas: true, pageText: true,
  fillStep: { filled: [{ q: 'Notice period *', a: '1 Month' }], unknown: [], asked: [], errors: [], next: 'submit', head: '', files: [] },
};

test('the YAML adapter runs through the MCP backend on scripted pages: dry run stops before Submit, live submits', async () => {
  const a = site({ '#first_name': 'firstName', '#email': 'email' }), A = config.toAnswers(Q()), prefs = Q().preferences;
  const ctx = (dry, i) => ({ A, prefs, dry, max: 1, urls: [`https://boards.example.com/acme/jobs/${i}`], deadline: Date.now() + 60e3 });

  let f = fake({ pages: PAGES });
  let S = await openSession(settings());
  const d = await a.pass(S, ctx(true, 1)); await S.close();
  assert.deepStrictEqual([d.dryRuns.length, d.submitted.length, d.needsYou.length], [1, 0, 0], JSON.stringify(d));
  assert.ok(d.dryRuns[0].filled.some(x => x.q === '#first_name' && x.a === 'Robin'));
  assert.ok(d.dryRuns[0].filled.some(x => x.q === 'Notice period *' && x.a === '1 Month'), 'the shared filler ran');
  const clicks = l => l.filter(x => x.fn === 'pageClick').map(x => x.arg);
  assert.deepStrictEqual(clicks(f.log()), ['#apply_button'], 'a dry run never presses Submit');
  assert.ok(f.log().some(x => x.tool === 'browser_navigate' && x.url === 'https://boards.example.com/acme/jobs/1'));

  f = fake({ pages: PAGES });
  S = await openSession(settings());
  const live = await a.pass(S, ctx(false, 2)); await S.close();
  assert.deepStrictEqual([live.submitted.length, live.needsYou.length], [1, 0], JSON.stringify(live));
  assert.deepStrictEqual(clicks(f.log()), ['#apply_button', '#submit_app']);
});

test('the shared step loop of the built-in sites (LinkedIn, Indeed) runs on MCP: an uncovered question stops the job', async () => {
  const { runSteps } = require('../src/sites/common'), A = config.toAnswers(Q());
  fake({ pages: { fillStep: { seq: [
    { filled: [{ q: 'First name', a: 'Robin' }], unknown: [], asked: [], errors: [], next: 'next', head: 'Contact', files: [] },
    { filled: [], unknown: [], asked: [], errors: [], next: 'review', head: 'Questions', files: [] },
    { filled: [], unknown: ['Describe a backend project you built *'], asked: [{ q: 'Describe a backend project you built *', kind: 'text' }], errors: [], next: 'submit', head: 'Questions', files: [] }] }, clickStep: true } });
  const S = await openSession(settings());
  try {
    const page = await S.tab(/example\.com/); await S.goto(page, 'https://jobs.example.com/apply', 0);
    const r = await runSteps(S, page, { A, dry: true, root: '[role="dialog"]' });
    assert.strictEqual(r.status, 'questions', JSON.stringify(r));
    assert.deepStrictEqual(r.asked.map(x => x.q), ['Describe a backend project you built *']);
    assert.ok(r.filled.some(x => x.a === 'Robin'));
  } finally { await S.close(); }
});

test('LinkedIn search: a result list that arrives late is read again (real test on Windows, 25 Dec 2026: "0 jobs")', { timeout: 60000 }, async () => {
  const li = require('../src/sites/linkedin'), A = config.toAnswers(Q());
  const f = fake({ pages: { pageJobIds: { seq: [{ ids: [], signedOut: false, none: false }, { ids: ['4505223795'], signedOut: false, none: false }] },
    pageReadJob: { title: 'AI Engineer', company: 'Acme', applied: true } } });
  const S = await openSession(settings());
  try {
    const r = await li.pass(S, { A, dry: true, max: 1, deadline: Date.now() + 50000, prefs: { search_keywords: ['ai engineer'], search_location: 'India' } });
    assert.ok(r.notes.includes('search "ai engineer": 1 jobs'), JSON.stringify(r.notes));
    assert.strictEqual(f.log().filter(x => x.fn === 'pageJobIds').length, 2, 'read twice');
    assert.strictEqual(r.skipped['applied before'], 1, 'the job found was looked at');
  } finally { await S.close(); }
});

test('your own JS adapter: page.fill, page.click and page.setInputFiles work on the MCP backend', async () => {
  const f = fake({ pages: {} });
  const resume = path.join(HOME, 'Robin-Sample-resume.txt'); fs.writeFileSync(resume, 'Robin Sample resume');
  const { define } = require('../src/sites/adapter');
  const a = define({ name: 'acme-js', host: 'jobs.example.com', applies: true,
    async apply(S, page, job, ctx) {
      await S.goto(page, job.url, 0);
      await page.click('#apply');
      await page.fill('#first_name', ctx.A.firstName);
      await page.setInputFiles('#resume', ctx.resumeFile);
      return ctx.dry ? { status: 'dry', filled: [{ q: 'first name', a: ctx.A.firstName }] } : { status: 'stopped', why: 'test' };
    } }, { source: 'test' });
  const S = await openSession(settings());
  const r = await a.pass(S, { A: config.toAnswers(Q()), prefs: {}, dry: true, test: true, max: 1, urls: ['https://jobs.example.com/9'], deadline: Date.now() + 60e3, resumeFile: resume });
  await S.close();
  assert.strictEqual(r.dryRuns.length, 1, JSON.stringify(r));
  const log = f.log();
  assert.ok(log.some(x => x.tool === 'browser_click' && x.args.target === '#apply'));
  assert.ok(log.some(x => x.tool === 'browser_type' && x.args.target === '#first_name' && x.args.text === 'Robin'));
  const up = log.find(x => x.tool === 'browser_file_upload');
  assert.deepStrictEqual(up.args.paths, [path.join(paths.state('mcp-files'), 'Robin-Sample-resume.txt')], 'only a copy in the tool\'s upload folder is handed over');
  assert.strictEqual(fs.readFileSync(up.args.paths[0], 'utf8'), 'Robin Sample resume');
});

test('reply parsing: the real tab list format and every result format', () => {
  assert.deepStrictEqual(parseTabs('### Result\n- 0: [](about:blank)\n- 1: (current) [Jobs](https://jobs.example.com/)', { fromResult: true }),
    [{ index: 0, current: false, title: '', url: 'about:blank' }, { index: 1, current: true, title: 'Jobs', url: 'https://jobs.example.com/' }]);
  assert.deepStrictEqual(parseTabs('### Result\n- 0: (current) [x](https://a.example.com/)'), [], 'a page step whose result looks like a list is not a tab list');
  assert.deepStrictEqual(parseTabs('### Open tabs\n- 0: [Inbox (3)](https://mail.example.com/)\n- 1: (current) [Jobs [new]](https://jobs.example.com/a?b=1) [crashed]\n### Page'),
    [{ index: 0, current: false, title: 'Inbox (3)', url: 'https://mail.example.com/' }, { index: 1, current: true, title: 'Jobs [new]', url: 'https://jobs.example.com/a?b=1' }]);
  const b = Buffer.from(JSON.stringify({ r: { ok: 'é' }, href: 'https://x.example.com/' })).toString('base64');
  for (const shown of [JSON.stringify('AJ:' + b), 'AJ:' + b, `'AJ:${b}'`, '```json\n"AJ:' + b + '"\n```'])
    assert.deepStrictEqual(evalResult('### Result\n' + shown + '\n### Ran Playwright code\n```js\nx\n```'), { r: { ok: 'é' }, href: 'https://x.example.com/' });
  assert.throws(() => evalResult('### Error\nboom'), /no result/);
});
