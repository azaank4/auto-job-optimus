'use strict';
// __NAME__: your own site adapter for auto-job-optimus (created by `autoapply sites new __NAME__`). Guide: docs/ADD-A-PLATFORM.md
//
// 1. Set host (and loginUrl if the site needs a login), then fill in search, read and apply below.
// 2. Try it on one job, it fills the form and never submits:  autoapply sites test __NAME__ --url <a job address>
// 3. Turn it on in settings.yaml:                                sites: { __NAME__: { enabled: true, daily_cap: 5 } }
//
// The shared pass loop around these functions handles the rest, exactly as for the built-in sites: the daily caps, dry-run mode
// (ctx.dry), the per-pass maximum, the time limit, jobs seen before, your preferences (title words, years asked) and the
// needs-you list. This file runs with your user's rights, like any plugin: keep it to code you wrote or read.
//
// What you get:
//   S          the browser session: S.goto(page, url), S.eval(page, fn, arg) runs fn in the page
//   page       this site's tab: page.fill, page.click, page.setInputFiles, page.evaluate, page.url() work on both browser
//              backends (your Chrome through Playwright MCP, or the chromium profile); other Playwright calls on chromium only
//   ctx.A      your answers (firstName, lastName, name, email, phone, city, country, linkedin, github, totalYears, noticeDays, ...)
//   ctx.prefs  your preferences (search_keywords, ...);  ctx.dry  true in dry-run mode;  ctx.resumeFile  the resume file or undefined
module.exports = {
  name: '__NAME__',
  host: 'jobs.example.com',              // the site's host name (or a RegExp)
  applies: true,                         // false: a read-only site that only lists jobs
  // loginUrl: 'https://jobs.example.com/login',   // what `autoapply login __NAME__` opens

  // Jobs to try this pass: [{ url, id?, title?, company? }]. Return [] until you are ready.
  async search(S, page, ctx) {
    // const kw = (ctx.prefs.search_keywords || [])[0] || '';
    // await S.goto(page, 'https://jobs.example.com/search?q=' + encodeURIComponent(kw));
    // return S.eval(page, () => [...document.querySelectorAll('a.job-link')].map(a => ({ url: a.href })));
    return [];
  },

  // Optional: open the job and read it. title and desc are checked against your preferences before apply().
  // Also return applied: true when the page says you applied already, signedOut: true when the site wants a login.
  async read(S, page, job, ctx) {
    await S.goto(page, job.url);
    return S.eval(page, () => ({
      title: (document.querySelector('h1') || {}).innerText || document.title,
      company: '',
      desc: document.body.innerText.slice(0, 15000),
    }));
  },

  // Fill the form from ctx.A and return an outcome (docs/ADD-A-PLATFORM.md lists them all).
  async apply(S, page, job, ctx) {
    const filled = [];
    // await page.click('#apply');
    for (const [selector, key] of [/* ['#first_name', 'firstName'], ['#email', 'email'], ['#phone', 'phone'] */]) {
      const value = ctx.A[key];
      // never guess: a value you have not given stops this job and asks you
      if (value == null || value === '') return { status: 'questions', why: `no answer for ${key}`, asked: [{ q: key, kind: 'field' }], filled };
      await page.fill(selector, String(value)); filled.push({ q: key, a: String(value) });
    }
    if (ctx.dry) return { status: 'dry', filled };                // dry run: stop BEFORE the final Submit
    return { status: 'stopped', why: '__NAME__: apply() is not written yet', filled };
    // await page.click('button[type=submit]');
    // const ok = await S.eval(page, () => /thank you for applying/i.test(document.body.innerText));
    // return ok ? { status: 'submitted', filled } : { status: 'unconfirmed', why: 'no confirmation shown', filled };
  },
};
