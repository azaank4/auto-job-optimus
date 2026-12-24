'use strict';
// Job-alert emails -> jobs to try first. Only when email reading is switched on (email.read.enabled). Reads (Gmail API or IMAP, read-only) the alert emails of the last 3 days from LinkedIn, Naukri and
// Indeed, takes the job links out of their bodies and hands them to the site passes. Nothing in the mailbox is changed. Each email is
// read once (state/alerts-seen.json). Also notes replies from addresses you emailed (outbox) so no follow-up goes to them.
const paths = require('../paths'), store = require('../store'), mime = require('./mime');

const QUERY = 'newer_than:3d (from:jobalerts-noreply@linkedin.com OR from:jobs-noreply@linkedin.com OR from:naukri.com OR from:alert@indeed.com OR from:indeed.com) -in:sent';
const SEEN = () => paths.state('alerts-seen.json');

/** Pure: the job links in alert email bodies, by site. */
function linksIn(texts) {
  const out = { linkedin: new Set(), naukri: new Set(), indeed: new Set() };
  for (const raw of [].concat(texts || [])) {
    const t = String(raw).replace(/&amp;/g, '&').replace(/=\r?\n/g, '');
    for (const m of t.matchAll(/linkedin\.com\/(?:comm\/)?jobs\/view\/(?:[^/?"'\s]*-)?(\d{8,12})/g)) out.linkedin.add(m[1]);
    for (const m of t.matchAll(/https:\/\/www\.naukri\.com\/job-listings-[A-Za-z0-9-]+/g)) out.naukri.add(m[0]);
    for (const m of t.matchAll(/indeed\.[a-z.]+\/(?:rc\/clk|viewjob|pagead\/clk)[^"'\s]*?[?&]jk=([0-9a-f]{16})/g)) out.indeed.add(m[1]);
  }
  return { linkedin: [...out.linkedin], naukri: [...out.naukri], indeed: [...out.indeed] };
}

/** { linkedin: [ids], naukri: [urls], indeed: [keys], read } from new alert emails. gmail: the gmail-api module (tests: a fake). */
async function collect(gmail = require('./gmail-api'), { max = 15 } = {}) {
  const seen = store.readJson(SEEN(), {}), msgs = (await gmail.search(QUERY, { max: 30 })).filter(m => !seen[m.id]).slice(0, max);
  const texts = [];
  for (const m of msgs) { const full = await gmail.get(m.id); for (const b of gmail.bodies(full)) texts.push(b.text); seen[m.id] = Date.now(); }
  const cut = Date.now() - 30 * 864e5; for (const k of Object.keys(seen)) if (seen[k] < cut) delete seen[k];
  store.writeJson(SEEN(), seen);
  return { ...linksIn(texts), read: msgs.length };
}

/** Marks outreach recipients who wrote back (any email from them since we wrote). Returns the addresses. */
async function replies(gmail, outbox) {
  const sent = outbox.all().filter(x => x.kind === 'outreach' && x.status === 'sent' && !x.replied);
  const found = [];
  for (const x of sent.slice(0, 20)) {
    const after = Math.floor(x.sentAt / 1000);
    const hits = await gmail.search(`from:${x.to} after:${after}`, { max: 1 });
    if (hits.length) { outbox.markReplied(x.to); found.push(x.to); }
  }
  return found;
}
// --- the same over IMAP (src/email/imap.js: EXAMINE + BODY.PEEK, nothing in the mailbox changes) ---
const SENDERS = ['jobalerts-noreply@linkedin.com', 'jobs-noreply@linkedin.com', 'naukri.com', 'indeed.com'];

/** Like collect(), from an open IMAP session (mailbox already EXAMINEd). Each message is read once (key: uidvalidity + uid). */
async function collectImap(imap, { max = 15, sinceDays = 3, senders = SENDERS } = {}) {
  const seen = store.readJson(SEEN(), {}), since = Date.now() - sinceDays * 864e5, key = uid => `imap:${imap.uidValidity || 0}:${uid}`;
  const uids = new Set();
  for (const f of senders) for (const u of await imap.search({ since, from: f })) uids.add(u);
  const fresh = [...uids].sort((a, b) => b - a).filter(u => !seen[key(u)]).slice(0, max);
  const texts = [];
  for (const m of await imap.fetch(fresh)) { texts.push(mime.decodeText(m)); seen[key(m.uid)] = Date.now(); }
  const cut = Date.now() - 30 * 864e5; for (const k of Object.keys(seen)) if (seen[k] < cut) delete seen[k];
  store.writeJson(SEEN(), seen);
  return { ...linksIn(texts), read: fresh.length };
}

/** Like replies(), over IMAP: an email from the address that arrived after we wrote marks it as answered. */
async function repliesImap(imap, outbox) {
  const sent = outbox.all().filter(x => x.kind === 'outreach' && x.status === 'sent' && !x.replied);
  const found = [];
  for (const x of sent.slice(0, 20)) {
    const hits = await imap.search({ since: x.sentAt, from: x.to });
    if (!hits.length) continue;
    const later = (await imap.fetch(hits.slice(-5), { body: false })).some(m => (m.internalDate || 0) > x.sentAt);
    if (later) { outbox.markReplied(x.to); found.push(x.to); }
  }
  return found;
}
module.exports = { linksIn, collect, replies, collectImap, repliesImap, QUERY, SENDERS };
