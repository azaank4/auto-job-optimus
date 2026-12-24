'use strict';
// What every site pass shares: the per-site "seen" list (a job is tried once, and again only when your answers now cover the question
// that stopped it), the pass result, and the multi-step form loop used by LinkedIn Easy Apply and Indeed Apply.
const crypto = require('crypto');
const paths = require('../paths'), store = require('../store'), { covers } = require('../answers/matcher');
const { fillStep, clickStep, uploadResume } = require('../browser/forms');
const { sleep, jitter } = require('../browser/session');

const DAY = 864e5;
function seenStore(site, { keepDays = 45 } = {}) {
  const file = paths.state(`seen-${site}.json`);
  const all = () => store.readJson(file, {});
  return {
    all, get: id => all()[id],
    mark(id, why, extra = {}) {
      const s = all(), cut = Date.now() - keepDays * DAY, old = s[id] || {};
      s[id] = { at: Date.now(), why, tries: (old.tries || 0) + (why === 'questions' ? 1 : 0), ...extra };
      for (const k of Object.keys(s)) if (s[k].at < cut) delete s[k];
      store.writeJson(file, s);
    },
  };
}
// a job stopped on questions is retried (at most twice, within 7 days) only when your answers now cover every question that stopped it
// a dry run keeps its own seen list, so switching to live later still applies to the jobs a dry run only filled
const seenFor = (site, dry) => seenStore(dry ? site + '-dry' : site);
const retryable = (v, A, now = Date.now()) => !!v && v.why === 'questions' && Array.isArray(v.asked) && v.asked.length > 0 && now - (v.at || 0) < 7 * DAY && (v.tries || 0) < 3 && covers(A, v.asked);
const handled = (v, A) => !!v && !retryable(v, A);
const answersHash = A => crypto.createHash('sha1').update(JSON.stringify(A)).digest('hex').slice(0, 10);

function newResult(site, dry) { return { site, dry, submitted: [], dryRuns: [], needsYou: [], notes: [], skipped: {}, tried: 0, recruiters: [] }; }
const skip = (r, why) => { r.skipped[why] = (r.skipped[why] || 0) + 1; };

/**
 * The multi-step form loop. page: the tab with the form; opt: { A, dry, root, buttons, resumeFile, maxSteps, confirm(page) -> bool,
 * discard(page) }. Returns { status: 'submitted'|'dry'|'questions'|'stopped'|'unconfirmed', why, asked, filled }.
 */
async function runSteps(S, page, opt) {
  const { A, dry, root, buttons, resumeFile, maxSteps = 20, confirm, discard } = opt;
  const filled = []; let lastSig = '', same = 0;
  const leave = async (res) => { if (discard) { try { await discard(page); } catch { } } return { ...res, filled }; };
  for (let step = 0; step < maxSteps; step++) {
    if (resumeFile) { try { await uploadResume(page, resumeFile, root); } catch { } }
    const r = await S.eval(page, fillStep, { A, root, buttons });
    if (!r || r.error) return leave({ status: 'stopped', why: (r && r.error) || 'form unreadable' });
    filled.push(...(r.filled || []));
    const sig = (r.head || '') + '|' + r.next + '|' + (r.filled || []).map(x => x.q).join(';');
    same = sig === lastSig ? same + 1 : 0; lastSig = sig;
    if (same >= 2) return leave({ status: 'stopped', why: `stuck on one step (${r.head || 'no heading'}, button ${r.next})` + (r.errors.length ? ': ' + r.errors.join(' | ').slice(0, 160) : '') });
    if (r.unknown.length) return leave({ status: 'questions', why: 'questions not covered by your answers: ' + r.unknown.join(' | ').slice(0, 300), asked: (r.asked || []).slice(0, 10) });
    if ((r.files || []).some(f => f.required) && !resumeFile) return leave({ status: 'stopped', why: 'the form needs a file upload and no resume file is set' });
    if (r.next === 'submit' && dry) return leave({ status: 'dry', why: 'dry run: stopped before Submit' });
    if (r.next === 'none') return leave({ status: 'stopped', why: 'no Next/Submit button' + (r.errors.length ? ': ' + r.errors.join(' | ') : '') });
    await jitter(800, 2000);
    if (!await S.eval(page, clickStep, { root, buttons, which: r.next })) return leave({ status: 'stopped', why: `could not press ${r.next}` });
    await sleep(r.next === 'submit' ? 4500 : 2000);
    if (r.next === 'submit') {
      let ok = false; for (let i = 0; i < 4 && !ok; i++) { ok = !!(await confirm(page).catch(() => false)); if (!ok) await sleep(2500); }
      if (discard) { try { await discard(page); } catch { } }
      return ok ? { status: 'submitted', filled } : { status: 'unconfirmed', why: 'pressed Submit but the site did not confirm: check it', filled };
    }
    const after = await S.eval(page, fillStep, { A, root, buttons });
    if (after && after.errors && after.errors.length && after.next === r.next && after.head === r.head) return leave({ status: 'stopped', why: 'the site rejected an answer: ' + after.errors.join(' | ').slice(0, 200) });
  }
  return leave({ status: 'stopped', why: `the form had more than ${maxSteps} steps` });
}

/** Turns one job's outcome into the pass result (and the seen list: dry runs use their own list, see seenFor). */
function record(r, seen, id, job, out, { dry }) {
  const where = { title: job.title || '', company: job.company || '', url: job.url };
  // recruiter addresses written in the job post (the only addresses outreach may go to, besides your allowed list)
  for (const e of require('../email/outbox').emailsIn(job.desc)) r.recruiters.push({ email: e, ...where, site: r.site });
  if (out.status === 'submitted') { r.submitted.push(where); seen.mark(id, 'submitted'); return; }
  if (out.status === 'dry') { r.dryRuns.push({ ...where, filled: (out.filled || []).slice(0, 30) }); seen.mark(id, 'dry'); return; }
  r.needsYou.push({ ...where, why: out.why || out.status, asked: out.asked });
  seen.mark(id, out.status === 'questions' ? 'questions' : out.status, out.asked ? { asked: out.asked } : {});
}
module.exports = { seenStore, seenFor, retryable, handled, answersHash, newResult, skip, runSteps, record };
