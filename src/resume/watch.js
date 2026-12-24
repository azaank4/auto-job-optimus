'use strict';
// Which resume is active, and has it changed? The questionnaire names two paths: resume.current_path (where your resume is today) and
// resume.updated_path (where you will put a newer one, e.g. in Downloads). The updated one wins when it exists and is newer. Each pass
// hashes the active file; a new hash rebuilds the facts and the follow-up questions, and you get a notification.
const fs = require('fs'), crypto = require('crypto');
const paths = require('../paths'), store = require('../store');
const STATE = () => paths.state('resume.json');

function candidates(Q) {
  const r = (Q && Q.resume) || {};
  return [['updated', r.updated_path], ['current', r.current_path]].filter(([, p]) => p && String(p).trim()).map(([which, p]) => {
    const file = paths.expand(p); let st = null; try { st = fs.statSync(file); } catch { }
    return { which, file, exists: !!(st && st.isFile()), mtime: st ? st.mtimeMs : 0, size: st ? st.size : 0 };
  });
}
/** The active resume: { which, file, mtime } or null when neither path exists. */
function active(Q) {
  const c = candidates(Q).filter(x => x.exists && x.size > 0);
  if (!c.length) return null;
  const up = c.find(x => x.which === 'updated'), cur = c.find(x => x.which === 'current');
  return up && (!cur || up.mtime >= cur.mtime) ? up : cur || up;
}
const hashFile = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex').slice(0, 16);

/** { active, changed, previous } — changed is true when the active file or its content differs from the last check (saved). */
function check(Q) {
  const a = active(Q), prev = store.readJson(STATE(), null);
  if (!a) return { active: null, changed: false, previous: prev };
  const hash = hashFile(a.file), changed = !prev || prev.hash !== hash || prev.file !== a.file;
  if (changed) store.writeJson(STATE(), { file: a.file, which: a.which, hash, at: new Date().toISOString() });
  return { active: { ...a, hash }, changed, previous: prev };
}
module.exports = { candidates, active, check, hashFile };
