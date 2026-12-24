'use strict';
// The setup questions, one per questionnaire field, shared by `autoapply setup` (terminal) and the setup page (`autoapply web`).
// kind: '' text, 'num' a number, 'bool' yes/no (empty = always ask me), 'list' comma separated.
const QUESTIONS = [
  ['personal.first_name', 'First name'], ['personal.last_name', 'Last name'], ['personal.email', 'Email address portals should see'],
  ['personal.phone_country_code', 'Phone country code'], ['personal.phone', 'Phone number (without country code)'],
  ['personal.city', 'City you live in'], ['personal.state', 'State / region'], ['personal.country', 'Country'],
  ['personal.linkedin', 'LinkedIn profile URL'], ['personal.github', 'GitHub URL (optional)'],
  ['work.current_title', 'Current job title'], ['work.current_company', 'Current company (kept out of free-text answers)'],
  ['work.total_years', 'Total years of professional experience', 'num'], ['work.notice_period_days', 'Notice period in days', 'num'],
  ['work.serving_notice', 'Already serving notice? (yes/no)', 'bool'], ['work.immediate_joiner', 'Can you join immediately? (yes/no)', 'bool'],
  ['compensation.currency', 'Currency (e.g. INR, USD)'], ['compensation.current_ctc', 'Current yearly CTC (number)', 'num'],
  ['compensation.expected_ctc', 'Expected yearly CTC (number)', 'num'], ['compensation.minimum_ctc', 'Minimum yearly CTC you accept (number, optional)', 'num'],
  ['location.ok_cities', 'Cities you will work in (comma separated)', 'list'], ['location.open_to_relocate', 'Open to relocate elsewhere? (yes/no/empty = ask me)', 'bool'],
  ['location.remote_ok', 'Remote OK? (yes/no)', 'bool'], ['authorization.authorized_countries', 'Countries you may work in without sponsorship (comma separated)', 'list'],
  ['education.highest', 'Highest degree (e.g. B.Tech in Computer Science)'],
  ['preferences.search_keywords', 'Job search keywords (comma separated)', 'list'], ['preferences.title_exclude', 'Skip titles with these words (comma separated)', 'list'],
  ['preferences.max_years_required', 'Skip jobs asking for more years than', 'num'],
  ['resume.current_path', 'Where is your CURRENT resume stored? (full path: PDF, DOCX, TeX or TXT)'],
  ['resume.updated_path', 'Where will you put an UPDATED resume? (e.g. ~/Downloads/resume.pdf; it wins when newer)'],
];

/** Sets one answer in a YAML document (yaml's Document), converted by kind. */
function setAnswer(doc, key, v, kind) {
  const parts = key.split('.');
  if (kind === 'list') doc.setIn(parts, String(v).split(',').map(s => s.trim()).filter(Boolean));
  else if (kind === 'num') doc.setIn(parts, v === '' ? '' : +v);
  else if (kind === 'bool') doc.setIn(parts, /^(y|yes|true)$/i.test(v) ? true : /^(n|no|false)$/i.test(v) ? false : '');
  else doc.setIn(parts, v);
}
module.exports = { QUESTIONS, setAnswer };
