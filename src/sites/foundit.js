'use strict';
// Foundit (EXPERIMENTAL, READ-ONLY): no apply flow yet. A pass reads the newest postings for your keywords, checks them against your
// preferences and lists the ones that fit in the "needs you" list ("apply by hand"). It never clicks Apply.
const rules = require('../rules');
const { jitter } = require('../browser/session');
const C = require('./common');

const HOST = /(^|\.)foundit\.(in|com|sg|my|ae)$/;
const searchUrl = (q, l) => `https://www.foundit.in/srp/results?query=${encodeURIComponent(q)}${l ? '&locations=' + encodeURIComponent(l) : ''}&sort=1`;
function pageCards() {
  const t = s => (s || '').replace(/\s+/g, ' ').trim(), out = [], seen = new Set();
  for (const a of document.querySelectorAll('a[href*="/job/"]')) {
    const url = a.href.split('?')[0]; if (seen.has(url)) continue; seen.add(url);
    const card = a.closest('[class*="card" i], li, article') || a;
    out.push({ url, title: t(a.innerText).slice(0, 140), company: t((card.querySelector('[class*="company" i]') || {}).innerText).slice(0, 80), desc: t(card.innerText).slice(0, 1500) });
  }
  return out.slice(0, 25);
}
async function pass(S, ctx) {
  const r = C.newResult('foundit', ctx.dry), seen = C.seenStore('foundit'), prefs = ctx.prefs || {};
  const page = await S.tab(HOST); let listed = 0;
  for (const q of (prefs.search_keywords || prefs.roles || []).slice(0, 3)) {
    if (Date.now() > ctx.deadline) break;
    await S.goto(page, searchUrl(q, prefs.search_location), 4000);
    const cards = await S.eval(page, pageCards);
    r.notes.push(`search "${q}": ${cards.length} jobs`);
    for (const c of cards) {
      if (seen.get(c.url)) { C.skip(r, 'seen before'); continue; }
      seen.mark(c.url, 'listed');
      const fit = rules.check(c, prefs); if (!fit.ok) { C.skip(r, fit.why); continue; }
      if (listed++ >= 10) break;
      r.needsYou.push({ title: c.title, company: c.company, url: c.url, why: 'Foundit is read-only in this version: apply by hand if it interests you' });
    }
    await jitter(3000, 6000);
  }
  return r;
}
module.exports = { name: 'foundit', host: HOST, applies: false, experimental: true, loginUrl: 'https://www.foundit.in/rio/login', pass, searchUrl };
