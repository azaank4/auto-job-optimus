'use strict';
// The DEDICATED browser profile. Every run checks, before the browser starts, that it is about to open the right profile:
//   1. the configured folder exists and holds our marker file (.auto-apply-profile.json) with the profile id saved at setup;
//   2. the folder is not one of your everyday browser profiles (Chrome/Edge/Chromium/Brave default user-data folders);
//   3. no other browser has the profile open (Chromium's SingletonLock / lockfile), so two passes never share one profile.
// Any failure refuses the run with the reason; nothing is ever opened on a profile that is not ours.
const fs = require('fs'), os = require('os'), path = require('path'), crypto = require('crypto');
const store = require('../store'), paths = require('../paths');

const MARKER = '.auto-apply-profile.json';
const expectedFile = () => paths.state('profile.json');

// the default user-data folders of everyday browsers: never used as our profile
function everydayProfiles(home = os.homedir(), env = process.env) {
  const local = env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  const sup = path.join(home, 'Library', 'Application Support');
  return [
    path.join(home, '.config', 'google-chrome'), path.join(home, '.config', 'google-chrome-beta'), path.join(home, '.config', 'chromium'),
    path.join(home, '.config', 'microsoft-edge'), path.join(home, '.config', 'BraveSoftware'), path.join(home, 'snap', 'chromium'),
    path.join(sup, 'Google', 'Chrome'), path.join(sup, 'Chromium'), path.join(sup, 'Microsoft Edge'), path.join(sup, 'BraveSoftware'),
    path.join(local, 'Google', 'Chrome', 'User Data'), path.join(local, 'Chromium', 'User Data'), path.join(local, 'Microsoft', 'Edge', 'User Data'),
    path.join(local, 'BraveSoftware'),
  ].map(p => path.resolve(p).toLowerCase());
}
const inside = (child, parent) => { const c = path.resolve(child).toLowerCase(), p = parent.toLowerCase(); return c === p || c.startsWith(p + path.sep); };

/** Creates the profile folder and its marker (once, at setup). Returns { id, dir }. */
function create(dir, { label = 'auto-job-optimus' } = {}) {
  dir = path.resolve(dir);
  if (everydayProfiles().some(p => inside(dir, p))) throw Error(`refusing to use an everyday browser profile as the agent's profile: ${dir}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const mf = path.join(dir, MARKER);
  let m = store.readJson(mf, null);
  if (!m || !m.id) { m = { id: crypto.randomUUID(), label, createdAt: new Date().toISOString() }; store.writeJson(mf, m); }
  store.writeJson(expectedFile(), { id: m.id, dir });
  return { id: m.id, dir };
}

/** Creates the profile only when none was set up yet (`autoapply login` before setup). Returns { id, dir } if it created one, else null. */
function ensure(dir) {
  const exp = store.readJson(expectedFile(), null);
  return exp && exp.id ? null : create(dir);
}

// is a process with this pid alive on this machine?
const alive = pid => { if (!(pid > 0)) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** The lock state of a Chromium profile folder: { locked, by } */
function lockState(dir) {
  // Linux/macOS: SingletonLock is a symlink "<hostname>-<pid>"
  const sl = path.join(dir, 'SingletonLock');
  let target = null; try { target = fs.readlinkSync(sl); } catch { }
  if (target) {
    const m = target.match(/^(.*)-(\d+)$/);
    if (m && m[1] === os.hostname() && !alive(+m[2])) return { locked: false, stale: true };   // a crashed browser left it
    return { locked: true, by: target };
  }
  // Windows: "lockfile" is held open by the running browser; it cannot be removed while in use
  const lf = path.join(dir, 'lockfile');
  if (fs.existsSync(lf)) {
    try { fs.unlinkSync(lf); return { locked: false, stale: true }; } catch { return { locked: true, by: 'lockfile in use' }; }
  }
  return { locked: false };
}

/** Throws with a clear reason unless `dir` is our dedicated, unlocked profile. Returns { id, dir }. */
function verify(dir) {
  dir = path.resolve(dir);
  const exp = store.readJson(expectedFile(), null);
  if (!exp || !exp.id) throw Error('no browser profile was set up yet: save Set up > "Browser" on the setup page, or run `autoapply login` (or `autoapply setup`)');
  if (path.resolve(exp.dir) !== dir) throw Error(`the configured profile folder (${dir}) is not the one set up for this agent (${exp.dir}); fix browser.profile_dir in settings.yaml or run setup again`);
  if (everydayProfiles().some(p => inside(dir, p))) throw Error(`refusing to run on an everyday browser profile: ${dir}`);
  if (!fs.existsSync(dir)) throw Error(`the profile folder is missing: ${dir}`);
  const m = store.readJson(path.join(dir, MARKER), null);
  if (!m || m.id !== exp.id) throw Error(`the profile folder ${dir} does not carry this agent's marker (expected id ${exp.id.slice(0, 8)}…): wrong profile, refusing to run`);
  const l = lockState(dir);
  if (l.locked) throw Error(`the profile is already open in another browser (${l.by}); close it (or wait for the running pass) and try again`);
  return { id: m.id, dir };
}
module.exports = { create, ensure, verify, lockState, everydayProfiles, MARKER };
