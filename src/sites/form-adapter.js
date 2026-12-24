'use strict';
// The config-only adapter: a career page or an ATS form (Greenhouse, Lever, Workday-style, a company site) described in YAML, no code.
// See docs/ADD-A-PLATFORM.md and templates/site-form.yaml. Shape:
//   name: acme-careers            host: jobs.example.com          url_pattern: "jobs\\.example\\.com/acme/jobs/\\d+"   (optional)
//   jobs:  { urls: [...], list_url: "...", link_selector: "a[href*='/jobs/']", max: 20 }        where jobs come from
//   job:   { title: "h1", company: ".company", description: "#content", applied_text: "...", signed_out_text: "..." }
//   apply: { button: "#apply", form: "form#application", fields: { "#first_name": firstName, "#resume": resume, ... },
//            fill_other_questions: true, submit: "#submit", success_text: "Thank you for applying" }
// Field values come from your questionnaire (the flat answer names: firstName, lastName, name, email, phone, city, country, linkedin,
// github, portfolio, currentCompany, currentTitle, totalYears, noticeDays, expectedCtc, currentCtc, ...), `resume` (the file), or
// { value: "fixed text" }. Remaining required questions are answered by the shared form filler from your answers; a question it
// cannot answer stops the job (needs-you list + your questions list). Dry run: everything is filled, Submit is never pressed.
const { define } = require('./adapter');
const { fillStep, uploadResume } = require('../browser/forms');
const { sleep } = require('../browser/session');

// ---- run IN THE PAGE ----
function pageLinks(arg) {
  const re = arg.pattern ? new RegExp(arg.pattern, 'i') : null, out = [];
  for (const a of document.querySelectorAll(arg.selector || 'a[href]')) { const u = a.href; if (u && (!re || re.test(u)) && !out.includes(u)) out.push(u); }
  return out.slice(0, arg.max || 20);
}
function pageRead(arg) {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), q = s => { try { return s ? document.querySelector(s) : null; } catch { return null; } };
  const body = t(document.body ? document.body.innerText : '');
  const rx = s => { try { return s ? new RegExp(s, 'i').test(body) : false; } catch { return false; } };
  return { title: t((q(arg.title || 'h1') || {}).innerText || document.title).slice(0, 160), company: t((q(arg.company) || {}).innerText).slice(0, 100) || arg.companyName || '',
    desc: t((q(arg.description) || document.body || {}).innerText).slice(0, 15000), applied: rx(arg.applied), signedOut: rx(arg.signedOut) };
}
function pageHas(sel) { try { const e = document.querySelector(sel); return !!e && e.getClientRects().length > 0; } catch { return false; } }
function pageClick(sel) { try { const e = document.querySelector(sel); if (!e) return false; e.scrollIntoView({ block: 'center' }); e.click(); return true; } catch { return false; } }
function pageSet(arg) {
  const el = (() => { try { return document.querySelector(arg.sel); } catch { return null; } })(); if (!el) return { ok: false, why: 'not found' };
  const v = String(arg.value), t = s => (s || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const fire = e => { for (const ev of ['input', 'change', 'blur']) e.dispatchEvent(new Event(ev, { bubbles: true })); };
  if (el.tagName === 'SELECT') {
    const o = [...el.options].find(o => t(o.text) === t(v) || o.value === v) || [...el.options].find(o => o.value && t(o.text).includes(t(v)));
    if (!o) return { ok: false, why: 'no option "' + v + '"' };
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(el, o.value); fire(el); return { ok: true, a: o.text };
  }
  if (el.type === 'checkbox' || el.type === 'radio') { const want = /^(yes|true|1|y)$/i.test(v); if (el.checked !== want) el.click(); return { ok: true, a: want ? 'ticked' : 'not ticked' }; }
  const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  el.focus(); Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, v); fire(el); return { ok: true, a: v.slice(0, 60) };
}
function pageText(re) { try { return new RegExp(re, 'i').test(document.body.innerText || ''); } catch { return false; } }

const str = v => v == null ? '' : String(v);
function answerFor(key, A) {
  if (key && typeof key === 'object') return key.value != null ? String(key.value) : null;
  const k = str(key).trim(); if (!k) return null;
  const v = A[k];
  if (v == null || v === '') return null;
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  return Array.isArray(v) ? v.join(', ') : String(v);
}

/** YAML config (parsed) -> an adapter. Throws a readable error for a wrong config. */
function fromConfig(cfg, { source = 'yaml' } = {}) {
  if (!cfg || typeof cfg !== 'object') throw Error('the YAML file is empty');
  const ap = cfg.apply || {}, jb = cfg.job || {}, js = cfg.jobs || {};
  if (!ap.submit) throw Error('apply.submit (the Submit button selector) is required');
  if (ap.fields != null && (typeof ap.fields !== 'object' || Array.isArray(ap.fields))) throw Error('apply.fields must be a map of selector: answer name');
  let pattern = null; if (cfg.url_pattern) { try { pattern = new RegExp(cfg.url_pattern, 'i'); } catch (e) { throw Error('url_pattern: ' + e.message); } }
  const root = ap.form || 'form', waitMs = Math.max(500, +cfg.wait_ms || 2500);
  const base = define({ name: cfg.name, host: cfg.host || 'invalid.invalid', apply() { }, applies: true }, { source });   // shape check of name/host

  const adapter = {
    name: cfg.name, host: base.host, applies: cfg.applies !== false, experimental: true, loginUrl: cfg.login_url || undefined, kind: 'form',
    matches: url => pattern ? pattern.test(String(url)) : base.matches(url),
    async search(S, page, ctx) {
      const out = [].concat(js.urls || []).map(String).filter(Boolean).map(url => ({ url }));
      if (js.list_url) {
        await S.goto(page, js.list_url, waitMs);
        for (const url of await S.eval(page, pageLinks, { selector: js.link_selector, pattern: cfg.url_pattern || null, max: +js.max || 20 })) out.push({ url });
      }
      return out;
    },
    async read(S, page, job) {
      await S.goto(page, job.url, waitMs);
      return S.eval(page, pageRead, { title: jb.title, company: jb.company, companyName: cfg.company || '', description: jb.description, applied: jb.applied_text, signedOut: jb.signed_out_text });
    },
    async apply(S, page, job, ctx) {
      const filled = [];
      if (ap.button) {
        if (!await S.eval(page, pageClick, ap.button)) return { status: 'stopped', why: `the apply button (${ap.button}) is not on the page` };
        await sleep(waitMs);
      }
      let ok = false; for (let i = 0; i < 4 && !ok; i++) { ok = await S.eval(page, pageHas, root); if (!ok) await sleep(1000); }
      if (!ok) return { status: 'stopped', why: `the application form (${root}) did not appear` };
      for (const [sel, key] of Object.entries(ap.fields || {})) {
        if (key === 'resume' || key === 'resume_file') {
          if (!ctx.resumeFile) return { status: 'stopped', why: 'the form needs your resume file and none is set (resume.current_path)', filled };
          await page.setInputFiles(sel, ctx.resumeFile); filled.push({ q: sel, a: 'resume file' }); continue;
        }
        const v = answerFor(key, ctx.A || {});
        if (v == null) return { status: 'stopped', why: `your questionnaire has no value for "${typeof key === 'object' ? JSON.stringify(key) : key}" (field ${sel})`, filled };
        const r = await S.eval(page, pageSet, { sel, value: v });
        if (!r.ok) return { status: 'stopped', why: `field ${sel}: ${r.why}`, filled };
        filled.push({ q: sel, a: r.a });
      }
      if (ap.fill_other_questions !== false) {
        if (ctx.resumeFile) { try { await uploadResume(page, ctx.resumeFile, root); } catch { } }
        const r = await S.eval(page, fillStep, { A: ctx.A, root });
        if (!r || r.error) return { status: 'needs_user', why: (r && r.error) || 'form unreadable', filled };
        filled.push(...(r.filled || []));
        if (r.unknown.length) return { status: 'questions', why: 'questions not covered by your answers: ' + r.unknown.join(' | ').slice(0, 300), asked: (r.asked || []).slice(0, 10), filled };
        if ((r.files || []).some(f => f.required) && !ctx.resumeFile) return { status: 'stopped', why: 'the form needs a file upload and no resume file is set', filled };
      }
      if (ctx.dry) return { status: 'dry', why: 'dry run: stopped before Submit', filled };
      if (!await S.eval(page, pageClick, ap.submit)) return { status: 'stopped', why: `the Submit button (${ap.submit}) is not on the page`, filled };
      if (!ap.success_text) return { status: 'unconfirmed', why: 'pressed Submit; no success_text configured to confirm it', filled };
      for (let i = 0; i < 5; i++) { await sleep(i ? 2000 : waitMs); if (await S.eval(page, pageText, ap.success_text)) return { status: 'submitted', filled }; }
      return { status: 'unconfirmed', why: 'pressed Submit but the page did not show the success text: check it', filled };
    },
  };
  return define(adapter, { source });
}
module.exports = { fromConfig, answerFor, pageSet, pageRead, pageLinks };
