'use strict';
const test = require('node:test'), assert = require('node:assert');
const { tempHome, Q } = require('./helpers'); tempHome();
const { toAnswers, qkey } = require('../src/config');
const { makeAnswer, covers } = require('../src/answers/matcher');

const A = toAnswers(Q()), ans = makeAnswer(A);

test('identity and contact come from the questionnaire', () => {
  assert.strictEqual(ans('First Name', 'field'), 'Robin');
  assert.strictEqual(ans('Last name*', 'field'), 'Sample');
  assert.strictEqual(ans('Mobile phone number', 'field'), '9000000001');
  assert.strictEqual(ans('Email address', 'field'), 'robin.sample@example.com');
  assert.strictEqual(ans('LinkedIn Profile URL', 'field'), 'https://www.linkedin.com/in/robin-sample');
  assert.strictEqual(ans('Current location (city)', 'field'), 'Pune, Maharashtra, India');
});

test('notice period and joining', () => {
  assert.strictEqual(ans('What is your notice period (in days)?', 'field'), '30');
  assert.strictEqual(ans('Can you join within 45 days?', 'yesno'), 'YES');
  assert.strictEqual(ans('Can you join within 15 days?', 'yesno'), 'NO');
  assert.strictEqual(ans('Are you an immediate joiner?', 'yesno'), 'NO');
  assert.strictEqual(ans('Are you currently serving your notice period?', 'yesno'), 'NO');
});

test('compensation: yearly, monthly, lakhs, both, minimum', () => {
  assert.strictEqual(ans('Current CTC', 'field'), '900000');
  assert.strictEqual(ans('Expected CTC (in Lakhs)', 'field'), '14');
  assert.strictEqual(ans('What is your expected monthly salary?', 'field'), String(Math.round(1400000 / 12)));
  assert.strictEqual(ans('Please share your current and expected CTC', 'field'), 'Current: 900000, Expected: 1400000');
  assert.strictEqual(ans('Minimum expected salary per annum', 'field'), '1200000');
  assert.strictEqual(ans('Expected CTC', 'yesno'), null, 'a salary is never a yes/no');
});

test('location: your cities yes, others follow open_to_relocate, never a default yes', () => {
  assert.strictEqual(ans('Are you willing to relocate to Bangalore?', 'yesno'), 'YES', 'alias of Bengaluru');
  assert.strictEqual(ans('Are you willing to relocate to Chennai?', 'yesno'), 'NO');
  assert.strictEqual(ans('Do you reside in Pune?', 'yesno'), 'YES');
  assert.strictEqual(ans('Are you based in Delhi?', 'yesno'), 'NO');
  const open = makeAnswer({ ...A, relocate: null });
  assert.strictEqual(open('Are you willing to relocate to Chennai?', 'yesno'), null, 'not answered -> ask the user');
});

test('experience: totals, per skill, unlisted skills are never guessed', () => {
  assert.strictEqual(ans('How many years of experience do you have with Python?', 'field'), '3');
  assert.strictEqual(ans('Years of experience in Docker', 'field'), '1');
  assert.strictEqual(ans('Total years of experience', 'field'), '3');
  assert.strictEqual(ans('Do you have 2+ years of experience in Python?', 'yesno'), 'YES');
  assert.strictEqual(ans('Do you have 2+ years of experience in Docker?', 'yesno'), 'NO');
  assert.strictEqual(ans('Do you have 5+ years of experience?', 'yesno'), 'NO');
  assert.strictEqual(ans('Do you have experience with Golang?', 'yesno'), 'NO', 'listed under skills.none');
  assert.strictEqual(ans('Do you have experience with Rust?', 'yesno'), null, 'unlisted skill -> ask');
  assert.strictEqual(ans('How many years of experience do you have with Rust?', 'field'), null);
  const zero = makeAnswer({ ...A, unlistedSkill: 'zero' });
  assert.strictEqual(zero('How many years of experience do you have with Rust?', 'field'), '0');
  assert.strictEqual(zero('Do you have experience with Rust?', 'yesno'), 'NO');
});

test('authorization, sponsorship and policies', () => {
  assert.strictEqual(ans('Are you legally authorized to work in India?', 'yesno'), 'YES');
  assert.strictEqual(ans('Are you legally authorized to work in the United States?', 'yesno'), 'NO');
  assert.strictEqual(ans('Will you now or in the future require sponsorship?', 'yesno'), 'NO');
  assert.strictEqual(ans('I have read and agree to the privacy policy', 'yesno'), 'YES');
  assert.strictEqual(ans('Subscribe to our marketing newsletter and privacy policy updates', 'yesno'), null);
  assert.strictEqual(ans('Is this an internship you are OK with?', 'yesno'), 'NO');
  assert.strictEqual(ans('Have you applied to this company before?', 'yesno'), 'NO');
});

test('unknown questions return null (the job waits for you)', () => {
  assert.strictEqual(ans('What is the name of your first pet?', 'field'), null);
  assert.strictEqual(ans('Do you hold a valid driving licence?', 'yesno'), null);
  assert.strictEqual(ans('', 'field'), null);
});

test('learned answers and extra_answers win, matched loosely', () => {
  assert.strictEqual(ans('what is your favourite FRAMEWORK ?', 'field'), 'FastAPI');
  const L = makeAnswer({ ...A, __learned: { [qkey('Do you hold a valid driving licence?')]: 'Yes' } });
  assert.strictEqual(L('Do you hold a valid driving licence?', 'yesno'), 'YES');
  assert.strictEqual(L('Do you hold a valid driving licence?', 'field'), 'Yes');
});

test('choose(): option labels and ranges', () => {
  assert.deepStrictEqual(ans.choose('Notice period', ['Immediate', '15 Days or less', '1 Month', '2 Months', 'More than 3 Months']), ['1 Month']);
  assert.deepStrictEqual(ans.choose('Total experience', ['0-1 Years', '1-2 Years', '3-5 Years', '5+ Years']), ['3-5 Years']);
  assert.deepStrictEqual(ans.choose('Are you willing to relocate to Pune?', ['Yes', 'No']), ['Yes']);
  assert.deepStrictEqual(ans.choose('Favourite colour', ['Red', 'Blue']), []);
  assert.deepStrictEqual(ans.choose('Which skills do you have?', ['Python', 'Golang', 'SQL', 'Haskell'], true), ['Python', 'SQL']);
});

test('text(): yes/no questions typed into a text box become words', () => {
  assert.strictEqual(ans.text('Are you willing to relocate to Pune?', false), 'Yes');
  assert.strictEqual(ans.text('Why do you want to join us?', true), A.pitch);
});

test('covers(): retry only when every stopped question is now answered', () => {
  const asked = [{ q: 'Do you hold a valid driving licence?', kind: 'yesno' }, { q: 'Notice period in days', kind: 'field' }];
  assert.strictEqual(covers(A, asked), false);
  assert.strictEqual(covers({ ...A, __learned: { [qkey(asked[0].q)]: 'No' } }, asked), true);
  assert.strictEqual(covers(A, []), false);
});

test('the matcher is self-contained (it runs inside web pages)', () => {
  const fn = (0, eval)('(' + makeAnswer.toString() + ')');
  assert.strictEqual(fn(A)('First name', 'field'), 'Robin');
});
