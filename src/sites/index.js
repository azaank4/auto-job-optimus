'use strict';
// The site registry: the built-in adapters plus yours. Yours are loaded, without touching this code, from
//   <AUTOAPPLY_HOME>/sites/<name>.js     an adapter module (see src/sites/adapter.js, `autoapply sites new <name>`)
//   <AUTOAPPLY_HOME>/sites/<name>.yaml   a config-only form adapter (src/sites/form-adapter.js, `autoapply sites new <name> --yaml`)
//   settings.sites.extra: [paths]        more files (or folders of them) anywhere
// and run only when enabled in settings.yaml (sites: { <name>: { enabled: true, daily_cap: 5 } }), with the same caps, dry-run
// default, needs-you list and questions as the built-in ones. A file that fails to load or has the wrong shape is reported
// (`autoapply sites list`, the pass notes) and skipped; the others still load. Built-in names cannot be replaced.
// Your adapter files are code that runs with your user's rights, like any plugin: only use files you wrote or read.
const fs = require('fs'), path = require('path');
const paths = require('../paths');
const { define } = require('./adapter');

const SITES = {};
for (const [k, m] of Object.entries({ linkedin: require('./linkedin'), naukri: require('./naukri'), indeed: require('./indeed'), hirist: require('./hirist'), foundit: require('./foundit') }))
  SITES[k] = define(m);

let user = null, problems = [];
const userDir = () => paths.file('sites');

function filesIn(p) {
  let st; try { st = fs.statSync(p); } catch { problems.push({ file: p, error: 'not found' }); return []; }
  if (!st.isDirectory()) return [p];
  return fs.readdirSync(p).filter(f => /\.(js|cjs|ya?ml)$/i.test(f) && !f.startsWith('.')).sort().map(f => path.join(p, f));
}

function loadFile(file) {
  if (/\.ya?ml$/i.test(file)) {
    const YAML = require('yaml');
    return require('./form-adapter').fromConfig(YAML.parse(fs.readFileSync(file, 'utf8')), { source: file });
  }
  const abs = path.resolve(file);
  delete require.cache[abs];
  const m = require(abs);
  return define(m && m.default && !m.name ? m.default : m, { source: abs });
}

/** Loads (once, or again with force) the user adapters. settings: for sites.extra (default: read from settings.yaml). */
function load({ force = false, settings } = {}) {
  if (user && !force) return { sites: all(), problems };
  user = {}; problems = [];
  let extra = [];
  try { const s = settings || require('../config').settings(); extra = [].concat((s.sites && s.sites.extra) || []).filter(Boolean).map(p => paths.expand(p)); } catch (e) { problems.push({ file: 'settings.yaml', error: e.message }); }
  const files = [...(fs.existsSync(userDir()) ? filesIn(userDir()) : []), ...extra.flatMap(filesIn)];
  for (const f of files) {
    try {
      const a = loadFile(f);
      if (SITES[a.name]) throw Error(`"${a.name}" is a built-in site; choose another name`);
      if (user[a.name]) throw Error(`"${a.name}" is already loaded from ${user[a.name].source}`);
      user[a.name] = a;
    } catch (e) { problems.push({ file: f, error: String(e && e.message || e).split('\n')[0].slice(0, 300) }); }
  }
  return { sites: all(), problems };
}
const all = () => ({ ...SITES, ...(user || {}) });
const get = n => { load(); return all()[n] || null; };
const names = () => { load(); return Object.keys(all()); };
module.exports = { SITES, get, names, load, problems: () => (load(), problems), userDir, loadFile };
