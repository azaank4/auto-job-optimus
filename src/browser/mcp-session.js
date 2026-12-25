'use strict';
// The default browser backend: your everyday Chrome, through the Playwright MCP server in extension mode
// (`npx @playwright/mcp@latest --extension`, the "Playwright Extension" in your Chrome profile; docs/BROWSER.md). You stay logged in
// to the job sites in your own Chrome, so there is nothing to log in to again.
//
// The same page steps as the Chromium backend (session.js): S.tab(host), S.goto(page, url), S.eval(page, fn, arg), S.pages(),
// S.closeTab(page), S.close(), and on the page: url(), goto, evaluate, click, fill, setInputFiles, bringToFront, goBack, close.
// Only fixed page functions from this repository run in the pages, through browser_evaluate.
//
// Safety: refuses to start without PLAYWRIGHT_MCP_EXTENSION_TOKEN (read from .env, passed only to the server process, never
// printed); checks the configured profile, then that the connected Chrome IS that profile (chrome-profile.js); works only in NEW
// tabs it opened (plus pop-ups those tabs open) and closes only those. The extension itself lets a client reach only its own tabs.
const fs = require('fs'), path = require('path');
const paths = require('../paths');
const { McpClient, section, parseTabs } = require('./mcp-client');
const chromeProfile = require('./chrome-profile');

const sleep = ms => new Promise(r => setTimeout(r, process.env.AUTOAPPLY_TEST_NOWAIT ? 0 : ms));
const HALTED = 'the pass was stopped at its time limit';
const TOKEN = 'PLAYWRIGHT_MCP_EXTENSION_TOKEN';
const NEEDED = ['browser_navigate', 'browser_evaluate', 'browser_tabs'];
const hostOf = u => { try { return new URL(u).hostname; } catch { return ''; } };
const blank = u => !u || /^(about:blank|chrome:\/\/newtab\/?|chrome:\/\/new-tab-page\/?)$/.test(u);

/** The command that starts the MCP server: settings.browser.mcp.command/args, else npx @playwright/mcp@latest; plus the fixed flags. */
function serverCommand(m, profile) {
  let command = m.command, args = [].concat(m.args || []).map(String);
  if (!command) {
    const npxCli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npx-cli.js');
    if (process.platform === 'win32' && fs.existsSync(npxCli)) { command = process.execPath; args = [npxCli, '-y', '@playwright/mcp@latest']; }
    else { command = 'npx'; args = ['-y', '@playwright/mcp@latest']; }
  }
  return { command, args: [...args, '--extension', '--profile-dir-name', profile, '--session-name', 'auto-job-optimus'] };
}

// the code sent to browser_evaluate: the page function, its argument, and the reply as base64 JSON (safe in any reply format)
function evalCode(fn, arg) {
  return `async () => {
const __fn = ${fn.toString()};
const __arg = ${JSON.stringify(arg === undefined ? null : arg)};
const __r = await __fn(__arg);
const __s = JSON.stringify({ r: __r === undefined ? null : __r, href: location.href });
const __b = new TextEncoder().encode(__s); let __t = '';
for (let i = 0; i < __b.length; i += 8192) __t += String.fromCharCode.apply(null, __b.subarray(i, i + 8192));
return 'AJ:' + btoa(__t);
}`;
}
function evalResult(text) {
  const m = String(section(text, 'Result') || '').match(/AJ:([A-Za-z0-9+/=]+)/);
  if (!m) throw Error('the browser bridge gave no result for a page step');
  return JSON.parse(Buffer.from(m[1], 'base64').toString('utf8'));
}

class McpPage {
  constructor(S, index, url) { this.S = S; this.index = index; this._url = url || 'about:blank'; this.closed = false; }
  url() { return this._url; }
  async goto(url) { await this.S.goto(this, url, 0); }
  evaluate(fn, arg) { return this.S.evalIn(this, fn, arg); }
  async click(selector) { await this.S.select(this); await this.S.call('browser_click', { element: selector, target: selector }); }
  async fill(selector, value) { await this.S.select(this); await this.S.call('browser_type', { element: selector, target: selector, text: String(value) }); }
  // a file box: click it (the file chooser opens in the bridge), then hand it the file. The file is copied into the folder the
  // bridge may read (its workspace root), so nothing else on your disk is opened to it.
  async setInputFiles(selector, file) {
    const dir = this.S.filesDir, copy = path.join(dir, path.basename(file));
    fs.copyFileSync(file, copy);
    await this.S.select(this);
    try { await this.S.call('browser_click', { element: selector, target: selector }); }
    catch { if (!await this.evaluate(s => { const e = document.querySelector(s); if (!e) return false; e.click(); return true; }, selector)) throw Error('no file box ' + selector); }
    await this.S.call('browser_file_upload', { paths: [copy] });
  }
  async bringToFront() { await this.S.select(this, true); }
  async goBack() { await this.S.select(this); await this.S.call('browser_navigate_back', {}); }
  async waitForLoadState() { }   // the bridge waits for the page to settle after each step itself
  async screenshot({ path: file } = {}) { await this.S.select(this); await this.S.call('browser_take_screenshot', { type: 'png', filename: file, scale: 'css' }); }
  async close() { await this.S.closeTab(this); }
}

class McpSession {
  constructor(settings) { this.s = settings; this.m = (settings.browser && settings.browser.mcp) || {}; this.client = null; this.owned = []; this.count = 0; this.current = -1; this.halted = false; this.notes = []; }
  async open() {
    const token = process.env[TOKEN];
    if (!token || /^replace-/.test(token)) throw Error(`${TOKEN} is not set in your .env (${paths.env()}): copy it from the Playwright Extension in your Chrome profile (docs/BROWSER.md, step 3)`);
    const prof = chromeProfile.checkConfig(this.m);
    this.filesDir = paths.state('mcp-files'); fs.mkdirSync(this.filesDir, { recursive: true, mode: 0o700 });
    const { command, args } = serverCommand(this.m, prof.profile);
    this.client = new McpClient({ command, args, env: { ...process.env }, cwd: this.filesDir, secrets: [token], roots: [this.filesDir], timeoutMs: (+this.m.timeout_seconds || 90) * 1000 });
    try {
      await this.client.start();
      const tools = (await this.client.listTools()).map(t => t.name), miss = NEEDED.filter(n => !tools.includes(n));
      if (miss.length) throw Error(`the browser bridge has no ${miss.join(', ')} tool: update it (it is started as ${command} ${args.slice(0, 3).join(' ')})`);
      // client.call, not this.call: this.call syncs every reply, and a sync before the first one would adopt the user's tabs as ours
      this.sync(parseTabs(await this.client.call('browser_tabs', { action: 'list' }), { fromResult: true }), true);
      await this.checkProfile();
    } catch (e) { await this.close(); throw e; }
    return this;
  }
  async checkProfile() {
    const srv = await chromeProfile.serveCheckPage(+this.m.check_port || 47913);
    try {
      const page = this.owned.find(p => !p.closed && blank(p._url)) || await this.newTab();
      await this.goto(page, srv.url, 300);
      const r = await chromeProfile.checkLive(this.m, arg => this.evalIn(page, chromeProfile.pageProfileMarker, arg));
      if (r.paired) this.notes.push(`paired with the Chrome profile "${this.m.profile}"`);
      await this.goto(page, 'about:blank', 0);
    } finally { await srv.close(); }
  }
  async call(name, args, timeoutMs) {
    if (!this.client) throw Error('the browser bridge is closed');
    const text = await this.client.call(name, args, timeoutMs);
    const tabs = parseTabs(text, { fromResult: name === 'browser_tabs' }); if (tabs.length) this.sync(tabs);
    return text;
  }
  // keeps our tabs' positions in step with the bridge's tab list. At connect, the bridge's own new blank tab is ours; any other tab
  // there (a tab group you gave it earlier) is not. Later, a tab that appears is a pop-up of ours (the bridge only reaches our tabs).
  sync(tabs, first = false) {
    const cur = tabs.findIndex(t => t.current); if (cur >= 0) this.current = cur;
    if (first) { this.count = tabs.length; if (tabs.length === 1 && blank(tabs[0].url)) this.owned.push(new McpPage(this, 0, tabs[0].url)); return; }
    const live = this.owned.filter(p => !p.closed);
    if (tabs.length < this.count) {   // a tab closed by someone else: find ours again by address, in order
      let from = 0;
      for (const p of live.sort((a, b) => a.index - b.index)) {
        const i = tabs.findIndex((t, k) => k >= from && (t.url === p._url || (hostOf(t.url) && hostOf(t.url) === hostOf(p._url))));
        if (i < 0) p.closed = true; else { p.index = i; from = i + 1; }
      }
    } else for (let i = this.count; i < tabs.length; i++) this.owned.push(Object.assign(new McpPage(this, i, tabs[i].url), { popup: true }));
    // a pop-up's address is taken from the list until the tool first uses it; after that only the tool's own steps update it, so
    // closeTab can tell when the tab at that position no longer shows the tool's page
    for (const p of this.owned) if (!p.closed && p.popup && !p.used && tabs[p.index]) p._url = tabs[p.index].url || p._url;
    this.count = tabs.length;
  }
  async newTab() {
    const before = this.owned.length;
    await this.call('browser_tabs', { action: 'new' });
    if (this.owned.length === before) this.sync(parseTabs(await this.call('browser_tabs', { action: 'list' })));
    const p = this.owned[this.owned.length - 1]; if (!p || this.owned.length === before) throw Error('the browser bridge did not open a new tab');
    p.popup = false; this.current = p.index;
    return p;
  }
  async select(page, force = false) {
    if (this.halted) throw Error(HALTED);
    if (!this.owned.includes(page) || page.closed) throw Error('that tab is not one of the tool\'s own tabs (or it was closed)');
    page.used = true;
    if (force || this.current !== page.index) { await this.call('browser_tabs', { action: 'select', index: page.index }); this.current = page.index; }
  }
  // the tab for one site: one of our tabs on that site, else one of our blank tabs, else a new tab
  async tab(hostRe) {
    if (this.halted) throw Error(HALTED);
    const re = hostRe instanceof RegExp ? hostRe : new RegExp(hostRe), live = this.owned.filter(p => !p.closed);
    return live.find(p => re.test(hostOf(p._url))) || live.find(p => blank(p._url)) || this.newTab();
  }
  async goto(page, url, wait = 3000) {
    await this.select(page);
    // net::ERR_ABORTED: the site started a navigation of its own (LinkedIn's job pages do, found by the real test on Windows,
    // 25 Dec 2026). Try once more; if it aborts again, go on when the tab landed on the same site, which is where the site sent it.
    for (let i = 0; ; i++) {
      try { await this.call('browser_navigate', { url }); page._url = url; break; }
      catch (e) {
        if (!/ERR_ABORTED/.test(String(e && e.message))) throw e;
        await sleep(2500);
        if (i === 0) continue;
        page._url = ''; await this.evalIn(page, function pageHref() { return location.href; }).catch(() => { });   // evalIn sets page._url
        const href = page._url;
        if (!href || hostOf(href) !== hostOf(url)) throw e;
        this.notes.push(`${hostOf(url)}: the page moved on by itself (${String(href).slice(0, 120)})`);
        break;
      }
    }
    await sleep(wait);
  }
  async evalIn(page, fn, arg) {
    await this.select(page);
    const o = evalResult(await this.call('browser_evaluate', { function: evalCode(fn, arg) }));
    if (o.href) page._url = o.href;
    return o.r;
  }
  // runs a page function; a page replaced by a navigation mid-read is read once more after 2 s
  async eval(page, fn, arg) {
    for (let i = 0; ; i++) {
      try { return await this.evalIn(page, fn, arg); }
      catch (e) { if (i || !/Execution context was destroyed|because of a navigation|navigat/i.test(String(e.message))) throw e; await sleep(2000); }
    }
  }
  async pages() { if (this.client) await this.call('browser_tabs', { action: 'list' }); return this.owned.filter(p => !p.closed); }
  // closes one of OUR tabs, after checking the tab at that position still shows our page; anything else is left alone
  async closeTab(page) {
    if (!this.client || !this.owned.includes(page) || page.closed) return false;
    const tabs = parseTabs(await this.client.call('browser_tabs', { action: 'list' }), { fromResult: true }); this.sync(tabs);
    const t = tabs[page.index];
    if (page.closed || !t || !(t.url === page._url || hostOf(t.url) === hostOf(page._url))) { this.notes.push(`left tab ${page.index} open: it no longer shows the tool's page`); return false; }
    await this.client.call('browser_tabs', { action: 'close', index: page.index });
    page.closed = true; this.count--;
    for (const p of this.owned) if (!p.closed && p.index > page.index) p.index--;
    this.current = -1;
    return true;
  }
  async screenshot(page, file) { try { await page.screenshot({ path: file }); return file; } catch { return null; } }
  async close() {
    const c = this.client; if (!c) return;
    const tried = new Set();
    try {
      for (let n = 0; n < 50; n++) {   // highest position first, so the positions of the others do not move
        const p = this.owned.filter(x => !x.closed && !tried.has(x)).sort((a, b) => b.index - a.index)[0]; if (!p) break;
        tried.add(p); try { await this.closeTab(p); } catch { }
      }
    } finally { this.client = null; await c.close(); }
  }
}
module.exports = { McpSession, McpPage, serverCommand, evalCode, evalResult, TOKEN };
