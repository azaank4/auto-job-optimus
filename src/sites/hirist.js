'use strict';
// Hirist (EXPERIMENTAL): tech jobs in India.
// - newest jobs (sort=date) of the Hirist categories you set (HIRIST_CATEGORIES in .env, comma separated, e.g. "python,data-science";
//   default: derived from your search keywords), pages 1-3; each job page is checked against your preferences;
// - only Hirist's own Apply button; SUBMITTED only when Hirist shows the job as applied. Its screening page after Apply is answered
//   from your answers and sent with its own "Submit Application" (its optional audio/video step is skipped); a mandatory question your
//   answers do not cover stops the job (needs you).
// - dry run: on Hirist pressing Apply can send the application at once, so a dry run only reads and checks jobs.
const rules = require('../rules');
const { sleep, jitter, inject } = require('../browser/session');
const C = require('./common');

const HOST = /(^|\.)hirist\.(tech|com)$/;
const cats = prefs => (process.env.HIRIST_CATEGORIES ? process.env.HIRIST_CATEGORIES.split(',') : (prefs.search_keywords || prefs.roles || []))
  .map(k => String(k).toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')).filter(Boolean);
const searchUrl = (cat, maxYears, pg = 1) => `https://www.hirist.tech/k/${cat}-jobs?minexp=0&maxexp=${maxYears != null ? maxYears : 30}&sort=date${pg > 1 ? '&page=' + pg : ''}`;

function pageList() {
  const seen = new Set(), out = [];
  for (const a of document.querySelectorAll('a[href*="/j/"]')) { const h = a.href.split('?')[0]; if (!seen.has(h)) { seen.add(h); out.push(h); } }
  return out.slice(0, 25);
}
function pageRead() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), body = t(document.body.innerText);
  const btns = [...document.querySelectorAll('button')].filter(b => b.getClientRects().length && /^(apply|applied|apply now)$/i.test(t(b.innerText)));
  let ld = {}; for (const sc of document.querySelectorAll('script[type="application/ld+json"]')) { try { const j = JSON.parse(sc.textContent); for (const x of [].concat(j['@graph'] || j)) if (x && /JobPosting/i.test([].concat(x['@type']).join(' '))) ld = x; } catch { } }
  const company = t((document.querySelector('[class*="companyName" i], [class*="company" i] a') || {}).innerText).slice(0, 80) || t(((ld.hiringOrganization || {}).name) || '').slice(0, 80);
  return { title: t((document.querySelector('h1') || {}).innerText).slice(0, 140), company, desc: body.slice(0, 15000),
    canApply: btns.some(b => /^apply/i.test(t(b.innerText)) && !b.disabled), applied: btns.some(b => /^applied$/i.test(t(b.innerText))) || /\byou have (already )?applied\b/i.test(body.slice(0, 5000)),
    loggedOut: /\b(login|log in|sign in) to apply\b/i.test(body), captcha: /captcha|are you a robot/i.test(body) };
}
function pageApply() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim();
  const b = [...document.querySelectorAll('button')].filter(x => x.getClientRects().length && /^apply( now)?$/i.test(t(x.innerText)) && !x.disabled)[0];
  if (!b) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true;
}
function pageAfter() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), body = t(document.body.innerText);
  const done = [...document.querySelectorAll('button')].some(b => b.getClientRects().length && /^applied$/i.test(t(b.innerText))) || /successfully applied|application (has been )?(sent|submitted|successful)|you have applied/i.test(body) || /^\/job\/applied\b/.test(location.pathname);
  return { done, screening: !done && /\/screening\b/.test(location.pathname) || !!document.querySelector('.jobseeker-screening-container') };
}
// Hirist's own screening form: radios, pills, check boxes, text areas and number boxes in .screening-question-container blocks
const pageScreenFill = inject(async function pageScreenFill(A) {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), wait = ms => new Promise(r => setTimeout(r, ms));
  const box = document.querySelector('.jobseeker-screening-container');
  if (!box) return { error: 'the screening form is not on the page' };
  if (!box.querySelectorAll('.screening-question-container').length) return { loading: true };
  const answer = __ANSWERS__(A || {});
  const setVal = (el, v) => { const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); for (const ev of ['input', 'change', 'blur']) el.dispatchEvent(new Event(ev, { bubbles: true })); };
  const filled = [], unknown = [], asked = [];
  for (const qc of box.querySelectorAll('.screening-question-container')) {
    const qt = qc.querySelector('.question-text'), qn = qt && qt.querySelector('.question-num');
    const q = t((qt && qt.innerText) || '').replace(qn ? t(qn.innerText) : /^$/, '').replace(/^\d+\.\s*/, '').replace(/\s*\*\s*$/, '').trim();
    if (!q) continue;
    const mandatory = !!qc.querySelector('.mandatory-question');
    const labelOf = el => t(((el.id && qc.querySelector(`label[for="${CSS.escape(el.id)}"]`)) || el.closest('label') || {}).innerText || el.value || '');
    const pills = [...qc.querySelectorAll('.pill-answer-options button')], radios = [...qc.querySelectorAll('input[type="radio"]')], boxes = [...qc.querySelectorAll('input[type="checkbox"]')];
    const area = qc.querySelector('textarea'), num = qc.querySelector('input[type="number"], input[type="text"], input:not([type])');
    let kind = 'select', a = null;
    if (pills.length) { if (pills.some(p => /(^|\s)selected(\s|$)/.test(String(p.className)))) continue; const opts = pills.map(p => t(p.innerText)), pick = answer.choose(q, opts)[0]; if (pick) { pills[opts.indexOf(pick)].click(); a = pick; } }
    else if (radios.length) { if (radios.some(r => r.checked)) continue; const opts = radios.map(labelOf), pick = answer.choose(q, opts)[0]; if (pick) { const r = radios[opts.indexOf(pick)]; ((r.id && qc.querySelector(`label[for="${CSS.escape(r.id)}"]`)) || r).click(); a = pick; } }
    else if (boxes.length) { if (boxes.some(c => c.checked)) continue; const opts = boxes.map(labelOf), picks = answer.choose(q, opts, true); for (const pk of picks) { const c = boxes[opts.indexOf(pk)]; ((c.id && qc.querySelector(`label[for="${CSS.escape(c.id)}"]`)) || c).click(); await wait(120); } if (picks.length) a = picks.join(', '); }
    else if (area) { kind = 'text'; if (t(area.value)) continue; a = answer.text(q, true); if (a != null) setVal(area, String(a).slice(0, +area.getAttribute('maxlength') || 2000)); }
    else if (num) { kind = 'field'; if (t(num.value)) continue; const v = answer.text(q, false), n = v == null ? NaN : parseFloat(String(v).replace(/[, ]/g, ''));
      if (Number.isFinite(n)) { a = /ctc|salary|compensation|package|lpa|lakh|lac/i.test(q) && n > 9999.99 ? String(Math.round(n / 1000) / 100) : String(n); num.focus(); setVal(num, a); } }
    else continue;
    if (a == null) { if (mandatory) { unknown.push(q.slice(0, 140)); asked.push({ q: q.slice(0, 300), kind }); } }
    else filled.push({ q: q.slice(0, 100), a: String(a).slice(0, 60) });
    await wait(200);
  }
  await wait(600);
  const sb = [...box.querySelectorAll('button')].find(b => /^submit application$/i.test(t(b.innerText)));
  return { filled, unknown, asked, submit: !sb ? 'none' : sb.disabled ? 'disabled' : 'ready' };
});
function pageScreenSubmit() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim();
  const b = [...document.querySelectorAll('button')].find(x => x.getClientRects().length && /^submit application$/i.test(t(x.innerText)));
  if (!b || b.disabled) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true;
}
async function pageScreenSkipMedia() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), wait = ms => new Promise(r => setTimeout(r, ms));
  const btn = re => [...document.querySelectorAll('button')].find(b => b.getClientRects().length && !b.disabled && re.test(t(b.innerText)));
  const skip = btn(/^skip this step$/i); if (!skip) return false;
  skip.click(); await wait(1200); const anyway = btn(/^skip anyway$/i); if (anyway) anyway.click(); return true;
}

async function pass(S, ctx) {
  const r = C.newResult('hirist', ctx.dry), seen = C.seenFor('hirist', ctx.dry), prefs = ctx.prefs || {};
  const page = await S.tab(HOST);
  const left = () => ctx.max - r.submitted.length - r.dryRuns.length;
  for (const cat of cats(prefs).sort(() => Math.random() - 0.5)) {
    if (left() <= 0 || Date.now() > ctx.deadline) break;
    let links = [];
    for (let pg = 1; pg <= 3; pg++) {
      await S.goto(page, searchUrl(cat, prefs.max_years_required, pg), 3500);
      const l = await S.eval(page, pageList); links = links.concat(l.filter(u => !links.includes(u)));
      if (links.filter(u => !seen.get(u)).length >= 6 || l.length < 15) break;
    }
    r.notes.push(`category "${cat}": ${links.length} jobs`);
    for (const u of links) {
      if (left() <= 0 || Date.now() > ctx.deadline) break;
      if (C.handled(seen.get(u), ctx.A)) { C.skip(r, 'seen before'); continue; }
      await S.goto(page, u, 3000);
      const j = await S.eval(page, pageRead); j.url = u;
      if (j.captcha) { r.needsYou.push({ title: j.title, company: j.company, url: u, why: 'Hirist shows a security check' }); return r; }
      if (j.loggedOut) { r.needsYou.push({ title: '', company: '', url: 'https://www.hirist.tech/login', why: 'Hirist looks signed out in the agent profile: run `autoapply login hirist`' }); return r; }
      if (!j.title) { C.skip(r, 'page unreadable'); continue; }
      const fit = rules.check(j, prefs);
      if (j.applied || !j.canApply || !fit.ok) { C.skip(r, j.applied ? 'applied before' : !j.canApply ? 'no apply button' : fit.why); seen.mark(u, 'skip'); continue; }
      r.tried++;
      if (ctx.dry) { r.dryRuns.push({ title: j.title, company: j.company, url: u, filled: [], note: 'dry run: would press Apply (Hirist may send at once, so nothing was clicked)' }); seen.mark(u, 'dry'); continue; }
      await page.bringToFront().catch(() => { });   // Hirist ignores clicks in a background tab
      if (!await S.eval(page, pageApply)) { C.skip(r, 'apply click failed'); continue; }
      let a = null; for (let i = 0; i < 5; i++) { await sleep(2500); a = await S.eval(page, pageAfter); if (a && (a.done || a.screening)) break; }
      let out;
      if (a && a.done) out = { status: 'submitted' };
      else if (a && a.screening) {
        let f = null; for (let i = 0; i < 6; i++) { f = await S.eval(page, pageScreenFill, ctx.A); if (!f || !f.loading) break; await sleep(2000); }
        if (!f || f.error) out = { status: 'stopped', why: (f && f.error) || 'screening form unreadable' };
        else if (f.unknown.length) out = { status: 'questions', why: 'questions not covered by your answers: ' + f.unknown.join(' | ').slice(0, 300), asked: f.asked };
        else if (f.submit !== 'ready' || !await S.eval(page, pageScreenSubmit)) out = { status: 'stopped', why: 'the screening form could not be sent (Submit missing or disabled)', filled: f.filled };
        else {
          await sleep(3000); await S.eval(page, pageScreenSkipMedia).catch(() => false);
          let ok = false; for (let i = 0; i < 4 && !ok; i++) { await sleep(2500); const x = await S.eval(page, pageAfter); ok = !!(x && x.done); }
          out = ok ? { status: 'submitted', filled: f.filled } : { status: 'unconfirmed', why: 'sent the screening answers but Hirist did not confirm: check it', filled: f.filled };
        }
      } else out = { status: 'unconfirmed', why: 'pressed Apply but Hirist did not confirm: check it' };
      C.record(r, seen, u, j, out, ctx);
      await jitter(8000, 16000);
    }
  }
  return r;
}
module.exports = { name: 'hirist', host: HOST, applies: true, experimental: true, loginUrl: 'https://www.hirist.tech/login', pass, searchUrl, cats };
