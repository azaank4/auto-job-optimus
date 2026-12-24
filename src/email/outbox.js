'use strict';
// Outgoing email: every email the agent wants to send (outreach to a recruiter named in a job post, a follow-up, a summary to yourself)
// goes through this outbox. Rules, checked in code:
//   - recipients: only addresses in settings.email.allowed_recipients, or recruiter addresses found in job posts the agent read
//     (when allow_recruiters_from_job_posts is on), or your own address (notifications);
//   - approve mode (default): emails wait as "pending" until you approve them (`autoapply outbox approve <id|all>`);
//   - a daily cap (settings.email.daily_cap); one outreach per address; a follow-up only once, after followup_after_days;
//   - in dry-run mode nothing is sent, the email stays approved and is reported.
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const paths = require('../paths'), store = require('../store'), caps = require('../caps');
const FILE = () => paths.state('outbox.json'), RECRUITERS = () => paths.state('recruiters.json');
const EMAIL = /^[^\s@<>()",;]+@[^\s@<>()",;]+\.[a-z]{2,}$/i;
const low = s => String(s || '').trim().toLowerCase();

const all = () => store.readJson(FILE(), []);
const save = l => store.writeJson(FILE(), l);

// recruiter addresses found in job posts (job description text): only those are allowed for outreach
const FOUND = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const NOT_PERSON = /^(no-?reply|donotreply|do-not-reply|notifications?|alerts?|jobs-noreply|mailer-daemon|privacy|support|help|abuse|unsubscribe)@/i;
function emailsIn(text) { return [...new Set((String(text || '').match(FOUND) || []).map(low))].filter(e => EMAIL.test(e) && !NOT_PERSON.test(e) && !/\.(png|jpg|gif|svg|webp)$/.test(e)); }
function recordRecruiter(email, job) {
  const e = low(email); if (!EMAIL.test(e)) return false;
  const db = store.readJson(RECRUITERS(), {}); if (db[e]) return false;
  db[e] = { at: Date.now(), title: String(job.title || '').slice(0, 140), company: String(job.company || '').slice(0, 100), url: String(job.url || '').slice(0, 300), site: job.site || '' };
  store.writeJson(RECRUITERS(), db); return true;
}

/** Why `to` may receive email from the agent, or null. */
function allowedReason(to, settings, Q) {
  const e = low(to); if (!EMAIL.test(e)) return null;
  const own = low(Q && Q.personal && Q.personal.email);
  if (own && e === own) return 'yourself';
  if ((settings.email.allowed_recipients || []).map(low).includes(e)) return 'allowed list';
  if (settings.email.allow_recruiters_from_job_posts && store.readJson(RECRUITERS(), {})[e]) return 'recruiter from a job post';
  return null;
}

/** Queues one email. kind: outreach | followup | notify. Returns the item, or { refused } with the reason. */
function queue({ to, subject, text, attach = null, kind = 'outreach', job = null, threadId = null, replyTo = null }, settings, Q, now = Date.now()) {
  const why = allowedReason(to, settings, Q);
  if (!why) return { refused: `${to} is not an allowed recipient (add it to email.allowed_recipients, or it must come from a job post)` };
  const l = all(), e = low(to);
  if (kind === 'outreach' && l.some(x => x.kind === 'outreach' && x.to === e && x.status !== 'rejected')) return { refused: 'an outreach email to this address exists already' };
  if (kind === 'followup' && l.some(x => x.kind === 'followup' && x.to === e)) return { refused: 'a follow-up to this address exists already' };
  if (attach && !fs.existsSync(attach)) return { refused: 'the attachment does not exist: ' + path.basename(attach) };
  const item = { id: crypto.randomBytes(4).toString('hex'), at: now, kind, to: e, why, subject: String(subject).slice(0, 200), text: String(text).slice(0, 8000), attach, job, threadId, replyTo,
    status: settings.email.approve_mode === false || kind === 'notify' ? 'approved' : 'pending' };
  l.push(item); save(l); return item;
}
function approve(idOrAll) { const l = all(); let n = 0; for (const x of l) if (x.status === 'pending' && (idOrAll === 'all' || x.id === idOrAll)) { x.status = 'approved'; x.approvedAt = Date.now(); n++; } save(l); return n; }
function reject(id) { const l = all(); const x = l.find(y => y.id === id && y.status === 'pending'); if (!x) return 0; x.status = 'rejected'; save(l); return 1; }
const pending = () => all().filter(x => x.status === 'pending');

/** Sends the approved emails within today's cap. send: ({to, subject, text, attach, threadId}) -> { id, threadId }. */
async function flush(settings, send, { dry = settings.mode !== 'live', max = 20 } = {}) {
  const l = all(), out = { sent: [], held: [], failed: [] };
  for (const x of l.filter(y => y.status === 'approved').slice(0, max)) {
    if (x.kind !== 'notify' && caps.emailLeft(settings) <= 0) { out.held.push({ id: x.id, why: 'daily email cap reached' }); continue; }
    if (dry && x.kind !== 'notify') { out.held.push({ id: x.id, why: 'dry-run mode: not sent' }); continue; }
    try {
      const r = await send(x); x.status = 'sent'; x.sentAt = Date.now(); x.messageId = r && r.id; x.threadId = (r && r.threadId) || x.threadId;
      if (x.kind !== 'notify') caps.addEmail(1);
      out.sent.push({ id: x.id, to: x.to, kind: x.kind });
      store.log('EMAIL_SENT', 'email', `${x.kind} to ${x.to}: ${x.subject}`);
    } catch (e) { x.lastError = String(e.message || e).slice(0, 200); x.tries = (x.tries || 0) + 1; if (x.tries >= 3) x.status = 'failed'; out.failed.push({ id: x.id, why: x.lastError }); }
  }
  save(l); return out;
}

// follow-ups: an outreach sent followup_after_days ago (and at most 21 days ago), no follow-up yet, no reply seen
function dueFollowups(settings, now = Date.now()) {
  const days = +settings.email.followup_after_days || 7, l = all();
  return l.filter(x => x.kind === 'outreach' && x.status === 'sent' && !x.replied && now - x.sentAt >= days * 864e5 && now - x.sentAt <= 21 * 864e5 && !l.some(y => y.kind === 'followup' && y.to === x.to));
}
function markReplied(to) { const l = all(); let n = 0; for (const x of l) if (x.to === low(to) && !x.replied) { x.replied = Date.now(); n++; } save(l); return n; }

// templates: templates/emails/<name>.txt, first line "Subject: ...", {{placeholders}} from vars (missing ones -> the email is refused)
function render(name, vars, dir = path.join(paths.REPO, 'templates', 'emails')) {
  const custom = paths.file('templates', name + '.txt'), f = fs.existsSync(custom) ? custom : path.join(dir, name + '.txt');
  const raw = fs.readFileSync(f, 'utf8'), missing = [];
  const out = raw.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => { const v = vars[k]; if (v == null || v === '') { missing.push(k); return ''; } return String(v); });
  if (missing.length) throw Error(`template ${name}: missing ${[...new Set(missing)].join(', ')}`);
  const m = out.match(/^Subject:\s*(.*)\r?\n\r?\n?([\s\S]*)$/); if (!m) throw Error(`template ${name}: the first line must be "Subject: ..."`);
  return { subject: m[1].trim(), text: m[2].trim() + '\n' };
}
module.exports = { queue, approve, reject, pending, flush, all, dueFollowups, markReplied, render, emailsIn, recordRecruiter, allowedReason, FILE };
