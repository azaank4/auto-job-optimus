'use strict';
// Small file helpers: JSON and JSONL with atomic writes, and the day stamp used by caps and the log (local time of this machine, or
// AUTOAPPLY_TZ when set, e.g. "Asia/Kolkata").
const fs = require('fs'), path = require('path'), paths = require('./paths');

function readJson(file, dflt) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return dflt; } }
function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function readJsonl(file) {
  let txt = ''; try { txt = fs.readFileSync(file, 'utf8'); } catch { return []; }
  return txt.split('\n').filter(l => l.trim()).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
}
function writeJsonl(file, items) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, items.map(x => JSON.stringify(x)).join('\n') + (items.length ? '\n' : ''), { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function appendJsonl(file, item) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(item) + '\n', { mode: 0o600 });
}

// { day: 'YYYY-MM-DD', time: 'HH:MM' } in the configured time zone
function stamp(now = Date.now(), tz = process.env.AUTOAPPLY_TZ) {
  const opt = { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' };
  if (tz) opt.timeZone = tz;
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-GB', opt).formatToParts(new Date(now)).map(x => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}` };
}

// The applications log: one JSON line per event (SUBMITTED, DRY_RUN, NEEDS_YOU, SKIPPED, EMAIL_SENT, ...).
function log(kind, site, text, extra = {}) {
  const s = stamp();
  appendJsonl(paths.logs('events.jsonl'), { at: new Date().toISOString(), day: s.day, time: s.time, kind, site, text: String(text || '').slice(0, 500), ...extra });
}
function events({ days = 14 } = {}) {
  const since = Date.now() - days * 864e5;
  return readJsonl(paths.logs('events.jsonl')).filter(e => Date.parse(e.at) >= since);
}
module.exports = { readJson, writeJson, readJsonl, writeJsonl, appendJsonl, stamp, log, events };
