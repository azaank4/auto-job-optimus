'use strict';
// One pass at a time: a lock file with the pid and start time. A lock whose process is gone, or older than maxAgeMs, is taken over.
const fs = require('fs'), path = require('path'), paths = require('./paths');
const FILE = () => paths.state('pass.lock');
const alive = pid => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

function acquire({ maxAgeMs = 60 * 60e3, file = FILE() } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  for (let i = 0; i < 2; i++) {
    try {
      const fd = fs.openSync(file, 'wx'); fs.writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() })); fs.closeSync(fd);
      return { ok: true, release: () => { try { const l = JSON.parse(fs.readFileSync(file, 'utf8')); if (l.pid === process.pid) fs.unlinkSync(file); } catch { } } };
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      let l = null; try { l = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { }
      const stale = !l || !alive(l.pid) || Date.now() - (l.at || 0) > maxAgeMs;
      if (!stale) return { ok: false, by: l };
      try { fs.unlinkSync(file); } catch { }
    }
  }
  return { ok: false, by: null };
}
module.exports = { acquire, FILE };
