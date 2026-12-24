'use strict';
// Which Chrome profile the Playwright MCP bridge is connected to. Two checks, every run, before any job site is opened:
//   1. config (before the bridge starts): browser.mcp.profile is a profile folder name ("Default", "Profile 2"); when
//      browser.mcp.user_data_dir is set, that folder holds the profile and the Playwright Extension is installed in it;
//   2. live (after connecting): the tool opens a page of its own on this machine (http://127.0.0.1:<check_port>) in its own tab
//      and reads a random marker it keeps in that page's local storage. Local storage belongs to one Chrome profile, so another
//      profile has no marker or a different one. The first run pairs the configured profile with a new marker; every later run
//      must find the same marker, or it refuses to run.
const fs = require('fs'), path = require('path'), http = require('http'), crypto = require('crypto');
const store = require('../store'), paths = require('../paths');

const EXTENSION_ID = 'mmlmfjhmonkocbjadbfplnigmagldckm';   // "Playwright Extension" in the Chrome Web Store
const STORE_URL = 'https://chromewebstore.google.com/detail/playwright-extension/' + EXTENSION_ID;
const pairFile = () => paths.state('chrome-profile.json');
const keyOf = m => `${m.profile}|${m.user_data_dir ? path.resolve(m.user_data_dir) : ''}`;

/** Check 1. m = settings.browser.mcp. Returns { profile, name? } or throws a plain-words reason. */
function checkConfig(m = {}) {
  const prof = String(m.profile || '').trim();
  if (!prof) throw Error('no Chrome profile is set: put the profile folder name from chrome://version (e.g. "Default" or "Profile 2") in browser.mcp.profile, or run `autoapply setup`');
  if (/[\\/]|^\.\.?$/.test(prof)) throw Error(`browser.mcp.profile must be the profile FOLDER NAME only (the last part of "Profile Path" in chrome://version, e.g. "Profile 2"), not a path: ${prof}`);
  if (!m.user_data_dir) return { profile: prof };
  const udd = paths.expand(m.user_data_dir), dir = path.join(udd, prof);
  if (!fs.existsSync(dir)) throw Error(`the Chrome profile folder ${dir} does not exist: check browser.mcp.profile and browser.mcp.user_data_dir against "Profile Path" in chrome://version`);
  let name; try { const ls = JSON.parse(fs.readFileSync(path.join(udd, 'Local State'), 'utf8')); name = ls.profile && ls.profile.info_cache && ls.profile.info_cache[prof] && ls.profile.info_cache[prof].name; } catch { }
  if (!fs.existsSync(path.join(dir, 'Extensions', EXTENSION_ID))) throw Error(`the Playwright Extension is not installed in the Chrome profile "${prof}"${name ? ` (${name})` : ''}: install it in that profile from ${STORE_URL}`);
  return { profile: prof, name };
}

// ---- runs IN THE PAGE (the tool's own check page) ----
function pageProfileMarker(arg) {
  const k = 'auto-job-optimus-profile', v = localStorage.getItem(k);
  if (!v && arg && arg.write) { localStorage.setItem(k, arg.write); return { id: arg.write, wrote: true }; }
  return { id: v || null, wrote: false };
}

/** The tool's own check page on 127.0.0.1 (a fixed port: local storage is kept per address and port). */
function serveCheckPage(port) {
  const html = '<!doctype html><title>auto-job-optimus profile check</title><p>auto-job-optimus is checking that this is the Chrome profile you chose. This tab closes by itself.</p>';
  const srv = http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }); res.end(html); });
  return new Promise((resolve, reject) => {
    srv.once('error', e => reject(Error(e.code === 'EADDRINUSE' ? `port ${port} on this machine is in use, so the profile check page cannot open: set another browser.mcp.check_port` : 'profile check page: ' + e.message)));
    srv.listen(port, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${port}/auto-job-optimus-profile-check`, close: () => new Promise(r => srv.close(() => r())) }));
  });
}

/**
 * Check 2. readMarker(arg) runs pageProfileMarker in the tool's own tab on the check page. Returns { paired: true } on the first
 * run for this profile, { paired: false } when the marker matches; throws when the connected browser is another profile.
 */
async function checkLive(m, readMarker) {
  const key = keyOf(m), saved = store.readJson(pairFile(), {}), pairs = saved.pairs || {};
  const r = await readMarker({ write: null });
  const id = r && r.id;
  if (pairs[key]) {
    if (id === pairs[key]) return { paired: false };
    throw Error(`the Chrome that answered is NOT the profile "${m.profile}" this tool was paired with${id ? '' : ' (it has never been paired)'}: refusing to run. Check that the token in .env comes from the extension in that profile, and that Chrome runs with that profile`);
  }
  const other = Object.entries(pairs).find(([, v]) => v && v === id);
  if (other) throw Error(`the Chrome that answered is the profile paired as "${other[0].split('|')[0]}", not "${m.profile}": refusing to run. Use the token from the extension in "${m.profile}", or set browser.mcp.profile back`);
  let mine = id;
  if (!mine) { const w = await readMarker({ write: crypto.randomUUID() }); mine = w && w.id; }
  if (!mine) throw Error('could not save the profile marker in the browser (local storage unavailable): refusing to run');
  store.writeJson(pairFile(), { pairs: { ...pairs, [key]: mine }, updatedAt: new Date().toISOString() });
  return { paired: true };
}
module.exports = { checkConfig, checkLive, serveCheckPage, pageProfileMarker, EXTENSION_ID, STORE_URL, keyOf };
