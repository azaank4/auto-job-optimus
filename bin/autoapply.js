#!/usr/bin/env node
'use strict';
// auto-job-optimus command line. `autoapply help` lists the commands.
const fs = require('fs'), path = require('path'), readline = require('readline');
require('../src/env').load();
const paths = require('../src/paths'), config = require('../src/config'), store = require('../src/store');

const HELP = `auto-job-optimus: background job applications on free LLMs, from your own answers.

Setup
  autoapply setup                 interactive setup: questionnaire, resume paths, settings, .env, browser (docs/BROWSER.md)
  autoapply login [site]          browser.backend chromium: open the agent's own profile to log in to a site (with mcp you use your own Chrome)
  autoapply gmail connect         connect Gmail (Gmail API, OAuth on this machine)
  autoapply doctor                check everything: questionnaire, resume, LLM endpoint, browser, profile, email

Running
  autoapply run [--site s] [--dry] [--now] [--max n] [--headless]   one pass now (dry-run unless settings say live)
  autoapply daemon [--interval min]                                 keep running passes every N minutes (foreground)
  autoapply schedule                                                how to run it in the background on this OS

You
  autoapply questions             answer the questions that stopped applications (and follow-ups from your resume)
  autoapply answer <n> "<text>"   answer question n;  autoapply skip <n>  never ask it again
  autoapply needs [done <n>]      jobs that need you (apply-later list)
  autoapply followups [--llm]     generate follow-up questions from your resume
  autoapply facts [--show]        rebuild the facts from your resume (counts only, --show prints them)
  autoapply ask "<question>" [--kind yesno|field|text]   how the agent would answer a form question (nothing is sent)
  autoapply sites list            every site adapter (built-in and yours), enabled or not, and files that failed to load
  autoapply sites new <name> [--yaml]   a new adapter file in <AUTOAPPLY_HOME>/sites from a commented template (docs/ADD-A-PLATFORM.md)
  autoapply sites test <name> --url <job url> [--headless]   a dry run on one job: fills the form, never submits
  autoapply outbox [list|approve <id|all>|reject <id>|send]         emails waiting for your approval
  autoapply report [--days n]     what happened (applications, dry runs, needs-you, emails)
`;

const argv = process.argv.slice(2), cmd = argv[0] || 'help';
const flag = n => argv.includes('--' + n), opt = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
const out = s => process.stdout.write(s + '\n');

function ask(rl, q, dflt) {
  return new Promise(res => rl.question(`${q}${dflt != null && dflt !== '' ? ` [${dflt}]` : ''}: `, a => res(a.trim() === '' ? (dflt == null ? '' : String(dflt)) : a.trim())));
}
// a question whose answer is not shown while typing (a token)
function askSecret(rl, q) {
  return new Promise(res => {
    const w = rl._writeToOutput, prompt = q + ': ';
    rl._writeToOutput = s => { if (s.includes(prompt)) w.call(rl, s); };
    rl.question(prompt, a => { rl._writeToOutput = w; rl.output.write('\n'); res(a.trim()); });
  });
}
// sets KEY=value in a .env file (replacing an earlier line), mode 600; the value is never printed
function setEnvLine(file, key, value) {
  let txt = ''; try { txt = fs.readFileSync(file, 'utf8'); } catch { }
  const re = new RegExp(`^\\s*(export\\s+)?${key}\\s*=.*$`, 'm');
  txt = re.test(txt) ? txt.replace(re, `${key}=${value}`) : txt.replace(/\n?$/, '\n') + `${key}=${value}\n`;
  fs.writeFileSync(file, txt, { mode: 0o600 }); try { fs.chmodSync(file, 0o600); } catch { }
}

async function setup() {
  const YAML = require('yaml'), home = paths.home();
  fs.mkdirSync(home, { recursive: true, mode: 0o700 });
  const qf = paths.questionnaire(), sf = paths.settings(), ef = paths.env();
  if (!fs.existsSync(sf)) fs.copyFileSync(path.join(paths.REPO, 'templates', 'settings.example.yaml'), sf);
  if (!fs.existsSync(ef)) { fs.copyFileSync(path.join(paths.REPO, '.env.example'), ef); fs.chmodSync(ef, 0o600); }
  const doc = YAML.parseDocument(fs.readFileSync(fs.existsSync(qf) ? qf : path.join(paths.REPO, 'templates', 'questionnaire.example.yaml'), 'utf8'));
  out(`Setting up in ${home}\nPress Enter to keep the value shown in [brackets]. Leave a field empty to always be asked about it.\n`);
  if (!flag('yes')) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    const g = k => { const v = doc.getIn(k.split('.')); return v == null ? '' : YAML.isSeq(v) ? v.toJSON().join(', ') : String(v); };
    const set = (k, v, kind) => {
      const parts = k.split('.');
      if (kind === 'list') doc.setIn(parts, String(v).split(',').map(s => s.trim()).filter(Boolean));
      else if (kind === 'num') doc.setIn(parts, v === '' ? '' : +v);
      else if (kind === 'bool') doc.setIn(parts, /^(y|yes|true)$/i.test(v) ? true : /^(n|no|false)$/i.test(v) ? false : '');
      else doc.setIn(parts, v);
    };
    const Qs = [
      ['personal.first_name', 'First name'], ['personal.last_name', 'Last name'], ['personal.email', 'Email address portals should see'],
      ['personal.phone_country_code', 'Phone country code'], ['personal.phone', 'Phone number (without country code)'],
      ['personal.city', 'City you live in'], ['personal.state', 'State / region'], ['personal.country', 'Country'],
      ['personal.linkedin', 'LinkedIn profile URL'], ['personal.github', 'GitHub URL (optional)'],
      ['work.current_title', 'Current job title'], ['work.current_company', 'Current company (kept out of free-text answers)'],
      ['work.total_years', 'Total years of professional experience', 'num'], ['work.notice_period_days', 'Notice period in days', 'num'],
      ['work.serving_notice', 'Already serving notice? (yes/no)', 'bool'], ['work.immediate_joiner', 'Can you join immediately? (yes/no)', 'bool'],
      ['compensation.currency', 'Currency (e.g. INR, USD)'], ['compensation.current_ctc', 'Current yearly CTC (number)', 'num'],
      ['compensation.expected_ctc', 'Expected yearly CTC (number)', 'num'], ['compensation.minimum_ctc', 'Minimum yearly CTC you accept (number, optional)', 'num'],
      ['location.ok_cities', 'Cities you will work in (comma separated)', 'list'], ['location.open_to_relocate', 'Open to relocate elsewhere? (yes/no/empty = ask me)', 'bool'],
      ['location.remote_ok', 'Remote OK? (yes/no)', 'bool'], ['authorization.authorized_countries', 'Countries you may work in without sponsorship (comma separated)', 'list'],
      ['education.highest', 'Highest degree (e.g. B.Tech in Computer Science)'],
      ['preferences.search_keywords', 'Job search keywords (comma separated)', 'list'], ['preferences.title_exclude', 'Skip titles with these words (comma separated)', 'list'],
      ['preferences.max_years_required', 'Skip jobs asking for more years than', 'num'],
      ['resume.current_path', 'Where is your CURRENT resume stored? (full path: PDF, DOCX, TeX or TXT)'],
      ['resume.updated_path', 'Where will you put an UPDATED resume? (e.g. ~/Downloads/resume.pdf; it wins when newer)'],
    ];
    for (const [k, label, kind] of Qs) set(k, await ask(rl, label, g(k)), kind);
    // the browser (docs/BROWSER.md)
    const sdoc = YAML.parseDocument(fs.readFileSync(sf, 'utf8')), sg = k => { const v = sdoc.getIn(k); return v == null ? '' : String(v); };
    out('\nBrowser (docs/BROWSER.md): "mcp" = your own Chrome through the Playwright Extension (you stay logged in to the job sites);\n"chromium" = a separate browser profile of this tool (you log in once with `autoapply login`).');
    const be = (await ask(rl, 'Browser: mcp or chromium', sg(['browser', 'backend']) || 'mcp')).toLowerCase() === 'chromium' ? 'chromium' : 'mcp';
    sdoc.setIn(['browser', 'backend'], be);
    if (be === 'mcp') {
      sdoc.setIn(['browser', 'mcp', 'profile'], await ask(rl, 'Chrome profile folder name: the last part of "Profile Path" in chrome://version (e.g. Default or Profile 2)', sg(['browser', 'mcp', 'profile']) || 'Default'));
      sdoc.setIn(['browser', 'mcp', 'user_data_dir'], await ask(rl, 'Chrome user data folder: "Profile Path" without its last part (Enter = skip this check)', sg(['browser', 'mcp', 'user_data_dir'])));
      const tok = await askSecret(rl, 'Token from the Playwright Extension (PLAYWRIGHT_MCP_EXTENSION_TOKEN; not shown; Enter = keep the one in .env)');
      if (tok) { setEnvLine(ef, 'PLAYWRIGHT_MCP_EXTENSION_TOKEN', tok); out(`Token saved in ${ef}.`); }
    }
    fs.writeFileSync(sf, String(sdoc), { mode: 0o600 });
    rl.close();
  }
  fs.writeFileSync(qf, String(doc), { mode: 0o600 });
  out(`\nQuestionnaire saved: ${qf}\nOpen it to add skills (skills.years), policies and extra answers: the more it covers, the fewer jobs wait for you.`);
  const s = config.settings(), mcp = require('../src/browser/session').backend(s) === 'mcp';
  if (mcp) out(`Browser: your Chrome profile "${s.browser.mcp.profile}" through the Playwright Extension; the first run pairs it, later runs refuse any other profile.`);
  else out(`Browser profile (dedicated to this agent): ${require('../src/browser/profile').create(s.browser.profile_dir).dir}`);
  const Qn = config.questionnaire(), w = require('../src/resume/watch').check(Qn);
  if (w.active) {
    const { parseFile } = require('../src/resume/parse'), fu = require('../src/answers/followups');
    try { const t = parseFile(w.active.file).text; const n = fu.save(fu.generate(t, Qn)); out(`Resume found (${w.active.which}, ${t.length} characters). ${n} follow-up question(s) from it: run \`autoapply questions\`.`); }
    catch (e) { out('Resume found but could not be read: ' + e.message); }
  } else out('No resume found yet at the paths given: set resume.current_path in the questionnaire.');
  out(`\nNext:\n  1. put your FreeLLMAPI base URL and key in ${ef} (see docs/FREELLMAPI.md)\n  2. ${mcp ? 'log in to the job sites you enabled in your own Chrome, as usual' : 'autoapply login linkedin   (and any other site you enabled in ' + sf + ')'}\n  3. autoapply doctor\n  4. autoapply run --now        (a dry run: fills forms, never submits)\n  5. autoapply schedule         (run it in the background)`);
}

async function doctor() {
  const ok = (b, s) => out(`${b ? 'OK  ' : 'FIX '} ${s}`);
  const s = config.settings(), Qn = config.questionnaire();
  ok(+process.versions.node.split('.')[0] >= 20, `Node.js ${process.versions.node} (20+ needed)`);
  ok(!!Qn, `questionnaire: ${paths.questionnaire()}`);
  if (Qn) { const m = config.missing(Qn); ok(!m.length, m.length ? `questionnaire is missing: ${m.map(x => x.field).join(', ')}` : 'questionnaire has every required field'); }
  const w = Qn ? require('../src/resume/watch').active(Qn) : null;
  ok(!!w, w ? `resume: ${w.file} (${w.which})` : 'resume: not found at resume.current_path / resume.updated_path');
  if (w) { try { const t = require('../src/resume/parse').parseFile(w.file).text; ok(t.length > 200, `resume text: ${t.length} characters`); } catch (e) { ok(false, 'resume unreadable: ' + e.message); } }
  const llm = require('../src/llm');
  if (!llm.configured()) ok(false, 'LLM: LLM_BASE_URL not set in .env (open answers and LLM follow-ups are off)');
  else if (/^replace-|^$/.test(llm.conf().key)) ok(false, `LLM: set LLM_API_KEY in ${paths.env()} (your FreeLLMAPI unified key)`);
  else { try { const p = await llm.ping({ timeoutMs: 30000 }); ok(true, `LLM: ${llm.conf().base} answered in ${p.ms} ms (model ${llm.conf().model})`); } catch (e) { ok(false, 'LLM: ' + e.message); } }
  if (require('../src/browser/session').backend(s) === 'mcp') {
    const t = process.env.PLAYWRIGHT_MCP_EXTENSION_TOKEN;
    ok(!!t && !/^replace-/.test(t), t ? 'browser: your Chrome through the Playwright Extension; token set in .env (not shown)' : `browser: PLAYWRIGHT_MCP_EXTENSION_TOKEN is missing in ${paths.env()} (docs/BROWSER.md)`);
    try { const c = require('../src/browser/chrome-profile').checkConfig(s.browser.mcp); ok(true, `browser: Chrome profile "${c.profile}"${c.name ? ` (${c.name})` : ''}${s.browser.mcp.user_data_dir ? ', Playwright Extension installed in it' : ' (set browser.mcp.user_data_dir to also check its folder)'}`); }
    catch (e) { ok(false, 'browser: ' + e.message); }
  } else {
    try { const { chromium } = require('playwright'); const exe = s.browser.channel ? s.browser.channel : chromium.executablePath(); ok(!!s.browser.channel || fs.existsSync(exe), `browser: ${s.browser.channel || exe}${!s.browser.channel && !fs.existsSync(exe) ? ' (run: npx playwright install chromium)' : ''}`); }
    catch (e) { ok(false, 'playwright: ' + e.message + ' (run npm install)'); }
    try { const p = require('../src/browser/profile').verify(s.browser.profile_dir); ok(true, `browser profile: ${p.dir} (verified, id ${p.id.slice(0, 8)}…)`); } catch (e) { ok(false, 'browser profile: ' + e.message); }
  }
  const en = Object.entries(s.sites).filter(([, v]) => v.enabled).map(([k, v]) => `${k} (cap ${v.daily_cap})`);
  ok(en.length > 0, `sites enabled: ${en.join(', ') || 'none'}; total cap ${s.daily_total_cap}/day; mode: ${s.mode}`);
  if (s.email.method === 'gmail-api') { const g = require('../src/email/gmail-api'); if (!g.connected()) ok(false, 'email: Gmail not connected (autoapply gmail connect)'); else { try { ok(true, 'email: Gmail API as ' + (await g.profile()).emailAddress); } catch (e) { ok(false, 'email: ' + e.message); } } }
  else if (s.email.method === 'smtp') { try { require('../src/email/smtp').conf(); ok(true, 'email: SMTP (send only) configured'); } catch (e) { ok(false, 'email: ' + e.message); } }
  else ok(true, 'email: off (settings.email.method: none)');
  const rd = await require('../src/email/read').check(s); ok(rd.ok, rd.text);
}

async function login() {
  const site = argv[1] && !argv[1].startsWith('--') ? argv[1] : 'linkedin', S = require('../src/sites').get(site);
  if (!S) throw Error('unknown site: ' + site);
  const s = config.settings(), { Session, backend } = require('../src/browser/session');
  if (backend(s) === 'mcp') return out(`The tool uses your own Chrome profile "${s.browser.mcp.profile}" (browser.backend: mcp): log in to ${site} there as you always do${S.loginUrl ? ` (${S.loginUrl})` : ''}. Nothing to do here.`);
  const ses = await new Session(s).open({ headless: false }), p = await ses.tab(S.host);
  await p.goto(S.loginUrl || 'about:blank', { waitUntil: 'domcontentloaded' }).catch(() => { });
  out(`Log in to ${site} in the browser window that opened (the agent's own profile). Close the window when you are done.`);
  await new Promise(res => { ses.ctx.on('close', res); });
  out('Saved. The next passes reuse this login.');
}

async function questions() {
  const Q = require('../src/answers/questions');
  const list = Q.pending();
  if (!list.length) return out('No questions are waiting for you.');
  if (flag('list') || !process.stdin.isTTY) { list.forEach((e, i) => out(`${i + 1}. [${e.source === 'resume' ? 'from your resume' : `stopped ${e.count} job(s)`}] ${e.q}`)); return out('\nAnswer with: autoapply answer <n> "<text>"   (or skip <n>)'); }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  out('Answer each question (Enter = later, "-" = never ask again). Yes/no questions: answer yes or no.\n');
  for (const e of list) {
    const jobs = (e.jobs || []).map(j => `${j.site} ${j.company} ${j.title}`.trim()).slice(0, 2).join('; ');
    const a = await ask(rl, `${e.q}${jobs ? `\n  (stopped: ${jobs})` : ''}\n  >`);
    if (a === '-') Q.answer(e.key, '', { skip: true }); else if (a) Q.answer(e.key, a);
  }
  rl.close(); out('Saved. The stopped jobs are retried by the next passes when your answers cover them.');
}

async function sitesCmd() {
  const reg = require('../src/sites'), sub = argv[1] || 'list', s = config.settings();
  if (sub === 'list') {
    const { sites: all, problems } = reg.load({ force: true, settings: s });
    for (const a of Object.values(all)) {
      const c = s.sites && s.sites[a.name], on = !!(c && c.enabled);
      out(`${on ? 'ON ' : 'off'} ${a.name.padEnd(16)} ${a.applies ? `applies, cap ${(c && c.daily_cap) || 0}/day` : 'read-only'}${a.experimental ? ', experimental' : ''}  [${a.source === 'built-in' ? 'built-in' : a.source}]`);
    }
    for (const p of problems) out(`ERR ${p.file}: ${p.error}`);
    return out(`\nEnable one in ${paths.settings()}:  sites: { <name>: { enabled: true, daily_cap: 5 } }`);
  }
  if (sub === 'new') {
    const name = argv[2]; if (!/^[a-z][a-z0-9-]{1,30}$/.test(name || '')) throw Error('usage: autoapply sites new <name> [--yaml]   (name: lower case letters, digits, -)');
    if (reg.SITES[name]) throw Error(`"${name}" is a built-in site`);
    if (require('../src/sites/adapter').RESERVED.includes(name)) throw Error(`"${name}" is reserved; choose another name`);
    const yaml = flag('yaml'), dest = path.join(reg.userDir(), name + (yaml ? '.yaml' : '.js'));
    if (fs.existsSync(dest)) throw Error('already exists: ' + dest);
    fs.mkdirSync(reg.userDir(), { recursive: true });
    const tpl = fs.readFileSync(path.join(paths.REPO, 'templates', yaml ? 'site-form.yaml' : 'site-adapter.js'), 'utf8').replace(/__NAME__/g, name);
    fs.writeFileSync(dest, tpl, { mode: 0o600 });
    return out(`Created ${dest}\nEdit it, then: autoapply sites test ${name} --url <a job address>\nEnable it in ${paths.settings()}:  sites: { ${name}: { enabled: true, daily_cap: 5 } }`);
  }
  if (sub === 'test') {
    const name = argv[2], url = opt('url');
    if (!name || !url) throw Error('usage: autoapply sites test <name> --url <job url> [--headless]');
    reg.load({ force: true, settings: s });
    const a = reg.get(name); if (!a) throw Error(`no site adapter "${name}" (autoapply sites list)${reg.problems().length ? '; failed to load: ' + reg.problems().map(p => p.file + ': ' + p.error).join('; ') : ''}`);
    if (!a.apply) throw Error(`"${name}" drives its own pass; try: autoapply run --site ${name} --dry --now`);
    const Qn = config.questionnaire(); if (!Qn) throw Error('no questionnaire: run autoapply setup');
    const w = require('../src/resume/watch').active(Qn), { answers } = require('../src/pass'), { openSession } = require('../src/browser/session');
    const S = await openSession(s, { headless: flag('headless') ? true : undefined });
    try {
      const r = await a.pass(S, { A: answers(Qn), prefs: (Qn.preferences || {}), dry: true, test: true, max: 1, urls: [url], deadline: Date.now() + 10 * 60e3, resumeFile: w && w.file });
      return out(JSON.stringify(r, null, 2) + '\n(dry run: nothing was submitted, nothing was recorded)');
    } finally { await S.close(); }
  }
  return out('usage: autoapply sites list | new <name> [--yaml] | test <name> --url <job url>');
}

async function main() {
  switch (cmd) {
    case 'setup': return setup();
    case 'doctor': return doctor();
    case 'login': return login();
    case 'gmail': { if (argv[1] !== 'connect') return out('usage: autoapply gmail connect'); const g = require('../src/email/gmail-api'), who = await g.connect({ scopes: g.scopesFor(config.settings()) }); return out('Gmail connected: ' + who); }
    case 'run': {
      const r = await require('../src/pass').run({ sites: opt('site') ? opt('site').split(',') : null, dry: flag('dry'), now: flag('now'), max: opt('max'), headless: flag('headless') ? true : undefined });
      return out(JSON.stringify(r, null, 2));
    }
    case 'daemon': return require('../src/daemon').loop({ intervalMin: +opt('interval', 0) || undefined });
    case 'schedule': return out(require('../src/daemon').instructions());
    case 'questions': return questions();
    case 'answer': { const r = require('../src/answers/questions').answer(argv[1], argv.slice(2).join(' ')); return out(`Saved: ${r.q} = ${r.answer}`); }
    case 'skip': { const r = require('../src/answers/questions').answer(argv[1], '', { skip: true }); return out(`Will not ask again: ${r.q}`); }
    case 'needs': {
      const N = require('../src/needs-you'), l = N.list();
      if (argv[1] === 'done') { const x = l[+argv[2] - 1]; if (!x) throw Error('no item with that number'); N.done(x.url); return out('Removed: ' + x.url); }
      if (!l.length) return out('Nothing needs you.');
      return l.forEach((x, i) => out(`${i + 1}. ${x.site}: ${x.company} ${x.title}\n   ${x.why}\n   ${x.url}`));
    }
    case 'followups': {
      const Qn = config.questionnaire(), w = require('../src/resume/watch').active(Qn); if (!w) throw Error('no resume found');
      const fu = require('../src/answers/followups'), t = require('../src/resume/parse').parseFile(w.file).text;
      let list = fu.generate(t, Qn);
      if (flag('llm')) { const F = require('../src/resume/facts').load(w.file, config.toAnswers(Qn)); list = list.concat(await fu.llmQuestions(F && F.facts, Qn)); }
      return out(`${fu.save(list)} new question(s). Run: autoapply questions`);
    }
    case 'facts': {
      const s = config.settings(), Qn = config.questionnaire(), w = require('../src/resume/watch').active(Qn); if (!w) throw Error('no resume found');
      const F = require('../src/resume/facts').load(w.file, config.toAnswers(Qn), { hide: s.privacy.hide_employer_names !== false, force: true });
      return out(flag('show') ? F.facts : `facts rebuilt from ${w.file}: ${F.facts.split('\n').length} lines, ${F.deny.length} names kept out of answers (--show prints the facts)`);
    }
    case 'ask': {
      const q = argv[1]; if (!q) throw Error('usage: autoapply ask "<question>" [--kind yesno|field|text]');
      const kind = opt('kind', 'field'), { answers } = require('../src/pass'), A = answers(config.questionnaire() || {});
      const a = require('../src/answers/matcher').makeAnswer(A);
      const v = kind === 'yesno' ? a(q, 'yesno') : a.text(q, kind === 'text');
      if (v != null) return out(`From your answers: ${v}`);
      const s = config.settings(), w = require('../src/resume/watch').active(config.questionnaire());
      const F = w ? require('../src/resume/facts').load(w.file, A, { hide: s.privacy.hide_employer_names !== false }) : null;
      const r = await require('../src/answers/open').answerQuestion(q, { kind, facts: F, maxLen: +s.llm.max_answer_chars || 450 });
      return out(r.answer ? `From your resume facts (checked): ${r.answer}` : `Not covered: the application would stop and ask you. (${r.why.join('; ')})`);
    }
    case 'sites': return sitesCmd();
    case 'outbox': {
      const ob = require('../src/email/outbox'), sub = argv[1] || 'list';
      if (sub === 'approve') return out(`${ob.approve(argv[2] || 'all')} approved`);
      if (sub === 'reject') return out(`${ob.reject(argv[2])} rejected`);
      if (sub === 'send') { const s = config.settings(), send = require('../src/email').sender(s, config.questionnaire()); if (!send) throw Error('settings.email.method is none'); return out(JSON.stringify(await ob.flush(s, send), null, 2)); }
      const l = ob.all().filter(x => x.status !== 'sent' && x.status !== 'rejected');
      if (!l.length) return out('The outbox is empty.');
      return l.forEach(x => out(`[${x.id}] ${x.status.toUpperCase()} ${x.kind} to ${x.to} (${x.why})\n  Subject: ${x.subject}\n  ${x.text.replace(/\n/g, '\n  ')}${x.attach ? '\n  Attachment: ' + path.basename(x.attach) : ''}\n`));
    }
    case 'report': {
      const ev = store.events({ days: +opt('days', 1) }), by = {};
      for (const e of ev) by[e.kind] = (by[e.kind] || 0) + 1;
      out(`Last ${opt('days', 1)} day(s): ${Object.entries(by).map(([k, n]) => `${k} ${n}`).join(', ') || 'nothing yet'}`);
      return ev.slice(-40).forEach(e => out(`${e.day} ${e.time} ${e.kind} ${e.site}: ${e.text}${e.url ? ' ' + e.url : ''}`));
    }
    default: return out(HELP);
  }
}
main().catch(e => { console.error('error: ' + (e && e.message || e)); process.exit(1); });
