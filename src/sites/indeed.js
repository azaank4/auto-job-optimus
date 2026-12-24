'use strict';
// Indeed Apply (EXPERIMENTAL: Indeed shows verification pages to automated browsers more often than other sites).
// - searches your keywords with Indeed's "Easily apply" filter, last day, newest first (INDEED_DOMAIN in .env, default in.indeed.com);
// - opens each job the way a person does (clicks its card; the job shows in the side pane), checks it against your preferences;
// - Indeed's own apply form (smartapply.indeed.com) is filled step by step from your answers with the shared form filler; your resume
//   file is uploaded when the form asks for one; a CAPTCHA or an uncovered question stops the job (needs you).
// - dry run: every step is filled and Continue pressed, never Submit.
const rules = require('../rules');
const { sleep, jitter } = require('../browser/session');
const C = require('./common');

const HOST = /(^|\.)indeed\.(com|co\.in|co\.uk|ca|com\.au)$/;
const domain = () => process.env.INDEED_DOMAIN || 'in.indeed.com';
const searchUrl = (q, l) => `https://${domain()}/jobs?q=${encodeURIComponent(q)}${l ? '&l=' + encodeURIComponent(l) : ''}&fromage=1&sort=date&sc=0kf%3Aattr%28DSQF7%29%3B`;
const BUTTONS = { submit: '^submit (your )?application$', review: '^review your application$', next: '^(continue|next)$' };

function pageKeys() {
  const ks = new Set();
  for (const el of document.querySelectorAll('[data-jk]')) { const v = el.getAttribute('data-jk'); if (/^[0-9a-f]{16}$/.test(v || '')) ks.add(v); }
  for (const a of document.querySelectorAll('a[href*="jk="]')) { const m = /[?&]jk=([0-9a-f]{16})/.exec(a.href); if (m) ks.add(m[1]); }
  return { keys: [...ks].slice(0, 30), signedOut: !!document.querySelector('a[href*="account/login"]') && !document.querySelector('[data-gnav-element-name="AccountMenu"], #AccountMenu'), check: /additional verification required|verify you are human/i.test(document.body.innerText.slice(0, 2000)) };
}
function pageClickCard(jk) { const a = document.querySelector(`a[data-jk="${jk}"], [data-jk="${jk}"] a, a[href*="jk=${jk}"]`); if (!a) return false; a.scrollIntoView({ block: 'center' }); a.click(); return true; }
function pageJob() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), vj = document.querySelector('[data-testid="viewjob-main-content"]') || document, vq = s => vj.querySelector(s);
  const title = t((vq('[data-testid="vj-job-title"], [data-testid="jobsearch-JobInfoHeader-title"], h2.jobsearch-JobInfoHeader-title') || {}).innerText).replace(/\s*- job post$/i, '');
  const company = t((vq('[data-testid="company-name"], [data-testid="inlineHeader-companyName"], [data-company-name]') || {}).innerText).split(/\s*[·•]\s*/)[0];
  const desc = t((vq('#jobDescriptionText, [data-testid="jobDescriptionText"]') || {}).innerText).slice(0, 15000);
  const ia = vq('[data-testid="viewjob-apply"], [data-testid="primary-apply-action"] button, #indeedApplyButton, button[id*="indeedApply"]') || [...document.querySelectorAll('button, a')].find(b => b.getClientRects().length && /^(apply with indeed|apply now|easily apply)$/i.test(t(b.innerText)));
  return { title, company, desc, indeedApply: !!ia, applied: /You applied|Applied on/i.test(t(document.body.innerText).slice(0, 5000)), check: /additional verification required|verify you are human|captcha/i.test(t(document.body.innerText).slice(0, 2000)) };
}
function pageClickApply() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim();
  const b = document.querySelector('[data-testid="viewjob-main-content"] [data-testid="viewjob-apply"], [data-testid="primary-apply-action"] button, #indeedApplyButton, button[id*="indeedApply"]') || [...document.querySelectorAll('button, a')].find(x => x.getClientRects().length && /^(apply with indeed|apply now|easily apply)$/i.test(t(x.innerText)));
  if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true;
}
function pageDone() { return /your application has been submitted|application (was |has been )?submitted|we.ve (sent|received) your application/i.test((document.body.innerText || '').slice(0, 4000)); }
function pageCaptcha() { return [...document.querySelectorAll('iframe[src*="hcaptcha"], iframe[src*="recaptcha/api2/anchor"], iframe[src*="challenges.cloudflare"]')].some(e => e.getClientRects().length); }

async function formTab(S) {
  for (let i = 0; i < 8; i++) {
    const f = (await S.pages()).filter(p => /smartapply\.indeed\.com|indeedapply/.test(p.url())).pop();
    if (f) { try { await f.waitForLoadState('domcontentloaded', { timeout: 15000 }); } catch { } await sleep(2000); return f; }
    await sleep(2500);
  }
  return null;
}
async function closeForms(S) {
  for (const p of (await S.pages()).filter(p => /smartapply\.indeed\.com|indeedapply/.test(p.url()))) {
    if (p.on) p.on('dialog', d => d.accept().catch(() => { }));
    try { if ((await S.pages()).length > 1) await S.closeTab(p); else await p.goBack({ timeout: 10000 }); } catch { }
  }
}

async function pass(S, ctx) {
  const r = C.newResult('indeed', ctx.dry), seen = C.seenFor('indeed', ctx.dry), prefs = ctx.prefs || {};
  const page = await S.tab(HOST);
  const left = () => ctx.max - r.submitted.length - r.dryRuns.length;
  let forms = ctx.max * 2 + 2;
  for (const q of [...(prefs.search_keywords || prefs.roles || [])].sort(() => Math.random() - 0.5)) {
    if (left() <= 0 || forms <= 0 || Date.now() > ctx.deadline) break;
    await S.goto(page, searchUrl(q, prefs.search_location), 4000);
    const s = await S.eval(page, pageKeys);
    if (s.check) { r.needsYou.push({ title: '', company: '', url: `https://${domain()}`, why: 'Indeed asks for verification: solve it with `autoapply login indeed`' }); break; }
    if (s.signedOut) { r.needsYou.push({ title: '', company: '', url: `https://${domain()}`, why: 'Indeed looks signed out in the agent profile: run `autoapply login indeed`' }); break; }
    r.notes.push(`search "${q}": ${s.keys.length} jobs`);
    for (const k of s.keys.slice(0, 20)) {
      if (left() <= 0 || forms <= 0 || Date.now() > ctx.deadline) break;
      if (C.handled(seen.get(k), ctx.A)) { C.skip(r, 'seen before'); continue; }
      await jitter(3000, 7000);
      if (!await S.eval(page, pageClickCard, k)) { C.skip(r, 'card not found'); continue; }
      let j = null; for (let i = 0; i < 5; i++) { await sleep(2000); j = await S.eval(page, pageJob); if (j && (j.title || j.check)) break; }
      if (j && j.check) { r.needsYou.push({ title: '', company: '', url: `https://${domain()}`, why: 'Indeed asks for verification: solve it with `autoapply login indeed`' }); return r; }
      if (!j || !j.title) { C.skip(r, 'unreadable'); continue; }
      j.url = `https://${domain()}/viewjob?jk=${k}`;
      const fit = rules.check(j, prefs);
      if (!fit.ok || j.applied || !j.indeedApply) { C.skip(r, j.applied ? 'applied before' : !fit.ok ? fit.why : 'company-site apply'); seen.mark(k, 'skip'); continue; }
      await closeForms(S);
      if (!await S.eval(page, pageClickApply)) { C.skip(r, 'apply button not clickable'); continue; }
      const f = await formTab(S); if (!f) { C.skip(r, 'form did not open'); continue; }
      forms--; r.tried++;
      let out;
      if (await S.eval(f, pageCaptcha)) out = { status: 'stopped', why: 'Indeed shows a CAPTCHA on the form (not solved)' };
      else out = await C.runSteps(S, f, { A: ctx.A, dry: ctx.dry, resumeFile: ctx.resumeFile, root: 'main, form, [role="main"]', buttons: BUTTONS, maxSteps: 12, confirm: p => S.eval(p, pageDone) });
      C.record(r, seen, k, j, out, ctx);
      await closeForms(S);
      await jitter(6000, 14000);
    }
  }
  return r;
}
module.exports = { name: 'indeed', host: HOST, applies: true, experimental: true, loginUrl: 'https://secure.indeed.com/auth', pass, searchUrl };
