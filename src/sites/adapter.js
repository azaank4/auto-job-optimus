'use strict';
// The platform adapter interface (docs/ADD-A-PLATFORM.md). Every site, built in or yours, is one object:
//
//   name         'acme' (lower case letters, digits, '-'); also the key in settings.sites (enabled, daily_cap)
//   host         RegExp or host name string ('boards.example.com'): the site's tab is the one on this host
//   applies      true = applies to jobs (counts against the daily caps); false = read-only (lists jobs for you)
//   loginUrl     optional: what `autoapply login <name>` opens
//   experimental optional flag shown by `autoapply sites list`
//   matches(url) optional: is this job address one of this site's? (default: its host)
//
// and EITHER the simple pair, which the shared pass loop below drives (seen list, retries, preference check, max per pass, deadline,
// caps, needs-you list):
//   search(S, page, ctx) -> [{ url, id?, title?, company?, desc? }]        jobs to try (ctx.prefs.search_keywords etc.)
//   read(S, page, job, ctx) -> { title, company, desc, applied?, signedOut? }   optional: open the job and read it (checked
//                                                                                against your preferences before apply)
//   apply(S, page, job, ctx) -> outcome
// OR full control (what the built-in LinkedIn, Naukri, ... adapters use): pass(S, ctx) -> a result from common.newResult().
//
// An outcome: { status, why?, asked?, filled?, startedApply? } with status
//   'submitted'    the site confirmed the application (live mode only)
//   'dry'          dry run: everything filled, stopped before Submit
//   'questions'    a question your answers do not cover (asked: [{ q, kind }]) -> your questions list + needs-you list
//   'needs_user'   anything else that needs you (CAPTCHA, a test, a login) -> needs-you list
//   'stopped'      the form could not be completed -> needs-you list
//   'unconfirmed'  Submit was pressed but the site did not confirm -> needs-you list
//   'skipped'      not applied, nothing for you to do (does not fit, applied before); also any outcome with startedApply: false
// ctx.dry is true in dry-run mode: apply() must then stop before the final Submit. S is the browser session (S.goto, S.eval, S.tab).
const rules = require('../rules');
const { jitter } = require('../browser/session');
const C = require('./common');

const NAME = /^[a-z][a-z0-9-]{1,30}$/, RESERVED = ['extra'];   // settings.sites.extra lists more adapter files
const STATUSES = ['submitted', 'dry', 'questions', 'needs_user', 'stopped', 'unconfirmed', 'skipped'];
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const hostRe = h => h instanceof RegExp ? h : new RegExp('(^|\\.)' + esc(String(h).replace(/^https?:\/\//, '').replace(/\/.*$/, '')) + '$', 'i');

/** Checks an adapter's shape and fills the defaults. Throws a readable error for a wrong shape. */
function define(a, { source = 'built-in' } = {}) {
  if (!a || typeof a !== 'object') throw Error('an adapter must export an object');
  if (!NAME.test(String(a.name || ''))) throw Error(`name must be lower case letters, digits or '-' (got ${JSON.stringify(a.name)})`);
  if (RESERVED.includes(a.name)) throw Error(`"${a.name}" is reserved (settings.sites.${a.name}); choose another name`);
  if (!a.host || !(a.host instanceof RegExp || typeof a.host === 'string')) throw Error('host must be a RegExp or a host name');
  const full = typeof a.pass === 'function', simple = typeof a.apply === 'function';
  if (!full && !simple) throw Error('an adapter needs apply(S, page, job, ctx) (with search/read) or pass(S, ctx)');
  for (const k of ['search', 'read', 'matches']) if (a[k] != null && typeof a[k] !== 'function') throw Error(`${k} must be a function`);
  const host = hostRe(a.host);
  const out = Object.assign(Object.create(null), a, {
    id: a.name, host, applies: a.applies !== false, experimental: !!a.experimental, source,
    matches: a.matches || (url => { try { return host.test(new URL(url).hostname); } catch { return false; } }),
  });
  if (!full) out.pass = loop(out);
  return out;
}

/** An adapter outcome -> the statuses common.record() understands (plus 'skipped'). */
function outcome(o) {
  if (!o || typeof o !== 'object' || !STATUSES.includes(o.status)) return { status: 'stopped', why: 'the adapter returned no valid outcome' + (o && o.status ? ` (status ${o.status})` : '') };
  const x = { ...o };
  if (x.startedApply === false && x.status !== 'submitted' && x.status !== 'dry') return { status: 'skipped', why: x.why || 'not started' };
  if (x.status === 'needs_user') x.status = Array.isArray(x.asked) && x.asked.length ? 'questions' : 'stopped';
  if (x.status === 'questions' && !(Array.isArray(x.asked) && x.asked.length)) x.status = 'stopped';
  return x;
}

/** The shared pass loop for search/read/apply adapters. ctx.urls: try exactly these jobs; ctx.test: ignore and keep the seen list. */
function loop(a) {
  return async function pass(S, ctx) {
    const r = C.newResult(a.name, ctx.dry), prefs = ctx.prefs || {}, real = C.seenFor(a.name, ctx.dry), urls = {};
    const seen = ctx.test ? { all: () => ({}), get: () => null, mark() { } } : { ...real, mark: (id, why, extra = {}) => real.mark(id, why, { url: urls[id], ...extra }) };
    const page = await S.tab(a.host);
    const left = () => ctx.max - r.submitted.length - r.dryRuns.length;
    let jobs;
    if (ctx.urls && ctx.urls.length) jobs = ctx.urls.map(url => ({ url }));
    else {
      const retry = Object.entries(seen.all()).filter(([, v]) => C.retryable(v, ctx.A)).map(([id, v]) => ({ id, url: v.url || id })).filter(j => /^(https?|file):/.test(j.url)).slice(0, 5);
      let found = [];
      if (a.search) { try { found = await a.search(S, page, ctx) || []; } catch (e) { r.notes.push('search: ' + String(e.message || e).slice(0, 200)); } }
      jobs = [...retry, ...[].concat(found)];
    }
    const done = new Set();
    for (const j0 of jobs) {
      if (left() <= 0 || Date.now() > ctx.deadline) break;
      if (!j0 || !j0.url) continue;
      const job = { ...j0 }; job.id = String(job.id || job.url);
      if (done.has(job.id)) continue; done.add(job.id); urls[job.id] = job.url;
      if (!a.matches(job.url) && !ctx.test) { C.skip(r, 'not on this site'); continue; }
      if (C.handled(seen.get(job.id), ctx.A)) { C.skip(r, 'seen before'); continue; }
      let out;
      try {
        if (a.read) Object.assign(job, (await a.read(S, page, job, ctx)) || {});
        if (job.signedOut) { r.needsYou.push({ title: '', company: '', url: a.loginUrl || job.url, why: `${a.name} looks signed out in the agent's browser: run \`autoapply login ${a.name}\`` }); break; }
        if (job.applied) { C.skip(r, 'applied before'); seen.mark(job.id, 'applied before'); continue; }
        if (a.read && !ctx.test) { const fit = rules.check(job, prefs); if (!fit.ok) { C.skip(r, fit.why); seen.mark(job.id, 'skip'); continue; } }
        out = outcome(await a.apply(S, page, job, ctx));
      } catch (e) { out = { status: 'stopped', why: 'adapter error: ' + String(e.message || e).slice(0, 200) }; }
      if (out.status === 'skipped') { C.skip(r, out.why || 'skipped'); seen.mark(job.id, 'skip'); continue; }
      if (out.status === 'submitted' && ctx.dry) r.notes.push(`${a.name}: the adapter reported a submit during a dry run (it must stop before Submit when ctx.dry is true)`);
      r.tried++;
      C.record(r, seen, job.id, job, out, ctx);
      if (!ctx.test) await jitter(3000, 8000);
    }
    return r;
  };
}
module.exports = { define, outcome, loop, hostRe, NAME, RESERVED, STATUSES };
