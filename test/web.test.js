'use strict';
// The setup page (src/web/server.js), the background switch (src/background.js) and the Start launchers. No network: the page
// server runs on 127.0.0.1 in a throwaway AUTOAPPLY_HOME, the doctor and every OS command are replaced by stubs.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { tempHome } = require('./helpers'); const HOME = tempHome();
const YAML = require('yaml'), paths = require('../src/paths'), env = require('../src/env'), config = require('../src/config');
const web = require('../src/web/server'), background = require('../src/background');

const SECRETS = { llm: 'fake-LLMKEY-0123456789abcdef', token: 'tok-EXTENSION-abcdef0123456789', smtp: 'abcdwxyzabcdwxyz' };
const seen = [];   // every response body, checked for secrets at the end
const calls = [];  // OS commands the background switch ran (stubbed)
let W, doctorImpl = async () => ({ code: 0, stdout: 'OK   Node.js 22 (20+ needed)\nFIX  LLM: LLM_BASE_URL not set in .env (open answers and LLM follow-ups are off)\nFIX  questionnaire is missing: personal.phone\n', stderr: '' });

function req(method, p, { body, key = W.key, host = `127.0.0.1:${W.port}`, type = 'application/json', viaHeader = true } = {}) {
  return new Promise((res, rej) => {
    const headers = { Host: host }, data = body === undefined ? null : (typeof body === 'string' ? body : JSON.stringify(body));
    if (key && viaHeader) headers['X-Key'] = key;
    if (data != null) { headers['Content-Type'] = type; headers['Content-Length'] = Buffer.byteLength(data); }
    const r = http.request({ host: '127.0.0.1', port: W.port, method, path: p, headers }, x => {
      const c = []; x.on('data', d => c.push(d)); x.on('end', () => { const text = Buffer.concat(c).toString('utf8'); seen.push(text); let json = null; try { json = JSON.parse(text); } catch { } res({ status: x.statusCode, text, json, headers: x.headers }); });
    });
    r.on('error', rej); if (data != null) r.write(data); r.end();
  });
}
const save = (step, b) => req('POST', '/api/save', { body: { step, ...b } });
const S = () => YAML.parse(fs.readFileSync(paths.settings(), 'utf8'));
const Qn = () => YAML.parse(fs.readFileSync(paths.questionnaire(), 'utf8'));
const ENV = () => env.parse(fs.readFileSync(paths.env(), 'utf8'));
const noStack = r => assert.ok(!/\n\s+at\s/.test(r.text) && !/Error:/.test(r.text), 'no stack trace in: ' + r.text);

// a fake Windows: the scheduled task exists after the install script ran, until it is unregistered
let winTask = false;
async function fakeExec(cmd, args) {
  calls.push([cmd, ...args]);
  if (cmd === 'schtasks') { if (!winTask) throw Object.assign(Error('task not found'), { stderr: 'ERROR: The system cannot find the file specified.' }); return ''; }
  if (args.includes('-File')) winTask = true;
  if (args.join(' ').includes('Unregister-ScheduledTask')) winTask = false;
  return '';
}
test.before(async () => { W = await web.start({ exec: fakeExec, platform: 'win32', doctor: () => doctorImpl() }); });
test.after(() => W.close());

test('listens on 127.0.0.1 only, on a random port, with a long one-time key in the link', () => {
  assert.strictEqual(W.server.address().address, '127.0.0.1');
  assert.ok(W.port > 0);
  assert.match(W.url, /^http:\/\/127\.0\.0\.1:\d+\/\?key=[0-9a-f]{48}$/);
});

test('refuses requests without the key, with a wrong key, a foreign Host, or a non-JSON post', async () => {
  for (const p of ['/', '/app.js', '/api/state', '/api/status', '/log', '/docs/BROWSER.md']) {
    assert.strictEqual((await req('GET', p, { key: null })).status, 403, p + ' without key');
    assert.strictEqual((await req('GET', p, { key: 'f'.repeat(48) })).status, 403, p + ' wrong key');
  }
  assert.strictEqual((await req('POST', '/api/save', { key: null, body: { step: 'mode', mode: 'dry-run' } })).status, 403);
  assert.strictEqual((await req('GET', '/api/state', { host: 'evil.example:80' })).status, 403, 'DNS rebinding: foreign Host');
  assert.strictEqual((await req('POST', '/api/save', { body: 'step=mode&mode=live', type: 'application/x-www-form-urlencoded' })).status, 415);
  const page = await req('GET', `/?key=${W.key}`, { viaHeader: false });
  assert.strictEqual(page.status, 200);
  assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  assert.strictEqual(page.headers['referrer-policy'], 'no-referrer');
  assert.ok(page.text.includes(`app.js?key=${W.key}`));
  assert.strictEqual((await req('GET', `/app.js?key=${W.key}`, { viaHeader: false })).status, 200);
  assert.strictEqual((await req('GET', '/api/state')).status, 200);
  assert.strictEqual((await req('GET', '/docs/..%2F..%2Fpackage.json')).status, 404, 'only the guides in docs/');
});

test('about you: one question at a time, saved by kind; examples are never saved for you', async () => {
  assert.strictEqual((await save('about', { field: 'personal.first_name', value: 'Robin' })).status, 200);
  await save('about', { field: 'work.notice_period_days', value: '30' });
  await save('about', { field: 'compensation.current_ctc', value: '9,00,000' });
  await save('about', { field: 'work.serving_notice', value: 'no' });
  await save('about', { field: 'location.ok_cities', value: 'Pune, Bengaluru' });
  const q = Qn();
  assert.strictEqual(q.personal.first_name, 'Robin');
  assert.strictEqual(q.work.notice_period_days, 30);
  assert.strictEqual(q.compensation.current_ctc, 900000);
  assert.strictEqual(q.work.serving_notice, false);
  assert.deepStrictEqual(q.location.ok_cities, ['Pune', 'Bengaluru']);
  assert.strictEqual(q.personal.last_name, '', 'the template example (a fictional person) is not kept');
  assert.ok(!/\bSam\b|sam[.-]example/.test(fs.readFileSync(paths.questionnaire(), 'utf8')), 'no example values in the new questionnaire');
  const bad = await save('about', { field: 'work.total_years', value: 'three' });
  assert.strictEqual(bad.status, 400); assert.match(bad.json.error, /number/); assert.ok(bad.json.next); noStack(bad);
  assert.strictEqual((await save('about', { field: 'resume.current_path', value: '/x' })).status, 400, 'the resume has its own step');
  const st = (await req('GET', '/api/state')).json;
  assert.strictEqual(st.about.find(x => x.key === 'personal.first_name').value, 'Robin');
  assert.ok(st.about.find(x => x.key === 'personal.last_name').example, 'the example is shown as a hint');
});

test('resume: an uploaded file is kept in the tool folder and set as the current resume', async () => {
  const r = await save('resume', { name: 'Robin Sample CV.txt', data: Buffer.from('Robin Sample\nPython developer\n').toString('base64'), updated_path: '~/Downloads/resume.pdf' });
  assert.strictEqual(r.status, 200);
  const q = Qn();
  assert.strictEqual(q.resume.current_path, path.join(HOME, 'resume', 'Robin Sample CV.txt'));
  assert.strictEqual(fs.readFileSync(q.resume.current_path, 'utf8').split('\n')[0], 'Robin Sample');
  assert.strictEqual(q.resume.updated_path, '~/Downloads/resume.pdf');
  const bad = await save('resume', { name: 'photo.png', data: 'AAAA' });
  assert.strictEqual(bad.status, 400); assert.match(bad.json.error, /PDF/); noStack(bad);
  const sneaky = await save('resume', { name: '../../evil.txt', data: Buffer.from('x').toString('base64') });
  assert.strictEqual(sneaky.status, 200); assert.ok(fs.existsSync(path.join(HOME, 'resume', 'evil.txt')), 'the name cannot leave the resume folder');
  assert.strictEqual((await save('resume', { current_path: path.join(HOME, 'nope.pdf') })).status, 400);
});

test('AI service, email, browser and sites save the right settings; secrets only in .env', async () => {
  assert.strictEqual((await save('llm', { base_url: 'http://localhost:3001/v1', key: SECRETS.llm, model: '' })).status, 200);
  assert.deepStrictEqual([ENV().LLM_BASE_URL, ENV().LLM_API_KEY, ENV().LLM_MODEL], ['http://localhost:3001/v1', SECRETS.llm, 'auto']);
  assert.strictEqual((await save('llm', { base_url: 'localhost:3001' })).status, 400, 'needs http(s)');
  assert.strictEqual((await save('llm', { base_url: 'http://localhost:3001/v1', key: '' })).status, 200);
  assert.strictEqual(ENV().LLM_API_KEY, SECRETS.llm, 'an empty key keeps the saved one');
  assert.strictEqual((await save('llm', { base_url: 'http://localhost:3001/v1', key: 'a\nLLM_BASE_URL=http://evil.example' })).status, 400, 'no line injection into .env');

  assert.strictEqual((await save('email', { method: 'smtp', smtp_user: 'robin.sample@example.com', smtp_pass: 'abcd wxyz abcd wxyz', smtp_host: '', smtp_port: '465' })).status, 200);
  assert.strictEqual(S().email.method, 'smtp');
  assert.deepStrictEqual([ENV().SMTP_HOST, ENV().SMTP_PORT, ENV().SMTP_USER, ENV().SMTP_PASS], ['smtp.gmail.com', '465', 'robin.sample@example.com', SECRETS.smtp]);
  assert.strictEqual((await save('email', { method: 'carrier-pigeon' })).status, 400);

  assert.strictEqual((await save('browser', { backend: 'mcp', profile: 'Profile 2', user_data_dir: '', token: SECRETS.token })).status, 200);
  assert.strictEqual(S().browser.backend, 'mcp'); assert.strictEqual(S().browser.mcp.profile, 'Profile 2');
  assert.strictEqual(ENV().PLAYWRIGHT_MCP_EXTENSION_TOKEN, SECRETS.token);
  assert.strictEqual((await save('browser', { backend: 'mcp', profile: 'chrome-data/Profile 2' })).status, 400, 'folder name only');

  assert.strictEqual((await save('sites', { sites: { linkedin: { enabled: false, daily_cap: 4 }, naukri: { enabled: true, daily_cap: 6 } }, daily_total_cap: 8 })).status, 200);
  const s = config.settings();
  assert.deepStrictEqual([s.sites.linkedin.enabled, s.sites.linkedin.daily_cap, s.sites.naukri.enabled, s.sites.naukri.daily_cap, s.daily_total_cap], [false, 4, true, 6, 8]);
  assert.strictEqual((await save('sites', { sites: { naukri: { enabled: true, daily_cap: -1 } } })).status, 400);
  assert.strictEqual((await save('sites', { sites: { nosuchsite: { enabled: true, daily_cap: 1 } } })).status, 400);
  assert.strictEqual(config.settings().sites.naukri.daily_cap, 6, 'a refused save changes nothing');

  const st = (await req('GET', '/api/state')).json;
  assert.deepStrictEqual([st.llm.key_set, st.browser.token_set, st.email.pass_set], [true, true, true]);
  if (process.platform !== 'win32') assert.strictEqual(fs.statSync(paths.env()).mode & 0o077, 0, '.env readable by you only');
});

test('browser: choosing the tool\'s own browser creates its profile on save, so the check and a run find it', async () => {
  const profile = require('../src/browser/profile'), dir = config.settings().browser.profile_dir;
  assert.strictEqual(dir, path.join(HOME, 'browser-profile'));
  assert.throws(() => profile.verify(dir), /no browser profile was set up yet/);
  const r = await save('browser', { backend: 'chromium' });
  assert.strictEqual(r.status, 200); assert.strictEqual(S().browser.backend, 'chromium');
  const id = profile.verify(dir).id;
  assert.ok(r.json.note.includes(dir), 'the page says where the profile is');
  assert.strictEqual((await save('browser', { backend: 'chromium' })).status, 200);
  assert.strictEqual(profile.verify(dir).id, id, 'saving again keeps the same profile (and its logins)');

  const sf = fs.readFileSync(paths.settings(), 'utf8'), d = YAML.parseDocument(sf);
  d.setIn(['browser', 'profile_dir'], path.join(os.homedir(), '.config', 'google-chrome', 'Default')); fs.writeFileSync(paths.settings(), String(d));
  const bad = await save('browser', { backend: 'chromium' });
  assert.strictEqual(bad.status, 400); assert.match(bad.json.error, /could not be created: refusing to use an everyday browser profile/); assert.ok(bad.json.next); noStack(bad);
  fs.writeFileSync(paths.settings(), sf);
  assert.strictEqual((await save('browser', { backend: 'mcp', profile: 'Profile 2' })).status, 200);
});

test('setup --yes: the "Next" steps name the enabled sites, not always linkedin', () => {
  const cp = require('child_process'), CLI = path.join(paths.REPO, 'bin', 'autoapply.js');
  const run = settings => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'autoapply-test-'));
    fs.writeFileSync(path.join(home, 'settings.yaml'), settings);
    return { home, text: cp.execFileSync(process.execPath, [CLI, 'setup', '--yes'], { env: { ...process.env, AUTOAPPLY_HOME: home }, encoding: 'utf8' }) };
  };
  const on = 'sites:\n  linkedin: { enabled: false }\n  naukri: { enabled: true }\n  hirist: { enabled: true }\n';
  const ch = run('browser:\n  backend: chromium\n' + on);
  assert.match(ch.text, /\d\. autoapply login naukri\n\s+\d\. autoapply login hirist\n/);
  assert.ok(!/linkedin/.test(ch.text.split('Next:')[1]), 'linkedin is off');
  assert.ok(fs.existsSync(path.join(ch.home, 'browser-profile', '.auto-apply-profile.json')), 'setup created the profile');
  const mcp = run('browser:\n  backend: mcp\n' + on).text.split('Next:')[1];
  assert.match(mcp, /log in to naukri, hirist in your own Chrome/);
  const none = run('sites:\n  linkedin: { enabled: false }\n').text.split('Next:')[1];
  assert.ok(!/log in|login/.test(none), 'no site enabled: no login step');
  assert.match(none, /1\. put your FreeLLMAPI[^\n]*\n\s+2\. autoapply doctor/);
});

test('live mode cannot be turned on without the typed confirmation', async () => {
  assert.strictEqual(config.settings().mode, 'dry-run', 'dry-run by default');
  for (const confirm of [undefined, '', 'yes', 'live', 'submit applications']) {
    const r = await save('mode', { mode: 'live', confirm });
    assert.strictEqual(r.status, 400); assert.match(r.json.error, /NOT turned on/); noStack(r);
    assert.strictEqual(config.settings().mode, 'dry-run');
  }
  assert.strictEqual((await save('mode', { mode: 'LIVE' })).status, 400);
  assert.strictEqual((await save('mode', { mode: 'live', confirm: ` ${web.LIVE_PHRASE.toUpperCase()} ` })).status, 200);
  assert.strictEqual(config.settings().mode, 'live');
  assert.strictEqual((await save('mode', { mode: 'dry-run' })).status, 200, 'back to practice needs no confirmation');
  assert.strictEqual(config.settings().mode, 'dry-run');
});

test('status: questions answered from the page, apply-later list, background switch, doctor in plain words', async () => {
  const Q = require('../src/answers/questions'), needs = require('../src/needs-you');
  Q.add([{ q: 'Do you have a valid passport?', kind: 'yesno' }], { site: 'linkedin', company: 'Acme', title: 'Engineer', url: 'https://jobs.example.com/1' });
  needs.add({ site: 'linkedin', company: 'Acme', title: 'Engineer', url: 'https://jobs.example.com/1', why: 'a question your answers do not cover' });
  let st = (await req('GET', '/api/status')).json;
  assert.strictEqual(st.questions.length, 1); assert.strictEqual(st.needs.length, 1); assert.strictEqual(st.background.on, false);
  assert.strictEqual((await req('POST', '/api/answer', { body: { key: st.questions[0].key, text: '' } })).status, 400);
  assert.strictEqual((await req('POST', '/api/answer', { body: { key: st.questions[0].key, text: 'yes' } })).status, 200);
  assert.strictEqual((await req('POST', '/api/needs-done', { body: { url: 'https://jobs.example.com/1' } })).status, 200);
  st = (await req('GET', '/api/status')).json;
  assert.strictEqual(st.questions.length, 0); assert.strictEqual(st.needs.length, 0);
  assert.strictEqual(Q.learned()[Object.keys(Q.learned())[0]], 'yes');

  assert.strictEqual((await req('POST', '/api/background', { body: { on: true } })).status, 200);
  assert.deepStrictEqual(calls.at(-1).slice(0, 4), ['powershell.exe', '-NoProfile', '-ExecutionPolicy', 'Bypass']);
  assert.ok(calls.at(-1).includes('-Minutes'));
  assert.strictEqual((await req('GET', '/api/status')).json.background.on, true);
  assert.strictEqual((await req('POST', '/api/background', { body: { on: false } })).status, 200);
  assert.match(calls.at(-1).join(' '), /Unregister-ScheduledTask -TaskName 'auto-job-optimus'/);
  assert.strictEqual((await req('GET', '/api/status')).json.background.on, false);

  const d = await req('POST', '/api/doctor', { body: {} });
  assert.strictEqual(d.status, 200);
  assert.deepStrictEqual(d.json.items.map(i => i.ok), [true, false, false]);
  assert.strictEqual(d.json.items[1].next, 'Open Set up > "AI service".');
  assert.strictEqual(d.json.items[2].next, 'Open Set up > "About you".');
});

test('status: a notification shows as a short summary in "Last activity", not the whole message', async () => {
  const store = require('../src/store');
  store.log('NOTIFY', 'agent', '1 job(s) need you: This couldn\'t be processed because it needs more answers. Questions:\n- Do you have a valid passport?\nAnswer with `autoapply questions`.', { channels: ['desktop'] });
  let last = (await req('GET', '/api/status')).json.last;
  assert.deepStrictEqual([last.what, last.site, last.text], ['Notification', '', '1 job needs you: see Questions and Apply later below']);
  store.log('NOTIFY', 'agent', '3 job(s) need you: - linkedin: Acme Engineer - a question', {});
  assert.strictEqual((await req('GET', '/api/status')).json.last.text, '3 jobs need you: see Questions and Apply later below');
  store.log('NOTIFY', 'agent', 'Resume updated: Using /x/resume.pdf. Facts rebuilt.', {});
  assert.strictEqual((await req('GET', '/api/status')).json.last.text, 'Resume updated');
  store.log('DRY_RUN', 'naukri', 'Acme Engineer', {});
  last = (await req('GET', '/api/status')).json.last;
  assert.deepStrictEqual([last.site, last.text], ['naukri', 'Acme Engineer'], 'other events unchanged');
});

test('errors: plain words and what to do next; details (secrets hidden) only in the log file', async () => {
  doctorImpl = async () => { throw Error('doctor exploded near ' + SECRETS.llm); };
  const r = await req('POST', '/api/doctor', { body: {} });
  assert.strictEqual(r.status, 500); noStack(r);
  assert.match(r.json.error, /Something went wrong/); assert.ok(r.json.next); assert.strictEqual(r.json.log, true);
  const log = fs.readFileSync(paths.logs('setup.log'), 'utf8');
  assert.match(log, /doctor exploded near \[hidden\]/);
  assert.ok(/\n\s+at\s/.test(log), 'the details (stack) go to the log');
  const viaPage = await req('GET', '/log');
  assert.strictEqual(viaPage.status, 200); assert.match(viaPage.text, /doctor exploded/);
  assert.strictEqual((await req('POST', '/api/save', { body: '{not json' })).status, 400);
  // a broken settings file: nothing is overwritten, the page says what to do
  const good = fs.readFileSync(paths.settings(), 'utf8');
  fs.writeFileSync(paths.settings(), 'mode: [dry-run\n');
  const b = await save('mode', { mode: 'dry-run' });
  assert.strictEqual(b.status, 400); assert.match(b.json.error, /mistake/); noStack(b);
  assert.strictEqual(fs.readFileSync(paths.settings(), 'utf8'), 'mode: [dry-run\n');
  fs.writeFileSync(paths.settings(), good);
});

test('secrets never appear in any page response or in the log', async () => {
  for (const p of ['/', '/app.js', '/api/state', '/api/status', '/log']) await req('GET', p);
  const all = seen.join('\n') + fs.readFileSync(paths.logs('setup.log'), 'utf8');
  for (const [k, v] of Object.entries(SECRETS)) assert.ok(!all.includes(v), `${k} leaked`);
  assert.ok(!fs.readFileSync(paths.logs('setup.log'), 'utf8').includes(W.key), 'the page key is not logged');
});

test('background switch: Linux and macOS files from the scheduler templates, commands only through exec', async () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'autoapply-bg-')), ran = [], exec = async (c, a) => { ran.push([c, ...a].join(' ')); return c === 'systemctl' && a[1] === 'is-enabled' ? 'enabled\n' : ''; };
  await background.enable({ platform: 'linux', exec, home, minutes: 45, node: '/usr/bin/node' });
  const f = background.files('linux', home);
  assert.match(fs.readFileSync(f.service, 'utf8'), /ExecStart=\/usr\/bin\/node \S*autoapply\.js run/);
  assert.match(fs.readFileSync(f.timer, 'utf8'), /OnUnitInactiveSec=45min/);
  assert.deepStrictEqual(ran, ['systemctl --user daemon-reload', 'systemctl --user enable --now auto-apply.timer']);
  assert.strictEqual((await background.status({ platform: 'linux', exec, home })).on, true);
  await background.disable({ platform: 'linux', exec, home });
  assert.strictEqual(ran.at(-1), 'systemctl --user disable --now auto-apply.timer');

  await background.enable({ platform: 'darwin', exec, home, minutes: 3, node: '/usr/local/node & co/node' });
  const p = background.files('darwin', home).plist, x = fs.readFileSync(p, 'utf8');
  assert.match(x, /<integer>300<\/integer>/, 'at least 5 minutes');
  assert.ok(x.includes('/usr/local/node &amp; co/node'), 'paths escaped for XML');
  assert.strictEqual((await background.status({ platform: 'darwin', exec, home })).on, true);
  await background.disable({ platform: 'darwin', exec, home });
  assert.ok(!fs.existsSync(p)); assert.match(ran.at(-1), /^launchctl unload -w /);
  // launchctl refuses: the switch stays off (no file left that would show "on")
  const refuse = async (c, a) => { if (a[0] === 'load') throw Object.assign(Error('load failed'), { stderr: 'Load failed: 5: Input/output error' }); return ''; };
  await assert.rejects(background.enable({ platform: 'darwin', exec: refuse, home }), /load failed/);
  assert.strictEqual((await background.status({ platform: 'darwin', exec: refuse, home })).on, false);
});

test('the Start launchers exist and make no network calls except the documented Node.js and npm install steps', () => {
  const root = path.join(__dirname, '..');
  const files = ['Start-Windows.cmd', 'Start-macOS.command', 'Start-Linux.sh'];
  for (const f of files) assert.ok(fs.existsSync(path.join(root, f)), f + ' is missing');
  const NET = /\b(curl|wget|Invoke-WebRequest|Invoke-RestMethod|iwr|irm|Start-BitsTransfer|bitsadmin|certutil|WebClient|nc|ssh|scp|git|npx|pip3?|apt(-get)?|dnf|yum|pacman|snap|choco|scoop|winget|brew|npm)\b|https?:\/\//i;
  const ALLOWED = [
    /^winget install -e --id OpenJS\.NodeJS\.LTS --accept-package-agreements --accept-source-agreements$/,
    /^(brew install node)( && .*)?$/,
    /^(call )?npm ci --no-audit --no-fund$/, /^if ! npm ci --no-audit --no-fund; then$/,
    /^(start "" |open |xdg-open )"https:\/\/nodejs\.org\/en\/download"( >\/dev\/null 2>&1 &)?$/,
    /^where winget >nul 2>nul$/, /^if command -v brew >\/dev\/null 2>&1; then$/,
  ];
  for (const f of files) {
    const p = path.join(root, f); if (!fs.existsSync(p)) continue;
    for (const raw of fs.readFileSync(p, 'utf8').split(/\r?\n/)) {
      const l = raw.trim();
      if (!l || /^(#|rem\b|::|echo\b|@echo\b)/i.test(l) || /^(echo|read -r -p) /.test(l)) continue;
      if (NET.test(l)) assert.ok(ALLOWED.some(re => re.test(l)), `${f}: unexpected network use: ${l}`);
    }
  }
});
