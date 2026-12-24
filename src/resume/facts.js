'use strict';
// Resume text -> the facts file used to answer open questions, plus a deny list of names that must never appear in an answer.
// With privacy.hide_employer_names on (default), employers, clients, schools, your own name, emails, phone numbers and links are taken
// out of the facts; the names found go to the deny list (kept beside the facts, used by the answer check), never into the facts.
const crypto = require('crypto');
const paths = require('../paths'), store = require('../store'), { parseFile } = require('./parse');

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g, URL_RE = /\b(?:https?:\/\/|www\.)\S+|\b[\w-]+\.(?:com|io|ai|in|org|net|dev|app|co)(?:\/\S*)?\b/gi;
const PHONE = /(?:\+\d{1,3}[\s-]?)?(?:\d[\s-]?){9,12}\d/g;
const ORG_WORD = /\b(?:college|university|institute|school|academy|labs?|inc|ltd|llc|llp|corp(?:oration)?|pvt|private limited|technologies|solutions|consulting|gmbh|limited)\b/i;
const clean = s => String(s || '').replace(/\s+/g, ' ').trim();
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const nameRe = n => new RegExp('(^|[^a-z0-9])' + esc(n.toLowerCase()).replace(/\s+/g, '\\s*') + '(?=$|[^a-z0-9])', 'i');

// Names of clients/companies in running text ("for Bluefinch Retail, our largest client", "client: Some Co"). Best effort: what this
// misses is still caught by the answer check (a capitalised word in an answer must appear in the facts).
const CAPS = "(?:[A-Z][\\w&.'-]*\\s?){1,4}";
const SUFFIX = /\b(?:Retail|Health|Healthcare|Hospital|Clinic|Bank|Capital|Group|Holdings|Motors|Pharma|Insurance|Realty|Foods|Media|Systems|Labs?|Inc|Ltd|LLC|LLP|Corp|Corporation|Technologies|Solutions|Ventures|Partners|Enterprises)\b/;
function clientNames(line) {
  const out = [], L = String(line);
  for (const re of [new RegExp('\\b(?:for|at|with|to|from)\\s+(' + CAPS + ')(?=,?\\s+(?:(?:our|a|the|an|their|my)\\s+)?(?:[a-z]+\\s+){0,2}(?:client|customer|company|partner|employer|account|brand)s?\\b)', 'g'),
    new RegExp('\\b(?:client|customer|partner|employer|company)s?\\s*(?:[,:-]\\s*|\\s+(?:named|called)\\s+|\\s+)(' + CAPS + ')', 'g'),
    new RegExp('\\b(?:for|at|with)\\s+(' + CAPS + ')', 'g')]) {
    for (const m of L.matchAll(re)) {
      const name = clean(m[1]).replace(/[.,]$/, ''); if (!name || /^(I|AI|A|An|The)$/.test(name)) continue;
      if (/-(based|facing|level|wide|first)$/i.test(name) || /^(US|UK|EU|USA|Indian|American|European|Global|Enterprise|Startup)$/i.test(name)) continue;
      if (re.source.startsWith('\\b(?:for|at|with)\\s+(') && !SUFFIX.test(name)) continue;
      out.push(name);
    }
  }
  return out;
}

function normDeny(deny) {
  const seen = new Set();
  return [].concat(deny || []).map(clean).filter(n => n.length >= 3 && !/^(ai|the|and|labs?|inc|ltd|llc|college|school|university|engineering|limited)$/i.test(n)).filter(n => !seen.has(n.toLowerCase()) && seen.add(n.toLowerCase()));
}

/** Removes every denied name, email, link and phone number. A clause that named a denied name is dropped whole. */
function sanitize(text, deny) {
  const D = normDeny(deny).map(nameRe);
  return String(text || '').split('\n').map(line => {
    const head = (line.match(/^\s*(?:[-*•]|#{1,4})\s*/) || [''])[0];
    const parts = line.slice(head.length).split(/(?<=;)\s+|(?<=\.)\s+(?=[A-Z])/);
    const kept = parts.filter(p => !D.some(re => re.test(p))).map(p => p.replace(EMAIL, '').replace(URL_RE, '').replace(PHONE, m => m.replace(/\D/g, '').length >= 10 ? '' : m).replace(/\(\s*\)|\s+([,.;])/g, '$1').replace(/\s{2,}/g, ' ').trim()).filter(Boolean);
    return kept.length ? head + kept.join(' ').replace(/;$/, '') : '';
  }).filter((l, i, a) => clean(l) || (i > 0 && clean(a[i - 1]))).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/** The names from the questionnaire answers that must never appear in an answer. */
function denyFromAnswers(A = {}) {
  const out = [A.name, A.firstName, A.lastName, A.currentCompany, ...(A.previousCompanies || [])];
  if (A.education) for (const p of String(A.education).split(/,|\bfrom\b|\bat\b/)) if (ORG_WORD.test(p)) out.push(p);
  return out.filter(Boolean);
}

/** Pure: resume text + answers -> { facts, deny }. hide=false keeps names (only contact details are removed). */
function buildFacts(text, A = {}, { hide = true } = {}) {
  const deny = [...denyFromAnswers(A)];
  let lines = String(text || '').split('\n').map(clean).filter(Boolean);
  // the header (the first lines up to the first section heading) holds the name and contact details: the name goes to the deny list
  const firstHeading = lines.findIndex(l => /^(##\s*)?(summary|profile|experience|work experience|education|skills|projects|technical skills|about)\b/i.test(l));
  if (firstHeading > 0 && firstHeading <= 6) { const n = lines.slice(0, firstHeading).find(l => /^[A-Z][a-zA-Z.'-]+(\s+[A-Z][a-zA-Z.'-]+){1,3}$/.test(l)); if (n) deny.push(n); lines = lines.slice(firstHeading); }
  if (hide) {
    for (let i = 0; i < lines.length; i++) {
      for (const part of lines[i].split(/[,;|]| - | – | (?:at|from) /)) {
        const p = clean(part.replace(/\b(19|20)\d\d\b.*$/, ''));
        if (ORG_WORD.test(p) && /^[A-Z]/.test(p) && p.split(' ').length <= 9 && !/^(Built|Led|Own|Implemented|Applied|Designed|Developed|Created|Certified)\b/.test(p)) {
          deny.push(p); lines[i] = clean(lines[i].replace(p, '').replace(/,\s*(?=,|$|\d)/, ' ').replace(/\s+,/g, ','));
        }
      }
      deny.push(...clientNames(lines[i]));
    }
  }
  const extra = [];
  const LEGAL = /\s+(?:inc|ltd|llc|llp|corp(?:oration)?|pvt|private|limited|gmbh|labs?|technologies|systems|solutions|group|holdings)\.?$/i;
  const COMMON = /^(the|global|national|international|data|cloud|digital|smart|tech|open|new|united|first|best|computer|software|state|city|government|public|private|my|our)$/i;
  for (const n of normDeny(deny)) {
    let short = n; for (let i = 0; i < 4; i++) short = short.replace(LEGAL, '').trim();
    if (short !== n && short.length >= 4) extra.push(short);
    const first = n.split(/\s+/)[0]; if (n.includes(' ') && (ORG_WORD.test(n) || LEGAL.test(n)) && first.length >= 5 && !COMMON.test(first)) extra.push(first);
  }
  const all = normDeny([...deny, ...extra]);
  return { facts: sanitize(lines.join('\n'), hide ? all : normDeny(denyFromAnswers({ name: A.name }))), deny: all };
}

const FILE = () => paths.state('facts.json');
const sha = s => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 12);

/** Builds (or reuses) the facts for the active resume file. Returns { facts, deny, file, builtAt } or null. */
function load(resumeFile, A, { hide = true, force = false } = {}) {
  const old = store.readJson(FILE(), null);
  if (!resumeFile) return old && old.facts ? old : null;
  const { text } = parseFile(resumeFile);
  const key = sha(text) + ':' + sha(JSON.stringify(denyFromAnswers(A))) + ':' + (hide ? 1 : 0);
  if (!force && old && old.key === key && old.facts) return old;
  const built = buildFacts(text, A, { hide });
  const out = { v: 1, key, file: resumeFile, builtAt: new Date().toISOString(), chars: text.length, facts: built.facts, deny: built.deny };
  store.writeJson(FILE(), out);
  return out;
}
module.exports = { buildFacts, sanitize, clientNames, denyFromAnswers, normDeny, load, FILE, nameRe, EMAIL, PHONE };
