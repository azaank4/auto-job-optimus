'use strict';
// A tiny .env reader (no dependency). Reads <AUTOAPPLY_HOME>/.env first, then ./.env in the repository; a variable already set in the
// environment always wins. Values are never printed by this project.
const fs = require('fs'), path = require('path'), paths = require('./paths');

function parse(text) {
  const out = {};
  for (const raw of String(text || '').split(/\r?\n/)) {
    const line = raw.trim(); if (!line || line.startsWith('#')) continue;
    const m = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/); if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

let loaded = false;
function load({ force = false } = {}) {
  if (loaded && !force) return; loaded = true;
  for (const f of [paths.env(), path.join(paths.REPO, '.env')]) {
    let txt; try { txt = fs.readFileSync(f, 'utf8'); } catch { continue; }
    for (const [k, v] of Object.entries(parse(txt))) if (process.env[k] === undefined) process.env[k] = v;
  }
}
// sets KEY=value in a .env file (replacing an earlier line), mode 600; the value is never printed
function setLine(file, key, value) {
  let txt = ''; try { txt = fs.readFileSync(file, 'utf8'); } catch { }
  const re = new RegExp(`^\\s*(export\\s+)?${key}\\s*=.*$`, 'm');
  txt = re.test(txt) ? txt.replace(re, () => `${key}=${value}`) : txt.replace(/\n?$/, '\n') + `${key}=${value}\n`;
  fs.writeFileSync(file, txt, { mode: 0o600 }); try { fs.chmodSync(file, 0o600); } catch { }
}
module.exports = { parse, load, setLine };
