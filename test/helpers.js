'use strict';
// Every test runs in its own throwaway AUTOAPPLY_HOME (no real data, no network). The person below is invented.
const fs = require('fs'), os = require('os'), path = require('path');

function tempHome() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'autoapply-test-'));
  process.env.AUTOAPPLY_HOME = dir;
  process.env.AUTOAPPLY_TEST_NOWAIT = '1';
  return dir;
}

// an invented questionnaire (parsed YAML shape)
const Q = () => ({
  personal: { first_name: 'Robin', last_name: 'Sample', email: 'robin.sample@example.com', phone: '9000000001', phone_country_code: '+91', city: 'Pune', state: 'Maharashtra', country: 'India',
    linkedin: 'https://www.linkedin.com/in/robin-sample', github: 'https://github.com/robin-sample', citizenship: 'Indian' },
  work: { currently_employed: true, current_title: 'Software Engineer', current_company: 'Globex Systems Pvt Ltd', total_years: 3, full_time_years: 2.5, notice_period_days: 30, serving_notice: false, immediate_joiner: false },
  compensation: { currency: 'INR', current_ctc: 900000, expected_ctc: 1400000, minimum_ctc: 1200000, use_lakhs: true },
  location: { ok_cities: ['Pune', 'Bengaluru'], open_to_relocate: false, remote_ok: true, hybrid_ok: true, onsite_ok: true, in_person_interview_ok: true },
  authorization: { authorized_countries: ['India'], needs_sponsorship: false },
  skills: { years: { python: 3, docker: 1, sql: 2 }, none: ['golang', 'kotlin'], unlisted_skill_policy: 'ask', languages: { english: 'fluent' } },
  education: { highest: 'B.Tech in Computer Science', graduation_year: 2022 },
  preferences: { search_keywords: ['python developer'], title_must_match: ['engineer', 'developer'], title_exclude: ['senior', 'lead'], max_years_required: 4 },
  policies: { contract_ok: true, internship_ok: false, shifts_ok: false, bond_ok: false, accept_privacy_policies: true, applied_before: false, over_18: true },
  pitch: 'I build reliable Python services and enjoy owning features end to end.',
  extra_answers: { 'What is your favourite framework?': 'FastAPI' },
  resume: { current_path: '', updated_path: '' },
});

const RESUME = `Robin Sample
robin.sample@example.com | +91 90000 00001 | linkedin.com/in/robin-sample
SUMMARY
Backend engineer with 3 years of Python experience.
EXPERIENCE
Software Engineer, Globex Systems Pvt Ltd, 2022 - present
- Built a billing service in Python and FastAPI that processes 40000 invoices a day.
- Cut API latency by 35% with Redis caching for Initech Retail, our largest client.
- Ran 2 years of on-call for Docker and Kubernetes deployments on AWS.
EDUCATION
B.Tech in Computer Science, Hillview Institute of Technology, 2018 - 2022
SKILLS
Python, FastAPI, Docker, Kubernetes, AWS, PostgreSQL, React
`;
module.exports = { tempHome, Q, RESUME };
