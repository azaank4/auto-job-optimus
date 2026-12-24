# Contributing to auto-job-optimus

Thank you for helping. This page explains how to run the tests, how the code is laid out, and how to add a feature or a site.

## Run the tests

```bash
npm install
npm test            # node --test: every test, no network, no job site, no real account
```

- The tests run in a throwaway settings folder (`test/helpers.js` sets `AUTOAPPLY_HOME` to a temporary folder) with an invented person
  (Robin Sample, example.com addresses). Never put real names, addresses, tokens or resumes in a test.
- Outside services are faked locally: a fake IMAP server (`test/imap.test.js`), a fake Playwright MCP server
  (`test/fake-mcp-server.js`, used by `test/mcp.test.js`), and local HTML pages for the browser.
- `test/web.test.js` covers the setup page (`src/web/`) and the background switch (`src/background.js`) with stubbed OS commands,
  and checks that the Start launchers make no network calls besides the documented Node.js and `npm ci` steps. A launcher change
  that adds another download must also update that test and docs/START-HERE.md.
- `test/browser.test.js` needs a Playwright browser (`npx playwright install chromium`); without one those tests are skipped and say so.
- Run one file: `node --test test/mcp.test.js`.

## Where things are

| Folder | What |
|---|---|
| `bin/autoapply.js` | the command line |
| `Start-*` | the double-click launchers (docs/START-HERE.md); `bin/deps-ok.js` tells them when `npm ci` is needed |
| `src/web/` | the setup and status page (`autoapply web`): `server.js` (127.0.0.1, one-time key, the steps), `page.html` + `app.js` |
| `src/pass.js` | one background pass |
| `src/answers/` | the question matcher (also injected into pages), open answers with the code check, your questions |
| `src/browser/` | the two browser backends with the same page steps: `mcp-session.js` (your Chrome through Playwright MCP; `mcp-client.js` the MCP client, `chrome-profile.js` the profile checks) and `session.js` (Chromium with a dedicated profile, `profile.js`); `forms.js` the shared form filler |
| `src/sites/` | one adapter per site; `adapter.js` the adapter interface, `form-adapter.js` the YAML adapter, `index.js` the registry |
| `src/email/` | outbox, Gmail API, SMTP, read-only IMAP |
| `templates/` | settings and questionnaire examples, adapter templates, email templates |
| `docs/` | guides for users |

## Add a site

Read [docs/ADD-A-PLATFORM.md](docs/ADD-A-PLATFORM.md). A user can add a site without changing this repository (a YAML file or a
JavaScript file in `~/.auto-job-optimus/sites/`). To add a **built-in** site:

1. Write `src/sites/<name>.js` exporting `{ name, host, applies, loginUrl?, search/read/apply }` or `{ ..., pass(S, ctx) }` (see the
   interface at the top of `src/sites/adapter.js`).
2. Use only the page steps listed in docs/ADD-A-PLATFORM.md (`S.goto`, `S.eval`, `page.click`, `page.fill`, `page.setInputFiles`,
   `S.pages`, `S.closeTab`, ...), so the site works on both browser backends.
3. When `ctx.dry` is true, stop before the final Submit.
4. Register it in `src/sites/index.js` and add it, **disabled**, to `templates/settings.example.yaml` with a low `daily_cap`.
5. Add a test on a local page or on scripted MCP replies (see `test/mcp.test.js`): a dry run never submits, an unknown question
   stops the job.

## Add a feature

- Keep the safe defaults: anything that sends, submits or posts is off or dry-run by default, behind a cap and a clear switch.
- Secrets live only in `.env`. Never print or log them; pass them only to the process that needs them.
- Never let the tool invent an answer: when your answers do not cover a question, the job stops and the question goes to the user.
- No new dependency unless there is no reasonable way without one.
- Add a test that fails without your change.

## Before you open a pull request

1. `npm test` passes.
2. Search your change for personal data and secrets: real names, email addresses, phone numbers, tokens and keys, and paths from
   your own computer. Use invented values (Robin Sample, Acme, example.com).
3. Update the README or the guide in `docs/` when behaviour or settings change.

By contributing you agree that your contribution is licensed under the MIT licence of this project ([LICENSE](LICENSE)).
