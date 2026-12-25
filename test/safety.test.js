'use strict';
// Caps, the lock, the dedicated browser profile and the job filter.
const test = require('node:test'), assert = require('node:assert');
const fs = require('fs'), os = require('os'), path = require('path');
const { tempHome } = require('./helpers'); const HOME = tempHome();
const caps = require('../src/caps'), lock = require('../src/lock'), profile = require('../src/browser/profile'), rules = require('../src/rules');
const config = require('../src/config');

const S = (over = {}) => config.merge(config.settings(), over);

test('settings default to dry-run; only the exact word "live" is live', () => {
  assert.strictEqual(config.settings().mode, 'dry-run');
  assert.strictEqual(config.settings({ mode: 'LIVE!' }).mode, 'dry-run');
  assert.strictEqual(config.settings({ mode: 'live' }).mode, 'live');
});

test('daily caps: per site, total, disabled sites, dry runs counted apart', () => {
  const s = S({ daily_total_cap: 5, sites: { linkedin: { enabled: true, daily_cap: 3 }, naukri: { enabled: true, daily_cap: 4 }, indeed: { enabled: false, daily_cap: 9 } } });
  assert.strictEqual(caps.left('linkedin', s, { dry: false }), 3);
  assert.strictEqual(caps.left('indeed', s, { dry: false }), 0, 'disabled');
  caps.add('linkedin', 3);
  assert.strictEqual(caps.left('linkedin', s, { dry: false }), 0, 'site cap');
  assert.strictEqual(caps.left('naukri', s, { dry: false }), 2, 'total cap 5 - 3 used');
  assert.strictEqual(caps.left('linkedin', s, { dry: true }), 3, 'dry runs have their own count');
  caps.add('naukri', 2);
  assert.strictEqual(caps.left('naukri', s, { dry: false }), 0);
  assert.strictEqual(caps.left('naukri', s, { dry: false, day: '2099-01-01' }), 4, 'a new day starts fresh');
});

test('email cap', () => {
  const s = S({ email: { daily_cap: 2 } });
  assert.strictEqual(caps.emailLeft(s), 2); caps.addEmail(); caps.addEmail();
  assert.strictEqual(caps.emailLeft(s), 0);
});

test('lock: one pass at a time, stale locks are taken over', () => {
  const f = path.join(HOME, 'x.lock'), a = lock.acquire({ file: f });
  assert.ok(a.ok);
  assert.strictEqual(lock.acquire({ file: f }).ok, false);
  a.release();
  fs.writeFileSync(f, JSON.stringify({ pid: 999999, at: Date.now() }));
  assert.ok(lock.acquire({ file: f }).ok, 'dead pid');
});

test('profile: `autoapply login` before any setup creates it once (ensure), later calls keep it', () => {
  const dir = path.join(HOME, 'browser-profile');
  assert.throws(() => profile.verify(dir), /no browser profile was set up yet/);
  const p = profile.ensure(dir);
  assert.ok(p && p.id); assert.deepStrictEqual(profile.verify(dir), p);
  assert.strictEqual(profile.ensure(dir), null, 'already set up: nothing created');
  assert.strictEqual(profile.ensure(path.join(HOME, 'other')), null, 'an existing setup is never replaced by login');
  assert.ok(!fs.existsSync(path.join(HOME, 'other')));
});

test('profile: created with a marker, verified, wrong ones refused', () => {
  const dir = path.join(HOME, 'browser-profile'), p = profile.create(dir);
  assert.deepStrictEqual(profile.verify(dir), p);
  assert.throws(() => profile.verify(path.join(HOME, 'other')), /not the one set up/);
  fs.writeFileSync(path.join(dir, profile.MARKER), JSON.stringify({ id: 'someone-else' }));
  assert.throws(() => profile.verify(dir), /marker/);
  fs.writeFileSync(path.join(dir, profile.MARKER), JSON.stringify({ id: p.id }));
  assert.throws(() => profile.create(path.join(os.homedir(), '.config', 'google-chrome', 'Default')), /everyday browser profile/);
});

// one test on every system: Linux and macOS lock with a symlink, Windows with a file held open (winLock below)
test('profile: refused while another browser holds it; a stale lock is ignored', { timeout: 60000 }, async () => {
  if (process.platform === 'win32') return winLock();
  const dir = path.join(HOME, 'browser-profile');
  fs.symlinkSync(`${os.hostname()}-${process.pid}`, path.join(dir, 'SingletonLock'));
  assert.throws(() => profile.verify(dir), /already open/);
  fs.unlinkSync(path.join(dir, 'SingletonLock'));
  fs.symlinkSync(`${os.hostname()}-999999`, path.join(dir, 'SingletonLock'));
  assert.ok(profile.verify(dir).id);
  fs.unlinkSync(path.join(dir, 'SingletonLock'));
});

// Windows: the running browser holds "lockfile" open without sharing; a leftover one (a crashed browser) can be removed
async function winLock() {
  const dir = path.join(HOME, 'browser-profile'), lf = path.join(dir, 'lockfile');
  fs.writeFileSync(lf, '');
  assert.ok(profile.verify(dir).id, 'a leftover lockfile is not a lock');
  assert.ok(!fs.existsSync(lf), 'and it is removed');
  fs.writeFileSync(lf, '');
  const ps = require('child_process').spawn('powershell.exe', ['-NoProfile', '-Command',
    `$f = [System.IO.File]::Open('${lf.replace(/'/g, "''")}', 'Open', 'ReadWrite', 'None'); 'held'; Start-Sleep 30; $f.Close()`], { windowsHide: true });
  try {
    await new Promise((ok, no) => { ps.stdout.on('data', d => { if (/held/.test(d)) ok(); }); ps.on('exit', c => no(Error('powershell exited ' + c))); });
    assert.throws(() => profile.verify(dir), /already open/);
  } finally { ps.kill(); await new Promise(r => ps.on('exit', r)); }
  try { fs.unlinkSync(lf); } catch { }
}

test('rules: title words, exclusions and years asked', () => {
  const prefs = { title_must_match: ['engineer', 'developer'], title_exclude: ['senior', 'lead'], max_years_required: 4 };
  assert.strictEqual(rules.check({ title: 'Python Developer', desc: '2-4 years of experience' }, prefs).ok, true);
  assert.match(rules.check({ title: 'Senior Python Developer' }, prefs).why, /senior/);
  assert.match(rules.check({ title: 'Sales Executive' }, prefs).why, /does not match/);
  assert.match(rules.check({ title: 'Backend Engineer', desc: 'Minimum 6+ years of experience in Java' }, prefs).why, /6\+ years/);
  assert.strictEqual(rules.minYears('The company was founded 10 years ago.'), null);
});
