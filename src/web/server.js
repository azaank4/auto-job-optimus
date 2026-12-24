'use strict';
// The setup and status page (`autoapply web`; the Start launchers open it). A small web server for the person at this computer only:
//   - it listens on 127.0.0.1 (never on the network), on a random free port;
//   - every request needs the one-time key from the link it prints (a new key each start), and a Host header of 127.0.0.1/localhost
//     with that port, so other programs and web pages cannot use it; POSTs must be JSON (no plain form posts from other pages);
//   - secrets (LLM key, extension token, app password) go only to <AUTOAPPLY_HOME>/.env; replies say only whether one is set;
//   - errors reach the page in plain words with what to click next; details go to <AUTOAPPLY_HOME>/logs/setup.log, secrets hidden.
const http = require('http'), crypto = require('crypto'), fs = require('fs'), path = require('path'), cp = require('child_process'), YAML = require('yaml');
const paths = require('../paths'), env = require('../env'), config = require('../config'), store = require('../store');
const { QUESTIONS, setAnswer } = require('../setup-questions');

const LIVE_PHRASE = 'submit applications for me';
const SECRET_KEYS = ['LLM_API_KEY', 'PLAYWRIGHT_MCP_EXTENSION_TOKEN', 'SMTP_PASS', 'EMAIL_IMAP_PASSWORD', 'GMAIL_CLIENT_SECRET', 'TELEGRAM_BOT_TOKEN'];
const RESUME_EXT = ['.pdf', '.docx', '.tex', '.txt'];
const MAX_BODY = 15 * 1024 * 1024, MAX_RESUME = 10 * 1024 * 1024;
const DOCS = ['START-HERE.md', 'BROWSER.md', 'FREELLMAPI.md', 'GMAIL.md', 'ADD-A-PLATFORM.md'];
const ABOUT = QUESTIONS.filter(([k]) => !k.startsWith('resume.'));

class UserError extends Error { constructor(msg, next) { super(msg); this.user = true; this.next = next || ''; } }

// ---- files ----
const logFile = () => paths.logs('setup.log');
function readEnv() { try { return env.parse(fs.readFileSync(paths.env(), 'utf8')); } catch { return {}; } }
function redact(text, extra = []) {
  const e = readEnv(); let t = String(text);
  for (const v of SECRET_KEYS.map(k => e[k]).concat(extra)) if (v && String(v).length >= 4) t = t.split(String(v)).join('[hidden]');
  return t;
}
function logError(where, err, extra) {
  try {
    fs.mkdirSync(path.dirname(logFile()), { recursive: true });
    fs.appendFileSync(logFile(), redact(`${new Date().toISOString()} ${where}: ${(err && (err.stack || err.message)) || err}${err && err.stderr ? '\n  ' + String(err.stderr).trim() : ''}\n`, extra), { mode: 0o600 });
  } catch { }
}
function ensureHome() {
  fs.mkdirSync(paths.home(), { recursive: true, mode: 0o700 });
  if (!fs.existsSync(paths.settings())) fs.copyFileSync(path.join(paths.REPO, 'templates', 'settings.example.yaml'), paths.settings());
  if (!fs.existsSync(paths.env())) fs.writeFileSync(paths.env(), '# auto-job-optimus secrets, written by the setup page. Never share this file.\n', { mode: 0o600 });
}
function parseYamlFile(file, what) {
  const d = YAML.parseDocument(fs.readFileSync(file, 'utf8'));
  if (d.errors.length) logError(file, d.errors[0]);
  if (d.errors.length) throw new UserError(`Your ${what} file has a mistake in it, so it was not changed (${file}).`, 'Open it in a text editor and fix the line named in the log, or rename it to start this step again.');
  return d;
}
const TEMPLATE_Q = () => path.join(paths.REPO, 'templates', 'questionnaire.example.yaml');
// a new questionnaire starts from the template with every example value removed (the examples are a fictional person)
function blank(doc) {
  for (const sec of (doc.contents && doc.contents.items) || []) {
    const v = sec.value, name = String(sec.key && sec.key.value != null ? sec.key.value : sec.key);
    if (YAML.isScalar(v)) v.value = '';
    else if (YAML.isSeq(v)) v.items = [];
    else if (YAML.isMap(v)) {
      if (name === 'extra_answers') { v.items = []; continue; }
      for (const it of v.items) { if (YAML.isScalar(it.value)) it.value.value = ''; else if (YAML.isSeq(it.value) || YAML.isMap(it.value)) it.value.items = []; }
    }
  }
  return doc;
}
function qDoc() { return fs.existsSync(paths.questionnaire()) ? parseYamlFile(paths.questionnaire(), 'questionnaire') : blank(YAML.parseDocument(fs.readFileSync(TEMPLATE_Q(), 'utf8'))); }
const saveQ = d => fs.writeFileSync(paths.questionnaire(), String(d), { mode: 0o600 });
function editSettings(fn) { ensureHome(); const d = parseYamlFile(paths.settings(), 'settings'); fn(d); fs.writeFileSync(paths.settings(), String(d), { mode: 0o600 }); }
function envValue(v) {
  const s = String(v == null ? '' : v).trim();
  if (/[\x00-\x1f\x7f]/.test(s)) throw new UserError('That value has a line break or another hidden character in it.', 'Copy it again and paste it once, then click Save.');
  if (!/[\s#"']/.test(s)) return s;
  if (!s.includes('"')) return `"${s}"`;
  if (!s.includes("'")) return `'${s}'`;
  throw new UserError('That value contains both kinds of quote marks, which cannot be stored.', 'Check that you copied the right value.');
}
const setEnv = (k, v) => { ensureHome(); env.setLine(paths.env(), k, envValue(v)); };
const getIn = (o, k) => k.split('.').reduce((x, p) => (x == null ? x : x[p]), o);
const show = v => v == null ? '' : Array.isArray(v) ? v.join(', ') : v === true ? 'yes' : v === false ? 'no' : String(v);
const capNum = v => { const n = +v; if (!Number.isInteger(n) || n < 0 || n > 500) throw new UserError('Daily limits must be whole numbers from 0 to 500.', 'Fix the number in red, then click Save.'); return n; };

function siteList(s) {
  let all = {};
  try { all = require('../sites').load({ force: true, settings: s }).sites; } catch (e) { logError('sites', e); }
  const names = [...new Set([...Object.keys(all), ...Object.keys(s.sites || {}).filter(k => k !== 'extra')])];
  return names.map(n => { const a = all[n] || {}, c = (s.sites || {})[n] || {}; return { name: n, enabled: !!c.enabled, daily_cap: +c.daily_cap || 0, applies: a.applies !== false, experimental: !!a.experimental }; });
}

// ---- what the page shows (never a secret: only whether one is set) ----
function state() {
  ensureHome();
  let Q = null; try { Q = config.questionnaire(); } catch (e) { logError('questionnaire', e); }
  const ex = YAML.parse(fs.readFileSync(TEMPLATE_Q(), 'utf8')) || {}, e = readEnv(), s = config.settings(), set = v => !!v && !/^replace-/.test(v);
  let found = false; try { found = !!(Q && require('../resume/watch').active(Q)); } catch { }
  return {
    home: paths.home(), livePhrase: LIVE_PHRASE, platform: process.platform,
    about: ABOUT.map(([key, label, kind]) => ({ key, label, kind: kind || 'text', value: show(getIn(Q || {}, key)), example: show(getIn(ex, key)) })),
    resume: { current_path: show(getIn(Q || {}, 'resume.current_path')), updated_path: show(getIn(Q || {}, 'resume.updated_path')), found },
    llm: { base_url: e.LLM_BASE_URL || '', model: e.LLM_MODEL || 'auto', key_set: set(e.LLM_API_KEY) },
    email: { method: s.email.method || 'none', smtp_host: e.SMTP_HOST || 'smtp.gmail.com', smtp_port: e.SMTP_PORT || '465', smtp_user: e.SMTP_USER || '', pass_set: set(e.SMTP_PASS) },
    browser: { backend: s.browser.backend === 'chromium' ? 'chromium' : 'mcp', profile: s.browser.mcp.profile || 'Default', user_data_dir: s.browser.mcp.user_data_dir || '', token_set: set(e.PLAYWRIGHT_MCP_EXTENSION_TOKEN) },
    sites: siteList(s), daily_total_cap: +s.daily_total_cap || 0, mode: s.mode, interval_minutes: +s.interval_minutes || 30,
  };
}

// ---- the setup steps; each saves only its own settings ----
const STEPS = {
  about(b) {
    const qd = ABOUT.find(([k]) => k === b.field); if (!qd) throw new UserError('This question is not known.', 'Reload the page.');
    let v = String(b.value == null ? '' : b.value).trim().slice(0, 500);
    if (qd[2] === 'num') { v = v.replace(/,/g, ''); if (v !== '' && !Number.isFinite(+v)) throw new UserError('Please type a number, for example 30.', 'Type digits only, then click "Save and next".'); }
    if (qd[2] === 'bool' && v !== '' && !/^(y|yes|true|n|no|false)$/i.test(v)) throw new UserError('Please choose Yes, No or "Ask me each time".', 'Click one of the three choices, then "Save and next".');
    const d = qDoc(); setAnswer(d, qd[0], v, qd[2]); saveQ(d);
    return { saved: qd[0] };
  },
  resume(b) {
    const d = qDoc(), out = {};
    if (b.data != null) {
      const name = path.basename(String(b.name || 'resume')).replace(/[^\w.\- ]+/g, '_').slice(-80), ext = path.extname(name).toLowerCase();
      if (!RESUME_EXT.includes(ext)) throw new UserError('This kind of file cannot be read. Use a PDF, a Word file (.docx), a TeX or a text file.', 'Click "Choose file" and pick your resume again.');
      const buf = Buffer.from(String(b.data), 'base64');
      if (!buf.length) throw new UserError('That file is empty.', 'Choose your resume file again.');
      if (buf.length > MAX_RESUME) throw new UserError('That file is larger than 10 MB, which is too big for a resume.', 'Save a smaller PDF and choose it again.');
      const dir = paths.file('resume'); fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const dest = path.join(dir, name); fs.writeFileSync(dest, buf, { mode: 0o600 });
      d.setIn(['resume', 'current_path'], dest); out.current_path = dest;
    } else if (b.current_path != null && String(b.current_path).trim()) {
      const p = paths.expand(b.current_path);
      let ok = false; try { ok = fs.statSync(p).isFile(); } catch { }
      if (!ok) throw new UserError('No file was found at that place.', 'Check the spelling, or use "Choose file" instead.');
      if (!RESUME_EXT.includes(path.extname(p).toLowerCase())) throw new UserError('This kind of file cannot be read. Use a PDF, a Word file (.docx), a TeX or a text file.', 'Choose another file.');
      d.setIn(['resume', 'current_path'], p); out.current_path = p;
    }
    if (b.updated_path != null) d.setIn(['resume', 'updated_path'], String(b.updated_path).trim());
    saveQ(d);
    return out;
  },
  llm(b) {
    const base = String(b.base_url || '').trim();
    if (!/^https?:\/\/[^\s]+$/i.test(base)) throw new UserError('The address must start with http:// or https://, for example http://localhost:3001/v1', 'Copy the address from your FreeLLMAPI page (see the guide link on this page), then click Save.');
    envValue(b.key);   // checked before anything is written
    setEnv('LLM_BASE_URL', base); setEnv('LLM_MODEL', String(b.model || '').trim() || 'auto');
    if (String(b.key || '').trim()) setEnv('LLM_API_KEY', b.key);
    return {};
  },
  email(b) {
    const m = String(b.method || '');
    if (!['none', 'smtp', 'gmail-api'].includes(m)) throw new UserError('Choose one of the email options.', 'Click one of the choices, then Save.');
    if (m === 'smtp') {
      const user = String(b.smtp_user || '').trim(), port = String(b.smtp_port || '465').trim();
      if (!/^[^\s@]+@[^\s@]+$/.test(user)) throw new UserError('Type your full email address, for example robin@example.com.', 'Fix the email address, then click Save.');
      if (!/^\d{2,5}$/.test(port)) throw new UserError('The port must be a number, usually 465.', 'Type 465, then click Save.');
      if (!String(b.smtp_pass || '').trim() && !readEnv().SMTP_PASS) throw new UserError('Paste the app password from your email provider.', 'See "Email" in docs/GMAIL.md for how to create one, then click Save.');
      envValue(b.smtp_pass); envValue(b.smtp_host);
      setEnv('SMTP_HOST', String(b.smtp_host || '').trim() || 'smtp.gmail.com'); setEnv('SMTP_PORT', port); setEnv('SMTP_USER', user);
      if (String(b.smtp_pass || '').trim()) setEnv('SMTP_PASS', String(b.smtp_pass).replace(/\s+/g, ''));
    }
    editSettings(d => d.setIn(['email', 'method'], m));
    return m === 'gmail-api' ? { note: 'The Gmail API needs a Google Cloud client of your own: follow docs/GMAIL.md, then run "autoapply gmail connect" once.' } : {};
  },
  browser(b) {
    const be = b.backend === 'chromium' ? 'chromium' : 'mcp', prof = String(b.profile || '').trim();
    if (be === 'mcp') {
      if (!prof) throw new UserError('Type the Chrome profile folder name, for example Default or Profile 2.', 'See step 4 of the help on this page.');
      if (/[\\/]/.test(prof)) throw new UserError('Type only the last part of the Profile Path (for example Profile 2), not the whole path.', 'See step 4 of the help on this page.');
      envValue(b.token);
    }
    editSettings(d => {
      d.setIn(['browser', 'backend'], be);
      if (be === 'mcp') { d.setIn(['browser', 'mcp', 'profile'], prof); d.setIn(['browser', 'mcp', 'user_data_dir'], String(b.user_data_dir || '').trim()); }
    });
    if (be === 'mcp' && String(b.token || '').trim()) setEnv('PLAYWRIGHT_MCP_EXTENSION_TOKEN', b.token);
    if (be === 'chromium') {   // what `autoapply setup` does: the tool's own profile folder, created once (kept if it exists)
      let dir;
      try { dir = require('../browser/profile').create(config.settings().browser.profile_dir).dir; }
      catch (e) { logError('browser profile', e); throw new UserError(`The browser profile could not be created: ${e.message}.`, 'Set browser.profile_dir in settings.yaml to an empty folder of its own (or leave it empty), then click Save again.'); }
      return { note: `The tool's own browser profile is ready: ${dir}. Log in to your job sites in it once with "autoapply login <site>".` };
    }
    return {};
  },
  sites(b) {
    const names = siteList(config.settings()).map(x => x.name), want = Object.entries(b.sites || {});
    for (const [n, v] of want) { if (!names.includes(n)) throw new UserError(`There is no site called "${n}".`, 'Reload the page.'); capNum(v && v.daily_cap); }
    const total = b.daily_total_cap != null ? capNum(b.daily_total_cap) : null;
    editSettings(d => {
      for (const [n, v] of want) { d.setIn(['sites', n, 'enabled'], !!v.enabled); d.setIn(['sites', n, 'daily_cap'], capNum(v.daily_cap)); }
      if (total != null) d.setIn(['daily_total_cap'], total);
    });
    return {};
  },
  mode(b) {
    if (b.mode === 'live') {
      if (String(b.confirm || '').trim().toLowerCase() !== LIVE_PHRASE) throw new UserError(`Live mode was NOT turned on. To turn it on, type exactly: ${LIVE_PHRASE}`, 'Or keep "Practice (dry run)", which never submits anything.');
    } else if (b.mode !== 'dry-run') throw new UserError('Choose Practice or Live.', 'Click one of the two choices, then Save.');
    editSettings(d => d.setIn(['mode'], b.mode));
    return { mode: b.mode };
  },
};

// ---- status ----
const KIND = { SUBMITTED: 'Applied', DRY_RUN: 'Practice run (filled, not sent)', NEEDS_YOU: 'Stopped, needs you', SKIPPED: 'Skipped', NOTIFY: 'Notification' };
// a notification is logged as "<title>: <whole message>"; the page shows only the title (the lists below hold the details)
function lastText(e) {
  if (e.kind !== 'NOTIFY') return e.text || '';
  const title = String(e.text || '').split(': ')[0], m = title.match(/^(\d+) job\(s\) need you$/);
  return m ? `${m[1]} job${+m[1] === 1 ? ' needs' : 's need'} you: see Questions and Apply later below` : title;
}
async function status(bg) {
  const ev = store.events({ days: 7 }), today = store.stamp().day, n = (k, day) => ev.filter(x => x.kind === k && (!day || x.day === day)).length;
  const last = ev[ev.length - 1], Q = require('../answers/questions'), needs = require('../needs-you');
  let background = { on: false }; try { background = await bg.status(); } catch (e) { logError('background status', e); }
  return {
    mode: config.settings().mode,
    last: last ? { day: last.day, time: last.time, what: KIND[last.kind] || last.kind, site: last.kind === 'NOTIFY' ? '' : last.site || '', text: lastText(last) } : null,
    applied_today: n('SUBMITTED', today), applied_week: n('SUBMITTED'), practice_today: n('DRY_RUN', today),
    questions: Q.pending().map(e => ({ key: e.key, q: e.q, from_resume: e.source === 'resume', jobs: (e.jobs || []).slice(0, 2).map(j => `${j.site} ${j.company} ${j.title}`.trim()) })),
    needs: require('../needs-you').list().map(x => ({ site: x.site, company: x.company, title: x.title, why: x.why, url: x.url, at: x.at })),
    background,
  };
}

// ---- doctor, in plain words ----
const CLI = path.join(paths.REPO, 'bin', 'autoapply.js');
function runDoctorCli() {
  const childEnv = { ...process.env };
  for (const k of Object.keys(readEnv())) delete childEnv[k];   // the child reads the current .env itself (saved on this page)
  return new Promise(res => cp.execFile(process.execPath, [CLI, 'doctor'], { timeout: 180e3, env: childEnv, windowsHide: true, maxBuffer: 1 << 20 },
    (e, stdout, stderr) => res({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || '') })));
}
const NEXT = [
  [/^Node/, 'Install Node.js 20 or newer (docs/START-HERE.md), then start again.'],
  [/questionnaire/i, 'Open Set up > "About you".'], [/resume/i, 'Open Set up > "Your resume".'],
  [/^LLM/, 'Open Set up > "AI service".'], [/browser|playwright|Chrome/i, 'Open Set up > "Browser".'],
  [/^sites/, 'Open Set up > "Job sites".'], [/email|Gmail|SMTP|IMAP/i, 'Open Set up > "Email".'],
];
function plainDoctor(stdout) {
  return String(stdout).split(/\r?\n/).map(l => l.match(/^(OK|FIX)\s+(.*)$/)).filter(Boolean)
    .map(([, s, text]) => ({ ok: s === 'OK', text, next: s === 'OK' ? '' : ((NEXT.find(([re]) => re.test(text)) || [])[1] || 'See docs/START-HERE.md.') }));
}

// ---- the server ----
function openUrl(url, platform = process.platform) {
  const [cmd, args] = platform === 'win32' ? ['rundll32', ['url.dll,FileProtocolHandler', url]] : platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { const c = cp.spawn(cmd, args, { detached: true, stdio: 'ignore', windowsHide: true }); c.on('error', () => { }); c.unref(); } catch { }
}
const SECURITY = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY' };
const CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; form-action 'none'; frame-ancestors 'none'; base-uri 'none'";
function send(res, code, body, type = 'application/json; charset=utf-8', extra = {}) {
  res.writeHead(code, { ...SECURITY, 'Content-Type': type, ...extra });
  res.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}
function readBody(req) {
  return new Promise((res, rej) => {
    const chunks = []; let n = 0;
    req.on('data', c => { n += c.length; if (n > MAX_BODY) { rej(new UserError('That is too big to send (more than 15 MB).', 'Choose a smaller file.')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { res(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch { rej(new UserError('The page sent something unexpected.', 'Reload the page and try again.')); } });
    req.on('error', rej);
  });
}

/** Starts the page. Resolves { url, key, port, close() }. exec/platform: for the background switch (tests); doctor: replaces the doctor run (tests). */
function start({ port = 0, openBrowser = false, exec, platform, doctor = runDoctorCli } = {}) {
  ensureHome();
  const key = crypto.randomBytes(24).toString('hex'), keyBuf = Buffer.from(key);
  const bgOpt = { ...(exec ? { exec } : {}), ...(platform ? { platform } : {}) }, B = require('../background');
  const bg = { status: () => B.status(bgOpt), enable: o => B.enable({ ...o, ...bgOpt }), disable: () => B.disable(bgOpt) };
  let bound = 0;
  const keyOk = k => { const b = Buffer.from(String(k || '')); return b.length === keyBuf.length && crypto.timingSafeEqual(b, keyBuf); };

  async function api(route, b) {
    if (route === 'state') return state();
    if (route === 'status') return status(bg);
    if (route === 'save') { const f = STEPS[b.step]; if (!f) throw new UserError('Unknown setup step.', 'Reload the page.'); return { ok: true, ...f(b) }; }
    if (route === 'answer') {
      const Q = require('../answers/questions');
      if (!b.skip && !String(b.text || '').trim()) throw new UserError('Type an answer first, or click "Never ask".', '');
      try { Q.answer(String(b.key || ''), b.skip ? '' : String(b.text), { skip: !!b.skip }); } catch (e) { throw new UserError('That question is no longer waiting (maybe it was answered already).', 'Click "Refresh".'); }
      return { ok: true };
    }
    if (route === 'needs-done') { require('../needs-you').done(String(b.url || '')); return { ok: true }; }
    if (route === 'background') {
      try { return { ok: true, ...(b.on ? await bg.enable({ minutes: config.settings().interval_minutes }) : await bg.disable()) }; }
      catch (e) {
        logError('background', e, [key]);
        throw new UserError(`The background run could not be turned ${b.on ? 'on' : 'off'}. Your computer said: ${String((e.stderr || e.message || '')).trim().split('\n')[0].slice(0, 200) || 'no reason given'}.`,
          'Open the log for details, and see "Running in the background" in docs/START-HERE.md.');
      }
    }
    if (route === 'doctor') {
      const r = await doctor(), items = plainDoctor(r.stdout);
      if (!items.length) { logError('doctor', Object.assign(Error(`doctor exited ${r.code}`), { stderr: r.stderr }), [key]); throw new UserError('The check could not run.', 'Open the log for details, and check that you started the tool with the Start file (docs/START-HERE.md).'); }
      return { ok: true, items };
    }
    return null;
  }

  async function handle(req, res) {
    const host = String(req.headers.host || '');
    if (host !== `127.0.0.1:${bound}` && host !== `localhost:${bound}`) return send(res, 403, 'Forbidden', 'text/plain; charset=utf-8');
    const u = new URL(req.url, 'http://127.0.0.1');
    if (!keyOk(req.headers['x-key'] || u.searchParams.get('key'))) return send(res, 403, 'This page only opens with the link shown in the auto-job-optimus Start window. Close this tab and use that link.', 'text/plain; charset=utf-8');
    if (req.method === 'GET') {
      if (u.pathname === '/') return send(res, 200, fs.readFileSync(path.join(__dirname, 'page.html'), 'utf8').replace('src="app.js"', `src="app.js?key=${key}"`), 'text/html; charset=utf-8', { 'Content-Security-Policy': CSP });
      if (u.pathname === '/app.js') return send(res, 200, fs.readFileSync(path.join(__dirname, 'app.js'), 'utf8'), 'text/javascript; charset=utf-8');
      if (u.pathname === '/log') { let t = ''; try { t = fs.readFileSync(logFile(), 'utf8'); } catch { } return send(res, 200, redact(t, [key]).slice(-200000) || 'The log is empty: nothing went wrong yet.', 'text/plain; charset=utf-8'); }
      const m = u.pathname.match(/^\/docs\/([A-Za-z-]+\.md)$/);
      if (m && DOCS.includes(m[1])) { let t; try { t = fs.readFileSync(path.join(paths.REPO, 'docs', m[1]), 'utf8'); } catch { t = 'This guide is missing.'; } return send(res, 200, t, 'text/plain; charset=utf-8'); }
      if (u.pathname === '/api/state' || u.pathname === '/api/status') return send(res, 200, await api(u.pathname.slice(5), {}));
      return send(res, 404, 'Not found', 'text/plain; charset=utf-8');
    }
    if (req.method !== 'POST' || !u.pathname.startsWith('/api/')) return send(res, 405, 'Not allowed', 'text/plain; charset=utf-8');
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) return send(res, 415, 'JSON only', 'text/plain; charset=utf-8');
    let b = {};
    try {
      b = await readBody(req);
      const r = await api(u.pathname.slice(5), b);
      return r == null ? send(res, 404, { error: 'Not found' }) : send(res, 200, r);
    } catch (e) {
      const secrets = [key, b.key, b.token, b.smtp_pass].filter(x => typeof x === 'string');
      if (e && e.user) { logError(`${u.pathname} (shown to you)`, e.message, secrets); return send(res, 400, { error: redact(e.message, secrets), next: e.next, log: true }); }
      logError(u.pathname, e, secrets);
      return send(res, 500, { error: 'Something went wrong. Nothing you saved before was lost.', next: 'Click the button again. If it happens again, open the log (link below) and include it when you ask for help.', log: true });
    }
  }

  const server = http.createServer((req, res) => handle(req, res).catch(e => { logError('server', e, [key]); try { send(res, 500, { error: 'Something went wrong.', next: 'Reload the page.', log: true }); } catch { } }));
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      bound = server.address().port;
      const url = `http://127.0.0.1:${bound}/?key=${key}`;
      if (openBrowser) openUrl(url);
      resolve({ server, url, key, port: bound, close: () => new Promise(r => server.close(() => r())) });
    });
  });
}
module.exports = { start, state, plainDoctor, blank, LIVE_PHRASE, UserError };
