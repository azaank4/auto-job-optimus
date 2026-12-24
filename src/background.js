'use strict';
// Turning the background run on and off from the setup page, with the scheduler files in scheduler/ (the same ones `autoapply
// schedule` explains): a systemd user timer (Linux), a launchd agent (macOS), a Task Scheduler task (Windows). All three run as you,
// without admin rights. `exec` and `home` can be replaced (tests): nothing here runs a command except through `exec`.
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), paths = require('./paths');

const NAME = 'auto-job-optimus';
const run = (cmd, args) => new Promise((res, rej) => cp.execFile(cmd, args, { timeout: 60e3, windowsHide: true }, (e, stdout, stderr) => e ? rej(Object.assign(e, { stderr: String(stderr || '') })) : res(String(stdout || ''))));
const tpl = f => fs.readFileSync(path.join(paths.REPO, 'scheduler', f), 'utf8');
const q = s => /\s/.test(s) ? `"${s}"` : s;
const xml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function files(platform, home) {
  if (platform === 'linux') { const d = path.join(home, '.config', 'systemd', 'user'); return { dir: d, service: path.join(d, 'auto-apply.service'), timer: path.join(d, 'auto-apply.timer') }; }
  if (platform === 'darwin') { const d = path.join(home, 'Library', 'LaunchAgents'); return { dir: d, plist: path.join(d, 'com.auto-job-optimus.plist') }; }
  return {};
}

/** { on: boolean } for this OS. */
async function status({ platform = process.platform, exec = run, home = os.homedir() } = {}) {
  const f = files(platform, home);
  if (platform === 'linux') { try { return { on: /^enabled/.test((await exec('systemctl', ['--user', 'is-enabled', 'auto-apply.timer'])).trim()) }; } catch { return { on: false }; } }
  if (platform === 'darwin') return { on: fs.existsSync(f.plist) };
  if (platform === 'win32') { try { await exec('schtasks', ['/Query', '/TN', NAME]); return { on: true }; } catch { return { on: false }; } }
  return { on: false, unsupported: true };
}

/** Turns the background run on: one pass every `minutes` minutes. */
async function enable({ minutes = 30, platform = process.platform, exec = run, home = os.homedir(), node = process.execPath } = {}) {
  const every = Math.max(5, Math.round(+minutes) || 30), cli = path.join(paths.REPO, 'bin', 'autoapply.js'), f = files(platform, home);
  if (platform === 'linux') {
    fs.mkdirSync(f.dir, { recursive: true });
    fs.writeFileSync(f.service, tpl('auto-apply.service').replace(/@NODE@/g, q(node)).replace(/@CLI@/g, q(cli)));
    fs.writeFileSync(f.timer, tpl('auto-apply.timer').replace(/@MINUTES@/g, String(every)));
    await exec('systemctl', ['--user', 'daemon-reload']);
    await exec('systemctl', ['--user', 'enable', '--now', 'auto-apply.timer']);
  } else if (platform === 'darwin') {
    fs.mkdirSync(f.dir, { recursive: true });
    fs.mkdirSync(path.join(home, 'Library', 'Logs'), { recursive: true });
    if (fs.existsSync(f.plist)) await exec('launchctl', ['unload', '-w', f.plist]).catch(() => { });   // an older copy may still be loaded
    fs.writeFileSync(f.plist, tpl('com.auto-job-optimus.plist').replace(/@NODE@/g, xml(node)).replace(/@CLI@/g, xml(cli)).replace(/@SECONDS@/g, String(every * 60)).replace(/@HOME@/g, xml(home)));
    try { await exec('launchctl', ['load', '-w', f.plist]); } catch (e) { fs.rmSync(f.plist, { force: true }); throw e; }   // status = the file exists
  } else if (platform === 'win32') {
    await exec('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(paths.REPO, 'scheduler', 'install-windows-task.ps1'), '-Minutes', String(every)]);
  } else throw Error(`turning the background run on is not supported on ${platform}: run \`autoapply daemon\` instead`);
  return { on: true, minutes: every };
}

/** Turns the background run off (nothing else is removed). */
async function disable({ platform = process.platform, exec = run, home = os.homedir() } = {}) {
  const f = files(platform, home);
  if (platform === 'linux') { await exec('systemctl', ['--user', 'disable', '--now', 'auto-apply.timer']); }
  else if (platform === 'darwin') { if (fs.existsSync(f.plist)) { await exec('launchctl', ['unload', '-w', f.plist]).catch(() => { }); fs.unlinkSync(f.plist); } }   // not loaded: still off
  else if (platform === 'win32') await exec('powershell.exe', ['-NoProfile', '-Command', `Unregister-ScheduledTask -TaskName '${NAME}' -Confirm:$false`]);
  else throw Error(`not supported on ${platform}`);
  return { on: false };
}
module.exports = { status, enable, disable, files };
