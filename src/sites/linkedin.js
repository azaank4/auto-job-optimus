'use strict';
// LinkedIn Easy Apply.
// - searches your keywords (preferences.search_keywords), jobs posted in the last 24 hours, Easy Apply only, newest first;
// - opens each job by its id, checks it against your preferences (src/rules.js), skips what does not fit or was applied to before;
// - fills the Easy Apply form only from your answers; an unknown required question, a validation error, a test or a CAPTCHA stops
//   that job (it goes to your "needs you" list) and the form is discarded; SUBMITTED only after LinkedIn shows "Application sent";
// - dry run: fills every step, stops before "Submit application" and discards the form.
// Jobs from your LinkedIn job-alert emails (src/email/alerts.js) are tried first. Works in its own tab; never messages anyone.
const rules = require('../rules');
const { sleep, jitter } = require('../browser/session');
const C = require('./common');

const HOST = /(^|\.)linkedin\.com$/;
const searchUrl = (kw, loc) => `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(kw)}&f_TPR=r86400&sortBy=DD&f_AL=true${loc ? '&location=' + encodeURIComponent(loc) : ''}`;

// ---- run IN THE PAGE ----
function pageJobIds() {
  const ids = new Set();
  for (const el of document.querySelectorAll('[data-job-id],[data-occludable-job-id]')) { const v = el.getAttribute('data-job-id') || el.getAttribute('data-occludable-job-id'); if (/^\d{6,}$/.test(v || '')) ids.add(v); }
  for (const m of document.documentElement.innerHTML.matchAll(/(?:\/jobs\/view\/|jobPosting:|currentJobId=)(\d{8,})/g)) ids.add(m[1]);
  const signedOut = /^(login|sign in)\b/i.test(document.title) || (!document.querySelector('#global-nav, .global-nav') && !!document.querySelector('a[href*="/login"]'));
  const none = /no matching jobs found|no jobs found|try a different search/i.test((document.body || {}).innerText || '');
  return { ids: [...ids].slice(0, 40), signedOut, none };
}
function pageReadJob() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), q = sel => document.querySelector(sel);
  const dt = t(document.title).replace(/^\(\d+\)\s*/, '').split(' | ');
  const title = t((q('.job-details-jobs-unified-top-card__job-title h1, .job-details-jobs-unified-top-card__job-title, .jobs-unified-top-card__job-title, main h1, h1') || {}).innerText) || (dt.length >= 3 ? dt[0] : '');
  const compEl = q('.job-details-jobs-unified-top-card__company-name a, .job-details-jobs-unified-top-card__company-name, .jobs-unified-top-card__company-name') || [...document.querySelectorAll('a[href*="/company/"]')].find(a => t(a.innerText));
  const company = t(compEl && compEl.innerText) || (dt.length >= 3 ? dt[1] : '');
  const aboutH = [...document.querySelectorAll('h2,h3')].find(h => /about the job/i.test(h.innerText));
  const desc = t((aboutH && aboutH.parentElement && aboutH.parentElement.innerText) || (q('#job-details, .jobs-description, [class*="jobs-description"]') || {}).innerText || (q('main') || document.body).innerText).slice(0, 15000);
  const okBtn = x => /easy apply/i.test((t(x.innerText).length <= 40 ? t(x.innerText) : '') + ' ' + (x.getAttribute('aria-label') || '')) && !/filter/i.test(x.getAttribute('aria-label') || '') && !x.matches('[aria-pressed], [aria-checked], [role="radio"], [role="checkbox"], [role="switch"], [role="option"]') && !x.closest('[aria-label*="filter" i], [class*="filter" i], [role="toolbar"], [role="search"], nav, fieldset');
  const easy = [...document.querySelectorAll('button, a, [role="button"]')].find(okBtn);
  const body = t(document.body.innerText).slice(0, 20000);
  return { title, company, desc, easyApply: !!easy, applied: /\bApplied \d+ \w+ ago\b|Application submitted|You applied/i.test(body), captcha: /captcha|security verification|are you a robot/i.test(body),
    signedOut: /^(login|sign in)\b/i.test(document.title) || (!document.querySelector('#global-nav, .global-nav') && !!document.querySelector('a[href*="/login"], a[href*="/signup"]')) };
}
function pageClickEasyApply() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim();
  const all = [...document.querySelectorAll('button, a, [role="button"]')].filter(x => /easy apply/i.test((t(x.innerText).length <= 40 ? t(x.innerText) : '') + ' ' + (x.getAttribute('aria-label') || '')) && !/filter/i.test(x.getAttribute('aria-label') || '') && x.getClientRects().length > 0 && !x.matches('[aria-pressed], [aria-checked], [role="radio"], [role="checkbox"], [role="switch"], [role="option"]') && !x.closest('[aria-label*="filter" i], [class*="filter" i], [role="toolbar"], [role="search"], nav, fieldset'));
  const b = all.find(x => x.tagName === 'BUTTON') || all[0];
  if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true;
}
// LinkedIn draws the form in several ways: a modal, a dialog inside a shadow root or a frame, or (the newer apply flow) a plain form
// on the /apply/ page with no dialog around it. The real test on Windows (25 Dec 2026) met one this check did not see.
function pageDialogOpen() {
  const R = () => { const out = [document], walk = r => { for (const e of r.querySelectorAll('*')) if (e.shadowRoot) { out.push(e.shadowRoot); walk(e.shadowRoot); } };
    walk(document); for (const f of document.querySelectorAll('iframe')) { try { if (f.contentDocument) out.push(f.contentDocument); } catch { } } return out; };
  const QA = sel => R().flatMap(r => [...r.querySelectorAll(sel)]), vis = d => d.getClientRects().length > 0;
  const FORMY = /apply to|contact info|resume|additional questions|review your application|work experience|screening|submit application/i;
  if (QA('.jobs-easy-apply-modal, .jobs-easy-apply-content').some(vis)) return true;
  if (QA('[role="dialog"], [role="alertdialog"], dialog').some(d => vis(d) && FORMY.test(d.innerText || ''))) return true;
  const next = QA('button').some(b => vis(b) && /^(next|review|submit application|continue to next step)\b/i.test(((b.innerText || b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '')).replace(/\s+/g, ' ').trim()));
  return next && /\/apply(\/|$)/.test(location.pathname) && QA('input, select, textarea').some(vis);
}
// what the page showed when the form did not open: for the "needs you" note, so the next fix does not need a guess
function pageApplyDiag() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), vis = d => d.getClientRects().length > 0;
  // the site's own navigation (skip links, top bar) says nothing about the job: leave it out
  const nav = b => b.closest('header, nav, footer, [role="navigation"], [role="banner"]') || /^skip to /i.test(t(b.innerText));
  const buttons = [...new Set([...document.querySelectorAll('button, a[role="button"]')].filter(b => vis(b) && !nav(b)).map(b => t(b.innerText)).filter(x => x && x.length <= 30))].slice(0, 8);
  // a job that is closed or already applied to shows it in plain text
  const state = (t(document.body.innerText).match(/no longer accepting applications|applied \d+ \w+ ago|application submitted|job is closed/i) || [])[0];
  return `page ${location.pathname.slice(0, 50)}; ${state ? 'page says: ' + state + '; ' : ''}buttons: ${buttons.join(' / ') || 'none'}`;
}
function pageSent() { return /application (was )?sent|your application was sent|application submitted/i.test(document.body.innerText || ''); }
function pageDiscard() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim();
  const close = [...document.querySelectorAll('button')].find(b => /^dismiss$|^done$/i.test(t(b.getAttribute('aria-label') || b.innerText))); if (close) close.click();
  setTimeout(() => { const d = [...document.querySelectorAll('button')].find(b => /^discard$/i.test(t(b.innerText))); if (d) d.click(); }, 800);
  return true;
}

// ---- node side ----
async function applyOne(S, page, id, ctx) {
  let open = false;
  if (await S.eval(page, pageClickEasyApply)) for (let i = 0; i < 6 && !open; i++) { await sleep(2000); open = await S.eval(page, pageDialogOpen); }
  if (!open) {   // LinkedIn's own apply address opens the same form when the button is not visible
    await S.goto(page, `https://www.linkedin.com/jobs/view/${id}/apply/?openSDUIApplyFlow=true`, 3500);
    for (let i = 0; i < 6 && !open; i++) { open = await S.eval(page, pageDialogOpen); if (!open) await sleep(2500); }
    if (!open) return { status: 'stopped', why: 'the Easy Apply form did not open (' + String(await S.eval(page, pageApplyDiag).catch(() => '')).slice(0, 200) + ')' };
  }
  return C.runSteps(S, page, {
    A: ctx.A, dry: ctx.dry, resumeFile: ctx.resumeFile, root: '.jobs-easy-apply-modal, .jobs-easy-apply-content, [role="dialog"]',
    confirm: p => S.eval(p, pageSent), discard: p => S.eval(p, pageDiscard),
  });
}

async function pass(S, ctx) {
  const r = C.newResult('linkedin', ctx.dry), seen = C.seenFor('linkedin', ctx.dry), prefs = ctx.prefs || {};
  const page = await S.tab(HOST);
  const left = () => ctx.max - r.submitted.length - r.dryRuns.length;
  const tryId = async id => {
    if (left() <= 0 || Date.now() > ctx.deadline) return 'stop';
    const v = seen.get(id); if (C.handled(v, ctx.A)) { C.skip(r, 'seen before'); return; }
    await S.goto(page, `https://www.linkedin.com/jobs/view/${id}/`, 3500);
    const job = await S.eval(page, pageReadJob); job.url = `https://www.linkedin.com/jobs/view/${id}/`;
    if (job.signedOut) { r.needsYou.push({ title: '', company: '', url: 'https://www.linkedin.com/login', why: 'LinkedIn looks signed out in the agent profile: run `autoapply login linkedin`' }); return 'stop'; }
    if (job.captcha) { r.needsYou.push({ title: job.title, company: job.company, url: job.url, why: 'LinkedIn shows a security check: solve it with `autoapply login linkedin`' }); return 'stop'; }
    if (!job.title) { C.skip(r, 'page unreadable'); return; }
    if (job.applied) { C.skip(r, 'applied before'); seen.mark(id, 'applied before'); return; }
    if (!job.easyApply) { C.skip(r, 'no Easy Apply'); seen.mark(id, 'no easy apply'); return; }
    const fit = rules.check(job, prefs); if (!fit.ok) { C.skip(r, fit.why); seen.mark(id, 'skip'); return; }
    r.tried++;
    const out = await applyOne(S, page, id, ctx);
    C.record(r, seen, id, job, out, ctx);
    await jitter(6000, 14000);
  };
  // 1. jobs from your alert emails, 2. jobs stopped on questions your answers now cover, 3. searches
  const fromAlerts = (ctx.alertIds || []).filter(x => /^\d{6,12}$/.test(x)).slice(0, 5);
  const retry = Object.entries(seen.all()).filter(([, v]) => C.retryable(v, ctx.A)).map(([id]) => id).slice(0, 5);
  for (const id of [...fromAlerts, ...retry]) if (await tryId(id) === 'stop') return r;
  const kws = [...(prefs.search_keywords || prefs.roles || [])].sort(() => Math.random() - 0.5).slice(0, 4);
  if (!kws.length) r.notes.push('no search keywords in the questionnaire (preferences.search_keywords)');
  for (const kw of kws) {
    if (left() <= 0 || Date.now() > ctx.deadline) break;
    await S.goto(page, searchUrl(kw, prefs.search_location), 4000);
    // the result list arrives a few seconds after the page (real test on Windows, 25 Dec 2026: read too early, "0 jobs"):
    // read again every 3 s, up to about 20 s, until there are jobs, LinkedIn says there are none, or it is signed out
    let s = await S.eval(page, pageJobIds);
    for (let i = 0; i < 6 && !s.ids.length && !s.none && !s.signedOut; i++) { await sleep(3000); s = await S.eval(page, pageJobIds); }
    if (s.signedOut) { r.needsYou.push({ title: '', company: '', url: 'https://www.linkedin.com/login', why: 'LinkedIn looks signed out in the agent profile: run `autoapply login linkedin`' }); break; }
    r.notes.push(`search "${kw}": ${s.ids.length} jobs`);
    for (const id of s.ids) if (await tryId(id) === 'stop') return r;
  }
  return r;
}
module.exports = { name: 'linkedin', host: HOST, applies: true, experimental: false, loginUrl: 'https://www.linkedin.com/login', pass, searchUrl, pageReadJob, pageJobIds, pageSent, pageDialogOpen, pageApplyDiag };
