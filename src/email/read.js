'use strict';
// Optional email reading (OFF by default). settings.email.read:
//   enabled: false            nothing connects and nothing is read until you set this to true
//   method: imap | gmail_api  imap = any IMAP server with an app password (EMAIL_IMAP_PASSWORD in .env); gmail_api = the Gmail API token
//   job_alerts: true          find job links in job-alert emails (LinkedIn, Naukri, Indeed)
//   replies: true             notice replies to emails the tool sent (no follow-up goes to someone who answered)
// Read-only either way: nothing in the mailbox is moved, deleted, flagged or marked read.
const alerts = require('./alerts');

const EMPTY = () => ({ linkedin: [], naukri: [], indeed: [], read: 0 });

/** null when reading is off; otherwise 'imap' or 'gmail_api'. */
function method(settings) {
  const r = settings && settings.email && settings.email.read;
  if (!r || r.enabled !== true) return null;
  const m = String(r.method || 'imap').toLowerCase().replace('-', '_');
  return m === 'gmail_api' ? 'gmail_api' : m === 'imap' ? 'imap' : null;
}

/** One reading step of a pass. Returns { alerts, replies, notes }. opts.imap: options for imap.open (tests). */
async function run(settings, { outbox, imap: imapOpts } = {}) {
  const out = { alerts: EMPTY(), replies: [], notes: [] }, m = method(settings);
  if (!m) return out;
  const r = settings.email.read, wantAlerts = r.job_alerts !== false && settings.email.read_job_alerts !== false, wantReplies = r.replies !== false && !!outbox;
  if (!wantAlerts && !wantReplies) return out;
  if (m === 'gmail_api') {
    const g = require('./gmail-api');
    if (!g.connected()) { out.notes.push('email reading: Gmail is not connected (autoapply gmail connect)'); return out; }
    try {
      if (wantAlerts) out.alerts = await alerts.collect(g);
      if (wantReplies) out.replies = await alerts.replies(g, outbox).catch(() => []);
    } catch (e) { out.notes.push('email reading: ' + String(e.message).slice(0, 120)); }
  } else {
    let s = null;
    try {
      s = await require('./imap').open(settings, imapOpts);
      await s.examine();
      if (wantAlerts) out.alerts = await alerts.collectImap(s, { max: +r.max_messages || 15, sinceDays: +r.since_days || 3 });
      if (wantReplies) out.replies = await alerts.repliesImap(s, outbox);
    } catch (e) { out.notes.push('email reading: ' + String(e.message).slice(0, 120)); }
    finally { if (s) await s.logout(); }
  }
  const a = out.alerts;
  if (wantAlerts) out.notes.push(`job alerts: ${a.read} email(s), ${a.linkedin.length + a.naukri.length + a.indeed.length} job link(s)`);
  if (out.replies.length) out.notes.push(`replies: ${out.replies.length} recruiter(s) wrote back`);
  return out;
}

/** For `autoapply doctor`: one line describing reading, and whether it works (IMAP: login + EXAMINE + LOGOUT). */
async function check(settings, imapOpts) {
  const m = method(settings);
  if (!m) return { ok: true, text: 'email reading: off (optional, see docs/GMAIL.md)' };
  if (m === 'gmail_api') {
    const g = require('./gmail-api');
    return g.connected() ? { ok: true, text: 'email reading: on, Gmail API (read-only)' } : { ok: false, text: 'email reading: on, but Gmail is not connected (autoapply gmail connect)' };
  }
  let s = null;
  try {
    const imap = require('./imap'), c = imap.conf(settings);
    s = await imap.open(settings, imapOpts); const b = await s.examine();
    return { ok: true, text: `email reading: on, IMAP ${c.host}:${c.port} as ${c.user}, ${b.exists} message(s) in ${c.mailbox} (read-only)` };
  } catch (e) { return { ok: false, text: 'email reading: ' + e.message }; }
  finally { if (s) await s.logout(); }
}
module.exports = { method, run, check };
