'use strict';
// Daily caps: per site, a total for all sites, and one for emails. Counts are kept per local day in state/caps.json; a dry run counts
// separately (a dry run never uses up the live cap, but has the same cap so a test pass looks like a real one).
const paths = require('./paths'), store = require('./store');
const FILE = () => paths.state('caps.json');

function counts(day = store.stamp().day) {
  const c = store.readJson(FILE(), {});
  return c.day === day ? c : { day, live: {}, dry: {}, email: 0 };
}
function used(site, { dry = false, day } = {}) { const c = counts(day); return (dry ? c.dry : c.live)[site] || 0; }
function usedTotal({ dry = false, day } = {}) { const c = counts(day); return Object.values(dry ? c.dry : c.live).reduce((a, b) => a + b, 0); }

/** How many more applications `site` may make today: min(site cap - site count, total cap - total count). 0 = stop. */
function left(site, settings, { dry = settings.mode !== 'live', day } = {}) {
  const sc = settings.sites && settings.sites[site];
  if (!sc || !sc.enabled) return 0;
  const siteLeft = (+sc.daily_cap || 0) - used(site, { dry, day });
  const totalLeft = (+settings.daily_total_cap || 0) - usedTotal({ dry, day });
  return Math.max(0, Math.min(siteLeft, totalLeft));
}
function add(site, n = 1, { dry = false, day } = {}) {
  const c = counts(day), k = dry ? 'dry' : 'live';
  c[k][site] = (c[k][site] || 0) + n; store.writeJson(FILE(), c); return c[k][site];
}
// emails: one counter (live sends only; previews and approvals do not count)
function emailLeft(settings, day) { return Math.max(0, (+settings.email.daily_cap || 0) - (counts(day).email || 0)); }
function addEmail(n = 1, day) { const c = counts(day); c.email = (c.email || 0) + n; store.writeJson(FILE(), c); return c.email; }

module.exports = { counts, used, usedTotal, left, add, emailLeft, addEmail, FILE };
