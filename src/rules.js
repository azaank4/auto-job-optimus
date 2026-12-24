'use strict';
// Does a job fit your preferences? Pure functions (no network, no files), configured from questionnaire.preferences.
// check(job, prefs) -> { ok, why }. A job: { title, company, location, desc }.
const strip = s => String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;|&#160;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const esc = s => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const anyWord = (list, text) => (list || []).find(w => new RegExp('(^|[^a-z0-9])' + esc(String(w).toLowerCase()) + '([^a-z0-9]|$)').test(text));

// Smallest "minimum years" the posting asks for, or null. "0-3 years" -> 0; "5+ years of experience" -> 5; "founded 10 years ago" -> null.
function minYears(text) {
  const t = strip(text).toLowerCase(); let best = null;
  const re = /(\d{1,2})\s*(?:\+|plus)?\s*(?:(?:-|–|to)\s*(\d{1,2})\s*\+?\s*)?(?:years?|yrs?)\b([^.;\n]{0,60})/g; let m;
  while ((m = re.exec(t))) {
    re.lastIndex = m.index + m[0].length - (m[3] || '').length;
    const before = t.slice(Math.max(0, m.index - 50), m.index), after = m[3] || '';
    const req = /^\W*(?:of\s+)?(?:\w+\s+){0,3}(?:experience|exp\b|professional|industry|hands[- ]on|working)/.test(after)
      || (/(experience|minimum|at least|min\.?)\W*(?:of\W*)?$/.test(before) && !/\b(founded|since|ago|company|we have|our team)\b/.test(after.slice(0, 20)));
    if (!req) continue;
    const n = +m[1]; if (n > 25) continue; best = best === null ? n : Math.min(best, n);
  }
  return best;
}

function check(job, prefs = {}) {
  const title = strip(job.title).toLowerCase(), desc = strip(job.desc).slice(0, 15000);
  if (!title) return { ok: false, why: 'no title' };
  const must = prefs.title_must_match || [], ex = prefs.title_exclude || [];
  if (must.length && !anyWord(must, title)) return { ok: false, why: 'title does not match your roles' };
  const bad = anyWord(ex, title); if (bad) return { ok: false, why: `title has "${bad}"` };
  const exclCo = anyWord(prefs.company_exclude || [], strip(job.company).toLowerCase()); if (exclCo) return { ok: false, why: 'company excluded' };
  const max = prefs.max_years_required;
  if (max != null && max !== '') { const y = minYears(job.exp ? job.exp + ' years experience' : '') ?? minYears(desc); if (y != null && y > +max) return { ok: false, why: `asks for ${y}+ years` }; }
  return { ok: true, why: '' };
}
module.exports = { check, minYears, strip };
