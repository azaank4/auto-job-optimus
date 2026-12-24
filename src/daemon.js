'use strict';
// Running in the background. Two ways:
//   1. a scheduler runs `autoapply run` every N minutes (recommended: survives reboots, nothing stays in memory between passes):
//      systemd user timer (Linux), launchd agent (macOS), Task Scheduler (Windows): files in scheduler/, `autoapply schedule` explains;
//   2. `autoapply daemon`: a foreground loop (for a terminal multiplexer, a container or a service manager).
// Either way the lock (src/lock.js) keeps passes from overlapping, and the caps hold across passes.
const path = require('path'), config = require('./config'), paths = require('./paths');

async function loop({ intervalMin, once = false, runFn } = {}) {
  const run = runFn || (o => require('./pass').run(o));
  let stop = false; process.on('SIGINT', () => { stop = true; }); process.on('SIGTERM', () => { stop = true; });
  for (;;) {
    const s = config.settings(), every = Math.max(5, intervalMin || +s.interval_minutes || 30);
    try { const r = await run({}); console.log(new Date().toISOString(), JSON.stringify({ mode: r.mode, sites: r.sites.map(x => `${x.site}: ${x.submitted} sent, ${x.dryRuns} dry, ${x.needsYou} need you`), notes: r.notes })); }
    catch (e) { console.error(new Date().toISOString(), 'pass failed:', e.message); }
    if (once || stop) return;
    const until = Date.now() + every * 60e3;
    while (!stop && Date.now() < until) await new Promise(r => setTimeout(r, 1000));
    if (stop) return;
  }
}

function instructions(platform = process.platform) {
  const node = process.execPath, cli = path.join(paths.REPO, 'bin', 'autoapply.js'), dir = path.join(paths.REPO, 'scheduler'), every = config.settings().interval_minutes || 30;
  if (platform === 'linux') return `Linux (systemd user timer, every ${every} min):
  mkdir -p ~/.config/systemd/user
  sed -e "s#@NODE@#${node}#" -e "s#@CLI@#${cli}#" ${dir}/auto-apply.service > ~/.config/systemd/user/auto-apply.service
  sed -e "s#@MINUTES@#${every}#" ${dir}/auto-apply.timer > ~/.config/systemd/user/auto-apply.timer
  systemctl --user daemon-reload && systemctl --user enable --now auto-apply.timer
  loginctl enable-linger "$USER"     # keep it running when you are logged out
Logs: journalctl --user -u auto-apply.service`;
  if (platform === 'darwin') return `macOS (launchd agent, every ${every} min):
  sed -e "s#@NODE@#${node}#" -e "s#@CLI@#${cli}#" -e "s#@SECONDS@#${every * 60}#" -e "s#@HOME@#$HOME#" ${dir}/com.auto-apply-agent.plist > ~/Library/LaunchAgents/com.auto-apply-agent.plist
  launchctl load ~/Library/LaunchAgents/com.auto-apply-agent.plist
Logs: ~/Library/Logs/auto-apply-agent.log`;
  return `Windows (Task Scheduler, every ${every} min), in PowerShell:
  powershell -ExecutionPolicy Bypass -File "${path.join(dir, 'install-windows-task.ps1')}" -Minutes ${every}
Remove it: Unregister-ScheduledTask -TaskName auto-apply-agent`;
}
module.exports = { loop, instructions };
