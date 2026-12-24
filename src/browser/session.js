'use strict';
// The "chromium" browser backend (settings.browser.backend: chromium); openSession() below picks the backend.
// One browser session on the dedicated profile (Playwright, persistent context). The profile is verified before launch
// (src/browser/profile.js); logins you made with `autoapply login` are reused. Only fixed page scripts from this repository run in
// the pages: no model writes browser code.
const path = require('path');
const profile = require('./profile');
const { makeAnswer } = require('../answers/matcher');

// A page function that writes __ANSWERS__(A) gets makeAnswer's source in that place, so it stays one self-contained function
// (what page.evaluate needs).
function inject(fn) {
  const src = fn.toString();
  if (!src.includes('__ANSWERS__')) throw Error('inject: the page function does not use __ANSWERS__');
  return (0, eval)('(' + src.split('__ANSWERS__').join('(' + makeAnswer.toString() + ')') + ')');
}

const sleep = ms => new Promise(r => setTimeout(r, process.env.AUTOAPPLY_TEST_NOWAIT ? 0 : ms));
const jitter = (a, b) => sleep(a + Math.random() * (b - a));

class Session {
  constructor(settings) { this.s = settings; this.ctx = null; this.halted = false; }
  async open({ headless } = {}) {
    if (!process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.AUTOAPPLY_BROWSERS_PATH) process.env.PLAYWRIGHT_BROWSERS_PATH = process.env.AUTOAPPLY_BROWSERS_PATH;
    const { chromium } = require('playwright');
    const b = this.s.browser, dir = profile.verify(b.profile_dir).dir;
    this.ctx = await chromium.launchPersistentContext(dir, {
      headless: headless != null ? headless : !!b.headless, channel: b.channel || undefined, slowMo: +b.slow_mo_ms || 0,
      viewport: { width: 1366, height: 860 }, args: ['--disable-blink-features=AutomationControlled'],
    });
    this.ctx.setDefaultTimeout(30000);
    return this;
  }
  // the tab for one site: an open one of that site, else a new one (a blank start tab is reused)
  async tab(hostRe) {
    if (this.halted) throw Error(HALTED);
    const re = hostRe instanceof RegExp ? hostRe : new RegExp(hostRe);
    const host = p => { try { return new URL(p.url()).hostname; } catch { return ''; } };
    let p = this.ctx.pages().find(x => re.test(host(x)));
    if (!p) p = this.ctx.pages().find(x => x.url() === 'about:blank') || await this.ctx.newPage();
    return p;
  }
  async goto(page, url, wait = 3000) {
    if (this.halted) throw Error(HALTED);
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await sleep(wait);
  }
  // runs a page function; a page replaced by a navigation mid-read is read once more after 2 s
  async eval(page, fn, arg) {
    if (this.halted) throw Error(HALTED);
    for (let i = 0; ; i++) {
      try { return await page.evaluate(fn, arg === undefined ? null : arg); }
      catch (e) { if (i || !/Execution context was destroyed|because of a navigation/i.test(String(e.message))) throw e; await sleep(2000); }
    }
  }
  async screenshot(page, file) { try { await page.screenshot({ path: file, fullPage: false }); return file; } catch { return null; } }
  // every tab of this dedicated browser (all are the tool's own), and closing one
  async pages() { return this.ctx ? this.ctx.pages() : []; }
  async closeTab(page) { try { await page.close({ runBeforeUnload: false }); return true; } catch { return false; } }
  async close() { try { if (this.ctx) await this.ctx.close(); } catch { } this.ctx = null; }
}
const HALTED = 'the pass was stopped at its time limit';

// settings.browser.backend: "mcp" (default: your own Chrome through the Playwright MCP extension, src/browser/mcp-session.js) or
// "chromium" (this file: a dedicated Playwright profile). Both offer the same page steps to the site adapters.
const backend = settings => ((settings.browser || {}).backend === 'chromium' ? 'chromium' : 'mcp');
function openSession(settings, opts = {}) {
  if (backend(settings) === 'chromium') return new Session(settings).open(opts);
  const { McpSession } = require('./mcp-session');
  return new McpSession(settings).open(opts);
}
module.exports = { Session, openSession, backend, inject, sleep, jitter, HALTED };
