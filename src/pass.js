'use strict';
// One background pass: resume check -> facts -> job alerts -> each enabled site (within its daily cap) -> open answers for the new
// questions -> outreach / follow-ups through the outbox -> notifications. One pass at a time (src/lock.js); a pass stops at its time
// limit and closes the browser. Prints and returns a report; everything is also logged to <AUTOAPPLY_HOME>/logs/events.jsonl.
const config = require('./config'), store = require('./store'), paths = require('./paths'), caps = require('./caps'), lock = require('./lock');
const Q = require('./answers/questions'), followups = require('./answers/followups'), open = require('./answers/open');
const needs = require('./needs-you'), notify = require('./notify'), watch = require('./resume/watch'), facts = require('./resume/facts');
const sites = require('./sites'), llm = require('./llm'), outbox = require('./email/outbox'), email = require('./email');
const { openSession } = require('./browser/session');

function inHours(spec, now = new Date()) {
  const m = String(spec || '').match(/^(\d{1,2}):(\d\d)\s*-\s*(\d{1,2}):(\d\d)$/); if (!m) return true;
  const cur = now.getHours() * 60 + now.getMinutes(), a = +m[1] * 60 + +m[2], b = +m[3] * 60 + +m[4];
  return a <= b ? cur >= a && cur < b : cur >= a || cur < b;
}

/** The answers object for a pass: questionnaire (+ your follow-up answers) + the answers you gave to stopped questions. */
function answers(Qn) { const A = config.toAnswers(followups.applyToQuestionnaire(Qn)); A.__learned = Q.learned(); return A; }

async function run(opts = {}) {
  const settings = config.settings(opts.dry ? { mode: 'dry-run' } : undefined), Qraw = config.questionnaire();
  if (!Qraw) throw Error(`no questionnaire at ${paths.questionnaire()}: run \`autoapply setup\``);
  const dry = settings.mode !== 'live', report = { at: new Date().toISOString(), mode: dry ? 'dry-run' : 'live', sites: [], notes: [], questionsNew: [], needsYouNew: [] };
  if (!opts.now && !inHours(settings.active_hours)) { report.notes.push(`outside active hours (${settings.active_hours}): nothing to do`); return report; }
  const L = lock.acquire({ maxAgeMs: ((+settings.pass_time_limit_minutes || 15) + 10) * 60e3 });
  if (!L.ok) { report.notes.push(`another pass is running (pid ${L.by && L.by.pid}): skipped`); return report; }
  let S = null, killer = null;
  try {
    // 1. resume and facts
    const rw = watch.check(Qraw), A0 = answers(Qraw);
    let F = null;
    if (!rw.active) { report.notes.push('no resume found at resume.current_path / resume.updated_path'); if (!store.readJson(paths.state('warned-resume.json'), null)) { await notify.send(settings, 'Resume not found', 'Set resume.current_path (and updated_path) in your questionnaire to the file of your resume.', { Q: Qraw }); store.writeJson(paths.state('warned-resume.json'), { at: Date.now() }); } }
    else {
      try { F = facts.load(rw.active.file, A0, { hide: settings.privacy.hide_employer_names !== false, force: rw.changed }); } catch (e) { report.notes.push('resume could not be read: ' + e.message); }
      if (rw.changed) {
        const { parseFile } = require('./resume/parse'); let n = 0;
        try { n = followups.save(followups.generate(parseFile(rw.active.file).text, Qraw)); } catch { }
        report.notes.push(`resume ${rw.previous ? 'changed' : 'found'} (${rw.active.which}): facts rebuilt, ${n} new follow-up question(s)`);
        if (rw.previous) await notify.send(settings, 'Resume updated', `Using ${rw.active.file}. Facts rebuilt${n ? `; ${n} new question(s) from your resume: run \`autoapply questions\`` : ''}.`, { Q: Qraw });
      }
    }
    // 2. answer waiting open questions from the facts (LLM + code check)
    if (F && settings.llm.open_answers && llm.configured()) {
      const done = await open.fillPending({ facts: F, maxLen: +settings.llm.max_answer_chars || 450 }).catch(() => []);
      if (done.length) report.notes.push(`${done.length} waiting question(s) answered from your resume facts`);
    }
    const A = answers(Qraw), Qn = followups.applyToQuestionnaire(Qraw), prefs = Qn.preferences || {};
    // 3. email reading (optional, off by default: settings.email.read.enabled): job alerts + replies, IMAP or Gmail API, read-only
    let alerts = { linkedin: [], naukri: [], indeed: [] };
    if (email.canRead(settings)) {
      const rd = await require('./email/read').run(settings, { outbox, imap: opts.imap });
      alerts = rd.alerts; report.notes.push(...rd.notes);
    }
    // 4. sites
    const limitMs = (+settings.pass_time_limit_minutes || 15) * 60e3, deadline = Date.now() + limitMs;
    // your own adapters (<AUTOAPPLY_HOME>/sites, settings.sites.extra) are loaded again each pass; a broken one is reported and skipped
    const loaded = sites.load({ force: true, settings });
    for (const p of loaded.problems) report.notes.push(`site adapter ${p.file}: ${p.error} (skipped)`);
    const order = (opts.sites && opts.sites.length ? opts.sites : sites.names()).filter(n => sites.get(n));
    for (const name of order) {
      const site = sites.get(name), left = caps.left(name, settings, { dry });
      if (!settings.sites[name] || !settings.sites[name].enabled) continue;
      if (site.applies && left <= 0) { report.notes.push(`${name}: daily cap reached`); continue; }
      if (Date.now() > deadline) { report.notes.push(`${name}: pass time limit reached`); break; }
      if (!S) {
        S = opts.session || await openSession(settings, { headless: opts.headless });
        for (const n of S.notes || []) report.notes.push('browser: ' + n);
        killer = setTimeout(() => { S.halted = true; S.close(); }, limitMs + 2 * 60e3); killer.unref && killer.unref();
      }
      const ctx = { A, prefs, dry, max: Math.max(1, Math.min(+opts.max || +settings.per_pass_max || 3, site.applies ? left : 10)), deadline, resumeFile: rw.active && rw.active.file,
        alertIds: name === 'linkedin' ? alerts.linkedin : [], alertUrls: name === 'naukri' ? alerts.naukri : [] };
      let r;
      try { r = await site.pass(S, ctx); }
      catch (e) { r = { site: name, submitted: [], dryRuns: [], needsYou: [], notes: ['pass error: ' + String(e.message || e).slice(0, 200)], skipped: {}, recruiters: [] }; }
      if (r.submitted.length) caps.add(name, r.submitted.length);
      if (r.dryRuns.length) caps.add(name, r.dryRuns.length, { dry: true });
      for (const j of r.submitted) { store.log('SUBMITTED', name, `${j.company}, ${j.title}`, { url: j.url }); needs.done(j.url); }
      for (const j of r.dryRuns) store.log('DRY_RUN', name, `${j.company}, ${j.title}: ${(j.filled || []).map(f => `${f.q} = ${f.a}`).join('; ').slice(0, 300)}`, { url: j.url });
      for (const j of r.needsYou) {
        store.log('NEEDS_YOU', name, `${j.company}, ${j.title}: ${j.why}`, { url: j.url });
        if (needs.add({ site: name, ...j })) report.needsYouNew.push({ site: name, ...j });
        if (j.asked) for (const k of Q.add(j.asked, { site: name, ...j })) report.questionsNew.push(Q.all()[k].q);
      }
      for (const x of r.recruiters || []) outbox.recordRecruiter(x.email, x);
      // outreach to recruiters named in posts you applied to (queued; approve mode keeps them pending until you approve)
      if (settings.email.method !== 'none' && settings.email.outreach_to_recruiters !== false) {
        const appliedUrls = new Set([...r.submitted, ...r.dryRuns].map(j => j.url));
        for (const x of (r.recruiters || []).filter(x => appliedUrls.has(x.url))) {
          try {
            const p = Qraw.personal || {}, t = outbox.render('outreach', { title: x.title, company: x.company || 'your company', name: [p.first_name, p.last_name].filter(Boolean).join(' '), phone: [p.phone_country_code, p.phone].filter(Boolean).join(' '), pitch: Qraw.pitch || '' });
            const q = outbox.queue({ to: x.email, ...t, attach: rw.active && rw.active.file, kind: 'outreach', job: { title: x.title, company: x.company, url: x.url } }, settings, Qraw);
            if (q.refused) report.notes.push(`outreach to ${x.email} not queued: ${q.refused}`);
          } catch (e) { report.notes.push('outreach: ' + e.message); }
        }
      }
      report.sites.push({ site: name, submitted: r.submitted.length, dryRuns: r.dryRuns.length, needsYou: r.needsYou.length, tried: r.tried || 0, skipped: r.skipped, notes: r.notes });
    }
    // 5. new questions: try the resume facts at once (the jobs are retried next pass when covered)
    if (F && report.questionsNew.length && settings.llm.open_answers && llm.configured()) {
      const done = await open.fillPending({ facts: F, maxLen: +settings.llm.max_answer_chars || 450 }).catch(() => []);
      if (done.length) report.notes.push(`${done.length} new question(s) answered from your resume facts (used from the next pass)`);
    }
    // 6. follow-ups and the outbox
    if (settings.email.method !== 'none') {
      for (const x of outbox.dueFollowups(settings)) {
        try { const p = Qraw.personal || {}, t = outbox.render('followup', { subject: x.subject, title: (x.job && x.job.title) || 'role', name: [p.first_name, p.last_name].filter(Boolean).join(' ') });
          outbox.queue({ to: x.to, ...t, kind: 'followup', threadId: x.threadId, job: x.job }, settings, Qraw); } catch (e) { report.notes.push('follow-up: ' + e.message); }
      }
      const send = email.sender(settings, Qraw);
      if (send) { const f = await outbox.flush(settings, send, { dry }); report.email = { sent: f.sent.length, held: f.held.length, failed: f.failed.length, pending: outbox.pending().length }; }
    }
    // 7. notifications
    const fresh = report.needsYouNew.filter(j => j.url);
    if (fresh.length) {
      const qs = [...new Set(fresh.flatMap(j => (j.asked || []).map(a => a.q)))];
      const body = (qs.length ? `This couldn't be processed because it needs more answers. Questions:\n${qs.slice(0, 6).map(q => '- ' + q).join('\n')}\nAnswer with \`autoapply questions\`.\n\n` : '')
        + fresh.slice(0, 6).map(j => `- ${j.site}: ${j.company || ''} ${j.title || ''} - ${j.why}`).join('\n');
      await notify.send(settings, `${fresh.length} job(s) need you`, body, { Q: Qraw });
    }
    await dailySummary(settings, Qraw).catch(() => { });
  } finally {
    if (killer) clearTimeout(killer);
    if (S && !opts.session) await S.close();
    L.release();
  }
  store.writeJson(paths.state('last-pass.json'), report);
  return report;
}

// once a day, after settings.notify.daily_summary_at: today's numbers and what waits for you
async function dailySummary(settings, Qraw, now = new Date()) {
  const at = String(settings.notify.daily_summary_at || ''), m = at.match(/^(\d{1,2}):(\d\d)$/); if (!m) return false;
  if (now.getHours() * 60 + now.getMinutes() < +m[1] * 60 + +m[2]) return false;
  const day = store.stamp().day, last = store.readJson(paths.state('summary.json'), {}); if (last.day === day) return false;
  store.writeJson(paths.state('summary.json'), { day });
  await notify.send(settings, `Daily summary ${day}`, summaryText(day), { Q: Qraw });
  return true;
}
function summaryText(day = store.stamp().day) {
  const ev = store.events({ days: 2 }).filter(e => e.day === day), n = k => ev.filter(e => e.kind === k).length;
  return `Applied: ${n('SUBMITTED')}, dry runs: ${n('DRY_RUN')}, needs you: ${n('NEEDS_YOU')}, emails sent: ${n('EMAIL_SENT')}.\n`
    + `Questions waiting: ${Q.pending().length}. Jobs on the needs-you list: ${needs.list().length}. Emails waiting for approval: ${outbox.pending().length}.`;
}
module.exports = { run, inHours, answers, summaryText, dailySummary };
