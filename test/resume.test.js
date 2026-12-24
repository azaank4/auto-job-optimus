'use strict';
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), path = require('path'), zlib = require('zlib');
const { tempHome, Q, RESUME } = require('./helpers'); const HOME = tempHome();
const parse = require('../src/resume/parse'), watch = require('../src/resume/watch');
const followups = require('../src/answers/followups'), questions = require('../src/answers/questions');
const { toAnswers } = require('../src/config'), { makeAnswer } = require('../src/answers/matcher');

// a minimal zip with one deflated entry (what a DOCX is)
function zip(name, data) {
  const comp = zlib.deflateRawSync(data), n = Buffer.from(name);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt32LE(comp.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(n.length, 26);
  const cen = Buffer.alloc(46); cen.writeUInt32LE(0x02014b50, 0); cen.writeUInt16LE(8, 10); cen.writeUInt32LE(comp.length, 20); cen.writeUInt32LE(data.length, 24); cen.writeUInt16LE(n.length, 28); cen.writeUInt32LE(0, 42);
  const body = Buffer.concat([local, n, comp]), cd = Buffer.concat([cen, n]);
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, cd, end]);
}

test('DOCX text is read without dependencies', () => {
  const xml = '<w:document><w:body><w:p><w:r><w:t>Backend engineer</w:t></w:r></w:p><w:p><w:r><w:t>Python &amp; SQL</w:t></w:r></w:p></w:body></w:document>';
  const f = path.join(HOME, 'cv.docx'); fs.writeFileSync(f, zip('word/document.xml', Buffer.from(xml)));
  assert.strictEqual(parse.parseFile(f).text, 'Backend engineer\nPython & SQL');
});

test('a simple PDF is read by the built-in reader', () => {
  const content = zlib.deflateSync(Buffer.from('BT /F1 12 Tf 72 720 Td (Backend engineer) Tj T* [(Python) -300 (developer)] TJ ET'));
  const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n1 0 obj\n<< /Length ' + content.length + ' /Filter /FlateDecode >>\nstream\n'), content, Buffer.from('\nendstream\nendobj\n%%EOF')]);
  assert.strictEqual(parse.pdfBuiltin(pdf), 'Backend engineer\nPython developer');
});

test('LaTeX is turned into lines', () => {
  const t = parse.fromLatex('\\begin{document}\\section{Skills}\\begin{itemize}\\item \\textbf{Python}, SQL\\end{itemize}\\end{document}');
  assert.match(t, /## Skills/); assert.match(t, /- Python, SQL/);
});

test('the updated resume wins when it is newer; a change is detected once', () => {
  const cur = path.join(HOME, 'resume.txt'), upd = path.join(HOME, 'Downloads', 'resume-new.txt');
  fs.writeFileSync(cur, RESUME);
  const q = { resume: { current_path: cur, updated_path: upd } };
  assert.strictEqual(watch.active(q).which, 'current');
  assert.strictEqual(watch.check(q).changed, true);
  assert.strictEqual(watch.check(q).changed, false);
  fs.mkdirSync(path.dirname(upd), { recursive: true }); fs.writeFileSync(upd, RESUME + '\nNew: Terraform\n');
  const t = Date.now() / 1000 + 5; fs.utimesSync(upd, t, t);
  const c = watch.check(q); assert.strictEqual(c.active.which, 'updated'); assert.strictEqual(c.changed, true);
});

test('follow-up questions from the resume: missing fields and skills without years; answers feed the matcher', () => {
  const qn = Q(); delete qn.work.notice_period_days;
  const list = followups.generate(RESUME, qn);
  assert.ok(list.some(x => x.field === 'work.notice_period_days'));
  const skills = list.filter(x => /^skills\.years\./.test(x.field)).map(x => x.field);
  for (const s of ['kubernetes', 'aws', 'fastapi', 'react']) assert.ok(skills.includes('skills.years.' + s), 'missing ' + s);
  assert.ok(!skills.includes('skills.years.python'), 'python already has years');
  assert.ok(followups.save(list) >= 5);
  const k8s = questions.pending().findIndex(e => e.field === 'skills.years.kubernetes');
  questions.answer(String(k8s + 1), '2');
  const nidx = questions.pending().findIndex(e => e.field === 'work.notice_period_days');
  questions.answer(String(nidx + 1), '60');
  const A = toAnswers(followups.applyToQuestionnaire(qn));
  assert.strictEqual(A.skillYears.kubernetes, 2); assert.strictEqual(A.noticeDays, 60);
  assert.strictEqual(makeAnswer(A)('Years of experience with Kubernetes', 'field'), '2');
});

test('LLM follow-ups: parsed from a JSON array, junk ignored, errors swallowed', async () => {
  const qs = await followups.llmQuestions('facts', Q(), { ask: async () => 'Sure: ["Describe your testing approach for APIs?", 5, "x"]' });
  assert.deepStrictEqual(qs, [{ q: 'Describe your testing approach for APIs?', kind: 'text' }]);
  assert.deepStrictEqual(await followups.llmQuestions('f', Q(), { ask: async () => { throw Error('x'); } }), []);
});
