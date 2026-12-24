'use strict';
// The "needs you" list (apply later): every application a pass started but could not finish — a question your answers do not
// cover, a CAPTCHA, a test, a form the agent cannot read, a submit the portal did not confirm — lands here with the reason, so no job
// is left half done without a trace. A job that is later submitted (a retry after your answers covered the question) is taken off.
const paths = require('./paths'), store = require('./store');
const FILE = () => paths.state('needs-you.jsonl');

const list = () => store.readJsonl(FILE());

/** Adds (or refreshes) one job; returns true when it is new on the list. */
function add({ site, title = '', company = '', url, why, asked }, now = new Date()) {
  if (!/^https?:\/\//.test(String(url || ''))) return false;
  const items = list(), at = now.toISOString(), reason = String(why || 'the application stopped before it was sent').replace(/\s+/g, ' ').trim().slice(0, 400);
  const old = items.find(i => i.url === url);
  if (old) { old.why = reason; old.lastAt = at; old.times = (old.times || 1) + 1; if (asked) old.asked = asked; store.writeJsonl(FILE(), items); return false; }
  items.push({ at, site, title: String(title).slice(0, 160), company: String(company).slice(0, 120), url: String(url).slice(0, 400), why: reason, ...(asked ? { asked } : {}) });
  store.writeJsonl(FILE(), items);
  return true;
}
/** Takes a job off (it was submitted, or you dealt with it). */
function done(url) {
  const items = list(), keep = items.filter(i => i.url !== url);
  if (keep.length === items.length) return false;
  store.writeJsonl(FILE(), keep); return true;
}
module.exports = { list, add, done, FILE };
