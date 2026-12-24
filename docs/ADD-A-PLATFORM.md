# Add a platform

You can teach auto-job-optimus to apply on a site it does not know, without changing its code. There are two ways:

| | When | File |
|---|---|---|
| **YAML adapter** (no code) | A simple career page or applicant-tracking form (Greenhouse, Lever, Workday style): a job page, maybe an Apply button, one form, a Submit button, a thank-you message | `<AUTOAPPLY_HOME>/sites/<name>.yaml` |
| **JavaScript adapter** | Anything more: a search page, a login, several steps, a site that needs its own logic | `<AUTOAPPLY_HOME>/sites/<name>.js` |

`<AUTOAPPLY_HOME>` is `~/.auto-job-optimus` unless you set it. Files kept somewhere else can be listed in `settings.yaml`:

```yaml
sites:
  extra: [ ~/my-adapters/acme-careers.yaml, ~/my-adapters/ ]   # files, or folders of .js / .yaml files
```

Your sites get exactly what the built-in ones get: **dry run by default** (Submit is never pressed unless `mode: live`), a **daily cap**
per site plus the total cap, the per-pass maximum and time limit, the **needs-you list** (apply later) for every job that stopped, your
**questions list** for every question your answers do not cover, and the seen list so a job is not tried twice.

A site runs only when it is **enabled** in `settings.yaml` with a cap:

```yaml
sites:
  acme-careers: { enabled: true, daily_cap: 5 }
```

## Commands

```
autoapply sites list                              every adapter (built-in and yours), on or off, its cap, and files that failed to load
autoapply sites new <name> [--yaml]               a new file in <AUTOAPPLY_HOME>/sites from a commented template
autoapply sites test <name> --url <job address>   one job, dry run: fills the form and stops before Submit; nothing is recorded
```

Names are lower-case letters, digits and `-`, 2 to 31 characters, starting with a letter. A built-in name (linkedin, naukri, indeed,
hirist, foundit) and `extra` cannot be used.

A file that does not load (a syntax error, a missing `apply.submit`, a wrong name) is shown by `autoapply sites list` and in the pass
notes, and skipped. The other sites still run.

## Worked example: a YAML adapter for a Greenhouse-style career page

Say the company Acme lists its jobs at `https://boards.example.com/acme`, and each job page looks like this (simplified):

```html
<h1 class="app-title">Backend Engineer</h1>
<div class="company-name">at Acme</div>
<div id="content">We are looking for ...</div>
<a id="apply_button" href="#app">Apply for this job</a>
<form id="application_form">
  <label for="first_name">First Name *</label> <input id="first_name" required>
  <label for="last_name">Last Name *</label>   <input id="last_name" required>
  <label for="email">Email *</label>           <input id="email" type="email" required>
  <label for="phone">Phone *</label>           <input id="phone" required>
  <label for="resume">Resume/CV *</label>      <input id="resume" type="file" required>
  <label for="notice">Notice period *</label>
  <select id="notice" required><option value="">Select</option><option>Immediate</option><option>1 Month</option></select>
  <button id="submit_app" type="submit">Submit Application</button>
</form>
<!-- after a successful submit the site shows: "Thank you for applying." -->
```

1. Create the file:

   ```
   autoapply sites new acme-careers --yaml
   ```

2. Open `~/.auto-job-optimus/sites/acme-careers.yaml` and describe the page. Find the selectors with your browser's "Inspect" tool
   (right-click a field, Inspect, look at its `id`):

   ```yaml
   name: acme-careers
   host: boards.example.com
   url_pattern: "boards\\.example\\.com/acme/jobs/\\d+"
   company: Acme

   jobs:
     list_url: https://boards.example.com/acme
     link_selector: "a[href*='/acme/jobs/']"
     max: 20

   job:
     title: h1.app-title
     company: .company-name
     description: "#content"

   apply:
     button: "#apply_button"
     form: "#application_form"
     fields:
       "#first_name": firstName
       "#last_name": lastName
       "#email": email
       "#phone": phone
       "#resume": resume
     fill_other_questions: true      # the notice-period dropdown is answered from your questionnaire
     submit: "#submit_app"
     success_text: "Thank you for applying"
   ```

   - **fields** maps a CSS selector to an answer name from your questionnaire: `firstName`, `lastName`, `name`, `email`, `phone`,
     `phoneCountryCode`, `city`, `state`, `country`, `linkedin`, `github`, `portfolio`, `currentTitle`, `currentCompany`, `totalYears`,
     `noticeDays`, `currentCtc`, `expectedCtc`, `currency`, `education`, `graduationYear`, ... (the full list is `toAnswers` in
     `src/config.js`). `resume` uploads your active resume file. `{ value: "fixed text" }` types that text. Yes/no answers become
     "Yes"/"No". If your questionnaire has no value, the job stops and goes on your needs-you list; nothing is guessed.
   - **fill_other_questions: true** lets the shared form filler answer the remaining questions in the form (dropdowns, radio
     buttons, required check boxes, text boxes) the same way it does on LinkedIn. A required question your answers do not cover stops
     the job and is added to `autoapply questions`; the job is retried after you answer it.
   - **success_text** is a regular expression (ignoring case) searched in the page after Submit. Without it, a live submit is
     recorded as "unconfirmed" and goes on your needs-you list for you to check.

3. Try it on one job. A browser window opens, the form is filled, Submit is **not** pressed:

   ```
   autoapply sites test acme-careers --url https://boards.example.com/acme/jobs/123
   ```

   The output lists what was filled (`dryRuns[0].filled`) or why it stopped (`needsYou[0].why`), for example
   `the apply button (#apply_button) is not on the page` or `your questionnaire has no value for "phone" (field #phone)`.

4. Turn it on, still in dry-run mode, and run one pass:

   ```yaml
   sites:
     acme-careers: { enabled: true, daily_cap: 5 }
   ```

   ```
   autoapply run --site acme-careers --now
   autoapply report
   ```

5. When the dry runs look right, `mode: live` submits (for every enabled site).

All YAML keys: `name`, `host`, `url_pattern`, `company`, `login_url`, `applies` (false = read only), `wait_ms` (pause after each page
load, default 2500), `jobs.urls`, `jobs.list_url`, `jobs.link_selector`, `jobs.max`, `job.title`, `job.company`, `job.description`,
`job.applied_text`, `job.signed_out_text`, `apply.button`, `apply.form`, `apply.fields`, `apply.fill_other_questions`, `apply.submit`,
`apply.success_text`. The commented template (`templates/site-form.yaml`) explains each one.

## A JavaScript adapter

`autoapply sites new acme --yaml` is enough for most career pages. For anything else, `autoapply sites new acme` writes a commented
`acme.js`. An adapter is one object (the interface is documented at the top of `src/sites/adapter.js`):

| Key | |
|---|---|
| `name` | the name, also the key in `settings.sites` |
| `host` | the site's host name (or a RegExp); the site's tab is the one on this host |
| `applies` | `true` applies to jobs and counts against the caps; `false` only lists jobs |
| `loginUrl` | optional: what `autoapply login <name>` opens |
| `matches(url)` | optional: is this job address one of this site's? (default: its host) |
| `search(S, page, ctx)` | the jobs to try: `[{ url, id?, title?, company? }]` |
| `read(S, page, job, ctx)` | optional: open and read the job: `{ title, company, desc, applied?, signedOut? }`; checked against your preferences |
| `apply(S, page, job, ctx)` | fill the form and return an outcome |
| `pass(S, ctx)` | instead of search/read/apply: run the whole pass yourself (what the built-in sites do) |

`ctx.A` holds your answers, `ctx.prefs` your preferences, `ctx.dry` is true in dry-run mode, `ctx.resumeFile` is your active resume
file. `S` is the browser session and `page` the site's tab. Your adapter runs on both browser backends ([docs/BROWSER.md](BROWSER.md):
your own Chrome through Playwright MCP, the default, or the tool's own Chromium profile) when it uses only these page steps:

| Page step | |
|---|---|
| `S.goto(page, url)` | open an address in the site's tab |
| `S.eval(page, fn, arg)` / `page.evaluate(fn, arg)` | run `fn(arg)` in the page and return its result (plain data). `fn` must be self-contained: it cannot use variables from your file |
| `page.click(selector)`, `page.fill(selector, text)` | click an element, type into a field |
| `page.setInputFiles(selector, file)` | put a file (your resume) into a file box |
| `page.url()`, `page.goBack()`, `page.bringToFront()` | the tab's address, back one page, bring the tab to the front |
| `S.pages()`, `S.closeTab(page)` | the tool's own tabs (with pop-ups they opened), and closing one of them |

Other Playwright calls (`page.getByText`, `page.locator`, `page.$$`, ...) work on the `chromium` backend only.

The outcome of `apply` is `{ status, why?, asked?, filled? }`:

| status | means | goes to |
|---|---|---|
| `submitted` | the site confirmed the application (live mode only) | counted against the cap |
| `dry` | dry run: everything filled, stopped before Submit | counted against the dry-run cap |
| `questions` | a question your answers do not cover; `asked: [{ q, kind }]` with kind `field`, `text`, `yesno` or `select` | needs-you list + your questions |
| `needs_user` | anything else that needs you: a CAPTCHA, a test, a login | needs-you list |
| `stopped` | the form could not be completed | needs-you list |
| `unconfirmed` | Submit was pressed but the site did not confirm | needs-you list |
| `skipped` | not applied, nothing for you to do (does not fit, applied before) | the pass notes |

**When `ctx.dry` is true, `apply` must stop before the final Submit.** The pass loop notes it in the report if an adapter reports a
submit during a dry run. An error thrown inside `apply` stops that job only ("adapter error: ...", needs-you list).

A short example that fills three fields and submits:

```js
module.exports = {
  name: 'acme',
  host: 'jobs.example.com',
  async search(S, page, ctx) { return [{ url: 'https://jobs.example.com/acme/123' }]; },
  async apply(S, page, job, ctx) {
    await S.goto(page, job.url);
    const filled = [];
    for (const [sel, key] of [['#name', 'name'], ['#email', 'email'], ['#phone', 'phone']]) {
      if (!ctx.A[key]) return { status: 'questions', why: 'no answer for ' + key, asked: [{ q: key, kind: 'field' }], filled };
      await page.fill(sel, String(ctx.A[key])); filled.push({ q: key, a: String(ctx.A[key]) });
    }
    if (ctx.dry) return { status: 'dry', filled };
    await page.click('#submit');
    const ok = await S.eval(page, () => /thank you/i.test(document.body.innerText));
    return ok ? { status: 'submitted', filled } : { status: 'unconfirmed', why: 'no thank-you message', filled };
  },
};
```

## Safety

- An adapter file is code that runs with your user's rights, like any plugin. Only use files you wrote or read.
- Keep `mode: dry-run` until `autoapply sites test` and a few dry passes look right.
- Automating a site may break its terms of service; you are responsible for your use.
- The YAML adapter has been tested on local fake forms only (`test/browser.test.js`), not on a real Greenhouse, Lever or Workday page.
  Real pages change; if a selector stops matching, the job stops and lands on your needs-you list with the reason.
