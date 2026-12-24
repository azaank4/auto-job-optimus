'use strict';
// Questions that stopped an application because your answers do not cover them ("needs you"). Each is stored once (by its key), with
// the jobs it stopped. You answer them with `autoapply questions` (interactive) or `autoapply answer <n> "text"`; the answer is then
// used by every later pass (A.__learned) and the stopped jobs are retried. Open questions about your own work may be answered from
// your resume facts (src/answers/open.js) — those are marked `by: "resume"` and your own answer always wins.
// Questions generated from your resume (follow-ups) are stored here too, with `source: "resume"`.
const paths = require('../paths'), store = require('../store'), { qkey } = require('../config');
const FILE = () => paths.state('questions.json');
const JUNK = /^(yes\s*no|no\s*yes|select an option|please (enter|select) a valid|by (clicking|submitting|checking))/i;

const all = () => store.readJson(FILE(), {});
const save = db => store.writeJson(FILE(), db);

/** Records the questions of one stopped application ([{ q, kind }]); returns the keys that are new. */
function add(asked, job = {}, { source = 'form' } = {}) {
  const db = all(), fresh = [];
  for (const x of [].concat(asked || [])) {
    const q = String((x && x.q) || x || '').replace(/\s+/g, ' ').trim();
    if (q.length < 6 || q.length > 400 || JUNK.test(q)) continue;
    const key = qkey(q); if (key.length < 5) continue;
    let e = db[key];
    if (!e) { e = db[key] = { q: q.replace(/\*?\s*(yes\s*no|no\s*yes)\s*$/i, '').replace(/\*\s*$/, '').trim().slice(0, 400), kind: x.kind || 'field', source, first: Date.now(), count: 0, jobs: [] }; fresh.push(key); }
    e.count++; e.last = Date.now();
    if (job && job.url && !e.jobs.some(j => j.url === job.url)) e.jobs = [{ site: job.site || '', title: job.title || '', company: job.company || '', url: job.url }, ...e.jobs].slice(0, 5);
  }
  save(db);
  return fresh;
}

/** Questions waiting for you, most asked first. */
function pending() {
  return Object.entries(all()).filter(([, e]) => e.answer == null && !e.skipped).map(([key, e]) => ({ key, ...e }))
    .sort((a, b) => (a.source === 'form' ? 0 : 1) - (b.source === 'form' ? 0 : 1) || b.count - a.count || b.last - a.last);
}

/** Your answer for one question (by key or by its number in pending()); skip: never ask again. */
function answer(keyOrIndex, text, { skip = false, by = 'you' } = {}) {
  const db = all();
  let key = keyOrIndex;
  if (/^\d+$/.test(String(keyOrIndex))) { const p = pending()[+keyOrIndex - 1]; if (!p) throw Error('no question with that number'); key = p.key; }
  const e = db[key]; if (!e) throw Error('unknown question');
  const v = String(text == null ? '' : text).trim().slice(0, 2000);
  if (skip) { e.skipped = Date.now(); delete e.answer; }
  else { if (!v) throw Error('empty answer'); e.answer = v; e.by = by; e.answeredAt = Date.now(); delete e.skipped; }
  save(db);
  return { key, q: e.q, answer: e.answer || null, skipped: !!e.skipped };
}

/** key -> answer, sent with every pass as A.__learned. */
function learned() { const o = {}; for (const [k, e] of Object.entries(all())) if (e.answer != null) o[k] = e.answer; return o; }

module.exports = { add, pending, answer, learned, all, FILE };
