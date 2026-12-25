'use strict';
// Naukri.
// - newest postings (last 3 days, newest first) for each of your search keywords; each job page is checked against your preferences;
// - only Naukri's own Apply button (#apply-button); "Apply on company site" jobs are skipped;
// - after Apply: SUBMITTED only when Naukri shows the job as applied. If Naukri's question drawer opens, each question is answered from
//   your answers, one at a time; a question they do not cover is skipped when Naukri offers "Skip this question", otherwise the job stops
//   (it goes to your "needs you" list with the question) and is retried once your answers cover that question.
// - dry run: on Naukri pressing Apply can send the application at once, so a dry run only reads and checks jobs (never clicks Apply).
// Never types into search bars, never messages recruiters.
const rules = require('../rules');
const { sleep, jitter, inject } = require('../browser/session');
const { makeAnswer } = require('../answers/matcher');
const C = require('./common');

const HOST = /(^|\.)naukri\.com$/;
const slug = kw => String(kw).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const searchUrl = (kw, pg = 1) => `https://www.naukri.com/${slug(kw)}-jobs${pg > 1 ? '-' + pg : ''}?jobAge=3&sort=f`;

// ---- run IN THE PAGE ----
function pageList() {
  const seen = new Set(), out = [];
  for (const a of document.querySelectorAll('a[href*="/job-listings-"]')) { const h = a.href.split('?')[0]; if (!seen.has(h)) { seen.add(h); out.push(h); } }
  return out.slice(0, 25);
}
function pageRead() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), q = s => document.querySelector(s), body = t(document.body.innerText);
  const own = q('#apply-button'), ext = q('#company-site-button');
  const applied = !!(own && /^applied$/i.test(t(own.innerText))) || /\byou have (already )?applied\b|already applied/i.test(body.slice(0, 4000));
  return { title: t((q('h1') || {}).innerText), company: t((q('[class*="jd-header-comp-name"] a, [class*="comp-name"] a, [class*="jd-header-comp-name"]') || {}).innerText)
      // the header block also holds the rating and the review count ("Movate Technologies 3.0 3.3K Reviews", real test 25 Dec 2026)
      .replace(/\s*(\d(\.\d)?\s*)?[\d.,]+\s*[KkMm]?\s*Reviews?\s*$/, '').trim(),
    place: t((q('[class*="location"] a, [class*="loc"] a') || {}).innerText), exp: t((q('[class*="exp"] span, [class*="exp"]') || {}).innerText).slice(0, 40),
    desc: t((q('[class*="job-desc"], [class*="JDC"], section[class*="job-desc"]') || {}).innerText || body).slice(0, 15000),
    own: !!own && !/^applied$/i.test(t(own.innerText)), external: !!ext && !own, applied,
    loggedOut: !!q('#login_Layer, a[title="Jobseeker Login"]') || /\blogin to apply\b/i.test(body), captcha: /captcha|are you a robot/i.test(body) };
}
function pageApply() { const b = document.querySelector('#apply-button'); if (!b || b.disabled) return false; b.scrollIntoView({ block: 'center' }); b.click(); return true; }
function pageAfter() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), body = t(document.body.innerText), own = document.querySelector('#apply-button');
  const done = /successfully applied|you have successfully applied|application (has been )?(sent|submitted)/i.test(body) || !!(own && /^applied$/i.test(t(own.innerText))) || /\/myapply\/saveApply|apply-confirmation|applyConfirmation/i.test(location.href);
  const drawer = !!document.querySelector('[class*="chatbot_Drawer"], [class*="chatbot_"], [class*="ChatbotContainer"], .chatbot_DrawerContentWrapper');
  return { done, drawer };
}
// Naukri's question drawer: arg.act false = read the newest question and plan its answer (nothing clicked); arg.act true = carry out
// that plan (type, or click the option(s), then Save), only while the question is still arg.sig.
const pageDrawer = inject(async function pageDrawer(arg) {
  const A = (arg && arg.A) || {}, t = s => (s || '').replace(/\s+/g, ' ').trim(), wait = ms => new Promise(r => setTimeout(r, ms));
  const vis = e => !!e && (!e.getClientRects || e.getClientRects().length > 0);
  const body = t(document.body.innerText), own = document.querySelector('#apply-button');
  const done = /successfully applied|you have successfully applied|application (has been )?(sent|submitted)/i.test(body) || !!(own && /^applied$/i.test(t(own.innerText)));
  const drawer = [...document.querySelectorAll('.chatbot_DrawerContentWrapper, [class*="chatbot_Drawer"], [class*="ChatbotContainer"], [class*="chatbot_"]')].find(vis);
  if (done || !drawer) return { done, drawer: !!drawer };
  const outer = list => list.filter(e => !list.some(o => o !== e && o.contains(e)));
  let bots = outer([...drawer.querySelectorAll('[class*="botItem"], [class*="botMsg"]')].filter(vis));
  if (!bots.length) bots = [...drawer.querySelectorAll('li')].filter(e => vis(e) && !/user/i.test(String(e.className)));
  const users = outer([...drawer.querySelectorAll('[class*="userItem"], [class*="userMsg"]')]);
  const said = bots.map(e => t(e.innerText)).filter(x => x.length > 3 && !/^hi\b.*thank you for showing interest|kindly answer all the recruiter/i.test(x));
  const q = said[said.length - 1] || '', sig = bots.length + '|' + users.length + '|' + q;
  if (q && !/\?/.test(q) && /please (enter|select|provide|choose) (a |an )?valid|\binvalid\b|is required|cannot be (empty|blank)/i.test(q)) return { drawer: true, q, sig, rejected: q };
  const closing = /^(thank(s| you)\b.{0,30}\b(responses?|answers?|time|applying|sharing)|all (the )?questions (are )?(answered|done))/i.test(q);
  const labelOf = e => t(((e.id && [...drawer.querySelectorAll('label')].find(l => l.getAttribute('for') === e.id)) || e.closest('label') || {}).innerText || e.getAttribute('aria-label') || e.value || (e.parentElement || {}).innerText || '');
  const shown = e => vis(e) || vis(e.closest('label')) || vis(e.parentElement);
  const radios = [...drawer.querySelectorAll('input[type="radio"], [role="radio"]')].filter(shown);
  const boxes = [...drawer.querySelectorAll('input[type="checkbox"], [role="checkbox"]')].filter(shown);
  const isSkip = x => /^skip( this)? question$/i.test(x);
  const skipEl = [...drawer.querySelectorAll('*')].filter(e => vis(e) && isSkip(t(e.innerText))).pop();
  const chipAll = [...drawer.querySelectorAll('[class*="chip" i]')].filter(vis);
  const chips = chipAll.filter(e => !chipAll.some(o => o !== e && e.contains(o)) && !isSkip(t(e.innerText)) && t(e.innerText));
  const tb = [...drawer.querySelectorAll('[contenteditable="true"], textarea, input[type="text"], input[type="number"], input[type="tel"], input:not([type])')].find(e => vis(e) && !e.disabled && !e.readOnly);
  const saveOf = () => [...drawer.querySelectorAll('button, [class*="sendMsg"], [role="button"]')].filter(e => vis(e) && /^(save|submit|send|next|done|continue)$/i.test(t(e.innerText || e.getAttribute('aria-label') || ''))).pop();
  const enabled = e => !!e && !e.disabled && e.getAttribute('aria-disabled') !== 'true' && !/disabled/i.test(String(e.className));
  const answer = __ANSWERS__(A);
  const kind = radios.length ? 'radio' : boxes.length ? 'checkbox' : chips.length ? 'chips' : tb ? 'text' : 'none';
  const els = kind === 'radio' ? radios : kind === 'checkbox' ? boxes : kind === 'chips' ? chips : [];
  const opts = els.map(e => kind === 'chips' ? t(e.innerText) : labelOf(e));
  let a = null, picks = [];
  if (q && kind === 'text') a = answer.text(q, tb.tagName === 'TEXTAREA');
  else if (q && kind !== 'none') { picks = answer.choose(q, opts, kind === 'checkbox'); if (picks.length) a = picks.join(', '); }
  const how = closing ? 'closing' : a != null ? 'answer' : skipEl ? 'skip' : 'unknown';
  const plan = { drawer: true, q, sig, kind, opts: opts.slice(0, 12), a, how };
  if (!arg || !arg.act) return plan;
  if (arg.sig !== sig) return { ...plan, stale: true };
  if (how === 'unknown') return { ...plan, error: 'not covered by your answers' };
  if (how === 'closing') { const sv = saveOf(); if (sv && enabled(sv)) { sv.click(); return { ...plan, did: 'submitted' }; } return { ...plan, did: 'nothing to press' }; }
  if (how === 'skip') { skipEl.click(); return { ...plan, did: 'skipped' }; }
  if (kind === 'text') {
    tb.focus();
    if (tb.getAttribute('contenteditable') === 'true') {
      tb.textContent = ''; let ok = false; try { ok = document.execCommand('insertText', false, a); } catch { }
      if (!ok || t(tb.textContent) !== a) { tb.textContent = a; tb.dispatchEvent(new InputEvent('input', { bubbles: true, data: a, inputType: 'insertText' })); }
    } else {
      const proto = tb.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement : window.HTMLInputElement, d = proto && Object.getOwnPropertyDescriptor(proto.prototype, 'value');
      if (d && d.set) d.set.call(tb, a); else tb.value = a;
      tb.dispatchEvent(new Event('input', { bubbles: true }));
    }
    tb.dispatchEvent(new Event('change', { bubbles: true }));
  } else {
    for (let i = 0; i < els.length; i++) if (picks.includes(opts[i])) { const e = els[i], l = kind === 'chips' ? e : ((e.id && [...drawer.querySelectorAll('label')].find(x => x.getAttribute('for') === e.id)) || e.closest('label') || e); l.click(); if (kind !== 'checkbox') break; }
  }
  await wait(600);
  let s = saveOf(); if (s && !enabled(s)) { await wait(900); s = saveOf(); }
  if (s && enabled(s)) { s.click(); return { ...plan, did: 'answered', saved: true }; }
  if (s) return { ...plan, error: 'the Save button stayed disabled after the answer' };
  return { ...plan, did: 'answered', saved: false };
});

// ---- node side ----
// Answers the open drawer, one question at a time (at most 15), each time waiting for Naukri's next message.
async function answerDrawer(S, page, A) {
  const answered = [], read = () => S.eval(page, pageDrawer, { A, act: false });
  const stop = why => ({ status: 'stopped', why, answered });
  let s = null;
  for (let k = 0; k < 4; k++) { if (k) await sleep(2000); s = await read(); if (!s || s.done || !s.drawer || s.q) break; }
  for (let i = 0; i < 15; i++) {
    if (!s) return stop('the question drawer could not be read');
    if (s.done) return { status: 'submitted', answered };
    if (!s.drawer) return { status: 'closed', answered };
    if (s.rejected) return stop(`Naukri did not accept an answer: "${s.rejected.slice(0, 150)}"`);
    if (!s.q) return stop('the drawer shows no question');
    if (s.how === 'unknown') return { status: 'questions', why: 'question not covered by your answers: ' + s.q.slice(0, 280), asked: [{ q: s.q.slice(0, 300), kind: s.kind === 'text' ? 'field' : 'select', opts: (s.opts || []).slice(0, 12) }], answered };
    const r = await S.eval(page, pageDrawer, { A, act: true, sig: s.sig });
    if (!r || r.error) return stop(`could not answer "${s.q.slice(0, 120)}": ${(r && r.error) || 'no reply from the page'}`);
    if (!r.stale) answered.push({ q: s.q.slice(0, 100), a: r.did === 'skipped' ? 'skipped' : String(r.a).slice(0, 60) });
    let n = null;
    for (let k = 0; k < 8; k++) { await sleep(1500); n = await read(); if (!n || n.done || !n.drawer || n.rejected || (n.q && n.sig !== s.sig)) break; }
    if (n && n.drawer && !n.done && !n.rejected && n.sig === s.sig && !r.stale) return stop(`Naukri did not move on after the answer to "${s.q.slice(0, 120)}"`);
    s = n;
  }
  return stop('more than 15 questions');
}
// can your answers now answer the drawer question a job stopped on? (the same answer.text / answer.choose the drawer uses)
function drawerCovers(A, asked) {
  const list = [].concat(asked || []).filter(x => x && x.q); if (!list.length) return false;
  const ans = makeAnswer(A || {});
  return list.every(({ q, kind, opts }) => kind === 'field' ? ans.text(q, false) != null : ans.choose(q, opts || []).length > 0);
}

async function pass(S, ctx) {
  const r = C.newResult('naukri', ctx.dry), seen = C.seenFor('naukri', ctx.dry), prefs = ctx.prefs || {};
  const page = await S.tab(HOST);
  const left = () => ctx.max - r.submitted.length - r.dryRuns.length;
  const retryable = v => !!v && v.why === 'questions' && Date.now() - v.at < 7 * 864e5 && (v.tries || 0) < 3 && drawerCovers(ctx.A, v.asked);
  const tryUrl = async u => {
    if (left() <= 0 || Date.now() > ctx.deadline) return 'stop';
    const v = seen.get(u); if (v && !retryable(v)) { C.skip(r, 'seen before'); return; }
    await S.goto(page, u, 3500);
    const j = await S.eval(page, pageRead); j.url = u;
    if (j.captcha) { r.needsYou.push({ title: j.title, company: j.company, url: u, why: 'Naukri shows a security check: solve it with `autoapply login naukri`' }); return 'stop'; }
    if (j.loggedOut) { r.needsYou.push({ title: '', company: '', url: 'https://www.naukri.com/nlogin/login', why: 'Naukri looks signed out in the agent profile: run `autoapply login naukri`' }); return 'stop'; }
    if (!j.title) { C.skip(r, 'page unreadable'); return; }
    const fit = rules.check(j, prefs);
    if (j.applied || !j.own || !fit.ok) { const w = j.applied ? 'applied before' : j.external ? 'company-site apply' : !j.own ? 'no apply button' : fit.why; C.skip(r, w); seen.mark(u, 'skip'); return; }
    r.tried++;
    if (ctx.dry) { r.dryRuns.push({ title: j.title, company: j.company, url: u, filled: [], note: 'dry run: would press Apply (Naukri may send at once, so nothing was clicked)' }); seen.mark(u, 'dry'); return; }
    if (!await S.eval(page, pageApply)) { C.skip(r, 'apply click failed'); return; }
    let a = null; for (let i = 0; i < 5; i++) { await sleep(2500); a = await S.eval(page, pageAfter); if (a && (a.done || a.drawer)) break; }
    let out;
    if (a && a.done) out = { status: 'submitted' };
    else if (a && a.drawer) {
      const d = await answerDrawer(S, page, ctx.A); let ok = d.status === 'submitted';
      if (d.status === 'closed') for (let i = 0; i < 4 && !ok; i++) { await sleep(2500); const x = await S.eval(page, pageAfter); ok = !!(x && x.done); }
      out = ok ? { status: 'submitted', filled: d.answered } : d.status === 'questions' ? d : { status: 'stopped', why: d.status === 'closed' ? 'the question drawer closed but Naukri did not show the job as applied: check it' : d.why, filled: d.answered };
    } else out = { status: 'unconfirmed', why: 'pressed Apply but Naukri did not confirm: check it' };
    C.record(r, seen, u, j, out, ctx);
    await jitter(8000, 20000);
  };
  for (const u of (ctx.alertUrls || []).filter(x => /^https:\/\/www\.naukri\.com\/job-listings-[A-Za-z0-9-]+$/.test(x)).slice(0, 5)) if (await tryUrl(u) === 'stop') return r;
  for (const [u] of Object.entries(seen.all()).filter(([, v]) => retryable(v)).slice(0, 4)) if (await tryUrl(u) === 'stop') return r;
  const kws = [...(prefs.search_keywords || prefs.roles || [])].sort(() => Math.random() - 0.5);
  for (const kw of kws) {
    if (left() <= 0 || Date.now() > ctx.deadline) break;
    let links = [];
    for (let pg = 1; pg <= 3; pg++) {
      await S.goto(page, searchUrl(kw, pg), 3500);
      const l = await S.eval(page, pageList); links = links.concat(l.filter(u => !links.includes(u)));
      if (links.filter(u => !seen.get(u)).length >= 6 || l.length < 15) break;
      await jitter(3000, 6000);
    }
    r.notes.push(`search "${kw}": ${links.length} jobs`);
    for (const u of links) if (await tryUrl(u) === 'stop') return r;
  }
  return r;
}
module.exports = { name: 'naukri', host: HOST, applies: true, experimental: false, loginUrl: 'https://www.naukri.com/nlogin/login', pass, searchUrl, drawerCovers, pageDrawer, pageRead };
