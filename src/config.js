'use strict';
// Settings and questionnaire. Defaults come from templates/settings.example.yaml; the user's <AUTOAPPLY_HOME>/settings.yaml overrides
// them key by key. The questionnaire is turned into the flat answers object the form filler uses (toAnswers).
const fs = require('fs'), path = require('path'), YAML = require('yaml');
const paths = require('./paths');

const readYaml = f => { try { return YAML.parse(fs.readFileSync(f, 'utf8')) || {}; } catch (e) { if (e.code === 'ENOENT') return null; throw Error(`${f}: ${e.message}`); } };
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function merge(a, b) {
  if (!isObj(a) || !isObj(b)) return b === undefined ? a : b;
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) out[k] = isObj(v) && isObj(a[k]) ? merge(a[k], v) : v;
  return out;
}

const DEFAULTS = () => readYaml(path.join(paths.REPO, 'templates', 'settings.example.yaml'));
function settings(override) {
  const s = merge(DEFAULTS(), readYaml(paths.settings()) || {});
  const out = override ? merge(s, override) : s;
  out.mode = out.mode === 'live' ? 'live' : 'dry-run';   // anything but the exact word "live" is a dry run
  out.browser.profile_dir = paths.expand(out.browser.profile_dir || paths.file('browser-profile'));
  return out;
}
function questionnaire() { return readYaml(paths.questionnaire()); }

const num = v => v === '' || v == null || !Number.isFinite(+v) ? null : +v;
const bool = v => v === true || v === false ? v : /^(true|yes|y)$/i.test(String(v)) ? true : /^(false|no|n)$/i.test(String(v)) ? false : null;
const str = v => v == null || String(v).trim() === '' ? null : String(v).trim();
const list = v => Array.isArray(v) ? v.map(x => String(x).trim()).filter(Boolean) : str(v) ? String(v).split(',').map(x => x.trim()).filter(Boolean) : [];

// the key a question is stored under (lower case, letters/digits only, single spaces, first 100 characters); the same in the page
const qkey = q => String(q || '').toLowerCase().replace(/\*?\s*(yes\s*no|no\s*yes)\s*$/, '').replace(/\*/g, ' ').replace(/[^a-z0-9+#./ ]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100);

/** questionnaire (parsed YAML) -> the flat answers object used by the matcher. Missing values stay null (never guessed). */
function toAnswers(Q = {}) {
  const p = Q.personal || {}, w = Q.work || {}, c = Q.compensation || {}, l = Q.location || {}, a = Q.authorization || {};
  const sk = Q.skills || {}, ed = Q.education || {}, po = Q.policies || {}, r = Q.resume || {};
  const skillYears = {};
  for (const [k, v] of Object.entries(sk.years || {})) if (num(v) != null) skillYears[String(k).toLowerCase().trim()] = num(v);
  const languages = {};
  for (const [k, v] of Object.entries(sk.languages || {})) if (str(v)) languages[String(k).toLowerCase()] = String(v).toLowerCase();
  const extra = {};
  for (const [k, v] of Object.entries(Q.extra_answers || {})) if (str(v)) extra[qkey(k)] = String(v).trim();
  const firstName = str(p.first_name), lastName = str(p.last_name);
  return {
    firstName, lastName, name: [firstName, lastName].filter(Boolean).join(' ') || null,
    email: str(p.email), phone: str(p.phone), phoneCountryCode: str(p.phone_country_code),
    city: str(p.city), state: str(p.state), country: str(p.country),
    linkedin: str(p.linkedin), github: str(p.github), portfolio: str(p.portfolio),
    gender: str(p.gender), dateOfBirth: str(p.date_of_birth), citizenship: str(p.citizenship), passportCountry: str(p.passport_country),
    employed: bool(w.currently_employed), currentTitle: str(w.current_title), currentCompany: str(w.current_company),
    previousCompanies: list(w.previous_companies),
    totalYears: num(w.total_years), fullTimeYears: num(w.full_time_years) ?? num(w.total_years),
    noticeDays: num(w.notice_period_days), servingNotice: bool(w.serving_notice), immediateJoiner: bool(w.immediate_joiner),
    lastWorkingDay: str(w.last_working_day),
    currency: str(c.currency) || 'INR', currentCtc: num(c.current_ctc), expectedCtc: num(c.expected_ctc), minCtc: num(c.minimum_ctc),
    minMonthlyInHand: num(c.minimum_monthly_in_hand), useLakhs: bool(c.use_lakhs) !== false, negotiable: bool(c.negotiable),
    okCities: list(l.ok_cities), relocate: bool(l.open_to_relocate), remoteOk: bool(l.remote_ok), hybridOk: bool(l.hybrid_ok),
    onsiteOk: bool(l.onsite_ok), inPersonInterview: bool(l.in_person_interview_ok),
    authorizedCountries: list(a.authorized_countries).map(x => x.toLowerCase()), needsSponsorship: bool(a.needs_sponsorship),
    skillYears, skillNo: list(sk.none).map(x => x.toLowerCase()), unlistedSkill: sk.unlisted_skill_policy === 'zero' ? 'zero' : 'ask',
    languages, education: str(ed.highest), graduationYear: num(ed.graduation_year),
    contractOk: bool(po.contract_ok), internshipOk: bool(po.internship_ok), shiftsOk: bool(po.shifts_ok), bondOk: bool(po.bond_ok),
    acceptPolicies: bool(po.accept_privacy_policies), appliedBefore: bool(po.applied_before), over18: bool(po.over_18),
    aiCodingTools: bool(po.ai_coding_tools_ok), remoteSetup: bool(po.work_from_home_setup),
    pitch: str(Q.pitch), extra, linkedinResumeName: str(r.linkedin_resume_name),
  };
}

// fields the agent needs before it can apply anywhere; missing ones become questions for the user (`autoapply questions`)
const REQUIRED = [
  ['personal.first_name', 'What is your first name?'], ['personal.last_name', 'What is your last name?'], ['personal.email', 'Which email address should portals see?'],
  ['personal.phone', 'What is your phone number (without the country code)?'], ['personal.city', 'Which city do you live in?'], ['personal.country', 'Which country do you live in?'],
  ['work.total_years', 'How many years of professional experience do you have in total?'], ['work.notice_period_days', 'What is your notice period, in days?'],
  ['compensation.current_ctc', 'What is your current yearly CTC (in your currency)?'], ['compensation.expected_ctc', 'What is your expected yearly CTC?'],
  ['resume.current_path', 'Where is your current resume stored (full path)?'],
];
const get = (o, k) => k.split('.').reduce((x, p) => (x == null ? x : x[p]), o);
function missing(Q) { return REQUIRED.filter(([k]) => str(get(Q || {}, k)) == null).map(([k, q]) => ({ field: k, q })); }

module.exports = { settings, questionnaire, toAnswers, missing, qkey, merge, readYaml, REQUIRED };
